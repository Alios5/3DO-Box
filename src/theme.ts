import { theme, type ThemeConfig } from 'antd';

// Ant Design can't read oklch(), so the palette is in hexadecimal.
const palettes = {
  light: {
    background: '#ffffff', card: '#ffffff', foreground: '#000000', muted: '#ebebeb', mutedForeground: '#737373',
    destructive: '#ce1212', border: '#efefef', input: '#545454',
    shadow: '0 1px 5px rgb(0 0 0 / 0.1), 0 2px 4px -1px rgb(0 0 0 / 0.1)',
  },
  dark: {
    background: '#000000', card: '#1a1a1a', foreground: '#ebebeb', muted: '#2e2e2e', mutedForeground: '#a6a6a6',
    destructive: '#df2020', border: '#000000', input: '#000000',
    shadow: '0 2px 5px rgb(0 0 0 / 0.1), 0 2px 4px -1px rgb(0 0 0 / 0.1)',
  },
};

export function themeFor(mode: keyof typeof palettes): ThemeConfig {
  const c = palettes[mode];
  return {
    algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: '#c78800',
      colorLink: '#c78800',
      colorError: c.destructive,
      colorBgBase: c.background,
      colorTextBase: c.foreground,
      colorBgLayout: c.background,
      colorBgContainer: c.card,
      colorBgElevated: c.card,
      colorFillAlter: c.muted,
      colorText: c.foreground,
      colorTextHeading: c.foreground,
      colorTextSecondary: c.mutedForeground,
      colorTextDescription: c.mutedForeground,
      colorBorder: c.input,
      colorBorderSecondary: c.border,
      borderRadius: 8,
      boxShadow: c.shadow,
      boxShadowSecondary: c.shadow,
      fontFamily: "'Outfit Variable', ui-sans-serif, system-ui, sans-serif",
      fontFamilyCode: "'Roboto Mono', ui-monospace, monospace",
    },
  };
}
