import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from './App';
import { getCurrentUser, login } from './api/backend/auth';
import { BASE_URL } from './api/utils';

jest.mock('./api/backend/auth', () => ({
  ...jest.requireActual('./api/backend/auth'),
  login: jest.fn(),
  getCurrentUser: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  getCurrentUser.mockResolvedValue(null);
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

test.each(['/', '/login', '/unknown-page', '/home'])(
  'opens the login page from %s',
  (path) => {
    window.history.replaceState({}, '', path);
    render(<App />);

    expect(
      screen.getByRole('heading', { name: 'AI for SDLC' })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  }
);

test('opens Home after a successful dummy login', async () => {
  login.mockImplementationOnce(async () => {
    localStorage.setItem('access_token', 'demo-token');
    return { access_token: 'demo-token' };
  });
  window.history.replaceState({}, '', '/login');
  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Microsoft' }));

  expect(login).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('heading', { name: 'Projects' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/home');
});

test('shows a login error and allows another attempt', async () => {
  login.mockRejectedValueOnce(new Error('Invalid credentials'));
  window.history.replaceState({}, '', '/login');
  render(<App />);

  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Microsoft' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
  expect(screen.getByRole('button')).toBeEnabled();
  expect(window.location.pathname).toBe('/login');
});

test('disables the button while login is pending', async () => {
  let rejectLogin;
  login.mockImplementationOnce(() => new Promise((resolve, reject) => {
    rejectLogin = reject;
  }));
  window.history.replaceState({}, '', '/login');
  render(<App />);

  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button', { name: 'Signing in...' })).toBeDisabled();

  rejectLogin(new Error('Request failed'));
  await waitFor(() => expect(screen.getByRole('button')).toBeEnabled());
});

test('opens Home directly when an access token is saved', () => {
  localStorage.setItem('access_token', 'demo-token');
  window.history.replaceState({}, '', '/home');
  render(<App />);

  expect(screen.getByRole('heading', { name: 'Projects' })).toBeInTheDocument();
});

test('shows the signed-in profile and clears access when logging out', async () => {
  const originalFetch = global.fetch;
  const user = { name: 'Jordan Rivera', email: 'jordan.rivera@example.com' };
  getCurrentUser.mockImplementationOnce(jest.requireActual('./api/backend/auth').getCurrentUser);
  global.fetch = jest.fn((url) => {
    if (url.endsWith('/auth/logout')) return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify(url.endsWith('/auth/me') ? { user } : []),
    });
  });

  try {
    localStorage.setItem('access_token', 'demo-token');
    window.history.replaceState({}, '', '/home');
    const { unmount } = render(<App />);

    const avatar = screen.getByRole('button', { name: 'Account menu' });
    await waitFor(() => expect(avatar).toHaveTextContent('JR'));
    expect(fetch).toHaveBeenCalledWith(`${BASE_URL}/api/v1/auth/me`, expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));
    fireEvent.click(avatar);
    const logoutButton = screen.getByRole('button', { name: 'Log out' });
    expect(screen.getByText(user.name)).toBeVisible();
    expect(screen.getByText(user.email)).toBeVisible();
    fireEvent.keyDown(logoutButton, { key: 'Escape' });
    expect(avatar).toHaveFocus();
    expect(avatar).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(avatar);
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(fetch).toHaveBeenCalledWith(`${BASE_URL}/api/v1/auth/logout`, expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));
    expect(localStorage.getItem('access_token')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Sign in with Microsoft' })).toBeInTheDocument();

    unmount();
    window.history.replaceState({}, '', '/home');
    render(<App />);
    expect(window.location.pathname).toBe('/login');
  } finally {
    global.fetch = originalFetch;
  }
});

test('loads saved uploads and refreshes the list after posting a file with its filename as the title', async () => {
  jest.useFakeTimers();
  const originalFetch = global.fetch;
  const project = { id: 'project-123', name: 'Northwind rollout', status: 'discovery', start_date: '2026-10-20' };
  const file = new File(['Project notes'], 'Workshop notes.txt', { type: 'text/plain' });
  const savedUpload = {
    doc_id: 'saved-1', version_id: 'saved-v2', title: 'Saved notes.txt', source: 'uploaded', created_at: '2026-10-19T10:00:00Z', version_no: 2,
    ingestion_status: 'chunks_completed',
  };
  const newUpload = {
    doc_id: 'uploaded-1', version_id: 'uploaded-v1', title: file.name, source: 'uploaded', created_at: '2026-10-20T10:00:00Z', version_no: 1,
  };
  const response = (data, status = 200) => ({
    ok: true,
    status,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(data),
  });
  let uploaded = false;
  let chunkingStarted = false;
  global.fetch = jest.fn((url, options) => {
    if (url.endsWith('/prepare-markdown')) return Promise.resolve(response({ status: chunkingStarted ? 'chunks_completed' : 'markdown_completed' }));
    if (url.endsWith('/chunks') && options.method === 'POST') {
      chunkingStarted = true;
      return Promise.resolve(response({ status: 'chunks_queued' }, 202));
    }
    if (url.endsWith('/document-uploads') && options.method === 'POST') {
      uploaded = true;
      return Promise.resolve(response({ ...newUpload, state: 'active' }, 201));
    }
    if (url.includes('/document-uploads?')) return Promise.resolve(response(uploaded ? [newUpload, savedUpload] : [savedUpload]));
    if (url.endsWith(`/projects/${project.id}`)) return Promise.resolve(response(project));
    return Promise.resolve(response([project]));
  });

  try {
    localStorage.setItem('access_token', 'demo-token');
    window.history.replaceState({}, '', '/home');
    render(<App />);
    fireEvent.click(await screen.findByRole('link', { name: project.name }));

    expect(await screen.findByRole('heading', { name: project.name })).toBeInTheDocument();
    expect(window.location.pathname).toBe(`/projects/${project.id}`);
    const endpoint = `${BASE_URL}/api/v1/projects/${project.id}`;
    expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));
    expect(await screen.findByRole('rowheader', { name: savedUpload.title })).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();
    const listUrl = `${endpoint}/document-uploads?limit=100&offset=0`;
    const listRequest = expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    });
    expect(fetch).toHaveBeenNthCalledWith(3, listUrl, listRequest);
    const savedRow = screen.getByRole('rowheader', { name: savedUpload.title }).closest('tr');
    expect(await within(savedRow).findByText('Completed')).toBeVisible();
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/prepare-markdown'))).toBe(false);

    const input = screen.getByLabelText('Project document files');
    const openPicker = jest.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Browse files' }));
    expect(openPicker).toHaveBeenCalledTimes(1);
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByRole('rowheader', { name: file.name })).toBeInTheDocument();
    const [url, request] = fetch.mock.calls.find(([requestUrl, options]) => requestUrl === `${endpoint}/document-uploads` && options.method === 'POST');
    expect(url).toBe(`${endpoint}/document-uploads`);
    expect(request.method).toBe('POST');
    expect(request.headers.authorization).toBe('Bearer demo-token');
    expect(request.headers['content-type']).toBeUndefined();
    expect(request.body.get('file')).toBe(file);
    expect(request.body.get('title')).toBe(file.name);
    expect(request.body.get('scope')).toBe('project');
    expect(request.body.has('chat_id')).toBe(false);
    expect(request.body.has('doc_id')).toBe(false);
    await waitFor(() => expect(fetch.mock.calls.filter(([requestUrl]) => requestUrl === listUrl)).toHaveLength(2));
    const uploadedRow = screen.getByRole('rowheader', { name: file.name }).closest('tr');
    expect(await within(uploadedRow).findByText('Processing')).toBeVisible();
    expect(within(uploadedRow).queryByRole('button', { name: /Check status/ })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${endpoint}/document-uploads/${newUpload.doc_id}/versions/${newUpload.version_id}/prepare-markdown`, expect.objectContaining({
      method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/prepare-markdown'))).toHaveLength(1);
    expect(fetch).toHaveBeenCalledWith(`${endpoint}/document-uploads/${newUpload.doc_id}/versions/${newUpload.version_id}/chunks`, expect.objectContaining({ method: 'POST', body: undefined }));
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(await within(uploadedRow).findByText('Completed')).toBeVisible();
    expect(within(uploadedRow).queryByRole('button', { name: /View chunks/ })).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([requestUrl, options]) => requestUrl.endsWith('/chunks') && options.method === 'GET')).toBe(false);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/prepare-markdown'))).toHaveLength(2);
    expect(screen.getAllByRole('rowheader', { name: file.name })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: `Actions for ${file.name}` }));
    expect(screen.getByRole('button', { name: 'Download original' })).toBeVisible();
  } finally {
    global.fetch = originalFetch;
    jest.useRealTimers();
  }
});

test('saves a selected status with PUT and restores the saved status if a later update fails', async () => {
  const originalFetch = global.fetch;
  const project = { id: 'project-123', name: 'Northwind rollout', status: 'discovery' };
  const response = (data, status = 200) => ({
    ok: status < 400,
    status,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(data),
  });
  let confirmStatus;
  global.fetch = jest.fn()
    .mockResolvedValueOnce(response(project))
    .mockResolvedValueOnce(response([]))
    .mockImplementationOnce(() => new Promise((resolve) => { confirmStatus = resolve; }))
    .mockResolvedValueOnce(response({ detail: 'Status update rejected' }, 409));

  try {
    localStorage.setItem('access_token', 'demo-token');
    window.history.replaceState({}, '', `/projects/${project.id}`);
    render(<App />);

    const select = await screen.findByRole('combobox', { name: 'Project status' });
    expect(select).toHaveValue('discovery');
    fireEvent.change(select, { target: { value: 'in_review' } });
    expect(select).toBeDisabled();
    expect(fetch).toHaveBeenLastCalledWith(`${BASE_URL}/api/v1/projects/${project.id}/status`, expect.objectContaining({
      method: 'PUT',
      headers: expect.objectContaining({ authorization: 'Bearer demo-token', 'content-type': 'application/json' }),
      body: JSON.stringify({ status: 'in_review' }),
    }));
    confirmStatus(response({ ...project, status: 'in_review' }));
    await waitFor(() => expect(select).toBeEnabled());
    expect(select).toHaveValue('in_review');

    fireEvent.change(select, { target: { value: 'signed_off' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Status update rejected');
    expect(select).toBeEnabled();
    expect(select).toHaveValue('in_review');
  } finally {
    global.fetch = originalFetch;
  }
});

test('sends through the messages API, handles its run, restores history and keeps project documents', async () => {
  const originalFetch = global.fetch;
  const originalCrypto = global.crypto;
  const requestId = '10000000-0000-4000-8000-000000000001';
  const project = { id: 'project-123', name: 'Northwind rollout', status: 'discovery' };
  const endpoint = `${BASE_URL}/api/v1/projects/${project.id}/chats`;
  const savedChat = { id: 'chat-1', project_id: project.id, title: 'New chat', updated_at: '2026-11-26T08:00:00Z' };
  const legacyChat = { ...savedChat, id: 'legacy-chat', title: 'Postman chat' };
  const chatApi = `${BASE_URL}/api/v1/chats/${savedChat.id}`;
  const docsApi = `${BASE_URL}/api/v1/projects/${project.id}/document-uploads`;
  const userMessage = { id: 'message-1', role: 'user', content: 'What is the project scope?', run_id: 'run-1' };
  const assistantMessage = { id: 'message-2', role: 'assistant', content: 'The project covers service management.', status: 'complete' };
  const savedReply = { ...assistantMessage, content: '## Project scope\n\nThe project covers service management and discovery.' };
  let created = false;
  let sends = 0;
  let runChecks = 0;
  function response(data, status = 200) {
    return { ok: status < 400, status, headers: { get: () => 'application/json' }, text: async () => JSON.stringify(data) };
  }
  let finishCreate;
  global.crypto = { randomUUID: () => requestId };
  global.fetch = jest.fn((url, { method, body }) => {
    if (method === 'POST' && url === endpoint) return new Promise((resolve) => { finishCreate = resolve; });
    if (url.startsWith(`${endpoint}?`)) return Promise.resolve(response(created ? [savedChat, legacyChat] : []));
    if (url.endsWith(`/projects/${project.id}`)) return Promise.resolve(response(project));
    if (url === chatApi && method === 'PATCH') {
      savedChat.title = JSON.parse(body).title;
      return Promise.resolve(response(savedChat));
    }
    if (url === chatApi) return Promise.resolve(response(savedChat));
    if (url.endsWith('/chats/legacy-chat')) return Promise.resolve(response(legacyChat));
    if (url === `${chatApi}/messages` && method === 'POST') {
      sends += 1;
      return Promise.resolve(sends === 1
        ? response({ error: { message: 'AI service could not start the run.' } }, 502)
        : response(userMessage, 201));
    }
    if (url.startsWith(`${chatApi}/messages?`)) return Promise.resolve(response(runChecks >= 2 ? [userMessage, savedReply] : []));
    if (url === `${chatApi}/runs/run-1`) {
      runChecks += 1;
      return Promise.resolve(response(runChecks === 1
        ? { run_id: 'run-1', status: 'queued' }
        : { run_id: 'run-1', status: 'completed', assistant_message: assistantMessage }));
    }
    if (url.startsWith(`${docsApi}?`) && created) {
      return Promise.resolve(response([
        { doc_id: 'project-doc-1', title: 'Project scope.pdf', created_at: savedChat.updated_at, version_no: 1 },
        { doc_id: 'project-doc-2', title: 'Workshop notes.docx', created_at: savedChat.updated_at, version_no: 1 },
      ]));
    }
    if (url.includes('/documents?scope=chat')) {
      return Promise.resolve(response([
        { id: 'chat-file-1', chat_id: savedChat.id, state: 'active', title: 'Chat notes.txt', version_id: 'chat-version-1', ingestion_status: 'chunks_completed' },
        { id: 'chat-file-2', chat_id: 'other-chat', state: 'active', title: 'Other chat notes.txt' },
      ]));
    }
    return Promise.resolve(response([]));
  });

  try {
    localStorage.setItem('access_token', 'demo-token');
    window.history.replaceState({}, '', `/projects/${project.id}`);
    render(<App />);

    const documents = await screen.findByRole('tab', { name: 'Documents' });
    expect(documents).toHaveAttribute('aria-selected', 'true');
    expect(fetch.mock.calls.some(([url]) => url.startsWith(endpoint))).toBe(false);
    fireEvent.keyDown(documents, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Chats' })).toHaveFocus();
    expect(await screen.findByText(/No chats yet/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${endpoint}?limit=100&offset=0`, expect.objectContaining({
      method: 'GET',
      headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));

    fireEvent.click(screen.getByRole('button', { name: '+ New chat' }));
    expect(screen.getByRole('button', { name: 'Creating chat…' })).toBeDisabled();
    expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ title: 'New chat' }),
      headers: expect.objectContaining({ 'content-type': 'application/json', authorization: 'Bearer demo-token' }),
    }));
    created = true;
    finishCreate(response(savedChat, 201));
    expect(await screen.findByRole('heading', { name: 'New chat' })).toBeVisible();
    expect(window.location.pathname).toBe(`/projects/${project.id}/chats/${savedChat.id}`);
    const sidebar = within(screen.getByRole('complementary', { name: 'Chat and project files' }));
    expect(await sidebar.findByText('Project scope.pdf')).toBeVisible();
    expect(sidebar.getByText('Workshop notes.docx')).toBeVisible();
    expect(await sidebar.findByText('Chat notes.txt')).toBeVisible();
    expect(sidebar.queryByText('Other chat notes.txt')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${docsApi}?limit=100&offset=0`, expect.objectContaining({ method: 'GET' }));

    await screen.findByText('Ask a question about this project.');
    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: userMessage.content } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('AI service could not start the run.');
    expect(composer).toHaveValue(userMessage.content);
    expect(screen.getByRole('heading', { name: 'New chat' })).toBeVisible();
    expect(fetch.mock.calls.some(([url, request]) => url === chatApi && request.method === 'PATCH')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('heading', { name: userMessage.content })).toBeVisible();
    expect(fetch).toHaveBeenCalledWith(chatApi, expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ title: userMessage.content }),
      headers: expect.objectContaining({ authorization: 'Bearer demo-token' }),
    }));
    expect(await screen.findByText('Waiting for a reply…')).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Project scope', level: 2 }, { timeout: 4000 })).toBeVisible();
    expect(within(screen.getByRole('log', { name: 'Chat messages' })).getAllByText(userMessage.content)).toHaveLength(1);
    const messagePosts = fetch.mock.calls.filter(([url, options]) => url === `${chatApi}/messages` && options.method === 'POST');
    expect(messagePosts).toHaveLength(2);
    for (const [, request] of messagePosts) {
      expect(JSON.parse(request.body)).toEqual({ content: userMessage.content });
      expect(request.headers['idempotency-key']).toBe(requestId);
      expect(request.headers.authorization).toBe('Bearer demo-token');
    }
    expect(fetch.mock.calls.some(([url]) => url === `${BASE_URL}/v1/runs`)).toBe(false);
    expect(runChecks).toBe(2);

    fireEvent.click(screen.getByRole('link', { name: /Northwind rollout \/ Chats/ }));
    expect(await screen.findByRole('link', { name: userMessage.content })).toBeVisible();
    expect(screen.queryByRole('link', { name: legacyChat.title })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New chat' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Chats' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('link', { name: userMessage.content }));
    expect(await screen.findByRole('heading', { name: userMessage.content })).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Project scope', level: 2 })).toBeVisible();
    expect(fetch.mock.calls.some(([url]) => url === `${BASE_URL}/v1/runs`)).toBe(false);
    expect(fetch.mock.calls.filter(([url, request]) => url === chatApi && request.method === 'PATCH')).toHaveLength(1);
  } finally {
    global.fetch = originalFetch;
    global.crypto = originalCrypto;
  }
});
