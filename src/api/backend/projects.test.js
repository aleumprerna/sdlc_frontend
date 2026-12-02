import { uploadProjectDocument } from './projects';
import { PROJECTS_ENDPOINT } from '../utils';

const originalFetch = global.fetch;
const file = new File(['Notes'], 'Notes.txt', { type: 'text/plain' });

beforeEach(() => {
  localStorage.setItem('access_token', 'upload-token');
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 204 });
});

afterEach(() => {
  localStorage.clear();
  global.fetch = originalFetch;
});

test('defaults new versions to project scope and preserves the document ID', async () => {
  await uploadProjectDocument('project-1', file, { docId: 'document-1' });
  const [url, request] = fetch.mock.calls[0];
  expect(url).toBe(`${PROJECTS_ENDPOINT}/project-1/document-uploads`);
  expect(request.body.get('scope')).toBe('project');
  expect(request.body.get('doc_id')).toBe('document-1');
  expect(request.body.has('chat_id')).toBe(false);
});

test('supports an optional custom title for chat attachments', async () => {
  await uploadProjectDocument('project-1', file, { scope: 'chat', chatId: 'chat-1', title: 'Chat attachment' });
  expect(fetch.mock.calls[0][1].body.get('title')).toBe('Chat attachment');
});

test('rejects missing chat IDs and unsupported scopes before making a request', () => {
  expect(() => uploadProjectDocument('project-1', file, { scope: 'chat' })).toThrow('A chat ID is required');
  expect(() => uploadProjectDocument('project-1', file, { scope: 'invalid' })).toThrow('Upload scope must be project or chat');
  expect(fetch).not.toHaveBeenCalled();
});
