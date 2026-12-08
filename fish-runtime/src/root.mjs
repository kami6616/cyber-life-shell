// 统一可移植根路径（自动根据当前安装目录推算，无需任何硬编码绝对路径）
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __here = path.dirname(fileURLToPath(import.meta.url));
export const RUNTIME_ROOT = (process.env.FISH_RUNTIME_ROOT || path.resolve(__here, '..')).replace(/\\/g, '/');
export const HOME_ROOT = (process.env.CYBER_LIFE_HOME || process.env.DSH_HOME || path.resolve(RUNTIME_ROOT, '..')).replace(/\\/g, '/');
if (!process.env.DSH_HOME) process.env.DSH_HOME = HOME_ROOT;
if (!process.env.FISH_RUNTIME_ROOT) process.env.FISH_RUNTIME_ROOT = RUNTIME_ROOT;
export const SOUL_ROOT = (process.env.FISH_SOUL_DIR || path.join(HOME_ROOT, 'fish-soul')).replace(/\\/g, '/');
export const PET_API_FILE = (process.env.FISHPET_API || '').replace(/\\/g, '/');
