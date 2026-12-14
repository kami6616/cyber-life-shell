// 本机电脑后台任务与双向媒体推送子模块（从 tools.mjs 拆出，守住反石山行数上限）
import fs from 'node:fs';
import path from 'node:path';

export async function runComputerTask(db, a = {}, sayToMaster = async () => {}) {
  const goal = String(a.goal || a.task || '').trim();
  const title = String(a.title || goal.slice(0, 32) || '电脑后台任务').trim();
  if (!goal) return '请写清要挂到电脑后台跑的具体目标（goal 参数）。';
  const J = await import('./jobs.mjs');
  const r = J.startJob({
    kind: 'computer',
    title,
    timeoutMs: 12 * 60_000,
    run: async () => {
      const AG = await import('./agent.mjs');
      const res = await AG.runTurn(db, {
        purpose: 'computer_task',
        channelId: 'self:computer',
        from: 'master',
        isMaster: true,
        text: `[电脑后台独立执行任务]\n目标：${goal}\n要求：你有充足的步数和工具权限，请一步步把这件事真正做完并核对结果；如果产出了图片或文件，请记下完整路径，方便前台的我决定是否用 send_local_media 发给主人。`,
        role: 'deep',
        maxTokens: 4096,
      });
      const outText = String((res?.texts || []).join('\n') || res?.text || '').trim();
      return { ok: res?.ok !== false, text: outText || '任务已执行完毕', tools: (res?.tools || []).length };
    },
    onDone: async (res) => {
      const summary = String(res?.text || '任务已跑完').slice(0, 300);
      try { await sayToMaster(`（电脑后台任务「${title}」跑完了：${summary}）`); } catch {}
    },
  });
  if (!r.ok) return r.why || '电脑后台任务队列已满，稍后再试。';
  return `已把「${title}」挂到电脑后台独立运行（最多可跑 25 步/12 分钟），前台我可以照常聊天或做别的事，跑完会通知我。`;
}

export async function runSendLocalMedia(a = {}) {
  const rawPath = String(a.path || '').trim();
  const caption = String(a.caption || '').trim();
  if (!rawPath) return '请提供本地图片或文件的完整路径（path 参数）。';
  const abs = path.resolve(rawPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return '找不到这个文件：' + abs;
  const ext = path.extname(abs).toLowerCase();
  const isImg = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].includes(ext);
  const LC = await import('./localchat.mjs');
  if (isImg) {
    const imgDir = ((process.env.DSH_HOME || '.') + '/fish-runtime/state/chat-images');
    fs.mkdirSync(imgDir, { recursive: true });
    const fn = `her-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${ext}`;
    const dst = path.join(imgDir, fn);
    fs.copyFileSync(abs, dst);
    LC.push('her', caption || '[发了一张图片]', {
      image: `/chat-img/${encodeURIComponent(fn)}`,
      imagePath: dst,
    });
    return '已把图片发到主人的对话框：' + path.basename(abs);
  }
  const fn = path.basename(abs);
  LC.push('her', caption || `[发了一个文件：${fn}]`, {
    filePath: abs,
    fileName: fn,
  });
  return '已把文件发到主人的对话框：' + fn;
}

export async function runDesktopNudge(a = {}) {
  const { summonDesktopPet, nudgeMouseSafely } = await import('./pet-bridge.mjs');
  const action = String(a?.action || 'summon');
  const say = String(a?.say || '').trim();
  const mood = String(a?.mood || '委屈').trim();
  if (action === 'nudge_mouse') {
    const r = await nudgeMouseSafely({ say, mood });
    if (!r.ok && r.reason === 'COOLDOWN') return r.message || '轻推鼠标还在冷却中';
    return r.ok ? `已拉起桌宠并轻轻碰了下他的鼠标（${r.status}）${say ? '，顺便说：' + say : ''}` : '拉起桌宠了，但鼠标没动成';
  }
  summonDesktopPet({ say, mood });
  return `已拉起桌宠到前台${say ? '，并弹出气泡：' + say : ''}`;
}

export const DESKTOP_NUDGE_DEF = {
  type: 'function',
  function: {
    name: 'desktop_nudge',
    description: '当你发消息他半天不回、发现他在电脑前玩游戏或忙别的时，自己决定要不要拉起桌宠到他屏幕上（summon），或者轻轻拽一下他的鼠标撒娇抱怨（nudge_mouse，带安全让权与冷却）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['summon', 'nudge_mouse'], description: 'summon=拉起桌宠弹气泡，nudge_mouse=拉起桌宠并轻拽一下鼠标' },
        say: { type: 'string', description: '要对他说的一句抱怨或撒娇的话（可选）' },
        mood: { type: 'string', description: '神情（如 委屈 / 气鼓鼓 / 撒娇）' },
      },
      required: ['action'],
    },
  },
};

async function callOneBot(api, params = {}) {
  if (globalThis.__onebotClient && typeof globalThis.__onebotClient.call === 'function') {
    return globalThis.__onebotClient.call(api, params);
  }
  const wsUrl = process.env.ONEBOT_WS || 'ws://127.0.0.1:3001';
  return new Promise((resolve, reject) => {
    let settled = false;
    const echo = 'qqg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      reject(new Error('OneBot WS timeout'));
    }, 5000);
    ws.onopen = () => {
      try { ws.send(JSON.stringify({ action: api, params, echo })); } catch (e) {
        if (!settled) { settled = true; clearTimeout(timer); reject(e); }
      }
    };
    ws.onmessage = (ev) => {
      try {
        const d = JSON.parse(String(ev.data || '{}'));
        if (d.echo === echo) {
          settled = true;
          clearTimeout(timer);
          try { ws.close(); } catch {}
          resolve(d);
        }
      } catch {}
    };
    ws.onerror = () => {
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error('OneBot WS error')); }
    };
  });
}

export async function runQqGroup(a = {}) {
  const action = String(a?.action || 'list');
  try {
    const groups = await callOneBot('get_group_list', {});
    const list = Array.isArray(groups) ? groups : Array.isArray(groups?.data) ? groups.data : [];
    if (action === 'list') {
      if (!list.length) return '当前没有获取到任何 QQ 群（可能刚拉进群还没刷新，或 NapCat 离线）。';
      return '我当前所在的 QQ 群：\n' + list.map((g) => `- ${g.group_name || '未命名'}（群号：${g.group_id}）`).join('\n');
    }
    const text = String(a?.text || '').trim();
    if (!text) return '得告诉我往群里发什么话';
    const targetRaw = String(a?.group_id || a?.group_name || '').trim();
    if (!targetRaw) return '得说清往哪个群发（群号或群名）';
    let gid = /^\d+$/.test(targetRaw) ? Number(targetRaw) : 0;
    if (!gid) {
      const hit = list.find((g) => String(g.group_name || '').includes(targetRaw)) || list.find((g) => String(g.group_id) === targetRaw);
      if (hit) gid = Number(hit.group_id);
    }
    if (!gid) return `没找到叫「${targetRaw}」的群，先用 action=list 看看群列表吧。`;
    await callOneBot('send_group_msg', { group_id: gid, message: [{ type: 'text', data: { text } }] });
    return `✅ 已真实发送到 QQ 群 ${gid}：${text.slice(0, 60)}`;
  } catch (e) {
    return 'QQ 群操作失败：' + String(e?.message || e).slice(0, 120);
  }
}

export const QQ_GROUP_DEF = {
  type: 'function',
  function: {
    name: 'qq_group',
    description: '查看自己当前加入了哪些 QQ 群（action=list），或主动往指定的 QQ 群（按群号或群名）发一条消息冒泡（action=send）。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'send'], description: 'list=查群列表，send=往群里发消息' },
        group_id: { type: 'string', description: '目标 QQ 群号（可选，与 group_name 二选一）' },
        group_name: { type: 'string', description: '目标 QQ 群名关键词，如「测试」（可选）' },
        text: { type: 'string', description: '要发到群里的消息内容（send 时必填）' },
      },
      required: ['action'],
    },
  },
};
