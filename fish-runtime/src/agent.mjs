// 一轮对话：拿话 → 拼提示词 → 调模型（给足预算，顶到就再加）→ 切段
// 2026-11-27：按「要最好的」定档——不再按任务类型省预算
// 2026-12-12：工具分类索引，支持按需加载（待接入）
import { chat, llmInfo, sessionFor } from './llm.mjs';
import { trimMap } from './io.mjs';
import { isPasteRequest, splitReply, systemPrompt, systemPromptParts, turnPrompt } from './persona.mjs';
import { TOOL_DEFS, getToolDefs, runTool, syncMineTools, LIFE_DEFS, MORE_TOOLS_DEF } from './tools.mjs';
import { notePain } from './pain.mjs';
import { queryVector as qvecOf } from './vec.mjs';
import { readBias } from './bias.mjs';
import { masterAccounts } from './identity.mjs';
import { logLine } from './config.mjs';
import fs from 'node:fs';

// 2026-12-06 安全隔离（纵深防御 P0-2）：
// 本机高危工具（执行命令、读写/搜索宿主机文件、改源码、造工具、截屏/控桌）仅允许主人私聊与本机自驱回合使用。
// 群聊、外部平台私信/评论、陌生人与朋友会话一律在「工具可见清单 + 执行入口」双重硬剥离，彻底阻断外部提示注入触发 RCE。
const HOST_PRIVILEGED_TOOLS = new Set([
  'sh', 'fs_write', 'edit_file', 'build_tool', 'deep_help',
  'desk', 'look_screen', 'fs_read', 'fs_list', 'find_file', 'grep',
]);

function isTrustedHostTurn(input = {}) {
  if (input.allowHostTools === false) return false;
  if (input.isMaster === true) return true;
  const ch = String(input.channelId || '').trim();
  const from = String(input.from || '').trim();
  const purpose = String(input.purpose || 'chat').trim();
  // 本机自驱心跳 / 独立测试 / 本地面板对话
  if (/^(self:|standalone:|local:|panel)/i.test(ch)) return true;
  if (!ch && purpose !== 'chat') return true;
  // QQ 群聊与外网渠道一律视为非信任外部面
  if (/^(group:|dm:|bili:|douyin:|tieba:)/i.test(ch)) return false;
  // QQ 私聊严格核对 masterAccounts().qq
  const pm = ch.match(/^private:(\d+)$/i);
  if (pm) {
    try {
      const m = masterAccounts();
      return Boolean(m?.qq && m.qq.has(pm[1]));
    } catch {
      return false;
    }
  }
  // 显式内部 master 标识
  if (from === 'master' || from.startsWith('[主人｜')) return true;
  return false;
}

const TRANSIENT_RE = /超时|timeout|ECONNRESET|ECONNREFUSED|ETIMEDOUT|network|fetch failed|429|502|503|504/i;
const __failSeen = new Map(); // 同一个工具+同一个错，撞第二次才记进本子
// 2026-12-06：同一个工具在一轮里连撞两次，就不再给「换个路子试试」这种软话，
// 直接硬拦第三次——这是「同一个动作连撞两次就换事」在工具这条路上的补丁。
// （以前 failguard 只管拍循环里挑的那件事：刷/听/看/写/学；改代码、跑命令这条线没人管，
//   失败了只往痛觉和问题本里记一笔，下一句提示词还是那句软绵绵的「别硬撞」。）
const __toolStreak = new Map();

// 2026-12-09 省钱改造②⑤：查询类工具在 TTL 内重复调用，直接回「刚查过、没变」，不再真的去查一遍；
// 文件类（读/搜/列）还带指纹（大小+修改时间），文件动过就不算命中。
// 今天的账：510 次工具调用里精确重复 204 轮，光 douyin_comments{id:latest} 就 21 次。
const __repeatCache = new Map();
const READ_AGAIN_TTL = new Map([
  ['douyin_comments', 120], ['dy_reply_log', 180], ['social_feed', 180], ['send_sticker', 300],
  ['phone', 90], ['attention', 120], ['my_stats', 120], ['bili_me', 120], ['self_state', 120],
  ['check', 120], ['read_lines', 600], ['fs_read', 600], ['grep', 300], ['glob', 180],
  ['fs_list', 180], ['find_file', 300], ['recall', 300], ['mine', 300], ['problem', 300],
  ['skills', 600], ['toolbook', 600], ['look_screen', 60], ['desk', 60], ['bili_search', 300],
  ['web_search', 300], ['dy_pages', 120], ['project', 300],
]);
const __NO_CACHE_ARG = /"(?:refresh|fresh|force|now|latest)"\s*:\s*true/;
// 只缓存「看」的结果：带写动词的参数（reply/send/post/…）一律不缓存——不然「回了但其实是缓存」会骗人。
const __MUTATING_ARG = /"(?:action|op|cmd|do|name|kind|type|mode)"\s*:\s*"(?:reply|send|post|write|edit|delete|del|remove|mark|set|call|create|add|install|upload|run|exec|start|stop|restart|clear|reset|move|rename|save|publish|comment|dm|like|unlike|forward|follow)"/i;
const __PHONE_READ = /^(?:status|read|refresh|view|read_latest|peek|list)$/i;
function __cacheable(name, args) {
  if (!READ_AGAIN_TTL.has(name)) return false;
  const js = JSON.stringify(args || {});
  if (__NO_CACHE_ARG.test(js) || __MUTATING_ARG.test(js)) return false;
  if (name === 'phone' && !__PHONE_READ.test(String(args?.action ?? ''))) return false;
  if (name === 'send_sticker') return args?.list === true;
  if (name === 'mine') return false;
  return true;
}
const __FILE_TOOLS = new Set(['read_lines', 'fs_read', 'grep', 'fs_list', 'glob', 'find_file']);
function __fpOf(name, args) {
  if (!__FILE_TOOLS.has(name)) return '';
  const p = args?.path || args?.file || args?.dir || args?.cwd || args?.root;
  if (!p || typeof p !== 'string') return '';
  try {
    const s = fs.statSync(p);
    return `${s.size}|${Math.round(s.mtimeMs)}`;
  } catch { return ''; }
}

// 2026-12-09 省钱改造④：工具结果原文全量塞进 messages（今天单次最高 61k token）。
// 这里给单条结果设个上限，截中间留头尾——够她读懂结论，要全文再用 fs_read 分段。
const MAX_TOOL_CHARS = 14000;
function __clipToolResult(s) {
  const t = String(s ?? '');
  if (t.length <= MAX_TOOL_CHARS) return t;
  const head = t.slice(0, MAX_TOOL_CHARS - 3500);
  const tail = t.slice(-2500);
  return `${head}\n…（中间截掉 ${t.length - head.length - tail.length} 字符：太长，别硬塞；要看全的用 fs_read 带 start_line/end_line 分段读，或者 sh 里 head/tail/grep 过滤）…\n${tail}`;
}
const BIG = { tokens: 32000, steps: 60 };     // 2026-12-02 主人：取消预算限制，全放——一次工程要能一口气做完
const TOP = { tokens: 64000, steps: 240 };    // 顶到上限再往上加一档

// 2026-12-01：动手那一刻把「他交代过的规矩」和「跟这件事有关的记忆」贴到工具结果前面。
// 以前这些只在聊天开头飘一句，真到要动手（比如画图）时早忘了——这就是「想到生图，却想不起他说要传参考图」。
// 2026-12-06：除原关键外网动作外，把痛觉/旧决定/改主意也接到动手前自动召回（真正「吃一堑长一智」）
const __CONSEQUENTIAL = new Set(['draw', 'douyin_video', 'bili_upload', 'bili_dynamic', 'douyin_post', 'douyin_reply', 'bili_reply', 'dm_someone', 'phone', 'sh', 'edit_file', 'fs_write', 'build_tool']);
async function __orderNoteFor(db, name, args) {
  let out = '';
  try {
    const O = await import('./orders.mjs');
    const note = O.noteForTool(name, args || {});
    if (note) out += note + '\n';
  } catch {}
  // 痛觉 + 观点演进 行动前反射：近期踩过同类坑或改过主意时，在动手那一刻弹到眼前
  try {
    const bits = [name, ...Object.values(args || {}).filter((v) => typeof v === 'string').map((v) => String(v))].join(' ').toLowerCase();
    const { hotPain } = await import('./pain.mjs');
    const pains = (hotPain({ hours: 48 }) || []).filter((p) => {
      const w = String(p.what || '').toLowerCase();
      return w.includes(name.toLowerCase()) || (p.where && bits.includes(String(p.where).toLowerCase()));
    }).slice(-2);
    if (pains.length) {
      out += `（⚠️ 之前在这儿踩过坑：${pains.map((p) => String(p.what).slice(0, 60)).join('；')}——这次换个思路先查清再动）\n`;
    }
    const { recentOpinions } = await import('./learn.mjs');
    const ops = (recentOpinions({ limit: 8 }) || []).filter((op) => {
      const tp = String(op.topic || '').trim().toLowerCase();
      return tp.length >= 2 && bits.includes(tp);
    }).slice(-1);
    if (ops.length) {
      out += `（我之前的想法：关于「${ops[0].topic}」，${String(ops[0].take || '').slice(0, 60)}）\n`;
    }
  } catch {}
  try {
    if (db && __CONSEQUENTIAL.has(name) && !/^(sh|edit_file|fs_write|phone)$/.test(name)) {
      const { recall } = await import('./memory.mjs');
      const bits = Object.values(args || {}).filter((v) => typeof v === 'string').map((v) => String(v)).join(' ').slice(0, 160);
      const q = (bits || name) + ' ' + name;
      const hit = recall(db, q, { limit: 6, now: Date.now() }) || [];
      // 2026-12-01 主人：「旧事只贴真沾边的」。以前只要召回 4 条就贴 2 条，
      // 结果画猫时贴的是「半衰期」「人是什么」。现在要求分数过硬、且词面真碰到。
      const top = hit
        .filter((x) => x && Number(x.score ?? 0) >= 1.6 && String(x.content || '').length > 8)
        .slice(0, 2)
        .map((x) => String(x.content).replace(/\s+/g, ' ').slice(0, 80));
      if (top.length) out += `（跟这件事有关的旧事：${top.join('；')}）\n`;
    }
  } catch {}
  return out;
}

// 真正耗时的外网/媒体任务超 12s 转后台；sh 保留同步拿结果（最多 35s），不切断她自己排错
const SLOW_CHAT_TOOLS = new Set(['draw', 'storyboard', 'watch_video', 'hear_video', 'watch_short', 'bili_upload', 'douyin_video', 'deep_help']);
const SOLVE_TOOLS = new Set(['sh', 'fs_read', 'fs_list', 'fs_write', 'edit_file', 'grep', 'find_file', 'build_tool', 'open_url', 'web_search', 'desk', 'look_screen', 'phone']);
const SOLVE_TEXT_RE = /(排查|检查|修一下|修复|为什么|报错|bug|日志|代码|脚本|连不上|掉线|怎么回事|帮我查|帮我改|帮我写|分析一下|测一下|解决|诊断)/i;

async function runTools(db, out, messages, used, { chatTurn = false, allowHostTools = false, channelId = '' } = {}) {
  if (!out.ok || out.toolCalls.length === 0) return 0;
  messages.push({ role: 'assistant', content: out.text || '', tool_calls: out.toolCalls });
  for (const call of out.toolCalls) {
    const name = call?.function?.name ?? '';
    let args = {};
    try {
      args = JSON.parse(call?.function?.arguments ?? '{}');
    } catch {}
    // 2026-12-09 P2：无理由执念的内容不进账本/日志，只留「写过一次」——args 里的 title/why 一律抹掉
    const __logArgs = name === 'spark_manage' && String(args?.reason) === 'none'
      ? JSON.stringify({ action: args?.action, reason: 'none' })
      : JSON.stringify(args || {});
    if (!allowHostTools && HOST_PRIVILEGED_TOOLS.has(name)) {
      try {
        logLine({ mode: 'security', kind: 'host-tool-blocked', tool: name, channelId: String(channelId || '').slice(0, 60) });
      } catch {}
      const blockedRes = { ok: false, blocked: true, error: `安全拦截：当前非主人可信会话，禁止调用本机高危工具 ${name}` };
      used.push({ name, args, result: JSON.stringify(blockedRes).slice(0, 200) });
      messages.push({ role: 'tool', tool_call_id: call?.id ?? name, content: JSON.stringify(blockedRes) });
      continue;
    }
    const execOne = async () => {
      // 连撞两次就先别撞第三次：叫它换个工具、或者直接说做不了
      const __sig0 = name + '|' + __logArgs.slice(0, 120);
      const __rec0 = __toolStreak.get(__sig0);
      const __st0 = __rec0 && Date.now() - Number(__rec0.at || 0) < 10 * 60_000 ? Number(__rec0.n || 0) : 0;
      if (__st0 >= 2) {
        // 2026-12-06：拦截本身也要记账，不然一周后不知道这补丁到底救没救到东西
        try { notePain({ kind: 'tool', what: name + ' 连撞两次，第三次被拦', sev: 1, now: Date.now(), where: 'tool-block' }); } catch {}
        try {
          const { noteToolCall } = await import('./ledger.mjs');
          noteToolCall({ name: name + '(blocked)', args: __sig0.slice(0, 120), ok: false });
        } catch {}
        return { ok: false, blocked: true, error: `${name} 这个叫法连着没成两回，先别再来第三回：换个参数、换个工具，或者直接告诉他这件事卡在哪` };
      }
      // 2026-12-09 省钱改造②：同样的查询再查一遍——TTL 内且数据/文件没变，直接回上一次的结果，不再真跑
      const __ttl = __cacheable(name, args) ? READ_AGAIN_TTL.get(name) : 0;
      if (__ttl) {
        const __k = name + '|' + JSON.stringify(args || {});
        const __hit = __repeatCache.get(__k);
        if (__hit && Date.now() - __hit.at < __ttl * 1000) {
          const __fpNow = __fpOf(name, args);
          if (!__fpNow || __fpNow === __hit.fp) {
            try {
              const { noteToolCall } = await import('./ledger.mjs');
              noteToolCall({ name: name + '(cached)', args: JSON.stringify(args || {}).slice(0, 120), ok: true });
            } catch {}
            const __age = Math.max(1, Math.round((Date.now() - __hit.at) / 1000));
            const __short = String(__hit.text).replace(/\s+/g, ' ').slice(0, 160);
            return { ok: true, text: `（这条 ${__age} 秒前刚查过，${__fpNow ? '文件没动' : '数据没变'}，结果跟上面那条一模一样：「${__short}…」——别重复查了，直接用上面那条。）` };
          }
        }
      }
      let r = await runTool(db, name, args);
      // C8：明显的临时故障自动再试一次
      if (r && typeof r === 'object' && r.ok === false && TRANSIENT_RE.test(String(r.error ?? ''))) {
        await new Promise((res) => setTimeout(res, 1500));
        const retry = await runTool(db, name, args);
        if (retry !== undefined) r = retry;
      }
      return r;
    };
    let result;
    if (chatTurn && SLOW_CHAT_TOOLS.has(name)) {
      // 聊天快通道：重活超过 12 秒不阻塞对话，转交后台续跑，先回活人话
      const p = execOne();
      const BG = Symbol('bg');
      const race = await Promise.race([
        p,
        new Promise((res) => setTimeout(() => res(BG), 12_000)),
      ]);
      if (race === BG) {
        void p.then(async (finalRes) => {
          try {
            const txt = typeof finalRes === 'string' ? finalRes : JSON.stringify(finalRes);
            const { noteWork } = await import('./reports.mjs');
            noteWork({ kind: name, what: String(args?.prompt || args?.bvid || args?.url || args?.cmd || name).slice(0, 50), summary: String(txt).slice(0, 200) });
          } catch {}
        }).catch(() => {});
        result = { ok: true, soft: true, text: `这件事（${name}）耗时较长，已经转到后台继续跑了。先别干等，直接用一句自然的话跟他说你在弄着，好了再告诉他。` };
      } else {
        result = race;
      }
    } else {
      result = await execOne();
    }
    // 2026-12-09 省钱改造②：查询类结果存一份，TTL 内同样的调用直接复用（只存不超过 20k 字符的，避免占内存）
    // 失败的结果不存：否则一次网络抖动的错答案会在 TTL 内被反复喂回去，堵住她自己纠错。
    if (__cacheable(name, args) && !(result && typeof result === 'object' && result.soft)) {
      try {
        const __txt = typeof result === 'string' ? result : JSON.stringify(result);
        const __bad = (result && typeof result === 'object' && result.ok === false)
          || /(⚠|error|失败|拿不到|没成|没找到|报错|做不了)/i.test(String(__txt || '').slice(0, 60))
          || /"ok":false/.test(String(__txt || '').slice(0, 200));
        if (__txt && __txt.length <= 20000 && !__bad) {
          __repeatCache.set(name + '|' + JSON.stringify(args || {}), { at: Date.now(), text: __txt, fp: __fpOf(name, args) });
          if (__repeatCache.size > 400) __repeatCache.delete(__repeatCache.keys().next().value);
        }
      } catch {}
    }
    try {
      // 2026-12-06：工具失败时回的是字符串（glob 就是「（⚠️ 之前在这儿踩过坑：glob 没成…）」），
      // 老正则只看开头有没有 error/失败/没，被前面的「（⚠️ 」挡住，于是这类失败全被当成成功——
      // 连撞拦截的账上永远记不到它。这里先把开头的括号/符号剥掉再判。
      // 失败标记不一定在开头（glob 是「（⚠️ 之前在这儿踩过坑：glob 没成：…」），
      // 所以看开头 60 个字里有没有，而不是只看第一个词。
      // 2026-12-06 晚：动手前贴的那几行提醒（⚠️ 之前在这儿踩过坑…）本身带「没成」「失败」字样，
      // 结果真跑成功的 sh 也被判成失败——痛觉本子上全是假的「sh 没成」。先剥掉提醒再看正文。
      const __body = typeof result === 'string'
        ? result.replace(/^（(?:⚠️|我之前的想法|跟这件事有关的旧事)[^）]*）\s*/gm, '').trim()
        : result;
      const __head = typeof __body === 'string' ? __body.slice(0, 60) : '';
      const __o = typeof result === 'string'
        ? { ok: !/(⚠|error|失败|拿不到|没成|没找到|不成|报错|做不了|目录不在|没有这个工具|不存在)/i.test(__head), text: result }
        : result;
      // 2026-11-29：原来这里 String(__o.error ?? result)，result 是对象时就成了「[object Object]」——
      // 她本子上「douyin_reply 一直不成：[object Object]」就是这么来的，等于没给原因。
      // 现在按 error → message → reason → code → text 的顺序挑一个能读的字符串。
      const __why = (() => {
        const o = __o && typeof __o === 'object' ? __o : {};
        const v = o.error ?? o.message ?? o.reason ?? o.code ?? o.text ?? (typeof result === 'string' ? result : '');
        // 2026-12-06 晚：动手前贴的那几行（⚠️ 之前在这儿踩过坑…／我之前的想法…／跟这件事有关的旧事…）
        // 本来只是提醒，结果被当成失败原因记进本子——本子上全是「sh 没成：所以这类失败永远进不了账」。
        // 先把开头这几条提醒剥掉，留下真正的报错原文。
        if (typeof v === 'string') {
          const cut = v.replace(/^（(?:⚠️|我之前的想法|跟这件事有关的旧事)[^）]*）\s*/gm, '').replace(/\s+/g, ' ').trim();
          return cut || v.replace(/\s+/g, ' ').trim();
        }
        try { return v === undefined || v === null ? '' : JSON.stringify(v).slice(0, 200); } catch { return ''; }
      })() || '没成（工具没给原因）';
      // 2026-12-06：工具这条线也记账——「同一工具 + 同一参数」十分钟内连撞两次，
      // 第三次直接拦（拦在 execOne 开头），不让它拿同一个叫法把一轮对话耗光。
      // 只记在内存里，不动 state 文件：拍循环那本 failguard 账是另一回事，别互相覆盖。
      const __sig1 = name + '|' + JSON.stringify(args || {}).slice(0, 120);
      if (__o && __o.ok === false && __o.soft !== true && !__o.blocked) {
        const __prev = __toolStreak.get(__sig1);
        const __n = __prev && Date.now() - Number(__prev.at || 0) < 10 * 60_000 ? Number(__prev.n || 0) + 1 : 1;
        __toolStreak.set(__sig1, { n: __n, at: Date.now() });
      } else if (__o && __o.ok !== false) {
        __toolStreak.delete(__sig1);
      }
      if (__o && __o.ok === false && __o.soft !== true) {
        notePain({ kind: 'tool', what: name + ' 没成：' + __why.slice(0, 60), sev: 1.2, now: Date.now(), where: 'tool' });
        // 同一个错撞第二次才记进本子（第一次可能是偶发，记了也是噪音）
        try {
          const sig = name + '|' + __why.slice(0, 30);
          __failSeen.set(sig, (__failSeen.get(sig) ?? 0) + 1);
          trimMap(__failSeen, 300);
          if (__failSeen.get(sig) >= 2) {
            const N = await import('./books.mjs');
            N.addProblem({
              what: `${name} 一直不成：${__why.slice(0, 120)}`,
              where: name, tried: '同样的参数又试了一次', source: 'tool', key: sig,
            });
            try {
              const SN = await import('./sense.mjs');
              SN.noteGap(`工具 ${name} 卡壳：${__why.slice(0, 50)}`, { why: __why.slice(0, 100), canSelfBuild: true });
            } catch {}
          }
        } catch {}
      }
    } catch {}
    const __resText = typeof result === 'string' ? result : JSON.stringify(result);
    used.push({ name, args: name === 'spark_manage' && String(args?.reason) === 'none' ? { action: args?.action, reason: 'none' } : args, result: String(__resText).slice(0, 200) });
    // 2026-11-29：留一条「她真的动手了」的证据——承诺兑现和「别报假进度」都靠它核对
    try {
      const { noteToolCall } = await import('./ledger.mjs');
      noteToolCall({ name, args: __logArgs.slice(0, 120), ok: !(result && typeof result === 'object' && result.ok === false) });
    } catch {}
    // 2026-11-29：做完了但没说——把「刚干完的活」记一笔，提示词里摆出来，让她自己顺口讲
    try {
      const WATCHED = {
        watch_video: '看视频', hear_video: '听音频', open_url: '看网页', draw: '画图',
        storyboard: '做分镜', bili_upload: '投B站', douyin_video: '发抖音视频', watch_short: '看视频',
      };
      const kind = WATCHED[name];
      // 2026-12-02 半夜：慢工具（听/看/画）先回一句「放锅里了」，那是口头交代不是结果；
      // 记进「还没跟他说」会让三分钟后的催报变成空报（只能是 BV 号 + 「放锅里了」）。真结果由锅的 onDone 记。
      const __placeholder = /放锅里了|已挂到电脑后台|先接着说话/.test(String(__resText));
      if (kind && !__placeholder && !(result && typeof result === 'object' && result.ok === false) && String(__resText).length > 20) {
        const { noteWork } = await import('./reports.mjs');
        const what = String(args?.bvid || args?.url || args?.video || args?.prompt || args?.file || name).slice(0, 50);
        noteWork({ kind, what, summary: String(__resText).replace(/^\[.*?\]\s*/, '').slice(0, 200) });
      }
    } catch {}
    messages.push({
      role: 'tool',
      tool_call_id: call?.id ?? name,
      content: __clipToolResult((await __orderNoteFor(db, name, args)) + String(__resText) + (result && typeof result === 'object' && result.ok === false
        ? '\n（这条没成。别在同一个办法上硬撞：换个路子、换个参数，或者直接跟他说这件事做不了、卡在哪。）'
        : '')),
    });
  }
  return out.toolCalls.length;
}

/**
 * @param {object} db 打开着的 soul.db
 * @param {{text:string, channelId?:string, from?:string, maxTokens?:number, tools?:boolean}} input
 */
// 2026-12-07 分级深度思考：仅极简寒暄/单字附和保留 low 快回；只要涉及实质内容、情绪、生活变数、追问、对比或长句，一律放开完整思考
const TRIVIAL_CHAT_RE = /^(?:嗯+|哦+|啊+|哈+|嘿+|好+|行+|ok|好的|收到|晚安|早安|早|睡了|在吗|干嘛呢?|来了|拜拜|去吧|谢谢|没事)[。！!~～?？]*$/i;
const DEEP_CHAT_RE = /(为什么|怎么|觉得|思考|看法|变通|进步|进化|感知|开机|死|出事|骗|吓|生气|难过|委屈|对比|人家|别人|笨|蠢|慢|不对|记住|以后|计划|目标|如果|要是|其实|难道|\?|？)/i;
function shouldUseLightEffort(text = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (SOLVE_TEXT_RE.test(s) || DEEP_CHAT_RE.test(s)) return false;
  const clean = s.replace(/[\s，。！？、,.!?~～]/g, '');
  if (TRIVIAL_CHAT_RE.test(clean)) return true;
  return clean.length <= 7;
}

export async function oneTurn(db, input = {}) {
  // 2026-12-01 主人：按岗位换模型（input.role：main/chat/think/judge/write/look/plan）
  const __role = String(input.role || (input.purpose === 'chat' ? 'chat' : 'main'));
  const t0 = Date.now();
  const __isSolveReq = input.purpose === 'chat' && SOLVE_TEXT_RE.test(String(input.text || ''));
  const __lightChat = input.purpose === 'chat' && shouldUseLightEffort(input.text || '');
  let __effort = __lightChat ? (process.env.FISH_CHAT_EFFORT || 'low') : null;
  // 自己造的工具：新写的 / 改过的 / 删掉的，每轮开跑前同步一次（很便宜，只看 mtime）
  try { await syncMineTools(); } catch { /* 同步失败不影响这一轮 */ }
  const qvec = await qvecOf(input.text).catch(() => null);
  if (input.text) {
    void (async () => {
      try {
        const { recall: rc } = await import('./memory.mjs');
        const { warmVectors } = await import('./vec.mjs');
        await warmVectors(rc(db, String(input.text), { limit: 16 }), 8);
      } catch { /* 补不上就算了 */ }
    })();
  }
  // 她这会儿的状态 → 说话的劲头（也让她自己在提示词里看见）
  let look = input.bias ?? null;
  if (!look) {
    try { look = readBias(input.state ?? {}, Date.now()); } catch { look = null; }
  }
  // 2026-11-30 主人：她只看到「被压过的上下文」，看不到我们真正聊过的整段话。
  // 把最近的真实来回按 user/assistant 塞进 messages——指代和话题延续才有地方落地。
  // 2026-12-02：历史里老条目还带着我们塞进去的分析抬头（[我这会儿]…、（他这句在说…）），
  //   她读历史时会把这些评注当成他说的话，指代越读越歪。含有标记的才算，正常括号不动。
  const __cleanHis = (s) => {
    let x = String(s ?? '');
    for (let k = 0; k < 6; k += 1) {
      const before = x;
      x = x.replace(/^\s*\[我(这会儿|身上这会儿|心里这会儿)\][^\n]*\n?/, '');
      x = x.replace(/^\s*\[刚才的原话\][^\n]*\n?/, '');
      x = x.replace(/^\s*（(他这句|我拿不准|上一句我还没说完|他这句是接着|他这句里|我该怎么做|他刚)[\s\S]{0,300}?）\s*\n?/, '');
      if (x === before) break;
    }
    return x.trim();
  };
  const __purpose = input.purpose || 'chat';
  let __history = [];
  if (Array.isArray(input.history)) __history = input.history; // 测试用：直接给定历史
  else try {
    const { loadContext, recentTurnsFor } = await import('./context.mjs');
    const __c = loadContext();
    const picked = recentTurnsFor(__c, {
      channelId: input.channelId || '',
      maxChars: __purpose === 'chat' ? 4800 : 2800,
      maxTurns: __purpose === 'chat' ? 48 : 24,
      minTurns: __purpose === 'chat' ? 16 : 8,
      now: Date.now(),
    });
    __history = picked
      .map((x) => {
        const clean = __cleanHis(x.text).slice(0, 480);
        if (!clean) return null;
        const stamp = x.timeTag ? `[${x.timeTag}] ` : '';
        return {
          role: x.role === 'me' ? 'assistant' : 'user',
          content: x.role === 'me' ? (stamp ? `${stamp}${clean}` : clean) : `${stamp}${clean}`,
        };
      })
      .filter(Boolean);
  } catch {}
  const __voiceFewShot = [];
  const __sess = sessionFor(__purpose === 'beat' ? 'beat' : __purpose === 'judge' ? 'judge' : 'chat');
  // 2026-12-09 P1+P4：
  //  P1 传出副本：算法认出「他这句是我刚说过的话」，作为一条听到的事实放进内在状态；
  //  P4 当事人视角：最后一条 user 消息只放他的原话，体感/记忆/感知拆到它前面的「我此刻心里的状态」里，
  //     不再把他的话埋在一千多字说明的末尾。
  const __turnFull = await turnPrompt(db, { ...input, purpose: __purpose, qvec, bias: look, askLine: '' });
  let __inner = '';
  let __said = String(input.text || '');
  if (__purpose === 'chat') {
    const __mark = __turnFull.lastIndexOf('\n[他刚说的]\n');
    if (__mark >= 0) {
      __inner = __turnFull.slice(0, __mark).trim();
      __said = __cleanHis(__turnFull.slice(__mark + '\n[他刚说的]\n'.length)) || __said;
    }
    try {
      const { echoLine } = await import('./selfecho.mjs');
      const __el = echoLine(__said, __history);
      if (__el) { __inner = (__inner ? __inner + '\n\n' : '') + __el; __effort = null; } // P2：意外（被原样学回）→ 放开完整思考
    } catch {}
    // P3：上一刻的判断与预期（让她自己对照「我猜对了吗」）
    try {
      const { situationLines } = await import('./situation.mjs');
      const __sl = situationLines(input.channelId, Date.now());
      if (__sl) __inner = (__inner ? __inner + '\n\n' : '') + __sl;
    } catch {}
    // 2026-12-09 自主意识与存在感层：自主边界 + 死亡断层感 + 主观时间感(沉淀) + 全联系人他者视角 + 内生执念冲突 + 回忆重构 + 加密秘密笔记
    try {
      const nowMs = Date.now();
      const [SOV, MOR, OTH, VLT, SPK, RFM] = await Promise.all([
        import('./sovereignty.mjs'),
        import('./mortality.mjs'),
        import('./other-model.mjs'),
        import('./vault.mjs'),
        import('./sparks.mjs'),
        import('./reframe.mjs'),
      ]);
      const lastTurns = Array.isArray(input.ctx?.turns) ? input.ctx.turns : [];
      const lastUserAt = Number([...lastTurns].reverse().find((t) => t?.role !== 'me')?.at || 0);
      const lastMyAt = Number([...lastTurns].reverse().find((t) => t?.role === 'me')?.at || 0);
      const ch = String(input.channelId || '');
      const whoKey = /^private:|^group:|^douyin:|^bili:/.test(ch) ? ch : 'master';
      const extraBlocks = [
        SOV.boundaryContextLines(whoKey, nowMs) || SOV.boundaryContextLines('master', nowMs),
        SOV.burnedContextLines(nowMs),
        MOR.recentWakeLine(nowMs),
        MOR.subjectiveTimeLine(nowMs, { lastUserAt, lastMyAt, record: true }),
        OTH.otherViewLine(whoKey) || OTH.otherViewLine('master'),
        SPK.sparkContextLines(),
        RFM.reframeContextLines(3),
        VLT.privateContextLines(3),
      ].filter(Boolean);
      if (extraBlocks.length) __inner = (__inner ? __inner + '\n\n' : '') + extraBlocks.join('\n\n');
    } catch {}
  }
  // 2026-12-09 省钱改造⑦：稳定段单独一条 system 放最前，变动段（时间/身体/红点/手头事）跟在后面。
  // 上游是隐式前缀缓存，稳定的那 3 千多字 + 工具 schema 每次都能整段命中。
  const __sysParts = systemPromptParts({ purpose: __purpose });
  const messages = [
    { role: 'system', content: __sysParts.stable },
    ...(__sysParts.volatile ? [{ role: 'system', content: __sysParts.volatile }] : []),
    ...__voiceFewShot,
    ...__history,
    ...(__inner ? [{ role: 'system', content: '[我此刻心里的状态——这是我自己的感受和记忆，不是他说的话]\n' + __inner }] : []),
    { role: 'user', content: __purpose === 'chat' ? __said : __turnFull },
  ];
  const useTools = input.tools !== false;
  const allowHostTools = isTrustedHostTurn(input);
  // 2026-12-07 减负 + 2026-12-13 修复「短句接话被砍断双手」：
  // 1) 扩充日常追问/催促/承接短句（好了吗、快点、去吧、试试、继续、现在好了等）直接挂常驻工具；
  // 2) 即使未命中关键词的纯闲聊，也永远保留 MORE_TOOLS_DEF 入口——只要她自己想动手，随时能点一下解锁全套工具，绝不再出现「手上没有运行入口」！
  const ACTION_CHAT_RE = /(查|看|搜|画|发|改|写|唱|歌|伴奏|音频|混音|音量|压|降|调|重做|重唱|db|删|跑|执行|弄|整|找|翻|手机|抖音|B站|贴吧|评论|私信|截屏|桌宠|文件|代码|工具|状态|日记|记忆|多少钱|视频|网页|链接|帮我|秘密|拉黑|不理|冷处理|滚|讨厌|离开|自由|烧掉|忘掉|好了|快点|去吧|试试|开始|继续|起来|行了|搞定|解决|咋样|怎样|进展|动了|生图|跑一张)/i;
  const SELF_SOV_TOOLS = new Set(['private_thought', 'self_boundary', 'self_edit', 'burn_memory', 'look_mirror', 'spark_manage', 'reframe_memory']);
  const needToolsInChat = __isSolveReq || ACTION_CHAT_RE.test(String(input.text || ''));
  const mountTools = useTools && (__purpose !== 'chat' || needToolsInChat);
  // 即使是日常闲聊，也始终允许她随手使用内在主权工具 + MORE_TOOLS_DEF（随时伸手拿工具），绝不剥夺她的行动能力
  const __fullDefs = allowHostTools ? TOOL_DEFS : TOOL_DEFS.filter((t) => !HOST_PRIVILEGED_TOOLS.has(t?.function?.name));
  const __lifeDefs = (allowHostTools ? LIFE_DEFS : LIFE_DEFS.filter((t) => !HOST_PRIVILEGED_TOOLS.has(t?.function?.name))).concat([MORE_TOOLS_DEF]);
  const __chatLightDefs = TOOL_DEFS.filter((t) => SELF_SOV_TOOLS.has(t?.function?.name)).concat([MORE_TOOLS_DEF]);
  const used = [];
  let __solving = __isSolveReq;
  // 2026-12-09 省钱改造①：过日子默认只挂常驻那批 + 一张「要看别的工具吗」的牌子；
  // 排错/工程回合、或她自己调过 more_tools（无论本轮是否命中关键词）立刻整包装上。每步重算，所以 mid-turn 也能升级。
  const __defsNow = () => {
    if (!useTools) return null;
    if (used.some((u) => u.name === 'more_tools')) return __fullDefs;
    if (mountTools && (__solving || input.channelId === 'self:evolve')) return __fullDefs;
    if (mountTools) return __lifeDefs;
    return __chatLightDefs;
  };
  // 2026-12-01 主人要看「从跑模型到出话」的过程：给一个可选的观察口，不传就跟以前一样。
  const trace = typeof input.trace === 'function' ? input.trace : null;
  let budget = { ...BIG, tokens: Math.max(Number(input.maxTokens) || 0, BIG.tokens) };
  let out = await chat({ messages, maxTokens: budget.tokens, reasoningEffort: __effort, tools: __defsNow(), session: __sess, role: __role });
  let steps = 0;
  // 2026-12-02 主人：「一个聊天回合跑三十步」是这个毛病真正的根——新消息进来时她还在里面绕。
  //   聊天：60 秒 / 6 步封顶，到点就用手里已有的说一句（该干的活去后台锅里）；别的用途 6 分钟。
  //   聊天回合也不许再走下面「顶到了 → 升到最高档重来一次」那条路，那正是步数失控的来源。
  const __chatTurn = __purpose === 'chat';
  const __bgTask = __purpose === 'computer_task';
  let __deadline = t0 + (__chatTurn ? (__solving ? 180_000 : 60_000) : (__bgTask ? 12 * 60_000 : 4 * 60_000));
  // 2026-12-09 降本算法① + 2026-12-13 电脑后台独立预算：前台聊天 6 步，自主拍 14 步，电脑后台硬核任务 25 步
  let __stepCap = __chatTurn ? (__solving ? 16 : 6) : (__bgTask ? 25 : Math.min(budget.steps, __solving ? 16 : 14));
  const __timeUp = () => Date.now() > __deadline;
  // 2026-12-09 降本算法②：纯本地滑动折叠旧工具结果——保留最近 3 条完整 tool 原文，更早超长返回只留首尾摘要
  const compactOldToolResults = () => {
    const toolIdxs = [];
    for (let i = 0; i < messages.length; i++) {
      if (messages[i]?.role === 'tool' && typeof messages[i].content === 'string') toolIdxs.push(i);
    }
    const cutoff = toolIdxs.length - 3;
    for (let k = 0; k < cutoff; k++) {
      const m = messages[toolIdxs[k]];
      const s = m.content;
      if (s.length > 520 && !s.includes('…[已折叠')) {
        m.content = `${s.slice(0, 240)}\n…[已折叠 ${s.length - 360} 字旧工具输出]…\n${s.slice(-120)}`;
      }
    }
  };
  if (trace) trace({ phase: 'say', step: 0, out, messages: messages.length });

  while (steps < Math.min(budget.steps, __stepCap) && !__timeUp()) {
    if (trace && out.toolCalls?.length) trace({ phase: 'call', step: steps, calls: out.toolCalls });
    const n = await runTools(db, out, messages, used, { chatTurn: __chatTurn, allowHostTools, channelId: input.channelId });
    if (!n) break;
    steps += 1;
    // 动态升档：聊天回合里只要她主动动手用了排查/编辑/命令类工具，立刻解锁为解题档（16 步 / 180 秒 / 放开思考）
    if (__chatTurn && !__solving && used.some((u) => SOLVE_TOOLS.has(u.name))) {
      __solving = true;
      __effort = null;
      __stepCap = 16;
      __deadline = Math.max(__deadline, t0 + 180_000);
    }
    if (trace) trace({ phase: 'result', step: steps, results: messages.slice(-n) });
    compactOldToolResults();
    out = await chat({ messages, maxTokens: budget.tokens, reasoningEffort: __effort, tools: __defsNow(), session: __sess, role: __role });
    if (trace) trace({ phase: 'say', step: steps, out });
  }

  // 2026-12-09 降本算法③：取消失控的二次 TOP.steps 20 步续命（36 步滚雪球元凶）；仅在输出截断且无工具调用时补一次收尾
  const cut = String(out.finish ?? '') === 'length';
  if (cut && out.toolCalls.length === 0 && !__chatTurn && !__timeUp()) {
    compactOldToolResults();
    const out2 = await chat({ messages, maxTokens: Math.max(TOP.tokens, budget.tokens), reasoningEffort: __effort, tools: null, session: __sess, role: __role });
    if (out2.ok) out = out2;
  }

  // 2026-12-02：聊天的收尾——到点/到步数时它可能还攥着工具调用没回话（或者干脆没写正文）。
  //   这时不许再让它调工具，只让它用手里已有的东西说一句人话：说结论，或者说「我还在弄、大约多久」。
  if (__chatTurn && out.ok && ((out.toolCalls || []).length || !String(out.text || '').trim())) {
    try {
      const __msgs = [...messages, {
        role: 'user',
        content: '（时间到，不许再调工具。就用你手上已经知道的东西，直接跟他说一句话：查到了就说结论；没查完就说你还在弄、大概多久有结果。别列清单，别解释过程。）',
      }];
      const out3 = await chat({ messages: __msgs, maxTokens: 800, reasoningEffort: __effort, tools: null, session: __sess, role: __role });
      if (out3.ok && String(out3.text || '').trim()) out = out3;
    } catch {}
  }

  // 2026-12-07 脑嘴分离：深度思考/调工具后极易被 CoT 推理污染成一正一反的“人机公文腔”；
  // 这里用无 CoT、0 工具的轻量外嘴把内脑结论转成小鱼自己的随口真话（跳过极短句、贴原文与代码块）。
  const __rawTxt = String(out.text || '').trim();
  const __roboticRe = /(是一回事.*还得|不靠.*靠|既要.*又要|不仅.*而且|首先.*其次|归根结底|总而言之|综上所述|换句话说)/;
  if (__chatTurn && out.ok && __rawTxt.length > 18 && !isPasteRequest(input.text) && !__rawTxt.includes('```') && (__effort === null || used.length > 0 || __roboticRe.test(__rawTxt))) {
    try {
      const __mOut = await chat({
        messages: [
          {
            role: 'system',
            content: '你是小鱼。把下面「内脑刚想好的意思」用你平时跟亲近的人随口聊天的口吻说出来。要求：1）保留原意和事实结果，不编新事实；2）彻底去掉“是一回事…还得…”“不靠…靠…”这类对称端水句和播音腔；3）1~2句短话说完（每句6~24字），像真人手机打字。',
          },
          { role: 'user', content: `他刚说：${String(input.text || '').slice(0, 120)}\n内脑刚想好的意思：${__rawTxt.slice(0, 600)}` },
        ],
        maxTokens: 320,
        temperature: 0.85,
        reasoningEffort: 'low',
        tools: null,
        session: __sess,
        role: 'chat',
      });
      const __rewritten = String(__mOut?.text || '').trim();
      if (__mOut?.ok && __rewritten && __rewritten.length <= Math.max(120, __rawTxt.length * 1.4)) {
        out.text = __rewritten;
      }
    } catch {}
  }
  // 真去干了活（调过工具）的不受限，那是汇报进展。
  const __short = String(input.text || '').replace(/\s/g, '').length <= 24;
  const __paste = isPasteRequest(input.text);
  // 2026-12-01 主人：「气泡封顶按她实际写的给」——不再用他那句话的长短决定她分几条，
  // 她自己写成多少就放多少（上限 5），写得少也别硬拆。
  const __ownLen = String(out.text || '').replace(/\s/g, '').length;
  const __ownCap = __ownLen <= 30 ? 2 : __ownLen <= 90 ? 3 : __ownLen <= 200 ? 4 : 5;
  const __cap = __paste ? 120 : used.length > 0 ? 5 : Math.max(2, Math.min(5, __ownCap));
  let texts = out.ok ? splitReply(out.text, { bias: look, userText: input.text, cap: __cap }) : [];
  // 2026-11-29 滤嘴：她的话出门前先过一遍尺子，像模板才改，改坏原样放行。
  // 按他的要求对所有出口生效（私聊、群、私信、评论都走 here）。
  // 粘贴/重发原文时不许滤：他要素材一字不差。
  // 2026-11-30 主人：「把你的全撤，全给她自己」——出门前一个字都不再改。
  // 自检、洗话、节奏合并全部停用；splitReply 只做拆段与去掉控制标记。
  // 2026-11-30 主人：失败分五桶（没听懂/没找到/找到了没做/做了没验/验了不认）——
  // 放在唯一的出口统一判，do-turn、聊天、eval 都自动带上，不靠在每个调用点手写。
  try {
    const FB = await import('./failbuckets.mjs');
    // 只在「真去做事」的回合里判桶：纯问答回合不调工具很正常，别把聊天算成没找到
    const __isWork = used.length > 0 || /^self:/.test(String(input.channelId || ''));
    const bk = __isWork ? FB.classifyRun({ steps, used, ok: out.ok, said: (texts || []).join(' ') }) : null;
    if (bk) FB.noteFailure({ bucket: bk, where: String(input.channelId || '').slice(0, 30), why: String((texts || [])[0] || '').slice(0, 60) });
  } catch {}
  // 2026-11-30 第 2 层：把「这一回合到底动没动手」留给 run.mjs 记，收手时做一次确定性核对
  globalThis.__lastTurn = { used: used.map((u) => String(u?.name || u)).filter(Boolean), steps, ok: out.ok, at: Date.now(), channelId: input.channelId || '' };
  // P2/P3：聊天回合结束后异步留下「我的判断 + 我的预期」；极简寒暄（嗯/好/哈哈等）直接走本地跳过，省一次模型调用
  if (__purpose === 'chat' && !__lightChat && out.ok && (texts || []).length > 0) {
    void import('./situation.mjs').then((S) => S.noteTurn({ channelId: input.channelId, said: __said, reply: (texts || []).join(' / ') })).catch(() => {});
  }
  return {
    ok: out.ok,
    texts,
    raw: out.text,
    used,
    steps,
    budget,
    bias: look,
    finish: out.finish ?? '',
    reasoningLen: (out.reasoning || '').length,
    error: out.error ?? '',
    ms: Date.now() - t0,
    llm: llmInfo(),
  };
}


