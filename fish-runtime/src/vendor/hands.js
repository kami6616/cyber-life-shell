/**
 * 桌面屏幕手桥（可选 MCP 扩展槽）
 * 如需让赛博生命直接操作本机桌面窗口，可在环境变量 HANDS_MCP_SERVER 指定兼容的 computer-use MCP 脚本路径；
 * 未配置时优雅返回说明，不阻塞其他任何工具与对话。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ACTIONS = {
  look: 'windows_computer_use_snapshot',
  screenshot: 'windows_computer_use_screenshot',
  ocr: 'windows_computer_use_ocr',
  windows: 'windows_computer_use_list_windows',
  click: 'windows_computer_use_click',
  double_click: 'windows_computer_use_double_click',
  type: 'windows_computer_use_type_text',
  key: 'windows_computer_use_keypress',
  scroll: 'windows_computer_use_scroll',
};

export const BLOCK_TITLES = [/任务管理器|Task Manager|注册表|Registry|UAC|控制面板|格式化/i];

export function checkAction(action, args = {}) {
  if (!ACTIONS[action]) return { ok: false, error: `不支持的桌面动作: ${action}` };
  const title = String(args?.title || args?.window || '');
  if (title && BLOCK_TITLES.some((re) => re.test(title))) {
    return { ok: false, error: `安全限制：禁止操作系统敏感窗口 (${title})` };
  }
  return { ok: true };
}

export async function hands(action, args = {}) {
  const chk = checkAction(action, args);
  if (!chk.ok) return chk;
  const server = process.env.HANDS_MCP_SERVER || '';
  if (!server || !fs.existsSync(server)) {
    return {
      ok: false,
      error: '尚未配置桌面控制桥（如需启用，请将 HANDS_MCP_SERVER 环境变量指向你的 computer-use MCP server 脚本）',
    };
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, error: 'MCP 调用超时' }); }, 15000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('exit', () => { clearTimeout(timer); resolve({ ok: true, raw: out.slice(-2000) }); });
    const req = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: ACTIONS[action], arguments: args } }) + '\n';
    try { child.stdin.write(req); child.stdin.end(); } catch { clearTimeout(timer); resolve({ ok: false, error: 'MCP 写入失败' }); }
  });
}

export function handsLogTail(n = 20) {
  const home = process.env.CYBER_HOME || process.env.FISH_HOME || path.resolve(import.meta.dirname, '../../..');
  const f = path.join(home, 'fish-soul', 'hands', 'hands.log');
  try {
    return fs.readFileSync(f, 'utf8').trim().split('\n').slice(-n);
  } catch {
    return [];
  }
}
