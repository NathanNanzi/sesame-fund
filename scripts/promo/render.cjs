#!/usr/bin/env node
/**
 * 芝麻养基 · 宣传图渲染器
 * 把 scripts/promo/*.html 逐张渲染成 PNG，输出到 docs/promo/。
 *
 * 用法：node scripts/promo/render.cjs [只渲染某个文件名片段]
 *
 * 依赖：本机 Playwright 的 chromium。优先用项目内 playwright-core，
 * 没有则回退到本机已装的那份（见 PLAYWRIGHT_PATHS）。
 */
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'docs/promo');

const PLAYWRIGHT_PATHS = [
  'playwright-core',
  path.join(ROOT, 'node_modules/playwright-core'),
  '/Users/mimi/Documents/智能体管理中心/视频工具/Playwright/node_modules/playwright-core',
];

const CHROMIUM_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  '/Users/mimi/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
].filter(Boolean);

const JOBS = [
  { html: '01-square.html', out: '01-1x1-2048-social-cover.png', width: 2048, height: 2048 },
  { html: '02-story.html', out: '02-9x16-1530x2720-story.png', width: 1530, height: 2720 },
  { html: '03-banner.html', out: '03-16x9-2720x1530-banner.png', width: 2720, height: 1530 },
  { html: '04-icon.html', out: '04-1x1-2048-icon-brand.png', width: 2048, height: 2048 },
];

function loadPlaywright() {
  for (const p of PLAYWRIGHT_PATHS) {
    try {
      return require(p);
    } catch {}
  }
  throw new Error('找不到 playwright-core，请在本机安装 Playwright');
}

(async () => {
  const filter = process.argv[2] || '';
  const { chromium } = loadPlaywright();
  const exe = CHROMIUM_CANDIDATES.find((p) => fs.existsSync(p));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch({ executablePath: exe });
  for (const job of JOBS.filter((j) => j.html.includes(filter) || j.out.includes(filter))) {
    const page = await browser.newPage({
      viewport: { width: job.width, height: job.height },
      deviceScaleFactor: 1,
    });
    await page.goto('file://' + path.join(__dirname, job.html), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(450);
    const out = path.join(OUT_DIR, job.out);
    await page.screenshot({ path: out });
    console.log('✓', job.out, `${job.width}×${job.height}`);
    await page.close();
  }
  await browser.close();
})();
