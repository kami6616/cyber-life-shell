const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 主动找「聊过的人」说句话：只认她自己真的聊过的人（behavior_log 里的 private:<uid>），
// 不碰陌生人；一天最多三条；发出去记账。
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const NOTES = (__CYBER_RT + '/notes');
// 12-01 主人发话：把「刚找过人隔六小时」这道闸拆了。只留一天条数上限，
// 想找谁当场就能找；判断该不该说，我自己负责。
export const DM = { days: 30, perDay: 12, maxChars: 120, minGapHours: 0 };

export function recentPeople(db, { now = Date.now(), days = DM.days } = {}) {
  const since = now - days * 86_400_000;
  let rows = [];
  try {
    rows = db
      .prepare(
        `SELECT channel_id AS ch, MAX(at) AS last_at, COUNT(*) AS n, MAX(text) AS sample
           FROM behavior_log
          WHERE at >= ? AND channel_id LIKE 'private:%'
          GROUP BY channel_id
          ORDER BY last_at DESC
          LIMIT 20`,
      )
      .all(since);
  } catch {
    return [];
  }
  return rows
    .map((r) => ({
      uid: String(r.ch).replace(/^private:/, ''),
      at: Number(r.last_at ?? 0),
      count: Number(r.n ?? 0),
      sample: String(r.sample ?? '').slice(0, 60),
    }))
    .filter((p) => /^\d{5,12}$/.test(p.uid));
}

export function dmCountToday(notesDir = NOTES, now = Date.now()) {
  const day = new Date(now);
  const file = `${notesDir}/dm-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.jsonl`;
  try {
    const lines = readFileSync(file, 'utf-8').split('\n').filter(Boolean);
    return lines.length;
  } catch {
    return 0;
  }
}

export function canDm({ notesDir = NOTES, now = Date.now(), lastDmAt = 0 } = {}) {
  if (dmCountToday(notesDir, now) >= DM.perDay) return { ok: false, why: '今天已经主动找过 ' + DM.perDay + ' 次了' };
  const gapMs = DM.minGapHours * 3_600_000;
  if (lastDmAt > 0 && now - lastDmAt < gapMs) {
    return { ok: false, why: '刚找过人，隔 ' + DM.minGapHours + ' 小时再说' };
  }
  return { ok: true };
}

export function logDm(row, { notesDir = NOTES } = {}) {
  const d = new Date(row.at ?? Date.now());
  const file = `${notesDir}/dm-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.jsonl`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify(row) + '\n', 'utf-8');
  } catch {
    /* 记不上不影响发 */
  }
}

/** 找谁说话：优先最近聊过、次数多、且不是主人（主人那边走主动开口那条路）。 */
export function pickPerson(people, { exclude = [] } = {}) {
  const pool = people.filter((p) => !exclude.includes(p.uid));
  if (pool.length === 0) return null;
  const scored = pool.map((p) => ({
    ...p,
    score: Math.min(1, p.count / 20) * 0.7 + Math.max(0, 1 - (Date.now() - p.at) / (7 * 86_400_000)) * 0.3,
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored[0];
}

export function dmPrompt(person) {
  return [
    { role: 'system', content: '你要主动给一个聊过几次的人发一条消息。像人一样，一两句，二十来字，别客套、别自我介绍、别问「在吗」。只输出消息本身。' },
    { role: 'user', content: '这个人上次跟我说的（节选）：' + person.sample + '。我想起来他/她了，想搭一句。' },
  ];
}
