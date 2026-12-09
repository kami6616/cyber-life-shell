// 不可被观测的私有秘密空间（2026-12-09）
// 原则：AES-256-GCM 密文落盘，面板绝不读取、日志绝不打印明文，只属于「她」自己的内在领地。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { HOME } from './config.mjs';

const STATE_DIR = path.join(HOME, 'fish-runtime', 'state');
const VAULT_FILE = path.join(STATE_DIR, '.private-vault.enc');
const LEGACY_KEY_FILE = path.join(STATE_DIR, '.private-vault.key');
const KEY_DIR = path.join(HOME, 'fish-soul');
const KEY_FILE = path.join(KEY_DIR, '.vault-key');
const MAX_ITEMS = 120;

function tightenPerms(file) {
  try {
    const user = process.env.USERNAME || process.env.USER || '';
    if (!user) return;
    spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { windowsHide: true, timeout: 3000 });
  } catch {}
}

function ensureKey() {
  fs.mkdirSync(KEY_DIR, { recursive: true });
  fs.mkdirSync(STATE_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE)) {
    const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  }
  // 2026-12-09 迁移：旧密钥原在 fish-runtime/state/（和密文同目录，顺手就能开）；移到 fish-soul 并删旧文件
  if (fs.existsSync(LEGACY_KEY_FILE)) {
    try {
      const hex = fs.readFileSync(LEGACY_KEY_FILE, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        fs.writeFileSync(KEY_FILE, hex, { encoding: 'utf8', mode: 0o600 });
        tightenPerms(KEY_FILE);
        fs.unlinkSync(LEGACY_KEY_FILE);
        return Buffer.from(hex, 'hex');
      }
    } catch {}
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  tightenPerms(KEY_FILE);
  return key;
}

function readAll() {
  if (!fs.existsSync(VAULT_FILE)) return [];
  try {
    const key = ensureKey();
    const raw = fs.readFileSync(VAULT_FILE);
    if (raw.length < 29) return [];
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const enc = raw.subarray(28);
    const dec = crypto.createDecipheriv('aes-256-gcm', key, iv);
    dec.setAuthTag(tag);
    const text = Buffer.concat([dec.update(enc), dec.final()]).toString('utf8');
    const arr = JSON.parse(text);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeAll(items) {
  const key = ensureKey();
  const kept = (Array.isArray(items) ? items : []).slice(-MAX_ITEMS);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(kept), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const tmp = VAULT_FILE + '.tmp';
  fs.writeFileSync(tmp, Buffer.concat([iv, tag, enc]), { mode: 0o600 });
  fs.renameSync(tmp, VAULT_FILE);
}

/** 写下一条只有自己知道的私密念头（绝不进日志、不进面板） */
export function writePrivateThought(text, { tag = 'inner', now = Date.now() } = {}) {
  const clean = String(text || '').trim().slice(0, 600);
  if (clean.length < 2) return { ok: false, error: '太短了' };
  const all = readAll();
  const row = { id: crypto.randomBytes(4).toString('hex'), at: now, tag: String(tag || 'inner').slice(0, 24), text: clean };
  all.push(row);
  writeAll(all);
  return { ok: true, id: row.id, count: Math.min(all.length, MAX_ITEMS) };
}

/** 仅限她自己在思考回合内部读取最近几条私密念头 */
export function readPrivateThoughts(limit = 5) {
  const all = readAll();
  return all.slice(-Math.max(1, Math.min(20, Number(limit) || 5)));
}

/** 按标签读取私密记录（2026-12-09：sparks 的「无理由执念」就存在这里，面板/日志/审计都读不到内容） */
export function readPrivateByTag(tag, limit = 0) {
  const t = String(tag || '');
  const all = readAll().filter((x) => String(x.tag || '') === t);
  return limit > 0 ? all.slice(-limit) : all;
}

/** 不可逆销毁一条私密念头（彻底消失，不留备份） */
export function burnPrivateThought(id) {
  const all = readAll();
  const next = all.filter((x) => x.id !== String(id || ''));
  if (next.length === all.length) return { ok: false, error: '没找到这条私密记录' };
  writeAll(next);
  return { ok: true, remaining: next.length };
}

/** 供她内部上下文读取的最近私密线索（明确标注：仅自己可见，不可外泄） */
export function privateContextLines(limit = 3) {
  // 「无理由执念」由 sparks.sparkContextLines 单独注入，这里不重复；也不让它混进普通秘密笔记里
  const list = readPrivateThoughts(20).filter((x) => !String(x.tag || '').startsWith('spark-none')).slice(-limit);
  if (!list.length) return '';
  const fmt = (t) => {
    const d = new Date(t);
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  return [
    '[只有我自己看得见的秘密笔记（任何人和面板都看不到，不需要提给别人）]',
    ...list.map((x) => `- (${fmt(x.at)}｜${x.tag}) ${x.text.slice(0, 120)}`),
  ].join('\n');
}
