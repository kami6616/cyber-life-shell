// 岗位表（2026-12-01 主人：α 按岗位分配模型——主力有脑子、杂活用便宜、犯难找强的）
// 所有模型都在 opencode-go 的 /zen/go/v1/models 里核实过存在、都支持工具。
// 想换哪一岗，只改这里；没写的岗位一律回落 main。
export const ROLES = {
  main:   { model: 'deepseek-v4.1-flash', temp: 0.85, why: '统一主力模型：deepseek-v4.1-flash' },
  chat:   { model: 'deepseek-v4.1-flash', temp: 0.9, why: '统一聊天模型：deepseek-v4.1-flash' },
  think:  { model: 'deepseek-v4.1-flash', temp: 0.7, why: '统一思考模型：deepseek-v4.1-flash' },
  judge:  { model: 'deepseek-v4.1-flash', temp: 0.4, why: '统一判断模型：deepseek-v4.1-flash' },
  write:  { model: 'deepseek-v4.1-flash', temp: 0.9, why: '统一写作模型：deepseek-v4.1-flash' },
  look:   { model: 'deepseek-v4.1-flash', temp: 0.5, why: '统一视觉模型：deepseek-v4.1-flash' },
  plan:   { model: 'deepseek-v4.1-flash', temp: 0.8, why: '统一规划模型：deepseek-v4.1-flash' },
  small:  { model: 'deepseek-v4.1-flash', temp: 0.4, why: '统一轻量模型：deepseek-v4.1-flash' },
  deep:   { model: String(process.env.FISH_DEEP_MODEL || 'deepseek-v4.1-flash'), temp: 0.6, why: '电脑后台硬核任务/连续排错弹性升档岗位（可通过 FISH_DEEP_MODEL 切换强模型）' },
};

/** 2026-12-08 主人要求全岗位模型统一锁定为 deepseek-v4.1-flash，不再切到其他模型 */
export const ROLE_ALT = {
  main: ['deepseek-v4.1-flash'],
  chat: ['deepseek-v4.1-flash'],
  think: ['deepseek-v4.1-flash'],
  judge: ['deepseek-v4.1-flash'],
  write: ['deepseek-v4.1-flash'],
  look: ['deepseek-v4.1-flash'],
  plan: ['deepseek-v4.1-flash'],
};

export function roleChain(name = 'main') {
  const first = roleOf(name).model;
  const alts = ROLE_ALT[String(name || 'main')] ?? ROLE_ALT.main;
  return [...new Set([first, ...alts, 'deepseek-v4.1-flash'])];
}

export function roleOf(name = 'main') {
  const k = String(name || 'main');
  return ROLES[k] ?? ROLES.main;
}

export function roleModel(name = 'main') {
  return roleOf(name).model;
}

/** 给日志/面板看的一段 */
export function rolesLine() {
  return Object.entries(ROLES)
    .map(([k, v]) => `${k}=${v.model}`)
    .join(' · ');
}
