/**
 * 手（2026-12-06 补）：tools.mjs 里 hands 工具 import 的是 src/vendor/hands.js，
 * 但这个文件一直躺在本体那边（dsh-fish-soul/lib/hands.js），这边从来没铺过来，
 * 所以截图那条腿一调就报 Cannot find module。这里只做一件事：原样转出去。
 */
export {
	ACTIONS,
	BLOCK_TITLES,
	checkAction,
	hands,
	handsLogTail,
} from 'file:///E:/DSH/home/profiles/desktop/node_modules/dsh-fish-soul/lib/hands.js';
