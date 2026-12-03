import { answerChatRun, getChatFileOriginal, getChatRun, listChatMessages, publishChatFile, sendChatMessage } from './chats';
import { BASE_URL } from '../utils';

const originalFetch = global.fetch;
const originalSkillSetting = process.env.REACT_APP_CHAT_RUN_SKILL;
beforeEach(() => {
  delete process.env.REACT_APP_CHAT_RUN_SKILL;
  localStorage.setItem('access_token', 'file-token');
  global.fetch = jest.fn();
});
afterEach(() => {
  global.fetch = originalFetch;
  localStorage.clear();
  if (originalSkillSetting === undefined) delete process.env.REACT_APP_CHAT_RUN_SKILL;
  else process.env.REACT_APP_CHAT_RUN_SKILL = originalSkillSetting;
});

test('starts a run on the backend with the current project/chat and configured skill', async () => {
  fetch.mockResolvedValueOnce({ ok: true, status: 202, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ run_id: 'run-1' }) });
  await expect(sendChatMessage('chat-1', 'Create the register', 'request-1', { projectId: 'project-1' })).resolves.toEqual({ run_id: 'run-1' });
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

test('supports changing the run skill', async () => {
  fetch.mockResolvedValue({ ok: true, status: 202, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ run_id: 'run-1' }) });
  process.env.REACT_APP_CHAT_RUN_SKILL = 'sow-project-scope';
  await sendChatMessage('chat-1', 'Scope', 'request-1', { projectId: 'project-1' });
  expect(JSON.parse(fetch.mock.calls[0][1].body).skill).toBe('sow-project-scope');
});

test('requires the project context before sending a run', () => {
  expect(() => sendChatMessage('chat-1', 'Hello', 'request-1')).toThrow('A project ID is required');
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  [' https://backend.example/ ', 'https://backend.example'],
  ['', 'https://localhost:8005'],
])('uses the configured backend URL %p for authenticated requests', async (configured, expected) => {
  const originalBaseUrl = process.env.REACT_APP_API_BASE_URL;
  process.env.REACT_APP_API_BASE_URL = configured;
  try {
    let configuredApi;
    jest.isolateModules(() => { configuredApi = require('../utils'); });
    fetch.mockResolvedValueOnce({ ok: true, status: 202, headers: { get: () => 'application/json' }, text: async () => JSON.stringify({ run_id: 'run-1' }) });
    await configuredApi.postApi('/v1/runs', { message: 'Hello' });
    expect(fetch).toHaveBeenCalledWith(`${expected}/v1/runs`, expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer file-token' }),
    }));
    await expect(configuredApi.getApi('https://ai.example/v1/runs')).rejects.toThrow(TypeError);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    if (originalBaseUrl === undefined) delete process.env.REACT_APP_API_BASE_URL;
    else process.env.REACT_APP_API_BASE_URL = originalBaseUrl;
  }
});

test('loads history, polls runs and submits pending input through the authenticated backend', async () => {
  const input = { input_id: 'input-1', question_id: 'question-1', plan_version: 1, type: 'answer', text: 'Project sponsor' };
  fetch.mockResolvedValue({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => '[]' });
  await listChatMessages('chat/1');
  await getChatRun('chat/1', 'run/1');
  await answerChatRun('chat/1', 'run/1', input);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${BASE_URL}/api/v1/chats/chat%2F1/messages?limit=100&offset=0`,
    `${BASE_URL}/api/v1/chats/chat%2F1/runs/run%2F1`,
    `${BASE_URL}/api/v1/chats/chat%2F1/runs/run%2F1/input`,
  ]);
  for (const [, request] of fetch.mock.calls) expect(request.headers.authorization).toBe('Bearer file-token');
  expect(fetch.mock.calls[2][1]).toMatchObject({ method: 'POST', body: JSON.stringify(input) });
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
