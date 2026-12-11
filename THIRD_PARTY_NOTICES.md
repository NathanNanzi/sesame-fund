# Third-Party Notices & Attributions / 第三方开源许可与声明

## 1. 上游开源项目致谢与许可保留（Upstream Attribution）

本项目早期原型基于开源项目 **Alipay-Fund-Investment-Recommendations** 演进与重构而来：

- **上游仓库**：`https://github.com/ZenghaoZheng/Alipay-Fund-Investment-Recommendations`
- **原作者**：`ZenghaoZheng`
- **上游许可说明**：上游仓库在 `README.md` 中声明采用 **MIT License**（注：上游仓库未单独提交 `LICENSE` 文件，本项目已在根目录 [`LICENSE`](./LICENSE) 及本声明文件中完整保留原作者版权与 MIT 许可声明）。

---

## 2. 第三方开源依赖许可清单（Direct Dependencies）

本项目所有直接依赖均采用宽松开源许可（MIT / Apache-2.0 / ISC），无 GPL / AGPL / 专有许可冲突：

| 包名 | 版本（锁定） | 开源协议 | 用途 |
| :--- | :--- | :--- | :--- |
| `react` / `react-dom` | `19.2.7` | MIT | 前端 UI 框架 |
| `zustand` | `5.0.14` | MIT | 轻量状态管理 |
| `echarts` | `6.1.0` | Apache-2.0 | 净值走势与收益可视化图表 |
| `echarts-for-react` | `3.0.6` | MIT | ECharts React 封装 |
| `lucide-react` | `1.89.0` | ISC | 线性矢量图标库 |
| `motion` | `15.0.2` | MIT | 物理弹簧动效库 |
| `glisse` | `1.0.2` | MIT | 移动端交互控件 |
| `sonner` | `2.0.8` | MIT | Toast 通知组件 |
| `tailwindcss` / `@tailwindcss/vite` | `4.3.3` | MIT | 原子化样式引擎 |
| `@capacitor/core` / `android` / `ios` / `cli` | `6.2.4` | MIT | 跨端 WebView 与原生桥接 |
| `@capacitor/app` / `keyboard` / `local-notifications` / `status-bar` | `6.x` | MIT | 原生生命周期、键盘、通知与状态栏插件 |
| `vite` / `@vitejs/plugin-react` | `8.1.5` / `6.0.3` | MIT | 构建与本地开发服务 |
| `oxlint` | `1.74.0` | MIT | 静态代码检查 |

> **传递依赖说明**：`@tailwindcss/vite` 内部包含构建期 CSS 处理工具 `lightningcss`（采用 **MPL-2.0** 协议，文件级弱著佐权）。本项目未修改 `lightningcss` 源码，且仅在开发与编译构建阶段使用，与 MIT / Apache-2.0 / GPLv3 等主流开源协议完全兼容。

---

## 3. 第三方商标与无隶属关系声明（Trademark Notice）

- 本项目为**完全独立的开源个人工具**，与**支付宝（Alipay）/ 蚂蚁集团**、**天天基金 / 东方财富**、**微信理财通 / 腾讯**、**新浪财经**、**Apple**、**Google / Android** 以及任何基金公司、证券公司、代销机构或大模型服务商**均无任何隶属、合作、赞助或官方授权关系**。
- 代码或文档中提及的第三方平台名称（如用于记账账户预设标签、历史数据向后兼容字段 `accountId`、截图识别说明或数据源说明）仅作**描述性指代**，所有相关商标、商号与数据版权均归其各自合法权利人所有。
- 本项目**不内置任何第三方大模型 API Key**，所有 AI 功能均采用 **BYOK（自带密钥）** 模式，由用户自行向对应官方平台申请并在本地设备配置。
