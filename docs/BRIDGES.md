# 各平台、模型与桌宠标准桥接入指南 (Bridges)

Cyber-Life Shell 把「大脑/记忆内核」与「外部感官/手脚」彻底解耦，所有外设都通过统一配置或 HTTP/WebSocket 协议接入。

---

## 1. 大模型与视觉桥

编辑根目录 `.credentials.yaml`（也支持直接使用同名系统环境变量或 `.env` 文件）：

```yaml
# 通用 OpenAI 兼容网关（DeepSeek / OpenAI / OpenRouter / 硅基流动 / 本地 Ollama 等）
FISH_LLM_PROVIDER: "openai"
FISH_LLM_BASE: "https://api.deepseek.com/v1"
FISH_LLM_MODEL: "deepseek-chat"
OPENAI_API_KEY: "sk-your-key"
```

- **本地 Ollama 示例**：
  ```yaml
  FISH_LLM_PROVIDER: "openai"
  FISH_LLM_BASE: "http://127.0.0.1:11434/v1"
  FISH_LLM_MODEL: "qwen2.5:14b"
  OPENAI_API_KEY: "ollama"
  ```
- **视觉“眼睛”说明**：`social-eye.mjs` 会自动调用当前配置模型的 `image_url` 多模态能力来识别表情包、评论配图与页面截图。若你的主模型支持视觉（如 `deepseek-v4.1-flash`、`gpt-4o-mini`、`gemini-2.5-flash`、`qwen2.5-vl`），即可开箱自动看图。
- **精细分岗位路由**：如需不同岗位（聊天/思考/判断/看图）使用不同模型，可修改 `fish-runtime/src/roles.mjs`。

---

## 2. 桌宠本体同步桥

身体广播器 `fish-runtime/src/bodycast.mjs` 支持将面板与外部桌面宠物保持「一魂双体」同步（说话气泡、神情动作、睡眠闭眼、摸头/戳脸回传）。

在 `fish-soul-config.json` 中启用：
```json
"pet": {
  "enabled": true,
  "url": "http://127.0.0.1:39555",
  "token": "你的桌宠BearerToken",
  "apiJsonPath": ""
}
```
> 也兼容通过 `apiJsonPath` 或环境变量 `FISHPET_API` 指向桌宠自动生成的 `api.json`（含 `{"url","port","token"}`）。

**外部桌宠只需实现以下极简 HTTP 接口即可双向联动**：
- `GET /`：返回当前桌宠状态 JSON（`shape`, `fps`, `hidden` 等）
- `POST /call/recent_events`：返回用户近期对桌宠的点击/摸头事件数组
- `POST /call/act`（或 `/call/say`）：接收 `{ say, cue, skit, look }` 并驱动桌宠做出对应动作与气泡

---

## 3. QQ (OneBot v11) 桥

兼容任意 OneBot v11 正向 WebSocket 实现（**NapCat**、**Lagrange**、**LLOneBot** 等）。

在 `fish-soul-config.json` 中配置：
```json
"masterQqUin": "你的主人QQ号",
"qq": {
  "enabled": true,
  "wsUrl": "ws://127.0.0.1:3001",
  "accessToken": "你在NapCat里设置的Token（无则留空）",
  "allFriends": true,
  "allGroups": false,
  "groupAllowList": ["允许发言的群号"],
  "callNames": ["你的角色名", "昵称"]
}
```
保存并重启后，`run.mjs` 会自动建立 WebSocket 长连接、支持引用消息原文自动拉取、群聊点名唤醒与防刷屏冷却。

---

## 4. B站与抖音社交桥

### B站桥（纯 HTTP，无需浏览器）
1. 在 `fish-soul-config.json` 中把 `bili.enabled` 设为 `true`，填入 `identity.bili.uid` 和 `identity.bili.name`；
2. 将你的 B站 Web 登录 Cookie 写入 `fish-soul/bili-auth.json`（格式：`{"cookies":{"SESSDATA":"...","bili_jct":"...","DedeUserID":"..."}}`）；
3. 支持看视频、听字幕/音轨、收弹幕语料、回评论（带楼中楼实时防重）、收发私信（含图片/大表情视觉识别）与发动态。

### 抖音桥（本地浏览器 CDP 驱动，防风控）
1. 可选安装 Playwright Core（仅抖音本地浏览器桥需要）：
   ```bash
   npm install playwright-core
   ```
2. 在 `fish-soul-config.json` 中把 `douyin.enabled` 设为 `true`，并填入 `identity.douyin.name`（用于防重识别自己发的楼中楼回复）与 `douyin.masterNick`；
3. 用带远程调试端口的方式启动 Edge/Chrome（`--remote-debugging-port=9222`）并扫码登录抖音网页版，即可自动打通评论读取、视觉截屏看表情包、防重回复、私信读写与图文视频发布。

---

## 5. 通用 HTTP 对话桥（接入 Discord / Telegram / 微信 / 自定义前端）

只要躯壳在运行，任何外部机器人框架只需一条 HTTP 请求即可与这具赛博生命对话（自动共享记忆、情绪、元认知与工具）：

- **发送对话**：`POST http://127.0.0.1:7901/api/chat`
  ```json
  { "text": "你今天在干嘛？" }
  ```
- **读取全套实时生命状态快照**（情绪、精力、电位、记忆统计、今日花费）：
  `GET http://127.0.0.1:7901/api/snapshot`
- **触发外部事件/驱动舞台动作**：
  `POST http://127.0.0.1:7901/api/model`
  ```json
  { "say": "哈喽！", "cue": "开心 歪头" }
  ```
