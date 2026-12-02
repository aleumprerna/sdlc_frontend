import { act, fireEvent, render, screen, within } from '@testing-library/react';
import DocumentProcessingStatus from './DocumentProcessingStatus';
import { getDocumentChunks, getDocumentProcessingStatus, startDocumentChunks } from '../api/backend/projects';

jest.mock('../api/backend/projects', () => ({
  getDocumentProcessingStatus: jest.fn(), startDocumentChunks: jest.fn(), getDocumentChunks: jest.fn(),
}));

const upload = { doc_id: 'doc-1', version_id: 'version-1', title: 'Scope.pdf', ingestion_status: null };
const props = { projectId: 'project-1', upload };
const chunkData = {
  doc_id: 'doc-1', version_id: 'version-1',
  segments: [{ segment_id: 'segment-1', heading: 'Scope', start_line: 1, end_line: 4, text: '<script>Project notes</script>' }],
};
const originalShowModal = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;
const checkButton = () => screen.getByRole('button', { name: 'Check status for Scope.pdf' });
const retryButton = () => screen.getByRole('button', { name: 'Retry status for Scope.pdf' });

beforeEach(() => {
  jest.resetAllMocks();
  startDocumentChunks.mockResolvedValue({ status: 'chunks_queued' });
  getDocumentChunks.mockResolvedValue(chunkData);
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(() => {
  jest.useRealTimers();
  HTMLDialogElement.prototype.showModal = originalShowModal;
  HTMLDialogElement.prototype.close = originalClose;
});

test.each([
  ['markdown_queued', 'Queued'], ['markdown_processing', 'Processing'],
  ['markdown_completed', 'Markdown ready'], ['markdown_failed', 'Failed'],
  ['chunks_queued', 'Queued'], ['chunks_processing', 'Processing'],
  ['chunks_completed', 'Ready'], ['chunks_failed', 'Failed'], [null, 'Not checked'],
])('displays ingestion_status=%s without automatically calling any processing API', async (status, label) => {
  jest.useFakeTimers();
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: status }} />);
  expect(screen.getByText(label)).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  expect(startDocumentChunks).not.toHaveBeenCalled();
  expect(getDocumentChunks).not.toHaveBeenCalled();
});

test('manual clicks check status, start chunks after Markdown, and read chunks only after completion', async () => {
  jest.useFakeTimers();
  const events = [];
  const statuses = ['markdown_queued', 'markdown_processing', 'markdown_completed', 'chunks_processing', 'chunks_completed'];
  getDocumentProcessingStatus.mockImplementation(async () => { events.push('GET status'); return { status: statuses.shift() }; });
  startDocumentChunks.mockImplementation(async () => { events.push('POST chunks'); return { status: 'chunks_queued' }; });
  getDocumentChunks.mockImplementation(async () => { events.push('GET chunks'); return chunkData; });
  render(<DocumentProcessingStatus {...props} />);

  fireEvent.click(checkButton());
  await act(async () => {});
  expect(screen.getByText('Queued')).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(events).toEqual(['GET status']);

  fireEvent.click(checkButton());
  await act(async () => {});
  expect(screen.getByText('Processing')).toBeVisible();
  expect(startDocumentChunks).not.toHaveBeenCalled();

  fireEvent.click(checkButton());
  await act(async () => {});
  expect(screen.getByText('Queued')).toBeVisible();
  expect(startDocumentChunks).toHaveBeenCalledWith('project-1', 'doc-1', 'version-1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(getDocumentChunks).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(3);

  fireEvent.click(checkButton());
  await act(async () => {});
  expect(screen.getByText('Processing')).toBeVisible();
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  expect(getDocumentChunks).not.toHaveBeenCalled();

  fireEvent.click(checkButton());
  await act(async () => {});
  expect(screen.getByText('Ready')).toBeVisible();
  expect(screen.getByRole('button', { name: 'View chunks for Scope.pdf' })).toBeVisible();
  expect(events).toEqual(['GET status', 'GET status', 'GET status', 'POST chunks', 'GET status', 'GET status', 'GET chunks']);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(events).toHaveLength(7);
});

test('blocks duplicate clicks while starting chunks and ignores stale Markdown status after acceptance', async () => {
  let finishStart;
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_completed' });
  startDocumentChunks.mockImplementationOnce(() => new Promise((resolve) => { finishStart = resolve; }));
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(checkButton());
  expect(await screen.findByText('Starting chunks…')).toBeDisabled();
  fireEvent.click(checkButton());
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  await act(async () => { finishStart({ status: 'chunks_queued' }); });
  fireEvent.click(checkButton());
  await act(async () => {});
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Queued')).toBeVisible();
});

test('a failed chunk start can be retried manually without claiming the document is Ready', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_completed' });
  startDocumentChunks.mockRejectedValueOnce(new Error('PageIndex generation failed')).mockResolvedValueOnce({ status: 'chunks_queued' });
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_completed' }} />);
  fireEvent.click(checkButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('PageIndex generation failed');
  expect(screen.getByText('Markdown ready')).toBeVisible();
  expect(screen.queryByText('Ready')).not.toBeInTheDocument();
  fireEvent.click(retryButton());
  expect(await screen.findByText('Queued')).toBeVisible();
  expect(startDocumentChunks).toHaveBeenCalledTimes(2);
});

test('a failed chunk job restarts only after a manual Retry', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'chunks_failed' });
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'chunks_failed' }} />);
  expect(startDocumentChunks).not.toHaveBeenCalled();
  fireEvent.click(retryButton());
  expect(await screen.findByText('Queued')).toBeVisible();
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
});

test('completed chunks can be read, inspected safely, and closed without more requests', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'chunks_completed' });
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'chunks_completed' }} />);
  expect(getDocumentChunks).not.toHaveBeenCalled();
  fireEvent.click(checkButton());
  const view = await screen.findByRole('button', { name: 'View chunks for Scope.pdf' });
  view.focus();
  fireEvent.click(view);
  const dialog = screen.getByRole('dialog', { name: 'Chunks for Scope.pdf' });
  expect(within(dialog).getByText('<script>Project notes</script>')).toBeVisible();
  expect(dialog.querySelector('script')).toBeNull();
  expect(within(dialog).getByText('Lines 1–4')).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(view).toHaveFocus();
  expect(getDocumentChunks).toHaveBeenCalledTimes(1);
  expect(startDocumentChunks).not.toHaveBeenCalled();
});

test('retrying a chunk read failure never restarts the completed chunk job', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'chunks_completed' });
  getDocumentChunks.mockRejectedValueOnce(new Error('Chunks unavailable')).mockResolvedValueOnce(chunkData);
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(checkButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('Chunks unavailable');
  expect(screen.getByText('Ready')).toBeVisible();
  fireEvent.click(retryButton());
  expect(await screen.findByRole('button', { name: 'View chunks for Scope.pdf' })).toBeVisible();
  expect(getDocumentChunks).toHaveBeenCalledTimes(2);
  expect(startDocumentChunks).not.toHaveBeenCalled();
});

test.each([[404, 'Not prepared'], [503, 'Unavailable']])('allows manual retries after a status HTTP %s failure', async (status, label) => {
  getDocumentProcessingStatus.mockRejectedValueOnce(Object.assign(new Error('Status unavailable'), { status }))
    .mockResolvedValueOnce({ status: 'chunks_completed' });
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(checkButton());
  expect(await screen.findByText(label)).toBeVisible();
  fireEvent.click(retryButton());
  expect(await screen.findByRole('button', { name: 'View chunks for Scope.pdf' })).toBeVisible();
});

test('rejects chunk data for a different document version', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'chunks_completed' });
  getDocumentChunks.mockResolvedValueOnce({ ...chunkData, version_id: 'other-version' });
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(checkButton());
  expect(await screen.findByRole('alert')).toHaveTextContent('invalid document version');
  expect(screen.queryByRole('button', { name: 'View chunks for Scope.pdf' })).not.toBeInTheDocument();
});

test('a refreshed document list updates the status without making requests', () => {
  const { rerender } = render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_completed' }} />);
  expect(screen.getByText('Markdown ready')).toBeVisible();
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  expect(startDocumentChunks).not.toHaveBeenCalled();
});

test('aborts stale checks on version changes so their responses cannot start chunks', async () => {
  let finishOld;
  let oldSignal;
  getDocumentProcessingStatus.mockImplementationOnce((project, doc, version, options) => {
    oldSignal = options.signal;
    return new Promise((resolve) => { finishOld = resolve; });
  }).mockImplementationOnce(() => new Promise(() => {}));
  const { rerender, unmount } = render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(checkButton());
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, version_id: 'version-2' }} />);
  expect(oldSignal.aborted).toBe(true);
  await act(async () => { finishOld({ status: 'markdown_completed' }); });
  expect(startDocumentChunks).not.toHaveBeenCalled();
  expect(screen.getByText('Not checked')).toBeVisible();
  fireEvent.click(checkButton());
  const currentSignal = getDocumentProcessingStatus.mock.calls[1][3].signal;
  expect(getDocumentProcessingStatus.mock.calls[1][2]).toBe('version-2');
  unmount();
  expect(currentSignal.aborted).toBe(true);
});
