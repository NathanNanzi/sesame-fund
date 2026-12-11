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

const LONG_TEXT_CHAR_THRESHOLD = 68;

export function isLongMemoryText(text = '') {
  const s = String(text || '');
  return s.length > LONG_TEXT_CHAR_THRESHOLD || s.includes('\n');
}

export default function MemoryManagerPanel({ onNotify, compact = false }) {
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
    onNotify?.('已存入芝麻长期记忆');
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
      onNotify?.('已更新该条长期记忆');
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
          placeholder="新增长期记忆（支持长文本，如投资框架、仓位上限、止盈纪律）..."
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
            <span>记住</span>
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
              placeholder={`搜索 ${memories.length} 条记忆...`}
              aria-label="搜索长期记忆"
            />
            {searchQuery && (
              <button
                type="button"
                className="memory-mgr-clear-btn"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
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
              全部 ({memories.length})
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
            ? '暂无长期记忆。可在上方录入，或在聊天里直接告诉芝麻「记住我……」。'
            : '当前筛选条件下没有匹配的记忆。'}
        </div>
      ) : (
        <div className="memory-mgr-list">
          {filteredMemories.map((m) => {
            const isEditing = editingId === m.id;
            const isLong = isLongMemoryText(m.content);
            const isExpanded = Boolean(expandedMap[m.id]);
            const catLabel =
              MEMORY_CATEGORIES.find((c) => c.id === m.category)?.label || '投资偏好';
            const sourceLabel =
              m.source === 'skill' ? 'Skill导入' : m.source === 'agent' ? '芝麻记住' : '手动添加';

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
                        <span>取消</span>
                      </button>
                      <button
                        type="button"
                        className="memory-mini-btn is-primary"
                        disabled={!editDraft.trim()}
                        onClick={saveEdit}
                      >
                        <Check size={12} />
                        <span>保存修改</span>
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
                        {sourceLabel} · {(m.content || '').length} 字
                      </span>
                      <div className="memory-card-ops">
                        <button
                          type="button"
                          className="memory-icon-btn"
                          aria-label="编辑记忆"
                          onClick={() => startEdit(m)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="memory-icon-btn is-danger"
                          aria-label="删除记忆"
                          onClick={() => {
                            hapticWarning();
                            const deletedSnapshot = { ...m };
                            removeMemory(m.id);
                            toast('已移除 1 条长期记忆', {
                              duration: 4200,
                              action: {
                                label: '撤销',
                                onClick: () => {
                                  hapticSuccess();
                                  addMemory({
                                    content: deletedSnapshot.content,
                                    category: deletedSnapshot.category,
                                    source: deletedSnapshot.source,
                                  });
                                  onNotify?.('已撤销删除，记忆已恢复');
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
                            <span>收起全文</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown size={12} />
                            <span>展开全文</span>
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
