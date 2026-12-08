// 杏仁核：识别威胁与危险、触发情绪、情绪记忆的形成。
// 它不决定怎么回话，只给一个「这句话对我是不是有害/危险」的读数：
// 真骂、威胁、隐私试探、要钱要密码、催得凶——归它管；玩笑、挤兑归「不是威胁」。
import { fastChat } from '../../mouth.mjs';

const SYS = [
  '你在给一句话打「威胁/伤害」的读数。',
  '要算威胁：真骂、羞辱、威胁要离开或删号、要钱要密码要身份证、让我做会出事的事、连续催促带着火气。',
  '不算威胁：开玩笑、挤兑、故意气我（带笑）、说他自己累、技术讨论里的「不行/错」。',
  '只回 JSON：{"threat":0到1的小数,"kind":"骂|威胁|要东西|催促|玩笑|中性","because":"不超过十五字"}',
].join('\n');

const HARD_RE = /(滚|闭嘴|废物|垃圾|傻子|蠢货|去死|删号|拉黑|分手|密码|身份证|银行卡|转账|钱给我)/;
const SOFT_RE = /(哈哈|笑死|逗你|开玩笑|挤兑|臭鱼|杂鱼)/;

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
  const text = String((msg.payload || {}).text || '').trim();
  if (!text) return { ok: false, error: '空输入' };

  const hard = HARD_RE.test(text);
  const soft = SOFT_RE.test(text);
  if (hard && !soft) return { ok: true, threat: 0.75, kind: '骂', because: '有硬词', by: 'rule' };
  if (soft) return { ok: true, threat: 0.1, kind: '玩笑', because: '像在逗', by: 'rule' };
  if (String(process.env.BRAIN_QUIET || '') === '1') return { ok: true, threat: 0.15, kind: '中性', by: 'quiet' };

  const r = await fastChat(SYS, `他这句：「${text}」`, { maxTokens: 120, timeoutMs: 2500 });
  const j = r?.ok ? parse(r.text) : null;
  if (!j) return { ok: true, threat: hard ? 0.6 : 0.2, kind: hard ? '骂' : '中性', by: 'fallback' };
  const th = Math.max(0, Math.min(1, Number(j.threat) || 0));
  return { ok: true, threat: th, kind: String(j.kind || '').slice(0, 12), because: String(j.because || '').slice(0, 30), by: 'model' };
}
