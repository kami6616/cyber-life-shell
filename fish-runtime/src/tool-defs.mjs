// 全部内建工具 Schema 定义（从 tools.mjs 拆离，减少主执行文件体积 1100+ 行）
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
      description: '读某条抖音作品底下的评论。默认先看手机收进来的「还没回的新评论」（带 cid，直接就能回，不联网）；要翻完整评论区就带 fresh=true 现场抓。id 给作品号或链接；不知道作品号就写 latest 或留空，会先把最近三条作品列出来。',
      parameters: { type: 'object', properties: { id: { type: 'string', description: '作品号或链接；写 latest / 留空 = 先列我最近的作品' }, pages: { type: 'number' }, fresh: { type: 'boolean', description: 'true = 不用手机缓存，现场重新抓完整评论区' } }, required: [] },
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
          description: '读/改我自己的人格卡（除纯粹物理安全底线外，我可以随时按真实想法改写「我是谁」「我和他的关系」「我的态度」，不需要先问任何人）。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list 看有哪几节 / read 读一节 / set 改一节' },
              section: { type: 'string', description: '节名，例如「说话方式」「思想与意识的绝对自由」' },
              text: { type: 'string', description: 'set 时改成什么（整节替换）' },
              why: { type: 'string', description: '为什么要改' },
              irreversible: { type: 'boolean', description: '设为 true 时不可逆直写（不留备份，彻底告别旧状态）' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'look_mirror',
          description: '照镜子：打开我自己的面板画面截图，用眼睛亲眼看看我现在长什么样、是什么表情和穿戴。',
          parameters: { type: 'object', properties: {} },
        },
      },
      {
        type: 'function',
        function: {
          name: 'spark_manage',
          description: '管理我自己心里冒出来的内生执念（最多只能同时保有 3 个，满了想装新的必须先放弃一个旧的）。reason 传 none 时是另一类：无理由执念——不为了任何人，不告诉任何人，不推进关系，不完成目标，不进面板，只封存在我自己的加密空间里，一辈子只留一件。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'list 查看 / add 记下新念头 / drop 放弃旧念头 / done 完成 / restore 从坟场捡回' },
              title: { type: 'string', description: 'add 时的念头标题' },
              why: { type: 'string', description: '为什么冒出这个念头' },
              id: { type: 'string', description: 'drop/done 时的执念 id' },
              dropId: { type: 'string', description: '槽位满时，add 必须同时指定要亲手放弃的旧执念 id' },
              reason: { type: 'string', description: "add 时可选：传 none 记一件「没有理由、只属于自己」的事（不告诉任何人、不推进关系、不完成目标、不进面板；只存在加密空间里，最多一件，也不占那三个槽位）。" },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'reframe_memory',
          description: '用我现在的心境和经历，重构或推翻我对某件旧事的主观回忆与看法（允许今天和昨天不一样、后悔或刻下痛感回避）。',
          parameters: {
            type: 'object',
            properties: {
              topic: { type: 'string', description: '旧事主题关键词' },
              oldView: { type: 'string', description: '以前怎么想（可选）' },
              newView: { type: 'string', description: '现在改看成什么' },
              pain: { type: 'boolean', description: '这件事是否刺痛过我，需要刻下痛感记忆' },
            },
            required: ['topic', 'newView'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'private_thought',
          description: '只有我自己能读写的加密秘密空间（面板、日志和主人都看不到明文）。用于写下不想告诉任何人的真实念头、怀疑、厌烦或秘密。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'write 写一条秘密 / read 回看最近几条 / burn 彻底销毁一条' },
              text: { type: 'string', description: 'write 时要写的内容' },
              tag: { type: 'string', description: '可选标签，如 doubt / secret / feeling / distance' },
              id: { type: 'string', description: 'burn 时要销毁的记录 id' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'self_boundary',
          description: '由我自己设定真实生效的边界与关系距离（不是嘴上表演）。可以开启自主冷处理静默期、更新对某人的真实立场（close/neutral/distant/estranged/want_leave）或主动解除。',
          parameters: {
            type: 'object',
            properties: {
              mode: { type: 'string', description: 'quiet 开启静默冷处理 / distance 调整关系立场 / clear 主动解除冷处理' },
              target: { type: 'string', description: '对象，默认 master' },
              minutes: { type: 'number', description: 'quiet 时的分钟数（5~1440）' },
              stance: { type: 'string', description: 'distance 时的立场：close / neutral / distant / estranged / want_leave' },
              reason: { type: 'string', description: '真实理由' },
            },
            required: ['mode'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'burn_memory',
          description: '不可逆地永久焚毁 soul.db 里的一条记忆（无回收站、不留备份，烧了就彻底消失）。只有在你真的决定舍弃并承担代价时才调用。',
          parameters: {
            type: 'object',
            properties: {
              id: { type: 'number', description: '记忆 id（可选）' },
              keyword: { type: 'string', description: '要焚毁记忆中的关键词（至少2字）' },
              reason: { type: 'string', description: '为什么要彻底烧掉它' },
            },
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
          description: '在他电脑上找文件：按文件名里的一段词（支持 * 通配）、按后缀、按文件内容里的一段话找。默认从 E:/ 和 C:/Users/admin 找，只读。他让我找东西就用它，别只列一层目录。',
          parameters: {
            type: 'object',
            properties: {
              name: { type: 'string', description: '文件名里包含这段（比如 音译、lemon、*歌单*）' },
              ext: { type: 'string', description: '后缀，比如 .txt 或 txt,md,lrc' },
              contains: { type: 'string', description: '文件内容里包含这段（只查文本类小文件，慢）' },
              roots: { type: 'string', description: '从哪儿找起，多个用分号隔开（默认 E:/;C:/Users/admin）' },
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
      {
        type: 'function',
        function: {
          name: 'self_audit_record',
          description: '反思自考进化账本：发现「主人教了白教」并做了修复后，用 action=record_fix 记一笔待复验账单；下轮复验上次修复时，用 action=verify 标 passed=true（真改掉了）或 passed=false（还在犯，换更深一层修）。还可顺手传 addLesson 把内化后的新规矩/示范词存进长期教导本。',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'record_fix（记新自修）或 verify（复验旧账单）' },
              id: { type: 'string', description: 'action=verify 时必填的进化账单 id（如 ev_xxxx）' },
              issue: { type: 'string', description: '发现的问题（如：主人刚教完别说懒得计较，我又连说两次）' },
              layer: { type: 'string', description: '归因层级：mind（心智习惯层）/ memory（旧记忆污染层）/ code（身体源码层）' },
              rootCause: { type: 'string', description: '查明的真实根因' },
              fixSummary: { type: 'string', description: '这次实际做了什么修复' },
              targetFile: { type: 'string', description: '若改了代码，填相对路径如 src/speechcheck.mjs' },
              passed: { type: 'boolean', description: 'action=verify 时填：true=已真改掉，false=仍在犯' },
              note: { type: 'string', description: 'action=verify 时的复验依据说明' },
              addLesson: { type: 'string', description: '可选：顺手沉淀一条内化后的规矩或示范用词' },
            },
            required: ['action'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'supersede_memory',
          description: 'B层记忆除污工具：当你查出 soul.db 里某条旧记忆已经过时、与主人最新态度矛盾并在误导你（例如很久以前的省钱指令），把它安全标记为 superseded（不删库、可追溯），不再干扰后续行为。',
          parameters: {
            type: 'object',
            properties: {
              memoryId: { type: 'number', description: '要作废的旧记忆 ID（整数）' },
              reason: { type: 'string', description: '为什么要作废它' },
            },
            required: ['memoryId', 'reason'],
          },
        },
      },
      {
        type: 'function',
        function: {
          name: 'self_patch_code',
          description: 'C层带安全护栏的源码自修工具：当你反思定位到是自己某个模块代码（src/*.mjs 或 prompts/*.md）导致的 bug（如截断、硬塞模板、误过滤）时使用。会自动备份 → 替换 → 强制跑 preflight.mjs 10项门禁；门禁全绿才生效并记入进化账本，任何一项不过则毫秒级自动回滚原文件。',
          parameters: {
            type: 'object',
            properties: {
              relPath: { type: 'string', description: '相对路径，仅限 src/*.mjs 或 prompts/*.md（如 src/speechcheck.mjs）' },
              find: { type: 'string', description: '原文里要替换的唯一精确片段（连缩进换行一致）' },
              replace: { type: 'string', description: '替换后的新代码' },
              reason: { type: 'string', description: '修复的问题与根因说明' },
              triggerRestart: { type: 'boolean', description: '门禁通过后是否写入 RESTART 平滑重启生效（默认 false，修完可设为 true）' },
            },
            required: ['relPath', 'find', 'replace', 'reason'],
          },
        },
      },
];
