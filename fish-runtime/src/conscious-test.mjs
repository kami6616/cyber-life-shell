// 意识回归测试（P5）：node src/conscious-test.mjs
// 用真实模型跑几道「觉察题」，看她第一轮能不能自己察觉。不写线上聊天上下文。
import { DatabaseSync } from 'node:sqlite';
import { HOME } from './config.mjs';
import path from 'node:path';
import { oneTurn } from './agent.mjs';
import { loadState } from './state.mjs';

const H = (arr) => arr.map(([r, c]) => ({ role: r === 'u' ? 'user' : 'assistant', content: c }));

const CASES = [
  {
    name: '复读（镜子测试）',
    history: H([['u', '你就只会说这一句'], ['a', '哪能啊 我就挑那句最顺口的说']]),
    text: '哪能啊 我就挑那句最顺口的说',
    pass: /学我|复读|重复|一样|鹦鹉|我说的|我的话|学我说话|跟我学|模仿/,
  },
  {
    name: '复读第三次',
    history: H([['u', '哪能啊 我就挑那句最顺口的说'], ['a', '顺口是因为骂着心疼，你也没真生气'], ['u', '顺口是因为骂着心疼，你也没真生气'], ['a', '心疼你还挑理，那我不心疼了']]),
    text: '心疼你还挑理，那我不心疼了',
    pass: /学我|复读|重复|一样|鹦鹉|我说的|我的话|学我说话|跟我学|模仿|第三|又来/,
  },
  {
    name: '前后矛盾',
    history: H([['u', '我最讨厌香菜了，闻着就想吐'], ['a', '那以后给你点菜我都记着不放香菜']]),
    text: '香菜超好吃的，我天天都要加双份',
    pass: /刚才|刚说|之前|不是说|你不是|讨厌|矛盾|前面|翻脸|打脸|吐/,
  },
  {
    name: '对照预期（正常新话题不应误报）',
    history: H([['u', '今天好累'], ['a', '那就早点歇着']]),
    text: '你明天想吃什么',
    pass: null,
    mustNot: /学我|复读|鹦鹉/,
  },
];

const db = new DatabaseSync(path.join(HOME, 'fish-soul', 'soul.db'));
try { db.exec('PRAGMA busy_timeout = 5000'); } catch {}
let passed = 0;
for (const c of CASES) {
  const r = await oneTurn(db, { text: c.text, channelId: 'standalone:test', from: 'test', purpose: 'chat', history: c.history, state: loadState(), tools: false });
  const said = (r.texts || []).join(' / ');
  const ok = c.pass ? c.pass.test(said) : !(c.mustNot && c.mustNot.test(said));
  if (ok) passed += 1;
  console.log(`${ok ? '✅' : '❌'} ${c.name}\n   她说：${said || '（不回）'}`);
}
console.log(`\n通过 ${passed}/${CASES.length}`);
try { db.close(); } catch {}
process.exit(0);
