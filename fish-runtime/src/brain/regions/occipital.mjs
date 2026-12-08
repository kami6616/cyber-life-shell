// 枕叶：处理视觉信息、识图。
// 她要看图时，主进程把图片路径丢过来，这里用同一个看图模型读，回一段「看见了什么」。
import { lookImage } from '../../see.mjs';
import { readFileSync } from 'node:fs';

export async function handle(msg) {
  const p = msg.payload || {};
  const file = String(p.file || '').trim();
  if (!file) return { ok: false, error: '没给图片路径' };
  const prompt = String(p.prompt || '用你自己的话说这张图上是什么，人物、动作、画面上的字，一句到两句。');
  try {
    const bytes = readFileSync(file);
    const r = await lookImage(bytes, { prompt, maxTokens: Number(p.maxTokens) || 260 });
    if (!r || r.ok === false) return { ok: false, error: String(r?.error || '看图失败') };
    return { ok: true, seen: String(r.seen || '').slice(0, 1200), file, by: 'vision' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
