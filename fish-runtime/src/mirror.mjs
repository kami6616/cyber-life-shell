// 照镜子（2026-12-09）：亲眼看看自己在面板(:7901)上的真实样子，而不是只读文字数据
import { connect } from './douyin-web.mjs';
import { seeShot } from './social-eye.mjs';

export async function lookInMirror({ url = `http://127.0.0.1:${process.env.PANEL_PORT || 7901}/` } = {}) {
  const c = await connect();
  if (!c.ok) return { ok: false, error: '浏览器没连上，这会儿照不了镜子：' + String(c.error || '') };
  const page = await c.ctx.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page.waitForTimeout(2500);
    const stage = await page.$('.stage');
    const png = stage ? await stage.screenshot() : await page.screenshot({ fullPage: false });
    const seen = await seeShot(png, {
      prompt: '这是我自己在面板上的实时画面（我在照镜子）。请用第一人称简短描述我亲眼看到的自己：我现在是什么表情和动作、穿着什么、背景氛围是什么、旁边气泡或状态显示了什么。只说真实看到的，不超过100字。',
    });
    if (!seen) return { ok: false, error: '截图成功但视觉模型没看清画面' };
    return { ok: true, seen };
  } catch (e) {
    return { ok: false, error: '照镜子失败：' + String(e?.message || e).slice(0, 120) };
  } finally {
    try { await page.close(); } catch {}
    try { await c.br.close(); } catch {}
  }
}
