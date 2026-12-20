import { App as AntApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { ParticipantsBar } from '../../src/components/ParticipantsBar';
import { presetCharacters } from '../../src/characters/presets';

it('returns Escape focus to the same guest without submitting the draft question', async () => {
  await i18n.changeLanguage('en');
  const ids = ['socrates', 'munger'];
  const onCallOn = vi.fn();
  render(<MemoryRouter><AntApp>
    <ParticipantsBar
      characters={presetCharacters.filter(character => ids.includes(character.id))}
      conversationCharIds={ids}
      isMulti
      isGenerating={false}
      currentSpeaker={null}
      onCallOn={onCallOn}
      onAdd={vi.fn()}
      onRemove={vi.fn()}
    />
  </AntApp></MemoryRouter>);

  const invite = screen.getByRole('button', { name: 'Ask Charlie Munger' });
  invite.focus();
  fireEvent.click(invite);
  const input = await screen.findByRole('textbox', { name: i18n.t('roundtable.guestQuestion') });
  await waitFor(() => expect(input).toHaveFocus());
  fireEvent.change(input, { target: { value: 'Which assumption would change your conclusion?' } });
  fireEvent.keyDown(input, { key: 'Escape' });

  expect(invite).toHaveFocus();
  expect(invite).toHaveAttribute('aria-expanded', 'false');
  expect(onCallOn).not.toHaveBeenCalled();
});
