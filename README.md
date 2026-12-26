# TokenDeck

**把散落的 AI API Key，收进一个本地保险库。**

TokenDeck 是一个面向 Windows 的本地优先（local-first）API Key 工作台：用 Windows DPAPI 加密保存密钥，真实测活、查询可得的余额，并提供一份核对过来源的免费 API 目录、一个只监听回环地址的 OpenAI 兼容本地网关（可用显式组合路由按顺序故障转移），以及本地用量看板。

> 当前版本：**0.2.0（组合路由版）**。这是一个小型本地工具，尚未经过独立安全审计，也没有签名安装包。可以用 `npm run package` 生成一个未签名的 Windows x64 可执行目录（见下文）。

## 下载（v0.2.0）

[GitHub Release v0.2.0](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.2.0) 提供 `TokenDeck-0.2.0-win32-x64-unsigned.zip`（158,726,973 bytes）。它是**未签名**的 Windows x64 应用目录包；解压到普通用户目录后运行 `TokenDeck.exe`，不是安装器，首次运行可能触发 SmartScreen。SHA-256：`AF4A55A452FEE29518DBFD95FFB9FC9046C269BF34B86416A6D7DCEAC6D98EB4`。完整说明和校验方法见 [v0.2.0 发布说明](docs/RELEASE_NOTES_v0.2.0.md)。[v0.1.0 发布说明](docs/RELEASE_NOTES_v0.1.0.md) 保留为历史记录。

![TokenDeck 总览界面（合成演示数据，不是 Electron 实机截图）](docs/screenshots/overview.png)

截图由构建后的真实前端在无头 Edge 中注入合成演示数据生成；**不包含任何真实 API Key**，也不是 Electron 实机运行截图。其余页面见 [docs/screenshots](docs/screenshots/)。

## 它解决什么

- **密钥工作台**：新增、修改、删除、启用/停用密钥；用 Windows DPAPI 加密后落盘；显示时可一键隐藏（30 秒自动隐藏）并复制。
- **真实测活与余额**：对 OpenAI 兼容端点发送一次很小的真实请求来确认密钥可用；支持的服务商可查询余额，其余明确显示“不支持/未查询”，不伪造数字。
- **免费 API 目录**：内置 11 条来自公开目录快照的服务商/平台条目，可按地区和“无需信用卡”筛选；每条带来源与核对日期，并醒目标注“静态快照、可能过期”。
- **统一调用入口**：本机 OpenAI 兼容网关（默认 `http://127.0.0.1:8787/v1`），提供 `/v1/models` 和 `/v1/chat/completions`（含流式）；只监听 `127.0.0.1`，要求 Bearer 令牌。
- **组合路由**：在界面里把多个密钥/模型排成主用到备用；仅当客户端显式使用 `combo:名称` 时按顺序尝试，记录每段尝试、成功/失败、耗时与 HTTP 状态。普通模型名仍走原来的直连行为。
- **本地用量与余额**：记录经过本地网关的调用、错误、耗时与 token 用量，标出组合调用与切换恢复次数；展示最近余额查询快照。不会向任何服务器同步。

仍不做的能力：云同步、多用户、自动轮换 Key、普通模型名下的自动切 Key、同一候选自动重试、并发负载均衡/对冲请求、合并多个候选的回答、批量导入、自动抓取全量 API 目录、移动端、非 AI API。v0.2.0 只新增**显式组合路由的顺序故障转移**，它不是智能路由。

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
# 输出：release\TokenDeck-win32-x64\TokenDeck.exe（未签名目录，不是安装器）
#       release\TokenDeck-0.2.0-win32-x64-unsigned.zip（可分发 zip）

$env:TOKENDECK_E2E_EXE = (Resolve-Path 'release\TokenDeck-win32-x64\TokenDeck.exe').Path
npm run test:e2e          # 对打包后的 exe 再跑路由/重启/剪贴板/网关 E2E
npm run test:e2e:noargs   # 解压发行 zip 到工作区外，无 CLI 参数启动
```

打包脚本使用 `@electron/packager`（asar、只带运行时所需文件），并用 PowerShell `Compress-Archive` 生成未签名 zip；`release/` 不进入 git。带参数的打包版自动化冒烟仍使用 `--no-sandbox --user-data-dir=...`；`test:e2e:noargs` 则从发行 zip 解压到工作区外的临时目录，不带任何 CLI 参数启动，并通过 `TOKENDECK_DATA_DIR` 使用隔离的临时 userData，不触碰正式 `%APPDATA%\TokenDeck`。

**无参数启动验收（2026-12-26）**：v0.1.0 曾把发行 zip 解压到**工作区之外**的普通目录，清除测试用的 `%APPDATA%\TokenDeck` 后，不带任何启动参数打开主程序，窗口正常显示「总览 · TokenDeck」，并在默认 `%APPDATA%\TokenDeck` 自动创建 `vault.json`、`usage.json`。v0.2.0 重新运行了下方自动化的 `test:e2e:noargs`（解压到工作区外、隔离的临时数据目录）；两次都只覆盖同一台 Windows 机器，尚未在其他电脑、其他 Microsoft 账户或签名安装器中验证。

> **Windows 启动排错**：如果在带有 `Low Mandatory Level` 标签的工作区（例如 DSH 的 workspace-write 目录）里直接运行刚构建出的 exe，进程会继承低完整性级别，可能报 `Lock file can not be created: 拒绝访问 (0x5)`，或在 Electron 启动早期以 `STATUS_BREAKPOINT (0x80000003)` 退出。这是外层沙箱标签，不是 TokenDeck 的代码问题。请把发行 zip 解压或复制到普通用户目录（如下载目录、`%TEMP%`）再运行；可用 `icacls <exe>` 查看标签。参考 [deepseek-harness discussion #9314](https://github.com/deepseek-ai/deepseek-harness/discussions/9314)。

### 验证

```powershell
npm test               # 63 个 Node 单元测试
npm run test:dpapi     # 在真实 Electron 中调用 Windows DPAPI，加密落盘后重开
npm run test:e2e       # 真实 Electron 窗口 + DPAPI + 剪贴板 + 回环网关 + 组合路由 429→备用 + 完整重启
npm run test:e2e:noargs # 解压发行 zip 到工作区外，无 CLI 参数启动并检查窗口与数据初始化
npm run build          # Vite 生产构建
npm run ui:preview     # 无头 Edge + 合成数据重新生成 docs/screenshots/*.png
```

### v0.2.0 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **63 pass / 0 fail**（新增组合路由规范化、候选排序与网关 429→备用切换、流式提交边界、用量尝试轨迹） |
| `npm run test:dpapi` | 通过：Electron `safeStorage` → `dpapi-v1` 保险库 → 重开后解密成功 |
| `npm run verify` | 通过：单元测试、DPAPI 自检和 Vite 生产构建均成功 |
| `npm run test:e2e`（源码版与打包版） | 通过：真实 Electron 窗口经 UI 新增合成密钥 → DPAPI 落盘 → 显示/隐藏 → 复制到剪贴板并读回 → UI 创建组合路由 → 真实 429 后切换备用并记录两次尝试 → 完整重启后密钥、路由、DPAPI 和网关令牌仍在 |
| `npm run test:e2e:noargs` | 通过：把 v0.2.0 发行 zip 解压到工作区外临时目录，无 CLI 参数启动，显示「总览 · TokenDeck」，在隔离的 `TOKENDECK_DATA_DIR` 中创建 `vault.json` / `usage.json` |
| `npm run ui:preview` | 通过：无头 Edge 从生产构建生成 9 张 1440×940 合成数据截图（7 个页面 + 新增密钥/组合路由表单）；不是 Electron 实机截图 |
| `npm run build` | 通过：2251 个模块，CSS 67.41 kB、JS 321.31 kB（gzip 后分别 14.98 kB、98.93 kB） |

本版本的故障转移验收使用**合成密钥与本地模拟上游**，不消耗真实 API 额度。没有在 v0.2.0 重新做真实服务商联网验收；下方 v0.1.0 的 DeepSeek 单次记录保留为历史基线，不代表组合路由已经过多服务商实测。打包仍需带 `--no-sandbox --user-data-dir=...`（自动化隔离环境）；无参数发行 zip 启动由 `test:e2e:noargs` 单独验证。交付物仍未签名，也未在其他电脑或其他 Windows 账户验证。

### v0.1.0 历史基线（2026-12-25 至 2026-12-26，保留当时记录）

下表是 v0.1.0 的原始验证记录，计数、截图数量和“无自动切换”的描述均属于该版本；当前版本见上面的 v0.2.0 记录。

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
- 本轮重新打包的 `release\TokenDeck-0.1.0-win32-x64-unsigned.zip`：**158,702,324 bytes**，SHA-256 `45634A01556322B0E70DAE5D1FAF169708CB2CDCCB0B73983ED39E3A7C4C78B2`。仍未签名；同机、同账户验证，不代表其他电脑或其他服务商已经通过。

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

### 显式组合路由（v0.2.0）

1. 先在“密钥工作台”登记要用到的密钥及模型。每一步是某把已启用密钥上的一个模型；组合不会新增密钥，也不会自动发现模型。
2. 打开“组合路由” → “新增路由”，填写内部名称（如 `daily`），按**主用到备用**的顺序添加候选。可保存后启停、编辑、调序或删除。最多 30 条路由，每条最多 8 个不重复的候选。
3. 启用的组合会以 `combo:名称` 出现在网关的 `/v1/models` 中。把客户端的 `model` 写成 `combo:daily`（完整别名）才会走组合；直接写普通模型名仍是直连，不受组合影响。也可在路由卡片或统一调用入口复制示例。

```powershell
curl.exe http://127.0.0.1:8787/v1/chat/completions `
  -H "Authorization: Bearer td_你的网关令牌" `
  -H "Content-Type: application/json" `
  -d '{"model":"combo:daily","messages":[{"role":"user","content":"你好"}]}'
```

- **按配置顺序尝试**，不会按价格、延迟或任务类型自动选路，不做并行或对冲请求。第一段成功就直接返回；成功会清除该候选的短期冷却。
- **可切换的条件**：连接/读取上游失败，非流式 200 里只有错误而没有 `choices`，或 HTTP `401/403/404/408/409/425/429` 及 `>=500`。其他 HTTP 错误（例如 400 参数错误）立即返回，不继续。已禁用或模型已不存在的候选会先被跳过。
- **不重试同一候选**：一次请求最多沿候选列表向后走一遍。失败的可切换候选在内存中冷却 30 秒，后续请求把冷却中的候选排到未冷却候选后面；若全在冷却，仍按原顺序尝试。退出应用会清空冷却状态。
- **流式边界**：网关会缓冲到上游给出真正的响应内容（例如文本 `delta.content`、工具调用或结束原因）才向客户端提交；提交前出错可切换。提交后的流式错误或中断只会原样/以错误结束，**不会**悄悄重放，因为客户端可能已经收到半段回答。
- **耗时与用量**：耗时包含切换与缓冲，可能大于单次上游调用；客户端仍只看到一次响应。每次路由调用在“用量”里只记一条，可展开查看各候选的模型、耗时、HTTP 状态及错误摘要。成功不保证多个候选的模型能力、价格或回答质量相同，请在配置时自行确认它们可替代。
- **失败返回**：若最终仍失败，保留最后一个失败尝试的 HTTP 响应（若属于上述可切换状态/错误）；网络失败则返回网关生成的 500/502 JSON 错误，尝试轨迹仍写入用量。不会把某把密钥的秘密写进尝试错误。

组合配置保存在同一份本机 `vault.json` 中，随保险库一起持久化；**路由名称、顺序、密钥 ID 与模型名是明文元数据**，只有密钥字段和网关令牌是 DPAPI 密文。从 v0.1.0 升级时既有密钥、网关令牌和用量保留，路由默认从空开始。更完整的变更与边界见 [v0.2.0 发布说明](docs/RELEASE_NOTES_v0.2.0.md)。

## 安全边界（请先读）

- 保险库文件位于 Electron 的 `userData` 目录（`vault.json`；开发运行时是 `.tmp/electron-profile/vault.json`）。密钥字段用 Electron `safeStorage` 的 Windows DPAPI 封装，绑定**当前 Windows 用户**；标签、Base URL、模型名、时间戳以及组合路由的名称、顺序、引用的密钥 ID 和模型名等元数据为明文。
- 这能防止保险库文件被直接拷贝后在别的 Windows 账户/机器上还原密钥；**不能**防御已经以同一 Windows 账户运行的恶意程序、被控制的桌面会话或应用运行期间的内存/剪贴板读取。它是本地密钥管理工具，不是硬件密钥库。
- 网关令牌在磁盘上同样加密；复制给本地客户端后请按本地密码对待。轮换后会立即使旧令牌失效。
- 应用没有账号系统、云同步或产品分析遥测。只有在你触发测活、余额查询、网关转发或点击目录中的外部链接时才会联网。
- 免费额度、价格、地区限制以服务商为准，本项目不保证目录信息的时效性；请勿在公开 issue 中粘贴真实 API Key。

安全问题请按 [SECURITY.md](SECURITY.md) 的方式报告。

## 项目结构

```
src/core/      纯 Node 领域逻辑：providers、directory、security、secret-box、vault、routes、http、connectivity、quota、usage、gateway
src/main/      Electron main：窗口、IPC、保险库与网关生命周期
src/preload/   contextBridge 暴露的 window.tokenDeck
src/renderer/  React 界面（7 个页面 + 共享组件 + 纯 CSS 设计系统）
tests/         63 个 node:test 单元测试
scripts/       DPAPI 自检、真实 Electron E2E、界面预览截图、Electron 启动器、Windows 打包
docs/          界面截图与版本发布说明
```

## 开发

- 架构：Electron 主进程持有保险库与网关；渲染进程只能通过 preload 暴露的受限 `window.tokenDeck` IPC API 访问，不打开 Node 集成、开启上下文隔离与沙箱。
- 依赖：React 19 + Vite 8；测试用 Node 内置 `node:test` 与 `playwright-core`（Electron 自动化/Edge 预览）。
- 目录数据：`src/core/directory.cjs` 中静态保存了来源链接、核对日期与条目；更新目录请直接改该文件并同步更新测试。
- 贡献前请至少运行 `npm run verify`（= `npm test` + `npm run test:dpapi` + `npm run build`）；涉及 UI 的改动再运行 `npm run test:e2e`，涉及启动或打包的改动再运行 `npm run test:e2e:noargs`。
- 发布打包：运行 `npm run package`；需改打包行为时改 `scripts/package.cjs`。当前产物未签名。

## License

[MIT](LICENSE) © 2026 TokenDeck contributors
