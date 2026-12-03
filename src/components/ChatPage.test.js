import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BASE_URL } from '../api/utils';
import ChatPage from './ChatPage';

jest.mock('./Header', () => () => <header />);

const project = { id: 'project-123', name: 'Project' };
const chat = { id: 'chat-123', project_id: project.id, title: 'New chat' };
const projectApi = `${BASE_URL}/api/v1/projects/${project.id}`;
const uploadApi = `${projectApi}/document-uploads`;
const file = new File(['Notes'], 'Chat notes.txt', { type: 'text/plain' });
const originalFetch = global.fetch;
const originalShowModal = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;
const response = (data, status = 200) => ({
  ok: status < 400, status, headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(data),
});
let chatFiles;

beforeEach(() => {
  chatFiles = [];
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  localStorage.setItem('access_token', 'chat-token');
  global.fetch = jest.fn((url) => {
    if (url === projectApi) return Promise.resolve(response(project));
    if (url === `${BASE_URL}/api/v1/chats/${chat.id}`) return Promise.resolve(response(chat));
    if (url.includes('/messages?') || url.startsWith(`${uploadApi}?`)) return Promise.resolve(response([]));
    if (url.includes('/documents?scope=chat')) return Promise.resolve(response(chatFiles));
    if (url.includes('/versions?')) return Promise.resolve(response([{ version_id: 'version-1', ingestion_status: 'chunks_completed' }]));
    throw new Error(`Unexpected request: ${url}`);
  });
});

afterEach(() => {
  localStorage.clear();
  global.fetch = originalFetch;
  jest.useRealTimers();
  HTMLDialogElement.prototype.showModal = originalShowModal;
  HTMLDialogElement.prototype.close = originalClose;
});

async function openChat() {
  const view = render(
    <MemoryRouter initialEntries={[`/projects/${project.id}/chats/${chat.id}`]}>
      <Routes><Route path="/projects/:projectId/chats/:chatId" element={<ChatPage />} /></Routes>
    </MemoryRouter>
  );
  await screen.findByText('Ask a question about this project.');
  if (!chatFiles.length) await screen.findByText('No files in this chat.');
  return view;
}

test('uploads with chat scope, bearer authentication and the current chat ID, then refreshes files', async () => {
  let finishUpload;
  const initialFetch = fetch.getMockImplementation();
  fetch.mockImplementation((url, options) => url === uploadApi && options.method === 'POST'
    ? new Promise((resolve) => { finishUpload = resolve; })
    : initialFetch(url, options));
  await openChat();
  const composer = screen.getByRole('textbox', { name: 'Message' });
  fireEvent.change(composer, { target: { value: 'Summarize these notes' } });
  const input = screen.getByLabelText('Chat attachment');
  const openPicker = jest.spyOn(input, 'click');
  fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));
  expect(openPicker).toHaveBeenCalledTimes(1);
  fireEvent.change(input, { target: { files: [file] } });
  expect(screen.getByRole('status')).toHaveTextContent(`Uploading ${file.name}`);
  expect(screen.getByRole('button', { name: 'Attach file' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  const [, request] = fetch.mock.calls.find(([url, options]) => url === uploadApi && options.method === 'POST');
  expect(request.headers.authorization).toBe('Bearer chat-token');
  expect(request.headers['content-type']).toBeUndefined();
  expect(Array.from(request.body.keys())).toEqual(['file', 'title', 'scope', 'chat_id']);
  expect(request.body.get('file')).toBe(file);
  expect(request.body.get('scope')).toBe('chat');
  expect(request.body.get('chat_id')).toBe(chat.id);
  expect(request.body.get('title')).toBe(file.name);
  chatFiles = [{ id: 'file-1', chat_id: chat.id, state: 'active', title: file.name }];
  finishUpload(response({ id: 'upload-1' }, 201));
  const sidebar = within(screen.getByRole('complementary', { name: 'Chat and project files' }));
  expect(await sidebar.findByText(file.name)).toBeVisible();
  expect(screen.getByText(`Attached ${file.name}.`)).toBeVisible();
  expect(composer).toHaveValue('Summarize these notes');
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  expect(input.value).toBe('');
});

test('shows an upload error and allows selecting the same file again', async () => {
  const initialFetch = fetch.getMockImplementation();
  let attempts = 0;
  fetch.mockImplementation((url, options) => {
    if (url === uploadApi && options.method === 'POST') {
      attempts += 1;
      return Promise.resolve(attempts === 1 ? response({ detail: 'Upload rejected' }, 503) : response({}, 201));
    }
    return initialFetch(url, options);
  });
  await openChat();
  const input = screen.getByLabelText('Chat attachment');
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Upload rejected');
  expect(screen.getByRole('button', { name: 'Attach file' })).toBeEnabled();
  expect(fetch.mock.calls.filter(([url]) => url.includes('/documents?scope=chat'))).toHaveLength(1);
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(`Attached ${file.name}.`));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(attempts).toBe(2);
});

test('ignores picker cancellation and aborts an upload when leaving the chat', async () => {
  const initialFetch = fetch.getMockImplementation();
  let uploadSignal;
  let finishUpload;
  fetch.mockImplementation((url, options) => {
    if (url === uploadApi && options.method === 'POST') {
      uploadSignal = options.signal;
      return new Promise((resolve) => { finishUpload = resolve; });
    }
    return initialFetch(url, options);
  });
  const { unmount } = await openChat();
  const input = screen.getByLabelText('Chat attachment');
  fireEvent.change(input, { target: { files: [] } });
  expect(fetch.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
  fireEvent.change(input, { target: { files: [file] } });
  unmount();
  expect(uploadSignal.aborted).toBe(true);
  await act(async () => { finishUpload(response({}, 201)); });
  expect(fetch.mock.calls.filter(([url]) => url.includes('/documents?scope=chat'))).toHaveLength(1);
});

test('refreshes both file lists after publishing a chat file', async () => {
  const attachment = { id: 'doc-1', title: 'Published notes.pdf', chat_id: chat.id, scope: 'chat', source: 'uploaded', state: 'active' };
  chatFiles = [attachment];
  let published = false;
  const initialFetch = fetch.getMockImplementation();
  fetch.mockImplementation((url, options) => {
    if (url === `${projectApi}/documents/${attachment.id}/publish`) {
      published = true;
      chatFiles = [];
      return Promise.resolve(response({ ...attachment, scope: 'project', chat_id: null }));
    }
    if (url.startsWith(`${uploadApi}?`) && published) return Promise.resolve(response([{ doc_id: attachment.id, title: attachment.title }]));
    return initialFetch(url, options);
  });
  await openChat();
  fireEvent.click(await screen.findByRole('button', { name: 'Publish…' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish to project' }));
  expect(await screen.findByText('No files in this chat.')).toBeVisible();
  const projectFiles = within(screen.getByRole('heading', { name: 'Project documents' }).closest('section'));
  expect(await projectFiles.findByText(attachment.title)).toBeVisible();
  expect(screen.getByText(`Published ${attachment.title} to the project.`)).toBeVisible();
});

test('polls processing for a chat upload, starts chunks and stops when completed', async () => {
  const attachment = { id: 'doc-1', title: file.name, chat_id: chat.id, state: 'active', source: 'uploaded' };
  const versionApi = `${uploadApi}/${attachment.id}/versions`;
  const statusApi = `${versionApi}/version-1/prepare-markdown`;
  const chunksApi = `${versionApi}/version-1/chunks`;
  const statuses = ['markdown_queued', 'markdown_processing', 'markdown_completed', 'chunks_processing', 'chunks_completed'];
  const initialFetch = fetch.getMockImplementation();
  fetch.mockImplementation((url, options) => {
    if (url === uploadApi && options.method === 'POST') {
      chatFiles = [attachment];
      return Promise.resolve(response({ doc_id: attachment.id, version_id: 'version-1' }, 201));
    }
    if (url.startsWith(`${versionApi}?`)) return Promise.resolve(response([{ version_id: 'version-1' }]));
    if (url === statusApi) return Promise.resolve(response({ status: statuses.shift() }));
    if (url === chunksApi) return Promise.resolve(response({ status: 'chunks_queued' }, 202));
    return initialFetch(url, options);
  });
  const { unmount } = await openChat();
  jest.useFakeTimers();
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Chat attachment'), { target: { files: [file] } });
  });
  expect(screen.getByRole('status', { name: /Status for Chat notes.txt/ })).toHaveTextContent('Queued');
  for (let index = 0; index < 4; index += 1) {
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(screen.getByRole('status', { name: /Status for Chat notes.txt/ }))
      .toHaveTextContent(index === 3 ? 'Completed' : 'Processing');
  }
  const statusCalls = () => fetch.mock.calls.filter(([url]) => url === statusApi);
  expect(statusCalls()).toHaveLength(5);
  expect(fetch.mock.calls.filter(([url]) => url === chunksApi)).toHaveLength(1);
  expect(fetch.mock.calls.find(([url]) => url === chunksApi)[1]).toMatchObject({ method: 'POST' });
  for (const [, request] of statusCalls()) {
    expect(request.headers.authorization).toBe('Bearer chat-token');
  }
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(statusCalls()).toHaveLength(5);
  unmount();
});

test('retries a failed version lookup and aborts polling when leaving the chat', async () => {
  chatFiles = [{ id: 'doc-1', title: file.name, chat_id: chat.id, state: 'active' }];
  const versionApi = `${uploadApi}/doc-1/versions`;
  const initialFetch = fetch.getMockImplementation();
  let versionAttempts = 0;
  let statusSignal;
  fetch.mockImplementation((url, options) => {
    if (url.startsWith(`${versionApi}?`)) {
      versionAttempts += 1;
      return Promise.resolve(versionAttempts === 1 ? response({ detail: 'Version unavailable' }, 503)
        : response([{ version_id: 'version-1' }]));
    }
    if (url === `${versionApi}/version-1/prepare-markdown`) {
      statusSignal = options.signal;
      return new Promise(() => {});
    }
    return initialFetch(url, options);
  });
  const { unmount } = await openChat();
  expect(await screen.findByRole('alert')).toHaveTextContent('Version unavailable');
  fireEvent.click(screen.getByRole('button', { name: `Retry status for ${file.name}` }));
  await waitFor(() => expect(statusSignal).toBeDefined());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  unmount();
  expect(statusSignal.aborted).toBe(true);
});
