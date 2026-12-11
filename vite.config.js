import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
