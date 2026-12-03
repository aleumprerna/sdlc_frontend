import { act, fireEvent, render, screen } from '@testing-library/react';
import DocumentProcessingStatus from './DocumentProcessingStatus';
import { getDocumentChunks, getDocumentProcessingStatus, retryDocumentMarkdown, startDocumentChunks } from '../api/backend/projects';

jest.mock('../api/backend/projects', () => ({
  getDocumentProcessingStatus: jest.fn(), retryDocumentMarkdown: jest.fn(),
  startDocumentChunks: jest.fn(), getDocumentChunks: jest.fn(),
}));

const upload = { doc_id: 'doc-1', version_id: 'version-1', title: 'Scope.pdf', ingestion_status: null };
const props = { projectId: 'project-1', upload };
const retryButton = () => screen.getByRole('button', { name: 'Retry status for Scope.pdf' });
const flush = () => act(async () => {});
const poll = () => act(async () => { jest.advanceTimersByTime(3000); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_queued' });
  retryDocumentMarkdown.mockResolvedValue({ status: 'markdown_queued' });
  startDocumentChunks.mockResolvedValue({ status: 'chunks_queued' });
});

afterEach(() => {
  jest.useRealTimers();
});

test.each([
  ['markdown_queued', 'queued', 'Queued'], ['markdown_processing', 'processing', 'Processing'],
  ['markdown_completed', 'processing', 'Processing'], ['markdown_failed', 'failed', 'Failed'],
  ['chunks_queued', 'processing', 'Processing'], ['chunks_processing', 'processing', 'Processing'],
  ['chunks_completed', 'completed', 'Completed'], ['chunks_failed', 'failed', 'Failed'],
])('maps %s to polling status %s', async (status, pollingStatus, label) => {
  // Hold status reads open to inspect the status supplied by the upload list.
  getDocumentProcessingStatus.mockImplementation(() => new Promise(() => {}));
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: status }} />);
  const badge = screen.getByRole('status');
  expect(badge).toHaveTextContent(label);
  expect(badge).toHaveAttribute('data-status', status);
  expect(badge).toHaveAttribute('data-polling-status', pollingStatus);
  expect(badge).not.toHaveAttribute('title', expect.stringMatching(/markdown|chunks/i));
  expect(badge).not.toHaveAccessibleName(/markdown|chunks/i);
  expect(screen.queryByRole('button', { name: /Check status/ })).not.toBeInTheDocument();
  await flush();
});

test('processes in the background and stops at Completed without fetching or showing chunks', async () => {
  const events = [];
  const nextStatuses = ['markdown_queued', 'markdown_processing', 'markdown_completed', 'chunks_processing', 'chunks_completed'];
  getDocumentProcessingStatus.mockImplementation(async () => { events.push('GET status'); return { status: nextStatuses.shift() }; });
  startDocumentChunks.mockImplementation(async () => { events.push('POST chunks'); return { status: 'chunks_queued' }; });
  render(<DocumentProcessingStatus {...props} />);
  await flush();
  expect(screen.getByText('Queued')).toBeVisible();
  await poll();
  expect(screen.getByText('Processing')).toBeVisible();
  expect(startDocumentChunks).not.toHaveBeenCalled();
  await poll();
  expect(screen.getByRole('status')).toHaveAttribute('data-status', 'chunks_queued');
  expect(startDocumentChunks).toHaveBeenCalledWith('project-1', 'doc-1', 'version-1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(getDocumentChunks).not.toHaveBeenCalled();
  await poll();
  expect(screen.getByRole('status')).toHaveAttribute('data-status', 'chunks_processing');
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  await poll();
  expect(screen.getByText('Completed')).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(getDocumentChunks).not.toHaveBeenCalled();
  expect(events).toEqual(['GET status', 'GET status', 'GET status', 'POST chunks', 'GET status', 'GET status']);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(events).toHaveLength(6);
});

test('waits for slow requests and ignores stale Markdown status after accepting chunks', async () => {
  let finishStart;
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_completed' });
  startDocumentChunks.mockImplementationOnce(() => new Promise((resolve) => { finishStart = resolve; }));
  render(<DocumentProcessingStatus {...props} />);
  await flush();
  expect(screen.getByText('Processing')).toBeVisible();
  expect(screen.queryByText('Markdown ready')).not.toBeInTheDocument();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  await act(async () => { finishStart({ status: 'chunks_queued' }); });
  await poll();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveAttribute('data-status', 'chunks_queued');
});

test('a failed chunk start stops polling until manual Retry', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_completed' });
  startDocumentChunks.mockRejectedValueOnce(new Error('PageIndex generation failed'));
  render(<DocumentProcessingStatus {...props} />);
  await flush();
  expect(screen.getByRole('alert')).toHaveTextContent('PageIndex generation failed');
  expect(screen.getByText('Processing')).toBeVisible();
  expect(screen.queryByText('Completed')).not.toBeInTheDocument();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  fireEvent.click(retryButton());
  await flush();
  expect(screen.getByRole('status')).toHaveAttribute('data-status', 'chunks_queued');
  expect(startDocumentChunks).toHaveBeenCalledTimes(2);
});

test.each(['markdown_failed', 'chunks_failed'])('a listed %s waits for Retry and restarts only the failed stage', async (status) => {
  getDocumentProcessingStatus.mockResolvedValueOnce({ status });
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: status }} />);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  expect(startDocumentChunks).not.toHaveBeenCalled();
  expect(retryDocumentMarkdown).not.toHaveBeenCalled();
  fireEvent.click(retryButton());
  await flush();
  const restart = status === 'markdown_failed' ? retryDocumentMarkdown : startDocumentChunks;
  const otherStage = status === 'markdown_failed' ? startDocumentChunks : retryDocumentMarkdown;
  expect(restart).toHaveBeenCalledWith('project-1', 'doc-1', 'version-1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(otherStage).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
  await poll();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);
});

test.each(['markdown_failed', 'chunks_failed'])('polling stops when a worker reports %s without automatically retrying', async (status) => {
  getDocumentProcessingStatus.mockResolvedValueOnce({ status: 'markdown_processing' })
    .mockResolvedValueOnce({ status, md_url: 's3://bucket/notes.md', error: { message: 'Worker failed' } });
  render(<DocumentProcessingStatus {...props} />);
  await flush();
  await poll();
  expect(retryButton()).toBeEnabled();
  expect(screen.getByRole('status')).toHaveAccessibleName(/Worker failed/);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);
  expect(retryDocumentMarkdown).not.toHaveBeenCalled();
  expect(startDocumentChunks).not.toHaveBeenCalled();
});

test('blocks repeated Retry clicks while the failed Markdown job is restarting', async () => {
  let finishRetry;
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_failed' });
  retryDocumentMarkdown.mockImplementation(() => new Promise((resolve) => { finishRetry = resolve; }));
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  fireEvent.click(retryButton());
  fireEvent.click(retryButton());
  await flush();
  expect(retryButton()).toBeDisabled();
  fireEvent.click(retryButton());
  expect(retryDocumentMarkdown).toHaveBeenCalledTimes(1);
  await act(async () => { finishRetry({ status: 'markdown_queued' }); });
  expect(screen.getByText('Queued')).toBeVisible();
});

test('a retry that fails again stops instead of looping', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_failed' });
  retryDocumentMarkdown.mockResolvedValue({ status: 'markdown_failed', error: { message: 'Conversion failed again' } });
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  fireEvent.click(retryButton());
  await flush();
  expect(retryButton()).toBeEnabled();
  expect(screen.getByRole('status')).toHaveAccessibleName(/Conversion failed again/);
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(retryDocumentMarkdown).toHaveBeenCalledTimes(1);
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
});

test('a completed upload only shows Completed without making processing or chunk requests', async () => {
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'chunks_completed' }} />);
  await flush();
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  expect(screen.getByText('Completed')).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  expect(getDocumentChunks).not.toHaveBeenCalled();
  expect(startDocumentChunks).not.toHaveBeenCalled();
});

test.each([[404, 'Not prepared'], [503, 'Unavailable']])('stops polling after HTTP %s until manual Retry', async (status, label) => {
  getDocumentProcessingStatus.mockRejectedValueOnce(Object.assign(new Error('Status unavailable'), { status }))
    .mockResolvedValueOnce({ status: 'chunks_completed' });
  render(<DocumentProcessingStatus {...props} />);
  await flush();
  expect(screen.getByText(label)).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  fireEvent.click(retryButton());
  await flush();
  expect(screen.getByText('Completed')).toBeVisible();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(getDocumentChunks).not.toHaveBeenCalled();
});

test('a refreshed list resumes background processing for a previously failed document', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'markdown_completed' });
  const { rerender } = render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_completed' }} />);
  await flush();
  expect(screen.getByRole('status')).toHaveAttribute('data-status', 'chunks_queued');
  expect(startDocumentChunks).toHaveBeenCalledTimes(1);
});

test('aborts stale requests on version changes and unmount', async () => {
  let finishOld;
  let oldSignal;
  getDocumentProcessingStatus.mockImplementationOnce((project, doc, version, options) => {
    oldSignal = options.signal;
    return new Promise((resolve) => { finishOld = resolve; });
  }).mockImplementationOnce(() => new Promise(() => {}));
  const { rerender, unmount } = render(<DocumentProcessingStatus {...props} />);
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, version_id: 'version-2' }} />);
  expect(oldSignal.aborted).toBe(true);
  await act(async () => { finishOld({ status: 'markdown_completed' }); });
  expect(startDocumentChunks).not.toHaveBeenCalled();
  const currentSignal = getDocumentProcessingStatus.mock.calls[1][3].signal;
  expect(getDocumentProcessingStatus.mock.calls[1][2]).toBe('version-2');
  unmount();
  expect(currentSignal.aborted).toBe(true);
});

test('clears the pending poll timer on unmount', async () => {
  const { unmount } = render(<DocumentProcessingStatus {...props} />);
  await flush();
  unmount();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
});
