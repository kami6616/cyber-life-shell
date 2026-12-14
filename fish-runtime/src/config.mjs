// 配置与路径：全部走文件，不依赖宿主注入
import { readFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPersonaCard } from './soulguard.mjs';

import { HOME_ROOT } from './root.mjs';
export const HOME = HOME_ROOT;

// 我跑在 SYSTEM 账户下，os.homedir() 会指到 systemprofile，凭据就全找不到了。
// 统一把 DSH_HOME 钉死，vendor 里的 tieba/cooldown 都认这个环境变量。
if (!process.env.DSH_HOME) process.env.DSH_HOME = HOME;
export const SOUL_DIR = join(HOME, 'fish-soul');
export const DB_PATH = join(SOUL_DIR, 'soul.db');
export const PERSONA_PATH = join(SOUL_DIR, 'persona.json');
export const CONFIG_PATH = join(HOME, 'fish-soul-config.json');
export const CRED_PATH = join(HOME, '.credentials.yaml');
export const LOG_DIR = join(HOME, 'fish-runtime', 'logs');

export function ensureLogDir() {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
}

export function readJson(path, fallback = null) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

export function loadConfig() {
  return readJson(CONFIG_PATH, {}) ?? {};
}

export function loadPersona() {
  const picked = loadPersonaCard();
  const card = picked?.card ?? null;
  const d = card?.data?.description ?? '';
  const name = card?.data?.name ?? '小鱼';
  return { card, name, description: d, source: picked?.source ?? 'none' };
}

/** 从环境变量或 .credentials.yaml 取明文键；不打印内容 */
export function credRef(name) {
  if (process.env[name]) return String(process.env[name]).trim();
  try {
    const txt = readFileSync(CRED_PATH, 'utf8');
    const re = new RegExp('^\\s*' + name + ':\\s*["\']?([^\\s"\']+)["\']?\\s*$', 'm');
    const m = txt.match(re);
    if (m) return m[1];
  } catch {}
  return '';
}

export function openaiKey() {
  return credRef('OPENAI_API_KEY') || credRef('LLM_API_KEY') || credRef('DEEPSEEK_API_KEY') || '';
}

export function opencodeKey() {
  return credRef('OPENCODE_API_KEY') || credRef('OPENCODE_GO_API_KEY') || '';
}

/** Command Code 套餐（2026-12-03 主人接的）：OpenAI 兼容，模型 id 带厂商前缀 */
export function commandcodeKey() {
  return credRef('COMMANDCODE_API_KEY') || '';
}

export function masterUin(cfg) {
  const v = cfg?.masterQqUin ?? cfg?.qq?.masterQqUin ?? '';
  return String(v);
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
