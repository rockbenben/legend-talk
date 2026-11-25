import { render, screen, fireEvent } from '@testing-library/react';
import { App as AntApp } from 'antd';
import { CharacterPicker } from '../../src/components/CharacterPicker';
import i18n from '../../src/i18n';

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('en');
});

function renderPicker(onSelect = vi.fn(), onClose = vi.fn()) {
  render(
    <AntApp>
      <CharacterPicker onSelect={onSelect} onClose={onClose} />
    </AntApp>,
  );
  return { onSelect, onClose };
}

describe('CharacterPicker', () => {
  it('offers every candidate as a real button, not a div with a click handler', () => {
    renderPicker();
    // A div with onClick is unreachable by keyboard and unannounced by screen
    // readers — the picker is the only way to seat a panelist mid-roundtable.
    const socrates = screen.getByRole('button', { name: /socrates/i });
    expect(socrates.tagName).toBe('BUTTON');
    expect(socrates).toHaveProperty('tabIndex', 0);
  });

  it('selects a candidate on click and closes', () => {
    const { onSelect, onClose } = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: /socrates/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe('socrates');
    expect(onClose).toHaveBeenCalled();
  });

  it('waits for IME confirmation before adding a custom participant with Enter', () => {
    const { onSelect } = renderPicker();
    const search = screen.getByRole('textbox', { name: i18n.t('home.search') });
    fireEvent.change(search, { target: { value: '新测试角色' } });
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    fireEvent.keyUp(search, { key: 'Enter' });
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
    fireEvent.keyUp(search, { key: 'Enter' });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'Enter', keyCode: 13 });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('hides characters that are already at the table', () => {
    render(
      <AntApp>
        <CharacterPicker onSelect={vi.fn()} onClose={vi.fn()} excludeIds={['socrates']} />
      </AntApp>,
    );
    expect(screen.queryByRole('button', { name: /socrates/i })).toBeNull();
    expect(screen.getByRole('button', { name: /confucius/i })).not.toBeNull();
  });
});
