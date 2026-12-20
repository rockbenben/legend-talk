import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import type { ReactNode } from 'react';
import type { Message } from '../../src/types';
import { MemoryRouter } from 'react-router-dom';
import { App as AntApp } from 'antd';
import { ChatView } from '../../src/components/ChatView';
import { useConversationStore } from '../../src/stores/conversations';
import { useSettingsStore } from '../../src/stores/settings';
import * as registry from '../../src/adapters/registry';
import i18n from '../../src/i18n';
import { MODERATOR_SYSTEM_PROMPT } from '../../src/utils/prompt';

// jsdom cannot resolve Virtuoso's initial scroll-to-last layout. Render the
// same item callback without virtualization for these UI contract assertions.
vi.mock('react-virtuoso', () => ({
  Virtuoso: ({ data, itemContent }: { data: Message[]; itemContent: (index: number, item: Message) => ReactNode }) => (
    <>{data.map((item, index) => <div key={item.id}>{itemContent(index, item)}</div>)}</>
  ),
}));

// jsdom gaps (matchMedia, ResizeObserver) are filled in tests/setup.ts.

beforeEach(async () => {
  useConversationStore.setState(useConversationStore.getInitialState());
  useSettingsStore.setState(useSettingsStore.getInitialState());
  localStorage.clear();
  await i18n.changeLanguage('en');
});

function mockAdapter(reply: string, moderatorReply = reply) {
  vi.spyOn(registry, 'getAdapter').mockReturnValue({
    id: 'deepseek',
    name: 'DeepSeek',
    models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
    chat: async function* ({ messages }) {
      yield messages[0]?.content.includes(MODERATOR_SYSTEM_PROMPT) ? moderatorReply : reply;
    },
  });
  useSettingsStore.getState().setApiKey('deepseek', 'sk-test');
}

function renderChat(convId: string) {
  return render(
    <MemoryRouter>
      <AntApp>
        <ChatView conversationId={convId} />
      </AntApp>
    </MemoryRouter>,
  );
}

it('reopens a refinement as a draft without clearing same-topic guest tasks', () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'munger']);
  const tasks = [{ id: 'socrates', task: 'Check assumptions' }];
  store.addMessage(id, 'user', 'Original goal', undefined);
  store.setPanelTasks(id, tasks);
  const intervention = store.addMessage(id, 'user', 'One team', undefined, 'Two weeks');
  const card = store.addMessage(id, 'character', 'Edited wording', '__focus__');
  store.setFocusScope(id, card, 'refine', 'Original goal');
  store.addMessage(id, 'character', 'Later speech', 'munger');
  renderChat(id);
  fireEvent.click(screen.getAllByRole('button', { name: i18n.t('chat.regenerate') })[1]);
  const reopened = store.getConversation(id)!;
  expect(reopened.panelTasks).toEqual(tasks);
  expect(reopened.messages).toHaveLength(3);
  expect(reopened.messages[1]).toMatchObject({ id: intervention, focusSnapshot: 'Two weeks' });
  expect(reopened.messages[1].focusMode).toBeUndefined();
  expect(reopened.messages[2]).toMatchObject({ characterId: '__focus__', content: 'Two weeks\n\nOne team' });
});

it('passes the nominated guest snapshot through the regenerate button', async () => {
  mockAdapter('Regenerated response', 'Synthesis<!--LT_ROUND_PLAN {"status":"continue","question":"Which assumption fails?",'
    + '"speakers":["socrates"],"target":1,"bearing":"The result can change the decision."}-->');
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius', 'taleb']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'A proposal', 'socrates');
  store.addMessage(id, 'character', 'Synthesis', '__moderator__', undefined,
    { speakers: ['socrates', 'confucius'], question: 'What could go wrong?', status: 'continue' });
  store.addMessage(id, 'character', 'Nominated response', 'taleb', undefined,
    { speakers: ['taleb'], question: 'What could go wrong?', singleRound: true });
  renderChat(id);
  const retry = screen.getAllByRole('button', { name: i18n.t('chat.regenerate') });
  fireEvent.click(retry[retry.length - 1]);
  await waitFor(() => expect(store.getConversation(id)!.messages[4]?.roundSelection?.status).toBe('continue'));
  const replay = store.getConversation(id)!.messages.slice(3);
  expect(replay.map(m => m.characterId)).toEqual(['taleb', '__moderator__']);
  expect(replay[0].content).toBe('Regenerated response');
});

it('numbers round navigation and transcript consistently after a chair intervention in a stopped round', async () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'Opening speech', 'socrates');
  store.addMessage(id, 'user', 'Chair intervention', undefined);
  store.addMessage(id, 'character', 'Focus card', '__focus__');
  store.addMessage(id, 'character', 'Speech after restart', 'confucius');

  const { container } = renderChat(id);
  const navigation = screen.getByRole('navigation', { name: i18n.t('roundtable.rounds') });
  const labels = within(navigation).getAllByRole('button').map((button) => button.textContent);
  const picker = screen.getByRole('combobox', { name: i18n.t('roundtable.rounds') });
  const options = within(picker).getAllByRole('option').slice(1);
  expect(labels).toEqual(['Round 1', 'Round 2']);
  expect(options.map(option => option.textContent)).toEqual(labels);
  await waitFor(() => {
    const markers = Array.from(container.querySelectorAll('.lt-round-marker'));
    expect(markers.map(marker => marker.textContent)).toEqual(labels);
    expect(markers.map(marker => marker.getAttribute('data-round-start')))
      .toEqual(options.map(option => (option as HTMLOptionElement).value));
  });
});

it('stops at the host when regenerating a manually continued speech', async () => {
  mockAdapter('Guest response', 'Next step<!--LT_ROUND_PLAN {"status":"continue","question":"Which assumption fails?",'
    + '"speakers":["confucius"],"target":1,"bearing":"The result can change the decision."}-->');
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'A proposal', 'confucius');
  store.addMessage(id, 'character', 'Synthesis', '__moderator__', undefined,
    { speakers: ['socrates'], question: 'What could go wrong?', status: 'continue' });
  renderChat(id);
  const messages = () => store.getConversation(id)!.messages;
  fireEvent.click(screen.getByRole('button', { name: 'Resume discussion' }));
  await waitFor(() => expect(messages()[4]?.roundSelection?.status).toBe('continue'));
  const original = messages()[3];
  const retry = screen.getAllByRole('button', { name: i18n.t('chat.regenerate') });
  fireEvent.click(retry[retry.length - 2]);
  await waitFor(() => {
    expect(messages()[3]?.id).not.toBe(original.id);
    expect(messages()[4]?.roundSelection?.status).toBe('continue');
  });
  expect(messages().slice(3).map(m => m.characterId)).toEqual(['socrates', '__moderator__']);
  expect(screen.getByRole('button', { name: 'Resume discussion' })).toBeEnabled();
});

it('keeps the host question visible once the chair has answered it', async () => {
  mockAdapter('A revised proposal', 'The deadline is feasible.');
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  const question = 'When is the deadline?';
  store.addMessage(id, 'user', 'Plan a pilot', undefined);
  store.addMessage(id, 'character', 'A proposal', 'socrates');
  store.addMessage(id, 'character', 'The schedule depends on timing.', '__moderator__', undefined,
    { speakers: ['socrates'], question, status: 'chair' });
  renderChat(id);
  expect(screen.getByText(question)).toBeVisible();
  fireEvent.change(screen.getByPlaceholderText(i18n.t('roundtable.chairAnswerPlaceholder')), {
    target: { value: 'Next Friday' },
  });
  fireEvent.click(screen.getByRole('button', { name: /continue with my answer/i }));
  expect(await screen.findByText('The deadline is feasible.')).toBeVisible();
  expect(screen.getByText(question)).toBeVisible();
});

it('keeps an older moderator question visible in the transcript and describes the short continue button', async () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  const question = 'Which result would change the recommendation, and why?';
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'A guest suggests a pilot.', 'socrates');
  store.addMessage(id, 'character', 'The host summarizes the trade-off.', '__moderator__', undefined,
    { speakers: ['socrates'], question });

  const { container } = renderChat(id);
  const action = screen.getByRole('button', { name: 'Resume discussion' });
  expect(action).toHaveAccessibleDescription(question);
  await waitFor(() => expect(container.querySelector('.lt-chair-next-question')).toHaveTextContent(question));
});

it.each([
  ['opening', 'Preliminary conclusion'],
  [undefined, 'Discussion complete'],
] as const)('distinguishes a %s host conclusion from a completed discussion', (phase, label) => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'The host offers a result.', '__moderator__', undefined,
    { speakers: ['socrates', 'confucius'], question: '', status: 'done', phase });
  renderChat(id);
  expect(screen.getByRole('status')).toHaveTextContent(label);
});

it('shows a provisional checkpoint, not completion or blind continuation, when the host has no grounded follow-up', () => {
  const store = useConversationStore.getState();
  const id = store.createConversation('roundtable', ['socrates', 'confucius']);
  store.addMessage(id, 'user', 'Topic', undefined);
  store.addMessage(id, 'character', 'Provisional result.', '__moderator__', undefined,
    { speakers: ['socrates'], question: '', status: 'pause' });
  renderChat(id);
  expect(screen.getByRole('status')).toHaveTextContent('Preliminary conclusion');
  expect(screen.queryByRole('button', { name: 'Resume discussion' })).toBeNull();
});

describe('ChatView — a panel that could not be assembled', () => {
  it('does not leave the conversation spinning on “Matching…” after the user dismisses the error', async () => {
    mockAdapter('No suitable characters for this topic.');
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', [], 'Remote work and cities');

    renderChat(convId);

    // The failed summon is reported with the model's own words, so the user
    // can see the reply instead of being told their topic matched nobody.
    await waitFor(() => {
      expect(screen.getByText(/didn’t return a panel list/i)).not.toBeNull();
    });
    expect(screen.getByText(/No suitable characters for this topic\./)).not.toBeNull();

    // Dismissing the error must not leave a conversation that looks busy.
    fireEvent.click(screen.getByRole('button', { name: /later/i }));

    await waitFor(() => {
      expect(screen.queryByText(/matching/i)).toBeNull();
    });
    // …and must leave a way forward: pick the panelists by hand.
    expect(
      screen.getByRole('button', { name: /pick the panelists/i }),
    ).not.toBeNull();
    // The topic is still on record.
    expect(screen.getAllByText(/Remote work and cities/).length).toBeGreaterThan(0);
    // And the composer must not be a trap: with nobody at the table there is
    // nobody to answer, so it is disabled and says why.
    const composer = screen.getByPlaceholderText(/pick the panelists first/i) as HTMLTextAreaElement;
    expect(composer.disabled).toBe(true);
  });

  it('keeps the topic on record when no API key is configured yet', async () => {
    // No adapter mock, no key → the veil says the key is missing.
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', [], 'Remote work and cities');

    renderChat(convId);

    await waitFor(() => {
      expect(screen.getByText(/no API key yet/i)).not.toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: /later/i }));

    await waitFor(() => {
      expect(screen.queryByText(/matching/i)).toBeNull();
    });
    expect(
      screen.getByRole('button', { name: /pick the panelists/i }),
    ).not.toBeNull();
  });

  it('says a roundtable needs two when the AI names only one', async () => {
    mockAdapter('["socrates"]');
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', [], 'Remote work and cities');

    renderChat(convId);

    await waitFor(() => {
      expect(screen.getByText(/needs at least two/i)).not.toBeNull();
    });
    // One panelist is not a panel — the conversation must not start as a
    // one-on-one chat behind the user's back.
    expect(useConversationStore.getState().getConversation(convId)!.characters).toHaveLength(0);
  });
});

describe('ChatView — one-on-one chat', () => {
  it('addresses the thinker by name instead of offering roundtable-only wording', () => {
    const convId = useConversationStore
      .getState()
      .createConversation('single', ['socrates']);
    renderChat(convId);

    const composer = screen.getByPlaceholderText(/ask socrates something/i);
    expect(composer).not.toBeNull();
    // "Steer the discussion" describes a focus card, rounds and a moderator —
    // none of which exist in a one-on-one chat.
    expect(screen.queryByPlaceholderText(/steer the discussion/i)).toBeNull();
  });
});

describe('ChatView — a connection failure', () => {
  /** Send a message that fails the way an unreachable upstream fails. */
  async function sendAndFail(convId: string) {
    renderChat(convId);
    const composer = screen.getByPlaceholderText(/ask socrates something/i);
    fireEvent.change(composer, { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
  }

  it('offers the relay to a provider the relay can actually serve', async () => {
    // DeepSeek on its official address: the built-in relay is on the host
    // allow-list, so "use the public proxy" is a real remedy here.
    vi.spyOn(registry, 'getAdapter').mockReturnValue({
      id: 'deepseek',
      name: 'DeepSeek',
      models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }],
      chat: async function* () { throw new Error('Failed to fetch'); },
    });
    useSettingsStore.getState().setApiKey('deepseek', 'sk-test');

    const convId = useConversationStore
      .getState()
      .createConversation('single', ['socrates']);
    await sendAndFail(convId);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /use public proxy/i })).not.toBeNull();
    });
  });

  it('does not offer a relay that cannot serve this provider', async () => {
    // Custom (llm) never goes through the relay — resolveProvider gates on
    // !isCustom — and Settings does not even show a relay toggle for it.
    // Pointing the user at one would be a button that changes nothing.
    // A custom endpoint's remedy is its address, so that is where the user
    // is sent instead.
    useSettingsStore.getState().setDefaultProvider('llm');
    useSettingsStore.getState().setCustomBaseUrl('http://127.0.0.1:8891/v1');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    try {
      const convId = useConversationStore
        .getState()
        .createConversation('single', ['socrates']);
      await sendAndFail(convId);

      await waitFor(() => {
        expect(screen.getByText(/connection failed/i)).not.toBeNull();
      });
      expect(screen.queryByRole('button', { name: /use public proxy/i })).toBeNull();
      expect(screen.getByRole('button', { name: /go to settings/i })).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('ChatView — a roundtable that has not started', () => {
  it('asks for the first question instead of a focus to steer', () => {
    // "Adjust the discussion focus" names something that does not exist yet:
    // the focus card only appears from the first directive onwards.
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'kant'], 'Philosophy');
    renderChat(convId);

    expect(screen.getByPlaceholderText(/ask your first question/i)).not.toBeNull();
  });

  it('names a template roundtable after the topic it actually discusses', async () => {
    // The template name ("Philosophy") is the title a template roundtable is
    // born with, so two roundtables from the same template look identical in
    // the sidebar. The first user message IS the topic — it takes over.
    mockAdapter('OK');
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'kant'], 'Philosophy Debate', 'philosophy-debate');
    renderChat(convId);

    const composer = screen.getByPlaceholderText(/ask your first question/i);
    fireEvent.change(composer, { target: { value: 'Does free will exist?' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(useConversationStore.getState().getConversation(convId)!.title).toBe('Does free will exist?');
    });
  });

  it('still takes the title over after the interface language changed', async () => {
    // The conversation was created while the UI was Chinese, so its title is
    // the Chinese template name; the interface is now English. Comparing the
    // title against the CURRENT language's template name silently disabled the
    // hand-over — the title is compared against the one stored at creation.
    mockAdapter('OK');
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'kant'], '哲学辩论', 'philosophy-debate');
    renderChat(convId);

    const composer = screen.getByPlaceholderText(/ask your first question/i);
    fireEvent.change(composer, { target: { value: 'Does free will exist?' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(useConversationStore.getState().getConversation(convId)!.title).toBe('Does free will exist?');
    });
  });

  it('leaves a title the user set by hand alone', async () => {
    // The first message must not overwrite a name the user chose themselves.
    mockAdapter('OK');
    const convId = useConversationStore
      .getState()
      .createConversation('roundtable', ['socrates', 'kant'], 'Philosophy', 'philosophy-debate');
    useConversationStore.getState().renameConversation(convId, 'My own name');
    renderChat(convId);

    const composer = screen.getByPlaceholderText(/ask your first question/i);
    fireEvent.change(composer, { target: { value: 'Does free will exist?' } });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));

    await waitFor(() => {
      expect(useConversationStore.getState().getConversation(convId)!.messages.length).toBeGreaterThan(0);
    });
    expect(useConversationStore.getState().getConversation(convId)!.title).toBe('My own name');
  });
});

describe('ChatView — roundtable recovery', () => {
  it.each([false, true])('retries a resumed moderator beneath a summary (all guests replaced: %s)', async replaced => {
    let requests = 0;
    mockAdapter('OK');
    vi.mocked(registry.getAdapter).mockReturnValue({
      ...registry.getAdapter('deepseek')!,
      async *chat() {
        if (++requests === 1) throw new Error('[503] upstream unavailable');
        yield 'Recovered synthesis';
      },
    });
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'kant']);
    store.addMessage(id, 'user', 'Topic', undefined);
    const selection = { speakers: ['socrates', 'kant'], question: 'Which test?' };
    for (const guest of selection.speakers) {
      const speech = store.addMessage(id, 'character', 'Statement by ' + guest, guest, undefined, selection);
      store.completeRoundSpeech(id, speech);
    }
    const partial = store.addMessage(id, 'character', 'Partial synthesis', '__moderator__');
    const summary = store.addMessage(id, 'character', 'Explicit summary', '__summarize__');
    if (replaced) {
      store.replacePanelist(id, 'socrates', 'munger');
      store.replacePanelist(id, 'kant', 'feynman');
    }
    renderChat(id);
    fireEvent.click(screen.getByRole('button', { name: 'Resume discussion' }));
    await screen.findByText(/upstream unavailable/i);
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    await waitFor(() => expect(store.getConversation(id)!.messages[3].content).toBe('Recovered synthesis'));
    expect(requests).toBe(2);
    expect(store.getConversation(id)!.messages.slice(3).map(m => m.id)).toEqual([partial, summary]);
  });

  it('retries the failed synthesis without deleting earlier rounds or repeating speakers', async () => {
    let requests = 0;
    mockAdapter('OK');
    const adapter = registry.getAdapter('deepseek')!;
    vi.mocked(registry.getAdapter).mockReturnValue({
      ...adapter,
      async *chat() {
        if (++requests === 3) throw new Error('[503] upstream unavailable');
        yield 'Reply ' + requests;
      },
    });
    const store = useConversationStore.getState();
    const id = store.createConversation('roundtable', ['socrates', 'kant']);
    store.addMessage(id, 'user', 'Topic', undefined);
    store.addMessage(id, 'character', 'Previous speech', 'socrates');
    store.addMessage(id, 'character', 'Previous response', 'kant');
    store.addMessage(id, 'character', 'Previous synthesis', '__moderator__');
    renderChat(id);

    fireEvent.click(screen.getByRole('button', { name: /Resume discussion/i }));
    await screen.findByText(/upstream unavailable/i);
    const failed = store.getConversation(id)!.messages;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(store.getConversation(id)!.messages[6].content).toBe('Reply 4'));
    const recovered = store.getConversation(id)!.messages;
    expect(requests).toBe(4);
    expect(recovered.slice(0, 6)).toEqual(failed.slice(0, 6));
    expect(recovered[6]).toMatchObject({ id: failed[6].id, characterId: '__moderator__' });
  });
});

describe('ChatView — sharing', () => {
  it('copies a long link when the relay returns no short link ID', async () => {
    vi.stubGlobal('crypto', webcrypto);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({})));
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const store = useConversationStore.getState();
      const id = store.createConversation('single', ['socrates']);
      store.addMessage(id, 'user', 'Share me', undefined);
      useSettingsStore.getState().setCorsProxy('https://relay-invalid.example');
      renderChat(id);
      fireEvent.click(screen.getByRole('button', { name: /share chat/i }));
      await screen.findByRole('button', { name: /copied/i });
      expect(writeText.mock.calls[0][0].split('#/shared/')[1]).toMatch(/^[\w-]+$/);
      expect(localStorage.getItem('legend-talk-short-links')).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('asks each relay for its own ID when the relay changes', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const fetchShortId = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: 'first-id' }))
      .mockResolvedValueOnce(Response.json({ id: 'second-id' }));
    vi.stubGlobal('fetch', fetchShortId);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      const store = useConversationStore.getState();
      const id = store.createConversation('single', ['socrates']);
      store.addMessage(id, 'user', 'Share me', undefined);
      useSettingsStore.getState().setCorsProxy('https://relay-a.example');
      renderChat(id);
      fireEvent.click(screen.getByRole('button', { name: /share chat/i }));
      const copied = await screen.findByRole('button', { name: /copied/i });
      act(() => { useSettingsStore.getState().setCorsProxy('https://relay-b.example'); });
      fireEvent.click(copied);
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
      expect(fetchShortId.mock.calls.map(([url]) => url)).toEqual([
        'https://relay-a.example/shorten', 'https://relay-b.example/shorten',
      ]);
      expect(writeText.mock.calls[1][0]).toMatch(/:second-id$/);
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
  it('says so when the link could not be copied', async () => {
    // The share flow tries a short link through the public relay first; keep
    // the test off the network so it falls straight through to the clipboard.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    try {
      const convId = useConversationStore
        .getState()
        .createConversation('single', ['socrates']);
      useConversationStore.getState().addMessage(convId, 'user', 'Hello', undefined);
      renderChat(convId);

      fireEvent.click(screen.getByRole('button', { name: /share chat/i }));

      await waitFor(() => {
        expect(writeText).toHaveBeenCalled();
      });
      await waitFor(() => {
        expect(screen.getByText(/copy failed/i)).not.toBeNull();
      });
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});
