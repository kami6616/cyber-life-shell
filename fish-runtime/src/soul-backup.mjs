// 灵魂级 SHA-256 容灾快照与免落盘在线验包（守住跨代个体连续性）
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME_ROOT, RUNTIME_ROOT, SOUL_ROOT } from './root.mjs';
import { openDb, releaseDb } from './memory.mjs';
import { verifyExperienceChain } from './life-history.mjs';

function localDay() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const SNAP_ROOT = path.join(HOME_ROOT, 'backups', 'soul-snapshots');

function sha256File(fp) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(fp));
  return h.digest('hex');
}

export function createSoulSnapshot(tag = localDay()) {
  const dir = path.join(SNAP_ROOT, String(tag));
  fs.mkdirSync(dir, { recursive: true });
  const targets = [
    { rel: 'soul.db', src: path.join(SOUL_ROOT, 'soul.db') },
    { rel: 'persona.json', src: path.join(SOUL_ROOT, 'persona.json') },
    { rel: 'state.json', src: path.join(RUNTIME_ROOT, 'state', 'state.json') },
    { rel: 'context.json', src: path.join(RUNTIME_ROOT, 'state', 'context.json') },
  ];
  const manifest = { createdAt: Date.now(), tag: String(tag), files: [] };
  for (const t of targets) {
    if (!fs.existsSync(t.src)) continue;
    const dst = path.join(dir, t.rel);
    fs.copyFileSync(t.src, dst);
    manifest.files.push({ rel: t.rel, size: fs.statSync(dst).size, sha256: sha256File(dst) });
  }
  const mf = path.join(dir, 'manifest.json');
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 2), 'utf8');

  // 滚动保留最近 14 份
  try {
    const dirs = fs.readdirSync(SNAP_ROOT).sort();
    while (dirs.length > 14) {
      const old = dirs.shift();
      if (old) fs.rmSync(path.join(SNAP_ROOT, old), { recursive: true, force: true });
    }
  } catch {}
  return { ok: true, dir, files: manifest.files.length };
}

export function verifySoulSnapshot(tag = localDay()) {
  const dir = path.join(SNAP_ROOT, String(tag));
  const mf = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mf)) return { ok: false, error: 'manifest_not_found' };
  const manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  for (const f of manifest.files || []) {
    const fp = path.join(dir, f.rel);
    if (!fs.existsSync(fp)) return { ok: false, error: `missing:${f.rel}` };
    if (sha256File(fp) !== f.sha256) return { ok: false, error: `sha256_mismatch:${f.rel}` };
  }
  let dbOk = true, chainOk = { ok: true, count: 0 };
  let db = null;
  try {
    db = openDb({ write: false });
    const qc = db.prepare('PRAGMA quick_check').get();
    dbOk = Object.values(qc || {})[0] === 'ok';
    chainOk = verifyExperienceChain(db);
  } finally { try { releaseDb(db); } catch {} }
  return { ok: dbOk && chainOk.ok, files: manifest.files.length, dbOk, chainOk };
}
