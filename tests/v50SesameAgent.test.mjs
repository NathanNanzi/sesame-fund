/**
 * v5.0.0 芝麻形象状态机、长期记忆库直控（含 1 键撤销）与自定义快捷指令单元测试
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import useSesameStore, {
  DEFAULT_SESAME_SHORTCUTS,
  deriveSesameAvatarState,
} from '../src/store/useSesameStore.js';
import {
  executeMemoryAction,
  undoExecutedAction,
} from '../src/services/agentActionEngine.js';

test('deriveSesameAvatarState — 3 态切换：idle / working / acting 精确派生', () => {
  // 1. 待机态
  const idle = deriveSesameAvatarState({
    streaming: false,
    scanningIntel: false,
    activeToolName: '',
    hasApiKey: true,
  });
  assert.equal(idle.state, 'idle');
  assert.equal(idle.tone, 'online');
  assert.match(idle.statusText, /在线/);

  // 2. 巡检一手情报 → working
  const intel = deriveSesameAvatarState({ scanningIntel: true });
  assert.equal(intel.state, 'working');
  assert.match(intel.statusText, /情报/);

  // 3. 查持仓只读工具 → working
  const readTool = deriveSesameAvatarState({
    streaming: true,
    activeToolName: 'query_holdings_xray',
  });
  assert.equal(readTool.state, 'working');
  assert.match(readTool.statusText, /重仓/);

  // 4. 深度推理思考 → working
  const reasoning = deriveSesameAvatarState({
    streaming: true,
    reasoningChars: 120,
  });
  assert.equal(reasoning.state, 'working');
  assert.match(reasoning.statusText, /推演/);

  // 5. 帮用户写操作（加自选/改持仓/写记忆）→ acting
  const actTool = deriveSesameAvatarState({
    streaming: true,
    activeToolName: 'manage_watchlist',
  });
  assert.equal(actTool.state, 'acting');
  assert.match(actTool.statusText, /自选/);

  // 6. 写操作刚落地 3.8 秒内保持 acting 庆祝反馈
  const now = Date.now();
  const postAct = deriveSesameAvatarState({
    streaming: false,
    actingUntilTs: now + 2000,
    nowTs: now,
  });
  assert.equal(postAct.state, 'acting');
  assert.match(postAct.statusText, /办妥/);
});

test('useSesameStore + executeMemoryAction — 长期记忆写入、去重、查询、删除与 1 键撤销', () => {
  useSesameStore.getState().clearMemories();

  // Agent 写入记忆
  const addRes = executeMemoryAction(
    { action: 'add', content: '偏好低波红利底仓，单基仓位不超过30%', category: 'risk' },
    { sesameStore: useSesameStore.getState() }
  );
  assert.equal(addRes.ok, true);
  assert.equal(addRes.receipt.kind, 'memory');
  assert.equal(addRes.receipt.undoKind, 'sesame');
  assert.equal(useSesameStore.getState().memories.length, 1);
  assert.equal(useSesameStore.getState().memories[0].source, 'agent');

  // 重复写入自动去重
  useSesameStore.getState().addMemory({
    content: '偏好低波红利底仓，单基仓位不超过30%',
    category: 'risk',
    source: 'user',
  });
  assert.equal(useSesameStore.getState().memories.length, 1);

  // 查询记忆
  const qRes = executeMemoryAction(
    { action: 'query' },
    { sesameStore: useSesameStore.getState() }
  );
  assert.equal(qRes.ok, true);
  assert.equal(qRes.queryResult.count, 1);

  // 一键撤销恢复为空
  const undone = undoExecutedAction(addRes.receipt.undoKind, addRes.receipt.undoSnapshot, {
    sesameStore: useSesameStore.getState(),
  });
  assert.equal(undone, true);
  assert.equal(useSesameStore.getState().memories.length, 0);

  // 重新写入并按关键词删除 + 撤销恢复
  useSesameStore.getState().addMemory({
    content: '支付宝是实盘账户，天天基金是模拟盘',
    category: 'account',
    source: 'user',
  });
  const delRes = executeMemoryAction(
    { action: 'remove', content: '模拟盘' },
    { sesameStore: useSesameStore.getState() }
  );
  assert.equal(delRes.ok, true);
  assert.equal(useSesameStore.getState().memories.length, 0);

  const restored = undoExecutedAction(delRes.receipt.undoKind, delRes.receipt.undoSnapshot, {
    sesameStore: useSesameStore.getState(),
  });
  assert.equal(restored, true);
  assert.equal(useSesameStore.getState().memories.length, 1);
});

test('useSesameStore — 快捷指令开关、新增自定义指令、删除与恢复默认', () => {
  useSesameStore.getState().resetShortcuts();
  const defaults = useSesameStore.getState().shortcuts;
  assert.equal(defaults.length, DEFAULT_SESAME_SHORTCUTS.length);
  const initialEnabled = defaults.filter((s) => s.enabled).length;
  assert.equal(initialEnabled, 4);

  // 开关某项内置指令
  useSesameStore.getState().toggleShortcut('review');
  assert.equal(
    useSesameStore.getState().shortcuts.find((s) => s.id === 'review')?.enabled,
    true
  );

  // 新增自定义指令
  const created = useSesameStore.getState().addCustomShortcut({
    label: '尾盘核对',
    prompt: '帮我核对今天 15:00 前所有持仓的涨跌与量化触发情况',
  });
  assert.ok(created?.id);
  assert.equal(created.builtIn, false);
  assert.equal(created.enabled, true);

  // 删除自定义指令（内置指令不可删）
  useSesameStore.getState().removeShortcut('quant');
  assert.ok(useSesameStore.getState().shortcuts.some((s) => s.id === 'quant'));
  useSesameStore.getState().removeShortcut(created.id);
  assert.equal(
    useSesameStore.getState().shortcuts.some((s) => s.id === created.id),
    false
  );
});
