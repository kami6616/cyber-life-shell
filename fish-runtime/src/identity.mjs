// 跨平台硬身份认人中心（2026-12-06）：
// 核心原则：严格「看平台 + 看唯一账号/精确用户名」认人，绝不凭模糊记忆或聊天内容把陌生人/朋友错认成主人。
import fs from 'node:fs';
import path from 'node:path';
import { HOME, loadConfig, masterUin } from './config.mjs';
import { lookupFriend } from './friends.mjs';

const FILE = path.join(HOME, 'fish-runtime', 'state', 'identities.json');

function loadMap() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

function saveMap(data) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
  } catch {}
}

/** 读取主人在各平台的硬绑定账号清单（未配置的平台绝不乱猜） */
export function masterAccounts() {
  const cfg = loadConfig();
  const saved = loadMap();
  const qqMaster = String(masterUin(cfg) || '').trim();
  const m = saved.master || {};
  return {
    qq: new Set([qqMaster, ...(Array.isArray(m.qq) ? m.qq : [])].map((x) => String(x || '').trim()).filter(Boolean)),
    douyin: new Set(['心素', ...(Array.isArray(m.douyin) ? m.douyin : [])].map((x) => String(x || '').trim()).filter(Boolean)),
    bili: new Set([...(Array.isArray(m.bili) ? m.bili : [])].map((x) => String(x || '').trim()).filter(Boolean)),
    tieba: new Set([...(Array.isArray(m.tieba) ? m.tieba : [])].map((x) => String(x || '').trim()).filter(Boolean)),
  };
}

/** 绑定或更新主人在某平台的精确账号（uid / sec_uid / 精确用户名） */
export function bindMasterAccount(platform, accountId) {
  const p = String(platform || '').trim().toLowerCase();
  const id = String(accountId || '').trim();
  if (!p || !id) return { ok: false, error: '需要 platform 和 accountId' };
  const data = loadMap();
  data.master = data.master || {};
  const arr = Array.isArray(data.master[p]) ? data.master[p].map(String) : [];
  if (!arr.includes(id)) arr.push(id);
  data.master[p] = arr;
  saveMap(data);
  return { ok: true, platform: p, accounts: arr };
}

/**
 * 严格按「平台 + 账号ID / 精确昵称」判定身份
 * @returns {{ role: 'master'|'friend'|'stranger', isMaster: boolean, platform: string, accountId: string, name: string, label: string, note: string }}
 */
export function resolveIdentity({ platform = 'qq', uid = '', name = '' } = {}) {
  const plat = String(platform || 'qq').trim().toLowerCase();
  const id = String(uid || '').trim();
  const nm = String(name || '').replace(/^(B站|抖音|贴吧|QQ)[\s·:：]+/, '').trim();
  const masters = masterAccounts();
  const set = masters[plat] || new Set();

  // 1) 硬认主人：QQ/B站严格比对 uid；抖音优先比对 uid/sec_uid，其次严格全等匹配精确账号名（绝不做 includes 模糊包含）
  let isMaster = false;
  if (plat === 'qq' || plat === 'bili') {
    if (id && set.has(id)) isMaster = true;
  } else {
    if (id && set.has(id)) isMaster = true;
    else if (nm && set.has(nm)) isMaster = true;
  }

  if (isMaster) {
    return {
      role: 'master',
      isMaster: true,
      platform: plat,
      accountId: id || nm,
      name: nm || '主人',
      label: `[主人｜${plat}:${id || nm}]`,
      note: '确认是主人本人账号',
    };
  }

  // 2) 查熟人/朋友档案（按平台严格隔离）
  const fr = lookupFriend(id || nm, plat);
  if (fr) {
    return {
      role: 'friend',
      isMaster: false,
      platform: plat,
      accountId: id || fr.uid || nm,
      name: nm || fr.name,
      label: `[朋友:${fr.name}｜${plat}:${id || fr.uid || fr.name}]`,
      note: fr.note || fr.impression || '熟人',
    };
  }

  // 3) 其余一律明确标为陌生人/未建档账号（严禁脑补成主人）
  return {
    role: 'stranger',
    isMaster: false,
    platform: plat,
    accountId: id || nm || 'unknown',
    name: nm || id || '未知账号',
    label: `[非主人·陌生账号｜${plat}:${id || nm || '未知'}]`,
    note: '未绑定为主人或熟人，禁止认作主人',
  };
}
