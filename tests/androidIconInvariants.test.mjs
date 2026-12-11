import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const RES_DIR = path.join(ROOT, 'android/app/src/main/res');
const MANIFEST_PATH = path.join(ROOT, 'android/app/src/main/AndroidManifest.xml');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parsePngMetaAndSamplePurple(buf) {
  assert.ok(buf.subarray(0, 8).equals(PNG_SIG), '文件必须是合法 PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  const palette = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'PLTE') {
      for (let i = 0; i + 2 < data.length; i += 3) {
        palette.push([data[i], data[i + 1], data[i + 2]]);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  let purpleOrDeepBlueCount = 0;
  let totalPixels = width * height;

  // 对 8-bit RGB / RGBA / Indexed PNG 进行像素级旧折线色调扫描
  if (bitDepth === 8 && (colorType === 2 || colorType === 6 || colorType === 3)) {
    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
    const stride = width * bpp;
    const prev = new Uint8Array(stride);
    const curr = new Uint8Array(stride);

    for (let y = 0; y < height; y++) {
      const rowStart = y * (stride + 1);
      const filter = raw[rowStart];
      for (let i = 0; i < stride; i++) {
        const xVal = raw[rowStart + 1 + i];
        const a = i >= bpp ? curr[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        let recon = xVal;
        if (filter === 1) recon = (xVal + a) & 0xff;
        else if (filter === 2) recon = (xVal + b) & 0xff;
        else if (filter === 3) recon = (xVal + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          recon = (xVal + pr) & 0xff;
        }
        curr[i] = recon;
      }

      for (let x = 0; x < width; x++) {
        let g = 0;
        let b = 0;
        let a = 255;
        if (colorType === 6) {
          g = curr[x * 4 + 1];
          b = curr[x * 4 + 2];
          a = curr[x * 4 + 3];
        } else if (colorType === 2) {
          g = curr[x * 3 + 1];
          b = curr[x * 3 + 2];
        } else if (colorType === 3) {
          const entry = palette[curr[x]] || [0, 0, 0];
          [, g, b] = entry;
        }
        if (a > 128 && b > 140 && b > g + 30) {
          purpleOrDeepBlueCount++;
        }
      }
      prev.set(curr);
    }
  }

  return { width, height, purpleOrDeepBlueCount, totalPixels };
}

test('Android 图标不变量 1：Manifest 使用全新真实 SesameFundActivity 入口与 ic_sesame_fund 资源名，彻底击穿 ColorOS 桌面缓存', () => {
  const manifest = fs.readFileSync(MANIFEST_PATH, 'utf8');
  const gradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  assert.match(manifest, /android:icon="@mipmap\/ic_sesame_fund"/);
  assert.match(manifest, /android:roundIcon="@mipmap\/ic_sesame_fund_round"/);

  // MainActivity 保留 exported=true 兼容显式拉起，但不再挂 LAUNCHER
  const mainActivityMatch = manifest.match(/<activity\b(?:(?!<\/activity>|\/>)[\s\S])*?android:name="\.MainActivity"(?:(?!<\/activity>|\/>)[\s\S])*?(?:\/>|<\/activity>)/);
  assert.ok(mainActivityMatch, 'Manifest 必须保留 .MainActivity');
  assert.ok(mainActivityMatch[0].includes('android:exported="true"'));
  assert.ok(
    !mainActivityMatch[0].includes('android.intent.category.LAUNCHER'),
    'MainActivity 不得再直接挂 LAUNCHER'
  );

  // 全新真实 SesameFundActivity 直接承载 MAIN + LAUNCHER 并绑定全新 ic_sesame_fund 资源
  const launcherMatch = manifest.match(/<activity\b[^>]*android:name="\.SesameFundActivity"[\s\S]*?<\/activity>/);
  assert.ok(launcherMatch, 'Manifest 必须声明真实入口 .SesameFundActivity');
  assert.ok(launcherMatch[0].includes('android:exported="true"'));
  assert.ok(launcherMatch[0].includes('android:icon="@mipmap/ic_sesame_fund"'));
  assert.ok(launcherMatch[0].includes('android:roundIcon="@mipmap/ic_sesame_fund_round"'));
  assert.ok(launcherMatch[0].includes('android.intent.action.MAIN'));
  assert.ok(launcherMatch[0].includes('android.intent.category.LAUNCHER'));
  assert.ok(!manifest.includes('SesameLauncherActivity'), '旧缓存别名 SesameLauncherActivity 必须彻底移除');

  // Java 实体类存在且 versionCode 严格递增
  assert.ok(
    fs.existsSync(path.join(ROOT, 'android/app/src/main/java/com/shuonan/yangji/SesameFundActivity.java')),
    '缺少真实入口类 SesameFundActivity.java'
  );
  const vcMatch = gradle.match(/versionCode\s+(\d+)/);
  assert.ok(vcMatch && Number(vcMatch[1]) >= 35, `versionCode 必须 >= 35，当前=${vcMatch?.[1]}`);
  assert.ok(gradle.includes(`versionName "${pkg.version}"`), 'Android versionName 必须与 package.json 同源');
});

test('Android 图标不变量 2：Adaptive Icon XML 与暖白背景配置完整闭环，无旧深蓝折线色值', () => {
  const adaptiveXmls = [
    ['ic_sesame_fund.xml', '@mipmap/ic_sesame_fund_foreground'],
    ['ic_sesame_fund_round.xml', '@mipmap/ic_sesame_fund_foreground'],
    ['ic_sesame_launcher.xml', '@mipmap/ic_sesame_launcher_foreground'],
    ['ic_sesame_launcher_round.xml', '@mipmap/ic_sesame_launcher_foreground'],
    ['ic_app_icon.xml', '@mipmap/ic_app_icon_foreground'],
    ['ic_app_icon_round.xml', '@mipmap/ic_app_icon_foreground'],
    ['ic_launcher.xml', '@mipmap/ic_launcher_foreground'],
    ['ic_launcher_round.xml', '@mipmap/ic_launcher_foreground'],
  ];

  for (const [file, expectedFg] of adaptiveXmls) {
    const xmlPath = path.join(RES_DIR, 'mipmap-anydpi-v26', file);
    assert.ok(fs.existsSync(xmlPath), `缺少 adaptive-icon 定义：${file}`);
    const xml = fs.readFileSync(xmlPath, 'utf8');
    assert.ok(xml.includes('@drawable/ic_launcher_background'), `${file} 必须引用 @drawable/ic_launcher_background`);
    assert.ok(xml.includes(expectedFg), `${file} 必须引用 ${expectedFg}`);
  }

  const bgDrawable = fs.readFileSync(path.join(RES_DIR, 'drawable/ic_launcher_background.xml'), 'utf8');
  const bgValues = fs.readFileSync(path.join(RES_DIR, 'values/ic_launcher_background.xml'), 'utf8');
  assert.ok(bgDrawable.includes('#F9F7F1'), 'drawable/ic_launcher_background.xml 必须为暖白 #F9F7F1');
  assert.ok(bgValues.includes('#F9F7F1'), 'values/ic_launcher_background.xml 必须为暖白 #F9F7F1');
  for (const legacyHex of ['#142952', '#0C1730', '#070B18']) {
    assert.ok(!bgDrawable.includes(legacyHex), `背景不得残留旧深蓝配色 ${legacyHex}`);
  }
});

test('Android 图标不变量 3：五档密度全部 mipmap 尺寸合规、多套别名字节一致且零旧紫蓝折线像素', () => {
  const densities = {
    mdpi: [48, 108],
    hdpi: [72, 162],
    xhdpi: [96, 216],
    xxhdpi: [144, 324],
    xxxhdpi: [192, 432],
  };

  for (const [density, [legacySize, fgSize]] of Object.entries(densities)) {
    const dir = path.join(RES_DIR, `mipmap-${density}`);

    const mainSq = fs.readFileSync(path.join(dir, 'ic_sesame_fund.png'));
    const mainRd = fs.readFileSync(path.join(dir, 'ic_sesame_fund_round.png'));
    const mainFg = fs.readFileSync(path.join(dir, 'ic_sesame_fund_foreground.png'));

    const sqMeta = parsePngMetaAndSamplePurple(mainSq);
    const rdMeta = parsePngMetaAndSamplePurple(mainRd);
    const fgMeta = parsePngMetaAndSamplePurple(mainFg);

    assert.equal(sqMeta.width, legacySize);
    assert.equal(sqMeta.height, legacySize);
    assert.equal(rdMeta.width, legacySize);
    assert.equal(rdMeta.height, legacySize);
    assert.equal(fgMeta.width, fgSize);
    assert.equal(fgMeta.height, fgSize);

    assert.equal(sqMeta.purpleOrDeepBlueCount, 0, `${density} ic_sesame_fund.png 检出旧紫蓝像素`);
    assert.equal(rdMeta.purpleOrDeepBlueCount, 0, `${density} ic_sesame_fund_round.png 检出旧紫蓝像素`);
    assert.equal(fgMeta.purpleOrDeepBlueCount, 0, `${density} ic_sesame_fund_foreground.png 检出旧紫蓝像素`);

    // 同步兜底：所有旧别名与 ic_sesame_fund 必须 100% 字节一致
    for (const legacyPrefix of ['ic_sesame_launcher', 'ic_app_icon', 'ic_launcher']) {
      assert.ok(
        fs.readFileSync(path.join(dir, `${legacyPrefix}.png`)).equals(mainSq),
        `${density}/${legacyPrefix}.png 与新版图标不一致`
      );
      assert.ok(
        fs.readFileSync(path.join(dir, `${legacyPrefix}_round.png`)).equals(mainRd),
        `${density}/${legacyPrefix}_round.png 与新版图标不一致`
      );
      assert.ok(
        fs.readFileSync(path.join(dir, `${legacyPrefix}_foreground.png`)).equals(mainFg),
        `${density}/${legacyPrefix}_foreground.png 与新版图标不一致`
      );
    }
  }
});

test('Android 图标不变量 4：Web 端不残留旧深蓝折线 favicon.svg', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/favicon.svg')), '旧折线 public/favicon.svg 必须已移除');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('/app-icon.png'));
  assert.ok(!indexHtml.includes('favicon.svg'));
});
