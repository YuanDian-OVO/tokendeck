'use strict';

/**
 * Provider presets.
 *
 * Default model IDs are editable starting points, not a promise that a model
 * is still available. The directory snapshot and each provider's console are
 * the source of truth. No secret belongs in this file.
 */
const PROVIDERS = Object.freeze([
  {
    id: 'deepseek',
    name: 'DeepSeek 开放平台',
    shortName: 'DeepSeek',
    mark: 'DS',
    color: '#4d6bfe',
    region: '国内',
    kind: 'official',
    baseUrl: 'https://api.deepseek.com',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
    docsUrl: 'https://api-docs.deepseek.com/',
    note: 'OpenAI 兼容 · 官方余额接口',
    balance: 'deepseek',
    balanceLabel: '账户余额',
    balanceHint: ''
  },
  {
    id: 'moonshot',
    name: 'Kimi 开放平台（Moonshot）',
    shortName: 'Kimi',
    mark: 'KM',
    color: '#7c5cfc',
    region: '国内',
    kind: 'official',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModels: ['moonshot-v1-8k'],
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    docsUrl: 'https://platform.moonshot.cn/docs',
    note: 'OpenAI 兼容 · 账户余额接口',
    balance: 'moonshot',
    balanceLabel: '账户余额',
    balanceHint: ''
  },
  {
    id: 'zhipu',
    name: '智谱开放平台',
    shortName: '智谱 GLM',
    mark: 'GL',
    color: '#0f9f9a',
    region: '国内',
    kind: 'official',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModels: ['glm-4.7-flash', 'glm-4.5-flash', 'glm-4.5-air'],
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    docsUrl: 'https://docs.bigmodel.cn/',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'dashscope',
    name: '阿里云百炼（通义千问）',
    shortName: '通义千问',
    mark: 'QW',
    color: '#6957e8',
    region: '国内',
    kind: 'official',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModels: ['qwen-plus', 'qwen-turbo', 'qwen-max'],
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    docsUrl: 'https://help.aliyun.com/zh/model-studio/',
    note: 'OpenAI 兼容模式 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    shortName: '硅基流动',
    mark: 'SF',
    color: '#129b84',
    region: '国内',
    kind: 'aggregator',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModels: ['tencent/Hunyuan-MT-7B', 'XingChenAGI/Xing4.0-29B'],
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    docsUrl: 'https://docs.siliconflow.com/',
    note: 'OpenAI 兼容 · 账户余额接口',
    balance: 'siliconflow',
    balanceLabel: '账户余额',
    balanceHint: ''
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    mark: 'OR',
    color: '#6266ef',
    region: '海外',
    kind: 'aggregator',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'dots-studio/dots-3-note-preview:free',
      'stealth/crouton-alpha'
    ],
    keyUrl: 'https://openrouter.ai/workspaces/default/keys',
    docsUrl: 'https://openrouter.ai/docs',
    note: 'OpenAI 兼容 · Credits 可能需 Management Key',
    balance: 'openrouter',
    balanceLabel: 'Credits 余额',
    balanceHint: 'OpenRouter 的 Credits 接口可能需要 Management Key；普通推理 Key 可能无权查询。'
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    shortName: 'NVIDIA NIM',
    mark: 'NV',
    color: '#5c8f12',
    region: '海外',
    kind: 'aggregator',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModels: ['z-ai/glm-5.3-flash', 'poolside/laguna-xs-2.1', 'moonshotai/kimi-k3.1-pro'],
    keyUrl: 'https://build.nvidia.com/settings/api-keys',
    docsUrl: 'https://docs.api.nvidia.com/nim/',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'modelscope',
    name: '魔搭 ModelScope',
    shortName: 'ModelScope',
    mark: 'MS',
    color: '#7554e8',
    region: '国内',
    kind: 'aggregator',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    defaultModels: ['deepseek-ai/DeepSeek-V4.1-Flash', 'Qwen/Qwen3.8-Flash-Next'],
    keyUrl: 'https://modelscope.cn/my/myaccesstoken',
    docsUrl: 'https://modelscope.cn/docs/model-service/API-Inference/intro',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'groq',
    name: 'Groq',
    shortName: 'Groq',
    mark: 'GQ',
    color: '#ef5b3c',
    region: '海外',
    kind: 'aggregator',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'openai/gpt-oss-safeguard-20b'],
    keyUrl: 'https://console.groq.com/keys',
    docsUrl: 'https://console.groq.com/docs',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    shortName: 'Mistral',
    mark: 'MI',
    color: '#f06c2c',
    region: '海外',
    kind: 'official',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModels: ['mistral-small-4', 'mistral-medium-3-5-128b', 'codestral'],
    keyUrl: 'https://console.mistral.ai/api-keys',
    docsUrl: 'https://docs.mistral.ai/',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'xai',
    name: 'xAI（Grok）',
    shortName: 'xAI',
    mark: 'XA',
    color: '#384451',
    region: '海外',
    kind: 'official',
    baseUrl: 'https://api.x.ai/v1',
    defaultModels: ['grok-2-mini', 'grok-2'],
    keyUrl: 'https://console.x.ai/',
    docsUrl: 'https://docs.x.ai/docs',
    note: 'OpenAI 兼容 · 余额查询暂未接入',
    balance: null,
    balanceLabel: '',
    balanceHint: '该服务商暂未接入统一的余额查询适配器。'
  },
  {
    id: 'aihorde',
    name: 'AI Horde（OpenAI 兼容）',
    shortName: 'AI Horde',
    mark: 'AH',
    color: '#b5533c',
    region: '海外',
    kind: 'community',
    baseUrl: 'https://oai.aihorde.net/v1',
    defaultModels: ['koboldcpp/Llama-3.2-3B-Instruct'],
    maxCompletionTokens: 2048,
    keyUrl: 'https://aihorde.net/register',
    docsUrl: 'https://github.com/Haidra-Org/AI-Horde/blob/main/docs/how-to/send_chat_completions.md',
    note: '免登录 · 志愿者公共队列；匿名优先级低，速度与可用模型随在线节点变化。可留空 Key 匿名调用，也可粘贴注册账号的 Key。',
    keyless: true,
    balance: null,
    balanceLabel: '',
    balanceHint: '公共队列没有统一余额；可用性取决于在线志愿者与队列长度。'
  },
  {
    id: 'ovhcloud',
    name: 'OVHcloud AI Endpoints',
    shortName: 'OVH AI',
    mark: 'OV',
    color: '#1266c4',
    region: '海外',
    kind: 'community',
    baseUrl: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1',
    defaultModels: ['gpt-oss-120b', 'gpt-oss-20b', 'Mistral-Small-3.2-24B-Instruct-2506'],
    keyUrl: '',
    docsUrl: 'https://docs.ovhcloud.com/en/public-cloud/ai-endpoints/',
    note: '免登录体验入口 · 匿名请求共享限流；模型目录和额度由 OVHcloud 随时调整，可留空 Key 或填写自己的访问令牌。',
    keyless: true,
    balance: null,
    balanceLabel: '',
    balanceHint: '匿名体验入口没有统一余额查询；频繁调用可能返回限流。'
  },
  {
    id: 'llm7',
    name: 'LLM7.io',
    shortName: 'LLM7',
    mark: 'L7',
    color: '#c56a16',
    region: '海外',
    kind: 'community',
    baseUrl: 'https://api.llm7.io/v1',
    defaultModels: ['gpt-oss:20b', 'gpt-oss:120b', 'mistral-Nemo-Instruct-2407'],
    keyUrl: 'https://llm7.io',
    docsUrl: 'https://llm7.io',
    note: '免登录 · 公共免费额度；匿名请求可能被限流或耗尽，模型列表会变化。可留空 Key 或填写自己的令牌。',
    keyless: true,
    balance: null,
    balanceLabel: '',
    balanceHint: '公共免费额度没有统一余额查询；匿名额度可能被其他请求耗尽。'
  },
  {
    id: 'kilo',
    name: 'Kilo AI Gateway（OpenAI 兼容）',
    shortName: 'Kilo AI',
    mark: 'KI',
    color: '#6c4ac7',
    region: '海外',
    kind: 'community',
    baseUrl: 'https://api.kilo.ai/api/gateway/v1',
    defaultModels: ['kilo-auto/free'],
    maxCompletionTokens: 32768,
    modelCatalog: 'kilo-free',
    keyUrl: 'https://kilo.ai/gateway',
    docsUrl: 'https://kilo.ai/docs/gateway',
    note: '免登录 · 免费自动路由；匿名可用但仍可能限流或调整规则。提示词可能被记录并用于改进服务，不要发送敏感内容。可留空 Key，或填写自己的 Kilo 密钥。',
    keyless: true,
    balance: null,
    balanceLabel: '',
    balanceHint: '公共免费路由没有统一余额查询；可用模型、上下文与限流由 Kilo 调整。'
  },
  {
    id: 'custom',
    name: '自定义（OpenAI 兼容）',
    shortName: '自定义',
    mark: 'CU',
    color: '#5b6b73',
    region: '自定',
    kind: 'custom',
    baseUrl: '',
    defaultModels: [],
    keyUrl: '',
    docsUrl: '',
    note: '自定 Base URL · OpenAI 兼容 /chat/completions',
    balance: null,
    balanceLabel: '',
    balanceHint: '自定义服务商没有统一余额接口，TokenDeck 不会猜测余额。'
  }
].map((provider) => Object.freeze({ ...provider, defaultModels: Object.freeze(provider.defaultModels) })));

const PROVIDER_MAP = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

function getProvider(id) {
  return PROVIDER_MAP.get(id) || null;
}

function providerView(provider) {
  return {
    ...provider,
    keyless: Boolean(provider.keyless),
    hasBalance: Boolean(provider.balance)
  };
}

function allProviderViews() {
  return PROVIDERS.map(providerView);
}

module.exports = { PROVIDERS, getProvider, providerView, allProviderViews };
