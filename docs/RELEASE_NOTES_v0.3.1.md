# TokenDeck v0.3.1 — Kilo 备用入口与参数适配

发布日期：2026-12-26

平台：Windows x64

发行形式：未签名应用目录 zip（不是安装器）

## 下载与校验

[GitHub Release v0.3.1](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.3.1)

- 文件：`TokenDeck-0.3.1-win32-x64-unsigned.zip`
- 大小：158,735,376 bytes
- SHA-256：`7DEC9E3649D95B95DDDE7C2F271CC9E647A375E4822C62821C9E84B29E12C37D`

解压到普通用户目录（如下载目录），运行 `TokenDeck.exe`。发布包**未签名**，首次运行可能触发 SmartScreen；没有签名安装包。下载后可以核对：

```powershell
Get-FileHash .\TokenDeck-0.3.1-win32-x64-unsigned.zip -Algorithm SHA256
```

## 本版重点：让长上下文请求能换到可用的免费模型

v0.3.0 的 `combo:daily` 样例里，AI Horde、OVHcloud 和 LLM7 的免费入口可能分别遇到上下文窗口太小、429 限流和免费额度耗尽。v0.3.1 补充了一个免登录候选，并让不同模型更容易接收同一份请求：

1. 新增 **Kilo AI Gateway** 服务商预设：OpenAI 兼容接口 `https://api.kilo.ai/api/gateway/v1`，默认模型 `kilo-auto/free`，Key 可以留空。若要带自己的 Kilo Key，也可以在入口处填写。
2. 每个服务商预设可以声明最大输出 token。网关在请求组合路由时，只在该次转发体中把超过上限的 `max_completion_tokens` / `max_tokens` 压到可用值（Kilo 为 32,768，AI Horde 为 2,048），不会改动原始请求、`model` 或本机会话。当前 UI 中已有的路由可能需要你手动把 Kilo 加为候选并移到第一优先级。
3. 这是**输出上限适配**，不是上下文扩展：若候选模型的上下文窗口仍小于请求，仍会按原换线规则失败并尝试下一个候选。v0.3.0 的本地换线压缩规则不变。

**Kilo 免费模型的数据提示**：Kilo 的免费模型可能记录 prompt 用于训练，不要将通过匿名入口发送的内容视为私密。免费模型、上下文长度、速率限制和额度由第三方决定，可能变更或下线。Kilo 限流时仍按组合路由顺序尝试用户配置的后续候选。

## 配置、升级与兼容

- 升级保留已有密钥、网关令牌、组合路由和用量，无需重建保险库。
- 旧路由的候选及其顺序不会被自动改写；要加强稳定性，请把 `kilo` / `kilo-auto/free` 添加到自己的路由并放到合适的位置。
- Kilo 与 v0.3.0 新增的入口一样是第三方服务；TokenDeck 不代理额外的云端账号，也不收集遥测。
- 普通模型名仍是直接调用，自动换线仍只对显式 `combo:名称` 路由生效。已有说明和限制见 [README](../README.md)。

## 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm test` | **75 pass / 0 fail**。新增测试覆盖 Kilo 预设与匿名认证、输出上限适配不修改原始 body，以及其它服务商/小值/未知服务商不误改 |
| `npm run verify` | 通过：75 个单元测试、DPAPI 自检和 Vite 生产构建 |
| `npm run package` | 成功生成未签名目录和上述 v0.3.1 zip；此环境需先设 `$env:NODE_OPTIONS='--use-system-ca'` |
| 运行中的本地网关（真实请求，非 mock） | 使用 `combo:daily` 向本机 `127.0.0.1:8787/v1/chat/completions` 发送近似 DSH 的流式请求：约 5 万字符 prompt、带 tools、`max_completion_tokens: 128000`。HTTP 200，约 1.5 秒，首个候选 Kilo 直接成功（没有换线或压缩），上游模型 `reflection/beam-contributor` 返回 `KILO-TD-OK`；用量记录 11,098 prompt tokens、49 completion tokens |

**验证边界**：此次新增功能由单元测试与一次真实本机网关请求验证；没有对其他 Windows 机器、其他账户或所有 Kilo 免费模型进行采样。自动化测试也有 mock 上游，不消耗真实额度。免费公共入口的速率和可用性不保证，压缩仍是有损的本地处理。

## 反馈与安全问题

普通 Bug 与功能建议请走 GitHub Issues，不要粘贴真实 API Key、保险库文件或含密钥的截图。漏洞报告请按仓库 [SECURITY.md](../SECURITY.md) 私下报告。
