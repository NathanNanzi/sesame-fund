/**
 * survey-danmaku-supply.mjs — 弹幕供给普查与冷热地图（离线自检脚本，不参与打包）
 *
 * 用途：改动弹幕召回逻辑前，先量化「每个标的的本吧真实条数」，避免凭感觉改代码。
 * 用法：node scripts/survey-danmaku-supply.mjs [--json]
 *
 * 输出：冷热地图（热 ≥8 / 温 3-7 / 冷 <3 / 空 0）+ 空屏率。
 */

const UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

const INDEX_BARS = [
  ['上证指数', 'zssh000001'],
  ['深证成指', 'zssz399001'],
  ['创业板指', 'zssz399006'],
  ['沪深300', 'zssh000300'],
  ['科创50', 'zssh000688'],
  ['中证500', 'zssh000905'],
  ['纳斯达克/纳指100', '513100'],
  ['标普500', '513500'],
  ['道琼斯', '513400'],
  ['恒生科技', '513180'],
  ['恒生指数', '159920'],
];

const SECTOR_BARS = [
  ['半导体', 'bk1036'],
  ['半导体材料', 'bk1039'],
  ['科创芯片', 'bk1109'],
  ['消费电子', 'bk1037'],
  ['酿酒', 'bk0477'],
  ['银行', 'bk0475'],
  ['证券', 'bk0473'],
  ['保险', 'bk0474'],
  ['贵金属', 'bk0732'],
  ['有色金属', 'bk0478'],
  ['人工智能', 'bk0800'],
  ['光伏设备', 'bk1031'],
  ['电池', 'bk1033'],
  ['电力', 'bk0428'],
  ['通信设备', 'bk0448'],
  ['软件开发', 'bk0737'],
  ['化学制药', 'bk0465'],
  ['航天航空', 'bk0480'],
  ['汽车整车', 'bk1029'],
  ['石油行业', 'bk0464'],
  ['煤炭行业', 'bk0437'],
  ['房地产', 'bk0451'],
  ['文化传媒', 'bk0486'],
  ['机器人', 'bk1090'],
];

async function fetchOwnCount(barCode) {
  try {
    const url = `https://gbapi.eastmoney.com/webarticlelist/api/Article/Articlelist?code=${encodeURIComponent(
      barCode
    )}&sorttype=1&pageindex=1&pagesize=45&plat=Web&version=100&product=Guba&deviceid=1&type=0`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    const json = await res.json();
    const list = (json?.re || []).filter(
      (x) =>
        !Number(x.post_top_status) &&
        String(x.stockbar_code || '').toLowerCase() === String(barCode).toLowerCase()
    );
    return list.length;
  } catch {
    return 0;
  }
}

async function main() {
  const wantJson = process.argv.includes('--json');
  const rows = [];

  for (const [name, bar] of [...INDEX_BARS, ...SECTOR_BARS]) {
    rows.push({ name, bar, own: await fetchOwnCount(bar) });
  }

  const hot = rows.filter((r) => r.own >= 8);
  const warm = rows.filter((r) => r.own >= 3 && r.own < 8);
  const cold = rows.filter((r) => r.own > 0 && r.own < 3);
  const empty = rows.filter((r) => r.own === 0);
  const emptyRate = ((empty.length / rows.length) * 100).toFixed(1);

  if (wantJson) {
    console.log(JSON.stringify({ total: rows.length, emptyRate, hot, warm, cold, empty, rows }, null, 2));
    return;
  }

  const fmt = (arr) => arr.map((r) => `${r.name}(${r.bar})=${r.own}`).join('  ');
  console.log(`\n=== 弹幕供给普查 · ${rows.length} 个标的 · 空屏率 ${emptyRate}% ===`);
  console.log(`\n[热 ≥8] ${hot.length}个\n  ${fmt(hot) || '—'}`);
  console.log(`\n[温 3-7] ${warm.length}个\n  ${fmt(warm) || '—'}`);
  console.log(`\n[冷 1-2] ${cold.length}个\n  ${fmt(cold) || '—'}`);
  console.log(`\n[空 0] ${empty.length}个\n  ${fmt(empty) || '—'}`);
  console.log('\n结论：空/冷的标的必须靠「标的族共享池」借量，否则页面会空屏。\n');
}

main();
