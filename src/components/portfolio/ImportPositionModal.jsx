/**
 * ImportPositionModal - 快捷录持仓 & 截图 AI 识图一键导入
 */

import { useState, useMemo, useRef, useEffect } from 'react';
import { Sheet } from 'glisse';
import SegmentedControl from '../ui/SegmentedControl';
import useAccountStore from '../../store/useAccountStore';
import useFundStore from '../../store/useFundStore';
import useTradeStore from '../../store/useTradeStore';
import { searchFund, fetchFundInfo } from '../../services/fundService';
import { recognizePortfolioImage, isLLMConfigured } from '../../services/aiService';
import { prepareOcrImageTiles } from '../../utils/ocrImageTiles';

function getPreviousWeekdayStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) {
    d.setDate(d.getDate() - 1);
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function ImportPositionModal({
  open = false,
  initialTab = 'manual',
  initialFund = null,
  defaultFund = null,
  onClose,
  onOpenSettings,
  onImported,
  onNotify,
}) {
  const { accounts, selectedAccountId } = useAccountStore();
  const funds = useFundStore((s) => s.funds);
  const ensureFund = useFundStore((s) => s.ensureFund);
  const syncPositionSnapshot = useTradeStore((s) => s.syncPositionSnapshot);

  const defaultAccountId =
    selectedAccountId && selectedAccountId !== 'all'
      ? selectedAccountId
      : accounts[0]?.id || 'alipay';

  const resolvedDefaultFund = initialFund || defaultFund || funds[0] || null;
  const [activeTab, setActiveTab] = useState(initialTab);
  const [accountId, setAccountId] = useState(defaultAccountId);

  // ===== Tab 1: 快捷录持仓 =====
  const [selectedFund, setSelectedFund] = useState(resolvedDefaultFund);

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab || 'manual');
    setAccountId(
      selectedAccountId && selectedAccountId !== 'all'
        ? selectedAccountId
        : accounts[0]?.id || 'alipay'
    );
    if (initialFund || defaultFund) {
      setSelectedFund(initialFund || defaultFund);
    } else if (!selectedFund && funds[0]) {
      setSelectedFund(funds[0]);
    }
    setManualError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, initialFund, defaultFund]);
  const [keyword, setKeyword] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const [inputMode, setInputMode] = useState('amountProfit'); // 'amountProfit' | 'sharesCost'
  const [holdingAmount, setHoldingAmount] = useState('');
  const [holdingProfit, setHoldingProfit] = useState('0');
  const [sharesInput, setSharesInput] = useState('');
  const [costPriceInput, setCostPriceInput] = useState('');
  const [syncDate, setSyncDate] = useState(getPreviousWeekdayStr);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [savingManual, setSavingManual] = useState(false);
  const [manualError, setManualError] = useState('');

  // ===== Tab 2: 截图 AI 识图 =====
  const fileInputRef = useRef(null);
  const [previewImg, setPreviewImg] = useState('');
  const [recognizing, setRecognizing] = useState(false);
  const [ocrStatus, setOcrStatus] = useState(null);
  const [ocrRows, setOcrRows] = useState([]);
  const [importingOcr, setImportingOcr] = useState(false);

  const handleSearchFund = async () => {
    const clean = keyword.trim();
    if (!clean) return;
    setSearching(true);
    try {
      const list = await searchFund(clean);
      setSearchResults(list.slice(0, 8));
    } catch {
      setSearchResults([]);
    }
    setSearching(false);
  };

  const handlePickFund = async (item) => {
    setManualError('');
    const info = await fetchFundInfo(item.code);
    setSelectedFund(info || item);
    setSearchResults([]);
    setKeyword('');
  };

  // 实时反算预览
  const preview = useMemo(() => {
    const nav = selectedFund?.nav || 0;
    if (!selectedFund || nav <= 0) return null;

    if (inputMode === 'amountProfit') {
      const currAmt = parseFloat(holdingAmount);
      const profit = parseFloat(holdingProfit || '0');
      if (!Number.isFinite(currAmt) || currAmt <= 0 || !Number.isFinite(profit)) {
        return null;
      }
      const invested = currAmt - profit;
      if (invested <= 0) {
        return { error: '持有收益不能大于或等于当前持有金额' };
      }
      const shares = parseFloat((currAmt / nav).toFixed(4));
      const costPrice = parseFloat((invested / shares).toFixed(4));
      const profitRate = parseFloat(((profit / invested) * 100).toFixed(2));
      return {
        shares,
        costPrice,
        invested: parseFloat(invested.toFixed(2)),
        currentValue: parseFloat(currAmt.toFixed(2)),
        profit: parseFloat(profit.toFixed(2)),
        profitRate,
      };
    }

    const shares = parseFloat(sharesInput);
    const cost = parseFloat(costPriceInput);
    if (!Number.isFinite(shares) || shares <= 0 || !Number.isFinite(cost) || cost <= 0) {
      return null;
    }
    const invested = parseFloat((shares * cost).toFixed(2));
    const currentValue = parseFloat((shares * nav).toFixed(2));
    const profit = parseFloat((currentValue - invested).toFixed(2));
    const profitRate = invested > 0 ? parseFloat(((profit / invested) * 100).toFixed(2)) : 0;
    return {
      shares: parseFloat(shares.toFixed(4)),
      costPrice: parseFloat(cost.toFixed(4)),
      invested,
      currentValue,
      profit,
      profitRate,
    };
  }, [selectedFund, inputMode, holdingAmount, holdingProfit, sharesInput, costPriceInput]);

  const handleSaveManual = async () => {
    if (!selectedFund) {
      setManualError('请先选择一只基金');
      return;
    }
    if (!preview || preview.error) {
      setManualError(preview?.error || '请输入有效的持有数值');
      return;
    }

    setSavingManual(true);
    setManualError('');
    try {
      let latest = selectedFund;
      if (!latest.nav || latest.nav <= 0) {
        const fetched = await fetchFundInfo(selectedFund.code);
        if (fetched) latest = fetched;
      }
      ensureFund(latest);
      syncPositionSnapshot({
        fundCode: latest.code,
        fundName: latest.name,
        accountId,
        shares: preview.shares,
        costPrice: preview.costPrice,
        amount: preview.invested,
        syncDate,
        replaceExisting,
      });
      const msg = `已保存 ${latest.name} 持仓`;
      if (onImported) onImported(msg);
      else onNotify?.(msg);
      onClose?.();
    } catch (err) {
      setManualError(`保存失败: ${err.message}`);
    }
    setSavingManual(false);
  };

  // 处理截图上传并识图
  const handleSelectImage = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setOcrStatus(null);
    setOcrRows([]);
    setRecognizing(true);

    try {
      const { previewUrl, tiles } = await prepareOcrImageTiles(file);
      setPreviewImg(previewUrl);
      if (tiles.length > 1) {
        setOcrStatus({
          ok: true,
          text: `检测到长截屏，已自动切分为 ${tiles.length} 段高清切片并并行识图中...`,
        });
      }

      const res = await recognizePortfolioImage(tiles);
      if (!res.ok) {
        setOcrStatus({ ok: false, text: res.message });
        setRecognizing(false);
        return;
      }

      // 为识别出来的基金匹配 6 位代码与最新净值（自动剔除截断省略号再检索）
      const matchedRows = await Promise.all(
        res.items.map(async (item, idx) => {
          let code = item.code;
          let matchedName = item.name;
          let nav = 0;

          if (code && code.length === 6) {
            const info = await fetchFundInfo(code);
            if (info) {
              matchedName = info.name;
              nav = info.nav;
            }
          }

          if (!nav) {
            const cleanQuery = String(item.name || '').replace(/[.…]+$/g, '').trim();
            let candidates = await searchFund(cleanQuery);
            if ((!candidates || candidates.length === 0) && cleanQuery.length > 8) {
              candidates = await searchFund(cleanQuery.slice(0, 8));
            }
            const hit = candidates?.[0];
            if (hit) {
              code = hit.code;
              const info = await fetchFundInfo(hit.code);
              if (info) {
                matchedName = info.name;
                nav = info.nav;
              }
            }
          }

          return {
            id: `ocr-${idx}`,
            checked: Boolean(code && nav > 0),
            rawName: item.name,
            code: code || '',
            name: matchedName || item.name,
            nav,
            amount: String(item.amount),
            profit: String(item.profit ?? 0),
          };
        })
      );

      setOcrRows(matchedRows);
      setOcrStatus({
        ok: true,
        text: `${res.message}，请核对后点击导入`,
      });
    } catch (err) {
      setOcrStatus({ ok: false, text: `处理图片失败: ${err.message}` });
    }
    setRecognizing(false);
  };

  const handleConfirmOcrImport = async () => {
    const selectedRows = ocrRows.filter((r) => r.checked && /^\d{6}$/.test(String(r.code || '').trim()));
    if (selectedRows.length === 0) {
      setOcrStatus({ ok: false, text: '请至少勾选 1 只 6 位代码有效的基金' });
      return;
    }

    setImportingOcr(true);
    let importedCount = 0;
    const missingNavCodes = [];
    const invalidAmtCodes = [];

    for (const row of selectedRows) {
      const code = String(row.code || '').trim();
      const amt = parseFloat(row.amount);
      const profit = parseFloat(row.profit || '0');
      if (!Number.isFinite(amt) || amt <= 0) {
        invalidAmtCodes.push(code);
        continue;
      }

      const invested = amt - (Number.isFinite(profit) ? profit : 0);
      if (invested <= 0) {
        invalidAmtCodes.push(code);
        continue;
      }

      let info = funds.find((f) => f.code === code);
      if (!info || !(info.nav > 0)) {
        info = await fetchFundInfo(code);
      }
      if (!info || !(info.nav > 0)) {
        if (Number(row.nav) > 0) {
          info = {
            code,
            name: row.name || `基金(${code})`,
            type: '未知',
            company: '',
            nav: Number(row.nav),
            gsz: Number(row.nav),
            accNav: Number(row.nav),
            dailyChange: 0,
            navDate: syncDate,
            gzTime: syncDate,
            isLive: false,
          };
        } else {
          missingNavCodes.push(code);
          continue;
        }
      }

      const shares = parseFloat((amt / info.nav).toFixed(4));
      const costPrice = parseFloat((invested / shares).toFixed(4));

      ensureFund(info);
      syncPositionSnapshot({
        fundCode: info.code,
        fundName: info.name,
        accountId,
        shares,
        costPrice,
        amount: parseFloat(invested.toFixed(2)),
        syncDate,
        replaceExisting: true,
      });
      importedCount++;
    }

    setImportingOcr(false);
    if (importedCount > 0) {
      const skipNote =
        missingNavCodes.length > 0
          ? `（另有 ${missingNavCodes.length} 只暂未拉到净值：${missingNavCodes.slice(0, 3).join('、')}）`
          : '';
      const msg = `成功导入 ${importedCount} 只持仓基金${skipNote}`;
      if (onImported) onImported(msg);
      else onNotify?.(msg);
      onClose?.();
    } else if (missingNavCodes.length > 0) {
      setOcrStatus({
        ok: false,
        text: `未获取到基金最新净值（${missingNavCodes.slice(0, 3).join('、')}${missingNavCodes.length > 3 ? ' 等' : ''}），请检查网络后重试`,
      });
    } else if (invalidAmtCodes.length > 0) {
      setOcrStatus({
        ok: false,
        text: '持有金额须大于 0 且投入本金须大于 0，请核对金额与收益',
      });
    } else {
      setOcrStatus({ ok: false, text: '导入失败，请核对基金代码与持有金额是否正确' });
    }
  };

  const handleRefreshOcrRowNav = async (index, rawCode) => {
    const clean = String(rawCode || '').trim();
    if (!/^\d{6}$/.test(clean)) return;
    const info = await fetchFundInfo(clean);
    if (!info || !(info.nav > 0)) return;
    setOcrRows((prev) =>
      prev.map((r, i) =>
        i === index
          ? { ...r, code: clean, name: info.name || r.name, nav: info.nav, checked: true }
          : r
      )
    );
  };

  const llmReady = isLLMConfigured();

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
      title="快捷录持仓"
      closeButton
      snapPoints={[0.92]}
      fadeFromIndex={0}
      className="yangji-glisse-sheet"
    >
      <div className="glisse-sheet-inner" data-glisse-refraction="off" data-lg-no-drag="">
        <p className="sheet-subtitle-note">同步支付宝 / 天天基金现有持仓</p>

        <div className="apple-sheet-segment-wrap">
          <SegmentedControl
            aria-label="录入方式切换"
            size="sm"
            fullWidth
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'manual', label: '快捷输入' },
              { value: 'ocr', label: '截图 AI 识图' },
            ]}
          />
        </div>

        <div className="settings-body">
          {/* 公共归属账户与同步日期 */}
          <div className="import-common-row">
            <div className="settings-group">
              <label className="trade-label">所属账户</label>
              <select
                className="settings-input"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="settings-group">
              <label className="trade-label">持仓基准日</label>
              <input
                type="date"
                className="settings-input"
                value={syncDate}
                onChange={(e) => setSyncDate(e.target.value)}
              />
            </div>
          </div>

          {activeTab === 'manual' ? (
            <div className="settings-section" style={{ marginTop: 12 }}>
              {/* 搜索选择基金 */}
              <div className="settings-group">
                <label className="trade-label">选择基金</label>
                <div className="search-input-wrapper">
                  <input
                    type="text"
                    className="search-input"
                    placeholder="搜索代码或名称（如 000001 / 白酒）"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearchFund()}
                  />
                  <button
                    type="button"
                    className="search-btn"
                    onClick={handleSearchFund}
                    disabled={searching}
                  >
                    {searching ? '...' : '搜索'}
                  </button>
                </div>

                {searchResults.length > 0 && (
                  <div className="import-search-dropdown">
                    {searchResults.map((item) => (
                      <div
                        key={item.code}
                        className="search-result-item"
                        onClick={() => handlePickFund(item)}
                      >
                        <div className="result-info">
                          <span className="result-name">{item.name}</span>
                          <span className="result-code">{item.code}</span>
                        </div>
                        <span className="result-add-btn">选择</span>
                      </div>
                    ))}
                  </div>
                )}

                {funds.length > 0 && (
                  <div className="import-quick-funds">
                    {funds.slice(0, 6).map((f) => (
                      <button
                        key={f.code}
                        type="button"
                        className={`quick-fund-pill ${selectedFund?.code === f.code ? 'active' : ''}`}
                        onClick={() => setSelectedFund(f)}
                      >
                        {f.name.slice(0, 6)}
                      </button>
                    ))}
                  </div>
                )}

                {selectedFund && (
                  <div className="selected-fund-banner">
                    <span>
                      已选：<strong>{selectedFund.name}</strong> ({selectedFund.code})
                    </span>
                    <span className="text-accent">
                      最新净值 {(selectedFund.nav || 0).toFixed(4)}
                    </span>
                  </div>
                )}
              </div>

              {/* 录入方式 */}
              <div className="settings-presets" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`settings-preset-btn ${inputMode === 'amountProfit' ? 'active' : ''}`}
                  onClick={() => setInputMode('amountProfit')}
                >
                  金额 + 收益（推荐）
                </button>
                <button
                  type="button"
                  className={`settings-preset-btn ${inputMode === 'sharesCost' ? 'active' : ''}`}
                  onClick={() => setInputMode('sharesCost')}
                >
                  份额 + 成本价
                </button>
              </div>

              {inputMode === 'amountProfit' ? (
                <div className="settings-thresholds-row">
                  <div className="settings-group">
                    <label className="trade-label">当前持有金额（元）</label>
                    <input
                      type="number"
                      className="settings-input"
                      placeholder="如 10000"
                      value={holdingAmount}
                      onChange={(e) => setHoldingAmount(e.target.value)}
                      step="0.01"
                    />
                  </div>
                  <div className="settings-group">
                    <label className="trade-label">持有收益（亏填负数）</label>
                    <input
                      type="number"
                      className="settings-input"
                      placeholder="如 500 或 -320"
                      value={holdingProfit}
                      onChange={(e) => setHoldingProfit(e.target.value)}
                      step="0.01"
                    />
                  </div>
                </div>
              ) : (
                <div className="settings-thresholds-row">
                  <div className="settings-group">
                    <label className="trade-label">持有份额（份）</label>
                    <input
                      type="number"
                      className="settings-input"
                      placeholder="如 5000"
                      value={sharesInput}
                      onChange={(e) => setSharesInput(e.target.value)}
                      step="0.01"
                    />
                  </div>
                  <div className="settings-group">
                    <label className="trade-label">持仓成本价</label>
                    <input
                      type="number"
                      className="settings-input"
                      placeholder="如 1.2540"
                      value={costPriceInput}
                      onChange={(e) => setCostPriceInput(e.target.value)}
                      step="0.0001"
                    />
                  </div>
                </div>
              )}

              {preview && !preview.error && (
                <div className="trade-preview">
                  <div className="preview-row">
                    <span className="preview-label">反算持有份额</span>
                    <span className="preview-value">{preview.shares.toFixed(2)} 份</span>
                  </div>
                  <div className="preview-row">
                    <span className="preview-label">反算持仓成本</span>
                    <span className="preview-value">¥{preview.costPrice.toFixed(4)}</span>
                  </div>
                  <div className="preview-row">
                    <span className="preview-label">投入本金</span>
                    <span className="preview-value">¥{preview.invested.toFixed(2)}</span>
                  </div>
                  <div className="preview-row preview-row-highlight">
                    <span className="preview-label">收益率</span>
                    <span className={`preview-value ${preview.profitRate >= 0 ? 'text-rise' : 'text-fall'}`}>
                      {preview.profitRate >= 0 ? '+' : ''}
                      {preview.profitRate.toFixed(2)}%
                    </span>
                  </div>
                </div>
              )}

              <label className="settings-checkbox">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                />
                <span>覆盖该基金在当前账户的已有持仓记录</span>
              </label>

              {manualError && <div className="settings-status status-err">{manualError}</div>}

              <button
                type="button"
                className="settings-primary-btn"
                style={{ width: '100%' }}
                onClick={handleSaveManual}
                disabled={savingManual}
              >
                {savingManual ? '保存中...' : '保存持仓'}
              </button>
            </div>
          ) : (
            <div className="settings-section" style={{ marginTop: 12 }}>
              {!llmReady && (
                <div className="settings-status status-err">
                  尚未配置支持视觉识图的 AI 接口 Key。
                  <button
                    type="button"
                    className="ocr-go-settings-link"
                    onClick={() => {
                      onClose();
                      onOpenSettings?.();
                    }}
                  >
                    去设置配置 →
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleSelectImage}
              />

              {ocrRows.length === 0 ? (
                <>
                  <div className="ocr-upload-box">
                    <button
                      type="button"
                      className="settings-primary-btn"
                      style={{ width: '100%' }}
                      onClick={() => fileInputRef.current?.click()}
                      disabled={recognizing}
                    >
                      {recognizing ? 'AI 识图匹配中...' : '选择持仓截图（支付宝/天天基金）'}
                    </button>
                    <p className="trade-tip" style={{ marginTop: 8 }}>
                      支持单屏短图与超长滚动截屏（自动重叠高清切片）；使用 DeepSeek 时若对话模型为 deepseek-v4-pro，系统会自动调用同账号下的视觉模型 deepseek-flash 识图。
                    </p>
                  </div>

                  {previewImg && (
                    <div className="ocr-preview-thumb-wrap">
                      <img src={previewImg} alt="持仓截图预览" className="ocr-preview-thumb" />
                    </div>
                  )}
                </>
              ) : (
                <div className="ocr-compact-bar">
                  {previewImg && (
                    <img src={previewImg} alt="持仓截图缩略图" className="ocr-compact-thumb" />
                  )}
                  <div className="ocr-compact-meta">
                    <span className="ocr-compact-title">
                      已识别 {ocrRows.length} 只 · 已选{' '}
                      {ocrRows.filter((r) => r.checked && r.code.length === 6).length} 只
                    </span>
                    <span className="ocr-compact-sub">
                      可上下滑动逐条核对金额，或直接点击下方按钮导入
                    </span>
                  </div>
                  <button
                    type="button"
                    className="ocr-reselect-btn spring-press"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={recognizing}
                  >
                    重选截图
                  </button>
                </div>
              )}

              {ocrStatus && (
                <div className={`settings-status ${ocrStatus.ok ? 'status-ok' : 'status-err'}`}>
                  {ocrStatus.text}
                </div>
              )}

              {ocrRows.length > 0 && (
                <button
                  type="button"
                  className="settings-primary-btn"
                  style={{ width: '100%' }}
                  onClick={handleConfirmOcrImport}
                  disabled={importingOcr}
                >
                  {importingOcr
                    ? '导入中...'
                    : `确认一键导入选中持仓（${
                        ocrRows.filter((r) => r.checked && r.code.length === 6).length
                      } 只）`}
                </button>
              )}

              {ocrRows.length > 0 && (
                <div className="ocr-rows-list">
                  {ocrRows.map((row, index) => (
                    <div key={row.id} className="ocr-row-item">
                      <div className="ocr-row-top">
                        <label className="settings-checkbox">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setOcrRows((prev) =>
                                prev.map((r, i) => (i === index ? { ...r, checked } : r))
                              );
                            }}
                          />
                          <span className="ocr-row-title">{row.name}</span>
                        </label>
                        <span className="ocr-nav-hint">
                          {row.nav > 0 ? `净值 ${row.nav.toFixed(4)}` : '未匹配净值'}
                        </span>
                      </div>
                      <div className="ocr-row-inputs">
                        <div className="ocr-field-cell">
                          <span className="ocr-field-label">基金代码</span>
                          <input
                            type="text"
                            className="settings-input num-tabular"
                            placeholder="6位代码"
                            value={row.code}
                            onChange={(e) => {
                              const code = e.target.value;
                              setOcrRows((prev) =>
                                prev.map((r, i) => (i === index ? { ...r, code } : r))
                              );
                            }}
                            onBlur={(e) => handleRefreshOcrRowNav(index, e.target.value)}
                          />
                        </div>
                        <div className="ocr-field-cell">
                          <span className="ocr-field-label">持有金额</span>
                          <input
                            type="number"
                            className="settings-input num-tabular"
                            placeholder="持有金额"
                            value={row.amount}
                            onChange={(e) => {
                              const amount = e.target.value;
                              setOcrRows((prev) =>
                                prev.map((r, i) => (i === index ? { ...r, amount } : r))
                              );
                            }}
                          />
                        </div>
                        <div className="ocr-field-cell">
                          <span className="ocr-field-label">持有收益</span>
                          <input
                            type="number"
                            className="settings-input num-tabular"
                            placeholder="持有收益"
                            value={row.profit}
                            onChange={(e) => {
                              const profit = e.target.value;
                              setOcrRows((prev) =>
                                prev.map((r, i) => (i === index ? { ...r, profit } : r))
                              );
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    className="settings-primary-btn"
                    style={{ width: '100%' }}
                    onClick={handleConfirmOcrImport}
                    disabled={importingOcr}
                  >
                    {importingOcr ? '导入中...' : '确认一键导入选中持仓'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}
