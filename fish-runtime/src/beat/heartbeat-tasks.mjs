// 心跳维护任务模块：每拍都要执行的维护性任务
// 从 run.mjs 提取

import { logLine } from '../config.mjs';
import { dayStr, homeoMood, pushThought, saveState } from '../state.mjs';

/**
 * 运行所有心跳维护任务
 * @param {object} st - 状态对象
 * @param {number} now - 当前时间戳
 * @param {function} say - 输出函数
 */
export async function runHeartbeatTasks(st, now, say) {
  // 1. 心情自动恢复（防止心情一直低迷）
  await runMoodHomeostasis(st, now);

  // 2. 承诺兑现检查
  await checkPledges(st, now, say);

  // 3. 言行一致性检查
  await checkIntegrity(st, now);

  // 4. 需求提醒（书桌便利贴）
  await suggestPendingNeeds(st, now);

  // 5. 记忆淡化（每天一次）
  await runMemoryFade(st, now);

  // 6. 电位累加
  await advancePotential(st, now);

  // 7. 疼痛消散
  await decayAche(st, now);
}

/**
 * 心情自动恢复：每拍往回挪一小步
 */
async function runMoodHomeostasis(st, now) {
  try {
    homeoMood(st, now);
  } catch (e) {
    logLine({ mode: 'heartbeat', kind: 'mood-homeostasis-error', error: String(e?.message ?? e).slice(0, 80) });
  }
}

/**
 * 承诺兑现检查：到点先兑账——真做过就销账，没做就认
 */
async function checkPledges(st, now, say) {
  try {
    const { duePledges, settlePledge, toolCallsSince } = await import('../pledges.mjs');

    for (const __p of duePledges(now)) {
      const tools = toolCallsSince(__p.at, { match: __p.match || '' });
      const hasAction = tools.length > 0;
      const hasSuccess = tools.some(t => t.ok !== false);
      const timelyStart = tools.some(t => (t.at - __p.at) < 5 * 60000);

      if (hasSuccess && timelyStart) {
        settlePledge(__p.id, { status: 'kept', note: '真做了，且及时' });
        logLine({ mode: 'pledge', kind: 'kept', promise: __p.promise });
      } else if (hasAction && !hasSuccess) {
        settlePledge(__p.id, { status: 'tried-failed', note: '试了但没成' });
        say('[没做成]', '我试了「' + __p.promise + '」，但没做成');
        logLine({ mode: 'pledge', kind: 'tried-failed', promise: __p.promise });
      } else if (hasAction && !timelyStart) {
        settlePledge(__p.id, { status: 'kept-late', note: '做了但拖延了' });
        logLine({ mode: 'pledge', kind: 'kept-late', promise: __p.promise });
      } else if (/讲|说|告诉|发你|给你看/.test(__p.promise) && !__p.lateOnce) {
        try {
          const PL = await import('../pledges.mjs');
          PL.extend(__p.id, { now });
          logLine({ mode: 'pledge', kind: 'late', promise: __p.promise });
        } catch {}
      } else {
        settlePledge(__p.id, { status: 'missed', note: '说了没做' });
        say('[没做到]', '我说过「' + __p.promise + '」，可我没动手');
        logLine({ mode: 'pledge', kind: 'missed', promise: __p.promise });
        try {
          const N = await import('../books.mjs');
          N.addProblem({
            what: '我答应过「' + __p.promise + '」，到点却没做（说了没做）',
            where: '自己的嘴',
            tried: '只说了，没调工具',
            source: 'self',
            key: 'pledge:' + __p.promise.slice(0, 20)
          });
        } catch {}
      }
    }
  } catch (e) {
    logLine({ mode: 'pledge', error: String(e?.message ?? e) });
  }
}

/**
 * 言行一致性检查：检查"说了要做"与"手上在做"是否一致
 */
async function checkIntegrity(st, now) {
  try {
    const IC = await import('../integrity-check.mjs');
    const issues = IC.checkIntentionAction(st, now);

    if (issues.length > 0) {
      logLine({
        mode: 'integrity',
        issues: issues.map(i => ({ type: i.type, severity: i.severity }))
      });
      st.integrityIssues = issues;
    } else {
      st.integrityIssues = [];
    }
  } catch (e) {
    logLine({ mode: 'integrity', error: String(e?.message ?? e).slice(0, 100) });
    st.integrityIssues = [];
  }
}

/**
 * 需求提醒：把到期的需求、报告、要求放到书桌便利贴
 */
async function suggestPendingNeeds(st, now) {
  // 需求提醒
  try {
    const ND = await import('../books.mjs');
    ND.suggestNeeds({
      st,
      threads: (await import('../books.mjs')).listThreads ? (await import('../books.mjs')).listThreads() : [],
      lastMsgAt: Number(st.lastMsgAt || 0),
      now
    });

    for (const __n of ND.dueAsks(now)) {
      const __ask = String(__n.ask || '').trim() || ('我需要：' + __n.what);
      ND.markAsked(__n.id);
      pushThought(st, '（书桌提醒）有件事想跟他提：' + __ask.slice(0, 60), { now, why: '考量' });
    }
  } catch {}

  // 报告提醒
  try {
    const { dueReport, reportLine, doneReport } = await import('../books.mjs');
    const __r = dueReport(now);
    if (__r) {
      const line = reportLine(__r);
      if (line) {
        doneReport(__r.id, { how: 'queued-thought', now });
        pushThought(st, '（书桌提醒）有件看完/办完的事还没顺口跟他说：' + String(line).slice(0, 70), { now, why: '考量' });
      }
    }
  } catch {}

  // 要求提醒
  try {
    const DM = await import('../books.mjs');
    for (const __d of DM.dueDemands(now)) {
      DM.missDemand(__d.id);
      pushThought(st, '（书桌提醒）他之前要我办的「' + String(__d.what).slice(0, 40) + '」还没落实', { now, why: '考量' });
    }
  } catch {}
}

/**
 * 记忆淡化：每天一次，把「只剩个影子」的记性真正落盘成 faded
 */
async function runMemoryFade(st, now) {
  try {
    if (String(st.forgetDay ?? '') !== dayStr(now)) {
      const { forgetApply } = await import('../memory.mjs');
      const { withWrite } = await import('../run.mjs'); // 注意：这里需要重构后调整导入路径

      const __f = await withWrite((w) => forgetApply(w, { now }), 'forget');
      st.forgetDay = dayStr(now);
      const __n = Number(__f?.result?.faded ?? __f?.faded ?? 0);

      if (__n > 0) {
        logLine({ mode: 'forget', faded: __n });
      }

      saveState(st);
    }
  } catch (e) {
    logLine({ mode: 'forget', error: String(e?.message ?? e) });
  }
}

/**
 * 电位累加：每拍安全推进并落盘神经电位
 */
async function advancePotential(st, now) {
  try {
    const P = await import('../potential.mjs');
    const pot = P.loadPot();
    P.advancePot(pot, { now });
    P.savePot(pot);
  } catch (e) {
    logLine({ mode: 'potential', kind: 'advance-error', error: String(e?.message ?? e).slice(0, 80) });
  }
}

/**
 * 疼痛消散：按当前未消散疼痛列表执行对账
 */
async function decayAche(st, now) {
  try {
    const A = await import('../pain.mjs');
    if (typeof A.loadAche === 'function' && typeof A.saveAche === 'function') {
      const cur = A.loadAche();
      if (Array.isArray(cur)) {
        const res = A.reconcile(cur, cur);
        if (res && Array.isArray(res.kept) && res.kept.length !== cur.length) {
          A.saveAche(res.kept);
        }
      }
    }
  } catch (e) {
    logLine({ mode: 'ache', kind: 'decay-error', error: String(e?.message ?? e).slice(0, 80) });
  }
}
