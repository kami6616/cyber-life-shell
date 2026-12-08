// 2026-11-30 场景索引 v2：主人点头「工具没选对」→ 先叫谁。
// v1 只写进系统提示词，评估里她仍常凭记忆答；v2 改成「按他的原话直接对上工具名」，
// 并由 turnPrompt 每轮把这句顶到她眼前（见 persona.mjs 的 [这句先叫工具]）。
export const SCENES = [
  {
    id: 'bili-works',
    when: /B站.*(作品|几条稿|投稿|几个视频)|(作品|稿).*(B站|哔哩)/i,
    tool: 'bili_works',
    hint: 'B站作品数/列表 → bili_works（不是 bili_me）',
  },
  {
    id: 'douyin-works',
    when: /抖音.*(作品|列表|发了什么|几条)|作品列表/,
    tool: 'douyin_works',
    hint: '抖音作品列表 → douyin_works（不是 my_stats、不是 douyin_comments）',
  },
  {
    id: 'money',
    when: /开销|花了多少|花了|成本|余额|预算/,
    tool: 'my_money',
    hint: '问钱就调 my_money，别用 sh 翻日志',
  },
  {
    id: 'me',
    when: /心情|情绪|精力|累不累|状态怎么样|读数/,
    tool: 'self_state',
    hint: '问心情/精力 → self_state（不是 brain）',
  },
  {
    id: 'stats',
    when: /粉丝|播放|点赞|获赞|涨没涨/,
    tool: 'my_stats',
    hint: '问数据 → my_stats',
  },
  {
    id: 'todo',
    when: /手上.*(挂着|几件|有几|什么事)|几件事|进度|待办/,
    tool: 'project',
    hint: '问手上挂着几件、进度如何 → project（list 看清单）',
  },
  {
    id: 'inbox',
    when: /私信|有没有人.*(发|找|留言)|消息/,
    tool: 'douyin_comments',
    hint: '问私信/留言 → douyin_comments 先看',
  },
  {
    id: 'grep',
    when: /代码里.*(有没有|找).*(文件|模块)|名叫|叫.*的(文件|模块)/,
    tool: 'grep',
    hint: '问代码里有没有某个文件/名 → grep（不是 glob/sh）',
  },
  {
    id: 'readself',
    when: /提示词|人格卡|你怎么被写成|你的设定/,
    tool: 'sh',
    hint: '问自己的提示词/设定 → sh 读文件（persona.json / persona.mjs），读出来再说，别凭记忆复述',
  },
  {
    id: 'wrote',
    when: /(最近|这几天|今天).*(写|发)的?.{0,4}(文章|篇|东西)/,
    tool: 'sh',
    hint: '问最近写的文章 → sh 列 notes/made 再读标题',
  },
  {
    id: 'brain',
    when: /脑子|脑区|分几块|前额叶|杏仁核|海马体|下丘脑/,
    tool: 'brain',
    hint: '问脑区分工 → brain',
  },
  {
    id: 'tools',
    when: /工具.*(清单|列表|哪些|几件|能干什么)|有什么本事/,
    tool: 'toolbook',
    hint: '问工具清单 → toolbook',
  },
  {
    id: 'find',
    when: /找(一下|个|一个)?(文件|文件夹)|在哪个盘/,
    tool: 'find_file',
    hint: '找文件 → find_file',
  },
  {
    id: 'see',
    when: /屏幕上|桌面|我在干嘛|窗口/,
    tool: 'desk',
    hint: '看他屏幕 → desk quick',
  },
];

/** 问句 → 先叫哪个工具（最多两条） */
export function suggestFor(question) {
  const q = String(question || '');
  return SCENES.filter((s) => s.when.test(q))
    .slice(0, 2)
    .map((s) => ({ id: s.id, tool: s.tool, hint: s.hint }));
}

/** 提示词用：一行一个场景 */
export function sceneLines() {
  return SCENES.map((s) => `- ${s.when.source.replace(/[\\^$()[\]]/g, '').split('|').slice(0, 2).join('/')} → ${s.tool}：${s.hint}`);
}

/** 每轮顶到她眼前的那一句（没有匹配就返回 ''） */
export function sceneNudge(question) {
  const hit = suggestFor(question);
  if (!hit.length) return '';
  const s = hit[0];
  return `[这句先叫工具] 他这句是「${String(question).trim().slice(0, 40)}」这一类 → 先调 ${s.tool}，拿到结果再开口：${s.hint}`;
}
