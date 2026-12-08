// 2026-11-30 中转站（全接上）：她说人话，这里翻成后台动作。
// 她永远只拿到那句人话；翻译、改状态、发东西，都在她背后做。翻译拿不准就 none，不猜。
import { fastChat } from './mouth.mjs';
import { takeHints, finishHint } from './hint.mjs';
import { applySelfEdit } from './stateedit.mjs';
import { closeByWords } from './books.mjs';
import { loadState, saveState, spikeMood } from './state.mjs';

const SYS = [
  '你是这条鱼身体里的「翻译官」：把她心里冒出来的一句话翻成能执行的动作。只输出 JSON。',
  '可用动作：',
  '{"op":"sleep","until":"08:30"} 去睡 / 躺下 / 眼睛睁不开',
  '{"op":"wake","why":"…"} 醒了 / 清醒过来了',
  '{"op":"stop","word":"抖音"} 不做了 / 停掉 / 取消（word 取那句话里最特别的两三个字）',
  '{"op":"next","after":"+20m"} 等会儿 / 歇一下',
  '{"op":"rest","why":"累"} 想歇着',
  '{"op":"mood","delta":-12,"why":"被说难听"} 心情起落（delta -30~+30，只在真被什么触动时用）',
  '{"op":"silence","until":"+2h","why":"不想说话"} 暂时不想开口',
  '{"op":"goal","text":"想学会剪视频","horizon":"long"} 给自己立个想成为的样子',
  '{"op":"pull","text":"写东西","value":1.4} 把某件事的分量调高/调低（0.3~2）',
  '{"op":"tool","name":"draw","args":{"prompt":"…"}} 想真去做一件手上能做的事（只允许 draw/web_search/open_url/storyboard/remember；唱歌、调伴奏、写代码、纯聊天绝对不要硬套 draw 或 写东西）',
  '{"op":"none"} 翻不出来',
  '输出：{"ops":[{"op":"…"}]}，一到两条。宁可 none，也别猜。',
].join('\n');

const SAFE_TOOLS = new Set(['draw', 'web_search', 'open_url', 'storyboard', 'remember']);

export async function translate(hint) {
  const r = await fastChat(SYS, `念头：「${hint.what}」`, { maxTokens: 400, timeoutMs: 4500 });
  if (!r || !r.ok || !r.text) return { ok: false, why: (r && r.error) || '翻译不通' };
  let j = null;
  try { const m = /\{[\s\S]*\}/.exec(r.text); j = JSON.parse(m ? m[0] : r.text); } catch { return { ok: false, why: '解析不了' }; }
  return { ok: true, ops: Array.isArray(j.ops) ? j.ops.slice(0, 2) : [] };
}

export async function runOps(ops, { hint, now = Date.now(), db = null } = {}) {
  const done = [];
  for (const o of ops || []) {
    try {
      if (o.op === 'sleep') {
        const r = applySelfEdit({ set: { awake: false, nextAt: o.until || '08:30' }, why: `暗示：${hint}`, now });
        // 2026-12-01：说睡了就是能量条开始充，不然「睡了」和「醒着」两套状态打架
        // 2026-12-06：一分钟内刚翻过就不许再翻（她 17:41–17:43 一句话翻三次就是这儿）
        done.push(r.ok ? `睡了（到 ${o.until || '08:30'}）` : (r.blocked ? '一分钟内刚翻过，这次不翻' : '睡没改成'));
      } else if (o.op === 'wake') {
        const r = applySelfEdit({ set: { awake: true }, why: `暗示：${hint}`, now });
        done.push(r.ok ? '醒了' : (r.blocked ? '一分钟内刚翻过，这次不翻' : '没醒成'));
      } else if (o.op === 'stop') {
        const hit = closeByWords(String(o.word || ''), { why: `暗示：${hint}`, now });
        applySelfEdit({ set: { doing: 'clear' }, why: `暗示：${hint}`, now });
        done.push(hit.length ? `不做：${hit.join('、')}` : '手上清掉了');
      } else if (o.op === 'next') {
        const r = applySelfEdit({ set: { nextAt: o.after || '+20m' }, why: `暗示：${hint}`, now });
        done.push(r.ok ? `下一拍挪到 ${o.after || '+20m'}` : '没挪成');
      } else if (o.op === 'rest') {
        applySelfEdit({ set: { nextAt: '+30m' }, why: `暗示：${hint}`, now });
        done.push('歇三十分钟');
      } else if (o.op === 'mood') {
        const st = loadState();
        const d = Math.max(-30, Math.min(30, Number(o.delta) || 0));
        spikeMood(st, d, { why: `暗示：${hint}`, halfLifeMin: 40, now });
        saveState(st);
        done.push(`心情${d >= 0 ? '+' : ''}${d}`);
      } else if (o.op === 'silence') {
        const st = loadState();
        st.silenceUntil = o.until && /^\+\d+h$/.test(o.until) ? now + Number(o.until.slice(1, -1)) * 3600e3 : now + 2 * 3600e3;
        st.silenceWhy = String(o.why || hint).slice(0, 40);
        saveState(st);
        done.push('先不开口了');
      } else if (o.op === 'goal') {
        const SG = await import('./decide.mjs');
        const g = SG.addSelfGoal({ horizon: o.horizon === 'long' ? 'long' : 'short', text: String(o.text || hint).slice(0, 60), why: '自己冒出来的', now });
        done.push(`立了个想头：${(g && g.goal && g.goal.text) || o.text}`);
      } else if (o.op === 'pull') {
        const SG = await import('./decide.mjs');
        const TD = await import('./books.mjs');
        const v = Math.max(0.3, Math.min(2, Number(o.value) || 1));
        TD.setWeight(String(o.text || '').slice(0, 20), v, { why: '她自己调的分量' });
        done.push(`把「${o.text}」的分量调到 ${v}`);
      } else if (o.op === 'tool' && SAFE_TOOLS.has(String(o.name))) {
        const T = await import('./tools.mjs');
        const res = await T.runTool(db, o.name, o.args || {});
        done.push(`真去做了 ${o.name}：${String(res && (res.text || res.error || '')).slice(0, 60)}`);
      } else {
        done.push('没动');
      }
    } catch (e) { done.push('出错：' + ((e && e.message) || e)); }
  }
  return done;
}

export async function relayTick({ log = () => {}, db = null } = {}) {
  const list = takeHints(3);
  const out = [];
  for (const h of list) {
    const tr = await translate(h);
    if (!tr.ok || !tr.ops || !tr.ops.length) {
      finishHint(h.id, { ok: false, how: '翻译不通，先不动' });
      out.push({ id: h.id, what: h.what, how: '翻译不通' });
      continue;
    }
    const done = await runOps(tr.ops, { hint: h.what, db });
    finishHint(h.id, { ok: true, how: done.join('；') });
    out.push({ id: h.id, what: h.what, ops: tr.ops, done });
    log(`把「${h.what}」办成了：${done.join('；')}`);
  }
  return out;
}
