/**
 * externalLink — 安全可靠的外部官方文章/PDF 跳转工具
 * - 严格只允许 http/https 协议，杜绝非法协议注入；
 * - Android Capacitor 原生端通过 NativeHaptics.openExternalUrl 调起系统浏览器/PDF 阅读器，
 *   避免外链困在 WebView 内；Web 端平滑降级为新标签页打开。
 */

import { Capacitor } from '@capacitor/core';
import { NativeHaptics } from './haptics.js';

export function sanitizeExternalUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

export function extractDomainLabel(rawUrl) {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return '';
  try {
    const host = new URL(safe).hostname.toLowerCase();
    if (host.includes('eastmoney.com') || host.includes('dfcfw.com')) return '东方财富官方';
    if (host.includes('sina.com') || host.includes('sina.cn')) return '新浪财经官方';
    if (host.includes('qq.com')) return '腾讯财经行情';
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export async function openExternalUrl(rawUrl) {
  const url = sanitizeExternalUrl(rawUrl);
  if (!url) return false;

  try {
    if (Capacitor.isNativePlatform()) {
      await NativeHaptics.openExternalUrl({ url });
      return true;
    }
  } catch {
    // 原生跳转失败时自动降级到浏览器打开
  }

  try {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}
