/**
 * intelSourceLinks — 5 路一手金融情报官方原文与公告 PDF 链接构造与向后兼容回填
 * 全部链接形态已针对东方财富 / 新浪财经 / 腾讯财经官方移动端实测 HTTP 200 校验。
 */

import { sanitizeExternalUrl, extractDomainLabel } from './externalLink.js';

const MACRO_OFFICIAL_URLS = {
  usNDX: 'https://gu.qq.com/usNDX',
  macro_ndx: 'https://gu.qq.com/usNDX',
  hkHSI: 'https://gu.qq.com/hkHSI',
  macro_hsi: 'https://gu.qq.com/hkHSI',
  hf_GC: 'https://quote.eastmoney.com/globalfuture/GC00Y.html',
  macro_gold: 'https://quote.eastmoney.com/globalfuture/GC00Y.html',
};

export function buildFundNoticeLinks(fundCode, artId) {
  const code = String(fundCode || '').trim();
  const id = String(artId || '').trim();
  const hasArtId = /^[A-Za-z0-9_-]{8,}$/.test(id);
  const sourceUrl =
    /^\d{6}$/.test(code) && hasArtId
      ? `https://fund.eastmoney.com/gonggao/${code},${id}.html`
      : /^\d{6}$/.test(code)
        ? `https://fundf10.eastmoney.com/jjgg_${code}.html`
        : hasArtId
          ? `https://pdf.dfcfw.com/pdf/H2_${id}_1.pdf`
          : '';
  const pdfUrl = hasArtId ? `https://pdf.dfcfw.com/pdf/H2_${id}_1.pdf` : '';
  return { sourceUrl, pdfUrl };
}

export function buildStockNoticeLinks(stockCode, artCode) {
  const code = String(stockCode || '').trim();
  const id = String(artCode || '').trim();
  const hasArtId = /^[A-Za-z0-9_-]{8,}$/.test(id);
  const sourceUrl =
    /^\d{6}$/.test(code) && hasArtId
      ? `https://data.eastmoney.com/notices/detail/${code}/${id}.html`
      : hasArtId
        ? `https://pdf.dfcfw.com/pdf/H2_${id}_1.pdf`
        : '';
  const pdfUrl = hasArtId ? `https://pdf.dfcfw.com/pdf/H2_${id}_1.pdf` : '';
  return { sourceUrl, pdfUrl };
}

export function buildEastmoneyFastNewsUrl(newsCode) {
  const code = String(newsCode || '').trim();
  if (/^\d{10,}$/.test(code)) {
    return `https://wap.eastmoney.com/a/${code}.html`;
  }
  return 'https://kuaixun.eastmoney.com/';
}

export function extractSinaDocUrl(item = {}) {
  const direct = sanitizeExternalUrl(item?.docurl);
  if (direct) return direct;
  if (typeof item?.ext === 'string' && item.ext.trim()) {
    try {
      const parsed = JSON.parse(item.ext);
      const extUrl = sanitizeExternalUrl(parsed?.docurl);
      if (extUrl) return extUrl;
    } catch {
      // ignore malformed ext JSON
    }
  }
  return 'https://finance.sina.cn/7x24/';
}

export function buildMacroOfficialUrl(keyOrSym) {
  return MACRO_OFFICIAL_URLS[String(keyOrSym || '').trim()] || '';
}

/**
 * 为任意新旧简报对象解析官方原文链接与公告 PDF（同时兼容旧版聊天记录里未存 sourceUrl 的简报）
 */
export function resolveIntelOfficialLinks(intel = {}) {
  const explicitSource = sanitizeExternalUrl(intel?.sourceUrl);
  const explicitPdf = sanitizeExternalUrl(intel?.pdfUrl);
  if (explicitSource) {
    return {
      sourceUrl: explicitSource,
      pdfUrl: explicitPdf && explicitPdf !== explicitSource ? explicitPdf : '',
      domainLabel: extractDomainLabel(explicitSource),
    };
  }

  const rawId = String(intel?.id || '').trim();
  let sourceUrl = '';
  let pdfUrl = explicitPdf;

  if (rawId.startsWith('em_fn:')) {
    const rest = rawId.slice('em_fn:'.length);
    const fundCode = intel?.matchedFunds?.[0]?.code || intel?.linkedFundCodes?.[0] || '';
    const artId = /^AN\d+/i.test(rest) ? rest : '';
    const links = buildFundNoticeLinks(fundCode, artId);
    sourceUrl = links.sourceUrl;
    pdfUrl = pdfUrl || links.pdfUrl;
  } else if (rawId.startsWith('em_sn:')) {
    const rest = rawId.slice('em_sn:'.length);
    const stockCode = intel?.matchedStocks?.[0]?.code || intel?.linkedStockCodes?.[0] || '';
    const artId = /^AN\d+/i.test(rest) ? rest : '';
    const links = buildStockNoticeLinks(stockCode, artId);
    sourceUrl = links.sourceUrl;
    pdfUrl = pdfUrl || links.pdfUrl;
  } else if (rawId.startsWith('em_fn724:')) {
    const rest = rawId.slice('em_fn724:'.length);
    sourceUrl = buildEastmoneyFastNewsUrl(rest);
  } else if (rawId.startsWith('sina_724:')) {
    sourceUrl = 'https://finance.sina.cn/7x24/';
  } else if (rawId.startsWith('qq_macro:')) {
    const key = rawId.split(':')[1] || '';
    sourceUrl = buildMacroOfficialUrl(key);
  }

  const safeSource = sanitizeExternalUrl(sourceUrl);
  const safePdf = sanitizeExternalUrl(pdfUrl);
  return {
    sourceUrl: safeSource,
    pdfUrl: safePdf && safePdf !== safeSource ? safePdf : '',
    domainLabel: extractDomainLabel(safeSource),
  };
}
