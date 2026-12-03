import { getDocumentChunks, getDocumentProcessingStatus, listProjectActivity, retryDocumentMarkdown, startDocumentChunks, updateProject, uploadProjectDocument } from './projects';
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

test('patches the encoded project endpoint with JSON and bearer authentication', async () => {
  const data = {
    name: 'Updated project', client_name: 'Client name', description: 'Updated description',
    project_context: 'Discovery context', status: 'in_review', start_date: '2026-12-03',
  };
  const controller = new AbortController();
  await updateProject('project/1', data, { signal: controller.signal });
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project%2F1`, expect.objectContaining({
    method: 'PATCH', signal: controller.signal, body: JSON.stringify(data),
    headers: expect.objectContaining({ authorization: 'Bearer upload-token', 'content-type': 'application/json' }),
  }));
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

test('reads processing status for the exact project/document/version with bearer authentication', async () => {
  const controller = new AbortController();
  await getDocumentProcessingStatus('project/1', 'doc/1', 'version/2', { signal: controller.signal });
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project%2F1/document-uploads/doc%2F1/versions/version%2F2/prepare-markdown`, expect.objectContaining({
    method: 'GET', signal: controller.signal,
    headers: expect.objectContaining({ authorization: 'Bearer upload-token' }),
  }));
});

test('starts chunks on the backend with bearer authentication and no body', async () => {
  const controller = new AbortController();
  await startDocumentChunks('project/1', 'doc/1', 'version/2', { signal: controller.signal });
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project%2F1/document-uploads/doc%2F1/versions/version%2F2/chunks`, expect.objectContaining({
    method: 'POST', signal: controller.signal, body: undefined,
    headers: { accept: 'application/json', authorization: 'Bearer upload-token' },
  }));
});

test('retries Markdown for the exact document version with an authenticated bodyless POST', async () => {
  const controller = new AbortController();
  await retryDocumentMarkdown('project/1', 'doc/1', 'version/2', { signal: controller.signal });
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project%2F1/document-uploads/doc%2F1/versions/version%2F2/prepare-markdown`, expect.objectContaining({
    method: 'POST', signal: controller.signal, body: undefined,
    headers: { accept: 'application/json', authorization: 'Bearer upload-token' },
  }));
});

test('reads completed chunks through the backend using the selected document version', async () => {
  await getDocumentChunks('project-1', 'document-1', 'version-2');
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project-1/document-uploads/document-1/versions/version-2/chunks`, expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer upload-token' }),
  }));
});

test('loads all activity pages and rejects malformed activity responses', async () => {
  const page = Array.from({ length: 100 }, (_, id) => ({ id, action: 'document.uploaded' }));
  const jsonResponse = (data) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(data) });
  fetch.mockResolvedValueOnce(jsonResponse(page)).mockResolvedValueOnce(jsonResponse([{ id: 100 }]))
    .mockResolvedValueOnce(jsonResponse({ unexpected: [] }));
  const events = await listProjectActivity('project-1');
  expect(events).toHaveLength(101);
  expect(fetch.mock.calls[1][0]).toBe(`${PROJECTS_ENDPOINT}/project-1/activity?limit=100&offset=100`);
  await expect(listProjectActivity('project-1')).rejects.toThrow('invalid activity list');
});
