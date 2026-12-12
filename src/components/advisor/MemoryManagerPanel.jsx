/**
 * MemoryManagerPanel — 长记忆管理组件（v5.4.0）
 * 解决长文本记忆难以直观查看的问题：
 *  - 支持实时搜索 + 分类筛选
 *  - 长文本默认 3 行折叠预览，一键展开/收起全文
 *  - 支持单条内联编辑（内容 + 分类）与删除
 *  - 设置中心与芝麻控制中心共用同一组件，状态 100% 同步
 */

import { useState, useMemo } from 'react';
import { toast } from 'sonner';
import {
  Search,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  ChevronDown,
  ChevronUp,
  Fingerprint,
} from 'lucide-react';
import useSesameStore, { MEMORY_CATEGORIES } from '../../store/useSesameStore';
import { hapticSelection, hapticSuccess, hapticWarning } from '../../utils/haptics';
import { t, useI18n } from '../../i18n';

const LONG_TEXT_CHAR_THRESHOLD = 68;

export function isLongMemoryText(text = '') {
  const s = String(text || '');
  return s.length > LONG_TEXT_CHAR_THRESHOLD || s.includes('\n');
}

export default function MemoryManagerPanel({ onNotify, compact = false }) {
  // 订阅语言变化：切换语言时本卡片文案即时刷新
  useI18n();
  const memories = useSesameStore((s) => s.memories);
  const addMemory = useSesameStore((s) => s.addMemory);
  const updateMemory = useSesameStore((s) => s.updateMemory);
  const removeMemory = useSesameStore((s) => s.removeMemory);

  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState('preference');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCat, setFilterCat] = useState('all');
  const [expandedMap, setExpandedMap] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState('');
  const [editCat, setEditCat] = useState('preference');

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (memories || []).filter((m) => {
      if (filterCat !== 'all' && m.category !== filterCat) return false;
      if (q && !String(m.content || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, searchQuery, filterCat]);

  const handleAdd = (e) => {
    e.preventDefault();
    const clean = newContent.trim();
    if (!clean) return;
    addMemory({ content: clean, category: newCategory, source: 'user' });
    hapticSuccess();
    setNewContent('');
    onNotify?.(t('mm.saved'));
  };

  const startEdit = (m) => {
    hapticSelection();
    setEditingId(m.id);
    setEditDraft(m.content || '');
    setEditCat(m.category || 'preference');
  };

  const saveEdit = () => {
    if (!editingId) return;
    const ok = updateMemory(editingId, { content: editDraft, category: editCat });
    if (ok) {
      hapticSuccess();
      setEditingId(null);
      onNotify?.(t('mm.updated'));
    }
  };

  const toggleExpand = (id) => {
    hapticSelection();
    setExpandedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className={`memory-mgr-wrap ${compact ? 'is-compact' : ''}`}>
      {/* 新增记忆（支持多行长文本） */}
      <form className="memory-mgr-add" onSubmit={handleAdd}>
        <textarea
          rows={2}
          className="memory-mgr-textarea"
          value={newContent}
          onChange={(e) => setNewContent(e.target.value)}
          {...{ placeholder: t('mm.placeholder') }}
          maxLength={2000}
        />
        <div className="memory-mgr-add-foot">
          <div className="memory-mgr-cat-row">
            {MEMORY_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`memory-cat-pill ${newCategory === cat.id ? 'is-active' : ''}`}
                onClick={() => {
                  hapticSelection();
                  setNewCategory(cat.id);
                }}
              >
                {cat.label}
              </button>
            ))}
          </div>
          <button
            type="submit"
            className="memory-mgr-submit spring-press"
            disabled={!newContent.trim()}
          >
            <Plus size={14} strokeWidth={2.4} />
            <span>{t('mm.remember')}</span>
          </button>
        </div>
      </form>

      {/* 搜索 + 分类筛选 */}
      {(memories || []).length > 0 && (
        <div className="memory-mgr-toolbar">
          <div className="memory-mgr-search">
            <Search size={13} className="memory-mgr-search-icon" />
            <input
              type="text"
              className="memory-mgr-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('mm.searchPlaceholder', { count: memories.length })}
              {...{ 'aria-label': t('mm.searchAria') }}
            />
            {searchQuery && (
              <button
                type="button"
                className="memory-mgr-clear-btn"
                onClick={() => setSearchQuery('')}
                {...{ 'aria-label': t('mm.clearSearch') }}
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className="memory-mgr-cat-row">
            <button
              type="button"
              className={`memory-cat-pill ${filterCat === 'all' ? 'is-active' : ''}`}
              onClick={() => {
                hapticSelection();
                setFilterCat('all');
              }}
            >
              {t('mm.all', { count: memories.length })}
            </button>
            {MEMORY_CATEGORIES.map((cat) => {
              const cnt = memories.filter((m) => m.category === cat.id).length;
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`memory-cat-pill ${filterCat === cat.id ? 'is-active' : ''}`}
                  onClick={() => {
                    hapticSelection();
                    setFilterCat(cat.id);
                  }}
                >
                  {cat.label} {cnt > 0 ? `(${cnt})` : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 记忆列表（折叠展开 + 单条编辑 + 删除） */}
      {filteredMemories.length === 0 ? (
        <div className="memory-mgr-empty">
          {memories.length === 0
            ? t('mm.empty')
            : t('mm.emptyFiltered')}
        </div>
      ) : (
        <div className="memory-mgr-list">
          {filteredMemories.map((m) => {
            const isEditing = editingId === m.id;
            const isLong = isLongMemoryText(m.content);
            const isExpanded = Boolean(expandedMap[m.id]);
            const catLabel =
              MEMORY_CATEGORIES.find((c) => c.id === m.category)?.label || t('mm.source.investPref');
            const sourceLabel =
              m.source === 'skill'
                ? t('mm.source.skillImport')
                : m.source === 'agent'
                  ? t('mm.source.sesame')
                  : t('mm.source.manual');

            return (
              <div key={m.id} className={`memory-card ${isExpanded ? 'is-expanded' : ''}`}>
                {isEditing ? (
                  <div className="memory-card-edit">
                    <textarea
                      rows={4}
                      className="memory-mgr-textarea"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      maxLength={2000}
                    />
                    <div className="memory-mgr-cat-row">
                      {MEMORY_CATEGORIES.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          className={`memory-cat-pill ${editCat === cat.id ? 'is-active' : ''}`}
                          onClick={() => setEditCat(cat.id)}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                    <div className="memory-card-edit-actions">
                      <button
                        type="button"
                        className="memory-mini-btn"
                        onClick={() => setEditingId(null)}
                      >
                        <X size={12} />
                        <span>{t('mm.cancel')}</span>
                      </button>
                      <button
                        type="button"
                        className="memory-mini-btn is-primary"
                        disabled={!editDraft.trim()}
                        onClick={saveEdit}
                      >
                        <Check size={12} />
                        <span>{t('mm.saveEdit')}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="memory-card-top">
                      <span className="memory-card-badge">
                        <Fingerprint size={11} />
                        <span>{catLabel}</span>
                      </span>
                      <span className="memory-card-source">
                        {t('mm.chars', { source: sourceLabel, count: (m.content || '').length })}
                      </span>
                      <div className="memory-card-ops">
                        <button
                          type="button"
                          className="memory-icon-btn"
                          {...{ 'aria-label': t('mm.editAria') }}
                          onClick={() => startEdit(m)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="memory-icon-btn is-danger"
                          {...{ 'aria-label': t('mm.deleteAria') }}
                          onClick={() => {
                            hapticWarning();
                            const deletedSnapshot = { ...m };
                            removeMemory(m.id);
                            toast(t('mm.removed'), {
                              duration: 4200,
                              action: {
                                label: t('mm.undo'),
                                onClick: () => {
                                  hapticSuccess();
                                  addMemory({
                                    content: deletedSnapshot.content,
                                    category: deletedSnapshot.category,
                                    source: deletedSnapshot.source,
                                  });
                                  onNotify?.(t('mm.restored'));
                                },
                              },
                            });
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    <div
                      className={`memory-card-content ${isLong && !isExpanded ? 'is-clamped' : ''}`}
                    >
                      {m.content}
                    </div>

                    {isLong && (
                      <button
                        type="button"
                        className="memory-expand-btn"
                        onClick={() => toggleExpand(m.id)}
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp size={12} />
                            <span>{t('mm.collapse')}</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown size={12} />
                            <span>{t('mm.expand')}</span>
                          </>
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
