/**
 * DCAConfigModal — 定投配置抽屉（统一 Apple iOS 26 表单规范 + Glisse 弹性 Sheet / Switch）
 */

import { useState, useEffect } from 'react';
import { Sheet, Switch } from 'glisse';
import SegmentedControl from '../ui/SegmentedControl';
import useTradeStore from '../../store/useTradeStore';
import { syncScheduledPlanNotification } from '../../utils/notificationHelper';

const DIRECTION_OPTIONS = [
  { value: 'buy', label: '定时加仓（定投）' },
  { value: 'sell', label: '定时减仓（分批止盈）' },
];

const FREQUENCY_OPTIONS = [
  { value: 'daily', label: '每日' },
  { value: 'weekly', label: '每周' },
  { value: 'biweekly', label: '双周' },
  { value: 'monthly', label: '每月' },
];

const WEEKDAY_OPTIONS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
];

const QUICK_DCA_AMOUNTS = [200, 500, 1000, 2000, 5000];

export default function DCAConfigModal({
  open = false,
  fund,
  onClose,
  defaultAccountId = 'alipay',
  defaultDirection = 'buy',
  onSaved,
}) {
  const { getDCAPlan, saveDCAPlan, removeDCAPlan } = useTradeStore();
  const targetAccountId =
    defaultAccountId && defaultAccountId !== 'all' ? defaultAccountId : 'alipay';

  const [direction, setDirection] = useState(defaultDirection === 'sell' ? 'sell' : 'buy');
  const existingPlan = getDCAPlan(fund?.code, targetAccountId, direction);

  const [amount, setAmount] = useState(existingPlan?.amount?.toString() || '500');
  const [frequency, setFrequency] = useState(existingPlan?.frequency || 'weekly');
  const [dayOfWeek, setDayOfWeek] = useState(existingPlan?.dayOfWeek || 3);
  const [dayOfMonth, setDayOfMonth] = useState(existingPlan?.dayOfMonth || 15);
  const [execTime, setExecTime] = useState(existingPlan?.execTime || '14:30');
  const [isActive, setIsActive] = useState(existingPlan?.isActive ?? true);

  useEffect(() => {
    if (!open || !fund?.code) return;
    const initDir = defaultDirection === 'sell' ? 'sell' : 'buy';
    setDirection(initDir);
  }, [open, fund?.code, defaultDirection]);

  useEffect(() => {
    if (!open || !fund?.code) return;
    const plan = getDCAPlan(fund.code, targetAccountId, direction);
    setAmount(plan?.amount?.toString() || '500');
    setFrequency(plan?.frequency || 'weekly');
    setDayOfWeek(plan?.dayOfWeek || 3);
    setDayOfMonth(plan?.dayOfMonth || 15);
    setExecTime(plan?.execTime || '14:30');
    setIsActive(plan?.isActive ?? true);
  }, [open, fund?.code, targetAccountId, direction, getDCAPlan]);

  if (!fund) return null;

  const isSell = direction === 'sell';
  const numAmount = parseFloat(amount) || 0;
  const estFee = numAmount > 0 ? (numAmount / (1 + 0.0015)) * (isSell ? 0.005 : 0.0015) : 0;
  const annualTotal =
    numAmount *
    (frequency === 'daily' ? 242 : frequency === 'weekly' ? 52 : frequency === 'biweekly' ? 26 : 12);

  const handleSave = async () => {
    if (!numAmount || numAmount < 10) return;

    const saved = saveDCAPlan({
      fundCode: fund.code,
      fundName: fund.name,
      accountId: targetAccountId,
      direction,
      amount: numAmount,
      frequency,
      dayOfWeek,
      dayOfMonth: Math.min(28, Math.max(1, parseInt(dayOfMonth, 10) || 15)),
      execTime: execTime || '14:30',
      isActive,
      startDate: existingPlan?.startDate || new Date().toISOString(),
    });
    if (saved) {
      await syncScheduledPlanNotification(saved).catch(() => {});
    }
    onSaved?.(
      `已保存「${fund.name}」${isSell ? '定时减仓' : '定时加仓'}计划（到点将生成待复核账单）`
    );
    onClose?.();
  };

  const handleDelete = () => {
    if (window.confirm(`确定取消该基金的${isSell ? '定时减仓' : '定投'}计划？`)) {
      removeDCAPlan(fund.code, targetAccountId, direction);
      onSaved?.(`已取消「${fund.name}」${isSell ? '定时减仓' : '定投'}计划`);
      onClose?.();
    }
  };

  return (
    <Sheet
      open={Boolean(open && fund)}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      title="定时加减仓设置"
      closeButton
      snapPoints={[0.92]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        <p className="sheet-subtitle-note tabular-nums">
          {fund.name} ({fund.code})
        </p>

        <div className="dca-form">
          {/* 定时方向切换 */}
          <div className="dca-field">
            <label className="dca-label">执行方向</label>
            <SegmentedControl
              aria-label="定时加减仓方向"
              size="sm"
              fullWidth
              value={direction}
              onChange={setDirection}
              options={DIRECTION_OPTIONS}
            />
          </div>

          {/* 每期金额 */}
          <div className="dca-field">
            <label className="dca-label">{isSell ? '每期计划减仓金额' : '每期定投金额'}</label>
            <div className="trade-input-wrapper">
              <span className="trade-currency">¥</span>
              <input
                type="number"
                className="trade-input trade-input-bare tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                min="10"
                step="100"
                placeholder="最低 10 元"
              />
            </div>
            <div className="quick-amounts">
              {QUICK_DCA_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  className={amount === String(amt) ? 'active' : ''}
                  onClick={() => setAmount(String(amt))}
                >
                  ¥{amt}
                </button>
              ))}
            </div>
          </div>

          {/* 定投周期 */}
          <div className="dca-field">
            <label className="dca-label">定投周期</label>
            <SegmentedControl
              aria-label="定投周期"
              size="sm"
              fullWidth
              value={frequency}
              onChange={setFrequency}
              options={FREQUENCY_OPTIONS}
            />
          </div>

          {/* 执行日选择 */}
          {frequency !== 'daily' && (
            <div className="dca-field">
              <label className="dca-label">
                {frequency === 'monthly' ? '每月执行日（1 ~ 28 号）' : '每周执行日'}
              </label>
              {frequency === 'monthly' ? (
                <div className="trade-input-wrapper">
                  <input
                    type="number"
                    className="trade-input trade-input-bare tabular-nums"
                    value={dayOfMonth}
                    onChange={(e) => setDayOfMonth(parseInt(e.target.value, 10) || 1)}
                    min="1"
                    max="28"
                  />
                  <span className="input-suffix">号</span>
                </div>
              ) : (
                <div className="dca-frequency-btns">
                  {WEEKDAY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`dca-freq-btn ${dayOfWeek === opt.value ? 'active' : ''}`}
                      onClick={() => setDayOfWeek(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 触发时间（15:00 截点前提醒并自动生成待确认账单） */}
          <div className="dca-field">
            <label className="dca-label">触发提醒时间（建议 14:30，15:00 截点前）</label>
            <div className="trade-input-wrapper">
              <input
                type="time"
                className="trade-input trade-input-bare tabular-nums"
                value={execTime}
                onChange={(e) => setExecTime(e.target.value || '14:30')}
              />
            </div>
          </div>

          {/* 启用开关 */}
          <div className="dca-toggle-field">
            <div className="dca-toggle-text">
              <span className="dca-label">启用{isSell ? '定时减仓' : '定时加仓'}计划</span>
              <span className="dca-toggle-sub">到点自动生成待确认模拟账单并推送本地通知复核</span>
            </div>
            <Switch
              aria-label="启用定时计划"
              checked={isActive}
              onCheckedChange={setIsActive}
            />
          </div>

          {/* 预估卡片 */}
          <div className="dca-preview">
            <div className="preview-row">
              <span className="preview-label">
                {isSell ? '预估每期赎回费（满7天 0.5%）' : '预估每期申购费（0.15%）'}
              </span>
              <span className="preview-value tabular-nums">¥{estFee.toFixed(2)}</span>
            </div>
            <div className="preview-row preview-row-highlight">
              <span className="preview-label">{isSell ? '预计年化减仓规模' : '预计年化投入'}</span>
              <span className="preview-value text-accent tabular-nums">
                ¥{annualTotal.toLocaleString('zh-CN', { maximumFractionDigits: 0 })}
              </span>
            </div>
          </div>

          {/* 底部满宽操作按钮 */}
          <div className="dca-actions">
            <button
              type="button"
              className={`trade-submit-btn ${isSell ? 'btn-sell' : 'btn-buy'}`}
              disabled={numAmount < 10}
              onClick={handleSave}
            >
              {existingPlan ? `更新${isSell ? '定时减仓' : '定投'}计划` : `创建${isSell ? '定时减仓' : '定投'}计划`}
            </button>
            {existingPlan && (
              <button type="button" className="trade-submit-btn btn-delete" onClick={handleDelete}>
                取消{isSell ? '定时减仓' : '定投'}计划
              </button>
            )}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
