# 给 AI Agent 的「拎包入住」接入提示词

如果你想让你的 AI 编程助手（Antigravity / Claude Code / Cursor / Codex 等）帮你把现有的 AI 角色、记忆、模型和聊天平台一键迁入 **Cyber-Life Shell** 这具独立进程躯壳，直接复制下面整段提示词发给它即可：

---

```text
请帮我把当前工作区的 `cyber-life-shell` 空壳项目初始化，把我现有的角色设定、历史记忆、大模型 API 和外部平台桥接入进去，并帮我把独立进程与 Web 面板完整拉起来。

请按以下步骤一步步执行（如果缺少我还没提供的信息，先集中问我一次，再一次性配好）：

1. **检查环境并初始化空壳数据库**：
   - 确认本机 Node.js 版本 >= 22.5.0（支持内置 `node:sqlite`）。
   - 运行 `npm run init`，自动生成 `.credentials.yaml`、`fish-soul-config.json`、`fish-soul/persona.json`，并建齐 `fish-soul/soul.db` 全部表与索引。

2. **配置大模型与视觉桥（`.credentials.yaml`）**：
   - 询问我使用的大模型服务商（Base URL、Model 名称、API Key），填入 `.credentials.yaml`。
   - 用一行最小测试请求验证 API Key 与模型连通性。

3. **灵魂与记忆「拎包入住」**：
   - 询问我角色名字、对我的称呼，以及我手头已有的角色卡（SillyTavern `.json` / `.md` / `.txt`）和旧记忆文件（`.md` / `.txt` / `.json` / `.jsonl`）路径。
   - 调用 `npm run import-soul -- --name "<角色名>" --master "<我的称呼>" --persona "<人设路径>" --memories "<记忆路径>"` 把我的角色和记忆导入 `soul.db` 与 `prompts/persona.md`。
   - 如果我有自己的 Live2D 模型（含 `.model3.json`）或透明背景立绘 PNG，帮我放进 `fish-runtime/panel/model/` 或 `fish-runtime/panel/avatar.png`。

4. **按需对接平台与桌宠桥（`fish-soul-config.json`，参考 `docs/BRIDGES.md`）**：
   - 询问我需要开启哪些桥（均可跳过，之后随时再开）：
     - QQ (OneBot v11)：配置 `masterQqUin`、`qq.enabled`、`qq.wsUrl`、`qq.accessToken`
     - 外部桌宠：配置 `pet.enabled`、`pet.url`、`pet.token`（或 `pet.apiJsonPath`）
     - B站 / 抖音：按 `docs/BRIDGES.md` 配置开关、账号昵称（用于防重回复）与凭据文件；若启用抖音本地浏览器桥，帮我执行 `npm install playwright-core`。

5. **验收并拉起进程**：
   - 运行 `npm run test:conscious` 验证基础对话与复读/矛盾觉察是否正常通过。
   - 帮我运行 `npm start` 启动守护进程 + 身体主进程 + Web 面板，确认 `http://127.0.0.1:7901` 正常返回页面与 `/api/avatar-info`，并告诉我如何在浏览器打开面板与她开始第一次对话。
```
