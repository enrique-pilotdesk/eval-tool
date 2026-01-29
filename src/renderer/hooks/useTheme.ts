import { useEffect, useState } from 'react';
import type { Settings } from '@shared/types';

export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>('system');

  useEffect(() => {
    // Load initial theme from settings
    window.electronAPI.settings.get().then((settings: Settings) => {
      setTheme(settings.ui.theme);
      applyTheme(settings.ui.theme);
    });
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  function applyTheme(themeValue: 'light' | 'dark' | 'system') {
    document.documentElement.setAttribute('data-theme', themeValue);
  }

  async function updateTheme(newTheme: 'light' | 'dark' | 'system') {
    setTheme(newTheme);
    applyTheme(newTheme);
    await window.electronAPI.settings.set({ ui: { theme: newTheme, compactMode: false } });
  }

  return { theme, updateTheme };
}
