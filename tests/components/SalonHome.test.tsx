import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Layout } from '../../src/components/Layout';
import { ChatPage } from '../../src/pages/ChatPage';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';
import i18n from '../../src/i18n';

beforeEach(async () => {
  useConversationStore.setState(useConversationStore.getInitialState());
  useSettingsStore.setState({ ...useSettingsStore.getInitialState(), language: 'en' });
  localStorage.clear();
  await i18n.changeLanguage('en');
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderApp(initialPath = '/en/chat') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AntApp>
        <Routes>
          <Route path="/:lang" element={<Layout />}>
            <Route path="chat/:id?" element={<ChatPage />} />
          </Route>
        </Routes>
      </AntApp>
    </MemoryRouter>,
  );
}

describe('Masthead QuickModelDrawer', () => {
  it('opens from the masthead model pill and updates API key settings', async () => {
    renderApp();

    const pill = screen.getByRole('button', { name: /model setup:/i });
    fireEvent.click(pill);

    const keyInput = await screen.findByLabelText('API Key');
    fireEvent.change(keyInput, { target: { value: 'sk-quick-test' } });

    const provider = useSettingsStore.getState().defaultProvider;
    expect(useSettingsStore.getState().apiKeys[provider]).toBe('sk-quick-test');
  });
});

it('opens the requested registry category even if it was requested last time', async () => {
  renderApp();
  const category = i18n.t('home.categories.philosophy');
  const openPhilosophy = screen.getByRole('button', { name: category });
  fireEvent.click(openPhilosophy);

  const drawer = within(await screen.findByRole('dialog'));
  expect(drawer.getByRole('tab', { name: category, selected: true })).toBeInTheDocument();
  fireEvent.click(drawer.getByRole('tab', { name: i18n.t('home.categories.science') }));
  fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
  fireEvent.click(openPhilosophy);

  expect(drawer.getByRole('tab', { name: category, selected: true })).toBeInTheDocument();
});

describe('Unified Home Composer', () => {
  it('launches a roundtable with pre-selected panelists and sends the initial topic', async () => {
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
      chat: async function* () {
        yield 'Initial response';
      },
    });
    useSettingsStore.getState().setDefaultProvider('deepseek');
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
    useSettingsStore.getState().setRoundtableRounds(1);

    renderApp();

    // Open Registry Drawer from the composer's Pick panelists button
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(i18n.t('home.pickPanelists'), 'i') })[0]);

    // Select Socrates and Confucius
    fireEvent.click(await screen.findByRole('button', { name: /add to roundtable: socrates/i }));
    fireEvent.click(screen.getByRole('button', { name: /add to roundtable: confucius/i }));

    // Return to Home composer via Done button
    fireEvent.click(screen.getByRole('button', { name: i18n.t('roundtable.doneSelecting') }));

    // Enter a topic and submit from the unified Home composer
    const topicInput = screen.getByLabelText(i18n.t('home.topicLabel'));
    fireEvent.change(topicInput, { target: { value: 'What is justice?' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('roundtable.start') }));

    await waitFor(() => {
      const convs = useConversationStore.getState().conversations;
      expect(convs).toHaveLength(1);
      expect(convs[0].characters).toEqual(['socrates', 'confucius']);
      expect(convs[0].messages.some((m) => m.role === 'user' && m.content === 'What is justice?')).toBe(true);
    });

    await waitFor(() => {
      const conv = useConversationStore.getState().conversations[0];
      expect(conv.messages.some((m) => m.role === 'character' && m.content === 'Initial response')).toBe(true);
    });
  });
});
