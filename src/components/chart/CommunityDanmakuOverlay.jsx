/**
 * CommunityDanmakuOverlay — 120Hz GPU 纯合成真实基友看盘弹幕层（v5.6.3 深度版）
 *
 * 设计与工程约束：
 * - 纯文字零微标：不附带属地/时间徽标，保持极简干净与克制 5px 多空圆点；
 * - 非均匀泊松脉冲节律：抛弃固定 1.25s 机械节拍器，按情绪簇成群涌出 + 自然留白呼吸，还原真人看盘室临场感；
 * - 3 档可调密度（清爽 2 轨 / 适中 3 轨 / 热闹 4 轨）：联动设置页实时调节，绝不走极端挡核心走势线；
 * - 全穿透零遮挡、完整不截断飘屏（0 省略号）、周末/深夜照常拉取最新实时回复与讨论。
 */

import { useState, useEffect, useRef, memo } from 'react';
import { MessageSquare, MessageSquareText, Loader2 } from 'lucide-react';
import useSettingsStore from '../../store/useSettingsStore';
import { t, useI18n } from '../../i18n';
import { fetchCommunityDanmaku } from '../../services/danmakuService';
import {
  getDanmakuDensityPreset,
  computeNextPulseDelayMs,
} from '../../utils/danmakuPulse';
import { hapticSelection } from '../../utils/haptics';

const POLL_INTERVAL_MS = 60 * 1000;

/**
 * 图表右上角一键开关按钮（默认关闭，点击切换全局开关并附轻触感反馈）
 */
export function DanmakuToggleButton({
  enabled = false,
  loading = false,
  count = 0,
  onToggle,
}) {
  // 订阅语言变化：切换语言时按钮文案即时刷新
  useI18n();
  let iconNode = <MessageSquare size={12} strokeWidth={2.1} />;
  if (enabled && loading) {
    iconNode = <Loader2 size={12} strokeWidth={2.3} className="apple-spin" />;
  } else if (enabled) {
    iconNode = <MessageSquareText size={12} strokeWidth={2.2} />;
  }

  return (
    <button
      type="button"
      className={`danmaku-toggle-btn spring-press ${enabled ? 'is-active' : ''}`}
      aria-pressed={enabled}
      aria-label={enabled ? t('dm.toggleOff') : t('dm.toggleOn')}
      onClick={() => {
        hapticSelection();
        onToggle?.(!enabled);
      }}
    >
      {iconNode}
      <span>{t('dm.label')}</span>
      {enabled && count > 0 && <em className="danmaku-toggle-count num-tabular">{count}</em>}
    </button>
  );
}

function CommunityDanmakuOverlay({
  enabled = false,
  kind = 'fund', // 'fund' | 'index' | 'sector'
  code = '',
  id = '',
  name = '',
  fallbackFundCode = '',
  fallbackFundName = '',
  fallbackStockCode = '',
  fallbackStockName = '',
  onStatusChange,
}) {
  const motionFps = useSettingsStore((s) => s.motionFps);
  const danmakuDensity = useSettingsStore((s) => s.danmakuDensity || 'balanced');
  const preset = getDanmakuDensityPreset(danmakuDensity);

  const stageRef = useRef(null);
  const [items, setItems] = useState([]);
  const [sourceName, setSourceName] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetchedOnce, setFetchedOnce] = useState(false);
  const [activeBullets, setActiveBullets] = useState([]);
  const [reducedIdx, setReducedIdx] = useState(0);

  const cursorRef = useRef(0);
  const seqRef = useRef(0);
  const laneBusyUntilRef = useRef([0, 0, 0, 0]);
  const burstRemainingRef = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const isReducedMotion =
    motionFps === 'off' ||
    (typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  // 切换基金、指数或板块时重置弹幕状态
  useEffect(() => {
    setItems([]);
    setActiveBullets([]);
    setFetchedOnce(false);
    setReducedIdx(0);
    cursorRef.current = 0;
    burstRemainingRef.current = 0;
    laneBusyUntilRef.current = [0, 0, 0, 0];
  }, [kind, code, id, name]);

  // 仅在用户主动开启弹幕时拉取并按 60 秒温和轮询（周末/深夜照常拉最新实时讨论）
  useEffect(() => {
    if (!enabled) {
      setActiveBullets([]);
      setLoading(false);
      onStatusChange?.({ loading: false, count: 0 });
      return undefined;
    }

    let cancelled = false;

    const load = async (force = false) => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setLoading(true);
      onStatusChange?.({ loading: true, count: itemsRef.current.length });
      const res = await fetchCommunityDanmaku({
        kind,
        code,
        id,
        name,
        fallbackFundCode,
        fallbackFundName,
        fallbackStockCode,
        fallbackStockName,
        force,
        maxItems: 36,
      }).catch(() => ({ ok: false, items: [], sourceName: '' }));
      if (cancelled) return;
      const list = Array.isArray(res?.items) ? res.items : [];
      setItems(list);
      setSourceName(res?.sourceName || t('dm.source'));
      setFetchedOnce(true);
      setLoading(false);
      onStatusChange?.({ loading: false, count: list.length });
    };

    load(false);
    const pollTimer = window.setInterval(() => load(true), POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
    };
  }, [enabled, kind, code, id, name, fallbackFundCode, fallbackStockCode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 减弱动态模式：每 3.4 秒柔和轮换 1 条完整短评胶囊
  useEffect(() => {
    if (!enabled || !isReducedMotion || items.length <= 1) return undefined;
    const t = window.setInterval(() => {
      setReducedIdx((n) => (n + 1) % items.length);
    }, 3400);
    return () => window.clearInterval(t);
  }, [enabled, isReducedMotion, items.length]);

  // 正常模式：非均匀泊松脉冲节律 + 可调密度多轨防追尾调度器
  useEffect(() => {
    if (!enabled || isReducedMotion || items.length === 0) {
      setActiveBullets([]);
      return undefined;
    }

    const activePreset = getDanmakuDensityPreset(danmakuDensity);
    const laneCount = activePreset.lanes;
    laneBusyUntilRef.current = Array.from({ length: laneCount }, () => 0);
    burstRemainingRef.current = 0;

    let cancelled = false;
    let pulseTimer = 0;

    const spawnOne = (preferredLane = -1) => {
      if (cancelled) return false;
      const pool = itemsRef.current;
      if (!pool || pool.length === 0) return false;

      const now = Date.now();
      const stageWidth = stageRef.current?.clientWidth || 340;

      // 选择最早空闲的轨道（防同轨重叠）
      let lane = preferredLane;
      if (lane < 0 || lane >= laneCount || laneBusyUntilRef.current[lane] > now) {
        let bestLane = -1;
        let earliest = Infinity;
        for (let i = 0; i < laneCount; i++) {
          if (laneBusyUntilRef.current[i] <= now && laneBusyUntilRef.current[i] < earliest) {
            earliest = laneBusyUntilRef.current[i];
            bestLane = i;
          }
        }
        if (bestLane < 0) return false;
        lane = bestLane;
      }

      const item = pool[cursorRef.current % pool.length];
      cursorRef.current += 1;

      const textLen = item.text.length;
      const estBulletPx = 30 + textLen * 12.2;
      const totalTravelPx = stageWidth + estBulletPx + 36;
      const speedPxPerSec = activePreset.speedPxPerSec;
      const durationSec = Number(Math.min(18.5, Math.max(6.8, totalTravelPx / speedPxPerSec)).toFixed(2));
      const actualSpeed = totalTravelPx / durationSec;
      const clearTimeMs = ((estBulletPx + 46) / Math.max(38, actualSpeed)) * 1000;
      laneBusyUntilRef.current[lane] = now + Math.max(1750, clearTimeMs);

      const uid = `b-${++seqRef.current}`;
      setActiveBullets((prev) => {
        const cap = activePreset.maxActive;
        const trimmed = prev.length >= cap ? prev.slice(-(cap - 1)) : prev;
        return [
          ...trimmed,
          {
            uid,
            lane,
            text: item.text,
            sentiment: item.sentiment || 'neutral',
            durationSec,
            stageWidth,
          },
        ];
      });
      return true;
    };

    // 开场按当前密度错峰涌出首批弹幕，立刻建立看盘氛围
    const initTimers = activePreset.initDelaysMs.map((ms, idx) =>
      window.setTimeout(() => spawnOne(idx), ms)
    );

    // 递归非均匀脉冲调度：情绪共振时连发 2~3 条，随后自然留白呼吸
    const scheduleNextPulse = () => {
      if (cancelled) return;
      const { delayMs, nextBurstRemaining } = computeNextPulseDelayMs(
        danmakuDensity,
        burstRemainingRef.current
      );
      burstRemainingRef.current = nextBurstRemaining;
      pulseTimer = window.setTimeout(() => {
        if (cancelled) return;
        spawnOne(-1);
        scheduleNextPulse();
      }, delayMs);
    };

    const startPulseTimer = window.setTimeout(
      scheduleNextPulse,
      (activePreset.initDelaysMs.at(-1) || 1200) + 420
    );

    return () => {
      cancelled = true;
      initTimers.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(startPulseTimer);
      window.clearTimeout(pulseTimer);
    };
  }, [enabled, isReducedMotion, items.length, kind, code, id, name, danmakuDensity]);

  if (!enabled) return null;

  return (
    <div
      ref={stageRef}
      className={`danmaku-overlay-stage density-${preset.id}`}
      aria-live="off"
      {...{ 'aria-label': t('dm.aria') }}
    >
      {isReducedMotion ? (
        items.length > 0 && (
          <div className="danmaku-reduced-bar">
            <span className={`danmaku-pill tone-${items[reducedIdx % items.length]?.sentiment || 'neutral'}`}>
              <i className="danmaku-dot" aria-hidden="true" />
              <span>{items[reducedIdx % items.length]?.text}</span>
            </span>
          </div>
        )
      ) : (
        activeBullets.map((b) => (
          <div
            key={b.uid}
            className={`danmaku-pill danmaku-flying tone-${b.sentiment}`}
            style={{
              '--dm-lane': b.lane,
              '--dm-duration': `${b.durationSec}s`,
              '--dm-stage-w': `${b.stageWidth}px`,
            }}
            onAnimationEnd={() => {
              setActiveBullets((prev) => prev.filter((x) => x.uid !== b.uid));
            }}
          >
            <i className="danmaku-dot" aria-hidden="true" />
            <span>{b.text}</span>
          </div>
        ))
      )}

      {fetchedOnce && !loading && items.length === 0 && (
        <div className="danmaku-empty-pill">{t('dm.empty')}</div>
      )}

      {items.length > 0 && (
        <div className="danmaku-source-badge">
          {t('dm.sourceNote', { source: sourceName || t('dm.source') })}
        </div>
      )}
    </div>
  );
}

export default memo(CommunityDanmakuOverlay);
