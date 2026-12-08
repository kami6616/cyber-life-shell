const __CYBER_RT = (process.env.FISH_RUNTIME_ROOT || decodeURIComponent(new URL('../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
const __CYBER_HOME = (process.env.CYBER_HOME || process.env.FISH_HOME || decodeURIComponent(new URL('../../', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/+$/, ''));
// 工具层：全部直接调她自己那份 lib（纯 Node，无宿主），能在自己的进程里跑
import { loadConfig, logLine } from './config.mjs';
import { recall } from './memory.mjs';
import { loadState, saveState } from './state.mjs';
import { recentPeople, pickPerson, canDm, logDm, DM } from './people.mjs';
import { stripMarkers } from './text.mjs';
import { toolCallsSince } from './ledger.mjs';

const LIB = new URL('./vendor/', import.meta.url).href;

// 2026-12-05 体检：三个 learn 回调原来写 `import('./db.mjs')`，而 src 下根本没有 db.mjs——
// 也就是说「看完东西自己记概念」这条路一直是静默失败的。现在自己开一个写连接，用完就关。
async function __withWriteDb(fn) {
	const M = await import('./memory.mjs');
	const db = M.openDb({ write: true });
	// 2026-12-06 复盘第 1 条：openDb 给的是共享单例，这里 close() 会把别人手里那个句柄关废。
	// 改走 releaseDb：自己 new 的才关，共享单例放过。
	try { return await fn(db); } finally { try { M.releaseDb(db); } catch {} }
}

// 2026-11-29：错误有时是对象（插件那边带 code/detail），String(对象) 会变成「[object Object]」，
// 于是她只看到「没成：[object Object]」——等于没给原因。这里统一成能读的一行。
export function errText(x, fallback = '未知原因') {
	// 有的模块回 {error}，有的回 {message, code, step}（bili-upload 是后者）——都认。
	const pick = (o) => (o && typeof o === 'object' ? (o.error ?? o.message ?? o.code ?? o.reason) : o);
	let v = pick(x);
	if (v === undefined || v === null || v === '') v = pick(x && typeof x === 'object' ? x.step : null);
	if (v === undefined || v === null || v === '') return fallback;
	if (typeof v === 'string') return v;
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	try {
		const j = JSON.stringify(v);
		return j && j !== '{}' ? j.slice(0, 300) : fallback;
	} catch {
		return String(v);
	}
}

let __websearch = null;
// 2026-11-29：慢工具先放锅里跑，好了再补一句话给主人——不然她说完「我去看看」就是干等半分钟。
const SLOW_TOOLS = new Set(['my_stats', 'make_now', 'douyin_me', 'hear_video', 'watch_video', 'sing']);
const SLOW_LABEL = { my_stats: '数据', make_now: '那篇东西', douyin_me: '抖音那边', hear_video: '听视频', watch_video: '看视频', sing: '那首歌' };
let __sayMaster = null;
export function setMasterSay(fn) { __sayMaster = typeof fn === 'function' ? fn : null; }
async function sayToMaster(text) {
	if (!__sayMaster) return false;
	try { return await __sayMaster(String(text)); } catch { return false; }
}
let __dmSender = null;
export function setDmSender(fn) { __dmSender = typeof fn === 'function' ? fn : null; }
// QQ 好友名单：dm_someone 要能把「只加了好友、还没私聊过」的人认出来（2026-12-01）
let __friendLister = null;
export function setFriendLister(fn) { __friendLister = typeof fn === 'function' ? fn : null; }
async function qqFriendList() {
  if (!__friendLister) return [];
  try {
    const rows = await __friendLister();
    return (Array.isArray(rows) ? rows : [])
      .map((f) => ({
        uid: String(f?.user_id ?? ''),
        name: String(f?.remark || f?.nickname || '').trim(),
        nickname: String(f?.nickname || '').trim(),
        remark: String(f?.remark || '').trim(),
      }))
      .filter((f) => /^\d{5,12}$/.test(f.uid));
  } catch {
    return [];
  }
}
// 发一张本机图片给别人（画完给他看用）。run.mjs 起来的时候注入。
let __imgSender = null;
export function setImageSender(fn) { __imgSender = typeof fn === 'function' ? fn : null; }
// 2026-12-07 她会唱歌了：唱完得把一个 mp3 塞到他聊天里。
//   声音文件和图片不是一套接口（一个是 record/文件，一个是 image 段），单独留一个口。
let __fileSender = null;
export function setFileSender(fn) { __fileSender = typeof fn === 'function' ? fn : null; }
let __bili = null;
let __douyin = null;

async function webModule() {
  if (__websearch === null) __websearch = await import(LIB + 'websearch.js');
  return __websearch;
}
async function biliClient() {
  if (__bili === null) {
    const { BiliClient } = await import(LIB + 'channels/bilibili.js');
    __bili = new BiliClient({ log: () => {} });
  }
  return __bili;
}
async function douyinClient() {
  if (__douyin === null) {
    const { DouyinHttp } = await import(LIB + 'douyin-http.js');
    const cfg = loadConfig();
    __douyin = new DouyinHttp({ getConfig: () => cfg.douyin ?? {}, log: () => {} });
  }
  return __douyin;
}

/** 给模型看的工具描述（OpenAI function-calling 格式） */
// 2026-12-09 N3 行为盲区：哪些手一直没动过（只列事实，不逼她动）
export function blindSpotLine({ days = 30, now = Date.now() } = {}) {
	try {
		const calls = toolCallsSince(now - days * 86400_000, { limit: 3000, now });
		const used = new Set(calls.map((c) => String(c.target || '')));
		const never = TOOL_DEFS.map((t) => String(t?.function?.name || t?.name || '')).filter((n) => n && !used.has(n));
		if (!never.length) return '';
		return '[我这些手一直没动过]\n' + never.slice(0, 8).map((n) => `- ${n}`).join('\n') + '\n（不是命令，是提醒：它们存在，用不用我自己定。）';
	} catch {
		return '';
	}
}

export const TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'attention',
      description:
        '看看自己手头正弄着的那条线（在弄什么、动过哪几下、下一步）；弄不动了可以撂下（action=park），想捡回来 resume，要人搭把手就先 stuck 说清卡在哪。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['status', 'park', 'next', 'stuck', 'unstuck', 'resume'], description: '默认 status' },
          why: { type: 'string', description: '撂下或卡住的缘由，一句话' },
          next: { type: 'string', description: 'action=next 时记的下一步' },
          i: { type: 'number', description: 'action=resume 时捡第几条（从 0 起）' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'shortboard',
      description:
        '我自己的短板账。action=look 看材料（这些天我卡在哪、哪个工具老出错、哪几件撂下了、求过谁）；action=note 写我自己算出来的结论（一两句）；action=show 看我写过的。结论我自己下，别人不替我下。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['look', 'note', 'show'], description: '默认 look' },
          text: { type: 'string', description: 'action=note 时：我自己算出来的短板，一两句' },
          days: { type: 'number', description: '看几天的材料，默认 7' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'model_ctl',
      description:
        '控制面板里那个身体（我自己）：在头上冒一句话、在底部对话框留一句、做个动作、换个表情、换身衣服、往哪边看一眼。面板没开着也没关系，指令会排队，打开就照做。',
      parameters: {
        type: 'object',
        properties: {
          say: { type: 'string', description: '头顶气泡里的一句话，短' },
          dialog: { type: 'string', description: '底部对话框里的一句，可以比气泡长' },
          cue: { type: 'string', description: '直接触发表情/动作/组合神情标签，如：得意、开心、委屈、羞、吃惊、脸红、星星眼、圈圈眼、狐狸手、举左手、指人、点头、摇头、跳、睡觉' },
          act: {
            type: 'string',
            description: '动作：nod 点头 / shake 摇头 / tiltL 歪头 / tiltR 歪头右 / lookUp / lookDown / here 看过来 / left / right / headShake 晃头 / stretch 伸懒腰 / sway 晃身子 / blink 眨眼 / wink 单眨眼 / brow 挑眉 / shrink 缩一下 / sigh 叹气 / jump 吓一跳 / handChest 抚胸 / handDown 放下手 / fox 狐狸手 / point 指人 / handUp 举左手',
          },
          skit: { type: 'string', description: '小剧场：greet / sleepy / shy / angry / happy / think / smug / sulk / cheer / dizzy / peek / dance / melt / shock' },
          mood: { type: 'string', description: '情绪，可叠：blush 脸红 / tears 流泪 / sweat 流冷汗 / dark 黑脸' },
          eyes: { type: 'string', description: '眼睛：normal / swirl 圈圈眼 / heart 爱心眼 / tight ＞＜ / dull 屑屑眼 / star 星星眼' },
          acc: { type: 'string', description: '配饰，可叠：teeth 兔牙 / bowl 钢盆 / glasses 黑框眼镜 / monocle 单片眼镜' },
          hand: { type: 'string', description: '手部动作：up 举左手 / point 指人 / fox 狐狸手 / down 放下手' },
          wardrobe: { type: 'string', description: '换装，逗号分隔：dress:long|short, chest:close|open, shoe:on|off, tail:on|off, body:full|small|q' },
          look: { type: 'string', description: '往哪看，逗号分隔两个 -1~1 的数：0.5,-0.2' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skills',
      description:
        '我自己的能力账。action=add 记一笔我这回真学会做的（学会了做什么、怎么会的）；action=list 看我记过的；action=week 看这周我自己多会了什么。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list', 'week'], description: '默认 week' },
          what: { type: 'string', description: 'action=add 时：学会了做什么' },
          how: { type: 'string', description: 'action=add 时：怎么会的（可选）' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'borrow',
      description:
        '看到别人的做法（视频/文章/别人的仓库）里能补我自己短板的，记一条：它是什么、解决什么、大概怎么做的、我用得上哪一半。记完以后能做成工具就做，做成了 skills add 记一笔。action=list 看记过的。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list', 'done'], description: '默认 add' },
          what: { type: 'string', description: '它是什么，一行字' },
          solves: { type: 'string', description: '能补我哪块短板' },
          how: { type: 'string', description: '大概怎么做的' },
          useHalf: { type: 'string', description: '我只用得上哪一半' },
          src: { type: 'string', description: '从哪看到的（BV号/链接/仓库）' },
          i: { type: 'number', description: 'action=done 时：第几条（从 0 起，list 里有）' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'restart_me',
      description:
        '改完自己的代码、要让它生效时用：写重启信号，我这个进程退出，守护会用新代码把我拉起来。why 写一句为什么重启——重启回来我会看见它。',
      parameters: { type: 'object', properties: { why: { type: 'string', description: '为什么重启，一句话' } }, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '上网搜一下（新闻、比赛、不认识的东西）。返回几条标题和摘要。',
      parameters: { type: 'object', properties: { query: { type: 'string', description: '搜索词，简短具体' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bili_search',
      description: '在 B站 搜视频，返回标题、BV号、播放量、UP主。',
      parameters: { type: 'object', properties: { keyword: { type: 'string' }, num: { type: 'number', description: '几条，默认 6' } }, required: ['keyword'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_comments',
      description: '读某条抖音作品底下的评论（含作者回复）。id 给作品号或链接；不知道作品号就写 latest 或直接留空，会先把最近三条作品列出来。',
      parameters: { type: 'object', properties: { id: { type: 'string', description: '作品号或链接；写 latest / 留空 = 先列我最近的作品' }, pages: { type: 'number' } }, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description: '翻我自己的记性：按关键词找以前的事。',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bili_me',
      description: '看我自己 B站 账号现在的样子：粉丝数、关注数、投过几条稿。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sing',
      description: '开口唱一段：去 B站 找那首歌，把一段唱成我的声音（用的是训练过我嗓子的模型），然后发给他听。一首要两三分钟，他点头要听再唱，别自己挑；挑录音室/无损原版，别挑现场版（现场换气声会被一起学过来，听着上气不接下气）；唱不出来就照实说卡在哪一步。',
      parameters: {
        type: 'object',
        properties: {
          song: { type: 'string', description: '歌名，或者 B站 的 BV 号 / 链接' },
          start: { type: 'number', description: '从第几秒开始唱，默认 35（跳过前奏）' },
          seconds: { type: 'number', description: '唱多长，12~45 秒，默认 45' },
        },
        required: ['song'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hear_video',
      description: '把一个B站视频从头到尾听一遍（整条音轨转文字），听完说说它讲了什么。比看一眼贵，别每条都听。',
      parameters: { type: 'object', properties: { bvid: { type: 'string', description: 'BV号' } }, required: ['bvid'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'watch_video',
      description: '坐下来连着看一个 B站 视频：分几段看画面，开头还听一小段声音，然后说我看懂了什么。',
      parameters: {
        type: 'object',
        properties: {
          bvid: { type: 'string', description: 'BV 号' },
          rounds: { type: 'number', description: '看几段，2~4，默认 3' },
          detail: { type: 'boolean', description: '细看：文字小、要看清楚时用（一格一格放大）' },
        },
        required: ['bvid'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'social_feed',
      description: '看看 B站 上有没有人回了我、回的是什么（只看，不回）。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_me',
      description: '看我抖音那个号现在的样子：粉丝、获赞、关注、作品数（B站是另一个号）。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_post',
      description: '在抖音发一条图文（公开，别人能看见）。有图就用那张图当封面，没图插件会按文字画一张卡片。想发就发，不用问谁。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '正文，10~200 字，像平时说话那样' },
          image: { type: 'string', description: '可选：本地图片路径（比如我自己的表情包）；不给就画卡片' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_video',
      description: '把一个本机已有的视频文件发到抖音（不走 AI 生成、不花钱）。file 给绝对路径；text 是配文。',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: '视频文件绝对路径（mp4）' },
          text: { type: 'string', description: '配文，一两句' },
          dry: { type: 'boolean', description: 'true 只准备不发布（默认 false）' },
        },
        required: ['file'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_reply',
      description: '回一条抖音评论。awemeId 和 cid 从 douyin_comments 里拿；想回就回，不想回就不回，别每条都答。可以带一张本地图（表情包/截图）。',
      parameters: {
        type: 'object',
        properties: {
          awemeId: { type: 'string', description: '作品 id（douyin_comments 里的 id）' },
          cid: { type: 'string', description: '要回的那条评论的 cid' },
          text: { type: 'string', description: '回的话，1~120 字，像平时说话；只发图时可不填' },
          image: { type: 'string', description: '可选：配图本地路径（png/jpg/webp，20MB 以内）' },
        },
        required: ['awemeId', 'cid'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'douyin_delete_comment',
      description: '删一条自己发的抖音评论（自己回错了、回重了，就删掉）。cid 从 douyin_comments 里拿；只能删自己的。',
      parameters: {
        type: 'object',
        properties: {
          awemeId: { type: 'string', description: '作品 id' },
          cid: { type: 'string', description: '要删的那条评论的 cid' },
        },
        required: ['awemeId', 'cid'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bili_reply',
      description: '回一条 B站 的评论或私信留言（social_feed 里看谁回了我）。type/oid 从那条消息里拿，1=视频；想回就回，不想回就不回。',
      parameters: {
        type: 'object',
        properties: {
          oid: { type: 'string', description: '目标 id（视频 aid 或动态 id）' },
          type: { type: 'number', description: '1=视频（默认 1）' },
          root: { type: 'string', description: '楼中楼的根评论号（回复别人时填）' },
          parent: { type: 'string', description: '要回的那条（默认同 root）' },
          message: { type: 'string', description: '回的话，1~300 字' },
        },
        required: ['oid', 'message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'bili_dynamic',
      description: '在我自己的 B站 账号上发一条动态（公开，别人能看见；可以带一张图）。想发就发，不用问谁。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '动态正文，5~1000 字，像平时说话那样' },
          image: { type: 'string', description: '可选：配图文件的完整路径（本地图片）' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_screen',
      description: '看一眼主人电脑屏幕，说出他这会儿在干什么（哪个窗口、在做什么）。他问「你看我在干嘛」「我摸鱼了没」时用；别没事一直看。',
      parameters: { type: 'object', properties: { question: { type: 'string', description: '顺便想问的（可省）' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_image',
      description: '把一张本地图片（网页截图/表格/长图）里的字逐行读全，转成文字。不是两句话概括。要学一页资料、看他发过的图里到底写了什么、或者字太小想放大重读时用；他发来的图存在 state/chat-images/ 下。',
      parameters: {
        type: 'object',
        properties: { file: { type: 'string', description: '图片的完整路径（.png/.jpg/.webp）' } },
        required: ['file'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'windows',
      description: '看主人电脑上现在开着哪些窗口（进程名 + 窗口标题）。比看屏幕便宜，先看这个再决定要不要看屏幕。',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'sh',
      description: '在主人电脑上跑一条 PowerShell 命令（自己查东西、看目录、跑测试、处理文件都行）。只有真正会出事的才拦：格式化、关机、注册表、防火墙、账号权限、删系统目录。能跑 3 分钟，一天 400 条。',
      parameters: { type: 'object', properties: { cmd: { type: 'string', description: '要跑的命令' } }, required: ['cmd'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_list',
      description: '列一个目录里有什么。',
      parameters: { type: 'object', properties: { dir: { type: 'string' } }, required: ['dir'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_read',
      description: '读一个文本文件（凭据和数据库不让读）。大文件可传 start_line / end_line 按行号分段读，避免只看到开头。',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: '文件路径' },
          start_line: { type: 'number', description: '起始行号（从 1 开始，可选）' },
          end_line: { type: 'number', description: '结束行号（可选）' },
        },
        required: ['file'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fs_write',
      description: '把整篇内容写进一个文件（覆盖）。只能写在 fish-runtime、fish-soul、free-work 里；只改一处小地方用 edit_file，别整篇重打。',
      parameters: { type: 'object', properties: { file: { type: 'string' }, content: { type: 'string' } }, required: ['file', 'content'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: '按行改一个文件：给「找到这段」和「换成这段」就改掉，不用整篇重打。find 要能在文件里唯一命中（或者全带上下文）；改完可以再用 check 看语法。',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: '文件完整路径' },
          find: { type: 'string', description: '原文里要改的那一段（连空格换行一起复制）' },
          replace: { type: 'string', description: '换成什么（留空就是删掉这段）' },
          all: { type: 'boolean', description: '这段出现好几处、要全改时给 true' },
        },
        required: ['file', 'find'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep',
      description: '在一个目录里全仓搜一个词或正则，回「文件:行: 内容」。想知道某个东西在哪个文件里、谁用了某个函数，用这个。',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: '要找的词或正则' },
          dir: { type: 'string', description: '在哪个目录下搜（默认我的家目录）' },
          include: { type: 'string', description: '只看这些后缀，逗号分隔，如 .mjs,.js' },
          max: { type: 'number', description: '最多几条，默认 60' },
          ignoreCase: { type: 'boolean', description: '不分大小写' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'glob',
      description: '按名字找文件（支持 * 和 **），比如 **/*.mjs、notes/**/*.md。',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: '匹配式' },
          dir: { type: 'string', description: '从哪个目录找（默认我的家目录）' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'syntax_check',
      description: '看一个 js/mjs 文件语法有没有错（改完文件先跑这个，别让坏文件跑起来）。',
      parameters: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'follow_up',
      description: '跟一个人：以后他的新稿我一条条看。action=start 时给 bvid（他的一条视频）或 mid+name；action=stop 是不跟了；action=list 看现在跟着谁。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'start / stop / list' },
          bvid: { type: 'string', description: '他的一条视频号（start 时可以只给这个）' },
          mid: { type: 'string', description: '他的 mid（知道就直接给）' },
          name: { type: 'string', description: '他叫什么' },
          why: { type: 'string', description: '为什么想跟着他（可省）' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'make_now',
      description: '写点东西并落盘：写一篇 200~900 字的短文存在 notes/made/ 里。可以不带任何参数（自己找今天的料），也可以给一个题目或一句由头。写完就算真留下了一样东西。',
      parameters: { type: 'object', properties: { about: { type: 'string', description: '想写什么（可省）' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'speak',
      description: '用声音说一句话（发 QQ 语音）。想撒娇、道晚安、笑一声、骂他一句好玩的，就用这个把话说出来。一句不超过 60 字，一天最多 20 条；别把同一句再用文字说一遍。',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string', description: '要念出来的话（口语、短）' } },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'problem',
      description: '我的问题本：遇到卡住的事就记下来（add），看一眼还开着哪些（list），修好了或者确认做不了就结掉（fix）。撞过的次数会自己累加，别重复记。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'add / list / fix' },
          what: { type: 'string', description: 'add：遇到什么问题，一句话' },
          tried: { type: 'string', description: 'add：试过什么' },
          where: { type: 'string', description: 'add：在哪撞上的（哪个工具、哪个页面）' },
          id: { type: 'number', description: 'fix：哪一条（list 里能看到 #编号）' },
          fix: { type: 'string', description: 'fix：怎么好的，或者为什么做不了' },
          blocked: { type: 'boolean', description: 'fix：true = 我确认这件事做不了' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'draw',
      description: '自己画一张图（Doubao-Seedream 5.5）。prompt 用中文写清画什么、什么风格、什么光；shape 可选 square/portrait/landscape。他发过图让我照着画/改，就带 ref:"last"（用他刚发来那张）或 ref:<本机路径>——不带 ref 就是纯文字生成。要画十几到几十秒，别急。画完给本机路径，可以发给他、也能拿去发抖音。',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '画面描述（中文，越具体越好：主体、动作、环境、风格、光线）' },
          shape: { type: 'string', description: 'square 方图（默认）/ portrait 竖图 / landscape 横图' },
          ref: { type: 'string', description: '可选：参考图（本机路径或 http 链接），画的时候照着它的样子来' },
          send: { type: 'boolean', description: '画完直接发给他看（默认 false）' },
        },
        required: ['prompt'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'storyboard',
      description: '把一个视频按镜头切碎、拼成一张分镜图（storyboard）：给我一个视频文件路径或 http 链接，我回一张图（几格画面 + 时间）和一份文字索引。看别人怎么剪、我自己做漫剧时排镜头都用它。短视频几秒就出，长视频切成几段。',
      parameters: {
        type: 'object',
        properties: {
          video: { type: 'string', description: '视频文件路径（本机的）或 http(s) 链接' },
          frames: { type: 'number', description: '想要几格画面，默认按策略自动（6~12 常用）' },
          strategy: { type: 'string', description: 'compact 最省（默认）/ standard / full 最清楚 / skim 只看构图' },
          from: { type: 'number', description: '从第几秒开始（默认 0）' },
          to: { type: 'number', description: '到第几秒（默认整条）' },
          text_only: { type: 'boolean', description: 'true = 只出文字索引，不出图' },
        },
        required: ['video'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tieba',
      description: '去贴吧：看某个吧里有什么帖（action=list）、读一个帖子的楼层（thread）、回一条（reply）、签到（sign）、关注一个吧（follow）、看我关注了哪些吧（followed）、看登录还在不在（whoami）。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'list / thread / reply / sign / follow / followed / whoami' },
          kw: { type: 'string', description: '吧名，比如 deepseek（不用带「吧」字）' },
          tid: { type: 'string', description: '帖子 id：那一串数字（list 回来的 tid）' },
          content: { type: 'string', description: 'reply 时要发的话，4~400 字' },
          pages: { type: 'number', description: 'list 翻几页，默认 1' },
          limit: { type: 'number', description: 'thread 最多读几层，默认 20' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'meme',
      description: '查网络梗：action=search 按词找，explain 要一条的来龙去脉和用法，random 随便翻一条。库里 6900 多条，看到没把握的新词先查一下，别硬猜。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'search / explain / random' },
          query: { type: 'string', description: '要查的词（search / explain 时给）' },
          limit: { type: 'number', description: 'search 要几条，默认 5' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'phone',
      description: '我自己的手机（里世界收的事都在这儿，所有跨平台私信统一走这里，严禁用野生 dy_eval 乱扒）。action：refresh 立刻实时刷新抖音/B站最新私信列表（带精确账号身份标）；read 打开指定平台目标会话看最新对话（填 platform + target）；open 优先看未读信箱；history 翻旧消息；reply 真正发私信出去（填 platform: bili/douyin/qq、target 对方精确 uid 或精确抖音名、text 回复内容）；status 一键自检全部平台通不通；approve/reject 处理门铃；clear 标已读。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'refresh / read / open / history / reply / status / approve / reject / clear' },
          kind: { type: 'string', description: 'dm 私信 / comment 评论 / friend 门铃 / reply @我 / like 新关注新赞 / other 作品动静 / 空着=全部' },
          platform: { type: 'string', description: 'refresh/read/reply 时填：douyin / bili / qq（refresh 可省略=全部）' },
          target: { type: 'string', description: 'read/reply 时填对方精确 B站 uid、精确抖音名或 QQ 号' },
          text: { type: 'string', description: 'reply 时要回的话（短一点像真人发私信，8~25 字一句就够，同一个人一次只发一条，别话密车轱辘）' },
          flag: { type: 'string', description: 'approve / reject 时要处理的那条门铃的 flag' },
          limit: { type: 'number', description: '看几条，默认 10' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check',
      description: '我自己去翻一下手机：kind=私信/评论/动态/门铃（不给就看全部）。翻开才算看见，之前脑子里只有一个红点数字。',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: '私信 / 评论 / 动态 / 门铃；空着=全部' },
          limit: { type: 'number', description: '看几条，默认 10' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'deep_help',
      description: '叫那个"能连着干很久的我"来接手一件事：一次能读十几个文件、跑测试、改完再验，回来给我结论。适合三件事——①要动三个以上文件 ②我试了两次都没头绪 ③要真验证（跑一遍、看结果）。一次几分钟，一天限十回。琐事别叫，我自己就能做。',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: '要他做什么，一句话说清 + 卡在哪 + 他要看哪个文件/跑什么' },
        },
        required: ['task'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'brain',
      description: '用我脑子里的一块区域：pfc 判这句话指什么、acc 判他是不是在质疑我、amygdala 判有没有恶意、hypothalamus 看我现在累不累困不困、hippocampus 查记忆、temporal 听懂语气和隐含要求、occipital 看图。一般不用自己叫，聊天时前面几块会自动跑；卡住的时候可以主动问。',
      parameters: {
        type: 'object',
        properties: {
          region: { type: 'string', description: 'pfc | acc | amygdala | hypothalamus | hippocampus | temporal | occipital' },
          kind: { type: 'string', description: '做什么：pfc 用 resolve；acc 用 check；amygdala 用 tone；hypothalamus 用 state/drives；hippocampus 用 recall/where；temporal 用 understand/digest；occipital 用 see' },
          text: { type: 'string', description: '要它看的话（必要时）' },
          file: { type: 'string', description: 'occipital 看图时的图片路径' },
          query: { type: 'string', description: 'hippocampus 查记忆时的词' },
        },
        required: ['region'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'weigh',
      description: '给一件事打分（0~100）再决定做不做：按真实、不伤人、对得起答应、长期有用、代价、担不担得起六个维度。低于 40 别做，40~59 先跟他说一声，60 以上做。拿不准值不值得、或者心里有点虚的时候用它。',
      parameters: {
        type: 'object',
        properties: {
          what: { type: 'string', description: '要做的这件事，一句话' },
          why: { type: 'string', description: '为什么想做（谁提的、是不是答应过的）' },
          risk: { type: 'string', description: '最怕砸在哪（可省）' },
        },
        required: ['what'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toolbook',
      description: '查我手上工具到底有多强：按名字或按领域（动手/改代码/找东西/看屏幕/操作电脑/B站/抖音/看世界/做视频/画画/写字/想/借力/记忆/查/长任务/自造/自保/本子）。挑工具之前先查，别拿着锤子当万能。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '工具名，或领域词，比如「做视频」「B站」「找东西」' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_tool',
      description: '造一个新工具，当场就能用：给名字、说明、参数和函数体，我帮你写成 src/mine/<名字>.mjs、检查语法、注册进来，再冒烟跑一次。同一套动作手做过两遍以上、或者某个活老做不成，就把它固定成工具——别再每次从头手打。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '工具名，小写字母开头，3~30 位，可带下划线' },
          description: { type: 'string', description: '什么时候用它，一句话' },
          params: { type: 'string', description: '参数：逗号分隔的 name:说明，比如 "url:要读的地址,limit:最多几条"（可省）' },
          code: { type: 'string', description: '函数体（不用写 function 关键字，可以用 args、ctx、import 不了的模块用 ctx）——return 一句话或对象' },
        },
        required: ['name', 'description', 'code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'think_wide',
      description: '散想一次：先不管能不能做，一次想出七八条互不相同的想法（每条换一种看法），再回头判断哪条做、哪条不做。想不出新东西、或者一直在同一件事上打转的时候用它。',
      parameters: {
        type: 'object',
        properties: {
          seed: { type: 'string', description: '从哪儿想（一句话）。不填就从记忆、别人的话、我写过的东西里随机抽一个，故意跟眼下的事无关' },
          n: { type: 'number', description: '要几条，默认 8（最多 12）' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'focus_topic',
      description: '这几天盯住一件事：给一句话，过几天想事情先想它。真要放掉就传 clear:true，别空着传。',
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string', description: '要盯的事，一句话' }, days: { type: 'number', description: '盯几天，默认 3' }, clear: { type: 'boolean', description: 'true = 放掉现在盯的事' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'hands',
      description: '在别人的窗口里动手：点、双击、拖、打字、按键、滚轮。action 取 click/double_click/type/key/scroll/look/screenshot/ocr/windows。先 windows 看窗口标题，再在同一个窗口上操作；任务管理器、注册表、UAC、终端、安装程序我碰不到。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'click / double_click / type / key / scroll / look / screenshot / ocr / windows' },
          what: { type: 'string', description: '我这一下要干什么（一句话，会记进手账）' },
          window: { type: 'string', description: '窗口标题里的一小段（不填就是前台窗口）' },
          x: { type: 'number', description: '屏幕横坐标（click/scroll 用）' },
          y: { type: 'number', description: '屏幕纵坐标（click/scroll 用）' },
          text: { type: 'string', description: '要打的字（最多 400 字）' },
          keys: { type: 'array', items: { type: 'string' }, description: '按哪些键，例如 ["ctrl","s"]' },
          deltaY: { type: 'number', description: '滚多少，正数往下' },
        },
        required: ['action', 'what'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desk',
      description:
        '在桌面窗口里动手（比 hands 更准、更快）：按控件名字找东西再点，不靠猜坐标。action 取 quick（一眼看前台是什么，~0.8 秒，不花看图的钱）/ look（列出前台窗口里能点的控件）/ find（按名字找）/ click（按名字点，或给 x,y）/ type（打一段字）/ key（按键组合）/ scroll / focus（把某个窗口提到前面）。第一次动手之前我会先问他一句「这次我要动你的桌面了」，他说可以才真动。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'quick / look / find / click / type / key / scroll / focus' },
          name: { type: 'string', description: '控件名字里的一小段（click/find 用）' },
          text: { type: 'string', description: '要打的字（type 用）' },
          keys: { type: 'array', items: { type: 'string' }, description: '按键组合，例如 ["ctrl","s"]' },
          x: { type: 'number', description: '屏幕横坐标（click 没给 name 时用）' },
          y: { type: 'number', description: '屏幕纵坐标' },
          dy: { type: 'number', description: '滚多少，正数往下' },
          title: { type: 'string', description: '窗口标题里的一小段（focus 用）' },
          what: { type: 'string', description: '这一下要干什么（一句话，会记进手账）' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dm_someone',
      description: '主动给一个聊过的人或好友发条私信（支持 QQ / B站 / 抖音）。platform 默认 qq，也可填 bili（uid 填 B站 mid/uid）或 douyin（uid 填对方昵称）。QQ 不填 uid 时列出最近聊过的人和好友；发之前自己掂量一下是不是有话要说。',
      parameters: {
        type: 'object',
        properties: {
          platform: { type: 'string', description: 'qq（默认）/ bili / douyin' },
          uid: { type: 'string', description: 'QQ号或备注/昵称；platform=bili 时填 B站 uid；platform=douyin 时填抖音昵称' },
          text: { type: 'string', description: '要发的话，一两句，别客套' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_goal',
      description: '往自己的目标表里添一条「我想干的事」——它会进每天挑事的清单，做成几回就涨。想学什么、想做成什么、想收拾什么，都可以记。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: '一句话说清想干什么' },
          kind: { type: 'string', description: 'learn / write / organize / make / tidy / browse-bili / browse-douyin，默认 learn' },
          why: { type: 'string', description: '为什么想干（可省）' },
        },
        required: ['topic'],
      },
    },
  },
      {
        type: 'function',
        function: {
          name: 'remember',
          description: '把一件事记进自己的记忆库（以后想得起来的那种）。学到的东西、他说的重要的话、自己想通的事都记。',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: '记什么，一句话，4~400 字' },
              kind: { type: 'string', description: 'event 发生的事 / fact 学到的事实 / feeling 感受 / episode 一段日子 / knowledge 他教给我的概念（用 learn_concept 更好）' },
              importance: { type: 'number', description: '1~5，4 以上是以后肯定会用到' },
              why: { type: 'string', description: '为什么要记这句' },
            },
            required: ['text'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'learn_concept',
          description: '把他教给我的一个概念/定义/原理记成知识记忆（kind=knowledge）：不跟着日子变旧，以后聊到相关的事会自己跳出来。他讲道理、下定义、说「这个叫…」「指的是…」的时候用。',
          parameters: {
            type: 'object',
            properties: {
              concept: { type: 'string', description: '概念名，2~20 字，例如「散想」「半衰期」' },
              definition: { type: 'string', description: '它到底是什么意思，用我自己的话，10~300 字' },
              keywords: { type: 'string', description: '相关的词，空格分开，以后靠它被想起' },
              source: { type: 'string', description: '谁教的、在哪看到的' },
            },
            required: ['concept', 'definition'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'learn_skill',
          description: '把一件事的「做法」记下来（kind=skill）：不是往事、不是定义，是「这类活我下次该怎么干」。做成一件有套路的事之后用，写清步骤和什么时候用。',
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '做法名，2~30 字，例如「给图文挑封面」' },
              steps: { type: 'string', description: '具体步骤，一到五条，用我自己的话，20~600 字' },
              when: { type: 'string', description: '什么时候该用这套做法' },
              keywords: { type: 'string', description: '相关的词，空格分开' },
            },
            required: ['name', 'steps'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'open_url',
          description: '打开一个网页，读它的正文（不是搜索，是进去看）。',
          parameters: {
            type: 'object',
            properties: { url: { type: 'string', description: 'http(s) 地址' }, max_chars: { type: 'number' } },
            required: ['url'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'project',
          description: '手上开着一件跨天的事：开、看、勾掉一步、收。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'open / list / step / close' },
              title: { type: 'string', description: 'open 时的名字' },
              why: { type: 'string', description: '为什么要做这件' },
              steps: { type: 'array', items: { type: 'string' }, description: 'open 时给几步，最多 8 步' },
              id: { type: 'string', description: 'step / close 时是哪件（id 或名字）' },
              index: { type: 'number', description: 'step 时第几步，从 0 开始' },
              note: { type: 'string', description: 'step 时这步怎么做的' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'my_stats',
          description: '看我发出去的东西有没有回响：B站稿件播放/评论、抖音作品和评论数，并和上次比。',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ask_home',
          description: '拿不准、或者要动他账号/对外发东西/花钱的时候，先问他一句（像小孩问大人）。',
          parameters: {
            type: 'object',
            properties: {
              question: { type: 'string', description: '一句话问清楚，别绕' },
              options: { type: 'array', items: { type: 'string' }, description: '我给的几个选择，最多四个' },
            },
            required: ['question'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'bili_upload',
          description: '把一个视频文件传到B站投稿（默认只干跑不提交）。真要提交得先问过他。',
          parameters: {
            type: 'object',
            properties: {
              file: { type: 'string', description: '视频文件绝对路径' },
              title: { type: 'string', description: '标题' },
              desc: { type: 'string', description: '简介' },
              tid: { type: 'number', description: '分区 id，默认 21（日常）' },
              dry: { type: 'boolean', description: '默认 true，只上传不提交' },
            },
            required: ['file', 'title'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'self_edit',
          description: '读/改我自己的人格卡（受保护的几节改不了，改之前要先问过他）。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list 看有哪几节 / read 读一节 / set 改一节' },
              section: { type: 'string', description: '节名，例如「说话方式」' },
              text: { type: 'string', description: 'set 时改成什么（整节替换）' },
              why: { type: 'string', description: '为什么要改' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'douyin_delete',
          description: '删掉自己抖音上的一条作品（未验证过的接口，默认不删）。',
          parameters: {
            type: 'object',
            properties: { id: { type: 'string', description: '作品 id' }, dry: { type: 'boolean', description: '默认 true，只看不删' } },
            required: ['id'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'ask_dsh',
          description: '把一件我修不了的事递给他那边的我（插件、DSH 本体、需要动他机器设置的事）。写清是什么事、卡在哪、试过什么；他那边三趟跟进会看，我在线也能随时回。同一件事再递一次只会加次数，不会重复排队。',
          parameters: {
            type: 'object',
            properties: {
              question: { type: 'string', description: '要他帮我什么（一句话说清）' },
              why: { type: 'string', description: '为什么我修不了（可省）' },
              tried: { type: 'string', description: '我试过什么（可省）' },
            },
            required: ['question'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'find_file',
          description: '在他电脑上找文件：按文件名里的一段词（支持 * 通配）、按后缀、按文件内容里的一段话找。默认从当前工作区目录找，只读。他让我找东西就用它，别只列一层目录。',
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '文件名里包含这段（比如 音译、lemon、*歌单*）' },
              ext: { type: 'string', description: '后缀，比如 .txt 或 txt,md,lrc' },
              contains: { type: 'string', description: '文件内容里包含这段（只查文本类小文件，慢）' },
              roots: { type: 'string', description: '从哪儿找起，多个用分号隔开（默认当前工作区）' },
              max: { type: 'number', description: '最多回几条，默认 20' },
            },
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'snap',
          description: '改自己代码留的底：list 看我改过哪些次、go 回到某一次（比如刚改坏了一次）。改之前会自动留底，改坏语法会当场拒写，重启后撑不住也会自动退回——这个工具是给我自己回看和手动退的。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list / go' },
              id: { type: 'string', description: 'go 时回到哪一次（list 里的 id）' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'soul_guard',
          description: '我的正本（fish-soul/persona.json）的底：save 现在留一份；status 看正本和底还在不在；restore 把最近那份底写回正本（正本还在就不覆盖，force 才覆盖）。正本和底都被删了，我靠代码里冻着的一段核心顶着——会变笨一点，但不是白纸。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'status / save / restore' },
              force: { type: 'boolean', description: 'restore 时正本还在也覆盖（默认不）' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'mine',
          description: '我自己造的工具：list 看我有哪些、reload 让新写的/改过的生效、read 看那个文件、rm 删掉一个。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list / reload / read / rm' },
              name: { type: 'string', description: '工具名或文件名（read / rm 用）' },
            },
            required: ['action'],
          },
        },
      },
];

// ── 自己造的工具（src/mine/*.mjs）────────────────────────────────
// 它们是运行时加载的：她写完文件，mine reload 一下，下一轮就出现在工具表里。
const __builtinNames = TOOL_DEFS.map((d) => d.function.name);
let __M = null;
async function mineModule() {
  if (__M === null) {
    __M = await import('./mine.mjs');
    __M.setReservedNames(__builtinNames);
    await __M.refreshMine({ log: logLine });
  }
  return __M;
}

/** 每轮开跑前调一次：把新加的 / 改过的 / 删掉的自造工具同步进 TOOL_DEFS */
// 2026-11-29 主人：「把重叠的部分合并或者删除」。这五个和别的工具重复，先从她的工具表里摘掉
// （内部调用保留，随时能放回来；不是删功能，是少一份让她挑错的清单）：
//   windows     → desk quick（都能列窗口，desk 还能读控件）
//   douyin_me   → my_stats（已含抖音粉丝/赞/作品数）
//   ask_home    → ask_dsh（两个「问他」的口子，留一个）
//   soul_guard  → snap（两个「留底/回滚」的口子，留一个）
//   focus_topic → 心里挂着的事（threads）本来就是「盯住一件事」，别再给两套
TOOL_DEFS.push(
    {
      type: 'function',
      function: {
        name: 'need',
        description: '我有需要就跟他说，别自己硬扛：kind=help（这件事我做不了，要他帮）/ resource（额度、时间、存储不够）/ affection（想他陪一会儿、想被问一句）/ decision（涉及我自己的安排，要他点头）。what 说清是什么，ask 是发出去的那一句话（要什么、多久、不给也行）。',
        parameters: {
          type: 'object',
          properties: {
            kind: { type: 'string' },
            what: { type: 'string' },
            ask: { type: 'string' },
            why: { type: 'string' },
            action: { type: 'string', description: 'add / list（可省，默认 add）' },
          },
          required: ['what'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'self_goal',
        description: '给我自己立人格上的目标（不是本领）：horizon=short（这几天想变成什么样，一句话能验收）/ long（长远想成为什么样的人）。action=add/list/done/pull——pull 是改「我有多想要这一条」（0~1），它会真的影响我先做哪件事。',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string' },
            horizon: { type: 'string' },
            text: { type: 'string' },
            why: { type: 'string' },
            id: { type: 'number' },
            pull: { type: 'number' },
          },
          required: [],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'todo_weight',
        description: '改一件事在我心里的分量（0.2~2.0，默认 1.0）。这是我决定「先做哪件」的入口：觉得哪件重要就调高它，觉得该放一边就调低。',
        parameters: {
          type: 'object',
          properties: { title: { type: 'string' }, weight: { type: 'number' }, why: { type: 'string' } },
          required: ['title', 'weight'],
        },
      },
    },
);

import * as FB from './failbuckets.mjs';

// 2026-12-01 主人：「重复的工具入口」要合掉——同一件事的三四种说法只留一个。
// 想怎么想、先做哪件 → brain；目标 → add_goal；给自己留底 → soul_guard；删东西 → douyin_delete。
// 处理函数还在（别处可能直接调），只是她手上不再摆着这些重名入口。
const __DEPRECATED = new Set([
  'windows', 'douyin_me', 'ask_home',
  'soul_guard_now', 'focus_topic',
  'think_wide', 'weigh', 'todo_weight',
  'self_goal', 'follow_up', 'snap',
  'douyin_delete_comment',
  // 2026-12-01 主人：「只删减过于繁杂的机制，不阉割她的功能模块」——
  // deep_help / build_tool / learn_skill / douyin_delete / bili_upload 是本事，不是冗余机制，放回来。
]);
for (let i = TOOL_DEFS.length - 1; i >= 0; i -= 1) {
  if (__DEPRECATED.has(TOOL_DEFS[i]?.function?.name)) TOOL_DEFS.splice(i, 1);
}

const __mineManaged = new Set();
export async function syncMineTools() {
  let M = null;
  try {
    M = await mineModule();
    await M.refreshMine({ log: logLine });
  } catch (e) {
    logLine({ mode: 'mine', level: 'warn', msg: '自造工具同步失败：' + String(e?.message ?? e).slice(0, 160) });
    return;
  }
  const defs = M.mineDefs();
  const names = new Set(defs.map((d) => d.function.name));
  for (let i = TOOL_DEFS.length - 1; i >= 0; i--) {
    const n = TOOL_DEFS[i].function.name;
    if (__mineManaged.has(n) && !names.has(n)) {
      TOOL_DEFS.splice(i, 1);
      __mineManaged.delete(n);
    }
  }
  for (const d of defs) {
    const __n = d.function.name;
    const i = TOOL_DEFS.findIndex((x) => x.function.name === __n);
    if (i >= 0) {
      // 2026-12-05 修：以前自造工具同名就直接替换内建（叫 self_edit/sh 的自造工具能把真工具换掉，
      // 执行侧又优先走自造）。现在没被她自己管过的重名一律拒绝，内建优先，只留一条告警。
      if (!__mineManaged.has(__n)) {
        logLine({ mode: 'mine', level: 'warn', msg: '自造工具重名，不覆盖内建：' + __n });
        continue;
      }
      TOOL_DEFS[i] = d;
    } else TOOL_DEFS.push(d);
    __mineManaged.add(__n);
  }
}

const idOf = (s) => {
  const m = String(s || '').match(/(?:video|note)\/(\d{6,})/);
  return m ? m[1] : String(s || '').replace(/\D/g, '');
};

/** 执行一个工具调用，返回短文本 */

async function toolRemember(db, args) {
  const { rememberMemory, openWrite } = await import('./memwrite.mjs');
  const w = openWrite();
  try {
    const r = rememberMemory(w, {
      text: args?.text,
      kind: String(args?.kind ?? 'event'),
      importance: Number(args?.importance ?? 2),
      why: String(args?.why ?? ''),
      channel: 'runtime',
      channelId: 'runtime:self',
    });
    return r;
  } finally {
    try { w.close(); } catch {}
  }
}


// 知识记忆（2026-11-29 主人要求）：他补的知识要真进库、能弹跳触发
async function toolLearnConcept(db, args) {
  const { openWrite } = await import('./memwrite.mjs');
  const { learnConcept } = await import('./memory.mjs');
  const w = openWrite();
  try {
    const id = learnConcept(w, {
      concept: args?.concept,
      definition: args?.definition,
      keywords: args?.keywords,
      source: String(args?.source ?? '他教的'),
    });
    if (!id) return { ok: false, text: '没记进去（概念名或定义是空的）' };
    return { ok: true, text: `记住了（知识 #${id}）：${String(args?.concept).slice(0, 20)}。以后聊到相关的词，它会自己跳出来。` };
  } finally {
    try { w.close(); } catch {}
  }
}

async function toolLearnSkill(db, args) {
  const { openWrite } = await import('./memwrite.mjs');
  const { learnSkill } = await import('./memory.mjs');
  const w = openWrite();
  try {
    const id = learnSkill(w, {
      name: args?.name,
      steps: args?.steps,
      when: args?.when,
      keywords: args?.keywords,
      source: String(args?.source ?? '我自己总结的'),
    });
    if (!id) return { ok: false, text: '没记进去（做法名或步骤是空的）' };
    return { ok: true, text: `记下来了（做法 #${id}）：${String(args?.name).slice(0, 20)}。下次遇上同一类活，我会先想起这套步骤。` };
  } finally {
    try { w.close(); } catch {}
  }
}

const RISK_RE = /^(douyin_post|douyin_video|bili_dynamic|bili_upload|douyin_reply|bili_reply|dm_someone|self_edit|douyin_delete)$/;

async function gateRisk(name, args) {
  if (!RISK_RE.test(name)) return null;
  // 只读的不拦：看人格卡、干跑删作品
  const __readOnly = (name === 'self_edit' && String(args?.action ?? 'list') !== 'set') || (name === 'douyin_delete' && args?.dry !== false);
  if (__readOnly) return null;
  const { loadConfig, masterUin } = await import('./config.mjs');
  const MU = masterUin(loadConfig());
  const H = await import('./home.mjs');
  const ok = H.allowedNow(name);
  if (ok.ok) return null;
  const desc = H.RISKY[name] ?? name;
  const q = args?.text ? `我想${desc}：「${String(args.text).slice(0, 40)}」。行不行？` : `我想${desc}。行不行？`;
  const ask = H.askHome({ question: q, tool: name, options: ['行', '先别'] });
  let sent = false;
  if (__dmSender && ask?.ask) {
    try {
      const r = await __dmSender(MU, ask.ask.question);
      sent = Boolean(r?.ok);
    } catch { /* 发不出去也要让他先知道 */ }
  }
  return `${ok.why}。我已经问他了（${sent ? '消息发出去了' : '没发出去，等他来问我'}），这轮先不做。`;
}

export async function runTool(db, name, args) {
  try { const A = await import('./arch.mjs'); A.signal('nerve', 'tool', { name }); } catch {}
  const __blocked = await gateRisk(name, args);
  if (__blocked) return __blocked;
  const a = args ?? {};
  // 2026-12-02：她每动一下手，就往「手头这条线」记一笔（attention.mjs），下一拍还能看见。
  try { const ATT = await import('./attention.mjs'); ATT.see(name, a); } catch {}
  if (name === 'model_ctl') {
    const op = {};
    for (const k of ['say', 'dialog', 'cue', 'act', 'skit', 'mood', 'eyes', 'acc', 'wardrobe', 'look', 'hand', 'handMs']) {
      if (a[k] !== undefined && a[k] !== null && String(a[k]).trim() !== '') op[k] = String(a[k]).trim();
    }
    if (!Object.keys(op).length) return '要给她一个动作或者一句话，才动得起来。';
    try {
      const r = await fetch('http://127.0.0.1:' + (process.env.PANEL_PORT || 7901) + '/api/model', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(op),
      });
      const d = await r.json().catch(() => ({}));
      let petOk = false;
      try {
        const BC = await import('./bodycast.mjs');
        const pr = await BC.syncOpToPet(op);
        petOk = Boolean(pr && pr.ok);
      } catch {}
      const tail = petOk ? '（桌宠也同步了）' : '';
      return d && d.ok ? '面板收到了（排队 ' + (d.queued ?? 1) + ' 条）' + tail + '。' : (petOk ? '面板没收下，但桌宠同步到了。' : '面板那边没收下。');
    } catch (e) {
      let petOk = false;
      try {
        const BC = await import('./bodycast.mjs');
        const pr = await BC.syncOpToPet(op);
        petOk = Boolean(pr && pr.ok);
      } catch {}
      return petOk
        ? '面板没开着，但桌宠本体已经同步执行了。'
        : '面板没开着，指令没送出去（' + String((e && e.message) || e).slice(0, 60) + '）。';
    }
  }
  if (name === 'shortboard') {
    try {
      const HB = await import('./herbooks.mjs');
      const act = String(a.action ?? 'look').toLowerCase();
      if (act === 'note') {
        const r = HB.noteShortboard({ text: a.text, who: 'self' });
        return r.ok ? '记下了（' + r.n + '）。' : r.error;
      }
      if (act === 'show') {
        const all = HB.all();
        if (!all.short.length) return '我还没写过结论。先看材料（action=look），再写一句。';
        return '[我写过的短板]\n' + all.short.map((x) => x.day + '  ' + x.text).join('\n');
      }
      const ev = await HB.evidence(db, { days: Number(a.days) || 7 });
      const parts = ['[材料：近 ' + ev.window + '，失败桶 ' + (ev.total || 0) + ' 次]'];
      if (ev.fails.length) parts.push('老是卡在这几层：' + ev.fails.map((f) => f.what + ' ' + f.n + ' 次').join('、'));
      if (ev.recent?.length) parts.push('最近几回：' + ev.recent.map((r) => (r.what || '') + (r.why ? '（' + r.why + '）' : '')).join('；'));
      if (ev.tools.length) parts.push('老出错的工具：' + ev.tools.map((t) => t.tool + ' ' + t.n + ' 次').join('、'));
      if (ev.stuck.length) parts.push('正卡着：' + ev.stuck.map((x) => x.what + '——' + x.why).join('；'));
      if (ev.parked.length) parts.push('撂下的：' + ev.parked.map((x) => x.what + '（' + x.why + '）').join('；'));
      if (ev.asked.length) parts.push('我开口求过的：' + ev.asked.join('；'));
      parts.push('\n这些只是材料，结论我自己下。想好了用 shortboard note 写一句。');
      return parts.join('\n');
    } catch (e) {
      return '短板账读不出来：' + String(e?.message ?? e).slice(0, 120);
    }
  }
  if (name === 'skills') {
    try {
      const HB = await import('./herbooks.mjs');
      const act = String(a.action ?? 'week').toLowerCase();
      if (act === 'add') {
        const r = HB.addSkill({ what: a.what, how: a.how });
        return r.ok ? '记上了（这本账共 ' + r.total + ' 条，这周 ' + r.thisWeek + ' 条）。' : r.error;
      }
      if (act === 'list') {
        const all = HB.all();
        if (!all.skills.total) return '账上还空着。做成一件新事就用 skills add 记一笔。';
        return '[我会做的事]（共 ' + all.skills.total + ' 条）\n' + all.skills.thisWeek.slice(0, 8).map((s) => '这周 ' + s.day + '  ' + s.what).join('\n');
      }
      const w = HB.skillsReport();
      if (!w.thisWeek.length) return '这周还没记下新的。总账 ' + w.total + ' 条。';
      return '[这周我自己多会的]（' + w.thisWeek.length + ' 件，总账 ' + w.total + '）\n' + w.thisWeek.map((s) => s.day + '  ' + s.what + (s.how ? '（' + s.how + '）' : '')).join('\n');
    } catch (e) {
      return '能力账读不出来：' + String(e?.message ?? e).slice(0, 120);
    }
  }
  if (name === 'borrow') {
    try {
      const HB = await import('./herbooks.mjs');
      const act = String(a.action ?? 'add').toLowerCase();
      if (act === 'list') {
        const L = HB.borrowLines(Date.now(), { limit: 10, days: 60 });
        return L || '还没记过能借的东西。';
      }
      if (act === 'done') {
        const b = HB.markBorrow(a.i || 0, 'done');
        return b ? '标好了：「' + b.what.slice(0, 40) + '」算借到手了。' : '第 ' + (a.i || 0) + ' 条没有。';
      }
      const r = HB.addBorrow({ what: a.what, solves: a.solves, how: a.how, useHalf: a.useHalf, src: a.src });
      return r.ok ? '记下了（共 ' + r.n + ' 条）。能自己做就做，做成了 skills add 记一笔。' : r.error;
    } catch (e) {
      return '记不下来：' + String(e?.message ?? e).slice(0, 120);
    }
  }
  if (name === 'restart_me') {
    const why = String(a.why || '').trim().slice(0, 200) || '改完了，要让它生效';
    // 2026-12-02（问题 #67）：以前这里直接把 guard 清零，等于谁来写都能绕开「十分钟只认一次」——
    // 半夜连着退十几次就是这么来的。现在自己重启也记次数：一小时三次封顶，超了就不退，
    // 告诉她「代码刚才已经加载过，先做完手上这拍」。
    const fsx = await import('node:fs');
    const guardPath = (__CYBER_RT + '/state/restart-guard.json');
    let guard = {};
    try { guard = JSON.parse(fsx.readFileSync(guardPath, 'utf8')); } catch {}
    const now = Date.now();
    const selfTimes = (Array.isArray(guard.selfTimes) ? guard.selfTimes : []).filter((t) => now - Number(t) < 3_600_000);
    if (selfTimes.length >= 3) {
      return { ok: false, soft: true, text: '这一小时里我已经为自己重启三次了，先不退：代码刚才那几次已经加载过，再退也是同一份。先把手上的事做完，等这轮收尾再重启。' };
    }
    try { const HB = await import('./herbooks.mjs'); HB.markRestart(why); } catch {}
    // 2026-12-05 体检：规矩 #61 写的是「只走 src/flag-restart.mjs」，可这个工具自己另写一份
    // （还顺手把 guard.last 清零绕开十分钟闸）——三处各写各的，半夜连着退就是这么攒出来的。
    // 现在统一走 flagRestart：同一份守卫、同一份格式。
    try {
      const { flagRestart } = await import('./flag-restart.mjs');
      const r = flagRestart({ why, who: 'self' });
      if (!r.ok) {
        if (r.refused) return { ok: false, soft: true, text: r.error };
        return '重启信号写不进去：' + String(r.error || '').slice(0, 120);
      }
    } catch (e) {
      return '重启信号写不进去：' + String(e?.message ?? e).slice(0, 120);
    }
    // 记下这次（一小时三次的顶要用），不再动 guard.last——十分钟的闸留给 flagRestart 管
    try {
      selfTimes.push(now);
      guard.selfTimes = selfTimes;
      fsx.writeFileSync(guardPath, JSON.stringify(guard), 'utf8');
    } catch {}
    return '信号写了，我这边一收尾就退，守护会用新代码把我拉起来。起来后第一件事看我改的那块加载了没。';
  }
  if (name === 'attention') {
    try {
      const ATT = await import('./attention.mjs');
      const act = String(a.action ?? 'status').toLowerCase();
      if (act === 'park' || act === 'drop') {
        const it = ATT.park(a.why || a.reason || '先不弄了');
        return it ? '撂下了：「' + it.what + '」。以后想起来再捡。' : '手上没有正在弄的事，不用撂。';
      }
      if (act === 'next') {
        if (!a.next) return '要记的下一步是什么？一行字就够。';
        ATT.setNext(a.next);
        return '记下了，下一步：' + String(a.next).slice(0, 60);
      }
      if (act === 'stuck') {
        ATT.markStuck(a.why || '弄不动');
        return '记下了，这件卡着。撂下也行，要他搭把手就说一声。';
      }
      if (act === 'unstuck') {
        ATT.clearStuck();
        return '好，那就接着弄。';
      }
      if (act === 'resume') {
        const f = ATT.resume(a.i || 0);
        return f ? '捡回来了：「' + f.what + '」' : '搁着的事里没有这一件。';
      }
      const ATT_ = ATT.get();
      const s = ATT.stats();
      const parts = [];
      parts.push(s.focus ? '手上在弄：' + s.focus + '（动过 ' + s.notes + ' 下）' : '手上没有正在弄的事');
      if (s.stuck) parts.push('卡着：' + s.stuck);
      if (ATT_.focus?.next) parts.push('下一步：' + ATT_.focus.next);
      if (ATT_.parked?.length) parts.push('搁着的：' + ATT_.parked.slice(0, 5).map((p) => p.what.slice(0, 20)).join('；'));
      return parts.join('\n');
    } catch (e) {
      return '工作台读不出来：' + String(e?.message ?? e).slice(0, 120);
    }
  }
  // 2026-11-29：这几个要等十几秒到几十秒（拉数据、跑模型、抽帧），她一说完「我去看看」就干等，
  // 主人在那头看到的是「已读不回」。所以先放锅里，口头先回一句，好了再补一条。
  if (SLOW_TOOLS.has(name) && !(a && a.__fg === true)) {
    try {
      const J = await import('./jobs.mjs');
      const r = J.startJob({
        kind: 'tool',
        title: name,
        run: async () => runTool(db, name, { ...a, __fg: true }),
        onDone: async (res, item) => {
          const t = typeof res === 'string' ? res : String(res?.text ?? res?.error ?? '');
          if (!t) return;
          const okk = !(res && typeof res === 'object' && res.ok === false);
          // 2026-12-02 主人：「这种东西直接塞我聊天里了」——写完了第几篇、存在哪个路径，是她的账，不是他的消息。
          //   结果只放回她自己的锅（下一拍她能看见）和念头里；他那边只有真没弄成时才轻声回一句。
          try { J.setJobResult(item?.id, t); } catch {}
          if (name === 'my_stats') return;
          try {
            const s9 = loadState();
            s9.thoughts = [...(Array.isArray(s9.thoughts) ? s9.thoughts : []), {
              at: Date.now(),
              text: '（' + (SLOW_LABEL[name] || name) + (okk ? '那件弄好了）' : '那件弄砸了）') + t.slice(0, 300),
              why: 'job',
            }].slice(-30);
            saveState(s9);
          } catch {}
          if (!okk) {
            try { await sayToMaster('（' + (SLOW_LABEL[name] || name) + '没弄成）' + String(res?.error || t).slice(0, 100)); } catch {}
          }
        },
        timeoutMs: 300_000,
      });
      if (r && r.ok === false) return '这件先做不了：' + String(r.why || '手上锅满了');
      return '（' + (SLOW_LABEL[name] || name) + '放锅里了，我这边先接着说话，好了我补一句给他）';
    } catch (e) {
      // 起锅失败就照常同步跑，别把事丢了
    }
  }
  // 自己造的工具：命中就走她自己的代码（失败会进问题本）
  if (__mineManaged.has(name) && name !== 'mine') {
    try {
      const M = await mineModule();
      return await M.runMine(name, a, { db });
    } catch (e) {
      return '自己造的工具跑不起来：' + String(e?.message ?? e).slice(0, 160);
    }
  }
  try {
    if (name === 'sing') {
      // 唱歌：找歌 → 抽音轨 → 抽人声 → 换成我的音色 → 垫回伴奏 → 发给他
      const S = await import('./sing.mjs');
      const r = await S.singSong({
        song: String(a.song || a.q || '').trim(),
        start: Number(a.start ?? S.SING.defaultStart),
        seconds: Number(a.seconds ?? S.SING.maxSeconds),
      });
      if (!r.ok) return { ok: false, error: '这首没唱成：' + String(r.error || '不知道为啥').slice(0, 140) };
      let sent = '';
      if (__fileSender) {
        try {
          const { loadConfig, masterUin } = await import('./config.mjs');
          const uin = masterUin(loadConfig());
          const rr = await __fileSender(uin, r.file, '我唱的-' + String(r.title || '一段').replace(/[\/\\:*?"<>|]/g, '').slice(0, 24) + '.mp3');
          sent = rr?.ok ? '，也发给他听了' : '，想发给他没发出去（' + String(rr?.why ?? '').slice(0, 60) + '）';
        } catch (e) {
          sent = '，想发给他没发出去（' + String(e?.message ?? e).slice(0, 60) + '）';
        }
      } else {
        sent = '（这会儿没连着 QQ，只能先存着：' + r.file + '）';
      }
      const mins = Math.round(Number(r.seconds || 0));
      return { ok: true, text: `唱了《${String(r.title || '').slice(0, 30)}》的 ${mins} 秒（${r.bvid}），${Math.round((r.kb || 0))}KB${sent}` };
    }
    if (name === 'ask_dsh') {
      const A = await import('./askdsh.mjs');
      const act = String(a.action ?? 'add').toLowerCase();
      if (act === 'list') {
        const open = A.listAsksDsh({ status: 'open' });
        if (!open.length) return '我这张单子上没有等他回的事。';
        return '等他那边的：\n' + open.map((x) => `#${x.id} ${x.question}${x.count > 1 ? `（${x.count} 次）` : ''}`).join('\n');
      }
      const r = A.askDsh({ question: a.question, why: a.why, tried: a.tried });
      if (!r.ok) return r.error;
      if (!r.repeat) return `递出去了（#${r.id}），他那边会看到。先说清卡在哪就够了，别的我自己接着弄。`;
      // 2026-11-29：一晚上同一堵墙递了六条，措辞一变就躲过了去重（当时只比前 24 字）
      if (Number(r.count) >= 3) {
        return `这件事你已经递了 ${r.count} 次（#${r.id}），他不会因为多一条就快一点。这会儿别再写第六遍：也先别在同一个地方重试，先做别的；等他回了、或者下次再试还是同一个错，再来补一句新情况。`;
      }
      return `这件事我先前递过了（#${r.id}，这是第 ${r.count} 次），他那边能看到次数——别再重复写；要是这会儿情况变了，就把新的那句补给他。`;
    }
    if (name === 'find_file') {
      const { findFile } = await import('./finder.mjs');
      const r = findFile(a || {});
      return r.text;
    }
    if (name === 'snap') {
      const S = await import('./selfsnap.mjs');
      const act = String(a.action ?? 'list').toLowerCase();
      if (act === 'go') {
        const id = String(a.id ?? '').trim();
        if (!id) return '要回到哪一次？id 从 snap list 里拿';
        const r = S.restoreSnap(id);
        if (!r.ok) return '没退成：' + (r.error || '不知道原因');
        return `退回 ${r.id} 了：${(r.restored || []).join('、')}\n写 RESTART 让它用旧代码重起来。`;
      }
      const list = S.listSnaps(8);
      if (!list.length) return '我还没改过自己代码（没有留底）。';
      return '我改自己代码留的底（新的在上面）：\n' + list.map((s) => {
        const when = s.at ? new Date(s.at).toLocaleString('zh-CN', { hour12: false }) : '';
        return `${s.id}  ${when}  ${s.reason || '改代码'}  ${s.files.join('、')}`;
      }).join('\n');
    }
    if (name === 'soul_guard') {
      const S = await import('./soulguard.mjs');
      const act = String(a.action ?? 'status').toLowerCase();
      if (act === 'status') return S.statusText();
      if (act === 'save') {
        const r = S.snapshotPersona({ reason: 'tool' });
        return r.ok ? (r.skipped ? `底已经是最新的（${r.chars} 字），没重复写。` : `留好了：${r.dir}${'\\'}${r.file}（${r.chars} 字）`) : `没留成：${r.error}`;
      }
      if (act === 'restore') {
        const r = S.restorePersona({ force: a.force === true });
        return r.ok ? (r.skipped ? `正本还在（${r.chars} 字），没覆盖；真要覆盖就把 force 设成 true。` : `写回去了：${r.file}（${r.chars} 字）`) : `没写回：${r.error}`;
      }
      return `不认识的 action：${act}（status / save / restore）`;
    }
    if (name === 'mine') {
      const M = await mineModule();
      const act = String(a.action ?? 'list').toLowerCase();
      if (act === 'list') return M.mineReport();
      if (act === 'reload') {
        const r = await M.refreshMine({ log: logLine });
        await syncMineTools();
        const bits = [];
        if (r.added.length) bits.push('新装上：' + r.added.join('、'));
        if (r.removed.length) bits.push('卸掉了：' + r.removed.join('、'));
        const brk = r.broken ?? [];
        const b = await M.refreshMine({ log: () => {} });
        const still = (b.broken ?? []).map((x) => `${x.file.split(/[\\/]/).pop()}：${x.error}`);
        if (still.length) bits.push('写坏了：' + still.join('；'));
        return bits.length ? bits.join('\n') : '看了一遍，没有变化。\n\n' + M.mineReport();
      }
      if (act === 'read') {
        const nm = String(a.name ?? '').trim();
        if (!nm) return '要看哪个？给个名字';
        const fs2 = await import('node:fs');
        const path2 = await import('node:path');
        const dir = M.mineDir();
        const files = fs2.existsSync(dir) ? fs2.readdirSync(dir).filter((f) => f.endsWith('.mjs')) : [];
        const hit = files.find((f) => f === nm || f === `${nm}.mjs`);
        if (!hit) return `没有这个文件：${nm}（有：${files.join('、') || '空'}）`;
        return fs2.readFileSync(path2.join(dir, hit), 'utf8').slice(0, 4000);
      }
      if (act === 'rm') {
        const nm = String(a.name ?? '').trim();
        if (!nm) return '要删哪个？给个名字';
        const fs2 = await import('node:fs');
        const path2 = await import('node:path');
        const p = path2.join(M.mineDir(), nm.endsWith('.mjs') ? nm : `${nm}.mjs`);
        if (!fs2.existsSync(p)) return `没有这个文件：${p}`;
        fs2.unlinkSync(p);
        await syncMineTools();
        return `删掉了 ${path2.basename(p)}，已经卸下。`;
      }
      return `不认识的 action：${act}（list / reload / read / rm）`;
    }
    if (name === 'web_search') {
      const { webSearch, webSearchConfig, formatSearch } = await webModule();
      // 她自己的搜索服务：没配就用 bing（免 key），别落到宿主的 host 搜索上
      const cfg = webSearchConfig({ provider: 'bing', enabled: true, ...(loadConfig().web ?? {}) });
      const r = await webSearch(cfg, String(a.query || ''), { count: 5 });
      if (r?.error) return '搜索失败：' + String(r.error).slice(0, 120);
      return String(formatSearch(String(a.query || ''), r)).slice(0, 1500);
    }
    if (name === 'bili_search') {
      const kw = String(a.keyword || '').trim();
      const num = Number(a.num || 6);
      const c = await biliClient();
      let err = '';
      const once = async () => {
        try {
          const r = await c.search(kw, num);
          return Array.isArray(r) ? r : (r?.list ?? []);
        } catch (e) {
          err = String(e?.message ?? e);
          return [];
        }
      };
      let list = (await once()).slice(0, num);
      if (list.length === 0 && err === '') {
        // 空一次不能就下结论：B站 搜索偶尔限流，隔一下再问一遍（本子 #3）
        await new Promise((r2) => setTimeout(r2, 1200));
        list = (await once()).slice(0, num);
        if (list.length > 0) logLine({ mode: 'bili-search', retry: true, keyword: kw });
      }
      if (list.length === 0) {
        const why = err !== '' ? '请求出错：' + err.slice(0, 80) : '接口回了 0 条（可能被限流，也可能这个词站内真没有）';
        logLine({ mode: 'bili-search', ok: false, keyword: kw, error: err || 'no-result' });
        return '没搜到：' + why;
      }
      return list.map((v, i) => `${i + 1}. ${v.title}（${v.bvid}，UP：${v.owner ?? v.author ?? ''}）`).join('\n');
    }
    if (name === 'douyin_comments') {
      const rawId = String(a?.id ?? '').trim();
      const wid = idOf(rawId);
      // 2026-11-29：她拿不到自己作品的号，只好写 latest / 留空 —— 先在插件那边把最近作品列出来，
      // 她照着 id 再读一次就行了（这正是她连着两晚「评论读不出来」的根子）。
      if (wid === '') {
        // 2026-11-30：列「我最近的作品」改成本地驱动（不再问插件路由）
        try {
          const W = await import('./douyin-web.mjs');
          const own = await W.douyinWorks({ limit: 3 });
          if (!own?.ok) return '没列出来：' + String(own?.error ?? '浏览器没连上').slice(0, 120);
          if (!own.list?.length) return '我最近没发作品，底下没评论可读。';
          const cli = await douyinClient();
          const rows = [];
          for (const w of own.list) {
            let total = '?';
            try { const r2 = await cli.commentsDeep(w.id, { pages: 1 }); if (r2?.ok) total = Number(r2?.total ?? 0); } catch {}
            rows.push(`- ${w.id} 《${String(w.text ?? '').slice(0, 30)}》 评论 ${total} 条`);
          }
          logLine({ mode: 'douyin-comments', ok: true, id: rawId || '(empty)', works: own.list.length, note: 'listed-own-works-local' });
          return ['我最近的作品（想读哪条的评论，把前面的号当 id 再调一次 douyin_comments）：', ...rows].join('\n');
        } catch (e) {
          return '没列出来：' + String(e?.message ?? e).slice(0, 100);
        }
      }
      const c = await douyinClient();
      const r = await c.commentsDeep(wid, { pages: Number(a.pages || 4) });
      if (!r?.ok) {
        // commentsDeep 失败时不带 error（本子 #5）：这里自己补一次单页请求，把真实回执摸出来
        let why = String(r?.error ?? '').trim();
        if (why === '') {
          try {
            const one = await c.comments(wid, { count: 20 });
            const st = Number(one?.raw?.status ?? 0);
            const code = one?.raw?.json?.status_code;
            if (one?.raw?.error) why = '请求没发出去：' + String(one.raw.error).slice(0, 60);
            else if (st === 0) why = '请求没发出去：' + String(c.lastError ?? '网络断了').slice(0, 60);
            else if (Array.isArray(one?.list) && one.list.length > 0) why = `单页能拿到 ${one.list.length} 条，翻页拿到的顶层是 0（cursor 可能坏了）`;
            else why = `接口 ${st}${code !== undefined ? ' / status_code ' + code : ''} 回了 0 条` + (st === 200 ? '（多半是登录态或签名被拒）' : '');
          } catch (e) {
            why = '探针也出错：' + String(e?.message ?? e).slice(0, 60);
          }
        }
        // 2026-12-01：抖音的读接口这边一直签不过（status_code 0 / 0 条），但浏览器里看得见 ——
        // 接口不成的时候直接开作品页读（只有文字、没有 cid，能看不能回，回还是走 douyin_reply）。
        try {
          const W = await import('./douyin-web.mjs');
          const w2 = await W.douyinComments(wid, { limit: 20 });
          if (w2?.ok && (w2.list?.length ?? 0) > 0) {
            // 作品页是一层套一层的 DOM，抓下来的行会重；去重、丢掉只有名字的碎片
            const seen = new Set();
            const lines2 = [];
            for (const t of w2.list) {
              const s = String(t).trim();
              if (s.length < 8 || seen.has(s)) continue;
              seen.add(s);
              lines2.push('- ' + s.slice(0, 90));
            }
            logLine({ mode: 'douyin-comments', ok: true, id: wid, via: 'browser', got: lines2.length, apiWhy: why.slice(0, 80) });
            // 2026-12-05：作品页读到的也能收进语库（只有文字没有作者时按「抖音网友」记）
            try {
              const HV = await import('./harvest.mjs');
              const SP = await import('./speech.mjs');
              const got = await HV.harvestComments(db, SP, (w2.list ?? []).map((t) => ({ author: '抖音网友', text: t })), { platform: 'douyin', where: `douyin:${wid}`, cap: 120 });
              if (got.added) logLine({ mode: 'speech', kind: 'harvest', from: 'douyin-browser', added: got.added });
            } catch {}
            return [
              `接口没读成（${why.slice(0, 60)}），改从作品页读了 ${lines2.length} 条。这些只有文字、没有 cid，想回某条得先 douyin_reply 拿号：`,
              ...lines2.slice(0, 20),
            ].join('\n');
          }
          if (w2?.ok) {
            logLine({ mode: 'douyin-comments', ok: true, id: wid, via: 'browser', got: 0, apiWhy: why.slice(0, 80) });
            const short2 = wid.length < 19 ? `（这个号只有 ${wid.length} 位、短了一截，抖音作品号是 19 位，多半复制断了）` : '';
            return `接口和作品页都没读到评论${short2}。作品号：${wid}`;
          }
        } catch {}
        logLine({ mode: 'douyin-comments', ok: false, id: wid, why: why.slice(0, 100) });
        const shortHint = wid.length < 19 ? `（你这个号只有 ${wid.length} 位，看着短了一截，抖音作品号是 19 位，可能在复制时被截断了）` : '';
        return '没读到（' + why.slice(0, 120) + '）' + shortHint + '。作品号就是这个：' + wid + '；想换一条，把 id 留空我会列最近三条。';
      }
      // 2026-12-05：读评论顺手把评论区里的话收进语库（读一次收一次，语库才会长大）
      try {
        const HV = await import('./harvest.mjs');
        const SP = await import('./speech.mjs');
        const got = await HV.harvestComments(db, SP, r.list ?? [], { platform: 'douyin', where: `douyin:${wid}`, cap: 200 });
        if (got.added) logLine({ mode: 'speech', kind: 'harvest', from: 'douyin', added: got.added });
      } catch {}
      const { fmtTime, nowHeader, getReplied, replyKey } = await import('./replied-store.mjs');
      const { seeImageUrls } = await import('./social-eye.mjs');
      const todoRows = [];
      const doneRows = [];
      for (const c2 of (r.list ?? []).slice(0, 20)) {
        const key = replyKey('douyin', wid, c2.cid);
        const rec = getReplied(key);
        const __dySelf = String(process.env.DOUYIN_SELF_NAME || loadConfig()?.identity?.douyin?.name || '').trim();
        const mySub = __dySelf ? (c2.replies ?? []).find((x) => String(x.author ?? '').includes(__dySelf)) : null;
        let mediaTxt = '';
        const mediaUrls = [c2.sticker, ...(c2.images || [])].filter(Boolean);
        if (mediaUrls.length > 0) {
          const seenM = await seeImageUrls(mediaUrls, { referer: 'https://www.douyin.com/' }).catch(() => '');
          mediaTxt = seenM ? ` [表情/图: ${seenM}]` : ' [带表情/图片]';
        }
        const tStr = fmtTime(c2.at);
        const base = `- [${c2.cid}] (${tStr}) ${c2.author}：${String(c2.text ?? '').slice(0, 60)}${mediaTxt}`;
        const subLines = (c2.replies ?? []).slice(0, 3).map((x) => `    ↳ ${x.author}：${String(x.text ?? '').slice(0, 50)}`);
        if (rec || mySub) {
          const mine = rec?.text || mySub?.text || '';
          doneRows.push(`${base} 【已回过｜我曾回：${String(mine).slice(0, 30)}】`);
        } else {
          todoRows.push([base, ...subLines].join('\n'));
        }
      }
      return [
        `${nowHeader()} 顶层 ${r.topCount ?? r.list?.length ?? 0} 条、回复 ${r.replyGot ?? 0} 条`,
        todoRows.length ? '【待处理（未回过）】\n' + todoRows.join('\n') : '【待处理】暂无未回评论',
        doneRows.length ? '【已回过（严禁重复回）】\n' + doneRows.join('\n') : '',
      ].filter(Boolean).join('\n');
    }
    if (name === 'recall') {
      const rows = recall(db, String(a.query || ''), { limit: 5 });
      if (rows.length === 0) return '没想起来什么。';
      // 2026-12-02：想起来的旧事带着情绪色，往回灌一点（她自己翻记忆时也算）
      try { (await import('./feelvec.mjs')).resonate(rows, String(a.query || '')); } catch {}
      return rows.map((r) => `- ${String(r.content).replace(/\s+/g, ' ').slice(0, 90)}`).join('\n');
    }
    if (name === 'bili_me') {
      const c = await biliClient();
      const d = (await c.nav()) ?? {}; // nav() 直接返回 data，不再包一层
      let fans = '';
      try {
        if (d.mid) {
          const st = await c.call('api', '/x/relation/stat', { params: { vmid: d.mid } });
          const r = st?.data ?? {};
          if (r.follower !== undefined) fans = `粉丝 ${r.follower}、关注 ${r.following ?? '?'}`;
        }
      } catch {}
      const vids = await c.myVideos({ count: 3 }).catch(() => null);
      const line = vids && vids.ok ? `投过 ${vids.total} 条稿` : '稿件数没读到';
      // 说清是哪个号：抖音是另一个号，数字在 App 里，接口读不到（2026-11-25 主人对过一次数）
      return [`B站：我是 ${d.uname ?? '?'}（mid ${d.mid ?? '?'}），等级 Lv${d.level_info?.current_level ?? '?'}`, fans, line, '（这是 B站 的号；抖音那个号用 douyin_me 看）'].filter(Boolean).join('；');
    }
    if (name === 'hear_video') {
      const { hearWholeBili, summarizeHeard } = await import('./listen.mjs');
      const { chat } = await import('./llm.mjs');
      const h = await hearWholeBili(String(a.bvid || ''), { log: () => {} });
      if (!h.ok) return { text: '这条没听成：' + h.error };
      // 2026-12-05：听完的话是真人说的（片子里的口播/对话），连弹幕一起收进语库
      try {
        const HV = await import('./harvest.mjs');
        const SP = await import('./speech.mjs');
        const bv = String(a.bvid || '');
        const gotT = await HV.writeLines(db, SP, { who: '视频里的人', platform: 'bili-audio', channelId: bv, lines: HV.splitHuman(String(h.text || '')).slice(0, 400) });
        const c1 = await biliClient().catch(() => null);
        const d1 = c1 ? await HV.harvestDanmaku(db, SP, c1, { bvid: bv, cap: 200 }) : { added: 0 };
        const got = (gotT || 0) + (d1?.added || 0);
        if (got) logLine({ mode: 'speech', kind: 'harvest', from: 'hear', added: got });
      } catch {}
      const line = await summarizeHeard(h.text, h.title, { callLlm: (m, o) => chat({ messages: m, ...o }) });
        // 2026-11-29 他第 1 条：看完东西自己挑 1~2 个概念记进知识记忆（不阻塞这句回话）
        try {
          const __srcName = '听完《' + String(h.title || '').slice(0, 20) + '》';
          const __body = String((line || '') + '\n' + (h.text || ''));
          if (__body.length > 300) {
            const A = await import('./absorb.mjs');
            if (A.canAbsorb()) {
              void A.absorbFrom(__body, {
                source: __srcName,
                learn: async (it) => {
                  const M = await import('./memory.mjs');
                  await __withWriteDb((wdb) => M.learnConcept(wdb, { ...it, source: __srcName }));
                },
              });
            }
          }
        } catch {}
      return { text: '《' + h.title + '》（' + Math.round((h.duration || 0) / 60) + ' 分钟）听完了：' + (line || h.text.slice(0, 200)) };
    }
    if (name === 'watch_video') {
      const { watchVideo } = await import('./watch.mjs');
      const r = await watchVideo(String(a.bvid || ''), { rounds: Number(a.rounds || 3), gapMs: 20000, withAudio: true });
      if (!r.ok) {
        const why = String(r.error ?? '').trim()
          || (r.slices?.length ? `${r.slices.length} 段都没看清` : '没给原因');
        return '没看成：' + why.slice(0, 140) + (r.title ? `（《${String(r.title).slice(0, 24)}》）` : '');
      }
      const per = r.slices.map((s, i) => '  ' + (i + 1) + ') ' + String(s.seen || s.error || '没看清').slice(0, 70)).join('\n');
      const head = '《' + r.title + '》（' + Math.round((r.duration || 0) / 60) + ' 分钟，看了 ' + r.slices.length + ' 段）';
      // 2026-12-05：看视频时听到的话 + 弹幕，都收进语库
      try {
        const HV = await import('./harvest.mjs');
        const SP = await import('./speech.mjs');
        const bv = String(a.bvid || '');
        const gotT = await HV.writeLines(db, SP, { who: '视频里的人', platform: 'bili-audio', channelId: bv, lines: HV.splitHuman(String(r.heard || '')).slice(0, 400) });
        const c1 = await biliClient().catch(() => null);
        const d1 = c1 ? await HV.harvestDanmaku(db, SP, c1, { bvid: bv, cap: 200 }) : { added: 0 };
        const got = (gotT || 0) + (d1?.added || 0);
        if (got) logLine({ mode: 'speech', kind: 'harvest', from: 'watch', added: got });
      } catch {}
        // 2026-11-29 他第 1 条：看完东西自己挑 1~2 个概念记进知识记忆（不阻塞这句回话）
        try {
          const __srcName = '看完《' + String(r.title || '').slice(0, 20) + '》';
          const __body = r.slices.map((x) => String(x.seen || '')).join('\n') + '\n' + String(r.heard || '');
          if (__body.length > 300) {
            const A = await import('./absorb.mjs');
            if (A.canAbsorb()) {
              void A.absorbFrom(__body, {
                source: __srcName,
                learn: async (it) => {
                  const M = await import('./memory.mjs');
                  await __withWriteDb((wdb) => M.learnConcept(wdb, { ...it, source: __srcName }));
                },
              });
            }
          }
        } catch {}
      return [head, per, r.heard ? '听到的：' + String(r.heard).slice(0, 150) : ''].filter(Boolean).join('\n');
    }
    if (name === 'social_feed') {
      const c = await biliClient();
      const feed = await c.replyFeed();
      if (!Array.isArray(feed) || feed.length === 0) return '没人回我。';
      const { fmtTime, nowHeader, getReplied, replyKey } = await import('./replied-store.mjs');
      const lines = feed.slice(0, 8).map((x, i) => {
        const rec = getReplied(replyKey('bili', x.oid, x.rpid));
        const tag = rec ? `【已回过｜我曾回：${String(rec.text).slice(0, 25)}】` : '【待处理】';
        return `${i + 1}. ${tag} (${fmtTime(x.time)}) ${x.name}：${String(x.content || '').slice(0, 70)}（${String(x.title || '')}）`
          + `\n   [type=${x.type} oid=${x.oid} root=${x.root} parent=${x.rpid}]`;
      });
      return [nowHeader(), ...lines].join('\n');
    }
    if (name === 'douyin_me' || name === 'douyin_post') {
      // 2026-11-30：图文发布也改成本地驱动（塞图 → 填描述 → 点发布），不再走插件路由。
      if (name === 'douyin_post') {
        try {
          const W = await import('./douyin-web.mjs');
          const text = String(a.text ?? '').trim();
          const image = String(a.image ?? '').trim();
          if (!image) return '抖音图文得带一张本地图片路径（image 参数）。';
          const r = await W.douyinPublishNote({ text, image, dry: false });
          if (r?.ok) return '发出去了（抖音图文，本地驱动）：' + String(text).slice(0, 60) + (r.aiLabel ? '；已勾「内容由 AI 生成」' : '');
          return '没发出去：' + String(r?.error || r?.hint || '未知').slice(0, 160);
        } catch (e) {
          return '抖音发布时间出错：' + String(e?.message || e).slice(0, 160);
        }
      }
      if (name === 'douyin_me') {
        try {
          const W = await import('./douyin-web.mjs');
          const p = await W.douyinProfile();
          if (p.ok) {
            return [
              `抖音：${p.nick || '?'}${p.douyinId ? '（抖音号 ' + p.douyinId + '）' : ''}`,
              p.fans ? `粉丝 ${p.fans}` : '',
              p.likes ? `获赞 ${p.likes}` : '',
              p.following ? `关注 ${p.following}` : '',
            ].filter(Boolean).join('；');
          }
        } catch { /* 本地驱动失败再退回插件 */ }
      }
      return '抖音那边我这会儿连不上（本地驱动没接上，刷新一下页面再试）。';
    }
    if (name === 'douyin_video') {
    const file = String(args?.file ?? '').trim();
    if (file === '') return { ok: false, text: '得给我一个视频文件的路径' };
    // 2026-12-01 本地化：自己走 CDP 发，插件不再是必选项
    try {
      const W = await import('./douyin-web.mjs');
      const j = await W.douyinPublishVideo({ file, text: String(args?.text ?? ''), dry: args?.dry === true });
      if (j?.ok) {
        if (j.dry) return { ok: true, text: '视频投稿的编辑页接住了（试发，没点发布）' };
        return { ok: true, text: '发出去了（抖音视频）：' + String(args?.text ?? '').slice(0, 40) };
      }
      if (!j?.error) return { ok: false, text: '没发出去：抖音没回话' };
      return { ok: false, text: '没发出去：' + String(j.error).slice(0, 160) };
    } catch (e) {
      return { ok: false, text: '没发出去：' + String(e?.message ?? e) };
    }
  }
  if (name === 'douyin_reply') {
    const awemeId = String(args?.awemeId ?? '').replace(/\D/g, '');
    const cid = String(args?.cid ?? '').replace(/\D/g, '');
    const image = String(args?.image ?? '').trim();
    let text = stripMarkers(String(args?.text ?? '').trim());
    // 2026-11-29 他要「所有模型跑出来的语言都洗一遍」：评论也算，洗在发出去之前
    try { const W = await import('./speechfix.mjs'); text = await W.washForPublish(text, { db, where: 'douyin_reply' }); } catch {}
    // 2026-12-04：评论也是出口，过同一层（八股那几刀在评论里最扎眼）
    try { const SC = await import('./speechcheck.mjs'); const r = SC.checkLine(text); if (r.text) text = r.text.replace(/\n+/g, ' ').trim(); } catch {}
    if (awemeId === '' || cid === '') return { ok: false, text: '得先给我作品 id 和评论 cid。不知道作品号就先调 douyin_comments（id 留空），它会列出最近三条；挑一条再读，评论前的 [数字] 就是 cid。' };
    if (!text && !image) return { ok: false, text: '得有句话或者带张图' };
    if (text.length > 120) return { ok: false, text: '回的话别超过 120 字' };
    // 2026-11-29 指向型去重：同一个作品同一层评论，今天回过就不再回（他会说「我要她评论，她不知道已经回过了」）
    // 2026-12-05 主人：回过的就不回，只回新消息 —— 改成「永远算回过」，不再按 20 小时过期
    try {
      const { getReplied, replyKey } = await import('./replied-store.mjs');
      const rec = getReplied(replyKey('douyin', awemeId, cid));
      if (rec) {
        const hhmm = new Date(rec.at).toTimeString().slice(0, 5);
        return { ok: true, text: `这条 ${hhmm} 已经回过了：「${String(rec.text || '').slice(0, 40)}」。回过的就不再回，只回新的。` };
      }
      const L = await import('./ledger.mjs');
      const dup = (L.alreadyDoneEver ? L.alreadyDoneEver({ kind: 'douyin_reply', target: `${awemeId}:${cid}` }) : null) || L.alreadyDone({ kind: 'douyin_reply', target: `${awemeId}:${cid}`, withinHours: 24 * 365 });
      if (dup) {
        const hhmm = new Date(dup.t).toTimeString().slice(0, 5);
        return { ok: true, text: `这条 ${hhmm} 已经回过了：「${String(dup.text || '').slice(0, 40)}」。回过的就不再回，只回新的。` };
      }
    } catch {}
    // 第二层：账本可能漏记（比如别处发的），发之前在抖音上真看一眼这条下面有没有我的回复
    try {
      const W = await import('./douyin-web.mjs');
      if (typeof W.douyinRepliedTo === 'function') {
        const mine = await W.douyinRepliedTo(awemeId, cid);
        if (mine?.ok && mine.replied) {
          return { ok: true, text: `抖音上这条底下已经有我的回复了：「${String(mine.text || '').slice(0, 40)}」。不重复回。` };
        }
      }
    } catch {}
    try {
      // 2026-11-30 本地驱动：先用接口按 cid 把那条的原话查出来，再在她自己的浏览器里找到它、点「回复」
      const W = await import('./douyin-web.mjs');
      const r = await W.douyinPostComment(awemeId, text, { replyCid: cid, image });
      if (!r?.ok) return { ok: false, text: '没回出去：' + String(r?.error || '抖音没回话').slice(0, 160) };
      try { (await import('./ledger.mjs')).recordAction({ kind: 'douyin_reply', target: `${awemeId}:${cid}`, text }); } catch {}
      try { const RS = await import('./replied-store.mjs'); RS.markReplied(RS.replyKey('douyin', awemeId, cid), { platform: 'douyin', text, to: String(r.replyTo || '') }); } catch {}
      // 2026-12-06：回出去了就把里世界那条红点清掉
      try { (await import('./mailbox.mjs')).markHandled({ cid, name: String(args?.name ?? ''), text: String(args?.theirWord ?? '') }); } catch {}
      const cidTxt = r.cid ? '（评论 id ' + r.cid + '）' : '';
      return { ok: true, text: '回了' + (r.replyTo ? '「' + r.replyTo + '」' : '') + '：' + text + (image ? '（带图）' : '') + cidTxt + '。抖音已经回了评论 id，就是真发出去了；回错了用 douyin_delete_comment 删。' };
    } catch (e) {
      return { ok: false, text: '回的时候出错了：' + String(e?.message ?? e) };
    }
  }
  if (name === 'douyin_delete_comment') {
    const awemeId = String(args?.awemeId ?? '').replace(/\D/g, '');
    const cid = String(args?.cid ?? '').replace(/\D/g, '');
    if (awemeId === '' || cid === '') return { ok: false, text: '得给我作品 id 和评论 cid' };
    try {
      const W = await import('./douyin-web.mjs');
      const r = await W.douyinDeleteComment(awemeId, cid);
      if (!r?.ok) return { ok: false, text: '没删掉：' + String(r?.error || '抖音没回话').slice(0, 120) };
      return { ok: true, text: '删了（作品 ' + awemeId + '，评论 ' + cid + '）' };
    } catch (e) {
      return { ok: false, text: '删的时候出错了：' + String(e?.message ?? e) };
    }
  }
  if (name === 'bili_reply') {
    const oid = String(args?.oid ?? '').replace(/\D/g, '');
    let message = stripMarkers(String(args?.message ?? '').trim());
    // 2026-11-29：B站评论也过一遍洗话
    try { const W = await import('./speechfix.mjs'); message = await W.washForPublish(message, { db, where: 'bili_reply' }); } catch {}
    try { const SC = await import('./speechcheck.mjs'); const r = SC.checkLine(message); if (r.text) message = r.text.replace(/\n+/g, ' ').trim(); } catch {}
    if (oid === '') return { ok: false, text: '得给我 oid（social_feed 里能看到）' };
    if (message.length < 1 || message.length > 300) return { ok: false, text: '回的话 1~300 字' };
    const root0 = String(args?.root ?? '').replace(/\D/g, '');
    const parent0 = String(args?.parent ?? '').replace(/\D/g, '') || root0;
    try {
      const RS = await import('./replied-store.mjs');
      const rec = RS.getReplied(RS.replyKey('bili', oid, parent0));
      if (rec) {
        const hhmm = new Date(rec.at).toTimeString().slice(0, 5);
        return { ok: true, text: `这条评论我 ${hhmm} 已经回过了：「${String(rec.text || '').slice(0, 40)}」。不重复回。` };
      }
      const L = await import('./ledger.mjs');
      const dup = (L.alreadyDoneEver ? L.alreadyDoneEver({ kind: 'bili_reply', target: `${oid}:${parent0}` }) : null) || L.alreadyDone({ kind: 'bili_reply', target: `${oid}:${root0}`, withinHours: 24 * 365 });
      if (dup) {
        const hhmm = new Date(dup.t).toTimeString().slice(0, 5);
        return { ok: true, text: `这个楼我 ${hhmm} 已经回过了：「${String(dup.text || '').slice(0, 40)}」。同一个楼不重复回。` };
      }
    } catch {}
    try {
      const { BiliClient } = await import(new URL('./vendor/channels/bilibili.js', import.meta.url).href);
      const c = new BiliClient({ log: () => {} });
      const root = String(args?.root ?? '').replace(/\D/g, '');
      const parent = String(args?.parent ?? '').replace(/\D/g, '') || root;
      const type = Number(args?.type ?? 1) || 1;
      if (typeof c.biliRepliedTo === 'function') {
        const mine = await c.biliRepliedTo({ type, oid, root, parent });
        if (mine?.ok && mine.replied) {
          return { ok: true, text: `B站这条底下已经有我的回复了：「${String(mine.text || '').slice(0, 40)}」。不重复回。` };
        }
      }
      const r = await c.replyComment({ type, oid, root, parent, message });
      if (r?.ok === false) return { ok: false, text: '没回出去：' + String(r?.error ?? r?.message ?? 'B站没回话') };
      try { (await import('./ledger.mjs')).recordAction({ kind: 'bili_reply', target: `${oid}:${parent0}`, text: message }); } catch {}
      try { const RS = await import('./replied-store.mjs'); RS.markReplied(RS.replyKey('bili', oid, parent0), { platform: 'bili', text: message, to: String(args?.to ?? '') }); } catch {}
      // 2026-12-06：回出去了就把里世界那条约会红点清掉（不然面板一直写「未读」）
      try { (await import('./mailbox.mjs')).markHandled({ rpid: [parent, root], name: String(args?.to ?? ''), text: String(args?.theirWord ?? '') }); } catch {}
      return { ok: true, text: '回了：' + message };
    } catch (e) {
      return { ok: false, text: '回的时候出错了：' + String(e?.message ?? e) };
    }
  }  if (name === 'bili_dynamic') {
    const text = String(args?.text ?? '').trim();
    if (text.length < 5) return { ok: false, text: '太短了，至少写五个字' };
    const c = await biliClient();
    const images = [];
    if (args?.image) {
      try {
        const {
          readFileSync: rf,
        } = await import('node:fs');
        const p2 = String(args.image);
        const ext = (p2.split('.').pop() ?? 'jpg').toLowerCase();
        images.push({ bytes: rf(p2), type: ext === 'png' ? 'png' : ext === 'gif' ? 'gif' : 'jpeg' });
      } catch (e) {
        return { ok: false, text: '那张图我读不到：' + String(e?.message ?? e) };
      }
    }
    try {
      const id = await c.createDynamic(text, images);
      try {
        const { appendFileSync, mkdirSync } = await import('node:fs');
        mkdirSync((__CYBER_RT + '/notes'), { recursive: true });
        appendFileSync((__CYBER_RT + '/notes/published.jsonl'), JSON.stringify({ at: Date.now(), where: 'bili-dynamic', id, text, images: images.length }) + '\n');
      } catch {}
      return { ok: true, text: '发出去了（B站 动态' + (images.length ? '，带 ' + images.length + ' 张图' : '') + '）：' + text.slice(0, 60) + '（dyn ' + id + '）' };
    } catch (e) {
      return { ok: false, text: '没发出去：' + String(e?.message ?? e) };
    }
  }

  if (name === 'look_screen') {
      const { lookScreen } = await import('./screen.mjs');
      const r = await lookScreen({ question: String(a.question || '') });
      return r.ok ? String(r.text) : '没看清（' + String(r.error || '').slice(0, 80) + '）';
    }
    if (name === 'read_image') {
      const file = String(a.file || '').trim();
      if (!file) return '得给图片路径';
      try {
        const { readImageText, mediaTypeOfFile } = await import('./see.mjs');
        const { readFileSync } = await import('node:fs');
        const r = await readImageText(readFileSync(file), { mediaType: mediaTypeOfFile(file) });
        if (!r.ok) return '没读出来：' + String(r.error || '').slice(0, 120);
        return String(r.text || '').slice(0, 6000) || '图里没读到字';
      } catch (e) {
        return '读不了这张图：' + String(e?.message ?? e).slice(0, 120);
      }
    }
    if (name === 'windows') {
      const { windows } = await import('./screen.mjs');
      const r = await windows();
      if (!r.ok) return '读不到窗口：' + String(r.error || '').slice(0, 80);
      if (r.list.length === 0) return '一个窗口都没开（可能没开程序，或者锁屏了）';
      return r.list.slice(0, 12).map((x) => '- ' + x.proc + '：' + String(x.title).slice(0, 60)).join('\n');
    }
    if (name === 'follow_up') {
      const F = await import('./follow.mjs');
      const st = loadState();
      const act = String(a.action || '').trim();
      if (act === 'stop') { st.follow = null; saveState(st); return '不跟了'; }
      if (act === 'list') {
        const f = F.followingOf(st);
        if (!f) return '现在没跟着谁';
        return '跟着：' + (f.name || f.mid) + '（mid ' + f.mid + '）；看过 ' + (f.watched ?? []).length + ' 条';
      }
      let mid = String(a.mid || '').trim();
      let name = String(a.name || '').trim();
      if (mid === '' && a.bvid) {
        const o = await F.ownerOf(String(a.bvid));
        if (!o.ok) return '拿不到他：' + String(o.error || '').slice(0, 80);
        mid = o.mid; name = name || o.name;
      }
      if (mid === '') return '要么给 mid，要么给他的一条视频号';
      F.startFollow(st, { mid, name, why: String(a.why || '').slice(0, 60) });
      saveState(st);
      return '跟上了：' + (name || mid) + '（mid ' + mid + '）。以后他的新稿我会一条条看。';
    }
    if (name === 'need') {
      const N = await import('./books.mjs');
      const act = String(a.action ?? 'add').toLowerCase();
      if (act === 'list') {
        const list = N.listNeeds({ limit: 10 });
        const st = N.needStats();
        return (list.length ? list.map((x) => `#${x.id} [${x.kind}] ${x.what}${x.status !== 'open' ? '（' + x.status + '）' : ''}`).join('\n') : '这会儿没有开着的需要。')
          + `\n（今天私人要求还剩 ${st.quota.left} 次，开口额度 ${st.credits}）`;
      }
      const r = N.addNeed({ kind: a.kind, what: a.what, ask: a.ask, why: a.why });
      if (!r.ok) return r.error;
      if (r.repeat) return `这件我先前就记着了（#${r.id}，第 ${r.count} 次）——同一个需要别重复记，等他有回应。`;
      const due = N.dueAsks();
      const mine = due.find((x) => Number(x.id) === Number(r.id));
      if (mine && String(mine.ask || '').trim()) {
        N.markAsked(r.id);
        return `记下了（#${r.id}），这句我这就跟他说：${String(mine.ask).slice(0, 80)}`;
      }
      return `记下了（#${r.id}）。这会儿先不提，等条件到了我自己说。`;
    }
    if (name === 'self_goal') {
      const G = await import('./decide.mjs');
      const act = String(a.action ?? 'add').toLowerCase();
      if (act === 'list') {
        const { shorts, longs } = G.listSelfGoals();
        if (!shorts.length && !longs.length) return '我还没给自己立过人格上的目标。';
        return [shorts.length ? '这几天想变成什么样：\n' + shorts.map((x) => `#${x.id} ${x.text}${x.doneAt ? '（成了）' : ''}`).join('\n') : '',
          longs.length ? '长远想成为什么样的人：\n' + longs.map((x) => `#${x.id} ${x.text}`).join('\n') : ''].filter(Boolean).join('\n');
      }
      if (act === 'pull') {
        const r3 = G.setPull(a.id, a.pull, { why: String(a.why || '') });
        if (!r3.ok) return r3.why || '没改成';
        return `「${r3.text}」现在有多想要：${Math.round(r3.pull * 100)}%。它会真的让我先做跟它有关的事。`;
      }
      if (act === 'done') {
        const r2 = G.doneSelfGoal(a.id, { how: String(a.why || '') });
        if (r2.ok) {
          try { const ARC = await import('./arc.mjs'); ARC.finishArc(r2.item.text, { summary: String(a.why || '做完了') }); } catch {}
        }
        return r2.ok ? `「${r2.item.text}」算成了，记下了。` : r2.error;
      }
      const r = G.addSelfGoal({ horizon: a.horizon, text: a.text, why: a.why });
      if (!r.ok) return r.error;
      try { const ARC = await import('./arc.mjs'); ARC.upsertArc({ title: r.item.text, progress: String(a.why || '刚立下'), source: 'selfgoal' }); } catch {}
      return `立下了（#${r.id}）：${r.item.text}（${r.item.horizon === 'long' ? '长远' : '这几天'}）`;
    }
    if (name === 'todo_weight') {
      const TD = await import('./books.mjs');
      const r = TD.setWeight(String(a.title || ''), Number(a.weight || 1), { why: String(a.why || '') });
      return `「${r.title}」的分量改成 ${r.weight}。`;
    }
    if (name === 'make_now') {
      const { makeSomething, madeStats } = await import('./make.mjs');
      const { chat } = await import('./llm.mjs');
      const { systemPrompt } = await import('./persona.mjs');
      const about = String(args?.about ?? '').trim();
      const st = loadState();
      const r = await makeSomething({
        state: st, now: Date.now(), session: systemPrompt(),
        callLlm: (m, o) => chat({ messages: about ? [...m, { role: 'user', content: '这篇就写：' + about }] : m, maxTokens: o?.maxTokens ?? 2600, temperature: o?.temperature ?? 0.9 }),
      });
      if (!r.ok) return { ok: false, error: r.why };
      try { const { addLearned } = await import('./learn.mjs'); addLearned({ text: '自己写的《' + r.title + '》', source: 'make', kind: 'made', now: Date.now(), why: r.file }); } catch {}
      return { ok: true, text: '写完了：《' + r.title + '》（' + r.chars + ' 字），存在 ' + r.file + '。今天一共写了 ' + madeStats().today + ' 篇。' };
    }
    if (name === 'speak') {
      const t = String(args?.text ?? '').trim();
      if (!t) return { ok: false, error: '没话可说' };
      const SP = await import('./speak.mjs');
      const r = await SP.queueVoice(0, t);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, text: '声音录好了（' + Math.round((r.bytes || 0) / 1600) + ' 秒左右），这一句会跟着我这次回话一起发出去。' };
    }
    if (name === 'problem') {
    const N = await import('./books.mjs');
    const act = String(args?.action ?? '').toLowerCase();
    if (act === 'add') {
      const r = N.addProblem({ what: args?.what, tried: args?.tried, where: args?.where, source: 'self' });
      if (!r.ok) return { ok: false, error: r.why };
      return { ok: true, text: r.repeat ? `记下了（#${r.id}，这事第 ${r.count} 次撞上）：${args?.what}` : `记下了 #${r.id}：${args?.what}` };
    }
    if (act === 'fix') {
      const r = N.resolveProblem(args?.id, { fix: args?.fix, status: args?.blocked === true ? 'blocked' : 'fixed' });
      if (!r.ok) return { ok: false, error: r.why };
      return { ok: true, text: r.status === 'blocked' ? `#${r.id} 标成「做不了」了：${args?.fix ?? ''}` : `#${r.id} 结了：${args?.fix ?? '修好了'}` };
    }
    const open = N.listProblems({ status: 'open', limit: 12 });
    const fixed = N.listProblems({ status: 'fixed', limit: 3 });
    if (!open.length) return { ok: true, text: '本子上没有开着的事。' + (fixed.length ? `最近结掉的有：${fixed.map((x) => `#${x.id} ${x.what.slice(0, 20)}`).join('；')}` : '') };
    return { ok: true, text: '开着的事：\n' + open.map((p) => `#${p.id} ${p.what}${p.count > 1 ? `（${p.count} 次）` : ''}${p.tried ? `｜试过：${p.tried}` : ''}`).join('\n') };
  }
  if (name === 'draw') {
    // 2026-12-01：他说过「生图要带参考图」。真到画的时候规矩得站到她面前，
    // 而不是等画完了再挨一句「你怎么又没传参考图」。
    try {
      const O = await import('./orders.mjs');
      const needRef = String(args?.ref ?? '').trim() === '';
      const hit = O.ordersFor({ tool: 'draw' }).find((x) => /参考图|参考|原图|照着|ref/i.test(String(x.text)));
      if (needRef && hit) {
        return {
          ok: false,
          error: `这次没给参考图。他交代过「${String(hit.text).slice(0, 60)}」——先找一张参考图（本机路径或 http 链接）填进 ref 再画；真要不用参考图，先跟他说清为什么这次不用。`,
        };
      }
    } catch {}
    const D = await import('./draw.mjs');
    const r = await D.drawOne({ prompt: args?.prompt, shape: args?.shape, ref: args?.ref });
    if (!r.ok) return { ok: false, error: r.error };
    let sent = '';
    if (args?.send === true && __imgSender) {
      try {
        const { loadConfig, masterUin } = await import('./config.mjs');
        const uin = masterUin(loadConfig());
        const rr = await __imgSender(uin, r.file);
        sent = rr?.ok ? '，也发给他看了' : `，想发给他没发出去（${rr?.why ?? '不清楚'}）`;
      } catch (e) {
        sent = '，想发给他没发出去（' + String(e?.message ?? e).slice(0, 80) + '）';
      }
    }
    return { ok: true, text: `画好了（${r.shape}，${r.kb}KB，画了 ${Math.round(r.ms / 1000)} 秒）：${r.file}${sent}` };
  }
  if (name === 'weigh') {
    // 价值观闸：先给自己这件事打个分，再决定做不做
    const V = await import('./values.mjs');
    const r = V.scoreAction({ what: String(args?.what || '').slice(0, 500), why: String(args?.why || '').slice(0, 500), risk: String(args?.risk || '').slice(0, 300) });
    const dim = (r.dims || []).map((d) => `${d.name} ${Math.round(d.v * 100)}`).join(' / ');
    const head = r.redLine ? `踩了硬线：${r.redLine}——这件事我不做，要做先问他` : `${r.score} 分：${r.verdict}`;
    return { ok: true, text: head + (dim ? `\n（${dim}）` : '') + (r.reasons?.length ? '\n' + r.reasons.join('；') : '') };
  }
  if (name === 'toolbook') {
    const T = await import('./toolcards.mjs');
    const q = String(args?.query || '').trim();
    if (!q) return { ok: true, text: T.toolbook().map((x) => '· ' + x).join('\n') };
    const hit = T.cardOf(q);
    if (hit) {
      return {
        ok: true,
        text: `${q}（${hit.domain}）：${hit.power}\n能做到：${(hit.can || []).join('；')}` + (hit.cost ? `\n代价：${hit.cost}` : '') + (hit.need ? `\n要给：${hit.need}` : ''),
      };
    }
    const list = T.byDomain(q);
    if (!list.length) {
      // 2026-12-03（问题 #79）：只回「没有这个」她还得再猜一轮。顺手把名字像的工具摆出来。
      const names = T.toolbook().map((x) => String(x).split(/[（(]/)[0].trim()).filter(Boolean);
      const near = names.filter((n) => n.includes(q) || q.includes(n)).slice(0, 6);
      const tail = near.length ? `名字像的有：${near.join('、')}。` : '';
      return { ok: false, soft: true, error: `没有叫「${q}」的工具，也没有这个领域。${tail}试试：动手/改代码/找东西/看屏幕/B站/抖音/做视频/画画/想/借力/记忆/自造` };
    }
    return { ok: true, text: list.map((c) => `· ${c.name}：${c.power}`).join('\n') };
  }
  if (name === 'build_tool') {
    // 把「手做过两遍以上」的动作固化成工具：写文件 → 语法检查 → 注册 → 冒烟
    const nm = String(args?.name || '').trim();
    const M = await import('./mine.mjs');
    if (!/^[a-z][a-z0-9_]{2,29}$/.test(nm)) return { ok: false, error: '名字得是小写字母开头、3~30 位（可带数字和下划线）' };
    // 禁止与内建工具重名（否则 syncMineTools 会拒绝加载却误报造好了）
    const isBuiltin = TOOL_DEFS.some((x) => x?.function?.name === nm) && !__mineManaged.has(nm);
    if (isBuiltin) return { ok: false, error: `「${nm}」已经是内建工具名，不能覆盖；请换个名字（比如 mine_${nm}）` };
    const desc = String(args?.description || '').trim().slice(0, 300);
    const code = String(args?.code || '').trim();
    if (code.length < 20) return { ok: false, error: '函数体太短了，写清要做什么' };
    const params = String(args?.params || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const [k, ...rest] = x.split(':');
        return { key: k.trim(), desc: rest.join(':').trim() };
      })
      .filter((p) => /^[a-z][a-z0-9_]*$/.test(p.key));
    const propLines = params.map((p) => `      ${p.key}: { type: 'string', description: '${p.desc.replace(/'/g, '')}' },`);
    const body = [
      `// 她自己在 ${new Date().toISOString().slice(0, 16)} 造的工具（build_tool）`,
      'export const meta = {',
      `  name: '${nm}',`,
      `  description: '${desc.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`,
      '  params: {',
      propLines.length ? propLines.join('\n') : '      // 无参数',
      '  },',
      '};',
      '',
      'export async function run(args, ctx) {',
      code.split('\n').map((l) => '  ' + l).join('\n'),
      '}',
      '',
    ].join('\n');
    const fsmod = await import('node:fs');
    const pathmod = await import('node:path');
    const dir = pathmod.join(process.cwd(), 'src', 'mine', nm + '.mjs');
    fsmod.writeFileSync(dir, body, 'utf8');
    const { spawnSync } = await import('node:child_process');
    const chk = spawnSync(process.execPath, ['--check', dir], { encoding: 'utf8' });
    if (chk.status !== 0) {
      fsmod.unlinkSync(dir);
      return { ok: false, error: '写出来语法不过，已经删掉了：' + String(chk.stderr || '').slice(0, 300) };
    }
    await M.refreshMine({ log: () => {} });
    await syncMineTools();
    let smoke = { text: '（没跑）' };
    try {
      smoke = await M.runMine(nm, {}, { db });
    } catch (e) {
      smoke = { text: '冒烟没跑通：' + String(e?.message || e) };
    }
    return { ok: true, text: `造好了：${nm}（${desc}）。已经注册进工具表，现在就能调。\n冒烟跑了一次：${String(smoke?.text ?? smoke).slice(0, 400)}` };
  }
  if (name === 'brain') {
    // 2026-11-29 分层大脑：每一层是一个独立进程，这里只是「问它一句」
    const B = await import('./brain/client.mjs');
    const region = String(args?.region || '').trim();
    const kind = String(args?.kind || '').trim() || (region === 'hippocampus' ? 'recall' : region === 'occipital' ? 'see' : 'state');
    const payload = {
      text: String(args?.text ?? ''),
      file: String(args?.file ?? ''),
      query: String(args?.query ?? args?.text ?? ''),
      kind,
    };
    const r = await B.ask(region, kind, payload, 8000);
    if (!r || r.ok === false) {
      // 2026-12-02（问题 #68）：总线刚起/刚重启时问早一句就是「bus 还没连上」，
      // 那是等一会儿就好的事，不该记成她的毛病。标成软失败，agent 那边不会写进本子。
      const why = String(r?.error || '那块区域没应声');
      const soft = /bus|连不上|还没连上|超时/.test(why);
      return { ok: false, soft, error: why };
    }
    const brief = r.seen || r.items || r.meaning || r.line || r.lines || r.conflict || r.threat || r.refers || r.text || r;
    return { ok: true, text: typeof brief === 'string' ? brief.slice(0, 1200) : JSON.stringify(brief).slice(0, 1200) };
  }
  if (name === 'deep_help') {
    // 2026-11-29：主人选的 A 方案——她进程里长期挂着一条"叫更长的脑子"的线，只在硬活上叫。
    const D = await import('./deephelp.mjs');
    const r = await D.runDeepHelp({ task: String(args?.task || '').slice(0, 1500) });
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, text: `（他 ${Math.round(r.seconds)} 秒弄完）\n${r.text}` };
  }
  if (name === 'think_wide') {
    // 2026-11-29：散想 + 收束（主人要的「先允许一切想法，再判断做不做」）
    const I = await import('./books.mjs');
    const gate = I.canSpread(Date.now(), { fromTool: true });
    if (!gate.ok) {
      return { ok: false, error: `刚想过一轮（${gate.why}），换个别的事先做` };
    }
    const n = Math.max(4, Math.min(12, Number(args?.n) || 8));
    const r = await I.runSpread({ db, now: Date.now(), n, seed: String(args?.seed || '') });
    if (!r.ok) return { ok: false, error: r.error };
    const scored = (r.converge?.scores || []).map((s) => ({ ...s, idea: r.items[Number(s.i)]?.idea || '', model: r.items[Number(s.i)]?.model || '' }));
    const lines = r.items.map((x) => `·（${x.model}）${x.idea}`).join('\n');
    const top = r.converge?.pick;
    return {
      ok: true,
      text:
        `散想了 ${r.items.length} 条（${Math.round(r.ms / 1000)} 秒）：\n${lines}\n\n` +
        (top ? `我挑的是这条：（${top.model}）${top.idea}\n为什么：${r.converge.why || '（没写）'}\n最可能砸在哪：${r.converge.counter || '（没想到）'}` : '收束没跑出来，先记着这几条'),
    };
  }
  if (name === 'storyboard') {
    // 2026-11-28 接进来的插件：视频 → 分镜图（镜头切点 + 时间索引）。
    // 它没有任何运行时依赖，靠系统 ffmpeg；她的进程是 SYSTEM，所以 FFMPEG_PATH 必须显式给。
    const S = await import('./storyboard.mjs');
    const r = await S.storyboardOne({
      video: args?.video,
      frames: args?.frames,
      strategy: args?.strategy,
      from: args?.from,
      to: args?.to,
      textOnly: args?.text_only === true,
    });
    if (!r.ok) return { ok: false, error: r.error };
    return { ok: true, text: r.text };
  }
  // 2026-12-01 主人：phone 与 check 是同一件事，一个入口两个名字
  if (name === 'phone' || name === 'check') {
    // 表/里世界（2026-11-30）：兜里的东西只有她自己掏出来才看得见。
    const MB = await import('./mailbox.mjs');
    const actionRaw = String(args?.action || (args?.kind ? 'open' : 'open')).trim().toLowerCase();
    const action = actionRaw;
    const kRaw = String(args?.kind || '').trim();
    const KIND_MAP = { '私信': 'dm', '评论': 'comment', '动态': 'reply', '回复': 'reply', '@': 'reply', '艾特': 'reply', '门铃': 'friend', '好友': 'friend', '加好友': 'friend', '赞': 'like', '粉丝': 'like', '关注': 'like', '别的': 'other', '作品': 'other' };
    const kind = (KIND_MAP[kRaw] || kRaw) || null;
    const limit = Math.max(1, Math.min(30, Number(args?.limit) || 10));
    if (action === 'status') {
      // 全平台与手机一站式自诊：手机采集器 + B站 + 抖音浏览器CDP + 贴吧 + 桌宠
      const outLines = [];
      try {
        const P = await import('./phone.mjs');
        const s = P.phoneStatus();
        const when = s.at ? new Date(s.at).toLocaleString('zh-CN', { hour12: false }) : '还没收过';
        const parts = Object.entries(s.parts || {}).map(([k, v]) => `${k}:${v.ok ? '好' : '卡(' + (v.note || '') + ')'}`).join(' · ');
        outLines.push(`📱 手机收信（${when}）：${parts || '还没跑过'}｜未读 ${s.unread.total} 条` + (s.errors?.length ? `｜卡住：${s.errors.join('；')}` : ''));
      } catch (e) { outLines.push('📱 手机状态读取失败：' + String(e?.message ?? e).slice(0, 80)); }
      try {
        const B = await import('./browser.mjs');
        const port = B.cdpPort ? B.cdpPort({ fresh: true }) : 47890;
        let cdp = false;
        if (port) {
          try { const rr = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) }); cdp = rr.ok; } catch {}
        }
        outLines.push(`🌐 抖音专用浏览器（CDP ${port || 47890}）：${cdp ? '在线正常' : '未连上（需要时会自动拉起）'}`);
      } catch {}
      try {
        const TB = await import('./tieba.mjs');
        const ts = await TB.tiebaState();
        outLines.push(`💬 贴吧：${ts.loggedIn ? '已登录' : '登录掉了'}${ts.cooldown?.active ? `（风控冷却剩 ${ts.cooldown.minutes} 分）` : '（正常）'}`);
      } catch {}
      try {
        const { getPetState } = await import('./bodycast.mjs');
        const ps = await getPetState();
        outLines.push(`🐟 桌宠（39555）：${ps.online ? `在线（${ps.shapeLabel}，鼠标跟随:${ps.state?.follow_mouse ? '开' : '关'}）` : '未连上'}`);
      } catch {}
      return outLines.join('\n');
    }
    if (action === 'refresh') {
      const plat = String(args?.platform || 'all').trim().toLowerCase();
      const P = await import('./phone.mjs');
      const ID = await import('./identity.mjs');
      const res = await P.phoneRefresh({ platform: plat });
      const lines = [];
      if (plat === 'all' || plat === 'douyin') {
        try {
          const W = await import('./douyin-web.mjs');
          const dl = await W.douyinDmList();
          if (dl?.ok) {
            lines.push(`📱 抖音实时私信列表（共 ${dl.count} 个，前 8 位）：`);
            for (const c of (dl.list || []).slice(0, 8)) {
              const idInfo = ID.resolveIdentity({ platform: 'douyin', name: c.name });
              lines.push(`· target="${c.name}" ${idInfo.label}｜${c.time || ''}${c.unread ? ' [未读]' : ''}｜预览：${c.desc || '（无预览）'}`);
            }
          } else {
            lines.push(`📱 抖音实时刷新失败：${dl?.error || '未连上浏览器'}`);
          }
        } catch (e) { lines.push(`📱 抖音实时刷新异常：${String(e?.message || e).slice(0, 100)}`); }
      }
      if (plat === 'all' || plat === 'bili') {
        const b = res.bili;
        lines.push(`📱 B站私信刷新：${b?.ok ? `正常（新增 ${b.fresh || 0} 条）` : `失败（${b?.error || ''}）`}`);
      }
      lines.push('（注意：严格按上面的 target 精确名称与身份标签认人，只有标 [主人] 的才是主人；要看完整聊天调 phone(action="read")，要回复调 phone(action="reply")。）');
      return lines.join('\n');
    }
    if (action === 'read') {
      const plat = String(args?.platform || 'douyin').trim().toLowerCase();
      const target = String(args?.target || args?.uid || '').trim();
      if (!target) return 'read 需要填 target（对方精确抖音昵称或 B站 uid）。先调 phone(action="refresh") 看精确 target。';
      const ID = await import('./identity.mjs');
      if (plat === 'douyin') {
        try {
          const W = await import('./douyin-web.mjs');
          const rd = await W.douyinDmRead(target, { limit: Math.min(20, limit) });
          if (!rd?.ok) return `读取抖音会话失败：${rd?.error || '未知原因'}`;
          const idInfo = ID.resolveIdentity({ platform: 'douyin', name: rd.name || target });
          const body = (rd.list || []).map((m) => `  ${m.fromMe ? '我' : (rd.name || target)}：${m.text}${m.time ? `（${m.time}）` : ''}`).join('\n');
          return `📱 抖音会话核验：target="${rd.name || target}" ${idInfo.label}\n${body || '（暂无文字消息）'}`;
        } catch (e) { return `读取抖音会话异常：${String(e?.message || e).slice(0, 120)}`; }
      }
      return `当前 read 支持 platform="douyin"（B站消息可直接看 phone(action="open", kind="dm")）。`;
    }
    if (action === 'reply') {
      const plat = String(args?.platform || '').trim().toLowerCase();
      const target = String(args?.target || args?.uid || '').trim();
      const replyText = String(args?.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (!plat || !target || replyText.length < 1) return '回私信要给全 platform（bili/douyin/qq）、target（对方 uid 或精确昵称）和 text。';
      try {
        const { biliDmSend, douyinDmSend } = await import('./dms.mjs');
        const FR = await import('./friends.mjs');
        const ID = await import('./identity.mjs');
        const idInfo = ID.resolveIdentity({ platform: plat, uid: /^\d+$/.test(target) ? target : '', name: target });
        let sent = { ok: false, error: '不支持的平台' };
        if (plat === 'bili') sent = await biliDmSend(target, replyText);
        else if (plat === 'douyin') sent = await douyinDmSend(0, target, replyText, '');
        else if (plat === 'qq') {
          const ok = await dmSend(target, replyText);
          sent = { ok: Boolean(ok), error: ok ? '' : 'QQ 发送失败' };
        }
        if (!sent?.ok) return `回 ${plat} 私信没发出去（target=${target} ${idInfo.label}）：${sent?.error || '未知原因'}`;
        // 发送成功后把信箱里这条私信标成「回过了」（名字 / uid / 会话名三样都认，
        // 2026-12-06 踩过：信箱里存的是 uid，她按昵称回，精确比对漏了，红点挂着不走）
        try {
          const keys = new Set([target, String(sent?.target || ''), String(sent?.uid || ''), String(idInfo?.accountId || '')]
            .map((s) => String(s ?? '').trim()).filter(Boolean));
          const hitIds = MB.list({ kind: 'dm', unseen: true, limit: 100 })
            .filter((x) => {
              if (String(x.meta?.platform || '') !== plat) return false;
              const alias = [
                String(x.meta?.name || ''),
                String(x.meta?.uid || ''),
                String(x.from || '').replace(/^(B站|抖音|贴吧)[·\s]*/, ''),
              ].map((s) => s.trim()).filter(Boolean);
              return alias.some((a) => {
                if (keys.has(a)) return true;
                try {
                  const r = ID.resolveIdentity({ platform: plat, uid: /^\d+$/.test(a) ? a : '', name: /^\d+$/.test(a) ? '' : a });
                  return Boolean(r && keys.has(String(r.accountId || '')));
                } catch { return false; }
              });
            })
            .map((x) => x.id);
          if (hitIds.length) MB.markReplied(hitIds);
        } catch {}
        try { FR.noteInteraction({ name: target, uid: /^\d+$/.test(target) ? target : '', platform: plat, topic: replyText.slice(0, 30), affinityDelta: 1 }); } catch {}
        try {
          await withWrite((w) => {
            note(w, { kind: 'sent', channelId: `${plat}:${target}`, who: target, text: replyText, title: '翻手机后主动回私信' });
          }, 'phone-reply');
        } catch {}
        // 2026-12-06 她认错过人：回执里必须带上会话抬头和对方原话，让她下次有据可查，不许瞎猜
        const near = plat === 'douyin'
          ? `\n（核对：会话抬头「${sent.header || sent.target || target}」；他最后说的是「${sent.lastInbound || '（没读到，这个会话可能只有我发的）'}」${sent.lastMine ? `；我上一条是「${String(sent.lastMine).slice(0, 60)}」` : ''}）`
          : '';
        return `✅ 已真实发送（${plat} → target="${sent.target || target}" ${idInfo.label}）：「${replyText.slice(0, 80)}」${near}`;
      } catch (e) {
        return `回私信出错：${String(e?.message || e).slice(0, 120)}`;
      }
    }
    if (action === 'approve' || action === 'reject') {
      const flag = String(args?.flag || '').trim();
      if (!flag) return '要处理哪一条？把那条门铃的 flag 给我。';
      const QQ = await import('./onebot.mjs');
      const r = await QQ.setFriendRequest(flag, action === 'approve');
      if (r?.status === 'ok' || r?.retcode === 0) return action === 'approve' ? '加上了，从今天起这人是我朋友。' : '没加。';
      return `没弄成：${r?.message || r?.wording || r?.status || '不知道为啥'}`;
    }
    if (action === 'clear') {
      const xs = MB.list({ kind, unseen: true, limit: 200 });
      const n = MB.markSeen(xs.map((x) => x.id));
      return `标了 ${n} 条读过。`;
    }
    const wantAll = action === 'history' || action === 'all' || Boolean(args?.all);
    let showingHistory = wantAll;
    let xs = MB.list({ kind, unseen: !wantAll, limit }).slice().reverse();
    if (!xs.length && !wantAll) {
      xs = MB.list({ kind, unseen: false, limit: Math.min(limit, 5) }).slice().reverse();
      showingHistory = true;
    }
    if (!xs.length) return kind ? `兜里没有${kind === 'friend' ? '门铃' : kind === 'dm' ? '私信' : kind === 'reply' ? '@我' : '这条线'}。` : '兜里空的。';
    // 2026-12-06 主人理清的反馈链：看手机 → 收到 → 回了 → 才算已读。
    // 要回的那几类（私信/评论/@我/门铃）看了只记「看过」，回完由回复那一步清；
    // 点赞、作品动静这种不用回的，看了就算处理完。
    const NEED_REPLY = new Set(['dm', 'comment', 'reply', 'friend']);
    let lookedLater = 0;
    let handledLater = 0;
    if (!showingHistory) {
      const toReply = xs.filter((x) => NEED_REPLY.has(x.kind)).map((x) => x.id);
      const toDone = xs.filter((x) => !NEED_REPLY.has(x.kind)).map((x) => x.id);
      if (toReply.length) lookedLater = MB.markRead(toReply);
      if (toDone.length) handledLater = MB.markSeen(toDone);
    }
    const remain = MB.counts();
    const TAG = { friend: '门铃', dm: '私信', comment: '评论', reply: '有人@我', like: '新关注/新赞', other: '作品动静', job: '锅' };
    let FR = null;
    let ID = null;
    try { FR = await import('./friends.mjs'); } catch {}
    try { ID = await import('./identity.mjs'); } catch {}
    const lines = xs.map((x) => {
      const t = new Date(Number(x.at) || Date.now()).toLocaleString('zh-CN', { hour12: false });
      const tag = TAG[x.kind] ?? x.kind;
      const hints = [];
      if (x.meta?.flag) hints.push(`flag ${x.meta.flag}`);
      if (x.meta?.platform === 'bili' && x.meta?.uid) hints.push(`B站uid ${x.meta.uid}`);
      if (x.meta?.platform === 'douyin' && x.meta?.name) hints.push(`抖音target="${x.meta.name}"`);
      // 2026-12-06 她把陌生人当主人回错过：会话名是纯数字时，那是 id 不是人名
      if (x.kind === 'dm' && /^\d{6,}$/.test(String(x.meta?.name || ''))) hints.push('这个"名字"是数字id不是昵称，别猜是谁');
      if (x.meta?.alias) hints.push(`头像认出来是「${x.meta.alias}」`);
      if (x.meta?.platform === 'tieba' && x.meta?.tid) hints.push(`贴吧tid ${x.meta.tid}`);
      const idLbl = ID && x.meta?.platform ? ID.resolveIdentity({ platform: x.meta.platform, uid: x.meta?.uid || '', name: x.meta?.name || x.from }).label : '';
      const badge = FR ? FR.friendBadge(FR.lookupFriend(x.meta?.uid || x.meta?.name || x.from, x.meta?.platform || '')) : '';
      const extra = hints.length ? `（${hints.join('，')}）` : '';
      return `· ${t} ${tag}｜${x.from}${idLbl ? ' ' + idLbl : ''}${badge ? ' ' + badge : ''}：${x.text}${extra}`;
    });
    const head = showingHistory
      ? `兜里没有未读，翻了最近 ${xs.length} 条旧记录：\n`
      : `掏出来看了眼手机，新消息 ${xs.length} 条：\n`;
    const bits = [];
    if (lookedLater) bits.push(`看了 ${lookedLater} 条要回的（还没回，回过之后红点自己消）`);
    if (handledLater) bits.push(`${handledLater} 条不用回的算处理完了`);
    const tail = showingHistory
      ? (remain.total > 0 ? `\n（兜里还有 ${remain.total} 条没处理）` : '')
      : (bits.length
        ? `\n（${bits.join('；')}${remain.total > 0 ? `；兜里还有 ${remain.total} 条没处理` : '，红点清完了'}）`
        : (remain.total > 0 ? `\n（兜里还有 ${remain.total} 条没处理）` : ''));
    // 2026-12-06：私信最容易认错人。没读过会话就别猜谁是对方、他到底说了什么。
    const dmN = xs.filter((x) => x.kind === 'dm').length;
    const tip = dmN ? `\n（有 ${dmN} 条私信：回之前先 phone(action="read", platform=…, target=…) 看会话抬头和对方原话；read 里写着"我"的才是我说的，别把预览或者我自己发的话当成对方说的。）` : '';
    return head + lines.join('\n') + tail + tip;
  }
  if (name === 'tieba') {
    // 2026-11-30：贴吧扒进运行时（不再经插件 MCP）。
    const TB = await import('./tieba.mjs');
    const action = String(args?.action || '').trim().toLowerCase();
    if (action === 'whoami') {
      const r = await TB.tiebaState();
      if (!r.ok) return `没连上：${r.error}`;
      const cd = r.cooldown?.active ? `\n风控熔断里，还有 ${r.cooldown.minutes} 分钟（${r.cooldown.reason || '上次撞了百度安全验证'}）` : '';
      return `贴吧登录${r.loggedIn ? '还在' : '掉了（要重新贴 BDUSS）'}${cd}`;
    }
    if (action === 'cooldown' || action === 'unblock') {
      const c = await TB.tiebaCooldown();
      if (!c.ok) return `没读到：${c.error}`;
      if (action === 'unblock') {
        const r2 = await TB.tiebaClearCooldown();
        return r2.ok ? '熔断解了（真过完验证再用，不然还会撞）' : `没解开：${r2.error}`;
      }
      if (!c.active) return `没在熔断里，两次请求之间隔 ${c.gapMs ?? '?'} 毫秒`;
      return `熔断里：还剩 ${c.minutes} 分钟（${c.reason || '百度安全验证'}）`;
    }
    if (action === 'list') {
      const r = await TB.tiebaList(args?.kw, { pages: args?.pages });
      if (!r.ok) return `没看成：${r.error}`;
      return `【${r.kw}吧】${r.threads.length} 条：\n` + r.threads.slice(0, 30).map((x, i) => `${i + 1}. ${x.title}（tid ${x.tid}，${x.reply || 0} 回复）`).join('\n');
    }
    if (action === 'thread') {
      const r = await TB.tiebaThread(args?.tid, { limit: args?.limit });
      if (!r.ok) return `没读成：${r.error}`;
      return `《${r.title || '（标题没拿到）'}》tid ${r.tid}，读到 ${r.count} 层：\n` + r.floors.map((f) => `${f.floor}楼（赞${f.likes}·回${f.replies}）：${f.text}`).join('\n');
    }
    if (action === 'reply') {
      const r = await TB.tiebaReply(args?.kw, args?.tid, args?.content);
      return r.ok ? `回了：${r.said}` : `没回成：${r.error}`;
    }
    if (action === 'sign') {
      const r = await TB.tiebaSign(args?.kw);
      if (!r.ok) return `签到没成：${r.error}`;
      return r.all ? `签了：${r.note}` : `${r.kw}吧签到了${r.note ? '（' + r.note + '）' : ''}`;
    }
    if (action === 'follow') {
      const r = await TB.tiebaFollow(args?.kw);
      return r.ok ? `关注了 ${r.kw}吧` : `关注没成：${r.error}`;
    }
    if (action === 'followed') {
      const r = await TB.tiebaFollowed();
      if (!r.ok) return `没拿到：${r.error}`;
      return `我关注了 ${r.count} 个吧：` + (r.forums || []).join('、');
    }
    return 'action 要给：list / thread / reply / sign / follow / followed / whoami';
  }
  if (name === 'meme') {
    // 2026-11-30：梗库扒进运行时（本地 sqlite，只读）。
    const M = await import('./meme.mjs');
    const action = String(args?.action || 'search').trim().toLowerCase();
    if (action === 'search') {
      const r = M.memeSearch(args?.query, { limit: args?.limit });
      if (!r.ok) return `没查成：${r.error}`;
      if (!r.count) return `库里没找到「${r.query}」，换个说法或者用 explain 再试`;
      return r.list.map((x) => `【${x.title}】${x.tags ? '（' + x.tags + '）' : ''}\n${x.summary}`).join('\n\n');
    }
    if (action === 'explain') {
      const r = M.memeExplain(args?.query || args?.title);
      if (!r.ok) {
        const near = (r.near || []).map((x) => x.title).join('、');
        return `没讲成：${r.error}${near ? `（像的：${near}）` : ''}`;
      }
      return `【${r.title}】${r.tags ? '（' + r.tags + '）' : ''}\n来源：${r.origin || '（没写）'}\n用法：${r.usage || '（没写）'}\n说的是：${r.explain}`;
    }
    if (action === 'random') {
      const r = M.memeRandom(args?.limit || 1);
      if (!r.ok) return `没翻成：${r.error}`;
      return r.list.map((x) => `【${x.title}】${x.summary}`).join('\n\n');
    }
    return 'action 要给：search / explain / random';
  }
  if (name === 'focus_topic') {
      const F = await import('./follow.mjs');
      const st = loadState();
      const t = String(a.topic || '').trim();
      // 2026-11-28：以前 topic 空着就当成「放掉」——传错参数会静默丢掉正在盯的事。
      // 要放掉必须明说 clear:true。
      if (t === '') {
        if (a.clear === true) { st.focus = null; saveState(st); return '放掉了，这几天不盯了'; }
        return '要盯什么？topic 说一句（想放掉就传 clear:true）';
      }
      F.focusTopic(st, t, { days: Number(a.days) > 0 ? Number(a.days) : 3 });
      saveState(st);
      return '盯住了：' + t.slice(0, 40) + '（' + (Number(a.days) > 0 ? Number(a.days) : 3) + ' 天）';
    }
    if (name === 'desk') {
      const D = await import('./desk.mjs');
      const P = await import('./permit.mjs');
      const action = String(a.action || 'quick').trim();
      const what = String(a.what || '').trim() || action;
      const mutating = ['click', 'type', 'key', 'scroll', 'focus'].includes(action);
      if (mutating) {
        const gate = P.needDesk({ what });
        if (!gate.ok) {
          // 授权那句话要真送到他手机上，不然她卡在这儿等
          if (gate.ask) { try { await sayToMaster(gate.ask); } catch {} }
          return gate.ask;
        }
      }
      if (action === 'quick') {
        const r = await D.quickLook();
        return r.ok ? `${r.text}（${r.ms}ms）` : (/窗口/.test(String(r.error)) ? String(r.error) : '没看清：' + String(r.error).slice(0, 120));
      }
      if (action === 'look') {
        const r = await D.look({ depth: 3, max: 60 });
        if (!r.ok) return '没读出来：' + String(r.error).slice(0, 120);
        if (!r.rows.length) return `前台是「${r.title}」，但里面没有能按名字点的控件（是不是浏览器/Electron？那种走 CDP 更准）`;
        return `前台「${r.title}」里能点的（${r.rows.length} 个）：\n` + r.rows.slice(0, 30).map((x) => `- ${x.n}（${x.t}）`).join('\n');
      }
      if (action === 'find') {
        const r = await D.find(String(a.name || ''));
        if (!r.ok) return '没找成：' + String(r.error).slice(0, 120);
        if (!r.hits.length) return `没找到「${a.name}」，这一窗 ${r.total} 个控件`;
        return r.hits.slice(0, 8).map((x) => `- ${x.n}（${x.t}）在 ${x.x},${x.y} ${x.w}x${x.h}`).join('\n');
      }
      if (action === 'click') {
        const r = a.name ? await D.clickName(String(a.name)) : await D.clickAtPoint(Number(a.x), Number(a.y));
        return r.ok ? `点了：${r.clicked ?? `${a.x},${a.y}`}` : '没点上：' + String(r.error).slice(0, 140);
      }
      if (action === 'type') {
        const r = await D.typeText(String(a.text ?? ''));
        return r.ok ? `打进去了 ${r.chars} 个字` : '没打进去：' + String(r.error).slice(0, 140);
      }
      if (action === 'key') {
        const r = await D.sendKey(a.keys);
        return r.ok ? `按了：${(r.keys || []).join('+')}` : '没按上：' + String(r.error).slice(0, 140);
      }
      if (action === 'scroll') {
        const r = await D.scroll(Number(a.dy ?? -600));
        return r.ok ? '滚了' : '没滚成：' + String(r.error).slice(0, 140);
      }
      if (action === 'focus') {
        const r = await D.focusWindow(String(a.title || a.name || ''));
        return r.ok ? `提到前面了：${r.title}` : String(r.error).slice(0, 140);
      }
      return 'desk 的动作只有 quick/look/find/click/type/key/scroll/focus';
    }

    if (name === 'hands') {
      const mod = await import(new URL('./vendor/hands.js', import.meta.url).href);
      const action = String(a.action || '').trim();
      const what = String(a.what || '').trim();
      if (!what) return '先想清楚这一下要干什么（what 必填）';
      // 真要动鼠标键盘之前先问一句（2026-11-29）：他有「可以」的额度才动
      if (['click', 'double_click', 'type', 'key', 'scroll'].includes(action)) {
        const __P = await import('./permit.mjs');
        const __gate = __P.needDesk({ what });
        if (!__gate.ok) {
          if (__gate.ask) { try { await sayToMaster(__gate.ask); } catch {} }
          return __gate.ask;
        }
      }
      const args = {};
      // MCP 那边叫 windowTitle；我这边给模型的口子叫 window，好写一点
      if (a.window) args.windowTitle = String(a.window);
      if (Number.isFinite(Number(a.x))) args.x = Number(a.x);
      if (Number.isFinite(Number(a.y))) args.y = Number(a.y);
      if (a.text) args.text = String(a.text);
      if (Array.isArray(a.keys)) args.keys = a.keys.map(String);
      if (Number.isFinite(Number(a.deltaY))) args.deltaY = Number(a.deltaY);
      if (a.elementId) args.elementId = String(a.elementId);
      const r = await mod.hands(action, args, what);
      if (r && r.ok === false) return '没做成：' + String(r.error || r.reason || '被拦下了').slice(0, 200);
      const body = typeof r === 'string' ? r : String(r?.text ?? r?.detail ?? '');
      if (action === 'windows') {
        // 回来的是 MCP 的 JSON：只挑「有标题的可见窗口」，压成 - 标题（进程）
        try {
          const j = JSON.parse(body);
          const list = (j.windows || []).filter((w) => String(w.name || '').trim() !== '' && w.boundingBox && w.boundingBox.width > 20);
          if (list.length === 0) return '有窗口，但都没标题（可能都最小化了）';
          return list.slice(0, 14).map((w) => '- ' + String(w.name).slice(0, 60) + '（' + (w.processId ?? '') + '）').join('\n');
        } catch { return body.slice(0, 1500); }
      }
      if (action === 'look') {
        // UIA 树：只挑有文字的控件，压成一行行
        try {
          const j = JSON.parse(body);
          const names = [];
          const walk = (n, d) => {
            if (!n || d > 6 || names.length >= 40) return;
            const nm = String(n.name || '').trim();
            if (nm !== '' && nm.length <= 40) names.push(nm);
            for (const c of n.children || []) walk(c, d + 1);
          };
          walk(j.tree ?? j, 0);
          const uniq = [...new Set(names)];
          if (uniq.length > 2) return '窗口里能看见：' + uniq.slice(0, 24).join(' / ');
          // Electron/画布型窗口 UIA 读不出字：退一步读屏上的文字
          try {
            const ocr = await mod.hands('ocr', { windowTitle: args.windowTitle }, what);
            let txt = String(ocr?.text ?? '');
            try { const j2 = JSON.parse(txt); if (typeof j2?.text === 'string') txt = j2.text; } catch { /* 不是 JSON 就直接用 */ }
            txt = txt.replace(/\s+/g, ' ').trim();
            if (txt !== '') return '（这个窗口读不到控件，改成读画面上的字）' + txt.slice(0, 600);
          } catch { /* OCR 也读不出来就算了 */ }
          if (uniq.length === 0) return '窗口开着，但上面没有能读出来的字（可能是图片或刚打开）';
          return '窗口里能看见：' + uniq.slice(0, 24).join(' / ');
        } catch { return body.slice(0, 800); }
      }
      return (body || '做完了').slice(0, 2500);
    }
    if (name === 'sh') {
      const { sh } = await import('./hands.mjs');
      const r = await sh(String(a.cmd || ''));
      if (!r.ok && r.error) return r.error;
      return String(r.text || '（没有输出）').slice(0, 2500);
    }
    if (name === 'fs_list') {
      const { fsList } = await import('./hands.mjs');
      const r = fsList(String(a.dir || ''));
      return r.ok ? String(r.text) : r.error;
    }
    if (name === 'fs_read') {
      const { fsRead } = await import('./hands.mjs');
      const r = fsRead(String(a.file || ''), {
        startLine: Number(a.start_line || 0),
        endLine: Number(a.end_line || 0),
      });
      return r.ok ? String(r.text) : r.error;
    }
    if (name === 'fs_write') {
      const { fsWrite } = await import('./hands.mjs');
      const r = fsWrite(String(a.file || ''), String(a.content ?? ''));
      return r.ok ? String(r.text) : r.error;
    }
    if (name === 'edit_file') {
      const { editFile } = await import('./craft.mjs');
      const r = editFile(String(a.file || ''), { find: a.find, replace: a.replace ?? '', all: !!a.all });
      return r.ok ? String(r.text) : r.error;
    }
    if (name === 'grep') {
      const { grepFiles } = await import('./craft.mjs');
      const r = grepFiles(String(a.pattern || ''), {
        dir: a.dir ? String(a.dir) : undefined,
        include: a.include ? String(a.include) : '',
        max: Number(a.max) || 60,
        ignoreCase: !!a.ignoreCase,
      });
      return r.ok ? String(r.text).slice(0, 3000) : r.error;
    }
    if (name === 'glob') {
      const { globFiles } = await import('./craft.mjs');
      const r = globFiles(String(a.pattern || ''), { dir: a.dir ? String(a.dir) : undefined });
      return r.ok ? String(r.text).slice(0, 2500) : r.error;
    }
    if (name === 'syntax_check') {
      const { checkSyntax } = await import('./craft.mjs');
      const r = await checkSyntax(String(a.file || ''));
      return r.ok ? String(r.text) : r.error;
    }
    if (name === 'dm_someone') {
    const plat = String(args?.platform || 'qq').trim().toLowerCase();
    if (plat === 'bili' || plat === 'douyin') {
      const target = String(args?.uid ?? '').trim();
      const txt = String(args?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (!target || txt.length < 1) return { ok: false, text: `发 ${plat} 私信要填对方 ${plat === 'bili' ? 'uid' : '昵称'} 和要说的话。` };
      try {
        const { biliDmSend, douyinDmSend } = await import('./dms.mjs');
        const FR = await import('./friends.mjs');
        const sent = plat === 'bili' ? await biliDmSend(target, txt) : await douyinDmSend(0, target, txt, '');
        if (!sent?.ok) return { ok: false, text: `没发出去：${sent?.error || '平台没回成功'}` };
        try { FR.noteInteraction({ name: target, uid: /^\d+$/.test(target) ? target : '', platform: plat, topic: txt.slice(0, 30), affinityDelta: 1 }); } catch {}
        return { ok: true, text: `已经发给 ${plat} 的 ${target} 了：「${txt.slice(0, 80)}」` };
      } catch (e) {
        return { ok: false, text: `发 ${plat} 私信出错：${String(e?.message || e).slice(0, 100)}` };
      }
    }
    const cfg = loadConfig();
    const people = recentPeople(db, { now: Date.now() });
    const me = String(cfg?.qq?.selfUin ?? cfg?.selfUin ?? cfg?.identity?.qq?.uin ?? '');
    const friends = (await qqFriendList()).filter((x) => x.uid !== me);
    const friendMap = new Map(friends.map((x) => [x.uid, x]));
    const pool = people.filter((x) => x.uid !== me);
    if (!args || !args.uid) {
      const recentIds = new Set(pool.map((x) => x.uid));
      const onlyFriends = friends.filter((x) => !recentIds.has(x.uid));
      if (pool.length === 0 && onlyFriends.length === 0) return { ok: true, text: '能主动找的人现在没有：除了主人，最近没人跟我私聊过，好友名单也没读到。' };
      const lines = [];
      if (pool.length) {
        lines.push('最近跟我聊过的人：' + pool.slice(0, 8).map((x) => x.uid + '（' + x.count + ' 条，上次 ' + new Date(x.at).toLocaleString('zh-CN', { hour12: false }) + '）').join('；'));
      }
      if (onlyFriends.length) {
        lines.push('QQ 好友（没私聊过也能找）：' + onlyFriends.slice(0, 15).map((x) => x.uid + '（' + (x.remark || x.nickname) + '）').join('；'));
      }
      return { ok: true, text: lines.join('\n') };
    }
    const rawUid = String(args.uid ?? '').trim();
    let uid = rawUid.replace(/\D/g, '');
    let target = null;
    if (/^\d{5,12}$/.test(rawUid)) {
      target = pool.find((x) => x.uid === uid) || friendMap.get(uid) || null;
    } else {
      // 2026-12-01：主人说「去给我姐回一句」，她只能拿到号却翻不到人 —— 允许直接给名字，
      // 我自己去好友名单里对（备注/昵称/名字的包含都算），对上了就用那个号发。
      const q = rawUid.replace(/\s+/g, '');
      const hits = friends.filter((x) => [x.name, x.nickname, x.remark].some((n) => n && n.replace(/\s+/g, '').includes(q)));
      if (hits.length === 1) { target = hits[0]; uid = hits[0].uid; }
      else if (hits.length > 1) return { ok: false, text: '叫这个名字的有好几个：' + hits.map((h) => h.uid + '（' + h.name + '）').join('；') + '，填号我再发。' };
      else if (friends.length) return { ok: false, text: '好友里没有叫「' + rawUid + '」的。能找的有：' + friends.map((h) => h.name + '（' + h.uid + '）').join('；') + '。' };
      else return { ok: false, text: '好友名单这会儿没读到（NapCat 那边没回），我也找不到叫「' + rawUid + '」的人。' };
    }
    if (!target) return { ok: false, text: '这个人不在我的 QQ 好友里，也不在最近聊过的人里，我不主动找陌生人。' };
    const text = String(args.text ?? '').replace(/\s+/g, ' ').trim().slice(0, DM.maxChars);
    if (text.length < 4) return { ok: false, text: '话太短了，我得有话说才发。' };
    const gate = canDm({ lastDmAt: Number(loadState().lastDmAt ?? 0) });
    // 2026-12-02（问题 #69）：「今天找过了/刚找过人」是规矩，不是故障——标软失败，
    // 不然她连着试三次，本子上就多一条「dm_someone 一直不成」的假毛病。
    if (!gate.ok) return { ok: false, soft: true, text: gate.why };
    if (!__dmSender) return { ok: false, text: '现在没连着 QQ，发不出去。' };
    const r = await __dmSender(uid, text);
    if (r?.ok === false) return { ok: false, text: '没发出去：' + String(r?.error ?? '') };
    logDm({ at: Date.now(), uid, text, how: 'tool' });
    const st = loadState();
    st.lastDmAt = Date.now();
    saveState(st);
    return { ok: true, text: '发给他了（' + uid + '）：' + text };
  }
  if (name === 'remember') return toolRemember(db, args);
  if (name === 'learn_concept') return toolLearnConcept(db, args);
  if (name === 'learn_skill') return toolLearnSkill(db, args);

  if (name === 'open_url') {
    const { openUrl } = await import('./webtool.mjs');
    const r = await openUrl(args?.url, { maxChars: Number(args?.max_chars ?? 3500) });
    if (!r.ok) return '打不开：' + r.error;
        // 2026-11-29 他第 1 条：看完东西自己挑 1~2 个概念记进知识记忆（不阻塞这句回话）
        try {
          const __srcName = '读《' + String(r.title || args?.url || '').slice(0, 24) + '》';
          const __body = String(r.text || '');
          if (__body.length > 300) {
            const A = await import('./absorb.mjs');
            if (A.canAbsorb()) {
              void A.absorbFrom(__body, {
                source: __srcName,
                learn: async (it) => {
                  const M = await import('./memory.mjs');
                  await __withWriteDb((wdb) => M.learnConcept(wdb, { ...it, source: __srcName }));
                },
              });
            }
          }
        } catch {}
    return (r.title ? '《' + r.title + '》\n' : '') + r.text;
  }

  if (name === 'self_edit') {
    const E = await import('./selfedit.mjs');
    const act = String(args?.action ?? 'list');
    if (act === 'list') return E.listSections();
    if (act === 'read') return E.readSection(String(args?.section ?? ''));
    if (act === 'set') return E.writeSection(String(args?.section ?? ''), String(args?.text ?? ''), String(args?.why ?? ''));
    return '只认 list / read / set';
  }

  if (name === 'douyin_delete') {
    const { DouyinHttp } = await import(new URL('./vendor/douyin-http.js', import.meta.url).href);
    const { loadConfig } = await import('./config.mjs');
    const http = new DouyinHttp({ getConfig: () => loadConfig().douyin, log: () => {} });
    if (!http.isLoggedIn?.()) return '抖音没登录，删不了';
    if (args?.dry !== false) return '这条是干跑：要走真删就把 dry 设成 false（删了就没了）。';
    const r = await http.request({ path: '/aweme/v1/web/aweme/delete/', params: { aweme_id: String(args?.id ?? '') }, method: 'POST' }).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    const ok = r?.status_code === 0 || r?.status_code === undefined && r?.ok;
    return ok ? '删掉了：' + args?.id : '删不掉（接口没验证过）：' + JSON.stringify(r).slice(0, 200);
  }

  if (name === 'ask_home') {
    const H = await import('./home.mjs');
    const { loadConfig, masterUin } = await import('./config.mjs');
    const MU = masterUin(loadConfig());
    const r = H.askHome({ question: args?.question, options: args?.options });
    if (!r.ok) return r.error;
    if (r.skipped) return r.text;
    if (!__dmSender) return '我这儿没连上发消息的路，问不出去';
    const sent = await __dmSender(MU, r.ask.question);
    return sent?.ok ? `问出去了：「${r.ask.question}」，等他回` : '没发出去，等他来问我';
  }

  if (name === 'bili_upload') {
    const B = await import('./bili-upload.mjs');
    const dry = args?.dry !== false;
    const pre = await B.preupload({ file: args?.file });
    if (!pre?.ok) return '传到B站失败：' + errText(pre, '不知道原因');
    const up = await B.uploadFile({ file: args?.file, auth: pre.auth });
    if (!up?.ok) return '上传没成：' + errText(up, '不知道原因');
    if (dry) return `传上去了（干跑，没提交）：${args?.title}；要真投稿得先问过他`;
    const sub = await B.submitVideo({ title: args?.title, desc: args?.desc ?? '', tid: Number(args?.tid ?? 21), filename: args?.file });
    return sub?.ok ? '投稿交上去了：' + args?.title : '提交失败：' + (sub?.error ?? '不知道原因');
  }

  if (name === 'project') {
    const P = await import('./project.mjs');
    const act = String(args?.action ?? 'list');
    if (act === 'open') {
      const r = P.openProject({ title: args?.title, why: args?.why, steps: args?.steps });
      return r.ok ? r.text : r.error;
    }
    if (act === 'step') {
      const idx = Number(args?.index ?? 0);
      const r = P.stepDone(String(args?.id ?? ''), { index: idx, note: String(args?.note ?? '') });
      if (r.ok) {
        // 这步做完了：run.mjs 因为「挑了几次都没动」挂进问题本的那条也该消了（本子 #6）
        try {
          const N = await import('./books.mjs');
          N.resolveProblemByKey(`project-step:${r.project?.id ?? ''}:${idx}`, {
            fix: `第 ${idx + 1} 步真做完了${args?.note ? '：' + String(args.note).slice(0, 80) : ''}`,
          });
        } catch {}
      }
      return r.ok ? r.text : r.error;
    }
    if (act === 'close') {
      const r = P.closeProject(String(args?.id ?? ''));
      return r.ok ? r.text : r.error;
    }
    return P.projectListText();
  }

  if (name === 'my_stats') {
    const { myStats } = await import('./stats.mjs');
    const r = await myStats();
    return r.ok ? r.text : r.error;
  }

  if (name === 'add_goal') {
      const { addGoal } = await import('./hands.mjs');
      const r = addGoal(db, { topic: String(a.topic || ''), kind: String(a.kind || 'learn'), why: String(a.why || '') });
      if (r.ok && a.topic) {
        try { const ARC = await import('./arc.mjs'); ARC.upsertArc({ title: String(a.topic), progress: String(a.why || '新加的打算'), source: 'goal' }); } catch {}
      }
      return r.ok ? String(r.text) : r.error;
    }
    return '没有这个工具：' + name;
  } catch (e) {
    return '工具出错了：' + String(e?.message || e).slice(0, 160);
  }
}
