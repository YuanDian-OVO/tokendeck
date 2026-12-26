# TokenDeck v0.1.0 — 首个开源版本

发布日：2026-12-26

TokenDeck 是一个面向 Windows 的本地优先 AI API 密钥工作台：用 Windows DPAPI 加密保存密钥，真实测活、查询可得的余额，并提供免费 API 目录、只监听回环地址的 OpenAI 兼容本地网关，以及本地用量看板。

## 下载

- 发行文件：[TokenDeck-0.1.0-win32-x64-unsigned.zip](https://github.com/YuanDian-OVO/tokendeck/releases/download/v0.1.0/TokenDeck-0.1.0-win32-x64-unsigned.zip)
- 大小：158,709,330 bytes
- SHA-256：`3C1D547F4CD02263CF81F042F935464474A578A06128B9129C0FA70669685C75`
- 平台：Windows x64；未签名应用目录包，不是安装器。

请先把 zip 解压到普通用户目录（如“下载”或 `%TEMP%`），再运行其中的 `TokenDeck.exe`。如果从带有 `Low Mandatory Level` 标签的工作区直接运行构建产物，可能因外层沙箱标签启动失败；排错方法见 README 的“Windows 启动排错”。

在 PowerShell 中校验下载的 zip：

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\TokenDeck-0.1.0-win32-x64-unsigned.zip
# 应为 3C1D547F4CD02263CF81F042F935464474A578A06128B9129C0FA70669685C75
```

## 这个版本包含

- **密钥工作台**：12 个服务商预设与自定义 OpenAI 兼容接口；新增、修改、删除、启用/停用、按需显示和复制；DPAPI 加密保存。
- **测活与余额**：轻量真实请求测活；DeepSeek、Moonshot、SiliconFlow、OpenRouter 余额查询；其余服务显示“不支持/未查询”，不编造金额。
- **免费 API 目录**：11 条带来源、核对日期和限制说明的静态快照（2026-12-25），支持搜索和按条件筛选。
- **本地网关**：`127.0.0.1:8787/v1` 的 `/v1/models` 与 `/v1/chat/completions`，支持流式；Bearer 令牌、不暴露到局域网或公网。
- **用量看板**：汇总最近余额快照与本机网关调用（token、耗时、成功/失败），最多保留 200 条，不记录提示词或回复正文。

## 验证证据（2026-12-25 至 2026-12-26，作者本机）

- `npm run verify`：51 项 Node 单元测试全过；真实 Electron 的 DPAPI 自检通过；Vite 生产构建通过。
- `npm run test:e2e`（源码版和打包版）：真实 Electron 窗口中经 UI 新增合成密钥 → `dpapi-v1` 落盘 → 显示/隐藏 → 从系统剪贴板读回密钥一致 → 回环网关 Bearer 鉴权与模型列表 → 完整退出并以同一 profile 重启 → Key 可解密、旧网关令牌仍有效。
- `npm run test:e2e:noargs`：从发行 zip 解压到工作区外临时目录，无 CLI 参数启动，窗口标题为“总览 · TokenDeck”，并在隔离的 userData 中创建 `vault.json` / `usage.json`。
- 无参数默认数据目录验收：干净解压后启动，`%APPDATA%\TokenDeck` 自动初始化。
- 一次真实服务商验收（**仅 DeepSeek、`deepseek-chat`、同机同账户**）：测活 HTTP 200；余额接口查询成功（账户金额不公开）；本地网关调用成功并记录 12 tokens / 308 ms。测试 Key 未写入仓库、文档或截图，临时数据已删除。

自动化测试使用合成密钥和本地模拟上游，不消耗真实额度。作者本机为 Windows、Node 24.17、Electron 45.8.2。

## 已知限制

- 未签名，未生成安装器；未在其他电脑或其他 Windows 账户上验证默认数据目录启动。
- 真实联网只验收过 DeepSeek 的 `deepseek-chat` 一次；其他服务商、其他模型和余额接口仍只有单元测试或 fixture。
- 免费目录是静态快照，尚未逐条线上复核；额度、价格和地区限制以服务商当前说明为准。
- DPAPI 只保护静态存储；不能防御同一 Windows 账户下运行的恶意程序、被控制的桌面会话或应用运行期间的剪贴板读取。
- 本地网关使用回环地址和 Bearer 令牌，没有 TLS；不提供多用户、云同步、自动轮换、失败自动切换或批量导入。
- 剪贴板由 Electron 的 `clipboard.readText()` 读回验证，未在第三方客户端实际粘贴。

## 许可

MIT。安全问题请按仓库 [SECURITY.md](../SECURITY.md) 的说明私下报告，不要在公开 issue 中粘贴真实 API Key。
