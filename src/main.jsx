import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'glisse/styles.css';
import './index.css';
import './styles/tokens.css';
import './styles/apple-stocks.css';
import App from './App.jsx';
import { applyPlatformDataset } from './utils/mobileInit';
import { hydrateSecrets } from './utils/secureKeyStore';
import { ensureLocaleLoaded } from './i18n';
import { migrateLegacySecrets, rehydrateSecrets } from './store/useSettingsStore';

applyPlatformDataset();

// 首屏渲染前先把加密保管里的 API Key 解密进内存（约 10ms），
// 这样所有同步代码拿到的都是可用 Key；解密失败不阻塞启动，只降级为「未配置」。
// 语言包按需加载：确保首帧之前当前语言的词典已就绪（中文已内联，英文按需拉取）
await ensureLocaleLoaded();
await hydrateSecrets();
rehydrateSecrets();
// 老版本遗留的明文 Key：先确认密文写成功，再抹掉原处（顺序反了会丢 Key）
await migrateLegacySecrets();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
