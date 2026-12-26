# TokenDeck

**把散落的 AI API Key，收进一个本地保险库。**

TokenDeck 是一个面向 Windows 的本地优先（local-first）API Key 工作台：用 Windows DPAPI 加密保存密钥，真实测活、查询可得的余额，并提供核对过来源的免费 API 目录、一个只监听回环地址的 OpenAI 兼容本地网关，以及本地用量看板。网关既可以使用你带入的 Key，也可以使用免登录的公共入口；组合路由会按你排好的顺序自动换线，也可以把一条路由设为默认后用 `model: auto` 调用，并可在换线时本地压短较早的上下文。

> 当前版本：**0.4.0（最低输出预算、空回答换线与冷却可视化）**。这是一个小型本地工具，尚未经过独立安全审计；没有签名安装器，也不是公信代码签名。发行 exe 已用自签名开发证书做 Authenticode 签名（本机手动信任前仍不是受信发布者）。可以用 `npm run package` 生成 Windows x64 可执行目录；带 `TOKENDECK_SIGN_THUMBPRINT` 时签名，否则输出未签名包（见下文）。

## 下载（v0.4.0）

[GitHub Release v0.4.0](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.4.0) 提供 `TokenDeck-0.4.0-win32-x64-self-signed.zip`（158,756,425 bytes）。它是 Windows x64 应用目录包（不是安装器），其中 `TokenDeck.exe` 已由 `CN=TokenDeck Development Code Signing` 自签名开发证书做 Authenticode 签名并带 DigiCert 时间戳；自签证书不在 Windows 公共信任链，首次运行仍可能触发 SmartScreen，其他电脑仍会把它当作未知发布者。解压到普通用户目录后运行 `TokenDeck.exe`。SHA-256：`841CED8DB65F6C838B4F6FF923F88438F4C314C57DA6BD8C6D0BA9500AB58188`。签名者证书指纹（SHA-1）：`A148D4AE0DC0EDCBFF5B96A79EEC8A33227CDB39`，可核对同 Release 的 `TokenDeck-Development-CodeSigning.cer` 或仓库中的 [开发签名证书](docs/TokenDeck-Development-CodeSigning.cer)（SHA-256 `DA959340BF4FE0A2BAE9DC702279E63A83EB850226A3A05985872C5D700BF27C`）。完整说明和校验方法见 [v0.4.0 发布说明](docs/RELEASE_NOTES_v0.4.0.md)。[v0.3.4 发布说明](docs/RELEASE_NOTES_v0.3.4.md)（上一版，完成 `auto` 真实链路验收）、[v0.3.3 发布说明](docs/RELEASE_NOTES_v0.3.3.md)（该版 zip 的窗口与状态接口会误报 0.3.1，已被 v0.3.4 替代）、[v0.3.2 发布说明](docs/RELEASE_NOTES_v0.3.2.md)、[v0.3.1 发布说明](docs/RELEASE_NOTES_v0.3.1.md)、[v0.3.0 发布说明](docs/RELEASE_NOTES_v0.3.0.md)、[v0.2.0 发布说明](docs/RELEASE_NOTES_v0.2.0.md) 与 [v0.1.0 发布说明](docs/RELEASE_NOTES_v0.1.0.md) 保留为历史记录。

![TokenDeck 总览界面（合成演示数据，不是 Electron 实机截图）](docs/screenshots/overview.png)

截图由构建后的真实前端在无头 Edge 中注入合成演示数据生成；**不包含任何真实 API Key**，也不是 Electron 实机运行截图。其余页面见 [docs/screenshots](docs/screenshots/)。

## 它解决什么

- **密钥与免费入口**：一个工作台里登记自己的 API Key，或 AI Horde、OVHcloud AI Endpoints、LLM7.io、Kilo AI Gateway 四个免登录公共入口。内置免费入口的 Key 可留空，直接使用服务商的公共额度；填了自己的 Key 时按自带 Key 处理，用 Windows DPAPI 加密后落盘。私有密钥可新增、修改、删除、启用/停用，显示时可一键隐藏（30 秒自动隐藏）并复制；匿名入口没有可显示或复制的 API Key。Kilo 的免费模型可能记录请求用于训练，不要通过它发送敏感内容。在新增或编辑 Kilo 入口时可以点击“同步 Kilo 免费模型”，从公开目录挑选模型并填回输入框；目录只保留上游标记为免费的对话模型，最多 80 个，不提供额度或永久可用的保证，也不会改动已保存的密钥。
- **真实测活与余额**：对 OpenAI 兼容端点发送一次很小的真实请求来确认密钥可用；支持的服务商可查询余额，其余明确显示“不支持/未查询”，不伪造数字。
- **免费 API 目录**：内置 11 条来自公开目录快照的服务商/平台条目，可按地区和“无需信用卡”筛选；每条带来源与核对日期，并醒目标注“静态快照、可能过期”。
- **统一调用入口**：本机 OpenAI 兼容网关（默认 `http://127.0.0.1:8787/v1`），提供 `/v1/models` 和 `/v1/chat/completions`（含流式）；只监听 `127.0.0.1`，要求 Bearer 令牌。
- **组合路由与自动换线**：在界面里把自己的 Key 或免登录入口按优先级排好（第一、第二、第三……）。客户端显式使用 `combo:名称`，或用保留别名 `auto` 调用已设为默认的路由时，网关按顺序尝试，前一个不可用（连接失败、限流、服务错误、明确的上下文超限，或非流式 HTTP 200 但没有可见正文/工具调用）时，立即请求下一个。每段尝试、成功/失败、耗时与 HTTP 状态都会留下记录；普通模型名仍走原来的直连行为。v0.4.0 起路由可设最低输出预算（默认 512，0 为关闭）并显示候选冷却状态。
- **换线时的快速上下文压缩（默认开启）**：切换后、发出备用请求前，只在本机用一次同步抽取把较早的纯文本消息压成摘要，保留近期对话；不额外调用模型、不等待第二次生成。原始会话不会被改写，压缩结果与该次请求的字符数会记录在用量里。它是有损摘要，不保证换模型后能完成原任务；工具调用、多模态消息和过短对话会原样发送。可按路由关闭。
- **本地用量与余额**：记录经过本地网关的调用、错误、耗时与 token 用量，标出组合调用、切换恢复次数以及发生压缩的尝试；展示最近余额查询快照。不会向任何服务器同步。
- **路由诊断**：v0.4.0 起用量可把总耗时拆成上游等待、换线压缩和本地处理，并按候选查看；路由页显示 30 秒冷却倒计时、失败原因，可把冷却候选恢复为优先。设置路由最低输出预算后，会抬升过小的 `max_tokens` / `max_completion_tokens`，避免推理模型的预算被思考消耗后只剩空回答。

仍不做的能力：云同步、多用户、自动轮换 Key、普通模型名下的自动切 Key、同一候选自动重试、并发负载均衡/对冲请求、合并多个候选的回答、批量导入、自动抓取全量 API 目录（Kilo 免费模型可在入口弹窗中手动同步，不是全站自动发现）、移动端、非 AI API。自动换线只发生在**显式 `combo:名称` 或 `auto` 指向的已配置默认路由**中；它不是按任务、价格或速度动态选路的智能路由，也不保证免费公共入口一直可用。上下文压缩是本地抽取式降级，不会调用另一个模型做语义总结，也不会把被省略的内容补回来。最低输出预算只作用于路由请求，只调高过小的输出上限，不保证模型一定返回正文，也不保证免费入口长期可用。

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
# 输出：release\TokenDeck-win32-x64\TokenDeck.exe（目录，不是安装器）
#       release\TokenDeck-0.4.0-win32-x64-unsigned.zip（未设置签名指纹时的可分发 zip）

# 可选：用当前用户证书存储里的代码签名证书做 Authenticode 签名
$env:TOKENDECK_SIGN_THUMBPRINT = '<40 位十六进制证书 SHA-1 指纹>'
npm run package
# 输出：release\TokenDeck-0.4.0-win32-x64-self-signed.zip

$env:TOKENDECK_E2E_EXE = (Resolve-Path 'release\TokenDeck-win32-x64\TokenDeck.exe').Path
npm run test:e2e          # 对打包后的 exe 再跑路由/重启/剪贴板/网关 E2E
npm run test:e2e:noargs   # 解压发行 zip 到工作区外，无 CLI 参数启动
```

打包脚本使用 `@electron/packager`（asar、只带运行时所需文件），并用 PowerShell `Compress-Archive` 生成 zip；`release/` 不进入 git。设置 `TOKENDECK_SIGN_THUMBPRINT` 时，脚本用 Windows `Set-AuthenticodeSignature` 对该 exe 做 SHA-256 Authenticode 签名和 DigiCert 时间戳，再输出带 `self-signed` 后缀的 zip；未设置时仍生成 unsigned zip。`TOKENDECK_SIGN_TIMESTAMP_URL` 可覆盖时间戳地址。v0.4.0 使用的是作者本机 `Cert:\CurrentUser\My` 下的自签名开发证书 `CN=TokenDeck Development Code Signing`（指纹 `A148D4AE0DC0EDCBFF5B96A79EEC8A33227CDB39`，有效期 2026-12-26 至 2028-12-26），只导出公钥证书 [docs/TokenDeck-Development-CodeSigning.cer](docs/TokenDeck-Development-CodeSigning.cer)，私钥不进入仓库。自签名仅证明该 exe 与这份证书对应，**不建立公共信任**；Windows 在使用其信任链验证时仍报告未受信任的根。带参数的打包版自动化冒烟仍使用 `--no-sandbox --user-data-dir=...`；`test:e2e:noargs` 则从发行 zip 解压到工作区外的临时目录，不带任何 CLI 参数启动，并通过 `TOKENDECK_DATA_DIR` 使用隔离的临时 userData，不触碰正式 `%APPDATA%\TokenDeck`。

**无参数启动验收（2026-12-26）**：v0.3.0 的 `test:e2e:noargs` 把最终发行 zip 解压到工作区之外，以隔离的 `TOKENDECK_DATA_DIR` 启动、不带任何 CLI 参数。即使另一份 TokenDeck 正运行，隔离实例仍会显示「总览 · TokenDeck」并创建自己的 `vault.json`、`usage.json`（单实例锁按数据目录隔离）。v0.1.0 的默认 `%APPDATA%\TokenDeck` 手工验收保留为历史记录。验证均只在同一台 Windows 机器、同一 Windows 账户；v0.4.0 zip 内的 exe 为自签名开发证书签名，未在其他电脑验证。

> **Windows 启动排错**：如果在带有 `Low Mandatory Level` 标签的工作区（例如 DSH 的 workspace-write 目录）里直接运行刚构建出的 exe，进程会继承低完整性级别，可能报 `Lock file can not be created: 拒绝访问 (0x5)`，或在 Electron 启动早期以 `STATUS_BREAKPOINT (0x80000003)` 退出。这是外层沙箱标签，不是 TokenDeck 的代码问题。请把发行 zip 解压或复制到普通用户目录（如下载目录、`%TEMP%`）再运行；可用 `icacls <exe>` 查看标签。参考 [deepseek-harness discussion #9314](https://github.com/deepseek-ai/deepseek-harness/discussions/9314)。

### 验证

```powershell
npm test               # 88 个 Node 单元测试
npm run test:dpapi     # 在真实 Electron 中调用 Windows DPAPI，加密落盘后重开
npm run test:e2e       # 真实 Electron 窗口 + DPAPI + 剪贴板 + 回环网关 + 429→备用 + auto 默认路由 + 完整重启
npm run test:e2e:noargs # 解压发行 zip 到工作区外，无 CLI 参数启动并检查窗口与数据初始化
npm run build          # Vite 生产构建
npm run ui:preview     # 无头 Edge + 合成数据重新生成 docs/screenshots/*.png
```

### v0.4.0 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 通过：**88 pass / 0 fail**、Windows DPAPI 自检与 Vite 生产构建（2251 modules） |
| `npm test` | 新增路由最低输出预算、非流式空回答/仅推理内容换线、全候选为空返回 502、冷却快照/手动恢复、耗时拆分与路由字段持久化测试 |
| `npm run test:e2e`（源码版与打包版） | 通过（回归）：真实 Electron 窗口经 UI 新增入口 → DPAPI → 剪贴板 → 组合路由 429 切备用 → `auto` 默认 → 重启后保留。新增最低预算输入、空回答换线和手动恢复尚未纳入 E2E，由单元测试与截图预览覆盖 |
| `npm run test:e2e:noargs` | 通过：v0.4.0 发行 zip 解压到工作区外，无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从 v0.4.0 生产构建生成 10 张合成数据截图，断言输出保底标签、冷却面板及“恢复优先”按钮存在，并检查横向宽度；截图中包含耗时拆分 |
| `npm run package` | 通过：生成自签名目录与 v0.4.0 zip（158,756,425 bytes，SHA-256 如上；此环境设置 `NODE_OPTIONS=--use-system-ca`、`TOKENDECK_SIGN_THUMBPRINT`）。`Get-AuthenticodeSignature` 的签名者为 `CN=TokenDeck Development Code Signing`（指纹 `A148D4AE...DB39`），带 DigiCert 时间戳；`Status=UnknownError` 仅因自签名根不在系统信任链。随后 `npm run test:e2e:noargs` 对这份签名 zip 解压并启动通过 |
| 代码签名核对 | 通过（自签名范围）：最终发行 zip 内的 `TokenDeck.exe` 有 Authenticode 签名和有效时间戳，签名证书与 [开发签名证书](docs/TokenDeck-Development-CodeSigning.cer) 一致；未将任何自签名根导入系统信任存储，未取得公共 CA 证书，因此对其他用户仍不是受信发布者 |

本版自动化使用本地模拟上游和合成数据，没有重新采样真实服务商。v0.3.4 的真实 `auto` 请求与 429 换线验收见下；v0.4.0 不改变上游协议与 DPAPI 格式，但新增字段与边界仍需按上方确认。完整说明见 [v0.4.0 发布说明](docs/RELEASE_NOTES_v0.4.0.md)。本次签名只覆盖 `TokenDeck.exe` 的 Authenticode；不是签名安装器，也没有证书公信链。

### v0.3.4 历史验证记录（2026-12-26，保留当时记录）

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 通过：**82 pass / 0 fail**、Windows DPAPI 自检与 Vite 生产构建（2251 modules） |
| `npm run test:e2e`（打包版） | 通过：打包版 E2E 断言应用与网关版本均为 `package.json` 的 `0.3.4`；同时覆盖 UI 新增入口 → DPAPI → 剪贴板 → 本地 429 切备用 → `auto` 默认 → 重启后保留 |
| `npm run test:e2e:noargs` | 通过：v0.3.4 发行 zip 解压到工作区外，无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从 v0.3.4 生产构建生成 10 张合成数据截图，未发现新的布局溢出 |
| `npm run package` | 通过：生成未签名目录与 v0.3.4 zip（158,743,476 bytes，SHA-256 如上）；此环境设置 `NODE_OPTIONS=--use-system-ca` |
| 隔离保险库真实链路验收 | v0.3.4 发行包以真实密钥的隔离副本依次发出 6 个 `model: auto` 请求，**6/6 返回有效正文**（含中文与两个流式请求，约 1.35–5.55 s）；隔离副本中加一个确定返回 429 的首候选后，实际备用 Kilo 返回 HTTP 200；用量记录换线后的压缩为 6,182 → 2,849 字符（约 -54%），客户端总耗时约 1.237 s。正式保险库与用量未变 |

真实链路验收使用本机已有的 API 入口，6 次 `auto` 都经第一个候选 Kilo 返回。测试时第一个候选的免费模型把思维链也算在输出预算里：只给 32–96 token 时有 5 次正文为空；给 512 / 768 后全部有效，所以接入会思考的免费模型时应保留合理输出预算。429 换线测试中的首候选是本地确定性模拟，第二跳是实际网络请求；这不构成对免费入口长期可用性的保证。本版本身的改动仅修复打包版本显示与自动化版本断言，不改变路由、压缩、保险库格式或上游协议。

### v0.3.3 历史验证记录（2026-12-26，保留当时记录）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **82 pass / 0 fail**，新增 `auto` 保留名与默认路由持久化，以及默认路由缺失、停用、无候选、切换默认路由时的行为测试 |
| `npm run verify` | 通过：82 个单元测试、Windows DPAPI 自检与 Vite 生产构建（2251 modules；CSS 70.07 kB、JS 331.21 kB，gzip 后 15.49 kB、101.99 kB） |
| `npm run test:e2e`（源码版与打包版） | 通过：真实 Electron 窗口经 UI 新增入口 → DPAPI → 显示/隐藏/剪贴板 → 组合路由 429→备用 → 设为 `auto` 默认 → `model:auto` 走默认路由 → 完整重启后密钥、路由、默认路由与网关令牌仍保留 |
| `npm run test:e2e:noargs` | 通过：最终 v0.3.3 发行 zip 解压到工作区外，无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从生产构建生成 10 张合成数据截图；路由页与网关页展示默认路由状态，路由页 1130×1113、候选区 1082/1082 无横向溢出 |
| `npm run package` | 通过：生成未签名目录与 v0.3.3 zip（158,743,444 bytes，SHA-256 如上）；此环境设置 `NODE_OPTIONS=--use-system-ca` |

本版验证使用本地 mock 上游和合成数据，没有重新采样真实服务商；v0.3.3 的改动在本地路由选择、保险库元数据与界面显示，不改变上游协议或换线压缩算法。

### v0.3.2 历史验证记录（2026-12-26，保留当时记录）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **80 pass / 0 fail**，含 Kilo 公开目录解析/缓存/失败回退，以及按已同步模型的输出上限适配直接与路由请求 |
| `npm run verify` | 通过：80 个单元测试、Windows DPAPI 自检与 Vite 生产构建 |
| `npm run test:e2e` | 通过：源码版 Electron 窗口经 UI 新增入口 → DPAPI → 显示/隐藏/剪贴板 → 组合路由真实本地 429→备用→完整重启回归 |
| `npm run test:e2e:noargs` | 通过：最终 v0.3.2 发行 zip 解压到工作区外，无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从生产构建生成 10 张合成数据截图，含 Kilo 目录弹窗；检查了弹窗与同步控件没有横向溢出 |
| `npm run package` | 通过：生成未签名目录与 v0.3.2 zip（158,738,915 bytes，SHA-256 如上）；需设置 `NODE_OPTIONS=--use-system-ca` |
| 公开目录联网 | `GET https://api.kilo.ai/api/gateway/v1/models` 返回 HTTP 200，解析出 15 个 `isFree: true` 且支持工具的对话模型；模型与额度仍可能随时变化 |
| 隔离网关联网 | 从真实目录取 `liquid/lfm-3-1.7b:free`，经临时配置发出带 32,768 输出上限的请求，HTTP 200，约 1.2 秒返回 `OK`；这是公开目录/网关链路的冒烟，不是对所有免费模型的可用性承诺 |

“同步 Kilo 免费模型”是手动操作：同步时匿名读取公开模型清单，5 分钟内复用成功结果；免费模型可能有 8K 到 900K 的输出上限，网关会把超过所选模型输出上限的 `max_completion_tokens` / `max_tokens` 压到可用值（同时仍受服务商预设的上限约束）。目录只填入当前弹窗输入框，重复同步不会重复添加；具体保存仍由你点击“保存”。目录校验筛选、去重与数量上限，过期条目可能仍在目录中，实际调用失败时按既有规则显示错误。此功能不会向 Kilo 发送提示词以外的额外对话内容；只有一次模型目录 GET。Kilo 免费池的请求数据提示见 [v0.3.2 发布说明](docs/RELEASE_NOTES_v0.3.2.md)。

### v0.3.1 历史验证记录（2026-12-26，保留当时记录）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **75 pass / 0 fail**，新增 Kilo 预设备注、匿名鉴权与 max-token 上限适配测试 |
| `npm run verify` | 通过：75 个单元测试、DPAPI 自检与 Vite 生产构建 |
| `npm run package` | 通过：生成未签名目录与 v0.3.1 zip（158,735,376 bytes，SHA-256 如上）；此环境需设 `NODE_OPTIONS=--use-system-ca` |
| 运行中的本地网关 | 以 `combo:daily` 向实际配置发起近似 DSH 的流式请求（约 5 万字符、`max_completion_tokens: 128000`、带 tools）：HTTP 200，约 1.5 秒，首个候选 Kilo 直接成功（无换线、无压缩），实际上游 `reflection/beam-contributor` 返回 `KILO-TD-OK`，用量提示 11,098 tokens |

Kilo AI Gateway 通过 OpenAI 兼容入口 `https://api.kilo.ai/api/gateway/v1` 提供免登录免费模型，TokenDeck 默认登记 `kilo-auto/free`。它需要服务商侧的匿名令牌和客户端标识；免费模型可能记录 prompt 用于训练，不应作为敏感数据的默认出口。此版还会按每个服务商的可用输出上限自动收窄请求里的 `max_completion_tokens` / `max_tokens`（例如 Kilo 32,768、AI Horde 2,048），避免客户端请求参数超过备用模型能力而无法换线。该适配只压输出上限，不扩大模型上下文窗口，也不保证免费额度长期可用。

### v0.3.0 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **73 pass / 0 fail**（含免登录入口的匿名凭证与登记校验、从免登录入口换到自带 Key 的路由、换线只压缩一次且保留近期消息、上下文 400 触发压缩换线、关闭压缩开关） |
| `npm run test:dpapi` | 通过：Electron `safeStorage` → `dpapi-v1` 保险库 → 重开后解密成功 |
| `npm run verify` | 通过：单元测试、DPAPI 自检和 Vite 生产构建均成功 |
| `npm run test:e2e`（源码版与打包版） | 通过：真实 Electron 窗口经 UI 新增合成密钥 → DPAPI 落盘 → 显示/隐藏 → 复制到剪贴板并读回 → UI 创建组合路由 → 本地模拟上游返回 429 后切换备用并记录两次尝试 → 完整重启后密钥、路由、DPAPI 和网关令牌仍在 |
| `npm run test:e2e:noargs` | 通过：把最终 v0.3.0 发行 zip 解压到工作区外临时目录，无 CLI 参数启动，显示「总览 · TokenDeck」，在隔离的 `TOKENDECK_DATA_DIR` 中创建 `vault.json` / `usage.json` |
| `npm run ui:preview` | 通过：无头 Edge 从生产构建生成 9 张 1440×940 合成数据截图，覆盖 7 个页面和更新后的入口/路由表单；不是 Electron 实机截图 |
| `npm run build` | 通过：2251 个模块，CSS 68.22 kB、JS 323.35 kB（gzip 后分别 15.13 kB、99.79 kB） |
| `npm run package` | 通过：生成未签名目录与上述 v0.3.0 zip；此环境需先设 `$env:NODE_OPTIONS='--use-system-ca'` 处理 Electron 下载证书 |

**真实请求验收（2026-12-26，同机，非模拟）**：AI Horde 匿名模型返回 HTTP 200（约 9.7 秒，`content="OK."`，18 tokens）；同一时段 OVHcloud 的 `gpt-oss-120b` 匿名请求返回 HTTP 429，LLM7 的 `gpt-oss:20b` 也返回 HTTP 429（额度提示）。随后在隔离的临时配置上用核心网关发起一次真实顺序路由：OVHcloud 429 → AI Horde 200；备用请求启用本地压缩，`contextBeforeChars=6970` → `contextAfterChars=2966`，整次故障转移约 9 秒，返回 `content="LIVE-OK"`。这证明“不可用就换下一个”在真实限流下能工作，但**不保证**匿名公共入口一直可用、响应快或所有模型都能处理被压缩的上下文。没有为 v0.3.0 用真实付费 Key 采样；公开入口输入只含测试文本。v0.1.0 的 DeepSeek 单次记录仍是更早的历史基线。

**边界**：v0.3.0 的图标录、UI 和持久化验收仍主要使用合成密钥及本地 mock；打包后的 E2E 自动化带 `--no-sandbox --user-data-dir=...`，无参数发行 zip 启动由独立的 `test:e2e:noargs` 验证。交付物未签名，也未在其他电脑或其他 Windows 账户验证；目录与匿名接口的模型/额度可能变化。

### v0.1.0 历史基线（2026-12-25 至 2026-12-26，保留当时记录）

下表是 v0.1.0 的原始验证记录，计数、截图数量和“无自动切换”的描述均属于该版本；当前版本见上面的 v0.4.0 记录。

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

1. 打开应用 → 右上角“添加入口”。要自带 Key，选择预设或“自定义服务商”，填写显示名称、Base URL、API Key 和模型 ID（如 `deepseek-chat`，每行/逗号分隔）。要免登录试用，选择 AI Horde、OVHcloud AI Endpoints、LLM7.io 或 Kilo AI Gateway，把 API Key 留空，保存公共模型入口。Kilo 入口还可以点“同步 Kilo 免费模型”，勾选所需模型后填回输入框。
2. 在“密钥与免费入口”点击“测活”可验证入口是否能发起推理（会产生一次很小的真实请求，可能计入服务商或公共额度）；点击“查余额”仅会对支持且有公开接口的服务商发起查询。公共入口没有统一的余额数字。
3. 在“统一调用入口”复制网关令牌；用 OpenAI 兼容客户端指向 `http://127.0.0.1:8787/v1`，把令牌用作 Bearer。请求中的 `model` 必填，TokenDeck 会路由到模型列表包含它且已启用的入口。想自动换线，再按下方步骤创建 `combo:名称` 路由并设置第一、第二……候选；也可以把一条路由设为 `auto` 默认，再向客户端填写 `model: auto`。
4. 免费 API 目录是 **2026-12-25 的静态快照**，不是自动抓取的实时数据；登记前请到服务商官方页面复核额度与规则。

### 免登录公共入口与自带 Key

- 四个内置免登录入口分别是 **AI Horde**（`oai.aihorde.net/v1`，志愿者公共队列）、**OVHcloud AI Endpoints**（匿名体验入口）、**LLM7.io**（公共免费额度）和 **Kilo AI Gateway**（公开免费模型池，部分模型的数据使用规则较宽松）。在“添加入口”里选中后 API Key 留空即可；也可以在匿名入口上填写自己的令牌，此时凭证会加密保存。
- 不需要 TokenDeck 账号或登录。启动应用、填写 Key、测活、查看目录都不要求登录；调用免登录模型也不需要你购买 API。但匿名请求仍直接发给第三方服务商，适用对方的隐私政策与数据处理方式，并非 TokenDeck 提供模型算力。
- **公共额度不保证可用**：会限流、会耗尽、模型列表会变、匿名请求优先级可能更低。2026-12-26 的本机实测中 AI Horde 返回了有效回复，而 OVHcloud 和 LLM7 的匿名请求都曾返回 HTTP 429。遇到这种情况，请重试、换模型、填入自己的 Key，或把它们与可用候选放进同一条顺序路由。
- 自带的私有 Key 用 Windows DPAPI 保存在本机；匿名入口不保存私有 Key。两者可以混排在同一路由里，每一段绑定该入口已登记的模型。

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

### 优先模型、备用模型与自动换线（v0.3.0、v0.3.3、v0.4.0）

1. 先在“密钥与免费入口”登记要用到的自带 Key 或免登录入口及模型；Kilo 入口可从公开目录同步免费模型。每一步是某把已启用密钥（或匿名入口）上的一个模型；组合本身不会新增密钥，也不会自动发现模型。
2. 打开“组合路由” → “新增路由”，填写内部名称（如 `daily`），按**第一优先到最后的备用**的顺序添加候选。这里可以混用私有 Key 模型与免登录公共模型。可保存后启停、编辑、调序或删除。最多 30 条路由，每条最多 8 个不重复的候选。
3. 在“组合路由”把一条已启用的路由设为 **auto 默认**。之后客户端把 `model` 写成 `auto`，每次请求都会使用当时默认路由的已启用候选，并按配置顺序换线；调整候选顺序或修改候选后不需要改客户端里的模型名。也可以继续显式写 `combo:名称` 选择某条已启用的路由。
4. `/v1/models` 只在默认路由已启用且至少有一个可用候选时列出保留别名 `auto`，同时保留所有可用的 `combo:名称`。普通模型名仍是直连，不受组合路由影响；`auto` 是保留名，不能登记为某个入口的普通模型。

```powershell
curl.exe http://127.0.0.1:8787/v1/chat/completions `
  -H "Authorization: Bearer td_你的网关令牌" `
  -H "Content-Type: application/json" `
  -d '{"model":"auto","messages":[{"role":"user","content":"你好"}]}'
```

把 `model` 写成 `combo:daily` 仍可显式指定这条组合。没有设置默认路由时调用 `auto` 返回 HTTP 404（`default_route_not_set`）；默认路由被停用返回 404（`route_disabled`）；没有可用候选返回 503（`route_no_candidates`）。路由页和统一调用入口会显示默认路由是否可用，并提示是去检查路由还是设置默认路由。

- **按配置顺序尝试**，不会按价格、延迟或任务类型自动选路，不做并行或对冲请求。第一段成功就直接返回；成功会清除该候选的短期冷却。这里的“第一、第二”是固定优先级，而不是按速度实时比较。
- **可切换的条件**：连接/读取上游失败，非流式 200 里只有错误而没有 `choices`，HTTP `401/403/404/408/409/425/429` 及 `>=500`，或 HTTP `400/413/422` 的错误正文明确表明上下文超限（例如 context length exceeded、too many tokens、“上下文超过长度”）。其他 HTTP 错误（例如普通 400 参数错误）立即返回，不继续。已禁用或模型已不存在的候选会先被跳过。上下文超限的候选不会被冷却，避免把短对话也一并绕开。v0.4.0 对**非流式路由响应**进一步检查 HTTP 200 的正文：没有可见文本、多模态内容、工具/函数调用、音频或拒绝内容时算作空回答，会冷却该候选并继续换线；只有 `reasoning_content` 或 `finish_reason` 不算回答，若结束原因是 `length` 会提示输出预算可能被推理内容耗尽。流式仍只在尚未向客户端提交内容前切换。
- **不重试同一候选**：一次请求最多沿候选列表向后走一遍。失败的可切换候选在内存中冷却 30 秒，后续请求把冷却中的候选排到未冷却候选后面；若全在冷却，仍按原顺序尝试。退出应用会清空冷却状态。v0.4.0 起路由页会显示冷却候选、剩余秒数、失败原因与 HTTP 状态，可点“恢复优先”清除本机当前进程内该候选的冷却；它不修复上游，再失败会重新冷却。
- **流式边界**：网关会缓冲到上游给出真正的响应内容（例如文本 `delta.content`、工具调用或结束原因）才向客户端提交；提交前出错可切换。提交后的流式错误或中断只会原样/以错误结束，**不会**悄悄重放，因为客户端可能已经收到半段回答。因此“快”不等于首字一定快：失败后安全切换需要等到能确认没有提交内容为止。
- **耗时与用量**：耗时包含切换、缓冲与本地压缩，可能大于单次上游调用；客户端仍只看到一次响应。每次路由调用在“用量”里只记一条，可展开查看各候选的模型、耗时、HTTP 状态、错误摘要，以及被压缩尝试的字符数变化（例如 `压缩 6970 → 2966 字符`）。成功不保证多个候选的模型能力、价格、上下文长度或回答质量相同，请在配置时自行确认它们可替代。
- **失败返回**：若最终仍失败，保留最后一个失败尝试的 HTTP 响应（若属于上述可切换状态/错误）；网络失败则返回网关生成的 500/502 JSON 错误，尝试轨迹仍写入用量。不会把某把密钥的秘密写进尝试错误。

#### 最低输出预算（v0.4.0）

编辑或新增路由可以设置“最低输出预算（兜底 `max_completion_tokens`）”，默认 **512**，允许 **0–8192** 的整数，**0 表示关闭保底**但不关闭空回答换线。该设置只作用于这条路由发出的请求（`combo:名称` 或 `auto`），不改变普通模型名直连；若请求中的 `max_tokens` / `max_completion_tokens` 低于该值就抬到该值，两者都未设置则补 `max_completion_tokens`。原本更大的上限不会被调低，服务商和模型自己的上限仍会生效。更多预算可能生成更多 token，应按额度设置；保底不保证一定返回正文，也不保证免费入口长期可用。

#### 换线时压缩上下文

编辑或新增路由时，“换线压缩”默认开启。它不是“让另一个大模型先总结一遍”，而是**在本次进程内立刻同步完成的抽取式降级**，所以不会为压缩再多等一轮模型生成：

- 仅在路由已经发生一次可切换失败、即将尝试后续候选时触发；对请求中的 `messages` 做一次本地纯函数处理，原始请求和本地会话记录不被改写。同一请求只处理一次，后面再换线沿用同一份压缩结果。
- 默认当 `messages` 序列化后达到 **4,000 字符**才尝试压缩；保留最近 **4 条**非 system 消息，把更早的纯文本对话按 **每条最多 600 字符**抽取角色和头尾摘要，摘要上限 **2,800 字符**，总体以 **12,000 字符**为控制目标，必要时缩短较早的近期消息。只有确实变短才采用，否则继续按原样发送。
- 摘录会标上“模型换线前较早消息已被抽取式压缩，不是完整记录”。它是有损的：可能省略细节、上下文相互指代、工具结果等；换到上下文窗口更小的模型也可能仍然失败。它不会保证答案正确或任务等价。
- 为免破坏协议，包含 `tool`/`function` 角色、`tool_calls`/`function_call` 或非文本内容的多模态消息时**原样发送，不压缩**；过短或只有一条消息也不压缩。当前界面只提供总开关，不做模型语义压缩或逐步重试式压缩。

组合配置保存在同一份本机 `vault.json` 中，随保险库一起持久化；**路由名称、顺序、引用的密钥 ID、模型名、压缩开关、默认路由 ID 与最低输出预算 `minOutputTokens` 是明文元数据**，只有密钥字段和网关令牌是 DPAPI 密文。旧版本缺少 `compressOnFailover` 字段时默认开启，缺少 `minOutputTokens` 时按 512 读取；缺少 `defaultRouteId` 时视为未设置默认路由，不影响 `combo:` 路由。冷却状态与手动恢复只在内存中，不写入保险库。既有密钥、网关令牌与用量保留，升级无需重建。更完整的变更与边界见 [v0.4.0 发布说明](docs/RELEASE_NOTES_v0.4.0.md)。

## 安全边界（请先读）

- 保险库文件位于 Electron 的 `userData` 目录（`vault.json`；开发运行时是 `.tmp/electron-profile/vault.json`）。密钥字段用 Electron `safeStorage` 的 Windows DPAPI 封装，绑定**当前 Windows 用户**；标签、Base URL、模型名、时间戳以及组合路由的名称、顺序、引用的密钥 ID 和模型名等元数据为明文。
- 这能防止保险库文件被直接拷贝后在别的 Windows 账户/机器上还原密钥；**不能**防御已经以同一 Windows 账户运行的恶意程序、被控制的桌面会话或应用运行期间的内存/剪贴板读取。它是本地密钥管理工具，不是硬件密钥库。
- 网关令牌在磁盘上同样加密；复制给本地客户端后请按本地密码对待。轮换后会立即使旧令牌失效。
- 应用没有账号系统、云同步或产品分析遥测。只有在你触发测活、余额查询、网关转发或点击目录中的外部链接时才会联网。
- 使用免登录公共入口时，请求仍发送给 AI Horde、OVHcloud 或 LLM7 等第三方，并受对方隐私政策和日志规则约束；TokenDeck 不会中转这些请求到自己的服务，也不承诺匿名请求保密或长期免费。你的对话内容可能包含敏感信息，请先阅读所选服务商的条款。
- 换线压缩发生在本地，不会把“被省略的原文”单独发给压缩服务；但**压缩后的消息和未压缩的近期消息会按正常网关转发发送给下一候选的服务商**。启用它意味着较早上下文可能有损；跨不同服务商换线也意味着新服务商会收到该次请求上下文，请自行确认候选是否值得信任。
- 免费额度、价格、地区限制以服务商为准，本项目不保证目录或公共入口的时效性；请勿在公开 issue 中粘贴真实 API Key。

安全问题请按 [SECURITY.md](SECURITY.md) 的方式报告。

## 项目结构

```
src/core/      纯 Node 领域逻辑：providers、directory、model-catalog、security、secret-box、vault、routes、context-compression、upstream-auth、http、connectivity、quota、usage、gateway
src/main/      Electron main：窗口、IPC、保险库与网关生命周期
src/preload/   contextBridge 暴露的 window.tokenDeck
src/renderer/  React 界面（7 个页面 + 共享组件 + 纯 CSS 设计系统）
tests/         88 个 node:test 单元测试
scripts/       DPAPI 自检、真实 Electron E2E、界面预览截图、Electron 启动器、Windows 打包
docs/          界面截图与版本发布说明
```

## 开发

- 架构：Electron 主进程持有保险库与网关；渲染进程只能通过 preload 暴露的受限 `window.tokenDeck` IPC API 访问，不打开 Node 集成、开启上下文隔离与沙箱。
- 依赖：React 19 + Vite 8；测试用 Node 内置 `node:test` 与 `playwright-core`（Electron 自动化/Edge 预览）。
- 目录数据：`src/core/directory.cjs` 中静态保存了来源链接、核对日期与条目；更新目录请直接改该文件并同步更新测试。
- 贡献前请至少运行 `npm run verify`（= `npm test` + `npm run test:dpapi` + `npm run build`）；涉及 UI 的改动再运行 `npm run test:e2e`，涉及启动或打包的改动再运行 `npm run test:e2e:noargs`。
- 发布打包：运行 `npm run package`；设置 `TOKENDECK_SIGN_THUMBPRINT` 可对 exe 做自签名开发证书的 Authenticode 签名并生成 `self-signed` zip，未设置时生成 unsigned zip。需改打包行为时改 `scripts/package.cjs`。当前 v0.4.0 发行产物是自签名开发证书签名，不是公信签名。

## License

[MIT](LICENSE) © 2026 TokenDeck contributors
