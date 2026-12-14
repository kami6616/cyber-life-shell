/**
 * 决策循环（2026-12-13 从 run.mjs 的 beat() 里提取）
 *
 * 这一拍做什么，原来全塞在 run.mjs 的 beat() 开头（1402-1826 行，四百多行）。
 * 实数下来，真正会跑的是三步：
 *   1. initializeDecision —— 先让 chooseBeat 挑一次（它的副作用必须照旧：焦点、差一点、刚看到的日志）
 *   2. readOwnDecision    —— 读我上一拍自己写下的「下次什么时候、干什么」，这是主的决策路径
 *   3. recordFreshness    —— 记这一拍干了什么、什么时候，更新空拍连击
 *
 * 原来那套 legacy 投票系统（规则票、神经元、项目、owed、裁判，硬开关 __legacyPick）
 * 和窄路投票（__pushOk = false）一拍都没跑过，这一次直接删了，没有搬进来。
 * 空拍检查那一段也只在 legacy 分支里跑，而且里面有个从没定义过的 DM，一并没搬。
 *
 * 行为跟改之前一模一样：跑的代码还是那几行，只是换了个地方住。
 */

import { currentBlock, loadPlan } from '../decide.mjs';
import { mostFresh, noteDone } from '../fresh.mjs';
import { pushThought } from '../state.mjs';
import { logLine } from '../config.mjs';

const FRESH_LABEL = {
  browse: '刷刷视频',
  make: '写点东西',
  think: '静静想事',
  learn: '学点新东西',
  speak: '找他聊几句',
  draw: '画张图',
};

/**
 * 从我写的那句话里猜这一下大概想干什么。
 * 2026-12-01 主人：不要「某个时候有人问她一句」，触发点在她自己身上。
 * 她上一拍醒来时自己写下「下次什么时候、要干什么」，下一拍就照着那条走，不再多问一遍。
 */
export function guessKindFrom(text) {
  const t = String(text || '');
  if (/睡|歇|躺|放空|什么都不/.test(t)) return /什么都不/.test(t) ? 'nothing' : 'rest';
  // 2026-12-04：学点没学过的东西归 learn
  if (/学|研究|弄明白|搞懂|查明白|源码|读文档|读代码|啃|上手试|试试新/.test(t)) return 'learn';
  // 2026-12-08：明确写一篇成品稿子才归 make；敲一行文档/改代码/整理文件等具体操作走 free（带工具真动手），避免撞 3 篇写稿上限
  if (/写一篇|成稿|新稿|续写|写完这|整理成一篇/.test(t)) return 'make';
  // 2026-12-08：只有明确是主动找主人搭话才归 speak；「看某某回没回 / 等回复 / 查评论」不再误判成 speak 掉进 speak-skip 空转
  if (/(找他|跟他|给主人|给他).*(说|聊|发|问|提醒)|主动开口|起个话头/.test(t)) return 'speak';
  if (/画|生图|出图/.test(t)) return 'draw';
  if (/刷视频|看视频|逛B站|逛抖音|逛贴吧/.test(t)) return 'browse';
  return 'free';
}

/**
 * 决策初始化：先把 chooseBeat 叫一次。
 *
 * chooseBeat 留在 run.mjs 里（它要用 rankTodo/loadGoals/db/loadAche 那一堆 beat 局部量），
 * 所以由调用方传进来，这边只管调它、把空拍连击取出来、起一个空 pick。
 * 注意：planBlock/drive 只是留着给调用方，原来也只有 legacy 死代码消费它们。
 */
export function initializeDecision(st, now, chooseBeat) {
  const planBlock = currentBlock(loadPlan(), now);
  // 触发后台焦点追踪与新鲜感采样（不覆盖主决策路径）
  chooseBeat(st, now, planBlock);
  const streak = Number(st.streakEmpty ?? 0);
  const pick = { kind: 'nothing', why: '', source: 'self' };
  return { streak, pick };
}

/**
 * 读我自己上一拍写下的那条（主决策路径）。
 *
 * 读上一拍自己写下的 why，猜成 kind 照做；
 * 连那句都没有，就 free——这一下我自己看着来。
 */
export function readOwnDecision(st, pick) {
  try {
    const own = String(st?.rhythm?.why || '').trim();
    const topic = String(st?.rhythm?.lastTopic || '').trim();
    if (own) {
      const next = {
        kind: guessKindFrom(own + ' ' + topic),
        why: own,
        source: 'self',
      };
      if (topic && topic !== own) next.thread = topic;
      logLine({ mode: 'own', kind: next.kind, why: next.why.slice(0, 70) });
      return next;
    }
    logLine({ mode: 'own', kind: 'free', why: '这一下我自己看着来' });
    return { kind: 'free', why: '这一下我自己看着来', source: 'self' };
  } catch (e) {
    logLine({ mode: 'own', error: String(e?.message ?? e).slice(0, 100) });
    return pick;
  }
}

/**
 * 新鲜感记账：记下这一拍干了什么、什么时候，顺带更新空拍连击与久未触发的念头。
 * 位置必须在 failguard 之后（failguard 会把 kind 改成 think），不然记的是错的那个。
 */
export function recordFreshness(st, now, pick, streak) {
  try {
    st.rhythm = { ...(st.rhythm ?? {}), lastKind: pick.kind, lastKindAt: now };
    noteDone(pick.kind, now);
    st.streakEmpty = (pick.kind === 'nothing' || pick.kind === 'rest') ? streak + 1 : 0;
    const mf = mostFresh(now);
    if (mf && mf.f >= 2.2) {
      const lab = FRESH_LABEL[mf.kind] || mf.kind;
      pushThought(st, '好些天没' + lab + '了，心里有点痒', { now, why: '新鲜感' });
    }
  } catch {}
}
