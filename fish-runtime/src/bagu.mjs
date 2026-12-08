// 「鱼八股」的那几刀（2026-12-04 建，2026-12-04 12:20 补齐）
// 主人 12-03 让加一层出口检查，鱼答应「再加三样：用词准不准、有没有乱用逻辑词、是不是又在解释」；
// 12-04 他看完说「检查这层有没有做到位，现在说话还是说鱼八股，帮她落实」——
// 12-04 中午拿 1234 条真发出去的私聊当语料量了一遍，发现这层只拦住了句号和斜杠（2/21），
// 剩下的全漏：认怂口癖被「喵」挡掉、冒号 8%、破折号 5.5%、括号 2%、自我点评整条没删。
// 这个文件只放**真改写**的那几刀，出口检查（speechcheck.mjs）和规矩执行器（rules.mjs）都用它。
//
// 七刀：
//   1 开头应声       「嗯，我认 / 懂了喵，那就…」             → 摘掉应声，直接从正事说起
//   2 自我点评整条   「嗯，这句我说得不准喵」                  → 整条删掉（没什么可说的就别发）
//   3 认怂口癖       「我认了 / 这话我认 / 被你说中了」        → 删掉（规矩 #77「不要说我认了」）
//   4 「不是…是…」   「不是我怕花，是怕你只剩这个价」          → 压成「怕你只剩这个价」
//   5 解释尾巴       「我的意思是 / 说白了 / 真正的问题是…」   → 整个从句去掉
//   6 冒号破折号     「我看了下你机器：…」「…——我这儿慢」     → 换逗号（这是作文腔，不是说话）
//   7 括号补注       「我这边停了（进程没了）」                → 去括号留字

// 语气词尾巴：认怂口癖后面常挂一个（12-04 实数：带「喵」的 26 条里，这一条一个都没拦住）
const TAIL = '[喵呀啊哈哦诶呢吧了嘛哟~～]*';

// 开头应声：可以是单个，也可以是「嗯 + 我认」这种叠的
const META_WORDS = ['这话我认', '我认了', '我认', '你说得对', '你说得没错', '说得对', '懂了', '明白了', '知道了', '学会了', '被你说中了', '行吧', '好吧'];
const META_OPEN = new RegExp(
  `^(?:(?:嗯|哦|噢|诶|行)[\\s，,、]*)?(?:${META_WORDS.join('|')})${TAIL}[，,。.、！!？?…\\s]*`,
);
// 纯应声开头（「嗯，」「行喵 」）—— 只有当后面还有正文时才摘。
// 12-04 实测：不能只写 [\s，,、]*，否则「行啊，这个我干」会被摘成「啊，这个我干」——
// 应声后面必须真有一个停顿（逗号/空格），「行啊」「嗯呢」这种是一个词，不是一个应声。
// 后再补：语气词挂在应声后面再跟停顿，也算应声（「行喵 这话我收下了」——她真这么发过）。
const ACK_ONLY = new RegExp(`^(?:嗯|哦|噢|诶|行|行吧|好吧)${TAIL}(?:[，,、]\\s*|\\s+)`);

// 认怂口癖：出现在任何独立位置，允许挂语气词
const ADMIT_RE = new RegExp(
  `(^|[\\s，,。！？…、])(这话我认|这个我认|这点我认|这事我认|我认了|我认|我服了|被你说中了)${TAIL}(?=[\\s，,。！？…、]|$)`,
  'g',
);
const ADMIT_BARE = new RegExp(`(^|[\\s，,。！？…、])(认了)${TAIL}(?=[\\s，,。！？…、]|$)`, 'g');

// 整条就是一句自我点评：没有任何信息，删
const SELF_CRIT = new RegExp(
  `^(?:嗯|哦|诶)?[\\s，,]*(?:`
  + `(?:这句|刚那句|刚才那句|上面那句|上一条|我刚那句)(?:话)?(?:我)?(?:说|讲|写|答|接)得?(?:不准|不对|不好|不清楚|太急|太满|有点乱|太快)`
  + `|(?:这句|刚才那个|上一条)(?:我)?没(?:接好|说好|答好|听清)`
  + `|(?:我)?(?:刚才|刚刚)?(?:说|讲|答)错了`
  + `)${TAIL}[，,。.！!？?…\\s]*$`,
);

// 「不是 A，是 B」：A 是自我辩解，B 才是真话
const NOT_IS_RE = /(^|[\s，,。！？…、])不是([^，。！？\n]{1,14})[\s，,]+(?:而是|是)([^，。！？\n]{1,80})/g;
// 2026-12-04 补：紧跟在一个词后面时（「它勾人不是靠画面精致，是…」），
// 前面那个词是主语，整段删掉就没主语了。这种只把「不是A，是B」压成「是B」，
// 让「它勾人」还挂着（实测语料里这条命中 1 次：「它勾人不是靠画面精致，是一上来…」）。
const NOT_IS_GLUED = /([^，,。！？\s…、])不是([^，。！？\n]{1,14})[\s，,]+(?:而是|是)([^，。！？\n]{1,80})/g;

// 解释尾巴：出现就是给刚说过的话再补一层说明（句首或句中都算）
const EXPLAIN_TAIL = /^(我的意思是|我意思是|意思是说|我是想说|我是说|说白了|也就是说|换句话说|简单来说|换句话说吧|我是这么想的|我说的意思是|真正的问题是|真正的问题在于|根本原因是|根本原因在于|值得注意的是|需要注意一下)/;
// 2026-12-04：「真正的问题是 X」这种，X 往往是那一条里唯一的信息，
// 整句删掉就把后半句的主语一起删了（实测：「真正的问题是我做完事没留记录，那条催我的路就找不到…」
// 删完变成「那条催我的路就找不到该催什么」——读的人不知道在催什么）。
// 所以这一类只摘framing，把 X 留着；纯空话（我的意思是/说白了）才整句去掉。
const EXPLAIN_KEEP = /^(真正的问题是|真正的问题在于|根本原因是|根本原因在于|值得注意的是|需要注意一下)/;
const EXPLAIN_ANY = /(我的意思是|我意思是|意思是说|我是想说|我是说|说白了|也就是说|换句话说|简单来说|真正的问题是|根本原因是)/;

// 冒号/破折号：说话不这么断句，换成逗号（URL、代码、时间不动）
const COLON_RE = /：/;
const DASH_RE = /[—－]{1,2}|--/;

const tidy = (s) => String(s ?? '')
  .replace(/[，,]\s*([，,。！？…])/g, '$1')
  .replace(/^[，,、\s]+/, '')
  .replace(/\s{2,}/g, ' ')
  .replace(/[，,]\s*$/, '')
  .trim();

/** 开头应声：删掉之后剩太少就不删（她真就只说了这么一句） */
export function stripMetaOpen(s) {
  const t = String(s ?? '').trim();
  let m = META_OPEN.exec(t);
  if (m) {
    const rest = tidy(t.slice(m[0].length));
    if ([...rest].length >= 4) return rest;
    return t;
  }
  m = ACK_ONLY.exec(t);
  if (!m) return t;
  const rest = tidy(t.slice(m[0].length));
  // 「嗯，」后面得真有话；只有三个字以内的也应声就留着（那是真应声）
  if ([...rest].length < 6) return t;
  return rest;
}

/** 整条都是自我点评：删掉整条 */
export function dropSelfCrit(s) {
  const t = String(s ?? '').trim();
  return SELF_CRIT.test(t) ? '' : t;
}

/** 认怂口癖：删掉，别留一个空逗号；整条只有这个就整条不要了 */
export function dropAdmit(s) {
  const t = String(s ?? '');
  if (!ADMIT_RE.test(t) && !ADMIT_BARE.test(t)) {
    ADMIT_RE.lastIndex = 0;
    ADMIT_BARE.lastIndex = 0;
    return t;
  }
  ADMIT_RE.lastIndex = 0;
  ADMIT_BARE.lastIndex = 0;
  let out = tidy(t.replace(ADMIT_RE, '$1').replace(ADMIT_BARE, '$1'));
  // 「认，我认。自己留的评论…」删完会剩一个孤零零的「认，」——一起摘掉
  const lone = /^(认|中|对|是|嗯)[，,]\s*/.exec(out);
  if (lone && [...out.slice(lone[0].length)].length >= 4) out = tidy(out.slice(lone[0].length));
  if (out === '') return '';
  // 删完只剩「。」「嗯」这种，说明这条话本身就是一句认怂——不要了
  const bare = out.replace(/[\s，,。.！!？?…、~～]+/g, '');
  if ([...bare].length <= 3 && /^(嗯|哦|噢|诶|行|好吧|行吧|中|好|是|对|知道了|明白)?$/.test(bare)) return '';
  return out;
}

/** 「不是 A，是 B」→「B」；B 太短就不动（别把真话改瘸） */
export function fixNotIs(s) {
  const t = String(s ?? '');
  if (!t.includes('不是')) return t;
  let next = t.replace(NOT_IS_RE, (m, lead, a, b) => {
    const bb = String(b ?? '').trim();
    if ([...bb].length < 4) return m;
    return lead + bb;
  });
  // 主语贴着「不是」的（「它勾人不是靠画面精致，是…」）：留主语，把「不是A」摘掉。
  next = next.replace(NOT_IS_GLUED, (m, keep, a, b) => {
    const bb = String(b ?? '').trim();
    if ([...bb].length < 4) return m;
    return keep + '，' + bb;
  });
  if (next === t) return t;
  return tidy(next);
}

/** 解释尾巴：按逗号切句，去掉以那些词开头的那一小句 */
export function dropExplainTail(s) {
  const t = String(s ?? '');
  if (!EXPLAIN_ANY.test(t)) return t;
  const parts = t.split(/(?<=[，,])/);
  const kept = parts
    .map((p) => {
      const head = String(p).replace(/^[，,]+/, '');
      // 「真正的问题是 X」→ 留 X，只摘掉前面那个架子
      if (EXPLAIN_KEEP.test(head.trim())) {
        const stripped = head.trim().replace(EXPLAIN_KEEP, '');
        return stripped ? stripped + (/[，,]$/.test(p) ? '，' : '') : p;
      }
      return p;
    })
    .filter((p) => !EXPLAIN_TAIL.test(String(p).trim().replace(/^[，,]+/, '')));
  if (kept.join('') === parts.join('')) return t;
  const out = tidy(kept.join(''));
  return out || t;
}

/** 冒号 → 逗号（全角冒号才是作文腔；网址里的 : 不动） */
export function fixColon(s) {
  const t = String(s ?? '');
  if (!COLON_RE.test(t)) return t;
  if (/https?:\/\//.test(t)) return t;
  return tidy(t.replace(/：/g, '，'));
}

/** 破折号 → 逗号 */
export function fixDash(s) {
  const t = String(s ?? '');
  if (!DASH_RE.test(t)) return t;
  return tidy(t.replace(/[—－]{1,2}|--/g, '，'));
}

/** 括号补注：去括号、字留着（markdown 链接、路径、代码不碰） */
export function dropParenNote(s) {
  const t = String(s ?? '');
  if (!/[（(]/.test(t)) return t;
  if (/\]\(|`[^`]*`|!\[|[A-Za-z]:\\/.test(t)) return t;
  return tidy(t.replace(/[（(]([^（）()\n]{1,40})[）)]/g, '$1'));
}

/**
 * 一次过七刀。
 * @param {string} s
 * @returns {{text: string, codes: string[]}}
 */
export function applyBagu(s) {
  let t = String(s ?? '');
  const codes = [];
  const step = (code, fn) => {
    const n = fn(t);
    if (n !== t) { t = n; codes.push(code); }
  };
  step('meta-open', stripMetaOpen);
  step('self-crit', dropSelfCrit);
  if (t === '') return { text: '', codes };
  step('admit', dropAdmit);
  if (t === '') return { text: '', codes };
  // 冒号/破折号先换成逗号：不然「不是A——是B」这种，not-is 那一刀认不出中间的停顿，
  // 会整条漏掉（实测「可工具还是报…，不是窗口的事——是我这边连不上它」两跑结果不一样）。
  step('colon', fixColon);
  step('dash', fixDash);
  step('not-is', fixNotIs);
  step('explain', dropExplainTail);
  step('paren', dropParenNote);
  // 前面几刀摘完开头，常又露出一个应声（「嗯，我认喵，脑子…」→「脑子…」没问题，
  // 但「嗯，我认。短。」→「行，短」这种摘完还剩着）。收尾再摘一次。
  if (t) { const n = stripMetaOpen(t); if (n !== t) { t = n; if (!codes.includes('meta-open')) codes.push('meta-open'); } }
  return { text: t, codes };
}

export { META_OPEN, ACK_ONLY, ADMIT_RE, NOT_IS_RE, EXPLAIN_TAIL, SELF_CRIT as SELF_CRIT_RE };

/**
 * 写之前就该守住的那几句（进提示词用，见 rules.mjs 的 styleHints）。
 * 2026-12-04：出口这几刀是无条件跑的（不看她本子里有没有这条规矩），
 * 所以提示词里也得无条件告诉她——不然她每轮都在「先写出来、再被删掉」。
 */
export const BAGU_HINTS = [
  '直接说正事，开头别先应一声（嗯/行/懂了/我认/你说得对）',
  '要补一句「我的意思是」「真正的问题是」的时候，那句话本身就是解释，去掉它',
  '句子短着说：不用冒号起一串、不用破折号补一句、不用括号加注',
];
