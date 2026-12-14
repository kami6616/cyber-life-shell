/**
 * 测试 beat/decision-loop 模块（2026-12-13）
 *
 * 只跑不会碰线上状态的检查：
 *  - guessKindFrom 是真纯函数，逐条断言归类
 *  - initializeDecision 用 stub chooseBeat，只读 state/plan-current.json
 *  - readOwnDecision / recordFreshness 只验导出：前者每条路都写 logLine、后者会写 state/fresh.json，
 *    跑起来会往她自己的日志和新鲜感记录里塞假数据，所以不在测试里调用。
 */

import assert from 'node:assert';
import { guessKindFrom, initializeDecision, readOwnDecision, recordFreshness } from './beat/decision-loop.mjs';

console.log('✅ decision-loop.mjs 模块导入成功');

for (const [name, fn] of [
  ['guessKindFrom', guessKindFrom],
  ['initializeDecision', initializeDecision],
  ['readOwnDecision', readOwnDecision],
  ['recordFreshness', recordFreshness],
]) {
  assert.equal(typeof fn, 'function', `${name} 应该是函数`);
  console.log(`  ✅ ${name} 已正确导出`);
}

// guessKindFrom 归类（和搬走之前一字不差）
const cases = [
  ['睡一会儿', 'rest'],
  ['什么都不干', 'nothing'],
  ['学一下源码', 'learn'],
  ['写一篇稿子', 'make'],
  ['找他问问', 'speak'],
  ['画个图', 'draw'],
  ['刷视频', 'browse'],
  ['随便走走', 'free'],
  ['', 'free'],
  [undefined, 'free'],
];
for (const [input, want] of cases) {
  assert.equal(guessKindFrom(input), want, `guessKindFrom(${JSON.stringify(input)}) 应该是 ${want}`);
}
console.log(`  ✅ guessKindFrom 归类 ${cases.length} 条全对`);

// initializeDecision：chooseBeat 只叫一次，空拍连击和空 pick 照旧
let called = 0;
const st = { streakEmpty: 3 };
const init = initializeDecision(st, Date.now(), () => { called += 1; return 'stub-drive'; });
assert.equal(called, 1, 'chooseBeat 应该只被叫一次');
assert.equal(init.streak, 3, '空拍连击应该从 st.streakEmpty 取');
assert.deepEqual(init.pick, { kind: 'nothing', why: '', source: 'self' });
console.log('  ✅ initializeDecision 调用次数 / 空拍连击 / 空 pick 正确');

console.log('\n所有检查通过！');
