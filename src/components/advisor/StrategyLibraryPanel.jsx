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

const SAMPLE_SKILL_TEMPLATE = `---
name: 宽基估值温度定投
category: 估值定投
description: 按指数估值分位动态调整每周定投倍数，低估多买、高估止盈
tags: [沪深300, 估值分位, 定投]
---

# 宽基估值温度定投

- 指数 PE/PB 处于近 5 年 30% 分位以下时，定投金额放大至 1.5 倍
- 处于 30%~70% 正常区间时，维持 1.0 倍基准定投
- 超过 80% 高估区间时暂停定投，并按 20% 阶梯分批止盈`;

export default function StrategyLibraryPanel({ onNotify, onUseStrategyInChat = null }) {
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
      setImportError(res.error || '策略格式无法解析');
      return;
    }
    setImportError('');
    setImportText('');
    setShowImport(false);
    onNotify?.(`已导入 ${res.strategies.length} 套策略 Skill 并自动启用`);
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      const res = importFromText(content, file.name);
      if (!res.ok) {
        setImportError(res.error || '文件解析失败');
        setShowImport(true);
      } else {
        setImportError('');
        setShowImport(false);
        onNotify?.(`已从文件导入「${res.strategies[0]?.name || file.name}」`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCopySkill = async (skill) => {
    const md = exportStrategyAsMarkdown(skill);
    const ok = await copyText(md);
    onNotify?.(ok ? `已复制「${skill.name}」为 SKILL.md 格式` : '复制失败');
  };

  return (
    <div className="strategy-lib-wrap">
      <div className="strategy-lib-banner">
        <div className="strategy-lib-banner-info">
          <span className="strategy-lib-count">
            已启用 <strong>{activeCount}</strong> / {strategies.length} 套策略 Skill
          </span>
          <span className="strategy-lib-sub">
            启用的策略将自动注入「智囊」全局对话与单只基金 AI 诊断
          </span>
        </div>
        <div className="strategy-lib-banner-actions">
          <button
            type="button"
            className="strategy-lib-btn primary"
            onClick={() => setShowImport((v) => !v)}
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>{showImport ? '收起导入' : '导入策略'}</span>
          </button>
          <button
            type="button"
            className="strategy-lib-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} strokeWidth={2.1} />
            <span>选文件</span>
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
              <span>导入策略包（支持 SKILL.md / JSON / 规则文本）</span>
            </span>
            <button
              type="button"
              className="strategy-sample-link"
              onClick={() => {
                setImportText(SAMPLE_SKILL_TEMPLATE);
                setImportError('');
              }}
            >
              填入示例模板
            </button>
          </div>
          <textarea
            className="settings-textarea strategy-import-textarea"
            rows={6}
            placeholder="粘贴标准 SKILL.md、JSON 策略包，或直接写下你的买/卖纪律规则..."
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
              <span>解析并启用策略</span>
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
                      {skill.source === 'imported' ? '导入 Skill' : skill.category}
                    </span>
                  </div>
                  <p className="strategy-skill-desc">{skill.summary}</p>
                </button>
                <div className="strategy-skill-switch">
                  <Switch
                    aria-label={`启用${skill.name}`}
                    checked={Boolean(skill.enabled)}
                    onCheckedChange={(val) => {
                      toggleStrategy(skill.id, val);
                      onNotify?.(`${val ? '已启用' : '已停用'}策略「${skill.name}」`);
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
                  <span>{isOpen ? '收起规则' : '查看规则'}</span>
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
                        用此策略体检持仓
                      </button>
                    )}
                    <button
                      type="button"
                      className="strategy-lib-btn"
                      onClick={() => handleCopySkill(skill)}
                    >
                      <Copy size={13} />
                      <span>导出 SKILL.md</span>
                    </button>
                    {skill.source === 'imported' && (
                      <button
                        type="button"
                        className="strategy-lib-btn danger"
                        onClick={() => {
                          removeCustomStrategy(skill.id);
                          onNotify?.(`已删除策略「${skill.name}」`);
                        }}
                      >
                        <Trash2 size={13} />
                        <span>删除</span>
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
