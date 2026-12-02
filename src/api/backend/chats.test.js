import { getChatFileOriginal, publishChatFile } from './chats';
import { BASE_URL } from '../utils';

const originalFetch = global.fetch;
beforeEach(() => {
  localStorage.setItem('access_token', 'file-token');
  global.fetch = jest.fn();
});
afterEach(() => { global.fetch = originalFetch; localStorage.clear(); });

test('resolves a chat file version and retrieves its original with bearer authentication', async () => {
  const version = { doc_id: 'doc-1', version_id: 'version-1', file_name: 'Notes.pdf' };
  const blob = new Blob(['PDF']);
  fetch.mockResolvedValueOnce({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify([version]) })
    .mockResolvedValueOnce({ ok: true, status: 200, blob: async () => blob });
  expect(await getChatFileOriginal('project-1', { id: 'doc-1' })).toEqual({ blob, version });
  expect(fetch).toHaveBeenLastCalledWith(`${BASE_URL}/api/v1/projects/project-1/document-uploads/doc-1/versions/version-1/original`, expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer file-token' }),
  }));
});

test('publishes through the project document endpoint using the bearer token', async () => {
  fetch.mockResolvedValueOnce({ ok: true, status: 204 });
  await publishChatFile('project-1', 'doc-1');
  expect(fetch).toHaveBeenCalledWith(`${BASE_URL}/api/v1/projects/project-1/documents/doc-1/publish`, expect.objectContaining({
    method: 'POST', body: '{}', headers: expect.objectContaining({ authorization: 'Bearer file-token' }),
  }));
});
