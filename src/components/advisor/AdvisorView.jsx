/**
 * AdvisorView — 底栏中心「芝麻」基金专属 Agent 与 AI 量化工作台（v5.0）
 * - 顶部中央 3 态动态视频「芝麻」形象（待机 / 思考查账 / 执行操作）+ 实时状态胶囊，点击进入「芝麻控制中心」
 * - 聊天输入框右上角轻量化悬浮快捷指令窗（支持自定义指令与开关，清爽不遮挡对话流）
 * - 长期个人记忆库注入系统提示词 + 16 个全应用直控工具（含 1 键撤销）
 * - 完整 GFM 窄屏富排版引擎 + 多模态截图识别 + 语音听写 + T+1 真实复权量化回测
 */

import { useState, useRef, useEffect, useMemo, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';
import { Sheet } from 'glisse';
import {
  BookOpen,
  PieChart,
  Layers,
  ShieldAlert,
  Activity,
  Send,
  Square,
  Plus,
  Settings2,
  Copy,
  Database,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Wallet,
  ImagePlus,
  Paperclip,
  FileCode2,
  X,
  Radio,
  UserRound,
  Fingerprint,
  RefreshCw,
  Cloud,
} from 'lucide-react';
import GlassSurface from '../ui/GlassSurface';
import StrategyLibraryPanel from './StrategyLibraryPanel';
import ActionProposalCard from './ActionProposalCard';
import QuantBacktestCard from './QuantBacktestCard';
import ProactiveIntelBubble from './ProactiveIntelBubble';
import SkillProposalCard from './SkillProposalCard';
import SesameAvatar from './SesameAvatar';
import SesameHubModal from './SesameHubModal';
import useSettingsStore from '../../store/useSettingsStore';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import useStrategyStore from '../../store/useStrategyStore';
import useChatStore from '../../store/useChatStore';
import useProactiveStore, { isWithinQuietHours } from '../../store/useProactiveStore';
import useSesameStore, {
  ACTING_TOOL_NAMES,
  deriveSesameAvatarState,
} from '../../store/useSesameStore';
import { getPersonaById } from '../../config/advisorPersonas';
import { getProviderById } from '../../config/aiProviders';
import { isLLMConfigured, streamAdvisorChat } from '../../services/aiService';
import { evaluateProactiveInsights, getChinaClock } from '../../services/proactiveAgentEngine';
import { runPrimaryIntelPatrol } from '../../services/proactiveIntelRunner';
import { parseRichMarkdown, parseInlineTokens } from '../../utils/richMarkdownParser';
import { fetchQuantAdjustedHistory } from '../../services/quantHistoryService';
import { runQuantBacktest } from '../../utils/quantBacktestEngine';
import {
  buildDynamicSesameSuggestions,
  getLastMessageTimestamp,
  shouldShowIdleSuggestions,
} from '../../utils/sesameSuggestionsEngine';
import { analyzeSkillFile } from '../../services/skillIngestEngine';
import { isIosNative, pushBackHandler } from '../../utils/mobileInit';
import { isScrollerNearBottom } from '../../utils/advisorScrollAnchor';
import { hapticLight } from '../../utils/haptics';
import {
  startSesameLiveTask,
  updateSesameLiveTask,
  completeSesameLiveTask,
  cancelSesameLiveTask,
  sendSesameToFluidCloudBackground,
  isAppCurrentlyBackgrounded,
} from '../../utils/sesameLiveActivity';
import {
  AGENT_TOOL_DEFINITIONS,
  TOOL_DISPLAY_LABELS,
  buildInstantSceneCard,
  computePortfolioSummaryData,
  executeFundTool,
} from '../../services/fundAnalyticsEngine';

const SHORTCUT_ICON_MAP = {
  activity: Activity,
  pie: PieChart,
  layers: Layers,
  radio: Radio,
  shield: ShieldAlert,
  book: BookOpen,
  sparkles: Sparkles,
};

const QUICK_TONE_MAP = {
  quant: 'teal',
  xray: 'blue',
  overlap: 'amber',
  review: 'red',
  strategies: 'indigo',
  intel: 'indigo',
};

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function formatCnDateDivider(ts, nowMs = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  const nowCn = new Date(nowMs + 8 * 3600000);
  const y = cn.getUTCFullYear();
  const m = cn.getUTCMonth() + 1;
  const d = cn.getUTCDate();
  const w = WEEKDAY_CN[cn.getUTCDay()] || '';
  const isToday =
    y === nowCn.getUTCFullYear() &&
    m === nowCn.getUTCMonth() + 1 &&
    d === nowCn.getUTCDate();
  if (isToday) return `今天 · ${m}月${d}日 ${w}`;
  return `${m}月${d}日 ${w}`;
}

function formatCnMsgTime(ts, nowMs = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  const nowCn = new Date(nowMs + 8 * 3600000);
  const hh = String(cn.getUTCHours()).padStart(2, '0');
  const mm = String(cn.getUTCMinutes()).padStart(2, '0');
  const sameDay =
    cn.getUTCFullYear() === nowCn.getUTCFullYear() &&
    cn.getUTCMonth() === nowCn.getUTCMonth() &&
    cn.getUTCDate() === nowCn.getUTCDate();
  if (sameDay) return `${hh}:${mm}`;
  return `${cn.getUTCMonth() + 1}月${cn.getUTCDate()}日 ${hh}:${mm}`;
}

function getCnDayKey(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const cn = new Date(n + 8 * 3600000);
  return `${cn.getUTCFullYear()}-${cn.getUTCMonth() + 1}-${cn.getUTCDate()}`;
}

/** 客户端轻量压缩用户上传的聊天图片（长边 <= 1280px, JPEG 0.82），兼顾识字清晰度与上传速度 */
function compressChatImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve({ dataUrl: rawUrl, name: file.name || '截图.jpg' });
      img.onload = () => {
        try {
          const maxEdge = 1280;
          let { width, height } = img;
          if (width > maxEdge || height > maxEdge) {
            const scale = maxEdge / Math.max(width, height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL('image/jpeg', 0.82);
          resolve({ dataUrl: compressed, name: file.name || '截图.jpg' });
        } catch {
          resolve({ dataUrl: rawUrl, name: file.name || '截图.jpg' });
        }
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function renderInlineTokens(text) {
  const tokens = parseInlineTokens(text);
  return tokens.map((tok, i) => {
    if (tok.type === 'strong') return <strong key={i}>{tok.value}</strong>;
    if (tok.type === 'code') {
      return (
        <code key={i} className="md-inline-code">
          {tok.value}
        </code>
      );
    }
    if (tok.type === 'del') return <del key={i}>{tok.value}</del>;
    if (tok.type === 'em') return <em key={i}>{tok.value}</em>;
    return tok.value;
  });
}

function RichMarkdown({ content }) {
  const blocks = useMemo(() => parseRichMarkdown(content), [content]);

  return (
    <div className="advisor-md">
      {blocks.map((blk, idx) => {
        if (blk.type === 'heading') {
          const cls = blk.level <= 2 ? 'md-h3' : 'md-h4';
          return blk.level <= 2 ? (
            <h3 key={idx} className={cls}>
              {renderInlineTokens(blk.text)}
            </h3>
          ) : (
            <h4 key={idx} className={cls}>
              {renderInlineTokens(blk.text)}
            </h4>
          );
        }

        if (blk.type === 'table') {
          return (
            <div key={idx} className="md-table-scroll">
              <table className="md-table num-tabular">
                <thead>
                  <tr>
                    {blk.headers.map((h, ci) => (
                      <th key={ci} style={{ textAlign: blk.alignments[ci] || 'left' }}>
                        {renderInlineTokens(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td key={ci} style={{ textAlign: blk.alignments[ci] || 'left' }}>
                          {renderInlineTokens(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (blk.type === 'ol') {
          return (
            <ol key={idx} className="md-ol">
              {blk.items.map((item, li) => (
                <li key={li} className="md-ol-item">
                  <span className="md-ol-num num-tabular">{item.num}</span>
                  <div className="md-ol-body">
                    <div className="md-ol-main">{renderInlineTokens(item.text)}</div>
                    {item.subItems?.length > 0 && (
                      <div className="md-sub-list">
                        {item.subItems.map((sub, si) => (
                          <div key={si} className="md-sub-line">
                            {renderInlineTokens(sub)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          );
        }

        if (blk.type === 'ul') {
          return (
            <ul key={idx} className="md-list">
              {blk.items.map((item, li) => (
                <li key={li}>
                  <div>{renderInlineTokens(item.text)}</div>
                  {item.subItems?.length > 0 && (
                    <div className="md-sub-list">
                      {item.subItems.map((sub, si) => (
                        <div key={si} className="md-sub-line">
                          {renderInlineTokens(sub)}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          );
        }

        if (blk.type === 'quote') {
          return (
            <blockquote key={idx} className={`md-quote tone-${blk.tone || 'neutral'}`}>
              {blk.lines.map((line, li) => (
                <div key={li}>{renderInlineTokens(line)}</div>
              ))}
            </blockquote>
          );
        }

        if (blk.type === 'callout') {
          return (
            <div key={idx} className={`md-callout tone-${blk.tone || 'accent'}`}>
              {renderInlineTokens(blk.text)}
            </div>
          );
        }

        if (blk.type === 'code') {
          return (
            <pre key={idx} className="md-code-block">
              <code>{blk.value}</code>
            </pre>
          );
        }

        if (blk.type === 'hr') {
          return <div key={idx} className="md-divider" />;
        }

        return (
          <p key={idx} className="md-p">
            {renderInlineTokens(blk.text)}
          </p>
        );
      })}
    </div>
  );
}

/** 富数据本地体检报告卡（由 fundAnalyticsEngine 精确计算，零幻觉） */
function InstantReportCard({ card }) {
  if (!card) return null;

  if (card.kind === 'xray' && card.summary) {
    const s = card.summary;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span className={`advisor-risk-badge ${s.concentration.riskTag === '偏高集中' ? 'is-warn' : ''}`}>
            {s.concentration.riskTag}
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        {s.holdingCount === 0 ? (
          <div className="advisor-report-empty">当前账户暂无持仓，请先在「持有」页录入持仓。</div>
        ) : (
          <>
            <div className="advisor-kpi-grid num-tabular">
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">总资产</span>
                <strong className="advisor-kpi-v">
                  ¥{Math.round(s.totalAsset).toLocaleString('zh-CN')}
                </strong>
              </div>
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">持有收益</span>
                <strong
                  className={`advisor-kpi-v ${s.totalHoldingProfit >= 0 ? 'text-rise' : 'text-fall'}`}
                >
                  {s.totalHoldingProfit >= 0 ? '+' : '-'}¥
                  {Math.round(Math.abs(s.totalHoldingProfit)).toLocaleString('zh-CN')}
                </strong>
                <span
                  className={`advisor-kpi-sub ${s.totalHoldingProfit >= 0 ? 'text-rise' : 'text-fall'}`}
                >
                  {s.totalHoldingProfitRate >= 0 ? '+' : ''}
                  {s.totalHoldingProfitRate}%
                </span>
              </div>
              <div className="advisor-kpi">
                <span className="advisor-kpi-k">前3仓位比</span>
                <strong className="advisor-kpi-v">{s.concentration.top3WeightPct}%</strong>
              </div>
            </div>

            {s.assetAllocation.length > 0 && (
              <div className="advisor-alloc-list">
                {s.assetAllocation.map((b) => (
                  <div key={b.bucket} className="advisor-alloc-row">
                    <span className="advisor-alloc-name">{b.bucket}</span>
                    <div className="advisor-alloc-track">
                      <div
                        className="advisor-alloc-fill"
                        style={{ width: `${Math.min(100, Math.max(4, b.weightPct))}%` }}
                      />
                    </div>
                    <span className="advisor-alloc-pct num-tabular">{b.weightPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  if (card.kind === 'overlap' && card.xray) {
    const x = card.xray;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span className="advisor-risk-badge num-tabular">
            穿透 {x.coveredFunds}/{x.analyzedFunds} 只
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        {x.overlappingStocks.length > 0 ? (
          <div className="advisor-overlap-list">
            <div className="advisor-sub-caption">被 2 只以上基金重复重仓的股票：</div>
            {x.overlappingStocks.slice(0, 6).map((st) => (
              <div key={st.code || st.name} className="advisor-overlap-row num-tabular">
                <div className="advisor-overlap-left">
                  <span className="advisor-overlap-stock">{st.name}</span>
                  <span className="advisor-overlap-funds">{st.fundCount} 只基金共持</span>
                </div>
                <span className="advisor-overlap-pct">隐含占总仓 {st.effectivePct}%</span>
              </div>
            ))}
          </div>
        ) : x.topEffectiveStocks.length > 0 ? (
          <div className="advisor-overlap-list">
            <div className="advisor-sub-caption">未发现跨基金重复重仓股，全组合隐含暴露前 5 股票：</div>
            {x.topEffectiveStocks.slice(0, 5).map((st) => (
              <div key={st.code || st.name} className="advisor-overlap-row num-tabular">
                <span className="advisor-overlap-stock">{st.name}</span>
                <span className="advisor-overlap-pct">约 {st.effectivePct}%</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="advisor-report-empty">{x.note || '当前持仓暂无可穿透的股票重仓季报数据。'}</div>
        )}
      </div>
    );
  }

  if (card.kind === 'review' && card.txData) {
    const { summary, sevenDayWarnings } = card.txData;
    return (
      <div className="advisor-report-card">
        <div className="advisor-report-head">
          <span className="advisor-report-title">{card.title}</span>
          <span
            className={`advisor-risk-badge num-tabular ${sevenDayWarnings.length > 0 ? 'is-warn' : ''}`}
          >
            {sevenDayWarnings.length > 0 ? `${sevenDayWarnings.length} 笔未满7天` : '7天费率安全'}
          </span>
        </div>

        {card.switchedNote && <div className="advisor-switch-note">{card.switchedNote}</div>}

        <div className="advisor-kpi-grid num-tabular">
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">买 / 卖笔数</span>
            <strong className="advisor-kpi-v">
              {summary.buyCount} / {summary.sellCount}
            </strong>
          </div>
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">平均持有</span>
            <strong className="advisor-kpi-v">{summary.avgHoldingDays} 天</strong>
          </div>
          <div className="advisor-kpi">
            <span className="advisor-kpi-k">累计手续费</span>
            <strong className="advisor-kpi-v">¥{summary.totalFees}</strong>
          </div>
        </div>

        {sevenDayWarnings.length > 0 && (
          <div className="advisor-warn-list">
            {sevenDayWarnings.slice(0, 4).map((w, i) => (
              <div key={`${w.fundCode}-${i}`} className="advisor-warn-item num-tabular">
                <AlertTriangle size={13} />
                <span>
                  {w.fundName}（已持 {w.holdingDays} 天，{w.unlockDate} 起免 1.5% 惩罚费）
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return null;
}

function buildAdvisorSystemPrompt(
  summary,
  allSummary,
  activeStrategies,
  settings,
  accounts = [],
  historicalPnl = [],
  personaId = 'researcher',
  memories = []
) {
  const persona = getPersonaById(personaId);
  const now = new Date();
  const hh = now.getHours();
  const isTradeWindow = hh < 15 && now.getDay() > 0 && now.getDay() < 6;

  const effectiveSummary =
    summary.holdingCount > 0 ? summary : allSummary.holdingCount > 0 ? allSummary : summary;

  const topHoldingsLine =
    effectiveSummary.holdings.length > 0
      ? effectiveSummary.holdings
          .slice(0, 10)
          .map(
            (h) =>
              `- ${h.name}(${h.code}) | ${h.bucket} | 市值¥${h.currentValue} | 占比${h.weightPct}% | 持有收益${h.holdingProfit >= 0 ? '+' : ''}¥${h.holdingProfit}(${h.holdingProfitRate >= 0 ? '+' : ''}${h.holdingProfitRate}%) | 今日${h.todayChangePct >= 0 ? '+' : ''}${h.todayChangePct}%`
          )
          .join('\n')
      : '（用户全部账户目前均尚未录入持仓）';

  const accountRoleLines =
    accounts.length > 0
      ? accounts
          .map((a) => {
            const rl = a.role === 'real' ? '【实盘真实资金】' : a.role === 'sim' ? '【模拟练手】' : '【未标注性质】';
            return `${a.name}${rl}`;
          })
          .join('、')
      : '支付宝【未标注性质】';

  const hasUnsetRole = accounts.some((a) => !a.role || a.role === 'unset');
  const histPnlSummary =
    historicalPnl.length > 0
      ? `已补录 ${historicalPnl.length} 条历史日/月/年收益记录`
      : '尚未补录导入前的历史日/月/年收益（仅从导入日起算）';

  const accountWarning =
    summary.holdingCount === 0 && allSummary.holdingCount > 0
      ? `\n注意：用户当前视图停留在空账户「${summary.accountName}」，但全部账户实际持有 ${allSummary.holdingCount} 只基金（总资产 ¥${allSummary.totalAsset}），下方速览已自动附带真实持仓，请勿误判为空仓。`
      : '';

  const strategyBlock =
    activeStrategies.length > 0
      ? activeStrategies
          .map(
            (s, i) =>
              `${i + 1}. 【${s.name}】（${s.category}）：${s.promptInstruction || s.summary}`
          )
          .join('\n')
      : '（使用默认中国公募基金风控纪律）';

  const memoryBlock =
    Array.isArray(memories) && memories.length > 0
      ? `\n\n【芝麻长期记住的个人偏好（请自然遵守，无需逐条复述）】\n${memories
          .slice(0, 20)
          .map((m, idx) => `${idx + 1}. ${m.content}`)
          .join('\n')}`
      : '';

  return `你是「芝麻养基」内置的顶级中国公募基金私人投研搭档「**芝麻**」——集**主动式副驾**、**长期个人记忆**与**全应用直控执行 Agent**于一身。

【当前对话人设（请严格保持该风格）】
${persona.chatSystemStyle}${memoryBlock}

【主动式投资副驾原则（重要）】
1. **区分实盘与模拟账户**：
   - 多账户现状：${accountRoleLines}。
   - 若用户持仓账户仍标为「未标注性质」${hasUnsetRole ? '（当前存在未标注账户）' : ''}，可在回答末尾自然、简洁地顺带询问哪一个是真实资金实盘账户、哪一个是模拟练手账户；一旦用户告知，立即调用 \`manage_accounts(action:"set_role", role:"real"|"sim")\` 帮用户标好！
   - 对【实盘账户】优先强调回撤控制、7 天 1.5% 惩罚性赎回费、15:00 截点与分批纪律；对【模拟账户】可大胆做策略实验与量化回测。
2. **历史日/月/年收益补全引导**：
   - 历史收益现状：${histPnlSummary}。
   - 当用户聊到长期收益、年度复盘或发来支付宝/天天基金的历史收益截图时，支持引导用户通过**填空方式**或**直接发截图**补全历史日/月/年收益，并通过 \`manage_historical_pnl\` 一次性写入收益日历与盈亏分析。
3. **多模态图片/截图意图识别协议（用户发图时严格遵守）**：
   - 收到用户发送的截图后：① 精准提取图中的真实数字（历史日/月/年收益表、持仓清单、交易流水、或单基行情页），用紧凑 GFM 表格展示；② 自动判断用户最可能的意图并**清晰发问确认**（例如：「我识别出这是支付宝 2026 年 1~10 月的历史收益记录，你是想要我把这些月收益直接补全进你的收益日历和盈亏分析吗？回复“确认”我马上帮你写入」）；③ 如果用户在本条消息里已经明确指示直接入账，或者在下一轮回复“确认/补上吧”，立刻调用 \`manage_historical_pnl\` / \`execute_trade_action\` / \`manage_watchlist\` 落地执行！
4. **中立复盘与非投顾边界（严格遵守）**：所有输出仅作为用户个人账本的数据整理、纪律复盘与风险测算参考，**不构成任何证券/基金投资建议、收益承诺或强制买卖指令**；当持仓未满 7 天或短期波动剧烈时，客观提示费率与波动风险，最终投资决策由用户独立作出并自行承担。

【全应用直控能力（16 个工具，覆盖全站操控与 1 键撤销）】
1. **全网搜基与自选操控**：\`search_funds\`、\`manage_watchlist\`（支持直接传主题关键词自动搜基加自选、删自选、管分组）。
2. **模拟账本与定时加减仓直控**：\`execute_trade_action\`（加仓/减仓/转换/修改持仓/批量调仓）、\`manage_scheduled_plan\`（定时加仓/减仓与待复核单确认）。
3. **多账户 / 历史收益补录 / 长期记忆 / 策略库 / 全局设置 / 界面操控**：
   - \`manage_accounts\`：切换、新建、重命名、删除账户、以及**标注实盘/模拟性质(\`set_role\`)**；
   - \`manage_historical_pnl\`：查询、批量补录(\`upsert\`)或删除日/月/年历史收益，自动同步到收益日历与盈亏分析；
   - \`manage_memories\`：当用户明确说“记住我……”“以后默认按……”或要求忘记某条习惯时，直接写入/删除长期记忆；
   - \`manage_strategies\`、\`update_app_settings\`、\`control_app_ui\`。
   - 当用户**明确下达操作指令**时（如“帮我加只电网基金”“把支付宝标成实盘”“记住我偏好红利底仓”），直接调用工具办成，附带「一键撤销」回执卡，绝不说“做不到”！
4. **AI 基金量化回测与反哺**：\`run_quant_backtest\`（东方财富 1~3 年真实复权净值 T+1 零前视偏差回测 + 7 天赎回费校验 + 可选 \`autoSaveToLibrary: true\` 保存反哺策略库以启用每日量化买卖提醒）。

【360px 手机窄屏排版规范（Formatting Skill — 严格遵守）】
- 结论先行：首段以「结论判断：...」一句定调，不超过 50 字。
- 窄屏友好表格：使用标准 GFM 表格，列数控制在 2~4 列，数字简明。
- 层次分明：用 \`### 标题\` 分区、\`1. 2. 3.\` 编号步骤，关键数字加粗；风险提示以「风险提示：...」单段收尾。

【当前时间与风控基准】
- 时间：${now.toLocaleString('zh-CN')}（${isTradeWindow ? '处于今日 15:00 交易窗口内' : '已过今日 15:00 截止点，下单将顺延下一交易日'}）
- 止盈线：+${settings.takeProfit ?? 10}%，止损线：${settings.stopLoss ?? -5}%${accountWarning}

【持仓速览（${effectiveSummary.accountName}）】
总资产：¥${effectiveSummary.totalAsset}｜持有收益：${effectiveSummary.totalHoldingProfit >= 0 ? '+' : ''}¥${effectiveSummary.totalHoldingProfit}（${effectiveSummary.totalHoldingProfitRate >= 0 ? '+' : ''}${effectiveSummary.totalHoldingProfitRate}%）｜前3仓位集中度：${effectiveSummary.concentration.top3WeightPct}%（${effectiveSummary.concentration.riskTag}）
${topHoldingsLine}

【已启用策略纪律】
${strategyBlock}`;
}

function AdvisorView({
  isActive = true,
  pendingLaunch = null,
  onConsumePendingLaunch,
  onOpenAISettings,
  onNavigateAction,
  onNotify,
}) {
  const settings = useSettingsStore();
  const accounts = useAccountStore((s) => s.accounts);
  const selectedAccountId = useAccountStore((s) => s.selectedAccountId);
  const funds = useFundStore((s) => s.funds);
  const estimations = useFundStore((s) => s.estimations);
  const transactions = useTradeStore((s) => s.transactions);
  const dcaPlans = useTradeStore((s) => s.dcaPlans);
  const pendingOrders = useTradeStore((s) => s.pendingOrders);
  const historicalPnl = useTradeStore((s) => s.historicalPnl);
  const getPosition = useTradeStore((s) => s.getPosition);
  const proactivePrefs = useProactiveStore();
  const sesameMemories = useSesameStore((s) => s.memories);
  const sesameShortcuts = useSesameStore((s) => s.shortcuts);

  const enabledMap = useStrategyStore((s) => s.enabledMap);
  const customStrategies = useStrategyStore((s) => s.customStrategies);
  const getActiveStrategies = useStrategyStore((s) => s.getActiveStrategies);

  const sessions = useChatStore((s) => s.sessions);
  const activeSessionId = useChatStore((s) => s.activeSessionId);
  const createSession = useChatStore((s) => s.createSession);
  const appendMessage = useChatStore((s) => s.appendMessage);
  const updateMessage = useChatStore((s) => s.updateMessage);
  const flushPersistence = useChatStore((s) => s.flushPersistence);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = activeSession?.messages || [];

  const activeStrategies = useMemo(
    () => getActiveStrategies(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabledMap, customStrategies, getActiveStrategies]
  );

  const enabledShortcuts = useMemo(
    () => (sesameShortcuts || []).filter((s) => s.enabled),
    [sesameShortcuts]
  );

  const providerMeta = getProviderById(settings.providerId);
  const hasApiKey = Boolean(settings.apiKey?.trim()) && isLLMConfigured();

  const currentAccountName = useMemo(() => {
    if (selectedAccountId === 'all') return '全部账户';
    return accounts.find((a) => a.id === selectedAccountId)?.name || '支付宝';
  }, [accounts, selectedAccountId]);

  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState([]); // [{ id, dataUrl, name }]
  const [pendingFiles, setPendingFiles] = useState([]); // [{ id, name, size, content, ext }]
  const [lightboxImage, setLightboxImage] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [strategySheetOpen, setStrategySheetOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hubInitialTab, setHubInitialTab] = useState('history');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scanningIntel, setScanningIntel] = useState(false);
  const [activeToolName, setActiveToolName] = useState('');
  const [liveReasoningChars, setLiveReasoningChars] = useState(0);
  const [actingUntilTs, setActingUntilTs] = useState(0);
  const [clockTick, setClockTick] = useState(0);
  const [idleNowMs, setIdleNowMs] = useState(() => Date.now());
  const [dismissedIdleTs, setDismissedIdleTs] = useState(0);
  const [suggestionRotation, setSuggestionRotation] = useState(0);
  const [recentSuggestionIds, setRecentSuggestionIds] = useState([]);

  const activePersona = useMemo(
    () => getPersonaById(proactivePrefs.personaId),
    [proactivePrefs.personaId]
  );

  const openSesameHub = useCallback((tab = 'history') => {
    setHubInitialTab(tab);
    setShortcutsOpen(false);
    setHubOpen(true);
  }, []);

  // 执行动作态（acting）结束后自动回落待机态
  useEffect(() => {
    if (!actingUntilTs) return undefined;
    const remain = actingUntilTs - Date.now();
    if (remain <= 0) return undefined;
    const t = window.setTimeout(() => {
      setClockTick((n) => n + 1);
    }, remain + 60);
    return () => clearTimeout(t);
  }, [actingUntilTs]);

  const sesameAvatarState = useMemo(() => {
    const nowTs = idleNowMs || Date.now();
    const clock = getChinaClock(nowTs);
    const inQuiet = isWithinQuietHours({
      nowMs: nowTs,
      enabled: proactivePrefs.quietHoursEnabled,
      start: proactivePrefs.quietHoursStart,
      end: proactivePrefs.quietHoursEnd,
    });
    return deriveSesameAvatarState({
      streaming,
      scanningIntel,
      activeToolName,
      reasoningChars: liveReasoningChars,
      actingUntilTs,
      nowTs,
      hasApiKey,
      isQuietHours: inQuiet,
      isTradingSession: clock.isTradingSession,
      isWeekday: clock.isWeekday,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    streaming,
    scanningIntel,
    activeToolName,
    liveReasoningChars,
    actingUntilTs,
    clockTick,
    idleNowMs,
    hasApiKey,
    proactivePrefs.quietHoursEnabled,
    proactivePrefs.quietHoursStart,
    proactivePrefs.quietHoursEnd,
  ]);

  // 同步芝麻思考/回复中状态到底栏光感指示（思考/巡检期间亮起，回复结束自动淡出）
  useEffect(() => {
    useSesameStore.getState().setThinking(streaming || scanningIntel);
  }, [streaming, scanningIntel]);

  useEffect(
    () => () => {
      useSesameStore.getState().setThinking(false);
    },
    []
  );

  // 进入芝麻页立即熄灭底栏呼吸光晕（标记主动消息已读）
  useEffect(() => {
    if (isActive && (proactivePrefs.unreadProactiveIds?.length || 0) > 0) {
      proactivePrefs.clearUnreadProactive();
    }
  }, [isActive, proactivePrefs]);

  const handleManualIntelScan = useCallback(async () => {
    if (scanningIntel) return;
    setScanningIntel(true);
    try {
      const res = await runPrimaryIntelPatrol({ force: true, isAdvisorVisible: true });
      if (res?.skipped === 'empty_portfolio') {
        onNotify?.('请先在「持有」页录入持仓，芝麻才能按重仓股精准巡检一手情报');
      } else if (res?.delivered > 0) {
        onNotify?.(`已从 ${res.totalRaw || 0} 条一手源中精准筛出 ${res.delivered} 条持仓情报并推送到对话`);
      } else {
        onNotify?.(`已巡检 ${res?.totalRaw || 0} 条一手公告与电报，今日暂无打中你持仓的高优新事件`);
      }
    } catch {
      onNotify?.('一手情报巡检暂时超时，请稍后再试');
    } finally {
      setScanningIntel(false);
    }
  }, [onNotify, scanningIntel]);

  const abortRef = useRef(null);
  const bottomAnchorRef = useRef(null);
  const messagesListRef = useRef(null);
  const inputRef = useRef(null);
  const imageInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const lastBacktestRef = useRef(null);
  const shortcutsAnchorRef = useRef(null);
  const prevMsgCountRef = useRef(messages.length);
  const prevSessionIdRef = useRef(activeSession?.id || '');
  const wasActiveRef = useRef(false);
  const pinnedToBottomRef = useRef(true);
  const pendingBottomOnActivateRef = useRef(messages.length > 0);
  const shouldForceScrollBottomRef = useRef(false);

  const isZeroState = messages.length === 0;
  const lastMsgTs = useMemo(
    () => getLastMessageTimestamp(messages, activeSession?.updatedAt || 0),
    [messages, activeSession?.updatedAt]
  );
  const showIdleSuggestions = useMemo(
    () =>
      shouldShowIdleSuggestions({
        messages,
        sessionUpdatedAt: activeSession?.updatedAt || 0,
        nowMs: idleNowMs,
        streaming,
        dismissedForLastTs: dismissedIdleTs,
      }),
    [messages, activeSession?.updatedAt, idleNowMs, streaming, dismissedIdleTs]
  );

  // 切回芝麻页或每分钟刷新一次静默计时，隔一段时间未聊时自动复现「猜你想问」
  useEffect(() => {
    if (!isActive) return undefined;
    setIdleNowMs(Date.now());
    const timer = window.setInterval(() => {
      setIdleNowMs(Date.now());
    }, 60 * 1000);
    return () => clearInterval(timer);
  }, [isActive, activeSession?.id]);

  // 动态情境建议池（零 Token）：随交易时段、持仓异动、账户/记忆缺口自动刷新，并支持「换一批」冷却轮换
  const dynamicSuggestions = useMemo(() => {
    const insights = evaluateProactiveInsights({
      funds,
      estimations,
      transactions,
      dcaPlans,
      pendingOrders,
      historicalPnl,
      accounts,
      selectedAccountId,
      settings,
      quantSignalsByFund: proactivePrefs.quantSignalsByFund,
      proactivePrefs,
    });
    const allSummary = computePortfolioSummaryData({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      getPosition,
      accountId: 'all',
    });
    return buildDynamicSesameSuggestions({
      insights,
      holdings: allSummary.holdings,
      accounts,
      historicalPnl,
      memories: sesameMemories,
      dcaPlans,
      rotationStep: suggestionRotation,
      excludeIds: recentSuggestionIds,
      count: 4,
    });
  }, [
    accounts,
    dcaPlans,
    estimations,
    funds,
    getPosition,
    historicalPnl,
    pendingOrders,
    proactivePrefs,
    recentSuggestionIds,
    selectedAccountId,
    sesameMemories,
    settings,
    suggestionRotation,
    transactions,
  ]);

  const handleRefreshSuggestions = () => {
    const currentIds = (dynamicSuggestions.items || []).map((it) => it.id);
    setRecentSuggestionIds((prev) => [...currentIds, ...prev].slice(0, 8));
    setSuggestionRotation((n) => n + 1);
  };

  const handleSelectImages = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 3);
    e.target.value = '';
    if (files.length === 0) return;
    try {
      const compressed = await Promise.all(files.map((f) => compressChatImageFile(f)));
      setPendingImages((prev) => {
        const merged = [
          ...prev,
          ...compressed.map((item) => ({
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ...item,
          })),
        ].slice(0, 3);
        return merged;
      });
      onNotify?.(`已加载 ${compressed.length} 张图片，直接发送或补充说明即可让芝麻识别`);
    } catch {
      onNotify?.('图片读取失败，请重试');
    }
  };

  const handleRemovePendingImage = (id) => {
    setPendingImages((prev) => prev.filter((item) => item.id !== id));
  };

  // 支持通用文本/技能文件上传（.md / .txt / .json / .yaml / .csv）与图片混选
  const handleSelectAnyFiles = async (e) => {
    const files = Array.from(e.target.files || []).slice(0, 4);
    e.target.value = '';
    if (files.length === 0) return;

    const imgFiles = [];
    const textFiles = [];
    for (const f of files) {
      if (f.type?.startsWith('image/')) {
        imgFiles.push(f);
      } else {
        textFiles.push(f);
      }
    }

    if (imgFiles.length > 0) {
      try {
        const compressed = await Promise.all(imgFiles.slice(0, 3).map((f) => compressChatImageFile(f)));
        setPendingImages((prev) =>
          [
            ...prev,
            ...compressed.map((item) => ({
              id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              ...item,
            })),
          ].slice(0, 3)
        );
      } catch {
        onNotify?.('图片读取失败，请重试');
      }
    }

    if (textFiles.length > 0) {
      const MAX_SKILL_FILE_BYTES = 512 * 1024; // 512KB 硬上限，防移动端 WebView OOM/卡死
      const validTextFiles = [];
      for (const f of textFiles.slice(0, 2)) {
        if (f.size > MAX_SKILL_FILE_BYTES) {
          onNotify?.(`文件「${f.name}」超过 512KB 安全上限，请精简后再上传`);
          continue;
        }
        validTextFiles.push(f);
      }
      if (validTextFiles.length > 0) {
        try {
          const loaded = await Promise.all(
            validTextFiles.map(async (f) => {
              const content = await f.text();
              const ext = (f.name.split('.').pop() || 'txt').toLowerCase();
              return {
                id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                name: f.name,
                size: f.size,
                ext,
                content: content.slice(0, 60000),
              };
            })
          );
          setPendingFiles((prev) => [...prev, ...loaded].slice(0, 2));
          onNotify?.(`已加载文件「${loaded.map((x) => x.name).join('、')}」，点发送后芝麻会先深度解析再由你决定是否安装`);
        } catch {
          onNotify?.('文件读取失败，请确认是 UTF-8 文本或 Skill 文件');
        }
      }
    }
  };

  const handleRemovePendingFile = (id) => {
    setPendingFiles((prev) => prev.filter((item) => item.id !== id));
  };

  // 策略库抽屉接入全局 LIFO 返回栈
  useEffect(() => {
    if (!strategySheetOpen) return undefined;
    return pushBackHandler('advisor-strategy-sheet', () => {
      setStrategySheetOpen(false);
      return true;
    });
  }, [strategySheetOpen]);

  // 点击外部自动收起输入框右上角快捷指令浮窗
  useEffect(() => {
    if (!shortcutsOpen) return undefined;
    const handlePointerDown = (e) => {
      if (shortcutsAnchorRef.current && !shortcutsAnchorRef.current.contains(e.target)) {
        setShortcutsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [shortcutsOpen]);

  useEffect(() => {
    if (!isActive) {
      setShortcutsOpen(false);
    }
  }, [isActive]);

  // 追踪用户在芝麻聊天页的实时贴底状态（供后台来新消息、子页返回与图片/卡片异步撑高时判断是否保持贴底）
  useEffect(() => {
    if (!isActive) return undefined;
    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    if (!scroller) return undefined;
    const syncPinned = () => {
      pinnedToBottomRef.current = isScrollerNearBottom({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    };
    scroller.addEventListener('scroll', syncPinned, { passive: true });
    return () => scroller.removeEventListener('scroll', syncPinned);
  }, [isActive, activeSession?.id]);

  // Android WebView 切回后卡片/图片异步排版撑高时，若用户原本贴底则自动保持贴底不飘走
  useEffect(() => {
    if (!isActive || isZeroState || typeof ResizeObserver === 'undefined') return undefined;
    const listEl = messagesListRef.current;
    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    if (!listEl || !scroller) return undefined;

    let userTouching = false;
    const onTouchStart = () => {
      userTouching = true;
    };
    const onTouchEnd = () => {
      userTouching = false;
      pinnedToBottomRef.current = isScrollerNearBottom({
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
      });
    };
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const ro = new ResizeObserver(() => {
      if (userTouching || !pinnedToBottomRef.current) return;
      const dist = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (dist > 2) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    ro.observe(listEl);

    return () => {
      ro.disconnect();
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isActive, isZeroState, activeSession?.id]);

  // 智能滚动锚点：
  // 1) 切回芝麻页绝不强制归零或重置已读位置；离开前停中间就保持原位，离开前在底部/首次进入/切会话/有新消息就稳定贴底；
  // 2) 离开期间收到新消息不再偷跑丢弃，切回瞬间立即定位到最新底部；
  // 3) 兼顾 Android WebView 首帧布局延迟，采用瞬时 scrollTop + 双帧兜底避免 smooth 动画被中断滚回顶部。
  useEffect(() => {
    const curSessionId = activeSession?.id || '';
    const sessionChanged = curSessionId !== prevSessionIdRef.current;
    const prevCount = prevMsgCountRef.current;
    const hasNewMessage = messages.length > prevCount;
    const becameActive = isActive && !wasActiveRef.current;

    if (sessionChanged) {
      prevSessionIdRef.current = curSessionId;
      prevMsgCountRef.current = messages.length;
      pinnedToBottomRef.current = true;
      if (messages.length > 0) {
        pendingBottomOnActivateRef.current = true;
      }
    } else if (!isActive) {
      // 离开芝麻页期间如果来了新主动消息且离开前在底部，记住待切回后贴底，不要提前丢弃
      if (hasNewMessage && pinnedToBottomRef.current) {
        pendingBottomOnActivateRef.current = true;
      }
      prevMsgCountRef.current = messages.length;
      wasActiveRef.current = false;
      return undefined;
    } else {
      prevMsgCountRef.current = messages.length;
    }

    wasActiveRef.current = isActive;
    if (!isActive || messages.length === 0) return undefined;

    const scroller = bottomAnchorRef.current?.closest('.app-scroll-v2');
    const isNearBottom = scroller
      ? isScrollerNearBottom({
          scrollTop: scroller.scrollTop,
          scrollHeight: scroller.scrollHeight,
          clientHeight: scroller.clientHeight,
        })
      : true;

    const needInstantBottom =
      sessionChanged ||
      (becameActive && (pendingBottomOnActivateRef.current || pinnedToBottomRef.current));

    if (needInstantBottom) {
      pendingBottomOnActivateRef.current = false;
      shouldForceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      let interrupted = false;
      const onUserTouch = () => {
        interrupted = true;
      };
      if (scroller) {
        scroller.addEventListener('touchstart', onUserTouch, { passive: true, once: true });
        scroller.addEventListener('pointerdown', onUserTouch, { passive: true, once: true });
        scroller.addEventListener('wheel', onUserTouch, { passive: true, once: true });
      }
      const snapBottom = () => {
        if (interrupted) return;
        const el = bottomAnchorRef.current?.closest('.app-scroll-v2');
        if (el) {
          el.scrollTop = el.scrollHeight;
        } else {
          bottomAnchorRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
        }
      };
      snapBottom();
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        snapBottom();
        raf2 = window.requestAnimationFrame(snapBottom);
      });
      const t = window.setTimeout(snapBottom, 90);
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
        window.clearTimeout(t);
        if (scroller) {
          scroller.removeEventListener('touchstart', onUserTouch);
          scroller.removeEventListener('pointerdown', onUserTouch);
          scroller.removeEventListener('wheel', onUserTouch);
        }
      };
    }

    if (shouldForceScrollBottomRef.current || (hasNewMessage && isNearBottom)) {
      shouldForceScrollBottomRef.current = false;
      pinnedToBottomRef.current = true;
      bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
    return undefined;
  }, [messages.length, streaming, isActive, activeSession?.id]);

  const buildAnalyticsCtx = useCallback(
    () => ({
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      selectedAccountId,
      getPosition,
      activeStrategies,
      settings,
      onNavigateAction,
      lastBacktestResult: lastBacktestRef.current,
    }),
    [
      funds,
      estimations,
      transactions,
      dcaPlans,
      accounts,
      selectedAccountId,
      getPosition,
      activeStrategies,
      settings,
      onNavigateAction,
    ]
  );

  const sendMessage = useCallback(
    async (text, sceneId = null, explicitImages = null) => {
      const imgsToSend = Array.isArray(explicitImages) ? explicitImages : pendingImages;
      const filesToSend = explicitImages ? [] : pendingFiles;
      const hasImages = imgsToSend.length > 0;
      const hasFiles = filesToSend.length > 0;
      const rawClean = String(text || '').trim();
      const clean =
        rawClean ||
        (hasFiles
          ? `请深度解析我上传的 Skill / 文档文件（${filesToSend.map((f) => f.name).join('、')}），告诉我它是干什么用的、哪些值得装、哪些冲突冗余、建议装到哪里，等我确认后再落库。`
          : hasImages
            ? '请识别我发送的这张截图里的内容，以清晰表格列出关键数据，并先判断我最想做的操作（例如补全历史日/月/年收益、同步持仓/调仓或加入自选）向我确认后再执行。'
            : '');
      if ((!clean && !hasImages && !hasFiles) || streaming) return;

      hapticLight();
      setShortcutsOpen(false);
      setDismissedIdleTs(Date.now());
      shouldForceScrollBottomRef.current = true;
      const sid = activeSession?.id || createSession();
      const prevMessages = activeSession?.messages || [];
      setInput('');
      setPendingImages([]);
      setPendingFiles([]);

      // 喂 Skill 闭环：若上传了 .md/.txt/.json/.yaml 文件，先做确定性深度解析并弹出确认卡片，严禁未经确认直接落库！
      if (hasFiles) {
        appendMessage(sid, {
          role: 'user',
          content: clean,
          attachedFiles: filesToSend.map((f) => ({ id: f.id, name: f.name, size: f.size, ext: f.ext })),
          ...(hasImages ? { images: imgsToSend } : {}),
        });

        const existingStrategies = useStrategyStore.getState().getAllStrategies();
        const existingMemories = useSesameStore.getState().memories || [];
        const proposals = [];
        for (const file of filesToSend) {
          const parsed = analyzeSkillFile({
            fileName: file.name,
            content: file.content,
            existingStrategies,
            existingMemories,
          });
          if (parsed.ok && parsed.proposal) {
            proposals.push(parsed.proposal);
          }
        }

        const summaryLines = proposals.map((p) => {
          const worthCnt = p.worthItems?.length || 0;
          const warnCnt = p.conflictOrRedundantItems?.length || 0;
          return `已深度解析 **${p.title}**（\`${p.fileName}\`）：提取出 **${worthCnt} 条高价值项**${
            warnCnt > 0 ? `，拦截 **${warnCnt} 条冲突/冗余项**` : ''
          }。${p.targetReason}。请在下方确认卡片中勾选要安装的条目，确认后才会写入本地库（随时可一键撤销）。`;
        });

        appendMessage(sid, {
          role: 'assistant',
          content:
            summaryLines.join('\n\n') ||
            '未能从该文件中提取出有效规则，请确认文件内容非空且包含清晰的规则或偏好说明。',
          skillProposals: proposals,
          model: '芝麻 Skill 解析引擎（确认前零写入）',
          isPending: false,
        });
        return;
      }

      setStreaming(true);

      appendMessage(sid, {
        role: 'user',
        content: clean,
        ...(hasImages ? { images: imgsToSend } : {}),
      });

      const baseCtx = buildAnalyticsCtx();
      let instantCard = null;
      let offlineBacktest = null;

      if (sceneId && sceneId !== 'strategies' && sceneId !== 'quant') {
        instantCard = await buildInstantSceneCard(sceneId, baseCtx).catch(() => null);
      }

      // 若点击「AI 量化回测」且尚未配置 API Key，直接离线跑一遍确定性真实复权净值回测演示
      if (sceneId === 'quant' && !hasApiKey) {
        const allSummary = computePortfolioSummaryData({ ...baseCtx, accountId: 'all' });
        const target = allSummary.holdings[0] || funds[0] || { code: '014854', name: '嘉实中证半导体指数增强A' };
        const hist = await fetchQuantAdjustedHistory(target.code).catch(() => null);
        if (hist?.ok) {
          const bt = runQuantBacktest(hist.points, {
            name: 'MA20低吸 + 满7天阶梯止盈',
            description: '低于20日均线2%或单日跌超1.5%分批加仓5000，盈利+12%且满7天止盈35%',
            fundCode: target.code,
            fundName: hist.fundName || target.name,
            lookbackDays: 365,
            initialCash: 100000,
            initialPositionPct: 30,
          });
          if (bt.ok) {
            offlineBacktest = bt;
            lastBacktestRef.current = bt;
          }
        }
      }

      const assistantId = appendMessage(sid, {
        role: 'assistant',
        content: '',
        toolTraces: [],
        reportCard: instantCard,
        actionProposals: [],
        backtestResult: offlineBacktest,
        model: hasApiKey ? `${providerMeta.name} · ${settings.model}` : '本机量化与查账引擎',
        isPending: hasApiKey,
      });

      if (!hasApiKey) {
        const localFallback = offlineBacktest
          ? `结论判断：已在「${offlineBacktest.dsl.fundName}」近 1 年真实复权净值上完成确定性回测（T+1 零前视偏差 + 7 天赎回费风控），策略总收益 **${offlineBacktest.metrics.totalReturnPct >= 0 ? '+' : ''}${offlineBacktest.metrics.totalReturnPct}%**，最大回撤 **${offlineBacktest.metrics.maxDrawdownPct}%**。\n\n你可以直接点击上方卡片「一键启用并反哺策略库」，或点顶部「芝麻」头像进入控制中心配置 API Key，开启**自然语言自由造策略与全应用直控**。`
          : instantCard
            ? '结论判断：以上数据已由本机确定性引擎按你的真实持仓精确算出。\n\n点击顶部「芝麻」头像进入控制中心填入 API Key（DeepSeek / MiniMax / 通义 / Gemini）即可解锁**自然语言控 App（加自选/定时加减仓）与 AI 量化调参**。'
            : '结论判断：当前尚未配置大模型 API Key，本机仍支持一键组合体检、重仓穿透与默认量化回测。\n\n点击顶部「芝麻」头像进入控制中心填入 API Key 后即可解锁完整私人投研搭档能力。';
        updateMessage(sid, assistantId, {
          content: localFallback,
          isPending: false,
        });
        setStreaming(false);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;

      // Option 2A：任务开始即挂载 Android 16 Live Updates / OPPO 流体云前台保活服务（静默不打扰，切后台无缝续航）
      const taskTitle = clean.slice(0, 18) || '芝麻正在分析';
      startSesameLiveTask({
        sessionId: sid,
        title: `芝麻 · ${taskTitle}`,
        shortText: '思考中',
        detail: '正在调取你的实时持仓与行情',
        progress: 14,
      });

      try {
        const summary = computePortfolioSummaryData({ ...baseCtx, accountId: selectedAccountId || 'all' });
        const allSummary = computePortfolioSummaryData({ ...baseCtx, accountId: 'all' });
        const systemPrompt = buildAdvisorSystemPrompt(
          summary,
          allSummary,
          activeStrategies,
          settings,
          accounts,
          historicalPnl,
          proactivePrefs.personaId,
          sesameMemories
        );
        const historyForModel = [
          ...prevMessages.map((m) => ({
            role: m.role,
            content: m.content,
            ...(Array.isArray(m.images) && m.images.length > 0 ? { images: m.images } : {}),
          })),
          {
            role: 'user',
            content: clean,
            ...(hasImages ? { images: imgsToSend } : {}),
          },
        ];

        const liveTraces = [];
        const liveProposals = [];
        let liveBacktest = null;
        let lastReasoningReported = 0;

        // 强制 Read-Your-Writes：每次工具调用均实时取最新 Zustand Store 状态，杜绝旧闭包脏读
        const getLiveStores = () => ({
          fundStore: useFundStore.getState(),
          tradeStore: useTradeStore.getState(),
          accountStore: useAccountStore.getState(),
          strategyStore: useStrategyStore.getState(),
          settingsStore: useSettingsStore.getState(),
          proactiveStore: useProactiveStore.getState(),
          sesameStore: useSesameStore.getState(),
        });

        const toolCtx = {
          ...baseCtx,
          getStores: getLiveStores,
          stores: getLiveStores(),
          onActionReceipt: (receipt) => {
            liveProposals.push(receipt);
            updateMessage(
              sid,
              assistantId,
              { actionProposals: [...liveProposals] },
              { persist: 'immediate' }
            );
            setActingUntilTs(Date.now() + 3800);
            onNotify?.(receipt.title);
          },
          onBacktestResult: (bt) => {
            liveBacktest = bt;
            lastBacktestRef.current = bt;
            setActingUntilTs(Date.now() + 3800);
            updateMessage(sid, assistantId, { backtestResult: bt }, { persist: 'immediate' });
          },
        };

        const res = await streamAdvisorChat({
          messages: historyForModel,
          systemPrompt,
          tools: AGENT_TOOL_DEFINITIONS,
          executeTool: (name, args) => executeFundTool(name, args, toolCtx),
          signal: controller.signal,
          onProgress: (p) => {
            if (!p || p.stage === 'done') return;
            updateSesameLiveTask({
              sessionId: sid,
              title: `芝麻 · ${taskTitle}`,
              shortText: p.shortText || '处理中',
              detail: p.detail || '任务推进中',
              progress: p.percent || 40,
            });
          },
          onToolTrace: (trace) => {
            if (trace.status === 'running') {
              setActiveToolName(trace.name);
              const label = TOOL_DISPLAY_LABELS[trace.name] || trace.name;
              updateSesameLiveTask({
                sessionId: sid,
                title: `芝麻 · ${taskTitle}`,
                shortText: label.slice(0, 6),
                detail: `正在${label}...`,
                progress: ACTING_TOOL_NAMES.has(trace.name) ? 62 : 44,
              });
            } else {
              setActiveToolName((prev) => (prev === trace.name ? '' : prev));
              if (ACTING_TOOL_NAMES.has(trace.name)) {
                setActingUntilTs(Date.now() + 3800);
              }
            }
            const idx = liveTraces.findIndex((t) => t.name === trace.name);
            if (idx >= 0) liveTraces[idx] = trace;
            else liveTraces.push(trace);
            updateMessage(sid, assistantId, { toolTraces: [...liveTraces] }, { persist: 'debounced' });
          },
          onReasoning: (fullReasoning) => {
            const len = String(fullReasoning || '').length;
            if (len > 0 && (lastReasoningReported === 0 || len - lastReasoningReported >= 36)) {
              lastReasoningReported = len;
              setLiveReasoningChars(len);
              updateMessage(sid, assistantId, { reasoningChars: len }, { persist: 'none' });
            }
          },
          onToken: (fullText, isFinal) => {
            setLiveReasoningChars(0);
            updateMessage(
              sid,
              assistantId,
              {
                content: fullText,
                reasoningChars: 0,
                isPending: false,
              },
              { persist: isFinal ? 'immediate' : 'debounced' }
            );
          },
        });

        const finalContent =
          res.text ||
          (res.aborted ? '（已停止生成）' : '模型未返回文本内容，请检查模型配置后重试。');

        updateMessage(
          sid,
          assistantId,
          (prev) => ({
            ...prev,
            content: res.text || prev.content || finalContent,
            toolTraces: liveTraces.length > 0 ? liveTraces : res.toolTraces || [],
            actionProposals: liveProposals.length > 0 ? liveProposals : prev.actionProposals || [],
            backtestResult: liveBacktest || prev.backtestResult || null,
            isPending: false,
          }),
          { persist: 'immediate' }
        );

        if (res.aborted) {
          cancelSesameLiveTask();
        } else {
          const summaryLine = String(res.text || finalContent)
            .replace(/[#*`>\n]+/g, ' ')
            .trim()
            .slice(0, 88);
          completeSesameLiveTask({
            sessionId: sid,
            title: '芝麻已完成，点开看结果',
            summary: summaryLine || '任务已执行完毕，点击回到芝麻查看详情',
            isBackground: isAppCurrentlyBackgrounded(),
          });
        }
      } catch (err) {
        updateMessage(
          sid,
          assistantId,
          {
            content: `请求失败：${err.message}\n\n请检查「设置 → AI 模型服务」中的 API Key、模型 ID 与网络连通性。`,
            isPending: false,
            isError: true,
          },
          { persist: 'immediate' }
        );
        cancelSesameLiveTask();
      } finally {
        abortRef.current = null;
        flushPersistence?.();
        setActiveToolName('');
        setLiveReasoningChars(0);
        setStreaming(false);
      }
    },
    [
      activeSession,
      activeStrategies,
      accounts,
      appendMessage,
      buildAnalyticsCtx,
      createSession,
      flushPersistence,
      funds,
      hasApiKey,
      historicalPnl,
      onNotify,
      pendingImages,
      proactivePrefs.personaId,
      providerMeta.name,
      selectedAccountId,
      sesameMemories,
      settings,
      streaming,
      updateMessage,
    ]
  );

  // 承接来自主动卡片 / 收益日历 / 安卓本地通知的直达上下文（自动发问或拉起选图）
  useEffect(() => {
    if (!isActive || !pendingLaunch || streaming) return;
    const payload = pendingLaunch;
    onConsumePendingLaunch?.();

    if (payload.openImagePicker) {
      if (payload.prefillPrompt) {
        setInput(payload.prefillPrompt);
      }
      onNotify?.('请选择支付宝/天天基金截图，芝麻将自动识别并向你确认操作');
      setTimeout(() => {
        imageInputRef.current?.click();
      }, 220);
      return;
    }

    if (payload.prompt) {
      sendMessage(payload.prompt, payload.sceneId || null, []);
    }
  }, [isActive, pendingLaunch, streaming, onConsumePendingLaunch, onNotify, sendMessage]);

  const handleStop = () => {
    abortRef.current?.abort();
    cancelSesameLiveTask();
    flushPersistence?.();
    setActiveToolName('');
    setLiveReasoningChars(0);
    setStreaming(false);
  };

  const handleMinimizeToFluidCloud = async () => {
    const moved = await sendSesameToFluidCloudBackground();
    if (!moved) {
      onNotify?.('已挂入流体云实时任务（安卓真机将自动收起至顶部流体云胶囊，完成后提醒点开）');
    }
  };

  const handleNewChat = useCallback(() => {
    if (streaming) {
      abortRef.current?.abort();
      setActiveToolName('');
      setLiveReasoningChars(0);
      setStreaming(false);
    }
    createSession();
    onNotify?.('已新建芝麻对话');
  }, [createSession, onNotify, streaming]);

  const handleExecuteShortcut = useCallback(
    (sc) => {
      setShortcutsOpen(false);
      if (!sc) return;
      if (sc.kind === 'strategies') {
        setStrategySheetOpen(true);
        return;
      }
      if (sc.kind === 'intel') {
        handleManualIntelScan();
        return;
      }
      sendMessage(sc.prompt, sc.sceneId || null);
    },
    [handleManualIntelScan, sendMessage]
  );

  const handleUseStrategyInChat = (skill) => {
    setStrategySheetOpen(false);
    sendMessage(
      `请严格按照「${skill.name}」策略纪律，调用工具体检我当前账户的全部持仓，逐只指出哪些符合纪律、哪些需要调整以及具体操作比例。`,
      'xray'
    );
  };

  const handleCopyMsg = async (text) => {
    try {
      await navigator.clipboard?.writeText(text);
      onNotify?.('已复制回复内容');
    } catch {
      onNotify?.('复制失败');
    }
  };

  const zeroStateShortcuts = useMemo(() => {
    const list = enabledShortcuts.length > 0 ? enabledShortcuts : sesameShortcuts || [];
    return list.slice(0, 4);
  }, [enabledShortcuts, sesameShortcuts]);

  return (
    <div className={`tab-page advisor-page ${isZeroState ? 'is-zero' : 'is-chat'}`}>
      {/* 顶部中央 3 态动态「芝麻」形象 + 实时状态胶囊（居中嵌入左标题与右双键之间，点击打开控制中心） */}
      {isActive &&
        !hubOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="sesame-stage-portal">
            <SesameAvatar
              variant="floating"
              state={sesameAvatarState.state}
              tone={sesameAvatarState.tone}
              statusText={sesameAvatarState.statusText}
              active={isActive && !hubOpen}
              onClick={() => openSesameHub('history')}
            />
          </div>,
          document.body
        )}

      {/* 零态精简欢迎工作台（顶部已有居中动态芝麻，下方只留高价值轻入口，克制留白） */}
      {isZeroState && (
        <div className="advisor-zero-wrap">
          <div className="sesame-zero-status-row">
            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('persona')}
            >
              <UserRound size={12} strokeWidth={2.2} />
              <span>{activePersona.shortLabel}</span>
              {sesameMemories.length > 0 && (
                <span className="sesame-zero-pill-badge num-tabular">
                  <Fingerprint size={10} />
                  {sesameMemories.length}
                </span>
              )}
            </button>

            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('models')}
            >
              <Wallet size={12} strokeWidth={2.2} />
              <span>{currentAccountName}</span>
            </button>

            <button
              type="button"
              className="sesame-zero-pill spring-press"
              onClick={() => openSesameHub('models')}
            >
              <span className={`sesame-live-dot tone-${hasApiKey ? 'online' : 'standby'}`} />
              <span>{hasApiKey ? providerMeta.name : '配模型'}</span>
            </button>
          </div>

          <div className="advisor-quick-grid">
            {zeroStateShortcuts.map((sc, idx) => {
              const Icon = SHORTCUT_ICON_MAP[sc.iconKey] || Sparkles;
              const tone = QUICK_TONE_MAP[sc.id] || 'indigo';
              const isFeatured = idx === 0 && zeroStateShortcuts.length % 2 === 1;
              return (
                <button
                  key={sc.id}
                  type="button"
                  className={`advisor-quick-card tone-${tone} ${isFeatured ? 'is-featured' : ''}`}
                  onClick={() => handleExecuteShortcut(sc)}
                >
                  <div className="advisor-quick-top">
                    <span className="advisor-quick-icon">
                      <Icon size={17} strokeWidth={2.1} />
                    </span>
                    {sc.id === 'strategies' && (
                      <span className="advisor-quick-badge num-tabular">
                        {activeStrategies.length} 套启用
                      </span>
                    )}
                    {sc.id === 'quant' && (
                      <span className="advisor-quick-badge">T+1 实测</span>
                    )}
                  </div>
                  <span className="advisor-quick-title">{sc.label}</span>
                  <span className="advisor-quick-desc">{sc.desc}</span>
                </button>
              );
            })}
          </div>

          <div className="sesame-suggest-section">
            <div className="sesame-suggest-head">
              <span className="sesame-suggest-title">
                猜你想问 · {dynamicSuggestions.phaseLabel}
              </span>
              <button
                type="button"
                className="sesame-suggest-refresh spring-press"
                onClick={handleRefreshSuggestions}
                aria-label="换一批建议"
              >
                <RefreshCw size={11} strokeWidth={2.3} />
                <span>换一批</span>
              </button>
            </div>
            <div className="advisor-prompt-chips">
              {(dynamicSuggestions.items || []).map((chip) => (
                <button
                  key={chip.id || chip.label}
                  type="button"
                  className="advisor-prompt-chip"
                  onClick={() => {
                    if (chip.openImage) {
                      setInput('帮我识别这张历史收益截图，列出数据并向我确认后再补全到收益日历');
                      imageInputRef.current?.click();
                    } else {
                      sendMessage(chip.prompt);
                    }
                  }}
                >
                  {chip.openImage ? <ImagePlus size={12} /> : <Sparkles size={12} />}
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 对话消息流 */}
      {!isZeroState && (
        <div ref={messagesListRef} className="advisor-messages-list">
          {messages.map((msg, msgIndex) => {
            const isUser = msg.role === 'user';
            const dayKey = getCnDayKey(msg.createdAt);
            const prevDayKey = msgIndex > 0 ? getCnDayKey(messages[msgIndex - 1]?.createdAt) : '';
            const showDateDivider = Boolean(dayKey && dayKey !== prevDayKey);
            const msgTimeLabel = formatCnMsgTime(msg.createdAt, idleNowMs);
            return (
              <div key={msg.id} className="advisor-msg-group">
                {showDateDivider && (
                  <div className="advisor-date-divider" role="separator">
                    <span>{formatCnDateDivider(msg.createdAt, idleNowMs)}</span>
                  </div>
                )}
                <div
                  className={`advisor-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}
                >
                <div className={`advisor-bubble ${isUser ? 'is-user' : 'is-assistant'}`}>
                  {!isUser && msg.toolTraces && msg.toolTraces.length > 0 && (
                    <div className="advisor-tool-traces">
                      {msg.toolTraces.map((tr, i) => (
                        <span key={`${tr.name}-${i}`} className="advisor-tool-pill">
                          {tr.status === 'done' ? (
                            <CheckCircle2 size={11} />
                          ) : (
                            <Database size={11} />
                          )}
                          <span>{TOOL_DISPLAY_LABELS[tr.name] || tr.name}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {!isUser && msg.reportCard && <InstantReportCard card={msg.reportCard} />}

                  {!isUser && msg.backtestResult && (
                    <QuantBacktestCard
                      result={msg.backtestResult}
                      onNotify={onNotify}
                    />
                  )}

                  {!isUser && Array.isArray(msg.actionProposals) && msg.actionProposals.length > 0 && (
                    <div className="advisor-proposals-stack">
                      {msg.actionProposals.map((prop) => (
                        <ActionProposalCard
                          key={prop.id}
                          proposal={prop}
                          onNotify={onNotify}
                          onOpenFund={(f) => onNavigateAction?.({ target: 'open_fund', fund: f })}
                          onStatusChange={(pid, nextStatus) => {
                            if (!activeSession?.id) return;
                            updateMessage(activeSession.id, msg.id, (prev) => ({
                              ...prev,
                              actionProposals: (prev.actionProposals || []).map((item) =>
                                item.id === pid ? { ...item, status: nextStatus } : item
                              ),
                            }));
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {!isUser && Array.isArray(msg.skillProposals) && msg.skillProposals.length > 0 && (
                    <div className="advisor-proposals-stack">
                      {msg.skillProposals.map((sp) => (
                        <SkillProposalCard
                          key={sp.id}
                          proposal={sp}
                          onNotify={onNotify}
                          onUpdateProposal={(nextProp) => {
                            if (!activeSession?.id) return;
                            updateMessage(
                              activeSession.id,
                              msg.id,
                              (prev) => ({
                                ...prev,
                                skillProposals: (prev.skillProposals || []).map((item) =>
                                  item.id === nextProp.id ? nextProp : item
                                ),
                              }),
                              { persist: 'immediate' }
                            );
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {isUser ? (
                    <div className="advisor-user-body">
                      {Array.isArray(msg.attachedFiles) && msg.attachedFiles.length > 0 && (
                        <div className="advisor-user-files">
                          {msg.attachedFiles.map((f) => (
                            <span key={f.id} className="advisor-user-file-chip">
                              <FileCode2 size={12} />
                              <span>{f.name}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {msg.audioMemo?.dataUrl && (
                        <div className="advisor-user-audio">
                          <audio controls src={msg.audioMemo.dataUrl} preload="metadata" />
                          <span>{msg.audioMemo.durationSec || 1}s 语音</span>
                        </div>
                      )}
                      {Array.isArray(msg.images) && msg.images.length > 0 && (
                        <div className="advisor-user-images">
                          {msg.images.map((im, idx) => {
                            const src = typeof im === 'string' ? im : im?.dataUrl;
                            if (!src) return null;
                            return (
                              <button
                                key={im?.id || idx}
                                type="button"
                                className="advisor-user-img-btn"
                                onClick={() => setLightboxImage(src)}
                                aria-label="查看大图"
                              >
                                <img src={src} alt={im?.name || '用户截图'} className="advisor-user-img" />
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {msg.hadImagesCount > 0 && (!msg.images || msg.images.length === 0) && (
                        <div className="advisor-img-archived-tag">
                          已归档 {msg.hadImagesCount} 张历史截图
                        </div>
                      )}
                      {msg.content && <div className="advisor-user-text">{msg.content}</div>}
                    </div>
                  ) : msg.proactiveIntel ? (
                    <ProactiveIntelBubble
                      intel={msg.proactiveIntel}
                      content={msg.content}
                      onDeepDive={(intel) => {
                        const top = intel.matchedFunds?.[0];
                        sendMessage(
                          `请围绕刚才推送的一手情报「${intel.title}」（来源：${intel.sourceLabel}，盘面验证：${intel.pricedIn?.label || ''}），结合我持仓「${top?.name || ''}」当前仓位占比(${top?.weightPct?.toFixed(1) || 0}%)和持有天数(${top?.avgDays ?? 0}天)，深度分析它对后续走势的实质影响，以及 15:00 前我应该如何应对？`,
                          null,
                          []
                        );
                      }}
                      onOpenFund={(f) => {
                        const hit = funds.find((item) => item.code === f.code) || f;
                        onNavigateAction?.({ target: 'open_fund', fund: hit });
                      }}
                    />
                  ) : msg.isPending && !msg.content ? (
                    <div className="advisor-thinking">
                      <span className="thinking-dot" />
                      <span className="thinking-dot" />
                      <span className="thinking-dot" />
                      <span>
                        {msg.reasoningChars > 0
                          ? `芝麻正在深度推演（已思考 ${msg.reasoningChars} 字）...`
                          : '芝麻正在结合持仓与记忆分析...'}
                      </span>
                    </div>
                  ) : (
                    <RichMarkdown content={msg.content} />
                  )}

                  {!isUser && !msg.isPending && msg.content && (
                    <div className="advisor-bubble-foot">
                      <span className="advisor-bubble-meta">
                        <span className="advisor-bubble-model">{msg.model || '芝麻'}</span>
                        {msgTimeLabel && (
                          <span className="advisor-bubble-time num-tabular">{msgTimeLabel}</span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="advisor-copy-btn"
                        onClick={() => handleCopyMsg(msg.content)}
                      >
                        <Copy size={12} />
                        <span>复制</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              </div>
            );
          })}
          {showIdleSuggestions && (
            <div className="sesame-idle-suggest-card" role="region" aria-label="猜你想问引导">
              <div className="sesame-suggest-head">
                <span className="sesame-suggest-title">
                  猜你想问 · {dynamicSuggestions.phaseLabel}
                </span>
                <div className="sesame-idle-suggest-actions">
                  <button
                    type="button"
                    className="sesame-suggest-refresh spring-press"
                    onClick={handleRefreshSuggestions}
                    aria-label="换一批建议"
                  >
                    <RefreshCw size={11} strokeWidth={2.3} />
                    <span>换一批</span>
                  </button>
                  <button
                    type="button"
                    className="sesame-idle-dismiss-btn spring-press"
                    onClick={() => setDismissedIdleTs(Math.max(lastMsgTs, Date.now()))}
                    aria-label="收起猜你想问"
                  >
                    <X size={12} strokeWidth={2.3} />
                  </button>
                </div>
              </div>
              <div className="advisor-prompt-chips">
                {(dynamicSuggestions.items || []).slice(0, 3).map((chip) => (
                  <button
                    key={chip.id || chip.label}
                    type="button"
                    className="advisor-prompt-chip"
                    onClick={() => {
                      if (chip.openImage) {
                        setInput('帮我识别这张历史收益截图，列出数据并向我确认后再补全到收益日历');
                        imageInputRef.current?.click();
                      } else {
                        sendMessage(chip.prompt);
                      }
                    }}
                  >
                    {chip.openImage ? <ImagePlus size={12} /> : <Sparkles size={12} />}
                    <span>{chip.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div ref={bottomAnchorRef} className="advisor-bottom-anchor" />
        </div>
      )}

      {/* 底部液态玻璃输入胶囊 + 防漏字渐变遮罩（纯图标集成快捷指令/猜你想问，零悬浮遮挡） */}
      {isActive &&
        !hubOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div className="advisor-bottom-mask" aria-hidden="true" />
            <div className="advisor-composer-wrap">
              <div className="advisor-composer-stack" ref={shortcutsAnchorRef}>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleSelectImages}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.md,.txt,.json,.yaml,.yml,.csv,text/plain,text/markdown,application/json"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleSelectAnyFiles}
                />

              {streaming && !isIosNative() && (
                <div className="sesame-composer-pills-row">
                  <GlassSurface
                    pill
                    className="sesame-fluid-bg-btn spring-press"
                    role="button"
                    tabIndex={0}
                    aria-label="挂入流体云后台执行"
                    onClick={handleMinimizeToFluidCloud}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleMinimizeToFluidCloud();
                      }
                    }}
                  >
                    <Cloud size={12} strokeWidth={2.3} />
                    <span>挂流体云</span>
                  </GlassSurface>
                </div>
              )}

              {shortcutsOpen && (
                <div className="sesame-shortcuts-anchor">
                  <div
                    className="sesame-shortcuts-popover"
                    role="menu"
                    aria-label="猜你想问与快捷指令"
                  >
                    <div className="sesame-shortcuts-section-head">
                      <span>猜你想问 · {dynamicSuggestions.phaseLabel}</span>
                      <button
                        type="button"
                        className="sesame-shortcuts-mini-refresh spring-press"
                        onClick={handleRefreshSuggestions}
                        aria-label="换一批猜你想问"
                      >
                        <RefreshCw size={11} strokeWidth={2.2} />
                        <span>换一批</span>
                      </button>
                    </div>
                    <div className="sesame-shortcuts-suggest-list">
                      {(dynamicSuggestions.items || []).slice(0, 3).map((chip) => (
                        <button
                          key={chip.id || chip.label}
                          type="button"
                          role="menuitem"
                          className="sesame-shortcut-suggest-item spring-press"
                          onClick={() => {
                            setShortcutsOpen(false);
                            if (chip.openImage) {
                              setInput('帮我识别这张历史收益截图，列出数据并向我确认后再补全到收益日历');
                              imageInputRef.current?.click();
                            } else {
                              sendMessage(chip.prompt);
                            }
                          }}
                        >
                          <Sparkles size={12} strokeWidth={2.1} className="sesame-shortcut-suggest-icon" />
                          <span>{chip.label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="sesame-shortcuts-divider" />

                    <div className="sesame-shortcuts-list">
                      {enabledShortcuts.length === 0 ? (
                        <div className="sesame-shortcuts-empty">
                          暂未开启快捷指令，点下方管理可勾选或自定义
                        </div>
                      ) : (
                        enabledShortcuts.map((sc) => {
                          const Icon = SHORTCUT_ICON_MAP[sc.iconKey] || Sparkles;
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              role="menuitem"
                              className="sesame-shortcut-item spring-press"
                              disabled={sc.kind === 'intel' && scanningIntel}
                              onClick={() => handleExecuteShortcut(sc)}
                            >
                              <span className="sesame-shortcut-item-icon">
                                <Icon
                                  size={14}
                                  strokeWidth={2.1}
                                  className={sc.kind === 'intel' && scanningIntel ? 'apple-spin' : ''}
                                />
                              </span>
                              <span className="sesame-shortcut-item-label">
                                {sc.kind === 'intel' && scanningIntel ? '巡检中...' : sc.label}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                    <div className="sesame-shortcuts-foot">
                      <button
                        type="button"
                        className="sesame-shortcut-foot-btn spring-press"
                        onClick={() => {
                          setShortcutsOpen(false);
                          handleNewChat();
                        }}
                      >
                        <Plus size={12} strokeWidth={2.3} />
                        <span>新对话</span>
                      </button>
                      <button
                        type="button"
                        className="sesame-shortcut-foot-btn spring-press"
                        onClick={() => openSesameHub('shortcuts')}
                      >
                        <Settings2 size={12} strokeWidth={2.1} />
                        <span>管理指令</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {pendingImages.length > 0 && (
                <div className="advisor-pending-images">
                  {pendingImages.map((im) => (
                    <div key={im.id} className="advisor-pending-thumb">
                      <img
                        src={im.dataUrl}
                        alt={im.name}
                        onClick={() => setLightboxImage(im.dataUrl)}
                      />
                      <button
                        type="button"
                        className="advisor-pending-remove"
                        onClick={() => handleRemovePendingImage(im.id)}
                        aria-label="移除图片"
                      >
                        <X size={11} strokeWidth={2.5} />
                      </button>
                    </div>
                  ))}
                  <span className="advisor-pending-hint">
                    已选 {pendingImages.length} 张图 · 直接发送即可识图分析
                  </span>
                </div>
              )}

              {pendingFiles.length > 0 && (
                <div className="advisor-pending-files">
                  {pendingFiles.map((f) => (
                    <span key={f.id} className="advisor-pending-file-chip">
                      <FileCode2 size={12} />
                      <span className="advisor-pending-file-name">{f.name}</span>
                      <button
                        type="button"
                        className="advisor-pending-file-del"
                        onClick={() => handleRemovePendingFile(f.id)}
                        aria-label={`移除文件 ${f.name}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <span className="advisor-pending-hint">
                    点发送后先深度解析，由你确认再安装
                  </span>
                </div>
              )}

              <GlassSurface pill className="advisor-composer-box">
                <button
                  type="button"
                  className={`advisor-mic-btn spring-press ${
                    pendingImages.length > 0 || pendingFiles.length > 0 ? 'has-media' : ''
                  }`}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="上传图片或 Skill/文档文件"
                  title="上传截图、SKILL.md、.txt、.json 文件"
                >
                  <Paperclip size={16} strokeWidth={2.1} />
                </button>

                <button
                  type="button"
                  className={`advisor-mic-btn sesame-composer-suggest-btn spring-press ${
                    shortcutsOpen ? 'is-active' : ''
                  }`}
                  onClick={() => {
                    hapticLight();
                    setShortcutsOpen((v) => !v);
                  }}
                  aria-label={shortcutsOpen ? '收起猜你想问与快捷指令' : '打开猜你想问与快捷指令'}
                  aria-expanded={shortcutsOpen}
                  title="猜你想问与快捷指令"
                >
                  <Sparkles size={16} strokeWidth={2.1} />
                </button>

                <textarea
                  ref={inputRef}
                  className="advisor-composer-input"
                  rows={1}
                  placeholder={
                    pendingFiles.length > 0
                      ? '可补充说明，或直接发送解析 Skill...'
                      : pendingImages.length > 0
                        ? '补句说明，或直接发送...'
                        : '发截图、喂Skill或问芝麻...'
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      sendMessage(input);
                    }
                  }}
                />
                {streaming ? (
                  <button
                    type="button"
                    className="advisor-send-btn is-stop"
                    onClick={handleStop}
                    aria-label="停止生成"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="advisor-send-btn"
                    disabled={
                      !input.trim() &&
                      pendingImages.length === 0 &&
                      pendingFiles.length === 0
                    }
                    onClick={() => sendMessage(input)}
                    aria-label="发送消息"
                  >
                    <Send size={15} strokeWidth={2.2} />
                  </button>
                )}
              </GlassSurface>
            </div>
          </div>
          </>,
          document.body
        )}

      {/* 大图预览灯箱 */}
      {lightboxImage &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="advisor-lightbox-backdrop"
            role="dialog"
            aria-label="图片预览"
            onClick={() => setLightboxImage(null)}
          >
            <button
              type="button"
              className="advisor-lightbox-close"
              onClick={() => setLightboxImage(null)}
              aria-label="关闭大图预览"
            >
              <X size={20} />
            </button>
            <img
              src={lightboxImage}
              alt="大图预览"
              className="advisor-lightbox-img"
              onClick={(e) => e.stopPropagation()}
            />
          </div>,
          document.body
        )}

      {/* 芝麻控制中心（点击顶部中央动态芝麻形象打开：历史 / 模型 / 人设与记忆 / 快捷指令 / 策略与任务） */}
      <SesameHubModal
        open={hubOpen}
        initialTab={hubInitialTab}
        avatarState={sesameAvatarState}
        hasApiKey={hasApiKey}
        scanningIntel={scanningIntel}
        onClose={() => setHubOpen(false)}
        onNewChat={handleNewChat}
        onOpenAISettings={onOpenAISettings}
        onOpenStrategyLibrary={() => setStrategySheetOpen(true)}
        onRunIntelPatrol={handleManualIntelScan}
        onNotify={onNotify}
      />

      {/* 策略合集抽屉 */}
      <Sheet
        open={strategySheetOpen}
        onOpenChange={setStrategySheetOpen}
        title="基金策略合集（Skill & 量化）"
        closeButton
        snapPoints={[0.9]}
        fadeFromIndex={0}
        className="yangji-glisse-sheet"
      >
        <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
          <StrategyLibraryPanel
            onNotify={onNotify}
            onUseStrategyInChat={handleUseStrategyInChat}
          />
        </div>
      </Sheet>
    </div>
  );
}

export default memo(AdvisorView);
