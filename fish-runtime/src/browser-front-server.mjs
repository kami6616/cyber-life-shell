// 浏览器前台小服务（2026-12-11）：面板抖音模块的「把浏览器搬到前台」按钮走这里。
// 面板进程是 Session 0 / 高完整性的老进程，重启不了，所以按钮改调这个独立小服务（7902，带 CORS）。
// 起：node src/browser-front-server.mjs [port]   默认 7902
import http from 'node:http';
import { bringFront } from './browser-front.mjs';

const PORT = Number(process.argv[2] || process.env.BROWSER_FRONT_PORT || 7902);
const CORS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type',
};

let last = { at: 0, result: null };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (u.pathname === '/ping') {
    res.writeHead(200, CORS);
    return res.end(JSON.stringify({ ok: true, service: 'browser-front', port: PORT }));
  }
  if (u.pathname === '/front' && (req.method === 'GET' || req.method === 'POST')) {
    try {
      const r = await bringFront();
      last = { at: Date.now(), result: r };
      res.writeHead(200, CORS);
      return res.end(JSON.stringify(r));
    } catch (e) {
      res.writeHead(200, CORS);
      return res.end(JSON.stringify({ ok: false, why: '出错', detail: String((e && e.message) || e) }));
    }
  }
  if (u.pathname === '/last') {
    res.writeHead(200, CORS);
    return res.end(JSON.stringify(last));
  }
  res.writeHead(404, CORS);
  res.end(JSON.stringify({ ok: false, why: 'not found' }));
});

server.on('error', (e) => {
  // 端口被占/没权限时安静退出，不打扰她的运行
  process.stdout.write('[browser-front-server] ' + String(e.message || e) + '\n');
  process.exit(4);
});

server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write('[browser-front-server] listening 127.0.0.1:' + PORT + '\n');
});
