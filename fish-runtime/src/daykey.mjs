// 2026-12-05 体检 bug 12：全项目到处用 `new Date(t).toISOString().slice(0,10)` 当「今天」，
// 那是 UTC 日——北京时间 0~8 点它给出的还是前一天，跨天判断（配额/规矩/账本）整段错位。
// 统一的本地日在这里，谁要「今天」就用它。
export function dayKey(now = Date.now()) {
  const d = new Date(now);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
