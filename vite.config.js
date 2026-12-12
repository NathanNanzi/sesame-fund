import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * 首屏拆包策略（千万级用户里 60%+ 是千元安卓机 + 弱网）：
 *  1. vendor 按库分离，让浏览器长缓存命中率最大化（升级业务代码不用重下 echarts/react）；
 *  2. echarts 只在图表页用 → 单独 chunk，配合页面 lazy 后完全不进首屏；
 *  3. 业务 chunk 因此可以做到很小，首屏只需 vendor-react + 入口。
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // 首屏预算：单 chunk 超过 600KB 视为退化（CI 有体积不变量兜底）
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('echarts') || id.includes('zrender')) return 'vendor-echarts';
          if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react';
          if (id.includes('motion') || id.includes('framer')) return 'vendor-motion';
          if (id.includes('lucide-react')) return 'vendor-icons';
          if (id.includes('sonner')) return 'vendor-sonner';
          if (id.includes('glisse')) return 'vendor-glisse';
          return 'vendor-misc';
        },
      },
    },
  },
  server: {
    proxy: {
      '/api/fundsuggest': {
        target: 'https://fundsuggest.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/fundsuggest/, ''),
        headers: { Referer: 'https://fund.eastmoney.com/' },
      },
      '/api/fundgz': {
        target: 'http://fundgz.1234567.com.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/fundgz/, ''),
      },
      '/api/eastmoney': {
        target: 'https://api.fund.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/eastmoney/, ''),
        headers: { Referer: 'https://fund.eastmoney.com/' },
      },
      '/api/push2': {
        target: 'https://push2.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/push2/, ''),
        headers: { Referer: 'https://quote.eastmoney.com/' },
      },
      '/api/push2his': {
        target: 'https://push2his.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/push2his/, ''),
        headers: { Referer: 'https://quote.eastmoney.com/' },
      },
      '/api/pingzhong': {
        target: 'https://fund.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/pingzhong/, ''),
        headers: { Referer: 'https://fund.eastmoney.com/' },
      },
      '/api/fundf10': {
        target: 'https://fundf10.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/fundf10/, ''),
        headers: { Referer: 'https://fundf10.eastmoney.com/' },
      },
      '/api/fundmob': {
        target: 'https://fundmobapi.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/fundmob/, ''),
        headers: { Referer: 'https://fund.eastmoney.com/' },
      },
      '/api/qqrank': {
        target: 'https://proxy.finance.qq.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/qqrank/, ''),
        headers: { Referer: 'https://gu.qq.com/' },
      },
      '/api/qqkline': {
        target: 'https://web.ifzq.gtimg.cn',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/qqkline/, ''),
        headers: { Referer: 'https://gu.qq.com/' },
      },
      '/api/qqqt': {
        target: 'https://qt.gtimg.cn',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/qqqt/, ''),
        headers: { Referer: 'https://gu.qq.com/' },
      },
      '/api/emnotice': {
        target: 'https://np-anotice-stock.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/emnotice/, ''),
        headers: { Referer: 'https://data.eastmoney.com/' },
      },
      '/api/emfast': {
        target: 'https://np-weblist.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/emfast/, ''),
        headers: { Referer: 'https://kuaixun.eastmoney.com/' },
      },
      '/api/sinazhibo': {
        target: 'https://zhibo.sina.com.cn',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/sinazhibo/, ''),
        headers: { Referer: 'https://finance.sina.com.cn/' },
      },
      '/api/gbapi': {
        target: 'https://gbapi.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/gbapi/, ''),
        headers: { Referer: 'https://guba.eastmoney.com/' },
      },
      '/api/guba': {
        target: 'https://guba.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/guba/, ''),
        headers: { Referer: 'https://guba.eastmoney.com/' },
      },
      '/api/emsearch': {
        target: 'https://searchapi.eastmoney.com',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/emsearch/, ''),
        headers: { Referer: 'https://quote.eastmoney.com/' },
      },
      '/api/deepseek': {
        target: 'https://api.deepseek.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/deepseek/, ''),
        secure: true,
      },
    },
  },
})
