// 身体的一段话（2026-12-01 主人：battery / vital / energy 三份读数是同一个身体，别各念一遍）
// 2026-12-01 晚：醒着多久、累到几分，也并进这一段，提示词里不再单开一段「熬到这会儿了」。
import { walletLines } from './wallet.mjs';
import { vitalOf } from './vital.mjs';
import { hoursAwake, tiredness } from './state.mjs';

function feel(v) {
  if (v >= 78) return '够用';
  if (v >= 60) return '还行';
  if (v >= 42) return '有点钝';
  if (v >= 25) return '发木';
  return '撑不太住';
}

/** 一段话说完：脑力体力 + 熬了多久 + 兜里的钱（用自然体感，不暴露后台整数读数） */
export function bodyLines(now = Date.now(), state = null) {
  let body = '';
  try {
    if (state) {
      const v = vitalOf(state);
      const h = hoursAwake(state, now);
      const t = tiredness(state, now);
      let s = `脑子${feel(v.mental)}，身上${feel(v.body)}`;
      if (h >= 3) {
        if (t >= 5) s += `，熬了 ${h} 小时，困得眼皮发沉`;
        else if (t >= 3) s += `，熬了 ${h} 小时，有点乏`;
      }
      body = s;
    }
  } catch {}
  let money = '';
  try { money = String(walletLines(now) || '').replace(/^\s*\[兜里的钱\]\s*/, '').replace(/^没别的了。?$/, '').trim(); } catch {}
  if (!body) return money;
  // 2026-12-01：钱并进这一句，不再单起一个「[兜里的钱]」小标题
  return `[身上这会儿] ${body}。${money ? '\n' + money : ''}`;
}

export function bodyFacts(now = Date.now(), state = null) {
  const out = {};
  try { out.wallet = walletLines(now); } catch {}
  try { if (state) Object.assign(out, vitalOf(state)); } catch {}
  return out;
}
