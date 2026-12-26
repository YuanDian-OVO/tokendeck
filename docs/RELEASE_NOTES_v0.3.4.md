# TokenDeck v0.3.4 — 修复打包版本显示，完成 auto 真实链路验收

发布日期：2026-12-26

平台：Windows x64

发行形式：未签名应用目录 zip（不是安装器）

## 下载与校验

[GitHub Release v0.3.4](https://github.com/YuanDian-OVO/tokendeck/releases/tag/v0.3.4)

- 文件：`TokenDeck-0.3.4-win32-x64-unsigned.zip`
- 大小：158,743,476 bytes
- SHA-256：`E9F5826329EC86A49D7B8D324DEC0A1579F8E3E53B2157E2FC30CF79D4C508ED`

解压到普通用户目录（如下载目录），运行 `TokenDeck.exe`。发布包**未签名**，首次运行可能触发 SmartScreen；没有签名安装包。下载后可以核对：

```powershell
Get-FileHash .\TokenDeck-0.3.4-win32-x64-unsigned.zip -Algorithm SHA256
```

## 修复：打包版本仍显示 0.3.1

v0.3.3 的发行包已经包含 `auto` 默认路由，但应用窗口、状态接口和公开的 `/health` 仍显示 `0.3.1`。原因是主进程和网关分别把 `APP_VERSION` / `GATEWAY_VERSION` 写死在旧版本号上，没有使用打包清单中的版本。

v0.3.4 将两处都改为从 `package.json` 读取，并让打包版 E2E 明确断言：应用状态中的应用版本号与网关版本号必须等于 `package.json` 的版本。`package.json` 与锁文件同步升至 `0.3.4`。路由选择、保险库格式、上游协议和换线压缩算法没有改变，可直接沿用现有数据。

## 真实验收：auto、换线与压缩

验收使用 v0.3.4 发行 zip 解压后的应用，在临时 userData 中复制本机已有的真实保险库与 Electron 加密状态，把默认路由指向原本配置好的 `daily`：先使用真实的 Kilo 免费入口，随后是 OVHcloud、LLM7 与 AI Horde。验收没有改写正式保险库、路由、网关令牌或用量账本，测试前后的正式用量条数同为 21，保险库字节保持不变。

**六次真实的 `model: auto` 请求全部返回有效正文**：简单回答 `OK`、计算 `391`、中文回答「法国的首都是巴黎。」、流式列出 `1,2,3,4,5`、JavaScript 表达式 `items.length`，以及流式回答天空呈蓝色的原因。六次均先到 Kilo 的 `kilo-auto/free`；测试时上游选择的是 `nvidia/nemotron-3.5-super-vl:free`。端到端耗时约 1.35–5.55 秒，两个流式请求的首字分别约 2.46 秒与 5.04 秒。

**输出预算提示**：首次预验收只给了 32–96 个输出 token；这个推理模型把预算用在思维链上，6 次中有 5 次 `finish_reason: length` 且正文为空。把预算调整为 512 / 768 后 6 次全部有效。接入方应为会思考的免费模型留出合理输出预算，不能把很小的 `max_tokens` 当作只限制最终正文。

**换线与压缩真实链路**：在隔离副本里给 `daily` 前面加一个指向本机测试端口的候选，固定返回 HTTP 429；其余候选仍是真实配置。带约 6,182 字符纯文本历史的一次 `model: auto` 请求先收到 429（42 ms），随后自动切到真实的 Kilo 候选并返回 HTTP 200 与 `FAILOVER-OK`，客户端总耗时约 1.237 秒。用量记录的第二次尝试带 `compressed: true`，上下文由 6,182 字符降到 2,849 字符（约减少 54%），说明仅在换线时压缩、随后从备用候选正常拿到了最终正文。429 是本地确定性模拟，第二跳是真实网络请求；这不是对上游此刻故障的复现。

## 验证记录（2026-12-26，作者本机 Windows，Node 24.17 / Electron 45.8.2）

| 检查 | 结果 |
| --- | --- |
| `npm run verify` | 通过：**82 pass / 0 fail**、Windows DPAPI 自检、Vite 生产构建（2251 modules） |
| `npm run test:e2e`（打包版） | 通过：新增的版本断言覆盖主进程与网关；真实 Electron 窗口经 UI 新增入口 → DPAPI → 剪贴板 → 本地 429 切备用 → 设为 `auto` 默认 → 重启后数据仍在；测试断言应用版本为 `package.json` 的 `0.3.4` |
| `npm run test:e2e:noargs` | 通过：v0.3.4 发行 zip 解压到工作区外，以无 CLI 参数启动并初始化隔离数据 |
| `npm run ui:preview` | 通过：无头 Edge 从 v0.3.4 生产构建渲染 10 张合成数据截图，未发现新的布局溢出 |
| `npm run package` | 通过：生成未签名目录与上述 v0.3.4 zip（此环境设置 `NODE_OPTIONS=--use-system-ca`） |
| 真实验收 | 6/6 个 `auto` 请求有效；隔离 429 → 实际 Kilo 备用成功，压缩 6,182 → 2,849 字符 |

**验证边界**：核心自动化仍使用本地 mock 上游和合成数据，真实联网测试只覆盖作者本机当时可用的免费模型与限额；不代表所有免费模型、地区或网络。未生成签名安装包，也未在其他电脑或其他 Windows 账户验证。

## 反馈与安全问题

普通 Bug 与功能建议请走 GitHub Issues，不要粘贴真实 API Key、保险库文件或含密钥的截图。漏洞报告请按仓库 [SECURITY.md](../SECURITY.md) 私下报告。
