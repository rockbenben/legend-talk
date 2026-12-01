import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { SharedView } from '../../src/pages/SharedView';
import i18n from '../../src/i18n';
import { compressToBase64 } from '../../src/utils/compress';

it('numbers a new opening after a chair intervention without a moderator synthesis', async () => {
  await i18n.changeLanguage('en');
  const data = await compressToBase64(JSON.stringify({
    characters: ['socrates', 'confucius'],
    messages: [
      { role: 'user', content: 'Topic' },
      { role: 'character', characterId: 'socrates', content: 'Opening speech' },
      { role: 'user', content: 'Chair intervention' },
      { role: 'character', characterId: '__focus__', content: 'Focus card' },
      { role: 'character', characterId: 'confucius', content: 'Speech after restart' },
    ],
  }));
  render(<MemoryRouter initialEntries={['/shared/' + data]}><Routes>
    <Route path="/shared/:data" element={<SharedView />} />
  </Routes></MemoryRouter>);

  const transcript = within(await screen.findByRole('article'));
  expect(transcript.getByRole('heading', { name: 'Round 1' })).toBeInTheDocument();
  expect(transcript.getByRole('heading', { name: 'Round 2' })).toBeInTheDocument();
});

it('clears a failed share when the route opens a valid transcript', async () => {
  await i18n.changeLanguage('en');
  const data = await compressToBase64(JSON.stringify({
    title: 'Valid transcript', characters: [], messages: [],
  }));
  function Page() {
    const navigate = useNavigate();
    return <><button onClick={() => navigate('/shared/' + data)}>Next share</button><SharedView /></>;
  }
  render(<MemoryRouter initialEntries={['/shared/bad-gzip']}><Routes>
    <Route path="/shared/:data" element={<Page />} />
  </Routes></MemoryRouter>);
  await screen.findByText(/^Error:/);
  fireEvent.click(screen.getByRole('button', { name: 'Next share' }));
  expect(await screen.findByText('Valid transcript')).not.toBeNull();
  expect(screen.queryByText(/^Error:/)).toBeNull();
});
