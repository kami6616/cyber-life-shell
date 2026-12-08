const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-12-01 主人：「以后你直接改 prompts\persona.md 就生效」——存盘即同步正本。
// 这个模块负责：把 prompts\persona.md 写成 persona.json 的 description、persona.master.md、
// 以及 src\soulcore.mjs 里冻着的那份 CORE_PERSONA，并打一次快照备份。
// 每轮读文件时顺手检查一遍，内容没变就什么都不做（用 sha1 比）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = __CYBER_RT;
const SOUL = (__CYBER_HOME + '/fish-soul');
const STATE = path.join(ROOT, 'state', 'persona-file-sync.json');
const FILE = path.join(ROOT, 'prompts', 'persona.md');

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')) || {}; } catch { return {}; }
}

function writeJson(p, obj) {
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

let busy = false;

/** 把人格正本同步成 text。返回 {changed, chars, hash}。 */
export function syncPersonaFile(text) {
  const body = String(text || '').trim();
  if (!body) return { changed: false, why: 'empty' };
  const hash = crypto.createHash('sha1').update(body).digest('hex');
  const st = readState();
  if (st.hash === hash) return { changed: false, hash, chars: body.length };
  if (busy) return { changed: false, why: 'busy' };
  busy = true;
  const did = [];
  try {
    // 1) persona.json（正本）
    const cardPath = path.join(SOUL, 'persona.json');
    try {
      const raw = fs.readFileSync(cardPath, 'utf8');
      const card = JSON.parse(raw);
      if (String(card?.data?.description || '').trim() !== body) {
        fs.mkdirSync(path.join(SOUL, 'persona-backups'), { recursive: true });
        fs.writeFileSync(path.join(SOUL, 'persona-backups', `persona-before-filesync-${stamp()}.json`), raw, 'utf8');
        card.data = card.data || {};
        card.data.description = body;
        writeJson(cardPath, card);
        did.push('persona.json');
      }
    } catch (e) { did.push('persona.json:fail:' + (e?.message || e)); }

    // 2) persona.master.md（可读快照）
    try {
      const mdPath = path.join(SOUL, 'persona.master.md');
      let cur = '';
      try { cur = fs.readFileSync(mdPath, 'utf8'); } catch {}
      if (cur.trim() !== body) {
        fs.writeFileSync(mdPath, body + '\n', 'utf8');
        did.push('persona.master.md');
      }
    } catch (e) { did.push('master:fail:' + (e?.message || e)); }

    // 3) soulcore.mjs 里冻着的 CORE_PERSONA
    try {
      const corePath = path.join(ROOT, 'src', 'soulcore.mjs');
      const core = fs.readFileSync(corePath, 'utf8');
      const re = /export const CORE_PERSONA = "(?:[^"\\]|\\.)*";/;
      if (re.test(core)) {
        const next = core.replace(re, `export const CORE_PERSONA = ${JSON.stringify(body)};`);
        if (next !== core) {
          fs.writeFileSync(corePath, next, 'utf8');
          did.push('soulcore.mjs');
        }
      }
    } catch (e) { did.push('soulcore:fail:' + (e?.message || e)); }

    // 4) 打一次快照（保留历史，随时能回滚）——不阻塞这一轮说话
    try {
      import('./soulguard.mjs')
        .then((sg) => sg.snapshotPersona({ reason: 'prompts/persona.md 存的', force: true }))
        .catch(() => {});
      did.push('snapshot');
    } catch (e) { did.push('snapshot:fail:' + (e?.message || e)); }

    writeJson(STATE, { hash, chars: body.length, at: Date.now(), did });
    return { changed: true, hash, chars: body.length, did };
  } catch (e) {
    return { changed: false, error: String(e?.message || e) };
  } finally {
    busy = false;
  }
}

export function personaFileText() {
  try { return fs.readFileSync(FILE, 'utf8').trim(); } catch { return ''; }
}
