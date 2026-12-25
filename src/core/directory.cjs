'use strict';

/**
 * A curated snapshot of free-tier information.
 *
 * This is factual data transcribed from the public
 * open-free-llm-api/awesome-freellm-apis README snapshot dated 2026-12-25.
 * It is NOT live-verified by TokenDeck. Always keep source URL, snapshot date
 * and the "unverified" marker visible in the UI. No provider endpoint is
 * queried to build this directory.
 */
const SNAPSHOT_DATE = '2026-12-25';
const SOURCE_URL = 'https://github.com/open-free-llm-api/awesome-freellm-apis';

const ENTRIES = [
  {
    id: 'google-gemini',
    name: 'Google Gemini',
    mark: 'GE',
    color: '#4285f4',
    region: '海外',
    presetId: null,
    tagline: 'Google AI Studio 免费层，长上下文与原生多模态。',
    modelCount: 15,
    contextLabel: '100 万上下文',
    accessLabel: '无需信用卡',
    freeLabel: '免费层',
    limitText: '按模型限流，配额以 AI Studio 控制台为准。',
    models: [],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    compatibility: '原生协议',
    applyUrl: 'https://aistudio.google.com/app/apikey',
    moreUrl: 'https://freellm.net/providers/google-gemini'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    mark: 'OR',
    color: '#6266ef',
    region: '海外',
    presetId: 'openrouter',
    tagline: '一个 Key 访问多家模型，也适合作为免费模型入口。',
    modelCount: 26,
    contextLabel: '100 万上下文',
    accessLabel: '无需信用卡（Free）',
    freeLabel: '免费模型',
    limitText: '免费模型 50 RPD；一次性充值 $10 后上限解锁至 1,000 RPD。',
    models: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'dots-studio/dots-3-note-preview:free',
      'stealth/crouton-alpha'
    ],
    baseUrl: 'https://openrouter.ai/api/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://openrouter.ai/workspaces/default/keys',
    moreUrl: 'https://freellm.net/providers/openrouter'
  },
  {
    id: 'cohere',
    name: 'Cohere',
    mark: 'CO',
    color: '#d7654d',
    region: '海外',
    presetId: null,
    tagline: 'Command / Aya 与 Embed 模型，含每月免费调用量。',
    modelCount: 10,
    contextLabel: '256K 上下文',
    accessLabel: '无需信用卡',
    freeLabel: '每月 1,000 次',
    limitText: '每月 1,000 次 API 调用；试用 Key 约 20 RPM。',
    models: ['command-r7b'],
    baseUrl: 'https://api.cohere.com/v2',
    compatibility: '原生协议',
    applyUrl: 'https://dashboard.cohere.com/api-keys',
    moreUrl: 'https://freellm.net/providers/cohere'
  },
  {
    id: 'zhipu',
    name: 'Z AI（智谱）',
    mark: 'GL',
    color: '#0f9f9a',
    region: '国内',
    presetId: 'zhipu',
    tagline: '智谱 GLM 免费 Flash 系列，国内访问方便。',
    modelCount: 4,
    contextLabel: '200K 上下文',
    accessLabel: '手机号验证',
    freeLabel: '免费模型',
    limitText: 'GLM-4.7-Flash 等限 1 并发；手机号验证后可用。',
    models: ['glm-4.7-flash', 'glm-4.6v-flash', 'glm-4.5-flash', 'glm-4.5-air'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    moreUrl: 'https://freellm.net/providers/z-ai-zhipu-ai'
  },
  {
    id: 'xai',
    name: 'Grok（xAI）',
    mark: 'XA',
    color: '#384451',
    region: '海外',
    presetId: 'xai',
    tagline: 'Grok 模型，每月赠送试用额度。',
    modelCount: 2,
    contextLabel: '131K 上下文',
    accessLabel: '需绑定银行卡',
    freeLabel: '$25 / 月额度',
    limitText: '每月 $25 免费额度，按月重置；需绑定信用卡。',
    models: ['grok-2-mini', 'grok-2'],
    baseUrl: 'https://api.x.ai/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://console.x.ai/',
    moreUrl: 'https://freellm.net/providers/grok-xai'
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    mark: 'NV',
    color: '#5c8f12',
    region: '海外',
    presetId: 'nvidia',
    tagline: 'NVIDIA 托管的开放模型 API，含大量免费模型。',
    modelCount: 83,
    contextLabel: '100 万上下文',
    accessLabel: '手机号验证',
    freeLabel: '免费模型',
    limitText: '无需信用卡；最高约 40 RPM，限额可能随模型变化。',
    models: ['z-ai/glm-5.3-flash', 'poolside/laguna-xs-2.1', 'moonshotai/kimi-k3.1-pro'],
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://build.nvidia.com/settings/api-keys',
    moreUrl: 'https://freellm.net/providers/nvidia-nim'
  },
  {
    id: 'modelscope',
    name: '魔搭 ModelScope',
    mark: 'MS',
    color: '#7554e8',
    region: '国内',
    presetId: 'modelscope',
    tagline: '阿里魔搭社区推理 API，含 Qwen 与 DeepSeek 免费额度。',
    modelCount: 35,
    contextLabel: '100 万上下文',
    accessLabel: '无需信用卡',
    freeLabel: '2,000 RPD',
    limitText: '目录标注 2,000 RPD；每日限额以页面为准。',
    models: ['deepseek-ai/DeepSeek-V4.1-Flash', 'Qwen/Qwen3.8-Flash-Next'],
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://modelscope.cn/my/myaccesstoken',
    moreUrl: 'https://freellm.net/providers/modelscope'
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    mark: 'CF',
    color: '#f38020',
    region: '海外',
    presetId: null,
    tagline: 'Cloudflare 边缘推理，按每日 neurons 提供免费额度。',
    modelCount: 25,
    contextLabel: '256K 上下文',
    accessLabel: '无需信用卡',
    freeLabel: '10,000 neurons / 天',
    limitText: 'Base URL 需要账号 ID，不是通用的 OpenAI Base；每日额度以控制台为准。',
    models: [],
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run',
    compatibility: '需账号路径',
    applyUrl: 'https://dash.cloudflare.com/profile/api-tokens',
    moreUrl: 'https://freellm.net/providers/cloudflare-workers-ai'
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    mark: 'MI',
    color: '#f06c2c',
    region: '海外',
    presetId: 'mistral',
    tagline: 'Mistral 与 Codestral 系列，含月度 API credits。',
    modelCount: 10,
    contextLabel: '256K 上下文',
    accessLabel: 'Free 账户',
    freeLabel: '月度 API credits',
    limitText: 'Free 账户社区观测 $10/月，按量计费；部分模型约 1 RPS、500K TPM。',
    models: ['mistral-large-3', 'mistral-medium-3-5-128b', 'mistral-small-4', 'codestral', 'ministral-3-8b'],
    baseUrl: 'https://api.mistral.ai/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://console.mistral.ai/api-keys',
    moreUrl: 'https://freellm.net/providers/mistral-ai'
  },
  {
    id: 'groq',
    name: 'Groq',
    mark: 'GQ',
    color: '#ef5b3c',
    region: '海外',
    presetId: 'groq',
    tagline: '低延迟推理服务，免费层有清晰的 RPM / RPD 限额。',
    modelCount: 9,
    contextLabel: '131K 上下文',
    accessLabel: '无需信用卡',
    freeLabel: '免费层',
    limitText: '以 gpt-oss-120b 为例：30 RPM、1,000 RPD、8,000 TPM、200,000 TPD。',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openai/gpt-oss-safeguard-20b'],
    baseUrl: 'https://api.groq.com/openai/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://console.groq.com/keys',
    moreUrl: 'https://freellm.net/providers/groq'
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    mark: 'SF',
    color: '#129b84',
    region: '国内',
    presetId: 'siliconflow',
    tagline: '国内低延迟推理聚合，含 Qwen / DeepSeek 免费模型。',
    modelCount: 2,
    contextLabel: '上下文未公开',
    accessLabel: '手机号验证',
    freeLabel: '免费模型',
    limitText: '目录标注最高 1,000 RPM；实际限额会随模型变化。',
    models: ['tencent/Hunyuan-MT-7B', 'XingChenAGI/Xing4.0-29B'],
    baseUrl: 'https://api.siliconflow.cn/v1',
    compatibility: 'OpenAI 兼容',
    applyUrl: 'https://cloud.siliconflow.cn/account/ak',
    moreUrl: 'https://freellm.net/providers/siliconflow'
  }
];

const DIRECTORY = Object.freeze({
  sourceName: 'awesome-freellm-apis',
  sourceUrl: SOURCE_URL,
  snapshotDate: SNAPSHOT_DATE,
  snapshotLabel: '社区目录快照',
  verification: 'unverified',
  staleAfterDays: 30,
  disclaimer:
    '免费政策、模型 ID 与限额会变化。这些条目来自社区整理的上游快照，TokenDeck 没有逐条实测；请以服务商官网为准。',
  upstreamSummary: '上游快照统计：296+ 个免费 LLM API，来自 21 家服务商；每日同步、每 3 天探测。',
  entries: ENTRIES.map((entry) =>
    Object.freeze({
      ...entry,
      models: Object.freeze(entry.models),
      sourceName: 'awesome-freellm-apis',
      sourceUrl: SOURCE_URL,
      checkedAt: SNAPSHOT_DATE,
      verification: 'unverified'
    })
  )
});

function directoryView() {
  return {
    ...DIRECTORY,
    count: DIRECTORY.entries.length
  };
}

module.exports = { DIRECTORY, directoryView };
