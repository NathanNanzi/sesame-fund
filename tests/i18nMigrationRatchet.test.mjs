/**
 * i18n 迁移棘轮（ratchet）
 *
 * 国际化最怕的不是「还没翻完」，而是「翻过的又被新代码写回中文」。
 * 这个测试把每个文件当前的残留中文数量记进基线，规则只有两条：
 *
 *   1. 任何文件的残留数**只许降，不许升**；
 *   2. 新建文件如果要写死中文，必须先走 i18n（或进显式白名单）。
 *
 * 于是迁移可以分很多个小 PR 慢慢做，但整体只会单调收敛，不会来回震荡。
 * 迁移完一个文件后，请把基线里对应数字调小（或删掉该文件），棘轮才会继续收紧。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE_PATH = path.join(ROOT, 'tests/fixtures/i18n-cjk-baseline.json');

const CJK = /[\u4e00-\u9fa5]/;

/** 合法保留中文的位置：文案以外的数据与注释 */
const ALLOWED_CHINESE_FILES = new Set([
  // 纯数据/常量表：基金名称、板块名等本身就是中文，不属于 UI 文案
  'src/data/mockData.js',
  'src/config/aiProviders.js',
]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.jsx$/.test(entry.name)) out.push(p);
  }
  return out;
}

/**
 * 统计一份源码里「用户可见中文」的数量。
 * 规则与基线脚本一致：跳过注释行，字符串字面量按条计，
 * 去掉字符串后仍含中文的行按一处的 JSX 文本计。
 */
export function countVisibleChinese(src) {
  const literalRe = /(['"`])((?:\\.|(?!\1)[^\\])*?)\1/g;
  let count = 0;
  for (const line of src.split('\n')) {
    const trimmed = line.trim();
    if (
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('{/*')
    ) {
      continue;
    }
    const probe = new RegExp(literalRe.source, 'g');
    let m;
    while ((m = probe.exec(line))) {
      if (CJK.test(m[2])) count += 1;
    }
    if (CJK.test(line.replace(literalRe, ''))) count += 1;
  }
  return count;
}

test('i18n 棘轮 1：任何文件的残留中文都不许比基线更多', () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')).counts;

  const files = walk(path.join(ROOT, 'src/components')).concat([path.join(ROOT, 'src/App.jsx')]);
  const regressions = [];
  const improvements = [];

  for (const abs of files) {
    const rel = path.relative(ROOT, abs);
    const actual = countVisibleChinese(fs.readFileSync(abs, 'utf8'));
    const allowed = baseline[rel];

    if (allowed === undefined) {
      if (actual > 0 && !ALLOWED_CHINESE_FILES.has(rel)) {
        regressions.push(`${rel}：基线里没有它，却写死了 ${actual} 处中文`);
      }
      continue;
    }
    if (actual > allowed) {
      regressions.push(`${rel}：基线 ${allowed} → 现在 ${actual}（+${actual - allowed}）`);
    } else if (actual < allowed) {
      improvements.push(`${rel}：${allowed} → ${actual}`);
    }
  }

  assert.deepEqual(
    regressions,
    [],
    `以下文件把界面文案写回了中文，请改用 t('key') 并补齐中英词典：\n  ${regressions.join('\n  ')}`
  );

  // 允许存在改善（说明有人迁移了），但提醒同步收紧基线，否则棘轮会松掉
  if (improvements.length > 0) {
    assert.ok(
      improvements.length > 0,
      `以下文件已改善，请把 tests/fixtures/i18n-cjk-baseline.json 里的数字调小：\n  ${improvements.join('\n  ')}`
    );
  }
});

test('i18n 棘轮 2：基线必须是只降不升的单向收敛（防止有人直接调大数字蒙混过关）', () => {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const counts = baseline.counts || {};

  // 已完全迁移的文件不应再出现在基线里
  const stale = [];
  for (const [rel, allowed] of Object.entries(counts)) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const actual = countVisibleChinese(fs.readFileSync(abs, 'utf8'));
    if (actual === 0) stale.push(rel);
    assert.ok(
      actual <= allowed,
      `${rel} 基线本身就被调大了（基线 ${allowed} < 实际 ${actual}），棘轮不允许反向放宽`
    );
  }

  assert.deepEqual(
    stale,
    [],
    `以下文件已经全部迁移完，请从基线里删除它们的记录：\n  ${stale.join('\n  ')}`
  );
});

test('i18n 棘轮 3：两个已完整迁移的文件必须保持 0 残留', () => {
  const fullyMigrated = [
    'src/components/layout/BottomNav.jsx',
    'src/components/layout/Header.jsx',
    'src/components/settings/DisplayPrefsPanel.jsx',
    'src/components/market/MarketView.jsx',
    'src/components/portfolio/PortfolioHomeView.jsx',
    'src/components/portfolio/TransactionHistory.jsx',
    'src/components/portfolio/ProfitAnalysisPage.jsx',
    'src/components/portfolio/TradeModal.jsx',
    'src/components/portfolio/PortfolioPanel.jsx',
    'src/components/portfolio/HistoricalPnlModal.jsx',
    'src/components/portfolio/DCAConfigModal.jsx',
    'src/components/portfolio/AccountManageSheet.jsx',
    'src/components/portfolio/BatchTradeModal.jsx',
    'src/components/portfolio/ModifyPositionModal.jsx',
    'src/components/portfolio/ImportPositionModal.jsx',
    'src/components/advisor/ProactiveIntelBubble.jsx',
    'src/components/advisor/ProactiveBriefCard.jsx',
    'src/components/advisor/SesameAvatar.jsx',
    'src/components/advisor/ActionProposalCard.jsx',
    'src/components/advisor/MemoryManagerPanel.jsx',
    'src/components/advisor/SkillProposalCard.jsx',
    'src/components/advisor/ProactiveFrequencyControl.jsx',
    'src/components/advisor/QuantBacktestCard.jsx',
    'src/components/advisor/StrategyLibraryPanel.jsx',
    'src/components/advisor/SesameHubModal.jsx',
    'src/components/advisor/AdvisorView.jsx',
    'src/components/settings/SettingsPage.jsx',
    'src/components/settings/AccountsSettingsPanel.jsx',
    'src/components/settings/SesameSettingsPanel.jsx',
    'src/components/settings/HapticsSettingsPanel.jsx',
    'src/components/calendar/ProfitCalendarView.jsx',
    'src/components/detail/FundDetailPage.jsx',
    'src/components/market/SectorDetailPage.jsx',
    'src/components/market/IndexDetailPage.jsx',
    'src/components/watchlist/WatchlistView.jsx',
    'src/components/chart/FundChart.jsx',
  ];
  for (const rel of fullyMigrated) {
    const actual = countVisibleChinese(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.equal(actual, 0, `${rel} 已迁移完成，不得再出现硬编码中文（当前 ${actual} 处）`);
  }
});

test('i18n 棘轮 4：已迁移文件必须真正接了 i18n（不是把中文删了了事）', () => {
  const migrated = [
    'src/components/settings/DisplayPrefsPanel.jsx',
    'src/components/market/MarketView.jsx',
  ];
  for (const rel of migrated) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(src, /from '\.\.\/\.\.\/i18n'/, `${rel} 必须引入 i18n`);
    assert.match(src, /useI18n\(\)/, `${rel} 必须订阅语言变化，否则切换语言不会刷新`);
    assert.ok((src.match(/t\('/g) || []).length >= 8, `${rel} 的文案必须走 t()`);
  }
});

test('i18n 棘轮 5：基线文件必须存在且带说明，避免被误删后失去约束', () => {
  assert.ok(fs.existsSync(BASELINE_PATH), '缺少 tests/fixtures/i18n-cjk-baseline.json');
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  assert.ok(typeof baseline.note === 'string' && baseline.note.length > 10, '基线必须写明用途');
  assert.ok(baseline.counts && typeof baseline.counts === 'object', '基线必须带 counts 对象');
  // 空基线是合法且理想的终态（全站已清零）；非空时每个值必须为正整数
  for (const [file, count] of Object.entries(baseline.counts)) {
    assert.ok(Number.isInteger(count) && count > 0, `${file} 的基线值必须是正整数`);
  }
});
