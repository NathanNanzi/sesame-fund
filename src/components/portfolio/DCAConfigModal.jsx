/**
 * DCAConfigModal — 定投配置抽屉（统一 Apple iOS 26 表单规范 + Glisse 弹性 Sheet / Switch）
 */

import { useState, useEffect } from 'react';
import { Sheet, Switch } from 'glisse';
import SegmentedControl from '../ui/SegmentedControl';
import { t, useI18n } from '../../i18n';
import useTradeStore from '../../store/useTradeStore';
import { syncScheduledPlanNotification } from '../../utils/notificationHelper';

const DIRECTION_OPTIONS = [
  { value: 'buy', labelKey: 'dca.kind.buy' },
  { value: 'sell', labelKey: 'dca.kind.sell' },
];

const FREQUENCY_OPTIONS = [
  { value: 'daily', labelKey: 'dca.freq.daily' },
  { value: 'weekly', labelKey: 'dca.freq.weekly' },
  { value: 'biweekly', labelKey: 'dca.freq.biweekly' },
  { value: 'monthly', labelKey: 'dca.freq.monthly' },
];

const WEEKDAY_OPTIONS = [
  { value: 1, labelKey: 'pa.wd.mon' },
  { value: 2, labelKey: 'pa.wd.tue' },
  { value: 3, labelKey: 'pa.wd.wed' },
  { value: 4, labelKey: 'pa.wd.thu' },
  { value: 5, labelKey: 'pa.wd.fri' },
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
  // 订阅语言变化
  const { locale } = useI18n();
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
      t('dca.saved', {
        name: fund.name,
        kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.buyShort'),
      })
    );
    onClose?.();
  };

  const handleDelete = () => {
    if (window.confirm(t('dca.confirmCancel', { kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.invest') }))) {
      removeDCAPlan(fund.code, targetAccountId, direction);
      onSaved?.(
        t('dca.cancelled', {
          name: fund.name,
          kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.invest'),
        })
      );
      onClose?.();
    }
  };

  return (
    <Sheet
      open={Boolean(open && fund)}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      {...{ title: t('dca.title') }}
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
            <label className="dca-label">{t('dca.direction')}</label>
            <SegmentedControl
              {...{ 'aria-label': t('dca.aria.direction') }}
              size="sm"
              fullWidth
              value={direction}
              onChange={setDirection}
              options={DIRECTION_OPTIONS}
            />
          </div>

          {/* 每期金额 */}
          <div className="dca-field">
            <label className="dca-label">{isSell ? t('dca.amount.sell') : t('dca.amount.buy')}</label>
            <div className="trade-input-wrapper">
              <span className="trade-currency">¥</span>
              <input
                type="number"
                className="trade-input trade-input-bare tabular-nums"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                min="10"
                step="100"
                {...{ placeholder: t('dca.amountMin') }}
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
            <label className="dca-label">{t('dca.cycle')}</label>
            <SegmentedControl
              {...{ 'aria-label': t('dca.aria.cycle') }}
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
                {frequency === 'monthly' ? t('dca.dayOfMonth') : t('dca.dayOfWeek')}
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
                  <span className="input-suffix">{t('dca.daySuffix')}</span>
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
                      {t(opt.labelKey)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 触发时间（15:00 截点前提醒并自动生成待确认账单） */}
          <div className="dca-field">
            <label className="dca-label">{t('dca.triggerTime')}</label>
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
              <span className="dca-label">
                {t('dca.enable')} · {isSell ? t('dca.kind.sellShort') : t('dca.kind.buyShort')}
              </span>
              <span className="dca-toggle-sub">{t('dca.toggleSub')}</span>
            </div>
            <Switch
              {...{ 'aria-label': t('dca.enable') }}
              checked={isActive}
              onCheckedChange={setIsActive}
            />
          </div>

          {/* 预估卡片 */}
          <div className="dca-preview">
            <div className="preview-row">
              <span className="preview-label">
                {isSell ? t('dca.feeEstimateSell') : t('dca.feeEstimateBuy')}
              </span>
              <span className="preview-value tabular-nums">¥{estFee.toFixed(2)}</span>
            </div>
            <div className="preview-row preview-row-highlight">
              <span className="preview-label">{isSell ? t('dca.annualSell') : t('dca.annualBuy')}</span>
              <span className="preview-value text-accent tabular-nums">
                ¥{annualTotal.toLocaleString(locale, { maximumFractionDigits: 0 })}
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
              {existingPlan
                ? t('dca.updatePlan', {
                    kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.invest'),
                  })
                : t('dca.createPlan', {
                    kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.invest'),
                  })}
            </button>
            {existingPlan && (
              <button type="button" className="trade-submit-btn btn-delete" onClick={handleDelete}>
                {t('dca.cancelPlan', { kind: isSell ? t('dca.kind.sellShort') : t('dca.kind.invest') })}
              </button>
            )}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
