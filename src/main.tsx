import '@fontsource-variable/outfit';
import { ConfigProvider, App as AntApp } from 'antd';
import fr from 'antd/locale/fr_FR';
import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { settings } from './settings.ts';
import { useStore } from './store.ts';
import { themeFor } from './theme.ts';
import './style.css';

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const onSystemChange = (listener: () => void) => {
  systemDark.addEventListener('change', listener);
  return () => systemDark.removeEventListener('change', listener);
};

function Root() {
  const { theme, accent } = useStore(settings);
  const system = useSyncExternalStore(onSystemChange, () => systemDark.matches);
  const dark = theme === 'system' ? system : theme === 'dark';
  // Scroll bars and native controls follow too.
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  return (
    <ConfigProvider locale={fr} theme={themeFor(dark ? 'dark' : 'light', accent)}>
      <AntApp className="app" message={{ top: 100 }}>
        <App dark={dark} />
      </AntApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Root />);
