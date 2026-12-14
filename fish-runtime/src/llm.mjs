// 直连模型：opencode-go 的 Go 订阅端点（必须带 x-opencode-session）
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { opencodeKey, commandcodeKey, openaiKey, credRef, HOME } from './config.mjs';
import { roleChain, roleOf } from './roles.mjs';

// 2026-12-06 工程加固：同时支持环境变量与 .credentials.yaml 配置，完整兼容 openai / commandcode / opencode-go。
const CFG_PROVIDER = String(credRef('FISH_LLM_PROVIDER') || '').trim().toLowerCase();
const CFG_BASE = String(credRef('FISH_LLM_BASE') || '').trim().replace(/\/+$/, '');
const CFG_MODEL = String(credRef('FISH_LLM_MODEL') || '').trim();

const PROVIDER = CFG_PROVIDER
  || (commandcodeKey() ? 'commandcode' : (openaiKey() ? 'openai' : 'opencode-go'));
const BASE = CFG_BASE
  || (PROVIDER === 'commandcode'
    ? 'https://api.commandcode.ai/provider/v1'
    : (PROVIDER === 'opencode-go' ? 'https://opencode.ai/zen/go/v1' : 'https://api.openai.com/v1'));
const MODEL = CFG_MODEL || (PROVIDER === 'openai' ? 'deepseek-chat' : 'deepseek-v4.1-flash');

// 她嘴里的模型名是 opencode 那套，接到 Command Code 要换成带厂商前缀的 id
const CC_MODEL = {
  'deepseek-v4.1-flash': 'deepseek/deepseek-v4.1-flash',
  'deepseek-v4-pro': 'deepseek/deepseek-v4-pro',
  'deepseek-v4-flash': 'deepseek/deepseek-v4-flash',
  'qwen4-max': 'Qwen/Qwen3.8-Max',
  'qwen3.8-max': 'Qwen/Qwen3.8-Max',
  'glm-5.3': 'zai-org/GLM-5.4',
  'grok-4.7': 'xai/grok-4.7',
  'kimi-k3': 'moonshotai/Kimi-K3.1-Pro',
  'kimi-k3.1-pro': 'moonshotai/Kimi-K3.1-Pro',
  'glm-5.4': 'zai-org/GLM-5.4',
  'gemini-3.8-flash': 'google/gemini-3.8-flash',
  'minimax-m3': 'MiniMaxAI/MiniMax-M3',
};
function modelId(m) {
  if (PROVIDER !== 'commandcode') return m;
  const k = String(m || '');
  if (k.includes('/')) return k; // 已经带厂商前缀就别再套
  return CC_MODEL[k] || k;
}
function apiKey() {
  if (PROVIDER === 'commandcode') return commandcodeKey();
  if (PROVIDER === 'opencode-go') return opencodeKey();
  return openaiKey() || commandcodeKey() || opencodeKey();
}

// 一个进程一个稳定 session id；opencode-go 缺这个头会 400 MissingSessionID
const SESSION = randomUUID();
// 聊天和心跳要分开：同一个 session 里，长任务把短回话挤在后面。
const SESSIONS = new Map();
export function sessionFor(tag = 'main') {
  const k = String(tag || 'main');
  if (!SESSIONS.has(k)) SESSIONS.set(k, randomUUID());
  return SESSIONS.get(k);
}

export function llmInfo() {
  return { provider: PROVIDER, base: BASE, model: modelId(MODEL), session: SESSION, hasKey: apiKey().length > 0 };
}

// 2026-12-01 主人问「价目表怎么算的」：先记账。每次调用花了多少 token 都落一行，
// 以后价目不再拍脑袋，按「这类活平均花多少 token」反推。
const USAGE_DIR = join(HOME, 'fish-runtime', 'logs');
const USAGE_TODAY_FILE = join(HOME, 'fish-runtime', 'state', 'usage-today.json');
function noteUsage(row) {
  try {
    mkdirSync(USAGE_DIR, { recursive: true });
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // 2026-12-01 主人：日志文件太多，她自己要翻的时候不用猜去哪个。
    // 用量的行并进当天那一本（mode:'usage'），不再单开 usage-*.jsonl。
    appendFileSync(join(USAGE_DIR, `run-${day}.jsonl`), JSON.stringify({ mode: 'usage', at: Date.now(), ...row }) + '\n', 'utf8');
    // 2026-12-08：同步累计真实 token 花费到独立账本 usage-today.json（不与 state.json 争写锁，口径与 vital.mjs 一致：输入 1元/M、输出 2元/M）
    if (row.ok) {
      let cur = { day, calls: 0, pt: 0, ct: 0, spendYuan: 0 };
      try {
        const prev = JSON.parse(readFileSync(USAGE_TODAY_FILE, 'utf8'));
        if (prev && prev.day === day) cur = prev;
      } catch {}
      const pt = Number(row.pt || 0);
      const ct = Number(row.ct || 0);
      // 2026-12-09 省钱改造⑦配套：上游前缀缓存命中部分只按 1/10 计价，以前记账一律按 ¥1/M 算，
      // 等于把白拿的缓存也当全价记进账单——预算栏会虚高、也看不出改造到底省了多少。
      const cached = Math.min(pt, Number(row.cached || 0));
      const miss = Math.max(0, pt - cached);
      const yuan = (miss / 1e6) * 1 + (cached / 1e6) * 0.1 + (ct / 1e6) * 2;
      cur.calls = Number(cur.calls || 0) + 1;
      cur.pt = Number(cur.pt || 0) + pt;
      cur.ct = Number(cur.ct || 0) + ct;
      cur.spendYuan = Math.round((Number(cur.spendYuan || 0) + yuan) * 10000) / 10000;
      cur.updatedAt = Date.now();
      writeFileSync(USAGE_TODAY_FILE, JSON.stringify(cur), 'utf8');
    }
  } catch {}
}

/**
 * 2026-12-09 主人：`overloaded` 被当成额度撞顶，一撞就静默 10 分钟，上游只是**忙一下**她也跟着哑十
 * 分钟。拆开：只有真正表示「额度/余额/被限流」的词才触发长冷静，`overloaded`/`unavailable` 这种
 * 上游抖动走短退避（15s→45s→2min，最多 3 次），并且不记进 strikes。
 */
const TRANSIENT_RE = /(overloaded|service is overloaded|temporarily unavailable|unavailable|capacity)/i;
const QUOTA_RE = /(429|402|quota|额度|insufficient|balance|余额|rate.?limit|no available|not available|模型不可用|无可用)/i;

/**
 * 2026-12-01 主人让我查今天的运行：`logs\usage-2026-12-01.jsonl` 里 301 次失败、286 次是 429，
 * 撞顶的那几秒里一秒连撞三四个模型（同一账号，换模型等于换个门牌号去撞同一堵墙）——
 * 结果是一天里大半时间在空转，日志被她「卡在 429」刷屏。
 * 现在撞一次就整条链静默，能读出“resets in 2h 20m”就按它等，读不出就 10 分钟起步、翻倍封顶 60 分钟。
 */
let quietUntil = 0;
let strikes = 0;
let lastBypass = 0;
// 上游「忙」的短退避，跟额度冷静分开记：忙一下不该按额度算
let shortUntil = 0;
let shortStrikes = 0;

export function quotaQuiet() {
  const left = quietUntil - Date.now();
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** 上游「忙」的短退避还剩几秒：跟额度冷静分开报，别让 run.mjs 把它当额度用尽歇 45 分钟 */
export function busyQuiet() {
  const left = shortUntil - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

export function busyText() {
  const sec = busyQuiet();
  return sec > 0 ? `上游忙，${sec} 秒后再试` : '';
}

/**
 * 判一条错误属于哪类：
 * - `busy`：上游只是忙/暂时不可用 → 短退避，不算额度
 * - `quota`：真额度/限流/余额 → 长冷静
 * - `''`：别的（内容被拒、超时…）换模型也没用
 * 导出给 run.mjs / 排查用，逻辑只有这一处。
 */
export function errKind(errText) {
  const s = String(errText || '');
  if (TRANSIENT_RE.test(s) && !/quota|额度|insufficient|balance|余额|reset[s]?\s*in/i.test(s)) return 'busy';
  if (QUOTA_RE.test(s)) return 'quota';
  return '';
}

function noteTransientHit() {
  shortStrikes = Math.min(shortStrikes + 1, 3);
  const ms = [15_000, 45_000, 120_000][shortStrikes - 1] || 120_000;
  shortUntil = Date.now() + ms + 1_000;
  return true;
}

function noteQuotaHit(errText) {
  const s = String(errText || '');
  const kind = errKind(s);
  // 上游忙：不读 reset、不翻倍、不算额度，短退避就够
  if (kind === 'busy') return noteTransientHit();
  if (kind !== 'quota') return false;
  let ms = 0;
  const h = s.match(/reset[s]?\s*in\s*(\d+)\s*h(?:\s*(\d+)\s*m)?/i);
  const m = s.match(/reset[s]?\s*in\s*(\d+)\s*m/i);
  if (h) ms = (Number(h[1]) * 60 + Number(h[2] || 0)) * 60_000;
  else if (m) ms = Number(m[1]) * 60_000;
  if (!ms) {
    strikes = Math.min(strikes + 1, 3);
    ms = 10 * 60_000 * Math.pow(2, strikes - 1);
  }
  quietUntil = Date.now() + ms + 5_000;
  return true;
}

/**
 * @returns {Promise<{ok:boolean, text:string, reasoning:string, toolCalls:Array<any>, message:any, usage:any, ms:number, error?:string, model?:string}>}
 */
export async function chat({ messages, maxTokens = 1200, temperature = null, timeoutMs = 120000, tools = null, session = null, role = 'main', reasoningEffort = null }) {
  const __role = roleOf(role);
  const __temp = temperature == null ? Number(__role.temp ?? 0.8) : temperature;
  const key = apiKey();
  if (key === '') return { ok: false, text: '', reasoning: '', toolCalls: [], message: null, usage: null, ms: 0, error: `没有 ${PROVIDER} 的 key` };
  // 额度刚撞过顶：这一小段里不再发请求，省下的不是钱，是她别一直停在「我卡住了」
  // 2026-12-05 体检 bug 32：以前冷却连他跟它说话都挡——他在那头喊，她这边只会「额度在冷却」。
  // 现在聊天回合每 2 分钟允许试一次（心跳/后台照旧静默）。
  const __quiet = quotaQuiet();
  const __busy = busyQuiet();
  const __isChat = role === 'main' || role === 'chat';
  if (__quiet > 0) {
    if (!(__isChat && Date.now() - lastBypass > 120_000)) {
      return { ok: false, text: '', reasoning: '', toolCalls: [], message: null, usage: null, ms: 0, cooldown: true, quietMinutes: __quiet, error: `额度在冷却（还有 ${__quiet} 分钟）` };
    }
    lastBypass = Date.now();
  } else if (__busy > 0) {
    // 上游只是忙：聊天回合 15 秒后可以再试一次，心跳/后台老实歇满这一步，别一秒连撞
    if (!(__isChat && Date.now() - lastBypass > 15_000)) {
      return { ok: false, text: '', reasoning: '', toolCalls: [], message: null, usage: null, ms: 0, cooldown: true, busySeconds: __busy, error: busyText() };
    }
    lastBypass = Date.now();
  }

  const tag = String(globalThis.__FISH_TAG || role || 'main');
  const t0 = Date.now();

  // 2026-12-06 维护：这一天 316 次调用里有 33 次是 `fetch failed`（约 10 秒后断），
  // 而下面的岗位链一见不是额度问题就直接 break，等于网络抖一下这次就废了。
  // 现在在单次请求里就重试网络故障（最多 3 次，退避 0.9/2.1 秒），超时/连接重置/空响应都算。
  const isNetErr = (e) => /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|socket hang up|other side closed|terminated|network|aborted|abort/i.test(String(e?.message || e || ''));
  const nap = (ms) => new Promise((res) => setTimeout(res, ms));

  const attempt = async (mt, modelTry) => {
    const __effTemp = /kimi-k3/i.test(String(modelTry)) ? 1 : __temp;
    const payload = { model: modelTry, messages, max_tokens: mt, temperature: __effTemp, stream: false };
    // 2026-12-01 主人：闲聊回合别让她「先想三页再开口」。能压思考量的模型就压到 low。
    if (reasoningEffort) payload.reasoning_effort = String(reasoningEffort);
    if (Array.isArray(tools) && tools.length > 0) {
      payload.tools = tools;
      payload.tool_choice = 'auto';
    }
    const req = () => fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        ...(PROVIDER === 'opencode-go' ? { 'x-opencode-session': session || SESSION } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const reqRetry = async () => {
      let last = null;
      for (let k = 0; k < 3; k += 1) {
        try {
          const r = await req();
          const body = await r.text();
          // 5xx 也当临时故障重试（中转站常见的 502/504）
          if (r.status >= 500 && k < 2) { last = new Error(`HTTP ${r.status}`); await nap(900 * (k + 1)); continue; }
          return { r, body };
        } catch (e) {
          last = e;
          if (k < 2 && isNetErr(e)) { await nap(900 * (k + 1)); continue; }
          throw e;
        }
      }
      throw last || new Error('fetch failed');
    };
    try {
      let { r, body } = await reqRetry();
      // 有些模型（kimi-k3.1-pro）只认 temperature=1，带别的值直接 400
      if (!r.ok && /temperature must be/i.test(body)) {
        payload.temperature = 1;
        ({ r, body } = await reqRetry());
      }
      if (!r.ok) return { ok: false, text: '', reasoning: '', toolCalls: [], message: null, usage: null, ms: Date.now() - t0, error: `HTTP ${r.status}: ${body.slice(0, 300)}`, model: modelTry };
      const j = JSON.parse(body);
      const msg = j?.choices?.[0]?.message ?? {};
      const content = String(msg.content ?? '').trim();
      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      return {
        ok: true,
        text: content,
        reasoning: String(msg.reasoning_content ?? msg.reasoning ?? ''),
        toolCalls: calls,
        message: msg,
        usage: j?.usage ?? null,
        ms: Date.now() - t0,
        finish: j?.choices?.[0]?.finish_reason,
        model: modelTry,
      };
    } catch (e) {
      return { ok: false, text: '', reasoning: '', toolCalls: [], message: null, usage: null, ms: Date.now() - t0, error: String(e?.message || e), model: modelTry };
    }
  };

  // 顺着岗位链试：主模型不行就换备用，最后一定落到 flash
  // 若通过环境变量/.credentials.yaml 指定了固定模型，或使用第三方标准 openai 兼容端点，则直接用指定模型，不硬套 opencode 岗位名
  const pinnedModel = CFG_MODEL || (PROVIDER !== 'commandcode' && PROVIDER !== 'opencode-go' ? MODEL : '');
  const chain = pinnedModel ? [pinnedModel] : roleChain(role);
  let out = { ok: false, error: '没试', model: null };
  let tried = [];
  for (const m of chain) {
    if (pinnedModel) {
      out = await attempt(maxTokens, modelId(pinnedModel));
      tried.push(modelId(pinnedModel));
      break;
    }
    tried.push(modelId(m));
    out = await attempt(maxTokens, modelId(m));
    if (out.ok) { strikes = 0; shortStrikes = 0; shortUntil = 0; break; }
    // 额度撞顶：同一个账号换模型也是撞同一堵墙，立刻停，别一秒连撞三四次
    if (noteQuotaHit(out.error)) break;
    // 网络抖（重试三次仍失败）：换下一个模型试试，可能是中转站某条线路塌了
    if (/fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|terminated|HTTP 5\d\d/i.test(String(out.error || ''))) continue;
    // 不是额度也不是网络（比如内容被拒、超时）就停下来，换模型也没用
    if (!QUOTA_RE.test(String(out.error || ''))) break;
  }

  // 带推理的模型会把预算全烧在思考上、正文为空：加大预算再试一次
  if (out.ok && out.text === '' && out.toolCalls.length === 0 && maxTokens < 3000) {
    const again = await attempt(Math.min(3000, maxTokens * 3), out.model || chain[0]);
    if (again.ok) out = again;
  }

  noteUsage({
    at: Date.now(),
    tag,
    role: String(role || 'main'),
    model: out.model || tried[0] || MODEL,
    tried: tried.length > 1 ? tried : undefined,
    pt: out.usage?.prompt_tokens ?? null,
    ct: out.usage?.completion_tokens ?? null,
    // 2026-12-09：上游支持隐式前缀缓存却没有记账，白拿了都看不见——把命中数记下来，好判断「稳定段前置」到底省了多少
    cached: out.usage?.prompt_tokens_details?.cached_tokens ?? out.usage?.opencode?.tokens?.cache_read ?? null,
    ms: out.ms,
    ok: !!out.ok,
    error: out.ok ? undefined : String(out.error || '').slice(0, 120),
  });
  if (tried.length > 1 && out.ok) {
    try { console.log(`[模型] ${role} 换到 ${out.model}（${tried.join(' → ')}）`); } catch {}
  }
  return out;
}
