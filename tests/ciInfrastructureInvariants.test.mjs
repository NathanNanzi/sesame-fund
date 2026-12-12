/**
 * CI 协作基础设施不变量测试
 * 永久锁定：Workflow 存在、关键门禁步骤齐全、Node 版本单一真源、不含明文密钥。
 * 目的：防止未来误删或降级 CI，导致外部贡献者 PR 失去自动验证。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const WORKFLOW_DIR = path.join(ROOT, '.github/workflows');
const CI_PATH = path.join(WORKFLOW_DIR, 'ci.yml');

function readCi() {
  return fs.readFileSync(CI_PATH, 'utf8');
}

test('CI 不变量 1：必须存在 GitHub Actions workflow 且覆盖 push main 与 pull_request', () => {
  assert.ok(fs.existsSync(WORKFLOW_DIR), '缺少 .github/workflows 目录');
  assert.ok(fs.existsSync(CI_PATH), '缺少 .github/workflows/ci.yml');

  const ci = readCi();
  assert.match(ci, /^name:\s*CI\b/m, 'workflow 必须有 name');
  assert.match(ci, /pull_request:/, '必须在 PR 上触发（外部贡献者 PR 的自动验证入口）');
  assert.match(ci, /branches:\s*\[main\]/, '必须在 push main 上触发');
  assert.match(ci, /workflow_dispatch:/, '必须支持手动触发');
  assert.match(ci, /cancel-in-progress:\s*true/, '必须有并发取消，避免浪费 Actions 额度');
});

test('CI 不变量 2：门禁步骤齐全（lint / 单测 / 构建 / Android 编译）', () => {
  const ci = readCi();

  // 与 package.json scripts 一一对应，任何一项缺失都视为门禁降级
  assert.match(ci, /npm ci/, '必须用 npm ci 保证可复现安装');
  assert.match(ci, /npm run lint/, '必须跑 lint');
  assert.match(ci, /node --test tests\/\*\.test\.mjs/, '必须跑全量单测与架构不变量');
  assert.match(ci, /npm run build/, '必须跑生产构建');

  // Android 独立 job：cap sync + gradle 单测 + assembleDebug
  assert.match(ci, /npx cap sync android/, '必须验证 Capacitor Android 同步');
  assert.match(ci, /testDebugUnitTest/, '必须跑 Android 原生单测');
  assert.match(ci, /assembleDebug/, '必须验证能打出 debug APK');
  assert.match(ci, /actions\/upload-artifact@[0-9a-f]{40}/, '必须上传构建产物便于排查（且需 pin 到 commit SHA）');
});

test('CI 不变量 2b（供应链安全）：所有 third-party action 必须 pin 到 40 位 commit SHA', () => {
  const ci = readCi();
  const usesLines = ci.split('\n').filter((l) => /^\s*uses:/.test(l));
  assert.ok(usesLines.length >= 4, '应至少使用 4 个 action（checkout/setup-node/setup-java/upload-artifact 等）');

  for (const line of usesLines) {
    assert.match(
      line,
      /uses:\s+[\w.-]+\/[\w.-]+([/\w.-]*)?@[0-9a-f]{40}(\s*#[^\n]*)*\s*$/,
      `action 必须 pin 到 40 位 commit SHA（防投毒），实测行：${line.trim()}`
    );
    assert.doesNotMatch(line, /@v\d/, `禁止使用可变 tag（如 @v4）作为 action 版本：${line.trim()}`);
  }
});

test('CI 不变量 3：Node 版本单一真源 + 零明文密钥 + 最小权限', () => {
  const ci = readCi();

  // Node 版本只能来自 .nvmrc，避免 workflow 与本地漂移
  const nvmrcPath = path.join(ROOT, '.nvmrc');
  assert.ok(fs.existsSync(nvmrcPath), '缺少 .nvmrc（Node 版本单一真源）');
  const nvmrc = fs.readFileSync(nvmrcPath, 'utf8').trim();
  assert.match(nvmrc, /^\d+(\.\d+)*$/, '.nvmrc 必须是合法版本号');
  assert.match(ci, /node-version-file:\s*\.nvmrc/, 'workflow 必须读取 .nvmrc，不得硬编码 Node 版本');

  // 最小权限
  assert.match(ci, /permissions:\s*\n\s*contents:\s*read/, 'workflow 必须声明最小权限 contents: read');

  // 零明文密钥：workflow 内不得出现 token / key 字面量
  assert.doesNotMatch(ci, /sk-[A-Za-z0-9_-]{20,}/, 'workflow 不得包含明文 API Key');
  assert.doesNotMatch(ci, /gh[pousr]_[A-Za-z0-9]{20,}/, 'workflow 不得包含明文 GitHub Token');
  assert.doesNotMatch(ci, /-----BEGIN [A-Z ]*KEY-----/, 'workflow 不得包含私钥');

  // 超时保护：避免挂死消耗额度
  assert.match(ci, /timeout-minutes:/, '每个 job 必须有 timeout-minutes');
});

test('CI 不变量 4：CONTRIBUTING.md 必须写明提交前本地自检命令（与 CI 一致）', () => {
  const contributing = fs.readFileSync(path.join(ROOT, 'CONTRIBUTING.md'), 'utf8');

  for (const cmd of ['npm run lint', 'node --test tests/*.test.mjs', 'npm run build']) {
    assert.ok(
      contributing.includes(cmd),
      `CONTRIBUTING.md 必须写明本地自检命令「${cmd}」，让贡献者在提 PR 前就能复现 CI 结果`
    );
  }
});
