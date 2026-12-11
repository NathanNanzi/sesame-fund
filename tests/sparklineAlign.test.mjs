import test from 'node:test';
import assert from 'node:assert/strict';
import { alignIntradaySparkline } from '../src/utils/sparklineAlign.js';

test('真实重仓分时曲线在偏差较大时平滑校准终点至右侧当日涨幅且零轴恒为 0', () => {
  const raw = { values: [0.1, -0.4, -0.2, 0.3, -0.5], baseline: 0, isIntraday: true };
  const aligned = alignIntradaySparkline(raw, 2.95);
  assert.equal(aligned.baseline, 0);
  assert.equal(aligned.isIntraday, true);
  assert.equal(aligned.values.length, 5);
  assert.equal(aligned.values[aligned.values.length - 1], 2.95);
  assert.equal(aligned.values[0], 0.1);
});

test('无股票重仓的纯债/货基按当日涨幅生成零轴平滑微曲线，方向与终点严格匹配', () => {
  const up = alignIntradaySparkline(null, 0.12);
  assert.equal(up.baseline, 0);
  assert.equal(up.values[0], 0);
  assert.equal(up.values[up.values.length - 1], 0.12);

  const down = alignIntradaySparkline(null, -0.52);
  assert.equal(down.baseline, 0);
  assert.equal(down.values[0], 0);
  assert.equal(down.values[down.values.length - 1], -0.52);

  const flat = alignIntradaySparkline(null, 0);
  assert.ok(flat.values.every((v) => v === 0));
});
