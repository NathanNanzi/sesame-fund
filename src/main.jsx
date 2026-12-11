import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'glisse/styles.css';
import './index.css';
import './styles/tokens.css';
import './styles/apple-stocks.css';
import App from './App.jsx';
import { applyPlatformDataset } from './utils/mobileInit';

applyPlatformDataset();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
