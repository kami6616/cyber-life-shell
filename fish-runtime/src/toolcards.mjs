// 工具说明书：每个工具能做到什么、多强、多贵。
// 她原来的工具描述只有「干什么」，不知道自己手里这堆东西「有多强」——
// 于是遇到难题不会挑工具，只会死磕。这里给每个工具打上标签和量化上限。
// 字段：domain 领域 / power 一句「有多强」/ can 具体能做到什么 / cost 代价 / need 需要的输入

export const CARDS = {
  sh: { domain: '动手', power: '在本机跑任意命令，最长 3 分钟一条，一天 400 条', can: ['跑脚本、跑测试', '读注册表/进程/端口', '批量处理文件'], cost: '几乎免费，但也最危险——真正会出事的才被拦', need: 'cmd 一句话' },
  edit_file: { domain: '改代码', power: '按「找到这段→换成这段」精确改，改 fish-runtime 会自动留底', can: ['改自己的一行逻辑', '批量替换（all:true）', '改坏语法自动退回原样'], cost: '免费；不能改受补丁守护的插件文件', need: 'file + find + replace' },
  fs_read: { domain: '动手', power: '读整个文件，最大 400KB', can: ['看源码', '看日志', '看别人的配置'], cost: '免费', need: 'path' },
  fs_write: { domain: '动手', power: '整篇写文件，只限 fish-runtime / fish-soul / free-work 三片', can: ['写脚本', '写文章', '写新工具'], cost: '免费；改自己的代码会先留底' },
  fs_list: { domain: '动手', power: '列一层目录，最多 80 条', can: ['看某个目录有什么'] },
  glob: { domain: '找东西', power: '按通配符找文件（支持 **），最多 300 个', can: ['找所有 *.mjs', '找名字带 tool 的文件'] },
  grep: { domain: '找东西', power: '全仓搜内容，回「文件:行: 内容」，最多 200 条命中', can: ['找某个函数定义在哪', '找谁引用了这个变量', '搜日志里的报错'] },
  find_file: { domain: '找东西', power: '按名字/后缀/内容在整盘找，默认 20 秒、6 层、20 条', can: ['找他 E 盘里那个文件', '按后缀捞一堆素材'] },
  check: { domain: '改代码', power: '跑 node --check，语法错直接把错原文给你', can: ['改完先验语法'] },
  windows: { domain: '看屏幕', power: '一次列出所有可见窗口（标题+进程），约 0.2 秒', can: ['看他在干什么', '找要操作的那个窗口'] },
  desk: { domain: '操作电脑', power: '读窗口里的控件（UIA），按名字点/打字/按键/滚轮；读约 0.7~0.8 秒', can: ['点原生程序里的按钮', '往输入框打字（中文不乱）', '按快捷键'], cost: '动鼠标键盘要先问他「可以」', need: 'action + name 或坐标' },
  look_screen: { domain: '看屏幕', power: '截屏 + 看图约 1.5~2 秒，能读出画面上的字', can: ['看他屏幕上是啥', '看报错弹窗写的什么'] },
  hands: { domain: '操作电脑', power: '老的屏幕手：点击/双击/输入/按键/滚动，走系统级 MCP', can: ['坐标点击（找不到控件名时）'] },
  bili_search: { domain: 'B站', power: '搜视频，10~30 条，带播放量', can: ['找同类爆款', '看别人怎么起标题'] },
  bili_me: { domain: 'B站', power: '读自己账号（粉丝/播放/动态数）', can: ['发完东西看数据'] },
  bili_works: { domain: 'B站', power: '列自己投过的稿（含播放、评论数）', can: ['核对投稿成没成'] },
  bili_reply: { domain: 'B站', power: '在视频/动态下回评论；同楼只回 1 次、同人 2 次', can: ['回评论', '接热评'] },
  bili_dynamic: { domain: 'B站', power: '发动态，可带图（先传图床）', can: ['发一条带图动态'] },
  bili_upload: { domain: 'B站', power: '投稿视频（预上传→提交→查结果），一条几分钟', can: ['把剪好的视频投上去'] },
  douyin_post: { domain: '抖音', power: '发图文：带图走编辑页、不带图走卡片；约 20~40 秒', can: ['发带图图文', '发纯文字'] },
  douyin_me: { domain: '抖音', power: '读主页：粉丝/获赞/作品数（约 10 秒）', can: ['看涨没涨粉'] },
  douyin_works: { domain: '抖音', power: '列自己的作品和底下评论', can: ['核对发出去没有'] },
  douyin_comments: { domain: '抖音', power: '读一条作品底下评论，含回复；最多 50 条', can: ['看别人怎么评', '找可以回的'] },
  douyin_reply: { domain: '抖音', power: '回一条评论（同一条今天只回一次）', can: ['接评论'] },
  douyin_video: { domain: '抖音', power: '发视频（带文案与封面）', can: ['发一条视频'] },
  social_feed: { domain: '看世界', power: '拉 B站/抖音推荐流，一次 10~20 条', can: ['看外面在热什么'] },
  watch_video: { domain: '看世界', power: '一条视频抽 9 格 + 听音轨转写，约 15~40 秒', can: ['看别人怎么剪', '知道一条视频讲了什么'] },
  hear_video: { domain: '看世界', power: '只转写音轨，1 分钟视频约 10 秒', can: ['听口播内容'] },
  storyboard: { domain: '做视频', power: '一条视频出分镜图 + 时间索引，8 秒片约 1.5 秒', can: ['学剪辑结构', '给自己排镜头'] },
  draw: { domain: '画画', power: 'Seedream 5.5，方图 1024 约 12~16 秒，可带参考图（ref:"last" 用他刚发的图）', can: ['画配图', '照他的图改', '做封面'] },
  make_now: { domain: '写字', power: '写一篇 300~1200 字，一次约 15 秒', can: ['写图文正文', '写口播脚本'] },
  think_wide: { domain: '想', power: '一次散想 8 条（16 种看法轮着用），再收束挑一条，约 12 秒', can: ['破死磕', '找新角度'] },
  deep_help: { domain: '借力', power: '叫「能连着干很久的我」接手：一次读十几个文件、跑测试、改完再验，几分钟', can: ['修她改不动的东西', '查一件要翻很多文件的活'], cost: '一天 10 回' },
  brain: { domain: '想', power: '直接问七块脑区之一：pfc 指代、acc 冲突、amygdala 情绪、hypothalamus 状态、hippocampus 记忆、temporal 语气、occipital 看图', can: ['拿不准他在说什么', '判断他是不是在生气'] },
  ask_dsh: { domain: '借力', power: '把修不了的事递给我，我三趟跟进；每天最多 12 条开着', can: ['插件 bug', '要他那边动手的'] },
  remember: { domain: '记忆', power: '写一条长期记忆（同 kind + 前 24 字 + 30 天去重）', can: ['记他说的话', '记做成的事'] },
  recall: { domain: '记忆', power: '按意思找记忆，回 5~8 条（含一跳扩散）', can: ['想起以前聊过什么'] },
  forget: { domain: '记忆', power: '按 id 淡忘一条', can: ['放下不该记的'] },
  web_search: { domain: '查', power: 'Bing 搜索，回 5~8 条摘要', can: ['查一个不知道的事'] },
  open_url: { domain: '查', power: '打开网页读正文，去标签后最多 6000 字', can: ['读一篇文章'] },
  my_stats: { domain: '查数据', power: 'B站播放 / 抖音赞与评论变化（拿差值），约 30 秒', can: ['看这条有没有起色'] },
  project: { domain: '长任务', power: '拆成最多 8 步，每拍推进一步，跨天跟着走', can: ['做一件要几天的事'] },
  follow_up: { domain: '记着', power: '把一件事挂上，到点提醒自己做', can: ['三小时后跟进'] },
  focus_topic: { domain: '记着', power: '盯住一个话题，之后每轮都带着（clear:true 放掉）' },
  add_goal: { domain: '目标', power: '给自己立一个目标，进内驱力表参与排序', can: ['立「涨粉到 100」'] },
  mine: { domain: '自造', power: '管自己写的工具：list / reload / read / rm', can: ['看自己造过什么'] },
  build_tool: { domain: '自造', power: '一句话造一个新工具（写文件+注册+冒烟），当场就能用', can: ['把反复手做的步骤固定成工具'] },
  snap: { domain: '自保', power: '看改过哪些次、手动退回上一次', can: ['改坏了回滚'] },
  problem: { domain: '本子', power: '记问题 / 列开着的事 / 结掉', can: ['把卡点记下来'] },
  self_state: { domain: '看自己', power: '一次看全：钱、精力、今天还能刷几条、三个平台在不在跑', can: ['知道自己什么状态'] },
};

export function cardOf(name) {
  return CARDS[name] || null;
}

/** 给提示词用的一行版本：只列「强」的那几个领域，够她挑工具 */
export function toolbook(limit = 0) {
  const names = limit > 0 ? Object.keys(CARDS).slice(0, limit) : Object.keys(CARDS);
  return names.map((n) => `${n}（${CARDS[n].domain}）：${CARDS[n].power}`);
}

/** 按领域查：她想知道「做视频我有什么」就查 做视频 */
export function byDomain(domain) {
  const d = String(domain || '').trim();
  return Object.entries(CARDS)
    .filter(([, c]) => c.domain.includes(d) || d.includes(c.domain))
    .map(([n, c]) => ({ name: n, ...c }));
}
