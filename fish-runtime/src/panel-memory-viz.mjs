/**
 * V3 记忆演化可视化分析（panel-memory-viz.mjs）
 *
 * 直接从真实 soul.db 计算：
 *  - 艾宾浩斯留存率 R(t) = exp(-days / S)，S = 半衰期强度（受 importance 与 recall_count 强化）
 *  - 四档健康分布：永久核心 / 稳固记忆 / 正在淡化 / 濒危待加固
 *  - 近 14 天记忆变化趋势（每日新增 / 回想加固 / 淡化沉降）
 *  - 「帮她回想一下」接口：直接将指定濒危记忆 recall_count + 1 并刷新 updated_at
 */
import { openDb } from './memory.mjs';
import { dayKey } from './daykey.mjs';

function strengthDays(row) {
  const imp = Math.max(1, Number(row.importance || 2));
  const rec = Math.max(0, Number(row.recall_count || 0));
  if (String(row.kind) === 'core' || imp >= 5) return 3650;
  // 基础半衰期（天）随重要度与回想次数呈指数增强
  const base = imp === 4 ? 45 : imp === 3 ? 18 : imp === 2 ? 7 : 3;
  return base * (1 + rec * 0.65);
}

export function buildMemoryAnalytics(now = Date.now()) {
  const db = openDb({ write: false });
  const rows = db.prepare(
    "SELECT id, kind, content, importance, recall_count, created_at, updated_at, COALESCE(status,'active') AS status " +
    "FROM memory WHERE character_id='feiyu' ORDER BY id DESC LIMIT 8000"
  ).all();

  const buckets = { permanent: 0, strong: 0, fading: 0, endangered: 0, faded: 0 };
  const halfLifeBins = { '<3天': 0, '3-14天': 0, '14-60天': 0, '60天+': 0, '永久': 0 };
  const endangeredList = [];
  let sumRetention = 0;
  let activeCount = 0;

  // 14 天趋势桶
  const trendMap = new Map();
  for (let i = 13; i >= 0; i--) {
    const dk = dayKey(now - i * 86400_000);
    trendMap.set(dk, { day: dk.slice(5), added: 0, recalled: 0, faded: 0 });
  }

  for (const r of rows) {
    const st = String(r.status || 'active');
    const cDay = r.created_at ? dayKey(Number(r.created_at)) : '';
    const uDay = r.updated_at ? dayKey(Number(r.updated_at)) : '';
    if (trendMap.has(cDay)) trendMap.get(cDay).added += 1;
    if (st === 'faded' || st === 'superseded') {
      buckets.faded += 1;
      if (trendMap.has(uDay)) trendMap.get(uDay).faded += 1;
      continue;
    }
    activeCount += 1;
    if (Number(r.recall_count || 0) > 0 && trendMap.has(uDay)) {
      trendMap.get(uDay).recalled += 1;
    }
    const S = strengthDays(r);
    const halfLife = S * Math.LN2;
    if (S >= 3000) halfLifeBins['永久'] += 1;
    else if (halfLife < 3) halfLifeBins['<3天'] += 1;
    else if (halfLife < 14) halfLifeBins['3-14天'] += 1;
    else if (halfLife < 60) halfLifeBins['14-60天'] += 1;
    else halfLifeBins['60天+'] += 1;

    const lastAt = Math.max(Number(r.updated_at || 0), Number(r.created_at || 0));
    const ageDays = Math.max(0, (now - lastAt) / 86400_000);
    const R = S >= 3000 ? 1 : Math.exp(-ageDays / S);
    sumRetention += R;

    if (S >= 3000) buckets.permanent += 1;
    else if (R >= 0.72) buckets.strong += 1;
    else if (R >= 0.35) buckets.fading += 1;
    else {
      buckets.endangered += 1;
      if (endangeredList.length < 18) {
        endangeredList.push({
          id: r.id,
          kind: r.kind,
          text: String(r.content || '').slice(0, 88),
          retention: Math.round(R * 100),
          halfLifeDays: Number(halfLife.toFixed(1)),
          ageDays: Number(ageDays.toFixed(1)),
          recallCount: Number(r.recall_count || 0),
        });
      }
    }
  }

  // 生成理论艾宾浩斯遗忘曲线采样点（0 ~ 30 天：普通记忆 vs 回想强化后记忆）
  const curve = [];
  for (const d of [0, 1, 2, 3, 5, 7, 10, 14, 21, 30]) {
    curve.push({
      day: d,
      base: Math.round(Math.exp(-d / 7) * 100),
      reinforced: Math.round(Math.exp(-d / 28) * 100),
    });
  }

  return {
    ok: true,
    now,
    total: rows.length,
    activeCount,
    avgRetention: activeCount ? Math.round((sumRetention / activeCount) * 100) : 100,
    buckets,
    halfLifeBins,
    curve,
    trend: [...trendMap.values()],
    endangered: endangeredList.sort((a, b) => a.retention - b.retention),
  };
}

export function reinforceMemory(id) {
  const numId = Number(id || 0);
  if (!numId) return { ok: false, error: '无效记忆 ID' };
  const wdb = openDb({ write: true });
  const now = Date.now();
  const r = wdb.prepare("UPDATE memory SET recall_count = COALESCE(recall_count, 0) + 1, updated_at = ?, status = 'active' WHERE id = ? AND character_id = 'feiyu'").run(now, numId);
  return { ok: Number(r?.changes || 0) > 0, id: numId, updatedAt: now };
}

export async function handleMemoryVizRoute(req, res, u) {
  const json = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (u.pathname === '/api/memory/analytics') {
    try { return json(200, buildMemoryAnalytics()); } catch (e) { return json(500, { ok: false, error: String(e?.message || e) }); }
  }
  if (u.pathname === '/api/memory/reinforce' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let obj = {};
      try { obj = JSON.parse(body || '{}'); } catch {}
      try { return json(200, reinforceMemory(obj.id)); } catch (e) { return json(500, { ok: false, error: String(e?.message || e) }); }
    });
    return true;
  }
  return false;
}
