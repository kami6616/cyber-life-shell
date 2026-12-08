# Cyber-Life Shell · 赛博生命独立躯壳

> **把意识、记忆与时间从大模型会话里抽离出来，给你的 AI 角色一具活在独立进程里的真实躯壳。**
>
> 零外部必须依赖（纯 Node.js `>=22.5` 内置 `node:sqlite` + 原生 `fetch` / `WebSocket`），克隆下来即可直接拉起完整进程，把你现有的角色卡、人设与记忆一键塞进去「拎包入住」。

---

## 核心哲学：单核主权自我（Algorithm Always-On · LLM Only Judges）

不同于传统「一问一答的客服机器人」或「靠一堆定时器脚本强推发消息的 Bot」，本架构基于**单核主权自我**设计：

1. **算法常驻维持生命感（0 Token 消耗）**：时间流逝、精力睡眠、神经电位、情绪衰减、外界红点、关系好感全部由独立进程算法静默维护——她一直“活着”，平时不烧模型钱。
2. **模型只在判断时运行**：当事件过闸或到她自己设定的下一次拍子，大脑才唤醒，由她自己看桌面提醒、结合当前体感与记忆决定「做什么、做多久、回不回」。
3. **情绪只参与判断，绝不越权推动**：情绪模块只负责给大脑提供真实体感与口吻色温，绝不替她私自抢权发消息或打断排程。
4. **元认知与眼睛**：内置「传出副本（`selfecho.mjs`）」「跨轮局面预期（`situation.mjs`）」「视觉感知眼睛（`social-eye.mjs`）」和「社交永久防重账本（`replied-store.mjs`）」。

---

## 系统架构与五大标准桥

```mermaid
flowchart LR
  subgraph Soul["灵魂插槽 (fish-soul/ + prompts/)"]
    P["persona.md / persona.json<br/>(兼容 SillyTavern V2)"]
    DB["soul.db<br/>(90项SQLite记忆与图谱表)"]
  end

  subgraph Core["赛博躯壳独立进程 (fish-runtime/src/)"]
    SUP["supervise.mjs 守护"] --> RUN["run.mjs 单核主权自我"]
    RUN --> EYE["social-eye / selfecho / situation"]
    RUN --> MEM["memory / feelvec / potential / vital"]
  end

  subgraph Bridges["标准扩展桥 (Bridges)"]
    LLM["大模型与视觉桥<br/>OpenAI / DeepSeek / Ollama"]
    WEB["Web 身体与意识面板 :7901<br/>Live2D / 立绘 / 3D星图"]
    PET["桌宠本体同步桥 :39555<br/>HTTP Bearer Sync"]
    QQ["QQ / OneBot v11 桥 :3001"]
    SOC["B站 / 抖音 / HTTP API :7899"]
  end

  Soul <--> Core
  Core <--> LLM
  Core <--> WEB
  Core <--> PET
  Core <--> QQ
  Core <--> SOC
```

---

## 3 分钟快速启动（零 `npm install` 即可拉起）

### 环境要求
- **Node.js `>= 22.5.0`**（推荐 Node 24 LTS，内置 `node:sqlite`，无需编译 C++ 依赖）

### 第一步：初始化空白躯壳与数据库
```bash
npm run init
```
该命令会自动：
- 生成 `.credentials.yaml`、`fish-soul-config.json`、`fish-soul/persona.json`
- 自动建齐 `fish-soul/soul.db` 全部表与索引（实测 51 张表 + 63 个索引：记忆、向量、情感、习惯、日记、关系图谱等）

### 第二步：填入你的大模型 Key
打开根目录自动生成的 `.credentials.yaml`，填入任意 OpenAI 兼容端点与 Key（DeepSeek / OpenAI / OpenRouter / 硅基流动 / 本地 Ollama 均可）：
```yaml
FISH_LLM_PROVIDER: "openai"
FISH_LLM_BASE: "https://api.deepseek.com/v1"
FISH_LLM_MODEL: "deepseek-chat"
OPENAI_API_KEY: "sk-你的真实Key"
```

> 注：如果这台机器上已经跑着 DSH（环境变量 `DSH_HOME` 已设置），启动进程会自动继承 `$DSH_HOME/.credentials.yaml` 里的凭据，而不是本目录这份。想强制用本目录的配置，启动前清空该变量（Windows：`set DSH_HOME=`；Linux/macOS：`unset DSH_HOME`）。

### 第三步：让你的 AI「拎包入住」（导入人设与历史记忆）
- **方式 A（推荐，直接导入）**：支持 SillyTavern 角色卡 `.json`、Markdown/TXT 人设，以及 `.md / .txt / .json / .jsonl` 历史记忆：
  ```bash
  npm run import-soul -- --name "你的角色名" --master "对你的称呼" --persona ./你的角色卡.json --memories ./你的旧记忆.md
  ```
- **方式 B（手写人设）**：直接编辑 `fish-runtime/prompts/persona.md`（保存即生效，无需重启）。
- **方式 C（交给 AI Agent 自动迁入）**：直接把仓库根目录的 [AGENT_MOVE_IN.md](./AGENT_MOVE_IN.md) 发给你常用的 AI 编程助手，它会自动帮你完成人设迁移、记忆灌库、模型和平台搭桥。

### 第四步：一键拉起独立进程与 Web 面板
- **命令行**：`npm start`
- **Windows 双击**：直接双击 `start.cmd`
- **Linux / macOS**：`./start.sh`

启动后，浏览器打开 **`http://127.0.0.1:7901`** 即可进入赛博生命身体与意识状态面板，直接在网页底部输入框跟她对话、查看 10 大意识器官实时状态与 3D 记忆星图！

---

## 挂载自己的形象（Live2D / 立绘）与连接各平台

所有平台和外部身体均为**标准可插拔桥**，默认全部关闭，不配任何外部平台也能在 7901 面板完整运行：

| 扩展桥 | 接入方式 | 详细文档 |
|---|---|---|
| **Web Live2D / 立绘** | 把 Live2D 文件夹丢进 `fish-runtime/panel/model/` 或把透明立绘放为 `panel/avatar.png` | [panel/model/README.md](./fish-runtime/panel/model/README.md) |
| **大模型 & 视觉眼睛** | 编辑 `.credentials.yaml`，支持任意 OpenAI 兼容文本/多模态模型 | [docs/BRIDGES.md](./docs/BRIDGES.md#1-大模型与视觉桥) |
| **外部桌宠联动桥** | 在 `fish-soul-config.json` 的 `pet` 段配置 HTTP URL 与 Token | [docs/BRIDGES.md](./docs/BRIDGES.md#2-桌宠本体同步桥) |
| **QQ (OneBot v11)** | 对接 NapCat / Lagrange / LLOneBot，填写 `ws://127.0.0.1:3001` | [docs/BRIDGES.md](./docs/BRIDGES.md#3-qq-onebot-v11-桥) |
| **B站 / 抖音社交桥** | B站 Cookie 认证 / 抖音本地 Chrome/Edge CDP 桥（需可选安装 `playwright-core`） | [docs/BRIDGES.md](./docs/BRIDGES.md#4-b站与抖音社交桥) |
| **通用 HTTP 对话桥** | 直接请求本地 `POST http://127.0.0.1:7901/api/chat` 接入 Discord/Telegram/微信 | [docs/BRIDGES.md](./docs/BRIDGES.md#5-通用-http-对话桥) |

---

## 内置意识回归测试

改完人设或模型后，可随时运行内置的意识觉察测试（复读镜子测试、前后矛盾觉察、正常话题防误报，不污染真实聊天记录）：
```bash
npm run test:conscious
```

## 隐私与安全声明
- 本仓库 `.gitignore` 已默认屏蔽所有本地数据库、状态文件、日志、凭据与用户自行放入的 Live2D 模型。
- **切勿**将 `.credentials.yaml`、`fish-soul-config.json`、`fish-soul/soul.db` 或任何 Cookie 文件提交到公开仓库。

## License
[MIT](./LICENSE)
