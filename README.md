# 芝麻养基 (Sesame Fund)

<div align="center">

![React](https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-8.1-646CFF?logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-4.3-06B6D4?logo=tailwindcss&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-6.2-119EFF?logo=capacitor&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green.svg)

**本地优先（Local-First）、自带大模型密钥（BYOK）的跨平台公募基金记账、持仓复盘与可定制 AI Skill 工作台。**

**简体中文** · [English](./README.en.md)

支持 **Web / Android / iOS** 三端运行，全部持仓账本与 API Key 仅存储在你的本机设备中，无云端账号、无服务端数据收集。

[重要免责声明](#-重要免责声明) • [核心功能](#-核心功能) • [快速开始](#-快速开始) • [多端构建](#-多端构建web--android--ios) • [数据源边界](#-外部数据源边界) • [致谢与开源协议](#-致谢与开源协议)

</div>

---

## ⚠️ 重要免责声明

> **请在克隆、编译或使用本项目前仔细阅读以下条款：**
>
> 1. **仅供学习与个人记录**：本项目为免费开源的个人工具软件，**仅供技术学习、架构研究与个人基金账本记录使用**。
> 2. **不构成任何投资建议**：软件内置的数据展示、图表、止盈止损阈值提醒、量化回测模拟及用户自行接入大模型生成的任何分析内容，均**不构成任何形式的证券/基金投资建议、收益承诺或买卖操作指引**。市场有风险，投资需谨慎，一切投资决策及其后果由使用者自行独立承担。
> 3. **禁止商业用途与非法二次分发**：本项目当前内置的第三方公开网页行情/净值/资讯接口未获得交易所或相关平台商业授权（详见 [数据源边界说明](./docs/DATA_SOURCES.md)）。**严禁将本项目或相关非授权接口用于任何商业售卖、付费订阅、导流变现或公开商用分发**。
> 4. **无第三方隶属关系**：本项目为独立开源项目，与支付宝（Alipay）、天天基金、东方财富、腾讯、新浪或任何金融机构、大模型厂商均无隶属或合作关系。

---

## ✨ 核心功能

- **多账户持仓账本与盈亏复盘**
  - 支持多账户分组管理（可自由标注实盘 / 模拟盘），按中国场外公募基金通用 T+1 确认规则与 15:00 截止时间核算份额、加权成本与持有天数。
  - 内置收益日历（日 / 月 / 年维度）、历史收益补录、持仓结构拆解与重仓股穿透分析。
  - 支持本地 JSON 全量备份导出与恢复（iOS 支持原生分享面板导出）。
- **截图 AI 识图建账（BYOK）**
  - 支持单图或超长持仓/交易流水截图自动切片识别与去重，识别结果经用户核对确认后再写入本地账本。
- **「芝麻」AI 复盘助手与可定制 `SKILL.md` 策略工作台**
  - **纯 BYOK 架构**：内置 DeepSeek、MiniMax、通义千问、智谱 GLM、Kimi、豆包、OpenAI、Google Gemini、Anthropic 及自定义 OpenAI 兼容端点配置，支持动态拉取 `/models`。
  - **声明式策略包（Skill）**：支持以标准 `SKILL.md`（YAML frontmatter + Markdown）或 JSON 导入、启停、导出自定义复盘规则，所有内置模板保持中性风控与纪律复盘定位。
  - **本地可控直控与一键撤销**：支持在用户确认后通过本地工具执行记账、自选管理、长期记忆记录、自定义阈值设置与 T+1 历史回测模拟，并提供 1 键无损回滚。
  - **克制主动提醒机制**：支持全局每日频次硬封顶、跨午夜免打扰时间窗、快讯子配额控制、7 天惩罚性赎回费提醒与单基金独立止盈/止损提醒线。
- **跨平台原生体验**
  - Web + Capacitor 6 封装，覆盖桌面浏览器、Android（自适应图标、线性马达触感、前台任务状态通知）与 iOS（左边缘原生侧滑返回、CoreHaptics 触感、安全区与键盘防遮挡适配）。

---

## 🏗️ 目录结构

```text
.
├── src/
│   ├── components/       # UI 组件（持仓、行情、收益日历、详情、芝麻助手、设置中心）
│   ├── config/           # 大模型服务商目录（BYOK）、复盘人设配置
│   ├── data/             # 内置声明式策略包模板、本地离线演示数据
│   ├── services/         # 网络层（httpClient）、行情/净值适配、AI 编排、主动巡检引擎
│   ├── store/            # Zustand 本地持久化状态库（账户、持仓、自选、对话、设置、策略）
│   ├── styles/           # 语义化 Design Tokens、亮/暗主题与液态玻璃样式
│   └── utils/            # T+1 交易计算引擎、收益归因、量化回测引擎、跨端桥接工具
├── android/              # Capacitor Android 原生工程
├── ios/                  # Capacitor iOS 原生工程（Xcode）
├── tests/                # Node 原生测试套件（含 100+ 核心与架构不变量测试）
├── docs/                 # 架构说明与外部数据源边界文档
├── .env.example          # 环境变量模板（绝不提交真实 .env）
├── LICENSE               # 开源许可证
├── THIRD_PARTY_NOTICES.md # 上游归属、第三方依赖许可与商标非隶属声明
└── vite.config.js        # Vite 构建配置与本地开发代理
```

---

## 🚀 快速开始

### 环境要求

- **Node.js** >= 20（推荐 v22 LTS）
- **npm** >= 10
- 可选：Android Studio / JDK 17+（构建 Android APK）；macOS + Xcode 15+ + CocoaPods（构建 iOS）

### 1. 克隆仓库并安装依赖

```bash
git clone https://github.com/NathanNanzi/sesame-fund.git
cd sesame-fund
npm ci
```

### 2. 配置环境变量（可选）

若希望在 Web 本地开发模式预填大模型配置，可复制环境变量模板：

```bash
cp .env.example .env
```

编辑 `.env`（**切勿将包含真实密钥的 `.env` 提交到 Git**）：

```env
VITE_DEEPSEEK_API_KEY=sk-your-deepseek-api-key-here
VITE_DEEPSEEK_BASE_URL=https://api.deepseek.com
VITE_DEEPSEEK_MODEL=deepseek-chat
```

> 也可以完全跳过 `.env`，启动应用后直接在 **「设置 → AI 模型服务」** 中配置任意兼容的大模型厂商与 API Key。

<details>
<summary>API Key 在本机怎么存的（点开看威胁模型）</summary>

**三层分离 + 硬件背书**，不是"放在 localStorage 里"那么简单：

| 层 | 内容 | 位置 |
| :--- | :--- | :--- |
| 业务配置 | 不含任何 Key | `localStorage` |
| API Key 密文 | AES-GCM 256，每次随机 IV | `localStorage`（另一个 key） |
| 包装密钥 | 256bit 随机 | **Android：Android Keystore（StrongBox 优先，回退 TEE）**；**iOS：Keychain + Secure Enclave（`ThisDeviceOnly`，不随 iCloud 同步）**；Web：`IndexedDB` |

**防住**：localStorage 导出、备份还原、DevTools 一眼看明文、拷走 IndexedDB 文件后直接读取、adb backup。

**防不住**：应用进程被注入、设备解锁状态下的内存抓取。真正的完全隔离需要用户口令 + 硬件密钥派生，本项目没有做。

两端都不做生物识别门控——否则后台保活、定时巡检读 Key 时会弹指纹 / Face ID，直接破坏自动化。

**Web 端只到 `IndexedDB`**（浏览器没有硬件密钥容器）。这适用于纯网页使用场景，桌面浏览器上请自行评估。

</details>

### 3. 启动本地开发服务

```bash
npm run dev
```

打开浏览器访问终端输出的本地地址（默认 `http://localhost:5173`）。

### 4. 运行代码检查与自动化测试

```bash
# 静态代码检查
npm run lint

# 运行全部核心与架构不变量测试
node --test tests/*.test.mjs

# 校验 CSS 类名完整性
node scripts/check-css-classes.mjs
```

---

## 📱 多端构建（Web / Android / iOS）

### Web 生产构建

```bash
npm run build
npm run preview
```

### Android 本地构建

```bash
# 构建前端并同步至 Capacitor Android 工程
npm run cap:sync

# 构建 Debug APK（输出位于 android/app/build/outputs/apk/debug/）
npm run apk:debug
```

> 如需自行签名 Release 包，请将签名证书与 `keystore.properties` 存放在仓库外的安全目录中，切勿将任何 `.jks` / `.keystore` / `keystore.properties` 提交至代码仓库。

### iOS 本地构建（macOS）

```bash
# 构建前端并同步至 Capacitor iOS 工程
npm run cap:sync:ios

# 使用 Xcode 打开工程并选择你自己的个人签名 Team 运行至模拟器或真机
open ios/App/App.xcworkspace
```

---

## 🔌 外部数据源边界

- 项目前端与原生端统一通过 `src/services/httpClient.js` 和 `vite.config.js` 对接公开财经网页接口（东方财富/天天基金、腾讯财经、新浪财经），完整 14 路接口清单、合规限制及后续可插拔数据源改造蓝图请查阅 **[`docs/DATA_SOURCES.md`](./docs/DATA_SOURCES.md)**。
- 上述接口仅供个人本地学习与研究使用，可能随时变更或受上游限流影响；如需长期稳定或商业场景，请务必替换为具备合法分发授权的商业数据接口或仅使用盘后法定公开信披数据。

---

## 🤝 参与贡献与安全反馈

- 贡献流程与代码规范请查阅 [`CONTRIBUTING.md`](./CONTRIBUTING.md)。
- 安全漏洞、隐私或密钥暴露风险上报请查阅 [`SECURITY.md`](./SECURITY.md)。

---

## 📄 致谢与开源协议

- **上游致谢**：本项目早期代码演进自 [`ZenghaoZheng/Alipay-Fund-Investment-Recommendations`](https://github.com/ZenghaoZheng/Alipay-Fund-Investment-Recommendations)（原作者在其 `README.md` 中声明采用 MIT License），谨此致谢。
- **第三方依赖与商标声明**：详见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
- **许可证**：本项目基于 [`MIT License`](./LICENSE) 开源（具体发布协议以仓库根目录 `LICENSE` 文件为准）。
