import { StrictMode } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { MemoryRouter, Route, Router, Routes } from 'react-router-dom';
import { Layout } from '../../src/components/Layout';
import { SettingsView } from '../../src/components/SettingsView';
import { useShowCodingPlans } from '../../src/hooks/useShowCodingPlans';
import { ChatPage } from '../../src/pages/ChatPage';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';
import i18n from '../../src/i18n';
import { persistStorage } from '../../src/utils/persistStorage';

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
            <Route path="settings" element={<SettingsView />} />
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

  it('opens from full settings and shares the subscription-plan preference with mounted consumers', async () => {
    renderApp('/en/settings');
    const { result } = renderHook(useShowCodingPlans);
    const preference = screen.getByRole('switch', { name: i18n.t('settings.showCodingPlans') });
    expect(result.current[0]).toBe(false);
    fireEvent.click(preference);
    expect(result.current[0]).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /model setup:/i }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByRole('combobox', { name: i18n.t('settings.provider') })).toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
    fireEvent.click(preference);
    expect(result.current[0]).toBe(false);
  });
});

it('opens a localized lineup once after stored conversations are available', async () => {
  const read = persistStorage.getItem.bind(persistStorage);
  let finishRead!: (value: string) => void;
  const delayedRead = new Promise<string>(resolve => { finishRead = resolve; });
  vi.spyOn(persistStorage, 'getItem').mockImplementation(name =>
    name === 'legend-talk-conversations' ? delayedRead : read(name),
  );
  const hydration = useConversationStore.persist.rehydrate();
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/ja/chat?chars=ソクラテス,confucius']}>
        <AntApp><Routes>
          <Route path="/:lang" element={<Layout />}>
            <Route path="chat/:id?" element={<ChatPage />} />
          </Route>
        </Routes></AntApp>
      </MemoryRouter>
    </StrictMode>,
  );
  const beforeHydration = useConversationStore.getState().conversations.length;
  const saved = { id: 'saved', type: 'single', characters: ['socrates'], messages: [], createdAt: 1, updatedAt: 1 };
  await act(async () => {
    finishRead(JSON.stringify({ version: 0, state: { conversations: [saved] } }));
    await hydration;
  });
  expect(beforeHydration).toBe(0);
  await waitFor(() => expect(useConversationStore.getState().conversations).toMatchObject([
    { type: 'roundtable', characters: ['socrates', 'confucius'] }, { id: 'saved' },
  ]));
  expect(useSettingsStore.getState().customCharacters).toHaveLength(0);
});

it('does not create another lineup while replacement navigation is still pending', async () => {
  await act(async () => {
    await Promise.all([useConversationStore.persist.rehydrate(), useSettingsStore.persist.rehydrate()]);
  });

  const replace = vi.fn();
  const screenAt = (key: string) => (
    <Router
      location={{ pathname: '/en/chat', search: '?chars=socrates,confucius', key }}
      navigator={{ createHref: () => '', go: vi.fn(), push: vi.fn(), replace }}
    >
      <AntApp><Routes>
        <Route path="/:lang/chat/:id?" element={<ChatPage />} />
      </Routes></AntApp>
    </Router>
  );

  const view = render(screenAt('first-open'));
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));

  // Change the navigator while deliberately keeping the old location visible.
  // This restarts the effect without committing the pending replace.
  await act(async () => { view.rerender(screenAt('first-open')); });
  expect(useConversationStore.getState().conversations).toHaveLength(1);
  expect(replace).toHaveBeenCalledTimes(1);

  view.rerender(screenAt('second-open'));
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
  expect(useConversationStore.getState().conversations).toHaveLength(2);
});

it('opens the requested registry category even if it was requested last time', async () => {
  renderApp();
  const category = i18n.t('home.categories.art');
  const homeRegistry = within(screen.getByRole('region', { name: i18n.t('home.registry') }));
  const openArt = homeRegistry.getByRole('button', { name: category });
  const homeCategories = homeRegistry.getAllByRole('button').filter((button) => button.classList.contains('lt-category-pill'));
  fireEvent.click(openArt);

  const drawer = within(await screen.findByRole('dialog'));
  const drawerCategories = within(await drawer.findByRole('group', { name: i18n.t('home.categoryLabel') })).getAllByRole('button');
  expect(homeCategories.map((button) => button.textContent)).toEqual(drawerCategories.slice(2).map((button) => button.textContent));
  expect(drawer.getByRole('button', { name: category, pressed: true })).toBeInTheDocument();
  fireEvent.click(drawer.getByRole('button', { name: i18n.t('home.categories.science') }));
  fireEvent.click(drawer.getByRole('button', { name: 'Close' }));
  fireEvent.click(openArt);

  expect(drawer.getByRole('button', { name: category, pressed: true })).toBeInTheDocument();
});

describe('Unified Home Composer', () => {
  beforeAll(async () => {
    await import('../../src/components/ChatView');
  });

  it.each(['random', 'template'])('consumes the topic when starting from %s', async (entry) => {
    renderApp();
    const topic = 'What has changed?';
    fireEvent.change(screen.getByLabelText(i18n.t('home.topicLabel')), { target: { value: topic } });
    fireEvent.click(entry === 'random'
      ? screen.getByRole('button', { name: new RegExp(i18n.t('home.randomRoundtable')) })
      : screen.getByText(i18n.t('templates.philosophy-debate.name')));

    await waitFor(() => {
      const [conversation] = useConversationStore.getState().conversations;
      expect(conversation?.messages[0]).toMatchObject({ role: 'user', content: topic });
    });
    fireEvent.click(screen.getByRole('button', { name: new RegExp(i18n.t('chat.newChat')) }));
    expect(screen.getByLabelText(i18n.t('home.topicLabel'))).toHaveValue('');
  });

  it.each(['manual', 'random', 'template'])('scopes drafted tasks to the chosen lineup when starting from %s', async entry => {
    renderApp();
    const composer = within(screen.getByLabelText(i18n.t('home.topicLabel')).closest('form')!);
    fireEvent.click(composer.getByRole('button', { name: new RegExp(i18n.t('home.pickPanelists')) }));
    fireEvent.click(await screen.findByRole('button', { name: /add to roundtable: socrates/i }));
    fireEvent.click(screen.getByRole('button', { name: /add to roundtable: confucius/i }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('roundtable.doneSelecting') }));
    fireEvent.click(composer.getByRole('button', { name: i18n.t('roundtable.panelTasks') }));
    const task = 'Question the premise';
    fireEvent.change(await screen.findByLabelText('Task for Socrates'), { target: { value: task } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));

    if (entry === 'random') {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(i18n.t('home.randomRoundtable')) }));
    } else if (entry === 'template') {
      fireEvent.click(screen.getByText(i18n.t('templates.philosophy-debate.name')));
    } else {
      fireEvent.click(composer.getByRole('button', { name: new RegExp(i18n.t('roundtable.start')) }));
    }
    const [conversation] = useConversationStore.getState().conversations;
    expect(conversation.characters).toContain('socrates');
    expect(conversation.panelTasks).toEqual(entry === 'manual' ? [{ id: 'socrates', task }] : undefined);
  });

  it('labels the submit action as chat when a single panelist and topic are selected', async () => {
    renderApp();
    const composer = screen.getByLabelText(i18n.t('home.topicLabel')).closest('form')!;
    fireEvent.click(within(composer).getByRole('button', { name: new RegExp(i18n.t('home.pickPanelists')) }));
    fireEvent.click(await screen.findByRole('button', { name: /add to roundtable: socrates/i }));
    fireEvent.click(screen.getByRole('button', { name: i18n.t('roundtable.doneSelecting') }));
    fireEvent.change(screen.getByLabelText(i18n.t('home.topicLabel')), { target: { value: 'What is justice?' } });
    fireEvent.click(within(composer).getByRole('button', { name: /\bChat$/ }));

    await waitFor(() => {
      expect(useConversationStore.getState().conversations[0]).toMatchObject({ type: 'single', characters: ['socrates'] });
    });
  });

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
