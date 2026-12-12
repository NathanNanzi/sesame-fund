# Sesame Fund (芝麻养基)

<div align="center">

![React](https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8.1-646CFF?logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-4.3-06B6D4?logo=tailwindcss&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-6.2-119EFF?logo=capacitor&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green.svg)

**A local-first, bring-your-own-key (BYOK) cross-platform workbench for Chinese public fund bookkeeping, position review and customizable AI skills.**

Runs on **Web / Android / iOS**. Every holding, ledger entry and API key stays on your own device — no cloud account, no server-side data collection.

[简体中文](./README.md) · **English**

</div>

---

## ⚠️ Disclaimer

- **For learning and personal record-keeping only.** This project is **not** investment advice, not a robo-advisor, and makes no return promises. All output is data organization, discipline review and risk estimation for your own ledger. Every investment decision is yours alone.
- **Commercial use is prohibited.** Do not use this project or its bundled unauthorized data endpoints for paid products, subscriptions, traffic monetization or server-side redistribution.
- **Data endpoints are unofficial.** Market quotes, NAV estimates, announcements and community feeds come from third-party public web endpoints. They are not licensed by any exchange or data vendor, may break at any time, and carry no warranty of accuracy or availability.
- **You own your data.** Everything is stored in your browser/App `localStorage` on this device. There is no sync, no telemetry, and uninstalling the App removes the data — export a backup first.

## ✨ Features

- **Local-first ledger** — multi-account holdings, transactions, DCA plans, profit calendar, historical P&L import via OCR screenshots.
- **AI advisor (BYOK)** — plug in your own provider key (DeepSeek / MiniMax / Qwen / GLM / Kimi / OpenAI / Gemini / Anthropic or any OpenAI-compatible base URL). Keys never leave your device.
- **Proactive guardrails** — 7-day redemption fee brake, pre-close decision sheet, end-of-day official NAV recap, hard daily message caps with quiet hours.
- **Quant strategies** — natural-language strategy authoring, T+1 look-ahead-free backtesting on real adjusted NAV.
- **Community danmaku** — optional real retail commentary overlay on fund / index / sector charts (off by default).
- **Deterministic & tested** — 140+ architecture invariants and unit tests run on every pull request.

## 🚀 Quick start

```bash
# Node 22 (see .nvmrc)
nvm use

npm ci
npm run dev       # start dev server
```

Optional LLM configuration: copy `.env.example` to `.env` and fill in your provider key, or set it later in **Settings → AI model service** inside the App.

### Checks (identical to CI)

```bash
npm run lint
node --test tests/*.test.mjs
npm run build
```

CI (`.github/workflows/ci.yml`) additionally builds a debug Android APK on every PR.

## 📱 Building (Web / Android / iOS)

```bash
npm run cap:sync        # build web + sync Android platform
npm run apk:debug       # produce android/app/build/outputs/apk/debug/app-debug.apk

npm run cap:sync:ios    # requires macOS + Xcode + CocoaPods
```

## 🔌 Data source boundaries

All external endpoints are unofficial public web APIs and are documented in [`docs/DATA_SOURCES.md`](./docs/DATA_SOURCES.md). They may rate-limit, require captcha, change schema, or disappear. The App degrades gracefully (cache + local retention) but **makes no availability guarantee**.

If you fork this project for real users, **replace these endpoints with licensed data sources first** — see `CONTRIBUTING.md` for the compliance baseline.

## 🤝 Contributing

Read [`CONTRIBUTING.md`](./CONTRIBUTING.md) (Chinese) before opening a PR. Short version:

1. Never commit real API keys, real holdings, emails, keystores or absolute local paths.
2. Keep the neutral, non-advisory positioning — no imperative buy/sell instructions.
3. Respect data-source boundaries; prefer pluggable adapters over scraping.
4. Add an invariant test with every behaviour change.
5. Run the three checks above before pushing — CI must be green.

## 🌍 Internationalization

The i18n layer lives in `src/i18n/`. Adding a language means adding one dictionary file and registering it in `SUPPORTED_LOCALES`. Missing keys fall back to Chinese, then to the key itself; `tests/i18nInvariants.test.mjs` keeps every dictionary in key-for-key parity.

Migration is incremental: untranslated strings stay as-is, so a translation PR can be small and reviewable.

## 🙏 Credits & license

MIT. Upstream credits and third-party notices are in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) and [`LICENSE`](./LICENSE).

This project is **not affiliated with, endorsed by, or connected to** any financial platform, broker, fund company or data vendor mentioned in the codebase or documentation.
