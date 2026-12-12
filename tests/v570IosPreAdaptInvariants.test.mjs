import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NATIVE_PROXY_ROUTES } from '../src/services/httpClient.js';
import { exportBackupJsonFile } from '../src/utils/backupExport.js';
import {
  HAPTIC_ENGINES,
  getHapticEngineOptions,
  getHapticsHardwareHint,
  getHapticsFootnote,
} from '../src/utils/haptics.js';

const ROOT = process.cwd();

test('不变量 1（iOS ATS）：所有原生代理路由 target 与 Referer 必须强制 HTTPS，零明文 HTTP', () => {
  assert.ok(Array.isArray(NATIVE_PROXY_ROUTES) && NATIVE_PROXY_ROUTES.length > 0);
  for (const route of NATIVE_PROXY_ROUTES) {
    assert.match(
      route.target,
      /^https:\/\//,
      `路由 ${route.prefix} 的 target (${route.target}) 必须使用 HTTPS 以满足 iOS ATS`
    );
    if (route.headers?.Referer) {
      assert.match(
        route.headers.Referer,
        /^https:\/\//,
        `路由 ${route.prefix} 的 Referer (${route.headers.Referer}) 必须使用 HTTPS`
      );
    }
  }
});

test('不变量 2（iOS 备份导出）：iOS 优先调起原生分享面板，取消时温和提示，不支持时降级剪贴板', async () => {
  const payload = JSON.stringify({ version: '5.6.0', funds: [] });

  // 2a) iOS 支持 Web Share files -> 走原生系统分享面板
  let sharedArgs = null;
  const shareRes = await exportBackupJsonFile(payload, 'test-backup.json', {
    isIos: true,
    navigatorObj: {
      canShare: () => true,
      share: async (args) => {
        sharedArgs = args;
      },
    },
  });
  assert.equal(shareRes.ok, true);
  assert.equal(shareRes.mode, 'share');
  assert.equal(sharedArgs?.title, 'test-backup.json');
  assert.equal(sharedArgs?.files?.length, 1);

  // 2b) iOS 用户取消分享（AbortError）-> 温和返回 cancelled，不触发复制降级
  let copyCalled = false;
  const cancelRes = await exportBackupJsonFile(payload, 'test-backup.json', {
    isIos: true,
    navigatorObj: {
      canShare: () => true,
      share: async () => {
        const err = new Error('User cancelled');
        err.name = 'AbortError';
        throw err;
      },
    },
    copyFallback: async () => {
      copyCalled = true;
      return true;
    },
  });
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.mode, 'cancelled');
  assert.equal(copyCalled, false);

  // 2c) iOS 不支持 navigator.share -> 自动降级到剪贴板复制
  let copiedContent = '';
  const fallbackRes = await exportBackupJsonFile(payload, 'test-backup.json', {
    isIos: true,
    navigatorObj: {},
    copyFallback: async (text) => {
      copiedContent = text;
      return true;
    },
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.mode, 'copy_fallback');
  assert.equal(copiedContent, payload);

  // 2d) 非 iOS 端保留标准 Blob + <a download> 路径
  let clicked = false;
  let revoked = false;
  const fakeAnchor = {
    href: '',
    download: '',
    click() {
      clicked = true;
    },
  };
  const webRes = await exportBackupJsonFile(payload, 'test-backup.json', {
    isIos: false,
    documentObj: {
      createElement: () => fakeAnchor,
      body: {
        appendChild() {},
        removeChild() {},
      },
    },
    urlObj: {
      createObjectURL: () => 'blob:mock',
      revokeObjectURL: () => {
        revoked = true;
      },
    },
  });
  assert.equal(webRes.ok, true);
  assert.equal(webRes.mode, 'download');
  assert.equal(fakeAnchor.download, 'test-backup.json');
  assert.equal(clicked, true);
  assert.equal(revoked, true);
});

test('不变量 3（跨平台文案与 Android 专属项门控）：通知文案去“安卓”硬编码，流体云/状态栏/返回键按平台隔离', () => {
  const notifSrc = fs.readFileSync(path.join(ROOT, 'src/utils/notificationHelper.js'), 'utf8');
  assert.ok(!notifSrc.includes('安卓手机'), 'notificationHelper 不应硬编码“安卓手机”');
  assert.ok(!notifSrc.includes('安卓真机'), 'notificationHelper 不应硬编码“安卓真机”');

  const mobileInitSrc = fs.readFileSync(path.join(ROOT, 'src/utils/mobileInit.js'), 'utf8');
  assert.ok(mobileInitSrc.includes('export function isIosNative()'));
  assert.ok(mobileInitSrc.includes('export function isAndroidNative()'));
  assert.ok(mobileInitSrc.includes('if (!isAndroidNative()) return;'));

  const displaySrc = fs.readFileSync(path.join(ROOT, 'src/utils/displayRefresh.js'), 'utf8');
  assert.ok(displaySrc.includes("Capacitor.getPlatform?.() !== 'android'"));
  assert.ok(displaySrc.includes("Capacitor.getPlatform?.() === 'ios'"));

  const liveSrc = fs.readFileSync(path.join(ROOT, 'src/utils/sesameLiveActivity.js'), 'utf8');
  assert.ok(liveSrc.includes("Capacitor.getPlatform?.() === 'android'"));

  const sesameSettingsSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/settings/SesameSettingsPanel.jsx'),
    'utf8'
  );
  assert.ok(sesameSettingsSrc.includes('{!isIosNative() && ('));

  const hubSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/advisor/SesameHubModal.jsx'),
    'utf8'
  );
  assert.ok(hubSrc.includes('{!isIosNative() && ('));

  const advisorSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/advisor/AdvisorView.jsx'),
    'utf8'
  );
  assert.ok(advisorSrc.includes('streaming && !isIosNative()'));
});

test('不变量 4（App Store 图标规范）：public/app-icon-1024.png 必须为 1024x1024 RGB 无 Alpha 通道 PNG', () => {
  const iconPath = path.join(ROOT, 'public/app-icon-1024.png');
  assert.ok(fs.existsSync(iconPath), '缺少 public/app-icon-1024.png');
  const buf = fs.readFileSync(iconPath);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', '不是合法 PNG 文件');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf.readUInt8(25);
  assert.equal(width, 1024, `期望宽度 1024，实测 ${width}`);
  assert.equal(height, 1024, `期望高度 1024，实测 ${height}`);
  assert.equal(colorType, 2, `期望 colorType=2 (RGB 无 Alpha)，实测 ${colorType}`);
});

test('不变量 5（iOS 原生工程基线）：Info.plist 合规项、NativeHapticsPlugin 注册与 AppIcon 资源均就绪', () => {
  const plist = fs.readFileSync(path.join(ROOT, 'ios/App/App/Info.plist'), 'utf8');
  assert.ok(plist.includes('<key>CADisableMinimumFrameDurationOnPhone</key>'));
  assert.ok(plist.includes('<key>ITSAppUsesNonExemptEncryption</key>'));
  assert.ok(plist.includes('<key>NSMicrophoneUsageDescription</key>'));
  assert.ok(plist.includes('<key>UIApplicationSceneManifest</key>'), 'iOS 27+ SDK 强制要求 UIScene 生命周期清单');
  assert.ok(!plist.includes('<key>NSAllowsArbitraryLoads</key>'), '不得放开不安全的 ATS 明文豁免');

  const appDelegate = fs.readFileSync(path.join(ROOT, 'ios/App/App/AppDelegate.swift'), 'utf8');
  assert.ok(appDelegate.includes('class SceneDelegate: UIResponder, UIWindowSceneDelegate'));

  const swiftPlugin = fs.readFileSync(
    path.join(ROOT, 'ios/App/App/NativeHapticsPlugin.swift'),
    'utf8'
  );
  assert.ok(swiftPlugin.includes('public let jsName = "NativeHaptics"'));
  assert.ok(swiftPlugin.includes('func trigger('));
  assert.ok(swiftPlugin.includes('func getCapabilities('));
  assert.ok(swiftPlugin.includes('func openExternalUrl('));
  assert.ok(swiftPlugin.includes('class SesameBridgeViewController: CAPBridgeViewController'));

  const pbxproj = fs.readFileSync(
    path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'),
    'utf8'
  );
  assert.ok(pbxproj.includes('NativeHapticsPlugin.swift in Sources'));

  const iosIconPath = path.join(
    ROOT,
    'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'
  );
  const iosIconBuf = fs.readFileSync(iosIconPath);
  assert.equal(iosIconBuf.readUInt32BE(16), 1024);
  assert.equal(iosIconBuf.readUInt32BE(20), 1024);
  assert.equal(iosIconBuf.readUInt8(25), 2);
});

test('不变量 6（iOS 触感页零竞品泄露）：iOS 端不渲染「马达驱动引擎」，零 O-Haptics / ColorOS / Android 常量文案', () => {
  assert.equal(HAPTIC_ENGINES.length, 3, 'Android 端必须保留 3 套马达引擎，不得为适配 iOS 做减法');
  assert.deepEqual(getHapticEngineOptions(true), [], 'iOS 端引擎选项必须为空集（无 Taptic 之外的可选引擎）');
  assert.equal(getHapticEngineOptions(false).length, 3, '非 iOS 端引擎选项不得退化');

  const iosSurface = [
    ...getHapticEngineOptions(true).map((o) => `${o.label}${o.hint}`),
    getHapticsHardwareHint({ isIos: true }),
    getHapticsHardwareHint({
      isIos: true,
      caps: { androidSdk: 34, manufacturer: 'OPPO', model: 'Find X8s', hasVibrator: true },
    }),
    getHapticsFootnote(true),
  ].join('\n');
  for (const word of [
    'O-Haptics',
    'ColorOS',
    'OPPO',
    'EFFECT_TICK',
    'EFFECT_CLICK',
    'Android',
    '安卓',
  ]) {
    assert.ok(!iosSurface.includes(word), `iOS 触感页文案不得出现「${word}」，实测：${iosSurface}`);
  }
  assert.ok(iosSurface.includes('Apple Taptic Engine'), 'iOS 端必须显式说明 Apple Taptic Engine');

  // 非 iOS 端文案不退化（老功能永不退化）
  assert.match(getHapticsFootnote(false), /ColorOS/);
  assert.match(
    getHapticsHardwareHint({
      isIos: false,
      caps: { androidSdk: 34, manufacturer: 'OPPO', model: 'Find X8s', hasVibrator: true },
    }),
    /OPPO Find X8s · API 34 · 线性马达已就绪/
  );

  // 组件静态锁：引擎分段控件只能在 !ios 分支渲染，组件文件零竞品文案
  const panelSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/settings/HapticsSettingsPanel.jsx'),
    'utf8'
  );
  assert.equal(
    panelSrc.split('{!ios && (').length - 1,
    1,
    '引擎控件必须且只能被一处 !ios 门控包裹'
  );
  // 文案已走 i18n：用 key 判断归属，再用词典确认中文仍是原意
  const gateAt = panelSrc.indexOf('{!ios && (');
  const engineAt = panelSrc.indexOf("t('hx.engineLabel')");
  assert.ok(gateAt >= 0, 'HapticsSettingsPanel 缺少 !ios 平台门控');
  assert.ok(engineAt > gateAt, '引擎分段控件必须落在 !ios 门控内部');
  assert.ok(panelSrc.includes('options={engineOptions}'), '引擎选项必须走平台门控的纯函数取值');

  const gatedBlock = panelSrc.slice(gateAt, panelSrc.indexOf("t('hx.intensityLabel')"));
  assert.ok(gatedBlock.includes("t('hx.engineLabel')"), '门控块必须包含引擎分段控件');
  assert.ok(!gatedBlock.includes("t('hx.tryLabel')"), '试震台不得被 iOS 门控屏蔽');
  assert.ok(!gatedBlock.includes("t('hx.sceneTitle')"), '分场景开关不得被 iOS 门控屏蔽');

  const settingsZh = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/zh-CN.js'), 'utf8');
  const settingsEn = fs.readFileSync(path.join(ROOT, 'src/i18n/messages/en-US.js'), 'utf8');
  assert.match(settingsZh, /'hx\.engineLabel':\s*'马达驱动引擎（可当场试按对比脆度）'/);
  assert.match(settingsZh, /'hx\.intensityLabel':\s*'震动幅度（轻重调节）'/);
  for (const key of ['hx.engineLabel', 'hx.intensityLabel', 'hx.tryLabel', 'hx.sceneTitle']) {
    assert.ok(settingsEn.includes(`'${key}'`), `英文词典必须补齐 ${key}`);
  }

  for (const word of ['O-Haptics', 'ColorOS', 'EFFECT_TICK', '安卓']) {
    assert.ok(!panelSrc.includes(word), `HapticsSettingsPanel.jsx 不得出现「${word}」`);
  }
  // iOS 端保留项：总开关、幅度预设/滑块、试震台、分场景开关
  for (const keep of ["t('hx.enableLabel')", "t('hx.intensityPercentAria')", "t('hx.tryLabel')", "t('hx.sceneTitle')", "t('hx.intensityAria')"]) {
    assert.ok(panelSrc.includes(keep), `iOS 端必须保留 ${keep}`);
  }
});

test('不变量 7（iOS 备份导出兜底健壮性）：剪贴板拒绝不得击穿为未捕获 rejection，文件名清洗路径分隔符/控制字符/目录穿越', async () => {
  const payload = JSON.stringify({ version: '5.6.0', funds: [] });

  // 7a) copyFallback 抛异常（剪贴板被拒 / 超大 JSON 复制失败）-> 温和降级，不得抛未捕获 rejection
  const denied = await exportBackupJsonFile(payload, 'b.json', {
    isIos: true,
    navigatorObj: {},
    copyFallback: async () => {
      throw new Error('clipboard denied');
    },
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.mode, 'unsupported');

  // 7b) copyFallback 返回 false -> 同样温和降级
  const rejected = await exportBackupJsonFile(payload, 'b.json', {
    isIos: true,
    navigatorObj: {},
    copyFallback: async () => false,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.mode, 'unsupported');

  // 7c) 危险文件名清洗：/ \ .. \0 全部消解；空名回落日期默认名
  const capture = async (filename) => {
    const anchor = { href: '', download: '', click() {} };
    const res = await exportBackupJsonFile(payload, filename, {
      isIos: false,
      documentObj: {
        createElement: () => anchor,
        body: { appendChild() {}, removeChild() {} },
      },
      urlObj: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    });
    return { res, name: anchor.download };
  };

  const dirty = await capture('../../etc/pa\u0000ss\\evil.json');
  assert.equal(dirty.res.ok, true);
  for (const bad of ['/', '\\', String.fromCharCode(0)]) {
    assert.ok(!dirty.name.includes(bad), `文件名仍含危险字符：${dirty.name}`);
  }
  assert.ok(!dirty.name.includes('..'), `文件名仍含目录穿越：${dirty.name}`);
  assert.ok(dirty.name.endsWith('.json'), `文件名后缀被破坏：${dirty.name}`);

  for (const blank of ['', '   ']) {
    const fallback = await capture(blank);
    assert.match(
      fallback.name,
      /^yangji-backup-\d{4}-\d{2}-\d{2}\.json$/,
      `空文件名必须回落默认名，实测：${fallback.name}`
    );
  }
});

test('不变量 8（Xcode 商店口径）：仅 iPhone 设备家族、版本号与 package.json 单一源头同源、外链 host 非空校验', () => {
  const pbxproj = fs.readFileSync(
    path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'),
    'utf8'
  );
  assert.ok(
    !pbxproj.includes('TARGETED_DEVICE_FAMILY = "1,2"'),
    '首版未做 iPad 专项适配，不得再声明 iPad 设备家族'
  );
  assert.equal(
    (pbxproj.match(/TARGETED_DEVICE_FAMILY = 1;/g) || []).length,
    2,
    'Debug/Release 两套配置都必须收敛为仅 iPhone'
  );

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const marketingVersions = [...pbxproj.matchAll(/MARKETING_VERSION = ([^;]+);/g)].map((m) =>
    m[1].trim()
  );
  assert.equal(marketingVersions.length, 2, 'Debug/Release 都必须设置 MARKETING_VERSION');
  for (const version of marketingVersions) {
    assert.equal(
      version,
      pkg.version,
      `MARKETING_VERSION(${version}) 必须与 package.json(${pkg.version}) 同源`
    );
    assert.notEqual(version, '1.0', '不得停留在 Xcode 默认 1.0 占位');
  }

  const gradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
  assert.ok(
    gradle.includes(`versionName "${pkg.version}"`),
    `Android versionName 必须与 package.json(${pkg.version}) 同源`
  );

  const swift = fs.readFileSync(path.join(ROOT, 'ios/App/App/NativeHapticsPlugin.swift'), 'utf8');
  assert.ok(swift.includes('scheme == "https" || scheme == "http"'), '必须继续限制仅 http/https');
  assert.ok(swift.includes('let host = url.host'), 'openExternalUrl 必须校验 url.host');
  assert.ok(swift.includes('!host.isEmpty'), 'openExternalUrl 必须拒绝 "https://" 这类空主机名 URL');
});
