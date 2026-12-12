#!/usr/bin/env node
/**
 * 芝麻养基 · 真实界面截图（宣传图素材）
 *
 * 从本机 dev 环境截取三张真实界面：持有首页、收益日历、自选。
 * 做法：Playwright 打开 http://localhost:5173，用 addInitScript 在页面启动前写入
 * 一份演示账本（6 只基金 + 补录的历史日收益），让画面有真实数据，再逐张截图。
 *
 * 用法：
 *   npm run dev            # 另开一个终端
 *   node scripts/promo/capture-screens.cjs
 *
 * 注意：净值和当日盈亏来自东财公开接口，每天的数值会变；画面内容不变。
 * 演示数据只写在浏览器 localStorage 里，不影响任何真实账本。
 */
const path = require('path');
const fs = require('fs');

const PLAYWRIGHT_PATHS = [
  'playwright-core',
  path.resolve(__dirname, '../../node_modules/playwright-core'),
  '/Users/mimi/Documents/智能体管理中心/视频工具/Playwright/node_modules/playwright-core',
];

const CHROMIUM_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  '/Users/mimi/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
].filter(Boolean);

const BASE_URL = process.env.PROMO_BASE_URL || 'http://localhost:5173/';
const OUT_DIR = path.join(__dirname, 'screens');

// 2026-12-11 收盘净值（截图当天的真实净值，用于反推买入成本）
const NAV = { '005827': 1.3822, '003095': 1.8409, '161725': 0.6285, '000051': 1.5427, '012414': 0.6251, '000961': 1.4529 };

// [代码, 名称, 份额, 持有天数, 账户, 收益目标]
const FUNDS = [
  ['005827', '易方达蓝筹精选混合A', 3500, 180, 'alipay', 0.062],
  ['003095', '中欧医疗健康混合A', 1800, 120, 'tiantian', 0.094],
  ['161725', '招商中证白酒指数A', 5500, 96, 'alipay', -0.031],
  ['000051', '华夏沪深300ETF联接A', 3200, 64, 'lct', 0.128],
  ['012414', '西部利得量化成长混合A', 4300, 40, 'tiantian', 0.045],
  ['000961', '天弘沪深300指数A', 2100, 18, 'alipay', 0.021],
];

const dayStr = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return d.toISOString().slice(0, 10);
};

const accounts = {
  _v: 1,
  accounts: [
    { id: 'alipay', name: '支付宝', color: '#007aff', badge: '支', role: 'real' },
    { id: 'tiantian', name: '天天基金', color: '#ff9500', badge: '天', role: 'real' },
    { id: 'lct', name: '理财通', color: '#34c759', badge: '理', role: 'real' },
  ],
  selectedAccountId: 'all',
};

const DAILY_PNL = [32.4, -18.6, 7.2, 41.8, -12.4, 25.6, -33.2, 18.9, 52.1, -21.7, 36.5, 18.4, -9.8, 24.6];

const trades = {
  _v: 1,
  transactions: FUNDS.map(([code, name, shares, days, accountId, gain], i) => {
    const buyNav = NAV[code] / (1 + gain);
    return {
      id: 'tx' + i,
      fundCode: code,
      fundName: name,
      type: 'buy',
      status: 'confirmed',
      shares,
      amount: +(shares * buyNav).toFixed(2),
      nav: +buyNav.toFixed(4),
      fee: 0,
      accountId,
      method: 'amount',
      orderTime: `${dayStr(days)} 14:20:00`,
      confirmDate: dayStr(days - 1),
      createdAt: Date.now() - days * 86400000,
    };
  }),
  dcaPlans: [],
  pendingOrders: [],
  historicalPnl: DAILY_PNL.map((amount, i) => ({
    id: 'hp' + i,
    accountId: 'alipay',
    granularity: 'day',
    periodKey: dayStr(DAILY_PNL.length - 1 - i),
    amount,
    returnRate: null,
    note: '',
    source: 'manual',
    updatedAt: new Date().toISOString(),
  })),
};

function loadPlaywright() {
  for (const p of PLAYWRIGHT_PATHS) {
    try {
      return require(p);
    } catch {}
  }
  throw new Error('找不到 playwright-core');
}

(async () => {
  const { chromium } = loadPlaywright();
  const exe = CHROMIUM_CANDIDATES.find((p) => fs.existsSync(p));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({ executablePath: exe });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript(
    ([a, t]) => {
      localStorage.setItem('yangji-accounts', JSON.stringify(a));
      localStorage.setItem('fund-trades', JSON.stringify(t));
    },
    [accounts, trades]
  );

  const page = await ctx.newPage();
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(8000);

  // 收起风控提醒与主动提醒卡（它们会陆续弹出，所以收两轮），再等 toast 淡出
  const dismissCards = () =>
    page.evaluate(() => {
      const cards = [...document.querySelectorAll('div')].filter(
        (d) => /触及止盈线|触及止跌线|复盘已就绪|每周持仓体检/.test(d.innerText || '') && d.innerText.length < 360
      );
      for (const card of cards) {
        const btns = [...card.querySelectorAll('button,[role=button]')].filter(
          (b) => (b.innerText || '').trim().length < 3
        );
        const target = btns[btns.length - 1];
        if (target) target.click();
      }
    });
  await dismissCards();
  await page.waitForTimeout(3500);
  await dismissCards();
  await page.waitForTimeout(5000);
  await page.screenshot({ path: path.join(OUT_DIR, 'ledger-home.png') });
  console.log('✓ ledger-home.png');

  // 收益日历：等「回算历史净值收益中」结束后再截
  await page.getByRole('tab', { name: '日历' }).click({ force: true });
  // 连续三次都读不到「回算历史净值收益中」才截图，避免截到回算中的中间态
  let quiet = 0;
  for (let i = 0; i < 40; i++) {
    const txt = await page.evaluate(() => document.body.innerText);
    quiet = txt.includes('回算') ? 0 : quiet + 1;
    if (quiet >= 3) break;
    await page.waitForTimeout(2000);
  }
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT_DIR, 'pnl-calendar.png') });
  console.log('✓ pnl-calendar.png');

  // 自选
  await page.getByRole('tab', { name: '自选' }).click({ force: true });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(OUT_DIR, 'watchlist.png') });
  console.log('✓ watchlist.png');

  await browser.close();
})();
