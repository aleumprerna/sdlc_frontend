import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import { getCurrentUser } from '../api/backend/auth';
import { BASE_URL } from '../api/utils';

jest.mock('../api/backend/auth', () => ({
  ...jest.requireActual('../api/backend/auth'),
  getCurrentUser: jest.fn().mockResolvedValue(null),
}));

const project = { id: 'project-123', name: 'Northwind rollout', status: 'discovery' };
const upload = {
  id: 'index-1', doc_id: 'document-1', version_id: 'version-3', version_no: 3,
  title: 'Project scope.pdf', file_type: 'pdf', created_at: '2026-11-30T10:00:00Z',
};
const versionsUrl = `${BASE_URL}/api/v1/documents/${upload.doc_id}/versions`;
const response = (data, status = 200) => ({
  ok: status < 400, status, headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(data),
});
const originalFetch = global.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalShowModal = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;

beforeEach(() => {
  getCurrentUser.mockResolvedValue(null);
  localStorage.setItem('access_token', 'version-token');
  window.history.replaceState({}, '', `/projects/${project.id}`);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  URL.createObjectURL = jest.fn(() => 'blob:original');
  URL.revokeObjectURL = jest.fn();
  global.fetch = jest.fn((url) => {
    if (url.endsWith(`/projects/${project.id}`)) return Promise.resolve(response(project));
    if (url.includes('/document-uploads?')) return Promise.resolve(response([upload]));
    if (url.endsWith('/prepare-markdown')) return Promise.resolve(response({ status: 'markdown_completed' }));
    throw new Error(`Unexpected request: ${url}`);
  });
});

afterEach(() => {
  localStorage.clear();
  global.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  HTMLDialogElement.prototype.showModal = originalShowModal;
  HTMLDialogElement.prototype.close = originalClose;
});

async function openHistory() {
  render(<App />);
  const trigger = await screen.findByRole('button', { name: `Version history for ${upload.title}` });
  expect(fetch.mock.calls.some(([url]) => url === versionsUrl)).toBe(false);
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

test('fetches all versions on demand with the bearer token and opens the selected older PDF', async () => {
  const initialFetch = fetch.getMockImplementation();
  let finishVersions;
  global.fetch.mockImplementation((url, options) => {
    if (url === versionsUrl) return new Promise((resolve) => { finishVersions = resolve; });
    if (url.endsWith('/versions/version-1/original')) {
      return Promise.resolve({ ok: true, status: 200, blob: async () => new Blob(['PDF'], { type: 'application/pdf' }) });
    }
    return initialFetch(url, options);
  });

  const trigger = await openHistory();
  const modal = within(screen.getByRole('dialog', { name: 'Versions' }));
  expect(modal.getByRole('status')).toHaveTextContent('Loading version history');
  expect(fetch).toHaveBeenCalledWith(versionsUrl, expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer version-token' }),
  }));
  finishVersions(response([
    { id: 'version-1', version_no: 1, uploaded_by: { name: 'Rohan Mehta' }, created_at: '2026-10-21T10:00:00Z' },
    { id: 'version-3', version_no: 3, uploaded_by: 'Rohan Mehta', created_at: upload.created_at },
    { version_id: 'version-2', version_no: 2, created_at: '2026-11-02T10:00:00Z' },
  ]));
  const items = await modal.findAllByRole('listitem');
  expect(items.map((item) => within(item).getByText(/^v\d$/).textContent)).toEqual(['v3', 'v2', 'v1']);
  expect(within(items[0]).getByText('Latest')).toBeVisible();
  expect(within(items[2]).queryByText('Latest')).not.toBeInTheDocument();
  expect(items[2]).toHaveTextContent('Rohan Mehta');
  expect(items[2].querySelector('time')).toHaveAttribute('dateTime', '2026-10-21T10:00:00Z');

  fireEvent.click(modal.getByRole('button', { name: 'Open version 1' }));
  expect(await screen.findByRole('dialog', { name: 'Original PDF' })).toBeVisible();
  expect(fetch).toHaveBeenLastCalledWith(
    `${BASE_URL}/api/v1/projects/${project.id}/document-uploads/${upload.doc_id}/versions/version-1/original`,
    expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ authorization: 'Bearer version-token' }) }),
  );
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Original PDF' })).getByRole('button', { name: 'Close' }));
  fireEvent.click(modal.getAllByRole('button', { name: 'Close' })[0]);
  expect(screen.queryByRole('dialog', { name: 'Versions' })).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test('lets users retry a failed history request and shows the empty state', async () => {
  const initialFetch = fetch.getMockImplementation();
  let attempts = 0;
  global.fetch.mockImplementation((url, options) => {
    if (url === versionsUrl) {
      attempts += 1;
      return Promise.resolve(attempts === 1 ? response({ detail: 'Please try again' }, 503) : response({ versions: [] }));
    }
    return initialFetch(url, options);
  });
  await openHistory();
  const modal = within(screen.getByRole('dialog', { name: 'Versions' }));
  expect(await modal.findByRole('alert')).toHaveTextContent('Please try again');
  fireEvent.click(modal.getByRole('button', { name: 'Retry' }));
  expect(await modal.findByText('No version history available.')).toBeVisible();
  expect(attempts).toBe(2);
});

test('aborts pending history when closed and loads fresh history when reopened', async () => {
  const initialFetch = fetch.getMockImplementation();
  let pendingSignal;
  let finishVersions;
  global.fetch.mockImplementation((url, options) => {
    if (url === versionsUrl) {
      pendingSignal = options.signal;
      return new Promise((resolve) => { finishVersions = resolve; });
    }
    return initialFetch(url, options);
  });
  const trigger = await openHistory();
  const dialog = screen.getByRole('dialog', { name: 'Versions' });
  fireEvent(dialog, new Event('cancel', { bubbles: true, cancelable: true }));
  expect(pendingSignal.aborted).toBe(true);
  expect(trigger).toHaveFocus();
  finishVersions(response([{ id: 'stale-version', version_no: 99 }]));
  fireEvent.click(trigger);
  finishVersions(response([{ id: 'version-3', version_no: 3, created_at: 'invalid-date' }]));
  const modal = within(screen.getByRole('dialog', { name: 'Versions' }));
  await waitFor(() => expect(modal.getByText('v3')).toBeVisible());
  expect(modal.queryByText('v99')).not.toBeInTheDocument();
  expect(fetch.mock.calls.filter(([url]) => url === versionsUrl)).toHaveLength(2);
});
