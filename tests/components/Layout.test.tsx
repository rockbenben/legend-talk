import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { Layout } from '../../src/components/Layout';
import i18n from '../../src/i18n';
import * as languages from '../../src/i18n';
import { useSettingsStore } from '../../src/stores/settings';

it('keeps the latest route language when a previous language finishes loading late', async () => {
  await i18n.changeLanguage('en');
  useSettingsStore.getState().setLanguage('en');
  let finishJapanese!: () => void;
  const japanese = new Promise<void>((resolve) => { finishJapanese = resolve; });
  const loadLanguage = languages.ensureLanguageLoaded;
  const load = vi.spyOn(languages, 'ensureLanguageLoaded').mockImplementation((language) =>
    language === 'ja' ? japanese : loadLanguage(language),
  );

  function SwitchRoute() {
    const navigate = useNavigate();
    return <button onClick={() => navigate('/ar/chat')}>Open Arabic</button>;
  }

  try {
    render(<MemoryRouter initialEntries={['/ja/chat']}><Routes>
      <Route path="/:lang" element={<Layout />}>
        <Route path="chat" element={<SwitchRoute />} />
      </Route>
    </Routes></MemoryRouter>);
    await waitFor(() => expect(load).toHaveBeenCalledWith('ja'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Arabic' }));
    await waitFor(() => expect(document.documentElement).toHaveAttribute('lang', 'ar'));
    await act(async () => { finishJapanese(); });
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(useSettingsStore.getState().language).toBe('ar');
  } finally {
    load.mockRestore();
  }
});
