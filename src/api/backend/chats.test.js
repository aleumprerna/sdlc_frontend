import { getChatFileOriginal, publishChatFile, sendChatMessage } from './chats';
import { BASE_URL } from '../utils';

const originalFetch = global.fetch;
const originalProxySetting = process.env.REACT_APP_CHAT_USE_RUNS_PROXY;
const originalSkillSetting = process.env.REACT_APP_CHAT_RUN_SKILL;
beforeEach(() => {
  delete process.env.REACT_APP_CHAT_USE_RUNS_PROXY;
  delete process.env.REACT_APP_CHAT_RUN_SKILL;
  localStorage.setItem('access_token', 'file-token');
  global.fetch = jest.fn();
});
afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
  if (originalProxySetting === undefined) delete process.env.REACT_APP_CHAT_USE_RUNS_PROXY;
  else process.env.REACT_APP_CHAT_USE_RUNS_PROXY = originalProxySetting;
  if (originalSkillSetting === undefined) delete process.env.REACT_APP_CHAT_RUN_SKILL;
  else process.env.REACT_APP_CHAT_RUN_SKILL = originalSkillSetting;
});

test('starts a temporary run on the backend with the current project/chat and configured skill', async () => {
  fetch.mockResolvedValueOnce({ ok: true, status: 202, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ id: 'message-1', run_id: 'run-1' }) });
  const message = await sendChatMessage('chat-1', 'Create the register', 'request-1', { projectId: 'project-1' });
  expect(message.run_id).toBe('run-1');
  const [url, request] = fetch.mock.calls[0];
  expect(url).toBe(`${BASE_URL}/v1/runs`);
  expect(request.headers.authorization).toBe('Bearer file-token');
  expect(JSON.parse(request.body)).toEqual({
    request_id: 'request-1', project_id: 'project-1', chat_id: 'chat-1',
    message: 'Create the register', auto_approve: true,
    doc_filter: { project_id: 'project-1', chat_id: 'chat-1', doc_ids: null },
    skill: 'sow-stakeholder-register',
  });
});

test('supports changing the temporary skill and reverting to the regular message endpoint', async () => {
  fetch.mockResolvedValue({ ok: true, status: 204 });
  process.env.REACT_APP_CHAT_RUN_SKILL = 'sow-project-scope';
  await sendChatMessage('chat-1', 'Scope', 'request-1', { projectId: 'project-1' });
  expect(JSON.parse(fetch.mock.calls[0][1].body).skill).toBe('sow-project-scope');
  process.env.REACT_APP_CHAT_USE_RUNS_PROXY = 'false';
  await sendChatMessage('chat-1', 'Hello', 'request-2', { projectId: 'project-1' });
  expect(fetch).toHaveBeenLastCalledWith(`${BASE_URL}/api/v1/chats/chat-1/messages`, expect.objectContaining({
    method: 'POST', body: JSON.stringify({ content: 'Hello' }),
    headers: expect.objectContaining({ 'idempotency-key': 'request-2' }),
  }));
});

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
