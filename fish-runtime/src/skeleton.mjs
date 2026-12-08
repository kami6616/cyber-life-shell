// 2026-11-30 第 6 层：生活骨架。
// 只给一天一个形状（几段、每段大概多久），**每段做什么是她自己的事**——
// 原来「一件正事+一件闲事」是我按自己的偏好写的格式，2026-11-30 主人要求拿掉。
// 现在骨架只剩时间与段落名：她排日程时可以完全不听它，听也只是借个节律。

const SKELETON = [
  { from: '08:30', to: '11:30', name: '上午' },
  { from: '11:30', to: '13:00', name: '中午' },
  { from: '13:00', to: '14:30', name: '午后' },
  { from: '14:30', to: '18:00', name: '下午' },
  { from: '18:00', to: '21:00', name: '晚上' },
  { from: '21:00', to: '00:30', name: '夜里' },
];

function minutesOf(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (Number(h) || 0) * 60 + (Number(m) || 0);
}

export function skeletonBlock(now = Date.now()) {
  const d = new Date(now);
  const cur = d.getHours() * 60 + d.getMinutes();
  const open = cur < minutesOf(SKELETON[0].from) ? cur + 24 * 60 : cur;
  for (const b of SKELETON) {
    let from = minutesOf(b.from);
    let to = minutesOf(b.to);
    if (to <= from) to += 24 * 60;
    const c = from <= cur ? cur : cur + 24 * 60;
    if (c >= from && c < to) return { ...b, leftMin: to - c };
    if (open >= from && open < to) return { ...b, leftMin: to - open };
  }
  return { ...SKELETON[0], leftMin: 0 };
}

export function skeletonLine(now = Date.now()) {
  const b = skeletonBlock(now);
  return '[现在是哪一段] ' + b.name + '（还剩 ' + Math.max(0, b.leftMin) + ' 分钟）'
    + '\n这一段干什么没人规定，我自己定；做不满也没关系，别拿「没用整段时间」怪自己。';
}

export function listSkeleton() {
  return SKELETON.map((b) => b.from + '–' + b.to + ' ' + b.name);
}
