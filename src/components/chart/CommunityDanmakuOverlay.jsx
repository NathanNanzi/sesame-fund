/**
 * CommunityDanmakuOverlay — 120Hz GPU 纯合成真实基友看盘弹幕层（v5.6.3）
 *
 * 设计与工程约束：
 * - 默认关闭：仅当用户手动点击图表右上角「弹幕」按钮（enabled=true）才拉取外部公开社区讨论，零静默流量。
 * - 全穿透零遮挡：pointer-events: none，不拦截分时/K 线手势滑动与磁吸游标；轨道限定在图表上半区，不挡 X 轴。
 * - 防重叠 3 轨调度：按文字长度估算占位时间错峰发射，活跃 DOM 恒 ≤ 9 个，纯 translate3d 120Hz 零掉帧。
 * - 减弱动态适配：motionFps === 'off' 或系统开启 prefers-reduced-motion 时退化为单条静态轮播胶囊。
 */

import { useState, useEffect, useRef, memo } from 'react';
import { MessageSquare, MessageSquareText, Loader2 } from 'lucide-react';
import useSettingsStore from '../../store/useSettingsStore';
import { fetchCommunityDanmaku } from '../../services/danmakuService';
import { hapticSelection } from '../../utils/haptics';

const LANE_COUNT = 3;
const POLL_INTERVAL_MS = 90 * 1000;
const SPAWN_TICK_MS = 1250;

/**
 * 图表右上角一键开关按钮（默认关闭，点击切换开关并附轻触感反馈）
 */
export function DanmakuToggleButton({
  enabled = false,
  loading = false,
  count = 0,
  onToggle,
}) {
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
      aria-label={enabled ? '关闭基友弹幕' : '开启基友实时弹幕'}
      onClick={() => {
        hapticSelection();
        onToggle?.(!enabled);
      }}
    >
      {iconNode}
      <span>弹幕</span>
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
  const stageRef = useRef(null);
  const [items, setItems] = useState([]);
  const [sourceName, setSourceName] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetchedOnce, setFetchedOnce] = useState(false);
  const [activeBullets, setActiveBullets] = useState([]);
  const [reducedIdx, setReducedIdx] = useState(0);

  const cursorRef = useRef(0);
  const seqRef = useRef(0);
  const laneBusyUntilRef = useRef([0, 0, 0]);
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
    laneBusyUntilRef.current = [0, 0, 0];
  }, [kind, code, id, name]);

  // 仅在用户主动开启弹幕时才发请求与温和轮询，关闭状态 0 网络请求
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
      setSourceName(res?.sourceName || '东方财富公开社区');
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

  // 减弱动态模式：每 3.6 秒柔和轮换 1 条静态短评胶囊
  useEffect(() => {
    if (!enabled || !isReducedMotion || items.length <= 1) return undefined;
    const t = window.setInterval(() => {
      setReducedIdx((n) => (n + 1) % items.length);
    }, 3600);
    return () => window.clearInterval(t);
  }, [enabled, isReducedMotion, items.length]);

  // 正常模式：3 轨错峰防重叠调度器
  useEffect(() => {
    if (!enabled || isReducedMotion || items.length === 0) {
      setActiveBullets([]);
      return undefined;
    }

    const spawnOne = (preferredLane = -1) => {
      const pool = itemsRef.current;
      if (!pool || pool.length === 0) return;

      const now = Date.now();
      const stageWidth = stageRef.current?.clientWidth || 340;

      // 选择最早空闲的轨道
      let lane = preferredLane;
      if (lane < 0 || lane >= LANE_COUNT || laneBusyUntilRef.current[lane] > now) {
        let bestLane = -1;
        let earliest = Infinity;
        for (let i = 0; i < LANE_COUNT; i++) {
          if (laneBusyUntilRef.current[i] <= now && laneBusyUntilRef.current[i] < earliest) {
            earliest = laneBusyUntilRef.current[i];
            bestLane = i;
          }
        }
        if (bestLane < 0) return;
        lane = bestLane;
      }

      const item = pool[cursorRef.current % pool.length];
      cursorRef.current += 1;

      const textLen = item.text.length;
      // 完整不截断弹幕：按真实字数估算全宽度并以恒定舒适线速度（~58px/s）匀速滑过，杜绝长弹幕飞车或同轨追尾
      const estBulletPx = 30 + textLen * 12.2;
      const totalTravelPx = stageWidth + estBulletPx + 36;
      const speedPxPerSec = 58;
      const durationSec = Number(Math.min(18.5, Math.max(7.4, totalTravelPx / speedPxPerSec)).toFixed(2));
      const actualSpeed = totalTravelPx / durationSec;
      const clearTimeMs = ((estBulletPx + 52) / Math.max(36, actualSpeed)) * 1000;
      laneBusyUntilRef.current[lane] = now + Math.max(2200, clearTimeMs);

      const uid = `b-${++seqRef.current}`;
      setActiveBullets((prev) => {
        const trimmed = prev.length >= 9 ? prev.slice(-8) : prev;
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
    };

    // 开启瞬间错峰立即发射 3 条，消除等待空窗
    const initTimers = [
      window.setTimeout(() => spawnOne(0), 60),
      window.setTimeout(() => spawnOne(1), 850),
      window.setTimeout(() => spawnOne(2), 1650),
    ];
    const tickTimer = window.setInterval(() => spawnOne(-1), SPAWN_TICK_MS);

    return () => {
      initTimers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(tickTimer);
    };
  }, [enabled, isReducedMotion, items.length, kind, code, id]);

  if (!enabled) return null;

  return (
    <div
      ref={stageRef}
      className="danmaku-overlay-stage"
      aria-live="off"
      aria-label="真实基友看盘弹幕"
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
        <div className="danmaku-empty-pill">暂无最新基友讨论</div>
      )}

      {items.length > 0 && (
        <div className="danmaku-source-badge">
          {sourceName || '东方财富公开社区'} · 仅供参考
        </div>
      )}
    </div>
  );
}

export default memo(CommunityDanmakuOverlay);
