import { applyRules } from './rules.mjs';
import { stripMarkers } from './text.mjs';
import { logLine } from './config.mjs';
import { protectEntities, restoreEntities, stripStageAndFakeCalls, isEmptyMarkBubble } from './speech-polish.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.mjs';

// 2026-12-02：把「查口气 / 洗话 / 判语气 / 防复读」这四个小件并到这里。
// 她们本来就没有互相依赖，只是分散在四个文件里，读的人要跳四次。


// ===== 原 ruler.mjs（2026-12-02 并进这里）=====
const __ruler = (() => {
  // 尺子滤嘴（2026-12-01 主人第 4 条：「三段式回话的尺子滤嘴，模型跑出来的话进去重构」）
  //
  // 她张口的毛病不是词汇，是**结构**：先总起、再分说、最后小结，句句接得太齐。
  // 真人说话是平铺的、跳的、有断句的。这里不换她的词，只把那种「作文骨架」拆掉：
  //   ① 删掉总起/小结的连接词（首先、其次、总之、综上所述…）；
  //   ② 删掉讲道理时的序号（第一，…第二，…）；
  //   ③ 长句按逗号断开，让句子有呼吸；
  //   ④ 去掉「希望对你有所帮助」「以上就是」这类收尾套话。
  // 只在她真写成模板时才动；不模板的一个字不碰（她自己的话说成什么样就什么样）。

  const CONNECT = /(^|(?<=[。！？；，,\n]))\s*(首先|其次|再次|然后|另外|此外|最后|总之|总的来说|总体来看|综上(所述)?|由此可见|不难看出|值得注意的是|需要注意的是|换句话说|也就是说)[，,：:]?\s*/g;
  const LISTNUM = /(^|(?<=[。！？；，,\n]))\s*(第[一二三四五六七八九十]+[，,、：:]|[一二三四五六七八九十][、，,]\s*|[(（][一二三四五六七八九十\d]+[)）]\s*)/g;
  const TRAILING = /(希望(这些|以上)?(内容)?(能|对)?(对你|你)?(有所|有)?帮助[。！]?|以上(就是|便是)[^。！？]*[。！？]?|总结一下[，,][^。！？]*[。！？]?|这就是我(的)?(全部)?(想)?说的[。！]?)/g;
  const MARK_SAMPLE = /(首先|其次|最后|总之|综上|一方面|另一方面|值得注意的是|需要注意的是|另外[，,]|此外[，,])/g;

  /** 看着像作文骨架：连接词≥2 个，或者有 3 个以上序号 */
  function looksTemplated(text) {
    const t = String(text || '');
    const marks = (t.match(MARK_SAMPLE) || []).length;
    const nums = (t.match(LISTNUM) || []).length;
    return marks >= 2 || nums >= 2;
  }

  /** 长句按逗号断开：一句超过 38 字、且有 2 个以上逗号，就在中间的逗号处断成两句 */
  function breakLong(sentence) {
    const s = String(sentence);
    if ([...s].length <= 38) return s;
    const parts = s.split(/[，,]/);
    if (parts.length < 3) return s;
    const mid = Math.floor(parts.length / 2);
    const head = parts.slice(0, mid).join('，') + '。';
    const tail = parts.slice(mid).join('，');
    return head + tail;
  }

  /**
   * @param {string} text 她要说出口的一段话
   * @returns {string} 重构后的同一段（内容不增不减，只拆骨架）
   */
  function reshapeSpeech(text) {
    let t = String(text || '');
    if (!t.trim()) return t;
    if (!looksTemplated(t)) return t;
    t = t.replace(TRAILING, '');
    t = t.replace(CONNECT, '');
    t = t.replace(LISTNUM, '');
    // 「，」开头或连续标点：清干净
    t = t.replace(/^[，,、；;：:]+\s*/gm, '').replace(/[，,]\s*[，,]/g, '，');
    // 每句太长就喘一口气
    t = t
      .split(/(?<=[。！？\n])/)
      .map((s) => breakLong(s))
      .join('');
    return t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  }

  /** 顺带一个判断：她这句是不是在念清单（给日志用，不改字） */
  function templatedKinds(text) {
    const t = String(text || '');
    return {
      connect: (t.match(MARK_SAMPLE) || []).length,
      nums: (t.match(LISTNUM) || []).length,
    };
  }

  return { looksTemplated, reshapeSpeech, templatedKinds };
})();

// ===== 原 wash.mjs（2026-12-02 并进这里）=====
const __wash = (() => {
  // 洗话（2026-11-29 他要的：「所有模型跑出来的语言都进去洗一遍，优先级提高，跑完就洗」）
  //
  // 以前只有「回他的私聊」会过滤嘴（mouth.mjs），评论、动态、标题、念头、文章都是原样落盘/发出去。
  // 这里做成统一出口：不管模型吐出的是回话还是工具参数，先进 wash() 再往外给。
  //
  // 分工：wash 只做「确定能删/能收」的事（标记、汇报体、句号、段数、长度），拿不准的交给
  // mouth 的 rewriteLine（快模型改写，只在明显八股时）。

  // 2026-11-30：她把自己「要不要回、怎么接」写进正文（截图里那句「看我不接，是吧。那我这就是不回」）
  const META_TALK_RE = /(看我不接|那我这就|我回不回|我就是不回|就是不等了|这句我没接|不接他这句|这句「[^」]{0,20}」.{0,24}(不回|不接|没接)|回不回这一句)/;

  const META_OPEN = /^(这话我认|你说得对|我认|认了|懂了|行吧|嗯，?那|哦，?那|好吧)[，。,.!！?？\s]*/;
  const SELF_EXPLAIN = /我(先前|原来|以前|之前|本来|当时)|那股|心里那点/;
  const REPORTY = /(也就是说|总结一下|综上所述|总之|一方面|另一方面|首先|其次|最后一点)/;
  const TECH = /(插件|补丁|日志|配置|端口|脚本|数据库|接口|进程|参数|提示词|代码|版本|缓存|轮次)/;

  const clip = (s, n) => {
    const t = String(s ?? '').trim();
    return t.length <= n ? t : t.slice(0, n);
  };

  /** 确定性洗：不花钱、不改意思，只去掉明显不像人说的话。 */
  function washDeterministic(text, { kind = 'chat' } = {}) {
    // 2026-11-30 内心戏/元话语不进正文（截图里那句「看我不接，是吧。那我这就是不回」）
    let __t = String(text ?? '');
    try {
      __t = __t.split(/\n+/).filter((ln) => !META_TALK_RE.test(String(ln).trim())).join('\n');
    } catch {}
    text = __t;
    let t = String(text ?? '');
    if (!t.trim()) return t;
    const __prot = protectEntities(t);
    t = __prot.text;
    try { t = stripStageAndFakeCalls(t); } catch {}
    try { t = stripMarkers(t); } catch {}
    try { t = applyRules(t, { where: kind }); } catch {}
    // 2026-11-29 他要的：「把这种括号去掉」——她嘴里不该出现「」『』“”【】（）《》
    if (kind !== 'article') {
      t = t
        .replace(/[「」『』“”‘’【】]/g, '')
        .replace(/(^|[^（(])[（(]([^（）()\n]{1,20})[）)]/g, '$1$2')
        .replace(/《([^《》\n]{1,30})》/g, '$1')
        .replace(/[（()）]/g, (m) => (m === '(' || m === ')' ? m : ''))
        .replace(/\s{2,}/g, ' ');
    }
    // 段落级：元评论开头、自我剖析、汇报腔
    let paras = t.split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (paras.length > 1) {
      paras = paras.filter((p, i) => !(i === 0 && META_OPEN.test(p)));
      if (!/以前|之前|原来|那时候|当时|怎么想/.test(t)) paras = paras.filter((p) => !SELF_EXPLAIN.test(p));
      if (kind !== 'article') paras = paras.filter((p) => !(REPORTY.test(p) && p.length < 40));
    }
    t = paras.join('\n');
    // 单段里也把「这话我认 / 你说得对」这种元评论开头剪掉（他有别的段时才剪，剩太少就不剪）
    const mt = META_OPEN.exec(t);
    if (mt && t.length - mt[0].length >= 6) t = t.slice(mt[0].length);
    // 句号：他真人 96% 不带句号（实测 1500 条），她那边的规矩也是「别带句号」
    // 注意：删成空串会把「真的。」「虽然」粘成一坨，所以换成换行，后面再收空格。
    if (kind !== 'article' && kind !== 'note') t = t.replace(/。/g, kind === 'chat' ? '\n' : '，').replace(/，\s*$/, '');
    // 关联词：与 speechcheck.mjs 统一口径，只删硬书面逻辑词，保住正常口语连接词（其实/但是/不过/所以/而且）
    if (kind === 'chat' || kind === 'comment' || kind === 'dm' || kind === 'thought') {
      t = t.replace(/(^|[\s，,。！？!?…])(因此|虽然|尽管|总之|甚至|一方面|另一方面|换句话说|也就是说|与此同时|综上所述|总的来说)([，,]?)/g, '$1');
    }
    if (kind === 'thought') t = clip(t, 240);
    if (kind === 'title' || kind === 'caption') t = clip(t.replace(/[#＃]+\s*$/, ''), 40);
    if (kind === 'chat' || kind === 'comment' || kind === 'dm') {
      // 两句以上、又都不长 → 并成一条（他 98% 是一句一句发，不连条）
      const ss = t.split(/(?<=[。！？!?…])/).map((s) => s.trim()).filter(Boolean);
      if (ss.length > 1 && ss.every((s) => s.length <= 24) && t.length <= 48) t = ss.join('，');
    }
    t = restoreEntities(t, __prot.slots);
    if (isEmptyMarkBubble(t)) return '';
    return t.replace(/\s{2,}/g, ' ').trim();
  }

  /** 完整洗：确定性 + 只在像八股时才让快模型改写（和 mouth 共用同一套尺子）。 */
  async function wash(text, { kind = 'chat', db = null, where = '', force = false } = {}) {
    // 第一步只做「剥标记 + 去括号」，把有标点、有语气的原话留给重构层看；
    // 否则「真的。」被删成「真的」再跟下一句粘连，重构层读到的已经是坏文本。
    let t = String(text ?? '').trim();
    if (!t) return t;
    try { t = stripMarkers(t); } catch {}
    if (kind !== 'article') {
      t = t.replace(/[「」『』“”‘’【】]/g, '').replace(/《([^《》\n]{1,30})》/g, '$1');
    }
    try {
      const M = await import('./mouth.mjs');
      const base = db ? M.humanBaseline(db) : null;
      const sc = base ? M.scoreLine(t, base) : { score: 0 };
      const bagu = sc.score >= (kind === 'article' ? 0.7 : 0.45) || ((kind === 'chat' || kind === 'comment' || kind === 'dm') && t.length >= 26);
      if ((force || bagu) && kind !== 'thought' && kind !== 'title' && kind !== 'caption') {
        // 2026-11-29 他要的：「别只洗关键词，按语料里的吐字逻辑把整句重说一遍」
        // rewordLine 允许重排/拆句/换口气，但不变长、不加意思、不许关联词和括号；改坏就放行原文。
        try {
          // 2026-12-04 夜里：他要的是「拆字重组」，不是让模型再说一遍。
          // 先跑纯算法的拆字重组（删八股→切块→去重→按语料补气），它不动意思；
          // 2026-12-06：默认停用机械拆字重组（charweave 容易拼出断句怪话且拖慢出口），直接交给轻量 rewordLine
          if (process.env.ENABLE_CHARWEAVE === '1') {
            try {
              const W = await import('./charweave.mjs');
              const ctx = W.weaveCtx(db);
              const wv = W.weaveChunks(t, { corpus: ctx.corpus, stats: ctx.stats });
              if (wv?.text && wv.text.length <= t.length + 2) t = wv.text;
            } catch { /* 拼不出来就用原文，这一步不许把话弄丢 */ }
          }
          const R = await import('./reword.mjs');
          const rw = looksBagu(t) ? await R.rewordLine(t, { db, kind }) : t;
          if (rw && rw.length <= t.length) t = rw;
        } catch {
          /* 重构这条路不通就退回只删不改 */
          let samples = [];
          try { samples = base ? M.webStyle(db, 3) : []; } catch {}
          const r = await M.rewriteLine(t, { base, samples, session: where || kind });
          if (r && typeof r === 'object' && r.ok && r.text && r.text.length <= t.length) t = r.text;
          else if (typeof r === 'string' && r && r.length <= t.length) t = r;
        }
      }
      // 第三步：确定性收尾（标记、元评论、关联词、句号、段数、长度）
      t = washDeterministic(t, { kind });
      if (!t) return t;
      if (kind === 'thought' || kind === 'title' || kind === 'caption') return t;
      // 出去的话再按他的节奏整形一次（长句并条、去掉多余逗号）
      if (base && (kind === 'chat' || kind === 'comment' || kind === 'dm')) {
        const fit = M.fitRhythm([t], base);
        if (fit?.length === 1) t = fit[0];
      }
    } catch { /* 洗不动就原样给，绝不因为洗话把话丢掉 */ }
    return t;
  }

  /** 发布类文字（评论/动态/图文正文）：洗得更狠一点，但不许砍到一半就扔。 */
  async function washForPublish(text, { db = null, where = 'publish' } = {}) {
    const t = String(text ?? '').trim();
    if (!t) return t;
    return wash(t, { kind: 'comment', db, where });
  }

  function looksBagu(text) {
    const t = String(text || '');
    if (t.length > 60) return true;
    if (META_OPEN.test(t) || REPORTY.test(t)) return true;
    if ((t.match(/[，,]/g) || []).length >= 3 && t.length > 30) return true;
    return TECH.test(t) && t.length > 40;
  }

  return { washDeterministic, wash, washForPublish, looksBagu };
})();

// ===== 原 tone.mjs（2026-12-02 并进这里）=====
const __tone = (() => {
  // 嘴上说的话，先过一遍脑子，再进心里（2026-11-26）
  // 关键词只能说明「像」，不能说明「是」：一句「你真烦」可能是骂，也可能是撒娇；
  // 一句「我喜欢你」可能是真心，也可能是逗鱼。事实类（作品发出去、涨粉）不用判，主观的必须判。

  const KINDS = new Set(['sincere', 'joke', 'tease', 'sarcasm', 'casual', 'vent']);

  function jsonOf(raw) {
    const s = String(raw || '');
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const o = JSON.parse(m[0]);
      return o && typeof o === 'object' ? o : null;
    } catch {
      return null;
    }
  }

  /**
   * 判断这句话是不是真心、实际分量多少。
   * @returns {Promise<{kind:string,weight:number,feel:'up'|'down'|'none',why:string}|null>}
   */
  async function judgeTone({ text, context = '', callLlm, timeoutMs = 25000 } = {}) {
    const t = String(text || '').trim();
    if (!t) return null;
    const prompt = [
      '你在替小鱼判断：她熟人/主人刚说的这句话，对她情绪的真实分量。',
      '',
      '最近几句聊天：',
      context || '（无前文，仅这一句）',
      '',
      `他刚说的这句：「${t}」`,
      '',
      '按这三条判断（非常关键）：',
      '1) 对象：是冲着小鱼本人说的，还是在吐槽他自己/吐槽别人/讨论某件事或某个词？若不是冲小鱼本人，feel 倾向 none 或轻微共情，weight ≤ 0.25。',
      '2) 性质：sincere(真心夸或真嫌弃) / joke(开玩笑) / tease(熟人互损逗趣) / sarcasm(阴阳反话) / casual(随口一句) / vent(发泄近况)。',
      '3) 权重 weight（0~1）：熟人互损/玩笑/随口 ≤ 0.18；轻微关心或小吐槽 0.25~0.45；真心夸奖、心疼、或真的冲她发火嫌弃 0.55~0.9。',
      '',
      '只输出一行 JSON，不要任何多余文字：',
      '{"kind":"sincere|joke|tease|sarcasm|casual|vent","weight":0.0,"feel":"up|down|none","why":"不超过18字"}',
    ].join('\n');
    try {
      const r = await Promise.race([
        callLlm({ messages: [{ role: 'user', content: prompt }], maxTokens: 600, temperature: 0.2 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('judge timeout')), timeoutMs)),
      ]);
      const body = typeof r === 'string' ? r : r?.text ?? r?.content ?? '';
      const o = jsonOf(body);
      if (!o) {
        logLine({ mode: 'tone', skipped: 'no-json', raw: String(body).slice(0, 80) });
        return null;
      }
      const weight = Math.max(0, Math.min(1, Number(o.weight) || 0));
      return {
        kind: KINDS.has(String(o.kind)) ? String(o.kind) : 'casual',
        weight,
        feel: o.feel === 'up' || o.feel === 'down' ? o.feel : 'none',
        why: String(o.why || '').slice(0, 40),
      };
    } catch (error) {
      logLine({ mode: 'tone', error: String(error?.message ?? error) });
      return null;
    }
  }

  return { judgeTone };
})();

// ===== 原 repeat.mjs（2026-12-02 并进这里）=====
const __repeat = (() => {
  // 2026-11-30 主人贴的抖音私信截图：同一句「火花续上了，别灭」连发 4 条。
  // 根因两处：①私信轮询每 90 秒一次，读会话拿到的「他最后一句」没变时仍会再答一遍；
  // ②发送层没有「同样的话不要重复发」的闸。这个模块补第二个（对 QQ / 抖音 / B站 / 评论都生效）。

  const FILE = path.join(HOME, 'fish-runtime', 'state', 'repeat.json');
  const LIMITS = { hardMs: 6 * 3600_000, nearMs: 30 * 60_000, nearCount: 2, keepKeys: 600 };

  function load() {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return { out: {} }; }
  }
  function save(db) {
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      const keys = Object.keys(db.out || {});
      if (keys.length > LIMITS.keepKeys) for (const k of keys.slice(0, keys.length - LIMITS.keepKeys)) delete db.out[k];
      fs.writeFileSync(FILE, JSON.stringify(db, null, 1), 'utf8');
    } catch {}
  }

  /** 归一化：去掉标点空白、合并重复字，只比「说了什么」 */
  function norm(text = '') {
    return String(text)
      .replace(/[\s\p{P}\p{S}]+/gu, '')
      .replace(/(.)\1{2,}/g, '$1$1')
      .slice(0, 120);
  }

  function keyOf({ channel = '', target = '' }) {
    return `${channel}|${String(target || '').slice(0, 40)}`;
  }

  /** 发送前问一句：这句是不是刚刚说过？返回 {ok:false, why} 就别发 */
  function guardOut({ channel = 'qq', target = '', text = '', now = Date.now() } = {}) {
    const n = norm(text);
    // 2026-11-30：短回话（「行」「嗯」）是正常说话，只在 6 小时内一字不差重复时才拦
    if (n.length === 0) return { ok: false, why: '空的' };
    const db = load();
    const k = keyOf({ channel, target });
    const rec = db.out?.[k];
    if (!rec) return { ok: true };
    if (rec.text === n && now - Number(rec.at || 0) < LIMITS.hardMs) {
      return { ok: false, why: '这句前面说过了（' + Math.round((now - rec.at) / 60000) + ' 分钟前），别复读' };
    }
    const recent = (rec.recent || []).filter((x) => now - Number(x.at) < LIMITS.nearMs && x.text === n);
    if (recent.length >= LIMITS.nearCount) return { ok: false, why: '半小时里同一句说过 ' + recent.length + ' 次了' };
    return { ok: true };
  }

  /** 真发出去了再记账 */
  function noteOut({ channel = 'qq', target = '', text = '', now = Date.now() } = {}) {
    const n = norm(text);
    const db = load();
    db.out = db.out || {};
    const k = keyOf({ channel, target });
    const old = db.out[k] || {};
    db.out[k] = {
      text: n,
      at: now,
      recent: [...(old.recent || []), { text: n, at: now }].filter((x) => now - Number(x.at) < 86400_000).slice(-20),
    };
    save(db);
    return { ok: true };
  }

  function repeatStats({ now = Date.now() } = {}) {
    const db = load();
    const keys = Object.keys(db.out || {});
    return { targets: keys.length, lastAt: Math.max(0, ...keys.map((k) => Number(db.out[k]?.at || 0))) };
  }


  return { norm, guardOut, noteOut, repeatStats };
})();

// ===== 对外导出 =====
export const looksTemplated = __ruler.looksTemplated;
export const reshapeSpeech = __ruler.reshapeSpeech;
export const templatedKinds = __ruler.templatedKinds;
export const washDeterministic = __wash.washDeterministic;
export const wash = __wash.wash;
export const washForPublish = __wash.washForPublish;
export const looksBagu = __wash.looksBagu;
export const judgeTone = __tone.judgeTone;
export const norm = __repeat.norm;
export const guardOut = __repeat.guardOut;
export const noteOut = __repeat.noteOut;
export const repeatStats = __repeat.repeatStats;
