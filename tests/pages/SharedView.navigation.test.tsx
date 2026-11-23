import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { SharedView } from '../../src/pages/SharedView';
import i18n from '../../src/i18n';
import { compressToBase64 } from '../../src/utils/compress';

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
