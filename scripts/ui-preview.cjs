'use strict';

/**
 * Render the built renderer in headless Microsoft Edge with a synthetic
 * preload bridge. This is a visual preview for docs and a CSS/JSX smoke test;
 * it does not use Electron, DPAPI, a real vault, or any real API credential.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { allProviderViews } = require('../src/core/providers.cjs');
const { directoryView } = require('../src/core/directory.cjs');
const { parseQuota } = require('../src/core/quota.cjs');
const { GATEWAY_VERSION } = require('../src/core/gateway.cjs');
const { version: APP_VERSION } = require('../package.json');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist', 'renderer');
const outDir = path.join(root, 'docs', 'screenshots');

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

function buildDemoState() {
  const now = Date.now();
  const iso = (offsetMs) => new Date(now - offsetMs).toISOString();
  const minutes = (n) => n * 60 * 1000;
  const hours = (n) => n * 60 * minutes(1);
  const days = (n) => n * 24 * hours(1);

  const deepseekQuota = {
    ...parseQuota('deepseek', {
      is_available: true,
      balance_infos: [
        { currency: 'CNY', total_balance: '36.42', granted_balance: '8.00', topped_up_balance: '28.42' }
      ]
    }),
    checkedAt: iso(hours(1))
  };
  const moonshotQuota = {
    ...parseQuota('moonshot', {
      data: { available_balance: '48.20', voucher_balance: '10.00', cash_balance: '38.20' }
    }),
    checkedAt: iso(hours(2))
  };
  const openrouterQuota = {
    ...parseQuota('openrouter', { data: { total_credits: '20', total_usage: '5.123456789' } }),
    checkedAt: iso(hours(3))
  };

  const checkOk = (model, providerId, offsetMs) => ({
    ok: true,
    status: 'ok',
    httpStatus: 200,
    detail: '端点可达，密钥通过测活。',
    model,
    providerId,
    checkedAt: iso(offsetMs)
  });

  const keys = [
    {
      id: 'demo-aihorde',
      providerId: 'aihorde',
      label: 'AI Horde 免登录',
      baseUrl: 'https://oai.aihorde.net/v1',
      models: ['koboldcpp/Llama-3.2-3B-Instruct'],
      enabled: true,
      maskedKey: '免登录',
      unreadable: false,
      keyless: true,
      anonymous: true,
      createdAt: iso(days(3)),
      updatedAt: iso(hours(1)),
      lastCheck: checkOk('koboldcpp/Llama-3.2-3B-Instruct', 'aihorde', minutes(40)),
      lastQuota: null
    },
    {
      id: 'demo-llm7',
      providerId: 'llm7',
      label: 'LLM7 匿名备用',
      baseUrl: 'https://api.llm7.io/v1',
      models: ['gpt-oss:20b'],
      enabled: true,
      maskedKey: '免登录',
      unreadable: false,
      keyless: true,
      anonymous: true,
      createdAt: iso(days(2)),
      updatedAt: iso(hours(1)),
      lastCheck: null,
      lastQuota: null
    },
    {
      id: 'demo-deepseek',
      providerId: 'deepseek',
      label: 'DeepSeek 主力',
      baseUrl: 'https://api.deepseek.com',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      enabled: true,
      maskedKey: '••••••••c9a2',
      unreadable: false,
      createdAt: iso(days(5)),
      updatedAt: iso(hours(1)),
      lastCheck: checkOk('deepseek-chat', 'deepseek', hours(1)),
      lastQuota: deepseekQuota
    },
    {
      id: 'demo-moonshot',
      providerId: 'moonshot',
      label: 'Kimi 长文本',
      baseUrl: 'https://api.moonshot.cn/v1',
      models: ['kimi-k2.5', 'kimi-k2-turbo'],
      enabled: true,
      maskedKey: '••••••••2f71',
      unreadable: false,
      createdAt: iso(days(4)),
      updatedAt: iso(hours(2)),
      lastCheck: checkOk('kimi-k2.5', 'moonshot', hours(2)),
      lastQuota: moonshotQuota
    },
    {
      id: 'demo-openrouter',
      providerId: 'openrouter',
      label: 'OpenRouter 免费模型',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: ['deepseek/deepseek-r1:free', 'qwen/qwen3-coder:free'],
      enabled: true,
      maskedKey: '••••••••b4e8',
      unreadable: false,
      createdAt: iso(days(3)),
      updatedAt: iso(hours(3)),
      lastCheck: checkOk('deepseek/deepseek-r1:free', 'openrouter', hours(3)),
      lastQuota: openrouterQuota
    },
    {
      id: 'demo-siliconflow',
      providerId: 'siliconflow',
      label: 'SiliconFlow 备用',
      baseUrl: 'https://api.siliconflow.cn/v1',
      models: ['tencent/Hunyuan-MT-7B'],
      enabled: false,
      maskedKey: '••••••••07bd',
      unreadable: false,
      createdAt: iso(days(2)),
      updatedAt: iso(days(1)),
      lastCheck: null,
      lastQuota: null
    }
  ];

  const calls = [
    {
      id: 'demo-call-1',
      at: iso(minutes(4)),
      keyId: 'demo-moonshot',
      keyLabel: 'Kimi 长文本',
      providerId: 'moonshot',
      model: 'combo:daily',
      routeName: 'daily',
      endpoint: 'chat.completions',
      stream: false,
      ok: true,
      httpStatus: 200,
      durationMs: 2186,
      upstreamMs: 1982,
      compressionMs: 54,
      overheadMs: 150,
      promptTokens: 412,
      completionTokens: 96,
      totalTokens: 508,
      error: null,
      attempts: [
        {
          keyId: 'demo-aihorde',
          keyLabel: 'AI Horde 免登录',
          providerId: 'aihorde',
          model: 'koboldcpp/Llama-3.2-3B-Instruct',
          ok: false,
          httpStatus: 429,
          durationMs: 240,
          upstreamMs: 240,
          compressionMs: 0,
          error: 'Rate limit exceeded',
          compressed: false,
          contextBeforeChars: 12680,
          contextAfterChars: null
        },
        {
          keyId: 'demo-deepseek',
          keyLabel: 'DeepSeek 主力',
          providerId: 'deepseek',
          model: 'deepseek-chat',
          ok: false,
          httpStatus: 429,
          durationMs: 286,
          upstreamMs: 232,
          compressionMs: 54,
          error: 'temporarily unavailable',
          compressed: true,
          contextBeforeChars: 12680,
          contextAfterChars: 2740
        },
        {
          keyId: 'demo-moonshot',
          keyLabel: 'Kimi 长文本',
          providerId: 'moonshot',
          model: 'kimi-k2.5',
          ok: true,
          httpStatus: 200,
          durationMs: 1510,
          upstreamMs: 1510,
          compressionMs: 0,
          error: null,
          compressed: true,
          contextBeforeChars: 12680,
          contextAfterChars: 2740
        }
      ]
    },
    { id: 'demo-call-2', at: iso(minutes(18)), keyId: 'demo-openrouter', keyLabel: 'OpenRouter 免费模型', providerId: 'openrouter', model: 'qwen/qwen3-coder:free', endpoint: 'chat.completions', stream: true, ok: true, httpStatus: 200, durationMs: 1320, promptTokens: 630, completionTokens: 210, totalTokens: 840, error: null },
    { id: 'demo-call-3', at: iso(hours(2)), keyId: 'demo-moonshot', keyLabel: 'Kimi 长文本', providerId: 'moonshot', model: 'kimi-k2.5', endpoint: 'chat.completions', stream: false, ok: true, httpStatus: 200, durationMs: 920, promptTokens: 280, completionTokens: 140, totalTokens: 420, error: null },
    {
      id: 'demo-call-4',
      at: iso(days(1) + hours(1)),
      keyId: 'demo-moonshot',
      keyLabel: 'Kimi 长文本',
      providerId: 'moonshot',
      model: 'combo:daily',
      routeName: 'daily',
      endpoint: 'chat.completions',
      stream: false,
      ok: false,
      httpStatus: 429,
      durationMs: 1230,
      upstreamMs: 1220,
      compressionMs: 0,
      overheadMs: 10,
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
      error: '组合路由的候选均返回错误：HTTP 429 rate limit exceeded',
      attempts: [
        {
          keyId: 'demo-deepseek',
          keyLabel: 'DeepSeek 主力',
          providerId: 'deepseek',
          model: 'deepseek-chat',
          ok: false,
          httpStatus: 503,
          durationMs: 340,
          upstreamMs: 340,
          compressionMs: 0,
          error: 'Service temporarily unavailable'
        },
        {
          keyId: 'demo-moonshot',
          keyLabel: 'Kimi 长文本',
          providerId: 'moonshot',
          model: 'kimi-k2.5',
          ok: false,
          httpStatus: 429,
          durationMs: 880,
          upstreamMs: 880,
          compressionMs: 0,
          error: 'Rate limit exceeded'
        }
      ]
    },
    { id: 'demo-call-5', at: iso(days(2) + hours(2)), keyId: 'demo-openrouter', keyLabel: 'OpenRouter 免费模型', providerId: 'openrouter', model: 'deepseek/deepseek-r1:free', endpoint: 'chat.completions', stream: false, ok: true, httpStatus: 200, durationMs: 1570, promptTokens: 1020, completionTokens: 360, totalTokens: 1380, error: null },
    { id: 'demo-call-6', at: iso(days(3) + hours(4)), keyId: 'demo-deepseek', keyLabel: 'DeepSeek 主力', providerId: 'deepseek', model: 'deepseek-chat', endpoint: 'chat.completions', stream: false, ok: true, httpStatus: 200, durationMs: 590, promptTokens: 256, completionTokens: 72, totalTokens: 328, error: null }
  ];

  const summary = {
    totalCalls: calls.length,
    okCalls: calls.filter((call) => call.ok).length,
    failedCalls: calls.filter((call) => !call.ok).length,
    promptTokens: 2598,
    completionTokens: 878,
    totalTokens: 3476,
    callsWithTokens: 5,
    routeCalls: calls.filter((call) => call.routeName).length,
    recoveredCalls: calls.filter((call) => call.ok && call.attempts?.some((attempt) => !attempt.ok)).length,
    callsRetained: calls.length,
    callsLimit: 200,
    lastCallAt: calls[0].at
  };

  return {
    app: {
      name: 'TokenDeck',
      version: APP_VERSION,
      platform: 'win32',
      dataDir: 'C:\\Users\\you\\AppData\\Roaming\\TokenDeck',
      dpapiAvailable: true,
      gatewayVersion: GATEWAY_VERSION
    },
    providers: allProviderViews(),
    directory: directoryView(),
    keys,
    routes: [
      {
        id: 'demo-route-daily',
        name: 'daily',
        steps: [
          { keyId: 'demo-aihorde', model: 'koboldcpp/Llama-3.2-3B-Instruct' },
          { keyId: 'demo-deepseek', model: 'deepseek-chat' },
          { keyId: 'demo-moonshot', model: 'kimi-k2.5' }
        ],
        enabled: true,
        compressOnFailover: true,
        minOutputTokens: 512,
        createdAt: iso(days(6)),
        updatedAt: iso(hours(1))
      },
      {
        id: 'demo-route-longform',
        name: 'longform',
        steps: [
          { keyId: 'demo-deepseek', model: 'deepseek-reasoner' },
          { keyId: 'demo-moonshot', model: 'kimi-k2-turbo' }
        ],
        enabled: false,
        compressOnFailover: false,
        minOutputTokens: 0,
        createdAt: iso(days(5)),
        updatedAt: iso(days(1))
      }
    ],
    gateway: {
      running: true,
      host: '127.0.0.1',
      port: 8787,
      configuredPort: 8787,
      defaultRouteId: 'demo-route-daily',
      enabled: true,
      tokenMasked: 'td_••••••••8Qm2',
      error: null,
      cooldowns: [
        {
          keyId: 'demo-aihorde',
          model: 'koboldcpp/Llama-3.2-3B-Instruct',
          until: now + 45_000,
          reason: '命中每分钟请求速率限制，30 秒后会自动重新参与路由。',
          httpStatus: 429
        }
      ]
    },
    usage: { summary, calls },
    generatedAt: new Date().toISOString()
  };
}

function serveRenderer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      try {
        const url = new URL(request.url, 'http://127.0.0.1');
        if (url.pathname === '/favicon.ico') {
          response.writeHead(204).end();
          return;
        }
        let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        if (!relative) relative = 'index.html';
        const filePath = path.resolve(dist, relative);
        if (filePath !== dist && !filePath.startsWith(`${dist}${path.sep}`)) {
          response.writeHead(403).end('Forbidden');
          return;
        }
        const body = fs.readFileSync(filePath);
        response.writeHead(200, {
          'Content-Type': mime[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        response.end(body);
      } catch {
        response.writeHead(404).end('Not found');
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error('请先执行 npm run build，再运行界面预览脚本。');
  }
  fs.mkdirSync(outDir, { recursive: true });
  const state = buildDemoState();
  const server = await serveRenderer();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.TOKENDECK_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1']
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.addInitScript((demoState) => {
      const ok = (value = {}) => Promise.resolve({ ok: true, ...value });
      window.tokenDeck = {
        getState: () => Promise.resolve(demoState),
        onStateChanged: () => () => {},
        addKey: () => ok(),
        updateKey: () => ok(),
        removeKey: () => ok(),
        setKeyEnabled: () => ok(),
        addRoute: () => ok(),
        updateRoute: () => ok(),
        setRouteEnabled: () => ok(),
        removeRoute: () => ok(),
        setDefaultRoute: () => ok(),
        clearRouteCooldown: () => ok({ cleared: true }),
        checkKey: () => ok({ result: { ok: true, status: 'ok', httpStatus: 200, detail: '演示模式', model: 'demo', providerId: 'deepseek' } }),
        queryQuota: () => ok({ result: { ok: true, supported: true, summary: '演示模式', items: [] } }),
        discoverModels: () => ok({
          catalog: {
            providerId: 'kilo',
            fetchedAt: Date.now(),
            cached: false,
            stale: false,
            models: [
              { id: 'kilo-auto/free', name: 'Kilo Auto Free', contextLength: 256000, maxOutputTokens: 32768 },
              { id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron Lightning', contextLength: 1000000, maxOutputTokens: 65000 },
              { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron Ultra', contextLength: 1000000, maxOutputTokens: 65536 },
              { id: 'scaledown/toolcall:free', name: 'Tool Call', contextLength: 1000000, maxOutputTokens: 900000 }
            ]
          }
        }),
        revealKey: () => Promise.resolve({ ok: false, error: '界面预览使用合成数据。' }),
        copyKey: () => ok(),
        setGatewayEnabled: () => ok(),
        setGatewayPort: () => ok(),
        rotateGatewayToken: () => ok(),
        copyGatewayToken: () => ok(),
        clearUsage: () => ok(),
        copyText: () => ok(),
        openExternal: () => ok(),
        openDataDir: () => ok(),
        testDpapi: () => ok({ message: '界面预览使用合成数据，未调用 Windows DPAPI。' })
      };
    }, state);

    async function reportLayout(label) {
      const result = await page.evaluate(() => {
        const viewportWidth = window.innerWidth;
        const visibleOffenders = [];
        for (const element of document.querySelectorAll('body *')) {
          const rect = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          if (!rect.width || !rect.height || style.visibility === 'hidden' || style.display === 'none') continue;
          if (rect.right <= viewportWidth + 1 && rect.left >= -1) continue;
          if (element.closest('.calls-table-wrap, .code-block, .key-modal, .route-modal, .modal-card')) continue;
          visibleOffenders.push({
            tag: element.tagName.toLowerCase(),
            className: typeof element.className === 'string' ? element.className : '',
            left: Math.round(rect.left),
            right: Math.round(rect.right),
            overflowX: style.overflowX
          });
        }
        const routeFlow = document.querySelector('.route-flow');
        const routeView = document.querySelector('.routes-view');
        const callAttempts = document.querySelector('.call-attempts-panel');
        return {
          viewportWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
          visibleOffenders: visibleOffenders.slice(0, 12),
          routeViewWidth: routeView ? Math.round(routeView.getBoundingClientRect().width) : null,
          routeViewHeight: routeView ? Math.round(routeView.getBoundingClientRect().height) : null,
          routeFlow: routeFlow
            ? {
                width: Math.round(routeFlow.getBoundingClientRect().width),
                scrollWidth: routeFlow.scrollWidth
              }
            : null,
          callAttempts: callAttempts
            ? {
                width: Math.round(callAttempts.getBoundingClientRect().width),
                scrollWidth: callAttempts.scrollWidth
              }
            : null
        };
      });
      console.log(`layout ${label}: ${JSON.stringify(result)}`);
      if (result.documentScrollWidth > result.viewportWidth + 1) {
        throw new Error(`${label} 页面出现横向溢出：viewport ${result.viewportWidth} / document ${result.documentScrollWidth}`);
      }
    }

    const routes = [
      ['overview', '总览'],
      ['keys', '密钥工作台'],
      ['directory', '免费 API 目录'],
      ['gateway', '统一调用入口'],
      ['routes', '组合路由'],
      ['usage', '用量与余额'],
      ['settings', '设置与边界']
    ];
    await page.goto(`${origin}/#overview`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.app-shell');
    await page.waitForFunction(() => document.title.includes('TokenDeck'));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);

    for (const [id, title] of routes) {
      await page.evaluate((routeId) => {
        window.location.hash = `#${routeId}`;
      }, id);
      await page.waitForFunction((expected) => document.title.startsWith(expected), title);
      await page.waitForTimeout(260);
      if (id === 'routes') {
        const budgetTags = await page.locator('.route-budget-tag').allTextContents();
        assert.ok(budgetTags.some((tag) => tag.includes('输出保底 512')), '应显示默认输出保底');
        assert.ok(budgetTags.some((tag) => tag.includes('输出保底 关')), '应显示关闭输出保底的状态');
        const cooldownPanel = page.locator('.route-cooldowns');
        assert.equal(await cooldownPanel.count(), 1, '应显示路由冷却面板');
        const cooldownText = await cooldownPanel.innerText();
        assert.match(cooldownText, /1 段候选暂时冷却/);
        assert.match(cooldownText, /HTTP 429/);
        assert.match(cooldownText, /恢复优先/);
        const widths = await cooldownPanel.evaluate((element) => [element.clientWidth, element.scrollWidth]);
        assert.ok(widths[1] <= widths[0] + 1, `冷却面板横向溢出：${widths.join(' / ')}`);
      }
      if (id === 'usage') {
        const timing = await page.locator('.calls-duration').first().innerText();
        assert.match(timing, /上游/);
        assert.match(timing, /压缩/);
        assert.match(timing, /本地/);
      }
      await page.screenshot({ path: path.join(outDir, `${id}.png`) });
      await reportLayout(id);
      console.log(`captured ${id}.png`);
    }

    await page.evaluate(() => { window.location.hash = '#keys'; });
    await page.waitForFunction(() => document.title.startsWith('密钥工作台'));
    await page.getByRole('button', { name: '添加入口' }).first().click();
    await page.waitForSelector('.key-modal');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(outDir, 'key-form.png') });
    console.log('captured key-form.png');

    await page.locator('.key-modal select').selectOption('kilo');
    await page.getByRole('button', { name: '同步 Kilo 免费模型' }).click();
    await page.waitForFunction(() => {
      const status = document.querySelector('.model-catalog-status');
      return status && status.textContent.includes('已获取');
    });
    const syncedModels = await page.locator('.key-modal textarea').inputValue();
    if (!syncedModels.includes('nvidia/nemotron-3.5-lightning:free')) {
      throw new Error('Kilo 免费模型同步后没有补进模型 ID 输入框。');
    }
    const catalogLayout = await page.evaluate(() => {
      const modal = document.querySelector('.key-modal');
      const tools = document.querySelector('.model-catalog-tools');
      const status = document.querySelector('.model-catalog-status');
      return {
        modalClientWidth: modal.clientWidth,
        modalScrollWidth: modal.scrollWidth,
        toolsClientWidth: tools.clientWidth,
        toolsScrollWidth: tools.scrollWidth,
        statusHeight: Math.round(status.getBoundingClientRect().height)
      };
    });
    if (
      catalogLayout.modalScrollWidth > catalogLayout.modalClientWidth + 1 ||
      catalogLayout.toolsScrollWidth > catalogLayout.toolsClientWidth + 1 ||
      catalogLayout.statusHeight > 60
    ) {
      throw new Error(`Kilo 模型同步控件布局溢出：${JSON.stringify(catalogLayout)}`);
    }
    console.log('layout kilo-catalog:', JSON.stringify(catalogLayout));
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(outDir, 'key-form-kilo.png') });
    console.log('captured key-form-kilo.png');

    await page.keyboard.press('Escape');
    await page.waitForSelector('.modal-backdrop', { state: 'detached' });
    await page.evaluate(() => { window.location.hash = '#routes'; });
    await page.waitForFunction(() => document.title.startsWith('组合路由'));
    await page.getByRole('button', { name: '新增路由' }).click();
    await page.waitForSelector('.route-modal');
    await page.waitForTimeout(200);
    assert.equal(
      await page.locator('.route-budget-field input').inputValue(),
      '512',
      '新路由的默认输出预算应是 512'
    );
    await page.screenshot({ path: path.join(outDir, 'route-form.png') });
    await reportLayout('route-form');
    console.log('captured route-form.png');

    if (errors.length) throw new Error(`界面渲染时出现错误：\n${errors.join('\n')}`);
    console.log(`UI preview OK: ${routes.length + 3} screenshots rendered in headless Edge from the production build with synthetic demo data.`);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
