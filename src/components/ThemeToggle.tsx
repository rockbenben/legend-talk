import { Button } from 'antd';
import { SunOutlined, MoonOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../stores/settings';

export function toggleTheme() {
  const { theme, setTheme } = useSettingsStore.getState();
  setTheme(theme === 'light' ? 'dark' : 'light');
}

export function ThemeToggle() {
  const { t } = useTranslation();
  const theme = useSettingsStore((s) => s.theme);

  return (
    <Button
      type="text"
      onClick={toggleTheme}
      icon={theme === 'light' ? <MoonOutlined /> : <SunOutlined />}
      aria-label={t('nav.toggleTheme')}
      title={t('nav.toggleTheme')}
    />
  );
}
