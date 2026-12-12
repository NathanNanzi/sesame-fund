# Contributing / 贡献指南

欢迎为 **芝麻养基 (Sesame Fund)** 提交 Issue 或 Pull Request！在参与贡献前，请了解并遵守以下约定。

## 1. 开发与校验流程

```bash
# 安装依赖（Node 版本见 .nvmrc，建议 nvm use）
npm ci

# 启动开发服务器
npm run dev

# 提交 PR 前必须确保以下三项全绿（与 CI 完全一致）
npm run lint
node --test tests/*.test.mjs
npm run build
```

> **CI 自动验证**：任何 PR 与 push 到 `main` 都会自动运行 [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)，
> 包含 lint / 全量单测 / 生产构建 / Android 原生单测与 debug APK 打包。
> 本地跑通上面三条命令，基本就能一次过 CI。

## 2. 核心工程与合规底线

1. **绝不提交任何敏感信息**：严禁在代码、测试、截图或配置文件中写入真实 API Key、个人真实持仓账单、邮箱/手机号、Apple Team ID、Android Keystore 或本机用户目录绝对路径。
2. **保持中立分析定位（非投顾）**：内置 UI 文案、默认 `SKILL.md` 策略包和系统 Prompt 必须保持客观数据整理与个人风控复盘定位，**不得新增指令性买卖建议或收益承诺文案**。
3. **尊重数据源合规边界**：不要新增未经授权的高频爬虫、绕过付费墙或服务端转卖行情的代码；欢迎贡献可插拔数据源适配器（见 [`docs/DATA_SOURCES.md`](./docs/DATA_SOURCES.md)）或纯离线/法定信披模式改进。
4. **尊重第三方版权与商标**：不得引入与本项目协议冲突的第三方代码，不得在品牌宣传、应用名或 UI 中冒用或暗示隶属于任何第三方金融平台。
5. **最小变更与不变量测试**：每个核心功能或 Bug 修复建议同步补充自动化回归测试（放入 `tests/`），确保已有不变量测试零退化。

## 3. 提交规范

推荐使用简洁的 Conventional Commits 风格：

- `feat(...)`: 新功能
- `fix(...)`: 缺陷修复
- `docs(...)`: 文档更新
- `refactor(...)`: 重构
- `test(...)`: 测试补充
- `chore(...)`: 工程与配置维护
