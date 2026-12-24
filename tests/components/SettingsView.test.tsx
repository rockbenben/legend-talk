import { webcrypto } from 'node:crypto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { SettingsView } from '../../src/components/SettingsView';
import i18n from '../../src/i18n';
import { useSettingsStore } from '../../src/stores/settings';
import { compressToBase64 } from '../../src/utils/compress';
import { encrypt } from '../../src/utils/crypto';
import { resolveProvider } from '../../src/utils/prompt';
import { decodeSettingsSync, encodeSettingsSync, prepareSettingsImport } from '../../src/utils/settingsSync';

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  useSettingsStore.setState({ ...useSettingsStore.getInitialState(), language: 'en' });
  await i18n.changeLanguage('en');
});

afterEach(() => vi.restoreAllMocks());

it('keeps the connection error beside the test and clears it when the key changes', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(
    JSON.stringify({ error: { message: 'Rejected test key' } }),
    { status: 401, headers: { 'Content-Type': 'application/json' } },
  ));
  vi.stubGlobal('fetch', fetch);
  render(<MemoryRouter><AntApp><SettingsView /></AntApp></MemoryRouter>);

  const key = screen.getByLabelText('API Key');
  const test = screen.getByRole('button', { name: i18n.t('settings.testConnection') });
  expect(test.hasAttribute('disabled')).toBe(true);
  fireEvent.change(key, { target: { value: 'first-key' } });
  fireEvent.click(test);

  const error = await screen.findByText(/\[401\].*Rejected test key/);
  expect(error.closest('[role="status"]')).not.toBeNull();
  fireEvent.change(key, { target: { value: 'new-key' } });
  expect(screen.queryByText(/Rejected test key/)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('links to provider resources beside the provider and key labels', () => {
  useSettingsStore.getState().setDefaultProvider('deepseek');
  render(<MemoryRouter><AntApp><SettingsView /></AntApp></MemoryRouter>);

  const endpoint = screen.getByLabelText(i18n.t('settings.endpoint'));
  const docs = screen.getByRole('link', { name: i18n.t('settings.docs') });
  expect(docs.getAttribute('href')).toBe('https://api-docs.deepseek.com/');
  const provider = screen.getByLabelText(i18n.t('settings.provider'));
  expect(docs.closest('.ant-form-item-label')).toBe(provider.closest('.ant-form-item')?.querySelector('.ant-form-item-label'));
  const keyLink = screen.getByRole('link', { name: i18n.t('settings.getKey') });
  expect(keyLink.getAttribute('href')).toBe('https://platform.deepseek.com/api_keys');
  expect(keyLink.closest('.ant-form-item-label')).toBe(screen.getByLabelText('API Key').closest('.ant-form-item')?.querySelector('.ant-form-item-label'));

  fireEvent.change(endpoint, { target: { value: 'https://gateway.example/v1' } });
  expect(screen.queryByRole('link', { name: i18n.t('settings.docs') })).toBeNull();
  expect(screen.queryByRole('link', { name: i18n.t('settings.getKey') })).toBeNull();
});

it('keeps advanced settings open while replacing a provider endpoint', () => {
  const settings = useSettingsStore.getState();
  settings.setProviderBaseUrl('deepseek', 'https://old.example/v1');
  settings.setCorsEnabled('deepseek', false);
  render(<MemoryRouter><AntApp><SettingsView /></AntApp></MemoryRouter>);

  const endpoint = screen.getByLabelText(i18n.t('settings.endpoint'));
  const disclosure = endpoint.closest('details');
  expect(disclosure?.open).toBe(true);
  fireEvent.change(endpoint, { target: { value: '' } });
  expect(disclosure?.open).toBe(true);
  fireEvent.change(endpoint, { target: { value: 'https://new.example/v1' } });
  expect(useSettingsStore.getState().baseUrlByProvider.deepseek).toBe('https://new.example/v1');
});

async function openLegacyLink(password: string | null, baseUrlByProvider: Partial<Record<string, string>>) {
  vi.spyOn(window, 'prompt').mockReturnValue(password);
  const config = await compressToBase64(JSON.stringify({
    defaultProvider: 'bailian', defaultModel: 'imported-model', baseUrlByProvider, corsEnabled: {},
    _encrypted: await encrypt(JSON.stringify({ bailian: 'test-key' }), 'test-password'),
  }));
  render(<MemoryRouter initialEntries={['/settings?config=' + config]}><AntApp><SettingsView /></AntApp></MemoryRouter>);
}

describe('settings synchronization', () => {
  it.each([{}, { bailian: '' }])('previews and commits the official destination for an imported key (%j)', async urls => {
    useSettingsStore.getState().setProviderBaseUrl('bailian', 'https://old-gateway.example/v1');
    useSettingsStore.getState().setCorsEnabled('bailian', true);
    await openLegacyLink('test-password', urls);
    const confirm = await screen.findByRole('button', { name: 'OK' }, { timeout: 5000 });
    expect(screen.getByText(/bailian: https:\/\/dashscope/)).not.toBeNull();
    expect(useSettingsStore.getState().apiKeys.bailian).toBeUndefined();
    fireEvent.click(confirm);
    await waitFor(() => expect(resolveProvider()?.apiKey).toBe('test-key'));
    expect(resolveProvider()?.adapter.baseUrl).toMatch(/^https:\/\/dashscope/);
    expect(resolveProvider()?.corsProxy).toBeUndefined();
  });

  it.each(['wrong-password', null])('leaves the entire local state intact when decryption does not complete (%s)', async password => {
    const previous = useSettingsStore.getState();
    await openLegacyLink(password, { bailian: 'https://gateway.example/v1' });
    await waitFor(() => expect(window.prompt).toHaveBeenCalled());
    if (password) await screen.findByText(i18n.t('chat.importError'), {}, { timeout: 5000 });
    expect(useSettingsStore.getState()).toBe(previous);
  });

  it('protects private endpoint addresses along with keys and can restore the matching pair', async () => {
    const initial = useSettingsStore.getState();
    const privateUrl = 'https://gateway.example/secret-path?token=test-token';
    const source = { ...initial, defaultProvider: 'bailian', apiKeys: { bailian: 'private-key' }, baseUrlByProvider: { bailian: privateUrl } };
    const noPassword = await encodeSettingsSync(source, '');
    expect(JSON.stringify(noPassword)).not.toMatch(/secret-path|test-token|private-key/);
    const encoded = await encodeSettingsSync(source, 'test-password');
    expect(JSON.stringify(encoded)).not.toMatch(/secret-path|test-token|private-key/);
    const decoded = await decodeSettingsSync({
      ...encoded, corsEnabled: { bailian: true }, corsProxy: 'https://unrelated-relay.example',
      baseUrlByProvider: { bailian: 'https://unrelated-gateway.example/v1' },
    }, 'test-password');
    const { next, routes } = prepareSettingsImport(decoded.config, decoded.keys, initial);
    expect(next.apiKeys.bailian).toBe('private-key');
    expect(routes.find(route => route.id === 'bailian')?.endpoint).toBe(privateUrl);
    expect(routes.find(route => route.id === 'bailian')?.proxy).toBeUndefined();
  });

  it('rejects a credential with an invalid destination before applying any fields', () => {
    const current = useSettingsStore.getState();
    expect(() => prepareSettingsImport({
      defaultProvider: 'bailian', baseUrlByProvider: { bailian: '/relative' }, corsEnabled: {},
    }, { bailian: 'test-key' }, current)).toThrow();
    expect(useSettingsStore.getState()).toBe(current);
  });
});
