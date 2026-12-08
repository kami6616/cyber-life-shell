// 前扣带：监控冲突、错误检测、决策时的权衡。
// 专门治那一幕：他问「你是在回答我吗」，她不去核，反而先顶回去。
// 这一层不评价内容好坏，只判断「他这句是不是在质疑/纠正我上一句」。
import { fastChat } from '../../mouth.mjs';

const SYS = [
  '你在判断一句话有没有「他在质疑、纠正、或者指出我答错了」的意思。',
  '判断依据：他是不是在问「你在答我吗/我说的是这个吗/你听错了吧」，是不是在重复问我同一件事，是不是在指出我答非所问。',
  '只回 JSON：{"conflict":true或false,"because":"一句话理由（不超过二十字）"}',
].join('\n');

const CHALLENGE_RE = /(你是在回答我|你在答我吗|答非所问|我说的是|听错|理解错|你搞错|不对吧|不是这个|你确定|再说一遍|重新回答|我问的是)/;

function parse(t) {
  const s = String(t || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try {
    return JSON.parse(s.slice(i, j + 1));
  } catch {
    return null;
  }
}

export async function handle(msg) {
  const p = msg.payload || {};
  const text = String(p.text || '').trim();
  const mine = String(p.mine || '').slice(-200);
  if (!text) return { ok: false, error: '空输入' };

  if (CHALLENGE_RE.test(text)) {
    return { ok: true, conflict: true, because: '他直接问我是不是答错了', by: 'rule' };
  }
  // 句子很短又带问号、且上一轮我答得很长（像在辩解），也算可疑
  if (text.length <= 12 && /[？?]$/.test(text) && mine.length > 60) {
    return { ok: true, conflict: true, because: '他短问、我上轮很长', by: 'rule-weak' };
  }
  if (String(process.env.BRAIN_QUIET || '') === '1') return { ok: true, conflict: false, by: 'quiet' };

  const user = [mine ? `我上一句：「${mine}」` : '（我上一句没记下来）', `他这一句：「${text}」`, '他有在质疑或纠正我吗？'].join('\n');
  const r = await fastChat(SYS, user, { maxTokens: 120, timeoutMs: 2500 });
  const j = r?.ok ? parse(r.text) : null;
  if (!j) return { ok: true, conflict: false, by: 'fallback', error: r?.error || '' };
  return { ok: true, conflict: !!j.conflict, because: String(j.because || '').slice(0, 40), by: 'model' };
}
