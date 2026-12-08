const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 跨拍、跨天的事（C7）：一件有步骤的事，一次只推一步
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const RT = __CYBER_RT;
const FILE = path.join(RT, 'state', 'projects.json');
const DAY = 86400000;

export function loadProjects() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

function save(list) {
  try { fs.writeFileSync(FILE, JSON.stringify(list, null, 1)); } catch { /* 写不上不影响这一拍 */ }
}

export function openProject({ title, why = '', steps = [], now = Date.now() } = {}) {
  const name = String(title ?? '').trim();
  if (name.length < 3) return { ok: false, error: '这事得有名字，三个字以上' };
  const list = loadProjects();
  if (list.some((p) => p.title === name && !p.closedAt)) return { ok: false, error: '这件事我已经开着呢' };
  const p = {
    id: randomUUID().slice(0, 8),
    title: name,
    why: String(why ?? '').slice(0, 200),
    steps: (Array.isArray(steps) ? steps : []).slice(0, 8).map((s) => ({ text: String(s).slice(0, 120), done: false, at: null })),
    createdAt: now,
    lastAt: now,
    closedAt: null,
  };
  if (p.steps.length === 0) p.steps = [{ text: '先想清楚第一步该干什么', done: false, at: null }];
  list.push(p);
  save(list);
  return { ok: true, project: p, text: `开了一件：${p.title}（${p.steps.length} 步，第一步是「${p.steps[0].text}」）` };
}

export function stepDone(id, { index = 0, note = '', now = Date.now() } = {}) {
  const list = loadProjects();
  const p = list.find((x) => x.id === id || x.title === id);
  if (!p) return { ok: false, error: '没找到这件事' };
  if (p.closedAt) return { ok: false, error: '这件已经收了' };
  const s = p.steps[index];
  if (!s) return { ok: false, error: `没有第 ${index + 1} 步` };
  if (s.done) return { ok: false, error: '这步早做完了' };
  s.done = true;
  s.at = now;
  s.note = String(note ?? '').slice(0, 200);
  s.picks = 0;
  s.stuckNotedAt = null;
  p.lastAt = now;
  const left = p.steps.filter((x) => !x.done);
  if (left.length === 0) p.closedAt = now;
  save(list);
  return {
    ok: true,
    project: p,
    closed: Boolean(p.closedAt),
    text: p.closedAt ? `「${p.title}」这一步做完，整件也收尾了` : `「${p.title}」第 ${index + 1} 步做完了，下一步：${left[0].text}`,
  };
}

export function closeProject(id, { now = Date.now() } = {}) {
  const list = loadProjects();
  const p = list.find((x) => x.id === id || x.title === id);
  if (!p) return { ok: false, error: '没找到这件事' };
  p.closedAt = now;
  save(list);
  return { ok: true, text: `「${p.title}」收了` };
}

export function projectListText() {
  const open = loadProjects().filter((p) => !p.closedAt);
  if (open.length === 0) return '手上没有开着的长事';
  const lines = open.map((p) => {
    const left = p.steps.filter((s) => !s.done);
    const done = p.steps.length - left.length;
    return `- ${p.title}（${done}/${p.steps.length}）下一步：${left[0]?.text ?? '该收了'}`;
  });
  return lines.join('\n');
}

export function currentStep({ now = Date.now() } = {}) {
  const open = loadProjects().filter((p) => !p.closedAt);
  if (open.length === 0) return null;
  // 最久没动的那件先推
  open.sort((a, b) => (a.lastAt ?? 0) - (b.lastAt ?? 0));
  const p = open[0];
  const idx = p.steps.findIndex((s) => !s.done);
  if (idx < 0) return null;
  const stale = now - (p.lastAt ?? 0) > DAY;
  return { project: p, index: idx, step: p.steps[idx], stale };
}

export function projectLines() {
  const p = currentStep();
  if (!p) return [];
  return [
    '[我手上正开着的一件事]',
    `${p.project.title}${p.project.why ? `（为什么：${p.project.why}）` : ''}`,
    `现在这一步：${p.step.text}${p.stale ? '（这事搁了一天多没动，有点搁手）' : ''}`,
    '（做完了用 project 工具把这一步勾掉；没做成也说一句卡在哪，别装作做完了。）',
  ];
}

/**
 * 记一笔「这一步被挑中了」。
 *
 * 以前只在 stepDone 时更新 lastAt，所以同一件「还差一步」的事会被一拍一拍反复挑中
 * （11-27 那件「把两处卡点发给 dsh」12:04/12:08/12:43 挑了三次都没动，没人发现——本子 #6）。
 * 现在每挑一次记一次；到第 3 次由 run.mjs 升级成「这一拍只做它」，并且第一次越线时
 * 记进她的问题本。
 */
export function noteStepPick(id, { index = 0, now = Date.now() } = {}) {
  const list = loadProjects();
  const p = list.find((x) => x.id === id || x.title === id);
  if (!p) return { ok: false };
  const s = p.steps[index];
  if (!s) return { ok: false };
  s.picks = Number(s.picks ?? 0) + 1;
  s.lastPickAt = now;
  // 别动 p.lastAt：那是「真拿它动过手」的时间，挑中不算
  const firstStuck = s.picks === 3 && !s.stuckNotedAt;
  if (firstStuck) s.stuckNotedAt = now;
  save(list);
  return { ok: true, picks: s.picks, firstStuck };
}
