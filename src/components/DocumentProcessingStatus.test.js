import { act, fireEvent, render, screen } from '@testing-library/react';
import DocumentProcessingStatus from './DocumentProcessingStatus';
import { getDocumentProcessingStatus } from '../api/backend/projects';

jest.mock('../api/backend/projects', () => ({ getDocumentProcessingStatus: jest.fn() }));

const upload = { doc_id: 'doc-1', version_id: 'version-1', title: 'Scope.pdf', ingestion_status: null };
const props = { projectId: 'project-1', upload };

beforeEach(() => { jest.resetAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

test.each([
  ['markdown_queued', 'Queued'], ['markdown_processing', 'Processing'],
  ['markdown_completed', 'Ready'], ['markdown_failed', 'Failed'],
  ['chunks_queued', 'Queued'], ['chunks_processing', 'Processing'],
  ['chunks_completed', 'Ready'], ['chunks_failed', 'Failed'], [null, 'Not checked'],
])('shows listed ingestion_status=%s without any automatic status requests', async (status, label) => {
  jest.useFakeTimers();
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: status }} />);
  expect(screen.getByText(label)).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
});

test('makes one request per click and never polls a queued or processing response', async () => {
  jest.useFakeTimers();
  getDocumentProcessingStatus.mockResolvedValueOnce({ status: 'markdown_queued' })
    .mockResolvedValueOnce({ status: 'markdown_processing' })
    .mockResolvedValueOnce({ status: 'markdown_completed' });
  render(<DocumentProcessingStatus {...props} />);
  const check = () => screen.getByRole('button', { name: 'Check status for Scope.pdf' });

  fireEvent.click(check());
  await act(async () => {});
  expect(screen.getByText('Queued')).toBeVisible();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  expect(getDocumentProcessingStatus).toHaveBeenCalledWith('project-1', 'doc-1', 'version-1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);

  fireEvent.click(check());
  await act(async () => {});
  expect(screen.getByText('Processing')).toBeVisible();
  await act(async () => { jest.advanceTimersByTime(60000); });
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);

  fireEvent.click(check());
  await act(async () => {});
  expect(screen.getByText('Ready')).toBeVisible();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(3);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('Retry manually refreshes a failed document and prevents duplicate pending requests', async () => {
  let finish;
  getDocumentProcessingStatus.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  const retry = screen.getByRole('button', { name: 'Retry status for Scope.pdf' });
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(retry).toBeDisabled();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ status: 'markdown_completed' }); });
  expect(screen.getByText('Ready')).toBeVisible();
});

test.each([[404, 'Not prepared'], [503, 'Unavailable']])('lets users retry a failed manual HTTP %s check', async (status, label) => {
  getDocumentProcessingStatus.mockRejectedValueOnce(Object.assign(new Error('Status unavailable'), { status }))
    .mockResolvedValueOnce({ status: 'chunks_completed' });
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check status for Scope.pdf' }));
  expect(await screen.findByText(label)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Retry status for Scope.pdf' }));
  expect(await screen.findByText('Ready')).toBeVisible();
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(2);
});

test('keeps the listed processing status if a manual check fails', async () => {
  getDocumentProcessingStatus.mockRejectedValueOnce(new Error('Connection lost'));
  render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_processing' }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check status for Scope.pdf' }));
  expect(await screen.findByRole('button', { name: 'Retry status for Scope.pdf' })).toBeVisible();
  expect(screen.getByText('Processing')).toHaveAttribute('title', 'Connection lost');
});

test('rejects an unknown status from a manual check', async () => {
  getDocumentProcessingStatus.mockResolvedValue({ status: 'active' });
  render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check status for Scope.pdf' }));
  expect(await screen.findByText('Unavailable')).toHaveAttribute('title', 'The API returned an invalid document processing status.');
});

test('a refreshed list updates the badge without making a status request', () => {
  const { rerender } = render(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_failed' }} />);
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, ingestion_status: 'markdown_completed' }} />);
  expect(screen.getByText('Ready')).toBeVisible();
  expect(getDocumentProcessingStatus).not.toHaveBeenCalled();
});

test('aborts stale manual checks on version changes without starting another check', async () => {
  let finishOld;
  let oldSignal;
  getDocumentProcessingStatus.mockImplementationOnce((project, doc, version, options) => {
    oldSignal = options.signal;
    return new Promise((resolve) => { finishOld = resolve; });
  }).mockImplementationOnce(() => new Promise(() => {}));
  const { rerender, unmount } = render(<DocumentProcessingStatus {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Check status for Scope.pdf' }));
  rerender(<DocumentProcessingStatus {...props} upload={{ ...upload, version_id: 'version-2' }} />);
  expect(oldSignal.aborted).toBe(true);
  expect(getDocumentProcessingStatus).toHaveBeenCalledTimes(1);
  await act(async () => { finishOld({ status: 'markdown_completed' }); });
  expect(screen.getByText('Not checked')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Check status for Scope.pdf' }));
  const currentSignal = getDocumentProcessingStatus.mock.calls[1][3].signal;
  expect(getDocumentProcessingStatus.mock.calls[1][2]).toBe('version-2');
  unmount();
  expect(currentSignal.aborted).toBe(true);
});
