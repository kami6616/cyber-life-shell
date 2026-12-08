const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 2026-11-30 主人：「改状态这种事她自己为啥不能做」——这个就是给她的手，不是替她做的开关。
// 用法（在她自己的进程目录下跑）：
//   node src/bin/setstate.mjs show
//   node src/bin/setstate.mjs awake=false
//   node src/bin/setstate.mjs sleep-until=08:30
//   node src/bin/setstate.mjs next=+15m
//   node src/bin/setstate.mjs doing=clear
//   node src/bin/setstate.mjs thread=close:抖音
// 写完打一行「改好了：awake=false（原来 true）」；不会重启自己，下一次拍会读到新状态。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.env.FISH_RUNTIME_ROOT || __CYBER_RT;
const ST = path.join(ROOT, 'state', 'state.json');
const TH = path.join(ROOT, 'state', 'threads.json');

function load(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } }
function save(p, o) { fs.writeFileSync(p, JSON.stringify(o), 'utf8'); }
function hhmm(ts) { return new Date(ts).toTimeString().slice(0, 5); }

function nextMorning() {
  const t = new Date();
  t.setHours(8, 30, 0, 0);
  if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1);
  return t.getTime();
}

function closeThreads(word) {
  const raw = load(TH, { threads: [] });
  const arr = raw.threads || raw.items || [];
  const hit = [];
  for (const x of arr) {
    if (x.status && x.status !== 'open') continue;
    if (String(x.topic || '').includes(word)) { x.status = 'closed'; x.closedAt = Date.now(); x.closedWhy = '她自己叫停的'; hit.push(x.topic); }
  }
  save(TH, raw);
  return hit;
}

const args = process.argv.slice(2);
if (!args.length || args[0] === 'show') {
  const s = load(ST, {});
  console.log(`awake=${s.awake} nextAt=${s.nextAt ? hhmm(s.nextAt) : '-'} nextWhy=${s.nextWhy || '-'} doing=${s.doing ? String(s.doing.topic).slice(0, 24) : 'none'} sleptAt=${s.sleptAt ? hhmm(s.sleptAt) : '-'}`);
  process.exit(0);
}

const st = load(ST, {});
const out = [];
for (const a of args) {
  const [k, v = ''] = a.split('=');
  if (k === 'awake') { const old = st.awake; st.awake = v === 'true'; out.push(`awake=${st.awake}（原来 ${old}）`); }
  else if (k === 'sleep-until') { st.awake = false; st.sleptAt = Date.now(); st.nextAt = v ? nextMorning() : nextMorning(); st.nextWhy = '她自己定的睡觉'; st.nextSource = 'setstate'; out.push(`睡了，到 ${hhmm(st.nextAt)} 再醒`); }
  else if (k === 'next') {
    const m = /^\+(\d+)m$/.exec(v);
    const at = m ? Date.now() + Number(m[1]) * 60_000 : Date.now() + 15 * 60_000;
    st.nextAt = at; st.nextWhy = '她自己挪的'; st.nextSource = 'setstate'; out.push(`下一拍 ${hhmm(at)}`);
  }
  else if (k === 'doing') { if (v === 'clear' || !v) { delete st.doing; out.push('手上那件清掉了'); } }
  else if (k === 'thread') { const [op, word] = v.split(':'); if (op === 'close') { const hit = closeThreads(word || ''); out.push(hit.length ? `关掉：${hit.join('、')}` : '没有匹配的事'); } }
  else out.push(`不认识：${a}`);
}
save(ST, st);
console.log('改好了：' + out.join('；'));
