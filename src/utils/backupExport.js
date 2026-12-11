/**
 * backupExport — 跨平台 JSON 备份导出工具（Web / Android / iOS WKWebView）
 * - iOS WKWebView 中 `<a download>` 默认无效，优先调用 Web Share API（文件分享面板），
 *   不支持时自动降级到剪贴板复制，确保用户随时可安全导出数据。
 * - Android 与桌面浏览器保持标准 Blob + `<a download>` 体验。
 */

/**
 * 文件名清洗：拒绝路径分隔符、控制字符与目录穿越，确保分享/下载名永不跨出沙盒。
 */
function sanitizeBackupFilename(raw) {
  const cleaned =
    typeof raw === 'string'
      ? Array.from(raw)
          .filter((ch) => {
            const code = ch.codePointAt(0);
            return code > 31 && code !== 127;
          })
          .join('')
          .replace(/[/\\]/g, '-')
          .replace(/\.{2,}/g, '.')
          .trim()
      : '';
  return cleaned || `yangji-backup-${new Date().toISOString().slice(0, 10)}.json`;
}

export async function exportBackupJsonFile(
  backupJson,
  filename,
  {
    isIos = false,
    navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
    documentObj = typeof document !== 'undefined' ? document : null,
    urlObj = typeof URL !== 'undefined' ? URL : null,
    copyFallback = null,
  } = {}
) {
  const safeName = sanitizeBackupFilename(filename);

  if (isIos) {
    // 1) iOS 优先走原生系统分享面板（可保存到「文件」/ AirDrop / 备忘录）
    if (navigatorObj && typeof navigatorObj.share === 'function' && typeof File === 'function') {
      try {
        const file = new File([backupJson], safeName, { type: 'application/json' });
        const canShareFiles =
          typeof navigatorObj.canShare === 'function'
            ? navigatorObj.canShare({ files: [file] })
            : true;
        if (canShareFiles) {
          await navigatorObj.share({
            title: safeName,
            files: [file],
          });
          return { ok: true, mode: 'share', text: `已调起系统分享导出 ${safeName}` };
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { ok: false, mode: 'cancelled', text: '已取消导出分享' };
        }
        // 非用户取消错误继续降级至复制
      }
    }

    // 2) 兜底：复制完整 JSON 到剪贴板（剪贴板拒绝时只降级提示，绝不抛未捕获 rejection）
    if (typeof copyFallback === 'function') {
      try {
        const copied = await copyFallback(backupJson);
        if (copied) {
          return {
            ok: true,
            mode: 'copy_fallback',
            text: 'iOS 已将备份 JSON 复制到剪贴板，可粘贴至「备忘录」或「文件」保存',
          };
        }
      } catch {
        // 剪贴板被拒 / 超大 JSON 复制失败：静默降级到手动复制提示
      }
    }
    return { ok: false, mode: 'unsupported', text: '当前环境不支持直接下载，请点左侧「复制备份 JSON」' };
  }

  // 非 iOS：标准 Blob 下载
  try {
    if (!documentObj || !urlObj || typeof Blob !== 'function') {
      throw new Error('当前环境不支持文件下载');
    }
    const blob = new Blob([backupJson], { type: 'application/json;charset=utf-8' });
    const url = urlObj.createObjectURL(blob);
    const a = documentObj.createElement('a');
    a.href = url;
    a.download = safeName;
    documentObj.body.appendChild(a);
    a.click();
    documentObj.body.removeChild(a);
    urlObj.revokeObjectURL(url);
    return { ok: true, mode: 'download', text: `已导出 ${safeName}` };
  } catch (err) {
    return { ok: false, mode: 'error', text: `导出失败: ${err?.message || '未知错误'}` };
  }
}
