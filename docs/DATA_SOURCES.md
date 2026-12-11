# 外部数据源边界与可配置化设计说明（Data Sources & Compliance Boundary）

> **重要合规声明**：本项目当前接入的财经行情、基金估值、公告与快讯接口均为第三方公开网页端接口，**未获得交易所（上交所/深交所）或东方财富/天天基金、腾讯财经、新浪财经的商业授权或二次分发许可**。
>
> 本项目**仅供个人学习、技术研究与个人本地账本记录使用**，**严禁将本项目及其内置数据源接口用于任何商业售卖、付费订阅、公开发行收费 App、服务端代理转发或大规模并发抓取**。

---

## 一、当前外部接口全量清单

所有行情与资讯请求在客户端统一收敛于 `src/services/httpClient.js`（原生端 `NATIVE_PROXY_ROUTES`）与 `vite.config.js`（Web 开发模式本地代理 `server.proxy`），共计 **17 路**外部数据路由：

### 1. 东方财富 / 天天基金系（13 路）

| 代理前缀 | 上游域名 | 业务用途 | 性质 |
| :--- | :--- | :--- | :--- |
| `/api/fundsuggest` | `https://fundsuggest.eastmoney.com` | 基金代码/名称联想搜索 | 公开网页端非授权接口 |
| `/api/eastmoney` | `https://api.fund.eastmoney.com` | 基金历史净值列表（LSJZ） | 公开网页端非授权接口 |
| `/api/fundgz` | `https://fundgz.1234567.com.cn` | 基金盘中净值估算（备选） | 公开网页端非授权接口 |
| `/api/push2` | `https://push2.eastmoney.com` | 大盘指数与板块行情快照 | 公开网页端非授权接口 |
| `/api/push2his` | `https://push2his.eastmoney.com` | 指数/板块历史 K 线数据 | 公开网页端非授权接口 |
| `/api/pingzhong` | `https://fund.eastmoney.com` | 基金基础档案与历史净值脚本 | 公开网页端非授权接口 |
| `/api/fundf10` | `https://fundf10.eastmoney.com` | 基金季报重仓股与 F10 资料 | 公开网页端非授权接口 |
| `/api/fundmob` | `https://fundmobapi.eastmoney.com` | 移动端基金详情与分时数据 | 公开网页端非授权接口 |
| `/api/emnotice` | `https://np-anotice-stock.eastmoney.com` | 基金/个股法定公告列表 | 公开网页端非授权接口 |
| `/api/emfast` | `https://np-weblist.eastmoney.com` | 市场快讯流 | 公开网页端非授权接口 |
| `/api/gbapi` | `https://gbapi.eastmoney.com` | 基金吧/指数吧/板块吧纯 JSON 讨论流主源（免网页滑块，默认关闭，手动开启弹幕后按需只读拉取） | 公开网页端非授权接口 |
| `/api/guba` | `https://guba.eastmoney.com` | 基金吧/指数吧/板块吧 HTML 备源（仅主源失败时降级使用） | 公开网页端非授权接口 |
| `/api/emsearch` | `https://searchapi.eastmoney.com` | 行业/概念板块编码联想映射（仅在开启板块弹幕且未命中本地快查表时按需查询） | 公开网页端非授权接口 |

### 2. 腾讯财经系（3 路）

| 代理前缀 | 上游域名 | 业务用途 | 性质 |
| :--- | :--- | :--- | :--- |
| `/api/qqrank` | `https://proxy.finance.qq.com` | 板块/行情排行 | 公开网页端非授权接口 |
| `/api/qqkline` | `https://web.ifzq.gtimg.cn` | 指数/ETF 分时与历史 K 线 | 公开网页端非授权接口 |
| `/api/qqqt` | `https://qt.gtimg.cn` | 大盘核心指数实时快照 | 公开网页端非授权接口 |

### 3. 新浪财经系（1 路）

| 代理前缀 | 上游域名 | 业务用途 | 性质 |
| :--- | :--- | :--- | :--- |
| `/api/sinazhibo` | `https://zhibo.sina.com.cn` | 7×24 财经快讯流 | 公开网页端非授权接口 |

### 4. 用户自带密钥（BYOK）的大模型接口

- 配置位于 `src/config/aiProviders.js`（支持 DeepSeek、MiniMax、通义千问、智谱 GLM、Kimi、豆包火山方舟、OpenAI、Google Gemini、Anthropic 及自定义 OpenAI 兼容 Base URL）。
- **零内置密钥、零中转服务器**：请求由用户本机/浏览器直连用户指定的模型服务商，密钥仅保存在设备本地 `localStorage`。

---

## 二、使用边界与风险提示

1. **接口稳定性与可用性**：上述非公开网页接口可能随时因上游改版、字段调整、频控或反爬策略而部分或全部失效，本项目不对其可用性、实时性或准确性作任何保证。
2. **禁止商用与二次分发**：根据中国《证券法》及相关交易所行情许可规范，证券即时行情权益归交易所所有；商业软件接入盘中行情需取得上交所/深交所或持牌数据商书面授权。任何组织或个人若基于本项目进行商业化改造，**必须先移除上述全部非授权接口并自行采购合规商业数据源**。
3. **盘中估值偏差说明**：盘中估值仅基于公开季报前十大重仓股或公开估算源的近似推算，基金经理盘中调仓、QDII 汇率与跨时区净值规则均可能导致显著误差，请以基金公司盘后公布的官方单位净值为准。

---

## 三、后续数据源可配置化架构演进建议

为进一步解耦前端业务逻辑与特定上游接口，后续迭代推荐按以下 3 步演进为**可插拔数据源（Pluggable Market Data Provider）**架构：

1. **统一抽象适配器层（`src/services/providers/marketDataProvider.js`）**
   - 将当前分散在 `fundService.js`、`marketDataService.js`、`stockQuoteService.js`、`infoConnectorService.js` 中的请求收敛为标准接口契约：
     - `searchFunds(query)`
     - `getOfficialNavHistory(code, range)`
     - `getFundHoldingsXray(code)`
     - `getIndexQuotes(codes)`
     - `getNewsAndNotices(params)`
2. **支持环境变量与设置页自定义端点 / 自建中转**
   - 允许通过 `.env`（如 `VITE_DATA_PROVIDER=custom`、`VITE_DATA_BASE_URL=...`）或在「设置 → 行情与显示偏好」中由用户自行配置数据源地址或合规商用 API Key，实现与大模型 BYOK 一致的零硬编码解耦。
3. **提供「纯离线 / 盘后官方净值」降级模式**
   - 增加一键切换开关：关闭盘中实时估值与第三方快讯拉取，仅使用用户手工/OCR 导入的持仓记录与盘后官方净值进行记账、收益日历与复盘分析，彻底消除外部实时接口依赖。
