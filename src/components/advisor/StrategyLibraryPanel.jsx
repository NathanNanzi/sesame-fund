/**
 * StrategyLibraryPanel — 声明式基金策略包（Strategy Skill）管理与导入组件
 * 同时复用于「智囊 -> 策略合集」与「设置 -> 基金策略包」
 * 支持一键开关内置专业策略、导入标准 SKILL.md / JSON / 纯文本策略、复制导出 SKILL.md
 */

import { useState, useRef } from 'react';
import { Switch } from 'glisse';
import {
  Plus,
  Upload,
  Copy,
  Trash2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  FileCode2,
} from 'lucide-react';
import useStrategyStore from '../../store/useStrategyStore';
import { exportStrategyAsMarkdown } from '../../data/builtinStrategies';
import { t, useI18n } from '../../i18n';

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const SAMPLE_SKILL_TEMPLATE_KEY = 'sl.sampleTemplate';

export default function StrategyLibraryPanel({ onNotify, onUseStrategyInChat = null }) {
  // 订阅语言变化：切换语言时策略库文案即时刷新
  useI18n();
  const enabledMap = useStrategyStore((s) => s.enabledMap);
  const customStrategies = useStrategyStore((s) => s.customStrategies);
  const getAllStrategies = useStrategyStore((s) => s.getAllStrategies);
  const toggleStrategy = useStrategyStore((s) => s.toggleStrategy);
  const importFromText = useStrategyStore((s) => s.importFromText);
  const removeCustomStrategy = useStrategyStore((s) => s.removeCustomStrategy);

  // 订阅 enabledMap 与 customStrategies 变化
  const strategies = getAllStrategies(enabledMap, customStrategies);
  const activeCount = strategies.filter((s) => s.enabled).length;

  const [expandedId, setExpandedId] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef(null);

  const handleImportSubmit = () => {
    const res = importFromText(importText);
    if (!res.ok) {
      setImportError(res.error || t('sl.parseFailed'));
      return;
    }
    setImportError('');
    setImportText('');
    setShowImport(false);
    onNotify?.(t('sl.importedCount', { count: res.strategies.length }));
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      const res = importFromText(content, file.name);
      if (!res.ok) {
        setImportError(res.error || t('sl.fileFailed'));
        setShowImport(true);
      } else {
        setImportError('');
        setShowImport(false);
        onNotify?.(t('sl.importedOne', { name: res.strategies[0]?.name || file.name }));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopySkill = async (skill) => {
    const md = exportStrategyAsMarkdown(skill);
    const ok = await copyText(md);
    onNotify?.(ok ? t('sl.copied', { name: skill.name }) : t('sl.copyFailed'));
  };

  return (
    <div className="strategy-lib-wrap">
      <div className="strategy-lib-banner">
        <div className="strategy-lib-banner-info">
          <span className="strategy-lib-count">
            {t('sl.enabledCount')} <strong>{activeCount}</strong> {t('sl.enabledOf', { total: strategies.length })}
          </span>
          <span className="strategy-lib-sub">
            {t('sl.enabledHint')}
          </span>
        </div>
        <div className="strategy-lib-banner-actions">
          <button
            type="button"
            className="strategy-lib-btn primary"
            onClick={() => setShowImport((v) => !v)}
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>{showImport ? t('sl.collapseImport') : t('sl.importStrategy')}</span>
          </button>
          <button
            type="button"
            className="strategy-lib-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} strokeWidth={2.1} />
            <span>{t('sl.pickFile')}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.json,.txt"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
        </div>
      </div>

      {showImport && (
        <div className="strategy-import-card">
          <div className="strategy-import-head">
            <span className="strategy-import-title">
              <FileCode2 size={15} strokeWidth={2.1} />
              <span>{t('sl.pasteTitle')}</span>
            </span>
            <button
              type="button"
              className="strategy-sample-link"
              onClick={() => {
                setImportText(SAMPLE_SKILL_TEMPLATE);
                setImportError('');
              }}
            >
              {t('sl.fillDemo')}
            </button>
          </div>
          <textarea
            className="settings-textarea strategy-import-textarea"
            rows={6}
            {...{ placeholder: t('sl.pastePlaceholder') }}
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportError('');
            }}
          />
          {importError && <div className="settings-status status-err">{importError}</div>}
          <div className="strategy-import-footer">
            <button
              type="button"
              className="settings-primary-btn"
              style={{ flex: 1 }}
              onClick={handleImportSubmit}
            >
              <CheckCircle2 size={15} />
              <span>{t('sl.parseAndEnable')}</span>
            </button>
          </div>
        </div>
      )}

      <div className="strategy-skill-list">
        {strategies.map((skill) => {
          const isOpen = expandedId === skill.id;
          return (
            <div
              key={skill.id}
              className={`strategy-skill-card ${skill.enabled ? 'is-enabled' : ''}`}
            >
              <div className="strategy-skill-top">
                <button
                  type="button"
                  className="strategy-skill-main"
                  onClick={() => setExpandedId(isOpen ? null : skill.id)}
                >
                  <div className="strategy-skill-title-row">
                    <span className="strategy-skill-name">{skill.name}</span>
                    <span className={`strategy-skill-badge ${skill.source === 'imported' ? 'is-custom' : ''}`}>
                      {skill.source === 'imported' ? t('sl.importSkill') : skill.category}
                    </span>
                  </div>
                  <p className="strategy-skill-desc">{skill.summary}</p>
                </button>
                <div className="strategy-skill-switch">
                  <Switch
                    aria-label={t('sl.enableAria', { name: skill.name })}
                    checked={Boolean(skill.enabled)}
                    onCheckedChange={(val) => {
                      toggleStrategy(skill.id, val);
                      onNotify?.(t('sl.toggled', { state: val ? t('sl.stateEnabled') : t('sl.stateDisabled'), name: skill.name }));
                    }}
                  />
                </div>
              </div>

              <div className="strategy-skill-meta-row">
                <div className="strategy-skill-tags">
                  {(skill.tags || []).slice(0, 3).map((tag) => (
                    <span key={tag} className="strategy-tag-chip">
                      {tag}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="strategy-expand-btn"
                  onClick={() => setExpandedId(isOpen ? null : skill.id)}
                >
                  <span>{isOpen ? t('sl.collapseRules') : t('sl.viewRules')}</span>
                  {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              </div>

              {isOpen && (
                <div className="strategy-skill-detail">
                  <ul className="strategy-rules-list">
                    {(skill.rules || []).map((rule, i) => (
                      <li key={i}>{rule}</li>
                    ))}
                  </ul>
                  <div className="strategy-detail-actions">
                    {onUseStrategyInChat && (
                      <button
                        type="button"
                        className="strategy-lib-btn primary"
                        onClick={() => onUseStrategyInChat(skill)}
                      >
                        {t('sl.useToReview')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="strategy-lib-btn"
                      onClick={() => handleCopySkill(skill)}
                    >
                      <Copy size={13} />
                      <span>{t('sl.exportMd')}</span>
                    </button>
                    {skill.source === 'imported' && (
                      <button
                        type="button"
                        className="strategy-lib-btn danger"
                        onClick={() => {
                          removeCustomStrategy(skill.id);
                          onNotify?.(t('sl.deleted', { name: skill.name }));
                        }}
                      >
                        <Trash2 size={13} />
                        <span>{t('sl.delete')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
