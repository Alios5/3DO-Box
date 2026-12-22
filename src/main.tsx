import { ConfigProvider, App as AntApp, theme } from 'antd';
import fr from 'antd/locale/fr_FR';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './style.css';

createRoot(document.getElementById('root')!).render(
  <ConfigProvider
    locale={fr}
    theme={{ algorithm: theme.darkAlgorithm, token: { colorPrimary: '#2fa894', colorBgBase: '#12181c', borderRadius: 8 } }}
  >
    <AntApp className="app">
      <App />
    </AntApp>
  </ConfigProvider>,
);
