/**
 * 开源合规与脱敏门禁不变量测试
 * 永久锁定：
 * 1. 工作区无真实 API Key、无本机绝对路径（/Users/...）、无个人邮箱与 Apple Team ID 泄露
 * 2. .gitignore 覆盖 .env、签名证书、安装包与私密配置
 * 3. LICENSE / THIRD_PARTY_NOTICES.md / SECURITY.md / CONTRIBUTING.md / docs/DATA_SOURCES.md 完备且保留上游 MIT 声明
 * 4. README.md 彻底移除 Alipay 产品品牌标题，并显式声明「仅供学习与个人记录」「不构成任何投资建议」「严禁用于商业用途」
 * 5. src/ 零竞品残留与零指令性投顾系统角色定义
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'build', 'Pods'].includes(entry.name)) continue;
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

test('开源不变量 1：核心代码、配置与文档零真实密钥、零本机私密路径、零个人邮箱与签名 Team ID', () => {
  const targets = [
    ...walkFiles(path.join(ROOT, 'src'), ['.js', '.jsx', '.css']),
    ...walkFiles(path.join(ROOT, 'docs'), ['.md']),
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'LICENSE'),
    path.join(ROOT, 'THIRD_PARTY_NOTICES.md'),
    path.join(ROOT, 'SECURITY.md'),
    path.join(ROOT, 'CONTRIBUTING.md'),
    path.join(ROOT, '.env.example'),
    path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'),
  ];

  assert.equal(fs.existsSync(path.join(ROOT, 'promo-film')), false, '公开仓不得包含 promo-film 宣传片与第三方 Logo 目录');
  assert.equal(fs.existsSync(path.join(ROOT, 'docs/v5.4.0-micro-spec.md')), false, '公开仓不得包含内部私有评审微规格文档');

  const secretPatterns = [
    /sk-(?!your-|xxxx|abc)[A-Za-z0-9_-]{20,}/,
    /AIza[0-9A-Za-z_-]{20,}/,
    /gh[po]_[A-Za-z0-9]{20,}/,
    /-----BEGIN [A-Z ]*KEY-----/,
    /\/Users\/[A-Za-z0-9_-]+/,
    /@gmail\.com/i,
    /DEVELOPMENT_TEAM\s*=\s*[A-Z0-9]{6,}/,
    /\.yangji-secrets/,
  ];

  const hits = [];
  for (const file of targets) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of secretPatterns) {
      if (pattern.test(content)) {
        hits.push(`${path.relative(ROOT, file)} matched ${pattern}`);
      }
    }
  }

  assert.deepEqual(hits, [], `发现疑似敏感信息或私密路径残留:\n${hits.join('\n')}`);
});

test('开源不变量 2：.gitignore 必须拦截环境变量、签名密钥、移动安装包与敏感配置文件', () => {
  const gitignore = readText('.gitignore');
  const requiredRules = [
    '.env',
    '.env.*',
    '!.env.example',
    '*.apk',
    '*.aab',
    '*.ipa',
    '*.keystore',
    '*.jks',
    '*.p12',
    '*.mobileprovision',
    'keystore.properties',
    'google-services.json',
    'GoogleService-Info.plist',
    'android/local.properties',
  ];

  for (const rule of requiredRules) {
    assert.ok(gitignore.includes(rule), `.gitignore 缺少关键忽略规则: ${rule}`);
  }
});

test('开源不变量 3：开源许可、上游归属声明、数据源边界与社区基础文件完整就位', () => {
  const license = readText('LICENSE');
  assert.ok(license.includes('MIT License'), 'LICENSE 必须包含 MIT 协议正文');
  assert.ok(license.includes('ZenghaoZheng'), 'LICENSE 必须保留上游原作者 ZenghaoZheng 版权声明');

  const notices = readText('THIRD_PARTY_NOTICES.md');
  assert.ok(notices.includes('ZenghaoZheng/Alipay-Fund-Investment-Recommendations'), '第三方声明必须注明上游仓库');
  assert.ok(notices.includes('echarts') && notices.includes('Apache-2.0'), '第三方声明必须列出 ECharts Apache-2.0');
  assert.ok(notices.includes('无任何隶属'), '第三方声明必须包含商标非隶属声明');

  const dataSources = readText('docs/DATA_SOURCES.md');
  assert.ok(dataSources.includes('fundgz.1234567.com.cn'), '数据源说明必须涵盖天天基金接口');
  assert.ok(dataSources.includes('qt.gtimg.cn'), '数据源说明必须涵盖腾讯财经接口');
  assert.ok(dataSources.includes('zhibo.sina.com.cn'), '数据源说明必须涵盖新浪财经接口');
  assert.ok(dataSources.includes('严禁') && dataSources.includes('商业'), '数据源说明必须明确禁止商用边界');

  assert.ok(fs.existsSync(path.join(ROOT, 'SECURITY.md')), '缺少 SECURITY.md');
  assert.ok(fs.existsSync(path.join(ROOT, 'CONTRIBUTING.md')), '缺少 CONTRIBUTING.md');
  assert.ok(fs.existsSync(path.join(ROOT, '.github/PULL_REQUEST_TEMPLATE.md')), '缺少 PR 模板');
});

test('开源不变量 4：README.md 无 Alipay 产品标题残留且包含清晰免责与禁商用声明', () => {
  const readme = readText('README.md');
  assert.equal(/^#.*Alipay/im.test(readme), false, 'README 主标题不得保留 Alipay 商标字样');
  assert.ok(readme.includes('仅供技术学习') || readme.includes('仅供学习与个人记录'), 'README 必须明确仅供学习与个人记录');
  assert.ok(readme.includes('不构成任何形式的证券/基金投资建议'), 'README 必须明确不构成投资建议');
  assert.ok(readme.includes('严禁将本项目或相关非授权接口用于任何商业'), 'README 必须明确禁止商用');
  assert.ok(readme.includes('ZenghaoZheng/Alipay-Fund-Investment-Recommendations'), 'README 必须致谢上游开源项目');
});

test('开源不变量 5：src/ 无竞品词残留，AI 提示词与策略面板具备中立非投顾边界', () => {
  const srcFiles = walkFiles(path.join(ROOT, 'src'), ['.js', '.jsx']);
  const competitorHits = [];
  for (const file of srcFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    if (/养基宝|小倍养基/.test(raw)) {
      competitorHits.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(competitorHits, [], `src/ 存在竞品词残留: ${competitorHits.join(', ')}`);

  const aiService = readText('src/services/aiService.js');
  assert.equal(aiService.includes('你是一位专业的中国公募基金投资顾问'), false, 'aiService 不得自称中国公募基金投资顾问');
  assert.equal(aiService.includes('强烈建议分批止盈'), false, 'calcStopAlert 不得输出强制指令性止盈文案');
  assert.equal(aiService.includes('建议果断止损离场'), false, 'calcStopAlert 不得输出强制指令性止损文案');
  assert.ok(aiService.includes('不构成任何投资建议'), 'aiService 提示词必须显式声明不构成投资建议');

  // 系统提示词已从视图里拆到独立模块（提示词不是界面文案，不参与 i18n）
  const promptBuilder = readText('src/services/sesamePromptBuilder.js');
  assert.ok(
    promptBuilder.includes('不构成任何证券/基金投资建议'),
    '芝麻系统提示词必须显式声明非投顾边界'
  );
  const advisorView = readText('src/components/advisor/AdvisorView.jsx');
  assert.ok(
    advisorView.includes("from '../../services/sesamePromptBuilder'"),
    'AdvisorView 必须从独立模块引入系统提示词'
  );

  const strategyPanel = readText('src/components/strategy/StrategyPanel.jsx');
  // 免责文案已进词典：断言 key 被使用 + 词典中文仍是原意
  assert.ok(strategyPanel.includes("t('sp.disclaimer')"), 'StrategyPanel 必须展示非投顾免责提示');
  const zhDictForSp = readText('src/i18n/messages/zh-CN.js');
  assert.ok(
    zhDictForSp.includes('不构成任何投资建议'),
    '词典里的免责文案必须保留非投顾表述'
  );
});
