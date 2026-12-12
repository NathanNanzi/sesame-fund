/**
 * GlobalTickerBar — 底部液态玻璃全球核心指数悬浮条
 * 点击左侧跳转指数详情页，点击右侧按钮切换下一条核心指数
 */

import { useState, useEffect } from 'react';
import { ChevronUp } from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import { fetchAllMarketIndices } from '../../services/marketDataService';
import { t, useI18n } from '../../i18n';

const TICKER_PRIORITY = ['usIXIC', 'sh000001', 'sz399006', 'hkHSTECH', 'usNDX'];

export default function GlobalTickerBar({ onOpenIndex }) {
  // 订阅语言变化
  useI18n();
  const [indices, setIndices] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const list = await fetchAllMarketIndices();
        if (!alive) return;
        const picked = TICKER_PRIORITY
          .map((id) => list.find((item) => item.id === id))
          .filter((item) => item && item.isLive);
        if (picked.length > 0) setIndices(picked);
      } catch {}
    };
    load();
    const timer = setInterval(load, 45000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (indices.length === 0) return null;

  const current = indices[activeIdx % indices.length];
  const isRise = (current.changePercent ?? 0) >= 0;
  const toneClass =
    current.changePercent > 0 ? 'text-rise' : current.changePercent < 0 ? 'text-fall' : 'text-flat';

  return (
    <div className="floating-ticker-wrap">
      <GlassSurface pill lens={false} className="apple-ticker-pill">
        <button
          type="button"
          className="apple-ticker-main"
          onClick={() => onOpenIndex?.(current)}
        >
          <span className="apple-ticker-name">{current.name}</span>
          <span className={`apple-ticker-nums tabular-nums ${toneClass}`}>
            <span>{current.value.toFixed(2)}</span>
            <span>
              {current.change >= 0 ? '+' : ''}
              {current.change.toFixed(2)}
            </span>
            <span>
              {isRise ? '+' : ''}
              {current.changePercent.toFixed(2)}%
            </span>
          </span>
        </button>

        <button
          type="button"
          className="apple-ticker-cycle"
          onClick={() => setActiveIdx((i) => (i + 1) % indices.length)}
          aria-label={t('gt.next')}
          title={t('gt.switch')}
        >
          <ChevronUp size={15} strokeWidth={2.2} />
        </button>
      </GlassSurface>
    </div>
  );
}
