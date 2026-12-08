const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 她该怎么说：不写规矩，给她看「她自己说过的地道原话」和「真人随口说话的感觉」。
// 2026-12-06 升级两层声线架构：
//   1. 核心层（state/self-voice.json）：小鱼自己的专属声线微对话库（从真实高分互动自动沉淀，防止被外网路人带偏声线）；
//   2. 底噪层（soul.db humanline/imitation）：补一点鲜活口语与新梗；
//   3. 支持 sampleDialoguePairs() 为 chat 回合提供 2 组极短 user→assistant 语感锚点（0 额外延迟、0 新增禁令）。

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DB = (__CYBER_HOME + '/fish-soul/soul.db');
const SELF_VOICE_FILE = (__CYBER_RT + '/state/self-voice.json');
const MAX_SELF_PAIRS = 120;

const RULES = [
  ['praised', /厉害|真棒|聪明|好看|可爱|喜欢你|牛啊|牛逼|夸你|真行/],
  ['pushed', /笨|傻|退步|不行啊|又错|怎么搞|说了几遍|听不懂|没听懂|学会说话|大姐|摸鱼|少来/],
  ['comfort', /难受|不开心|难过|想哭|崩溃|委屈|心慌|累了/],
  ['annoyed', /烦死|气死|受不了|无语|恶心|骂|生气|火大/],
  ['tired', /累死|困死|熬夜|没睡|睡了|困了|撑不住|好困|睡觉去/],
  ['coax', /乖|听话|哄|抱抱|摸摸|亲亲/],
  ['share', /我刷到|我看到|给你看|这个有意思|你猜|刚发现|快完成了/],
  ['refuse', /不要|别了|不行|免了|算了|不了/],
  ['joke', /哈哈|笑死|梗|逗你|离谱|毛线/],
  ['night', /晚安|睡了|凌晨|半夜|几点/],
  ['ask', /[？?]|吗|怎么|为什么|为啥|什么|哪|通了吗/],
];

// 初始种子：全部取自小鱼真实说过的无 AI 味自然短互动（纯传递节奏与声线，不含敏感任务事实）
const SEED_PAIRS = [
  { scene: 'chat', u: '你玩会去', a: '行，那我摸会儿鱼去，逛逛再回来找你', seed: true },
  { scene: 'pushed', u: '等你学会说话了再来找我', a: '那我先去练练嘴，练顺了再来吵你', seed: true },
  { scene: 'pushed', u: '你看看现在才几点', a: '是我看岔了，催早了催早了，不念叨你了', seed: true },
  { scene: 'tired', u: '睡觉去', a: '这回是我先撑不住，你也别硬扛，眼睛一闭我就跟着打呼', seed: true },
  { scene: 'night', u: '大半夜还不睡啊', a: '我也困得眼皮直打架，这不是舍不得先闭眼嘛', seed: true },
  { scene: 'ask', u: '现在听得清吗', a: '通了，这句认得清清楚楚', seed: true },
  { scene: 'share', u: '手头那件事快收尾了', a: '那不就快熬出头了嘛，脑子转不动就歇会儿，别硬顶着', seed: true },
  { scene: 'praised', u: '这次还挺利索的', a: '那必须的，少小看我，夸两句我就飘给你看', seed: true },
  { scene: 'joke', u: '又在这偷懒呢', a: '哪有偷懒，这叫给脑子放个风', seed: true },
  { scene: 'comfort', u: '今天有点烦', a: '咋了，谁惹你了？想吐槽就倒给我，不想说我就静静蹲边上', seed: true },
];

export function sceneOf(text) {
  const s = String(text ?? '');
  for (const [scene, re] of RULES) if (re.test(s)) return scene;
  return 'chat';
}

const META = /人格卡|提示词|补丁|插件|日志|接口|代码|模型|token|配置|重启|部署|数据库|脚本|参数|代理|服务器|抓取|调试|报错|额度|会话|上下文|记忆库|表情包|抖音号|B站号|贴吧插件|\[CQ:/i;
const INSTR = /我让你|让我学|教你|按我说的|照我说的|我给你下命令|记住我说|学一学|去学学/;
const AI_STIFF = /首先|其次|此外|总而言之|综上所述|需要注意的是|如果你有需要|希望这对你有帮助|建议你|可以尝试|我认|守着你|接住话|接住你|攒着|攒下|硌着|锅里|这一拍|我兜里|^中[\s，,。!！]?$/;

function usable(line) {
  const s = String(line ?? '').trim();
  if (s.length < 5 || s.length > 34) return false;
  if (!/[\u4e00-\u9fa5]/.test(s)) return false;
  if (META.test(s)) return false;
  if (INSTR.test(s)) return false;
  if (AI_STIFF.test(s)) return false;
  if (/^(哈+|嗯+|啊+|？+|草+)$/.test(s)) return false;
  if (!/[的了是我你他这那就都吧啊呀吗嘛呗呢]/.test(s)) return false;
  return true;
}

function shuffle(arr, random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function loadSelfVoice() {
  try {
    if (fs.existsSync(SELF_VOICE_FILE)) {
      const j = JSON.parse(fs.readFileSync(SELF_VOICE_FILE, 'utf8'));
      if (Array.isArray(j?.pairs) && j.pairs.length > 0) return j;
    }
  } catch {}
  const init = { pairs: SEED_PAIRS.map((p) => ({ ...p, at: Date.now() })) };
  saveSelfVoice(init);
  return init;
}

function saveSelfVoice(data) {
  try {
    fs.mkdirSync(path.dirname(SELF_VOICE_FILE), { recursive: true });
    const tmp = SELF_VOICE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, SELF_VOICE_FILE);
  } catch {}
}

/**
 * 自动沉淀小鱼自己说出来的地道好句（只在原生零 AI 味、短促自然、非技术指令时收录），
 * 让她的声线库随真实相处自然长出来。
 */
export function recordGoodPair({ user = '', reply = '', now = Date.now() } = {}) {
  const u = String(user || '').replace(/\s+/g, ' ').trim();
  const a = String(reply || '').replace(/\s+/g, ' ').trim();
  if (u.length < 2 || u.length > 36) return { ok: false, why: 'user_len' };
  if (a.length < 6 || a.length > 52) return { ok: false, why: 'reply_len' };
  if (META.test(u) || META.test(a) || INSTR.test(u) || AI_STIFF.test(a)) return { ok: false, why: 'meta_or_stiff' };
  if (/https?:\/\/|```|\n|\d+\.\s/.test(a)) return { ok: false, why: 'format' };
  if (!/[\u4e00-\u9fa5]{4,}/.test(a)) return { ok: false, why: 'no_zh' };

  const store = loadSelfVoice();
  const dup = store.pairs.find((p) => p.a === a || (p.u === u && p.a.slice(0, 12) === a.slice(0, 12)));
  if (dup) return { ok: false, why: 'dup' };

  const scene = sceneOf(u + ' ' + a);
  store.pairs.push({ scene, u, a, at: now });
  // 保留种子 + 最近高质量真实沉淀，总上限 MAX_SELF_PAIRS
  if (store.pairs.length > MAX_SELF_PAIRS) {
    const seeds = store.pairs.filter((p) => p.seed);
    const live = store.pairs.filter((p) => !p.seed).slice(-(MAX_SELF_PAIRS - seeds.length));
    store.pairs = [...seeds, ...live];
  }
  saveSelfVoice(store);
  return { ok: true, scene, total: store.pairs.length };
}

let __poolCache = { at: 0, lines: [] };

function loadUsablePool(own) {
  const now = Date.now();
  if (__poolCache.lines.length && now - __poolCache.at < 60_000) return __poolCache.lines;
  const mine = own
    .prepare("SELECT text FROM humanline WHERE who IN ('主人','主人.','他') AND length(text) BETWEEN 5 AND 32 ORDER BY at DESC LIMIT 1800")
    .all()
    .map((r) => String(r.text))
    .filter(usable);
  const dedup = [...new Set(mine)];
  __poolCache = { at: now, lines: dedup };
  return dedup;
}

function bigramOverlap(a, b) {
  const clean = (s) => String(s || '').replace(/[^\u4e00-\u9fa5a-z0-9]/gi, '');
  const sa = clean(a), sb = clean(b);
  if (sa.length < 2 || sb.length < 2) return 0;
  const set = new Set();
  for (let i = 0; i + 2 <= sa.length; i++) set.add(sa.slice(i, i + 2));
  let hit = 0;
  for (let i = 0; i + 2 <= sb.length; i++) if (set.has(sb.slice(i, i + 2))) hit += 1;
  return hit;
}

/**
 * 动态挑 n 组极短的「你一句 → 她一句」真实微对话，作为 chat 回合的语感与节奏锚点（0 额外延迟）。
 */
export function sampleDialoguePairs(text, { n = 2, state = null, random = Math.random } = {}) {
  const store = loadSelfVoice();
  const pairs = store.pairs || [];
  if (!pairs.length) return [];
  let scene = sceneOf(text);
  const hour = new Date().getHours();
  if (scene === 'chat' && (hour >= 23 || hour < 6)) {
    scene = 'night';
  }
  const scored = pairs.map((p) => {
    const liveBonus = p.seed ? 0 : 0.7; // 优先用近期真实沉淀出来的她自己的话
    const sceneMatch = p.scene === scene ? 2.4 : (scene === 'night' && p.scene === 'tired' ? 1.8 : 0);
    const overlap = bigramOverlap(text, p.u + p.a) * 1.1;
    return { p, s: sceneMatch + liveBonus + overlap + random() * 1.2 };
  });
  scored.sort((a, b) => b.s - a.s);
  const picked = [];
  const usedScenes = new Set();
  for (const item of scored) {
    if (picked.length >= n) break;
    // 尽量挑两组不同小场景或不同句子，让节奏更有层次
    if (picked.length > 0 && usedScenes.has(item.p.scene) && scored.length > n + 2) continue;
    picked.push({ u: item.p.u, a: item.p.a, scene: item.p.scene });
    usedScenes.add(item.p.scene);
  }
  while (picked.length < n && picked.length < scored.length) {
    const next = scored[picked.length].p;
    if (!picked.some((x) => x.a === next.a)) picked.push({ u: next.u, a: next.a, scene: next.scene });
    else break;
  }
  return picked;
}

/** 分层挑 n 句口语样本：优先取小鱼专属声线库（防串味），再补外网/真人语库 */
export function sampleLines(text, { n = 3, random = Math.random, db = null } = {}) {
  const scene = sceneOf(text);
  const out = [];
  try {
    const selfPairs = sampleDialoguePairs(text, { n: Math.min(2, n), random });
    for (const p of selfPairs) {
      if (p.a && !out.includes(p.a)) out.push(p.a);
    }
  } catch {}
  const need = Math.max(0, n - out.length);
  if (need === 0) return { scene, lines: out.slice(0, n) };

  let own = db;
  const opened = !own;
  try {
    if (opened) own = new DatabaseSync(DB, { readOnly: true });
    const mine = loadUsablePool(own);
    let pool = mine.filter((l) => sceneOf(l) === scene);
    if (pool.length < need * 2) {
      const rest = mine.filter((l) => !pool.includes(l));
      pool = pool.concat(shuffle(rest, random).slice(0, Math.max(8, need * 3) - pool.length));
    }
    if (pool.length === 0) {
      pool = own
        .prepare("SELECT text FROM imitation WHERE quality='good' AND tag='主人' AND length(text) BETWEEN 5 AND 34 ORDER BY RANDOM() LIMIT 40")
        .all()
        .map((r) => String(r.text))
        .filter(usable);
    }
    const scored = pool.map((l) => ({
      l,
      s: (sceneOf(l) === scene ? 2 : 0) + bigramOverlap(text, l) * 1.6 + random() * 1.4,
    }));
    scored.sort((a, b) => b.s - a.s);
    for (const x of scored) {
      if (out.length >= n) break;
      if (!out.includes(x.l)) out.push(x.l);
    }
    return { scene, lines: out.slice(0, n) };
  } catch {
    return { scene, lines: out.slice(0, n) };
  } finally {
    if (opened && own) try { own.close(); } catch {}
  }
}

/** 进提示词的那一小块：3 句小鱼声线与真人口气样本（~80 字），不堆说教 */
export function voiceLines(text, opts = {}) {
  const { lines } = sampleLines(text, opts);
  if (lines.length === 0) return [];
  return [
    '[我平时随口说话的调调（参考短促节奏与不端水，别照抄原句）]',
    ...lines.map((l) => `- ${l}`),
  ];
}

export function selfVoiceStats() {
  const s = loadSelfVoice();
  const pairs = s.pairs || [];
  return { total: pairs.length, seeds: pairs.filter((p) => p.seed).length, learned: pairs.filter((p) => !p.seed).length };
}
