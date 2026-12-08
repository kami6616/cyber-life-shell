// 配置与路径中心：全动态相对路径推导，零硬编码路径、零私人默认值（支持跨平台开箱即用）
import { readFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import path, { join } from 'node:path';
import { ensureSoulDb } from './init-db.mjs';

export const RT_ROOT = path.resolve(
  process.env.FISH_RUNTIME_ROOT || path.resolve(import.meta.dirname, '..')
).replace(/\\/g, '/');

export const HOME = path.resolve(
  process.env.CYBER_HOME || process.env.FISH_HOME || process.env.DSH_HOME || path.resolve(RT_ROOT, '..')
).replace(/\\/g, '/');

if (!process.env.DSH_HOME) process.env.DSH_HOME = HOME;
if (!process.env.FISH_HOME) process.env.FISH_HOME = HOME;
if (!process.env.FISH_RUNTIME_ROOT) process.env.FISH_RUNTIME_ROOT = RT_ROOT;

export const SOUL_DIR = join(HOME, 'fish-soul').replace(/\\/g, '/');
export const DB_PATH = (process.env.SOUL_DB || join(SOUL_DIR, 'soul.db')).replace(/\\/g, '/');
export const PERSONA_PATH = join(SOUL_DIR, 'persona.json').replace(/\\/g, '/');
export const CONFIG_PATH = join(HOME, 'fish-soul-config.json').replace(/\\/g, '/');
export const CRED_PATH = join(HOME, '.credentials.yaml').replace(/\\/g, '/');
export const LOG_DIR = join(RT_ROOT, 'logs').replace(/\\/g, '/');

// 首次加载时确保目录与空白 soul.db 表结构已自动就绪
try {
  mkdirSync(SOUL_DIR, { recursive: true });
  mkdirSync(join(RT_ROOT, 'state'), { recursive: true });
  ensureSoulDb(DB_PATH);
} catch {}

export function ensureLogDir() {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
}

export function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadConfig() {
  return readJson(CONFIG_PATH, {}) ?? {};
}

export function agentName(cfg = loadConfig()) {
  return String(cfg?.agentName || cfg?.identity?.qq?.name || '小鱼').trim() || '小鱼';
}

export function callNames(cfg = loadConfig()) {
  const arr = cfg?.callNames || cfg?.qq?.callNames;
  if (Array.isArray(arr) && arr.length > 0) return arr.map((x) => String(x).trim()).filter(Boolean);
  return [agentName(cfg)];
}

export function masterName(cfg = loadConfig()) {
  return String(cfg?.masterName || '主人').trim() || '主人';
}

export function masterUin(cfg = loadConfig()) {
  const v = cfg?.masterQqUin ?? cfg?.qq?.masterQqUin ?? process.env.MASTER_QQ_UIN ?? '';
  return String(v).trim();
}

export async function loadPersonaAsync() {
  const { loadPersonaCard } = await import('./soulguard.mjs');
  const picked = loadPersonaCard();
  const card = picked?.card ?? null;
  const d = card?.data?.description ?? '';
  const name = card?.data?.name ?? agentName();
  return { card, name, description: d, source: picked?.source ?? 'none' };
}

// 保持同步签名兼容原有全部调用方
import { loadPersonaCard } from './soulguard.mjs';
export function loadPersona() {
  const picked = loadPersonaCard({ home: HOME });
  const card = picked?.card ?? null;
  const d = card?.data?.description ?? '';
  const name = card?.data?.name ?? agentName();
  return { card, name, description: d, source: picked?.source ?? 'none' };
}

/** 从环境变量、.env 或 .credentials.yaml 取明文键；不打印内容 */
export function credRef(name) {
  if (process.env[name]) return String(process.env[name]).trim();
  for (const p of [CRED_PATH, join(HOME, '.env')]) {
    try {
      if (!existsSync(p)) continue;
      const txt = readFileSync(p, 'utf8');
      const re = new RegExp('^\\s*' + name + '\\s*[:=]\\s*["\']?([^\\s"\'#]+)["\']?\\s*$', 'm');
      const m = txt.match(re);
      if (m) return m[1];
    } catch {}
  }
  return '';
}

export function openaiKey() {
  return credRef('OPENAI_API_KEY') || credRef('LLM_API_KEY') || credRef('DEEPSEEK_API_KEY') || '';
}

export function opencodeKey() {
  return credRef('OPENCODE_API_KEY') || credRef('OPENCODE_GO_API_KEY') || '';
}

export function commandcodeKey() {
  return credRef('COMMANDCODE_API_KEY') || '';
}

export function logLine(obj) {
  ensureLogDir();
  const d = new Date();
  const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  appendFileSync(join(LOG_DIR, `run-${day}.jsonl`), JSON.stringify({ at: Date.now(), ...obj }) + '\n', 'utf8');
}

export function machinePath(now = Date.now()) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return join(LOG_DIR, `machine-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.log`);
}

export function machineLog(text, { now = Date.now(), tag = '' } = {}) {
  try {
    ensureLogDir();
    const line = `[${new Date(now).toISOString()}]${tag ? ' [' + tag + ']' : ''} ${String(text).replace(/\s+$/, '')}\n`;
    appendFileSync(machinePath(now), line, 'utf8');
  } catch {}
}
