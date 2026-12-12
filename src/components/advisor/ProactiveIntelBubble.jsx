/**
 * ProactiveIntelBubble — 智囊聊天流内的「一手情报主动简报」专属卡片
 * - 与普通用户问答清晰区分：顶栏标注一手来源、时间、人设与综合影响分
 * - 完整透明溯源：命中的持仓基金与占比 + 盘面 Priced-In 交叉校验结果 + 可展开一手原文摘录
 * - 混合主动交互（Mixed-Initiative）：一键「围绕此条深聊」或「查看关联基金」
 */

import { useState, useMemo } from 'react';
import {
  Radio,
  FileCheck2,
  FileText,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  MessageSquarePlus,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { resolveIntelOfficialLinks } from '../../utils/intelSourceLinks';
import { openExternalUrl } from '../../utils/externalLink';
import { hapticLight, hapticSelection } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

function formatShortTime(raw) {
  if (!raw) return '';
  const s = String(raw).replace('T', ' ').slice(5, 16);
  return s;
}

export default function ProactiveIntelBubble({
  intel,
  content,
  onDeepDive,
  onOpenFund,
}) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const [showRaw, setShowRaw] = useState(false);

  const officialLinks = useMemo(() => resolveIntelOfficialLinks(intel), [intel]);

  if (!intel) return null;

  const isStatutory = intel.primaryLevel === 'statutory';
  const pricedStatus = intel.pricedIn?.status || 'normal';
  const topFund = intel.matchedFunds?.[0] || null;
  const { sourceUrl, pdfUrl, domainLabel } = officialLinks;

  const handleOpenOfficial = (e, url) => {
    e.preventDefault();
    hapticLight();
    openExternalUrl(url);
  };

  return (
    <div className={`intel-brief-card ${isStatutory ? 'is-statutory' : 'is-wire'}`}>
      {/* 顶栏：一手来源 + 发布时间 + 人设标识 */}
      <div className="intel-brief-head">
        <span className={`intel-source-pill ${isStatutory ? 'is-statutory' : ''}`}>
          {isStatutory ? <FileCheck2 size={11} strokeWidth={2.3} /> : <Radio size={11} strokeWidth={2.3} />}
          <span>{intel.sourceLabel}</span>
        </span>
        <span className="intel-brief-meta num-tabular">
          {formatShortTime(intel.publishedAt)}
          {intel.personaName ? ` · ${intel.personaName}` : ''}
        </span>
      </div>

      {/* 一手原始事件标题 */}
      <div className="intel-brief-title">{intel.title}</div>

      {/* 命中的个人持仓暴露芯片 + 盘面 Priced-In 交叉验证 */}
      <div className="intel-exposure-strip">
        {(intel.matchedFunds || []).slice(0, 2).map((f) => (
          <span key={f.code} className="intel-fund-chip num-tabular">
            <span>{f.name}</span>
            <strong>{f.weightPct.toFixed(1)}%</strong>
          </span>
        ))}
        {intel.pricedIn?.label && (
          <span className={`intel-priced-chip status-${pricedStatus}`}>
            <TrendingUp size={11} />
            <span>{intel.pricedIn.label}</span>
          </span>
        )}
      </div>

      {/* 按人设生成的主动投研纸条正文 */}
      <div className="intel-brief-body">
        {String(content || '')
          .split('\n')
          .filter(Boolean)
          .map((line, i) => (
            <p key={i}>{line}</p>
          ))}
      </div>

      {/* 可折叠的一手原文摘录与盘面明细（Progressive Disclosure） */}
      {showRaw && (
        <div className="intel-raw-box">
          <div className="intel-raw-line">
            <strong>{t('pi.excerpt')}</strong>
            <span>{intel.rawSnippet || intel.title}</span>
          </div>
          {intel.pricedIn?.detail && (
            <div className="intel-raw-line num-tabular">
              <strong>{t('pi.snapshot')}</strong>
              <span>{intel.pricedIn.detail}</span>
            </div>
          )}
          {intel.matchedStocks?.length > 0 && (
            <div className="intel-raw-line num-tabular">
              <strong>{t('pi.holdings')}</strong>
              <span>
                {intel.matchedStocks
                  .map((s) => t('pi.stockLine', { name: s.name, percent: s.totalEffectivePct }))
                  .join('、')}
              </span>
            </div>
          )}
          {(sourceUrl || pdfUrl) && (
            <div className="intel-official-link-row">
              {sourceUrl && (
                <a
                  href={sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="intel-official-link is-primary spring-press"
                  onClick={(e) => handleOpenOfficial(e, sourceUrl)}
                >
                  <ExternalLink size={12} strokeWidth={2.2} />
                  <span>{t('pi.goSource', { name: domainLabel || t('pi.official') })}</span>
                </a>
              )}
              {pdfUrl && (
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="intel-official-link spring-press"
                  onClick={(e) => handleOpenOfficial(e, pdfUrl)}
                >
                  <FileText size={12} strokeWidth={2.1} />
                  <span>{t('pi.pdf')}</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* 底部动作条 */}
      <div className="intel-brief-actions">
        <button
          type="button"
          className="intel-action-btn is-primary spring-press"
          onClick={() => {
            hapticLight();
            onDeepDive?.(intel);
          }}
        >
          <MessageSquarePlus size={12} strokeWidth={2.2} />
          <span>{t('pi.deepDive')}</span>
        </button>

        {topFund && onOpenFund && (
          <button
            type="button"
            className="intel-action-btn spring-press"
            onClick={() => {
              hapticLight();
              onOpenFund(topFund);
            }}
          >
            <ExternalLink size={12} />
            <span>{t('pi.viewFund')}</span>
          </button>
        )}

        <button
          type="button"
          className="intel-raw-toggle"
          onClick={() => {
            hapticSelection();
            setShowRaw((v) => !v);
          }}
        >
          <span>{showRaw ? t('pi.collapseSource') : t('pi.viewSource')}</span>
          {showRaw ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>

      {intel.usedLlm && (
        <div className="intel-llm-foot">
          <Sparkles size={10} />
          <span>{t('pi.personaNote', { persona: intel.personaName })}</span>
        </div>
      )}
    </div>
  );
}
