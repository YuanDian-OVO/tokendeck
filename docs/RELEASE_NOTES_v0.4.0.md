# TokenDeck v0.4.0 — 输出预算保底、空回答换线与冷却可视化

发布日期：2026-12-26

平台：Windows x64

发行形式：Windows x64 应用目录 zip（不是安装器）；`TokenDeck.exe` 使用自签名开发证书做 Authenticode 签名，不是公信签名，也没有签名安装器。

## 下载与校验

[GitHub Release v0.4.0](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.4.0)

- 文件：`TokenDeck-0.4.0-win32-x64-self-signed.zip`
- 大小：158,756,425 bytes
- SHA-256：`841CED8DB65F6C838B4F6FF923F88438F4C314C57DA6BD8C6D0BA9500AB58188`

解压到普通用户目录，然后运行 `TokenDeck.exe`。它不是安装器。`TokenDeck.exe` 有 Authenticode 签名和 DigiCert 时间戳，但签名者是自签名开发证书，Windows 仍可能显示 SmartScreen 或“未知发布者”。下载后可以核对：

```powershell
Get-FileHash .\TokenDeck-0.4.0-win32-x64-self-signed.zip -Algorithm SHA256
Get-AuthenticodeSignature .\TokenDeck-win32-x64\TokenDeck.exe | Format-List Status,StatusMessage,SignerCertificate,TimeStamperCertificate
```

## 代码签名（自签名开发证书）

- 签名者：`CN=TokenDeck Development Code Signing`；SHA-1 证书指纹 `A148D4AE0DC0EDCBFF5B96A79EEC8A33227CDB39`；有效期 2026-12-26 至 2028-12-26。
- 公钥证书：[TokenDeck-Development-CodeSigning.cer](TokenDeck-Development-CodeSigning.cer)，SHA-256 `DA959340BF4FE0A2BAE9DC702279E63A83EB850226A3A05985872C5D700BF27C`。它同时作为 Release 资产提供；私钥只在作者当前 Windows 用户的证书存储中，未进入仓库或发行包。
- 已核对：最终 zip 内的 `TokenDeck.exe` 的签名证书指纹与上述证书一致，存在 DigiCert 时间戳。`Get-AuthenticodeSignature` 的 `Status` 为 `UnknownError`，原因是自签名根证书不在本机受信根存储中；**没有**自动把该根证书加入受信任根或受信任发布者。这个签名不建立公共信任，也不代表通过了 SmartScreen 或第三方验证；没有付费公共 CA 证书或签名安装器。
- 复现打包：在 `Cert:\CurrentUser\My` 有对应代码签名证书时设置 `TOKENDECK_SIGN_THUMBPRINT`，再运行 `npm run package`；不设置时仍输出 `unsigned` zip。

## 为什么改

真实请求里，会思考的免费模型可能把很小的输出预算用在隐藏推理上，并返回 HTTP 200、`finish_reason: length`、正文为空。旧版会把这种响应当作成功返回，或者只有 HTTP 失败才换线。v0.4.0 给组合路由增加“最低输出预算”，并把“没有任何可见回答的 200”识别为候选失败；同时把原本只在内存里的 30 秒冷却展示出来，把耗时拆成可核对的组成部分。

## 新增

### 1. 路由级最低输出预算

- 编辑或新增组合路由时，可以设置“最低输出预算（兜底 `max_completion_tokens`）”。默认 **512**，允许 **0–8192** 的整数；**0 表示关闭保底**，但不关闭空回答换线。
- 该字段只作用于这条路由发出的请求（`combo:名称` 或 `auto` 指向的路由），不改变普通模型名的直连请求。
- 发往候选前，如果请求里的 `max_tokens` / `max_completion_tokens` 低于设定值，会调到设定值；如果两者都没设置，会补 `max_completion_tokens`。原本足够大的上限不会被调低。
- 服务商或所选模型的输出上限仍会在之后生效；最低预算不会把模型能力扩大到超过该上限。预算更大可能使一次成功调用生成更多 token，请按自己的额度设置。
- 旧保险库缺少该字段时，路由按 512 读取；路由元数据现在包含 `minOutputTokens`，无需重建保险库。

### 2. 空回答自动换线

- 对**非流式**路由响应，HTTP 200 不再自动等于成功。至少要有可见文本、可用的多模态内容部分，或工具/函数调用（`tool_calls`、`function_call`、`audio`、`refusal` 等）才算有效。
- 只有 `reasoning_content`、只有 `finish_reason` 或完全空白的回答不算答案。若结束原因是 `length`，失败提示会指出输出预算可能被推理内容耗尽。
- 空回答会记录为失败的候选尝试，让该候选进入 30 秒冷却，并继续尝试后续候选。所有候选都空时返回 HTTP 502，错误码 `empty_response`，提示调整输出预算或换模型。
- **流式边界不变**：仍然只在正文尚未提交给客户端前切换。已经转发的流不会重放；本次并没有把流式切换到任意空 `finish_reason` 的新规则。
- 空回答换线也不是针对同候选的自动重试：每个候选在一次请求中最多尝试一次。

### 3. 冷却状态可见、可手动恢复优先

- 路由页显示正在冷却的候选、剩余秒数、失败原因和 HTTP 状态（如有）；候选列表与状态标签会随倒计时更新。
- 可以点击“恢复优先”清除**本机当前进程内存里**的这段冷却，让它按路由原顺序重新参与尝试。它不会修复上游，也不代表额度恢复；再失败会重新进入冷却。
- 冷却仍不写入磁盘，退出应用后清空。它只调整同一路由内该候选的优先级，不会永久禁用，也不会跨路由共享。

### 4. 耗时拆分

- 新写入的直连/路由用量新增 `upstreamMs`、`compressionMs`、`overheadMs`：总耗时由上游等待、换线压缩、其余本地处理组成。路由的“上游”是各次尝试等待的合计。
- 用量页在总耗时下方显示拆分以及每一段的上游/压缩耗时。旧记录没有这些字段时不会伪造数值。
- 用量仍然只记录元数据，不保存提示词或回复正文。

## 兼容性与边界

- 路由、用量账本新增字段；旧版本缺少新字段时有默认值，已有密钥、网关令牌、组合顺序、`auto` 默认路由和用量保留。
- 没有新增云服务、账号、遥测或付费依赖。DPAPI 保存密钥与网关令牌的方式不变。
- 仍只做固定优先级顺序换线：不做价格/延迟/任务类型智能选路、同一候选重试、并发对冲或回答合并。
- 路由最低输出预算只改变发往该路由候选的请求副本；不保证模型一定产出正文，也不保证更高预算能解决问题。免费入口仍可能限流或耗尽。

## 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 通过：**88 pass / 0 fail**、Windows DPAPI 自检、Vite 生产构建（2251 modules） |
| `npm run test:e2e`（源码版） | 通过（回归）：真实 Electron 窗口经 UI 新增入口 → DPAPI → 剪贴板 → 新建组合路由 → 429 切备用 → 设为 `auto` 默认 → 重启后保留 |
| `npm run test:e2e`（打包版） | 通过：同一流程针对 v0.4.0 打包后的 `TokenDeck.exe` |
| `npm run test:e2e:noargs` | 通过：最终 v0.4.0 自签名发行 zip 解压到工作区外，无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从 v0.4.0 生产构建生成 10 张合成数据截图，断言了输出保底标签、冷却面板及“恢复优先”按钮和横向宽度；截图中包含耗时拆分；未发现新的布局溢出 |
| `npm run package` | 通过：生成自签名目录与上述 v0.4.0 zip（此环境设置 `NODE_OPTIONS=--use-system-ca`、`TOKENDECK_SIGN_THUMBPRINT=A148D4AE0DC0EDCBFF5B96A79EEC8A33227CDB39`） |
| `Get-AuthenticodeSignature` | 签名者 `CN=TokenDeck Development Code Signing` / SHA-1 `A148D4AE0DC0EDCBFF5B96A79EEC8A33227CDB39`，带 DigiCert 时间戳；`Status=UnknownError`，原因是自签名根不在受信根存储中。没有把任何证书加入系统信任存储 |

**验证边界**：本次自动化使用本地模拟上游和合成数据。单元测试覆盖路由预算改写、空回答/隐藏推理判定、冷却快照与手动恢复、耗时汇总与轨迹、路由字段持久化；`ui:preview` 用合成数据覆盖新增界面；Electron E2E 是既有流程的回归验证，**尚未**在 E2E 中操作新增的最低预算输入框或调用空回答换线。**没有重新采样真实服务商**。上一版 v0.3.4 的真实 `auto` 请求与 429 换线验收记录保留在 README 与 [v0.3.4 发布说明](RELEASE_NOTES_v0.3.4.md)。本次只对 zip 内的 exe 做了自签名开发证书的 Authenticode 签名；未生成安装器、未取得公共信任，也未在其他电脑或其他 Windows 账户验证。

## 反馈与安全问题

普通 Bug 与功能建议请走 GitHub Issues，不要粘贴真实 API Key、保险库文件或含密钥的截图。漏洞报告请按仓库 [SECURITY.md](../SECURITY.md) 私下报告。
