# TokenDeck

**把散落的 AI API Key，收进一个本地保险库。**

TokenDeck 是一个面向 Windows 的本地优先（local-first）API Key 工作台：用 Windows DPAPI 加密保存密钥，真实测活、查询可得的余额，并提供一份核对过来源的免费 API 目录、一个只监听回环地址的 OpenAI 兼容本地网关，以及本地用量看板。

> 当前版本：**0.1.0（初始开源版）**。这是一个小型本地工具，尚未经过独立安全审计，也没有签名安装包。可以用 `npm run package` 生成一个未签名的 Windows x64 可执行目录（见下文）。

## 下载（v0.1.0）

[GitHub Release v0.1.0](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.1.0) 提供 `TokenDeck-0.1.0-win32-x64-unsigned.zip`（158,709,330 bytes）。它是**未签名**的 Windows x64 应用目录包；解压到普通用户目录后运行 `TokenDeck.exe`，不是安装器，首次运行可能触发 SmartScreen。SHA-256：`3C1D547F4CD02263CF81F042F935464474A578A06128B9129C0FA70669685C75`。完整说明和校验方法见 [v0.1.0 发布说明](docs/RELEASE_NOTES_v0.1.0.md)。

![TokenDeck 总览界面（合成演示数据，不是 Electron 实机截图）](docs/screenshots/overview.png)

截图由构建后的真实前端在无头 Edge 中注入合成演示数据生成；**不包含任何真实 API Key**，也不是 Electron 实机运行截图。其余页面见 [docs/screenshots](docs/screenshots/)。

## 它解决什么

- **密钥工作台**：新增、修改、删除、启用/停用密钥；用 Windows DPAPI 加密后落盘；显示时可一键隐藏（30 秒自动隐藏）并复制。
- **真实测活与余额**：对 OpenAI 兼容端点发送一次很小的真实请求来确认密钥可用；支持的服务商可查询余额，其余明确显示“不支持/未查询”，不伪造数字。
- **免费 API 目录**：内置 11 条来自公开目录快照的服务商/平台条目，可按地区和“无需信用卡”筛选；每条带来源与核对日期，并醒目标注“静态快照、可能过期”。
- **统一调用入口**：本机 OpenAI 兼容网关（默认 `http://127.0.0.1:8787/v1`），提供 `/v1/models` 和 `/v1/chat/completions`（含流式）；只监听 `127.0.0.1`，要求 Bearer 令牌。
- **本地用量与余额**：记录经过本地网关的调用、错误、耗时与 token 用量；展示最近余额查询快照。不会向任何服务器同步。

没有实现、也不在首版范围的能力：云同步、多用户、自动轮换 Key、失败自动切换/重试、批量导入、自动抓取全量 API 目录、移动端、非 AI API。

## 快速开始

环境要求：Windows 10/11（首版仅支持 Windows）、Node.js ≥ 22.12、npm、可访问 npm 与 Electron 下载源。

```powershell
git clone https://github.com/YuanDian-OVO/tokendeck.git
cd tokendeck
npm install
npm run build
npm start
```

`npm start` 会先构建前端，再用工作区里的 Electron 启动桌面窗口。开发运行器会把 Electron 的 user-data-dir 放在 `.tmp/electron-profile`；启动参数里带有 `--no-sandbox` 以兼容受限环境。因此开发时数据不会写到你的正式 AppData 目录。

如果 Electron 的安装后下载因企业代理证书失败，可在当前终端临时设置 `NODE_OPTIONS=--use-system-ca` 后重跑 `node node_modules/electron/install.js`。

### 生成 Windows 可执行目录

```powershell
npm run package
# 输出：release\TokenDeck-win32-x64\TokenDeck.exe（未签名目录，不是安装包）
#       release\TokenDeck-0.1.0-win32-x64-unsigned.zip（可分发 zip）

$env:TOKENDECK_E2E_EXE = (Resolve-Path 'release\TokenDeck-win32-x64\TokenDeck.exe').Path
npm run test:e2e          # 对打包后的 exe 再跑重启/剪贴板/网关 E2E
npm run test:e2e:noargs   # 解压发行 zip 到工作区外，无 CLI 参数启动
```

打包脚本使用 `@electron/packager`（asar、只带运行时所需文件），并用 PowerShell `Compress-Archive` 生成未签名 zip；`release/` 不进入 git。带参数的打包版自动化冒烟仍使用 `--no-sandbox --user-data-dir=...`；`test:e2e:noargs` 则从发行 zip 解压到工作区外的临时目录，不带任何 CLI 参数启动，并通过 `TOKENDECK_DATA_DIR` 使用隔离的临时 userData，不触碰正式 `%APPDATA%\TokenDeck`。

**无参数启动验收（2026-12-26）**：把发行 zip 解压到**工作区之外**的普通目录，清除测试用的 `%APPDATA%\TokenDeck` 后，不带任何启动参数打开主程序，窗口正常显示「总览 · TokenDeck」，并在默认 `%APPDATA%\TokenDeck` 自动创建 `vault.json`、`usage.json`。这是同一台 Windows 机器、全新用户数据的干净解压验收；尚未在其他电脑、其他 Windows 账户或签名安装器中验证。

> **Windows 启动排错**：如果在带有 `Low Mandatory Level` 标签的工作区（例如 DSH 的 workspace-write 目录）里直接运行刚构建出的 exe，进程会继承低完整性级别，可能报 `Lock file can not be created: 拒绝访问 (0x5)`，或在 Electron 启动早期以 `STATUS_BREAKPOINT (0x80000003)` 退出。这是外层沙箱标签，不是 TokenDeck 的代码问题。请把发行 zip 解压或复制到普通用户目录（如下载目录、`%TEMP%`）再运行；可用 `icacls <exe>` 查看标签。参考 [deepseek-harness discussion #9314](https://github.com/deepseek-ai/deepseek-harness/discussions/9314)。

### 验证

```powershell
npm test               # 51 个 Node 单元测试
npm run test:dpapi     # 在真实 Electron 中调用 Windows DPAPI，加密落盘后重开
npm run test:e2e       # 真实 Electron 窗口 + DPAPI + 剪贴板 + 回环网关 + 完整重启
npm run test:e2e:noargs # 解压发行 zip 到工作区外，无 CLI 参数启动并检查窗口与数据初始化
npm run build          # Vite 生产构建
npm run ui:preview     # 无头 Edge + 合成数据重新生成 docs/screenshots/*.png
```

在作者的本机验证记录（2026-12-25 至 2026-12-26，Windows，Node 24.17、Electron 45.8.2）：

| 检查 | 结果 |
| --- | --- |
| `npm test` | 51 pass / 0 fail |
| `npm run test:dpapi` | 通过：DPAPI 加解密与重新打开保险库成功，磁盘文件中没有明文 |
| `npm run test:e2e`（源码版与打包版） | 通过：真实 Electron 窗口中通过 UI 登记合成密钥 → 加密落盘 → 显示/隐藏 → 复制密钥到系统剪贴板并读回一致 → 回环网关 Bearer 鉴权并列出模型 → 完整关闭并以同一 profile 重启 → Key 仍可解密、旧网关令牌仍有效；两次运行的 pageErrors 均为空，原剪贴板内容已恢复 |
| `npm run build` | 通过 |
| `npm run ui:preview` | 通过：7 张 1440×940 截图（6 个页面 + 新增密钥弹窗） |
| `npm run package` → 打包版 `npm run test:e2e` | 通过：生成 `release\TokenDeck-win32-x64\TokenDeck.exe`，并通过同一套 UI → DPAPI 保险库 → 剪贴板 → 回环网关 → 完整重启测试 |
| `npm run test:e2e:noargs`（P2，2026-12-26） | 通过：发行 zip 解压到工作区外临时目录，无 CLI 参数启动，窗口标题「总览 · TokenDeck」，在隔离的 `TOKENDECK_DATA_DIR` 中创建 `vault.json` / `usage.json`；完成后清理临时目录 |
| 无参数启动（P0，2026-12-26） | 通过：发行 zip 解压到工作区外 `%TEMP%`、清理旧测试 userData 后无任何参数启动；主进程命令行只有 exe 路径，窗口标题「总览 · TokenDeck」，默认 `%APPDATA%\TokenDeck` 自动创建 `vault.json` / `usage.json` |
| 真实服务商验收（P1，2026-12-26） | 通过（仅 DeepSeek、单次、同机同账户）：真实测活 HTTP 200；余额接口查询成功（账户金额不公开）；本地网关用 `deepseek-chat` 完成一次真实对话，用量记录为 12 tokens、308 ms |

**尚未验证 / 尚未交付**：签名安装包、其他电脑或其他 Windows 账户上的无参数启动；真实联网验收只覆盖 DeepSeek 的 `deepseek-chat` 一次，Moonshot / SiliconFlow / OpenRouter 的余额接口和其他模型仍只有单元测试或 fixture；目录尚未逐条线上复核。剪贴板由 Electron 的 `clipboard.readText()` 读回验证，未在第三方客户端实际粘贴。自动化测试使用合成密钥与本地模拟上游，不消耗真实额度。

### P1：DeepSeek 真实联网验收（2026-12-26）

在隔离的临时 userData 中，经界面登记一把可撤销的 DeepSeek 测试 Key（不把 Key 写进仓库、文档或截图；临时 profile 已在验收后删除）。

- “测活”：HTTP 200，`status=ok`，`deepseek-chat` 返回有效响应。
- “查余额”：HTTP 200，查询成功；账户余额数值不公开。
- 本地网关：`POST /v1/chat/completions` 返回 200 并收到回复；用量记录 `totalTokens=12`（prompt 11 + completion 1）、`durationMs=308`，随后在用量页面看到这条记录。
- 保险库落盘检查：密钥字段是 `dpapi-v1` 密文封套，文件中没有该 Key 的明文。
- 局限：只验收了这一家服务商、一把 Key、一个模型的一次最小调用；不应把这次结果外推到其他服务商、模型或余额接口的长期可用性。

### P2：自动化回归补强（2026-12-26）

- `npm run test:e2e`（源码版与打包版）现在会：经 UI 新增合成密钥 → 校验 `dpapi-v1` 落盘 → 显示/隐藏 → 点击复制并从系统剪贴板读回一致 → 验证网关 Bearer 鉴权与模型列表 → 完整关闭 Electron，再以同一 profile 重启 → 验证 Key 仍可解密、旧网关令牌仍有效、页面无报错；结束时恢复原剪贴板内容。
- `npm run test:e2e:noargs` 从最新发行 zip 解压到工作区外临时目录，不带 CLI 参数启动打包版，验证窗口标题与隔离 `TOKENDECK_DATA_DIR` 中 `vault.json` / `usage.json` 的初始化。它不替代 P0 的默认 `%APPDATA%` 验收，也不触碰正式用户数据。
- 本轮重新打包的 `release\TokenDeck-0.1.0-win32-x64-unsigned.zip`：**158,709,330 bytes**，SHA-256 `3C1D547F4CD02263CF81F042F935464474A578A06128B9129C0FA70669685C75`。仍未签名；同机、同账户验证，不代表其他电脑或其他服务商已经通过。

## 使用方式

1. 打开应用 → 右上角“新增密钥”。选择预设或“自定义服务商”，填写显示名称、Base URL、API Key 和模型 ID（如 `deepseek-chat`，每行/逗号分隔）。
2. 在“密钥工作台”点击“测活”可验证密钥是否能发起推理（会产生一次很小的真实请求，可能计入服务商用量）；点击“查余额”仅会对支持且有公开接口的服务商发起查询。
3. 在“统一调用入口”复制网关令牌；用 OpenAI 兼容客户端指向 `http://127.0.0.1:8787/v1`，把令牌用作 Bearer。请求中的 `model` 必填，TokenDeck 只会路由到模型列表包含它且已启用的密钥。
4. 免费 API 目录是 **2026-12-25 的静态快照**，不是自动抓取的实时数据；登记前请到服务商官方页面复核额度与规则。

### 本地网关

```powershell
curl.exe http://127.0.0.1:8787/v1/models `
  -H "Authorization: Bearer td_你的网关令牌"
```

```powershell
curl.exe http://127.0.0.1:8787/v1/chat/completions `
  -H "Authorization: Bearer td_你的网关令牌" `
  -H "Content-Type: application/json" `
  -d '{"model":"你的模型ID","messages":[{"role":"user","content":"你好"}]}'
```

`/health` 不需要令牌。网关只绑定 `127.0.0.1`，不提供局域网/公网监听。它不记录提示词/回复正文；用量记录保留最近 200 条，可在界面中清空。

## 安全边界（请先读）

- 保险库文件位于 Electron 的 `userData` 目录（`vault.json`；开发运行时是 `.tmp/electron-profile/vault.json`）。密钥字段用 Electron `safeStorage` 的 Windows DPAPI 封装，绑定**当前 Windows 用户**；标签、Base URL、模型名和时间戳等元数据为明文。
- 这能防止保险库文件被直接拷贝后在别的 Windows 账户/机器上还原密钥；**不能**防御已经以同一 Windows 账户运行的恶意程序、被控制的桌面会话或应用运行期间的内存/剪贴板读取。它是本地密钥管理工具，不是硬件密钥库。
- 网关令牌在磁盘上同样加密；复制给本地客户端后请按本地密码对待。轮换后会立即使旧令牌失效。
- 应用没有账号系统、云同步或产品分析遥测。只有在你触发测活、余额查询、网关转发或点击目录中的外部链接时才会联网。
- 免费额度、价格、地区限制以服务商为准，本项目不保证目录信息的时效性；请勿在公开 issue 中粘贴真实 API Key。

安全问题请按 [SECURITY.md](SECURITY.md) 的方式报告。

## 项目结构

```
src/core/      纯 Node 领域逻辑：providers、directory、security、secret-box、vault、http、connectivity、quota、usage、gateway
src/main/      Electron main：窗口、IPC、保险库与网关生命周期
src/preload/   contextBridge 暴露的 window.tokenDeck
src/renderer/  React 界面（6 个页面 + 共享组件 + 纯 CSS 设计系统）
tests/         51 个 node:test 单元测试
scripts/       DPAPI 自检、真实 Electron E2E、界面预览截图、Electron 启动器、Windows 打包
docs/          界面截图
```

## 开发

- 架构：Electron 主进程持有保险库与网关；渲染进程只能通过 preload 暴露的受限 `window.tokenDeck` IPC API 访问，不打开 Node 集成、开启上下文隔离与沙箱。
- 依赖：React 19 + Vite 8；测试用 Node 内置 `node:test` 与 `playwright-core`（Electron 自动化/Edge 预览）。
- 目录数据：`src/core/directory.cjs` 中静态保存了来源链接、核对日期与条目；更新目录请直接改该文件并同步更新测试。
- 贡献前请至少运行 `npm run verify`（= `npm test` + `npm run test:dpapi` + `npm run build`）；涉及 UI 的改动再运行 `npm run test:e2e`，涉及启动或打包的改动再运行 `npm run test:e2e:noargs`。
- 发布打包：运行 `npm run package`；需改打包行为时改 `scripts/package.cjs`。当前产物未签名。

## License

[MIT](LICENSE) © 2026 TokenDeck contributors
