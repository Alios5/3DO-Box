import '@fontsource-variable/outfit';
import { ConfigProvider, App as AntApp } from 'antd';
import fr from 'antd/locale/fr_FR';
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { themeFor } from './theme.ts';
import './style.css';

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const onSystemChange = (listener: () => void) => {
  systemDark.addEventListener('change', listener);
  return () => systemDark.removeEventListener('change', listener);
};

function Root() {
  const dark = useSyncExternalStore(onSystemChange, () => systemDark.matches);
  return (
    <ConfigProvider locale={fr} theme={themeFor(dark ? 'dark' : 'light')}>
      <AntApp className="app">
        <App />
      </AntApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
