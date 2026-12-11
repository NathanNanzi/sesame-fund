/**
 * 全项目静态 CSS 死类名回归审计脚本
 * 扫描 src/components 下全部 JSX 的静态 className，核对是否存在未定义在 src/styles/*.css 中的遗漏样式类
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const STYLE_FILES = [
  'src/styles/tokens.css',
  'src/styles/apple-glass.css',
  'src/styles/apple-stocks.css',
  'src/index.css',
];

const cssText = STYLE_FILES.map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');

// 外部组件库、状态修饰或纯语义/空钩子类白名单
const ALLOW_PREFIXES = ['lg-', 'pnl-len-', 'sq-len-', 'sq-year-len-', 'extreme-len-', 'tone-'];
const ALLOW_EXACT = new Set([
  'active',
  'selected',
  'empty',
  'rise',
  'fall',
  'flat',
  'today',
  'has-profit',
  'is-active',
  'is-hidden',
  'is-enabled',
  'is-ready',
  'is-on',
  'is-ok',
  'is-warn',
  'is-custom',
  'is-high',
  'is-full',
  'is-modal-covered',
  'is-user',
  'is-assistant',
  'is-stop',
  'is-accent',
  'primary',
  'danger',
  'checked',
  'refreshing',
  'compact',
  'tabular-nums',
  'align-right',
  'threshold-center',
  'card-alert',
  'strategy-refresh-btn',
  'nav-value',
  'nav-change',
  'quick-amount-btn',
  'index-chart-card',
  'constituents-card',
  'dist-card',
  'is-empty',
  'is-div',
]);

const UNUSED_LEGACY_FILES = new Set([
  'src/components/layout/Sidebar.jsx',
  'src/components/detail/FundDetailHeader.jsx',
  'src/components/market/GlobalTickerBar.jsx',
]);

function walk(dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walk(full));
    else if (entry.name.endsWith('.jsx')) out.push(full);
  }
  return out;
}

const jsxFiles = walk(path.join(ROOT, 'src/components')).filter(
  (f) => !UNUSED_LEGACY_FILES.has(path.relative(ROOT, f))
);
const violations = [];

for (const file of jsxFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const matches = [...content.matchAll(/className="([^"]+)"/g)];
  const missing = [];
  for (const m of matches) {
    for (const cls of m[1].split(/\s+/)) {
      if (!cls || ALLOW_EXACT.has(cls) || ALLOW_PREFIXES.some((p) => cls.startsWith(p))) continue;
      if (!cssText.includes(`.${cls}`)) {
        missing.push(cls);
      }
    }
  }
  if (missing.length > 0) {
    violations.push({
      file: path.relative(ROOT, file),
      missing: [...new Set(missing)],
    });
  }
}

if (violations.length > 0) {
  console.error('❌ 发现未定义 CSS 样式类（样式断层回归）：');
  for (const v of violations) {
    console.error(`  - ${v.file}: ${v.missing.join(', ')}`);
  }
  process.exit(1);
}

console.log(`✅ 样式回归审计通过：扫描 ${jsxFiles.length} 个组件文件，0 个未定义死类名。`);
