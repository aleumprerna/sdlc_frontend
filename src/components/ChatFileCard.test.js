import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ChatFileCard from './ChatFileCard';
import { getChatFileOriginal, getChatFileVersion, publishChatFile } from '../api/backend/chats';

jest.mock('../api/backend/chats', () => ({ getChatFileOriginal: jest.fn(), getChatFileVersion: jest.fn(), publishChatFile: jest.fn() }));

const file = { id: 'doc-1', title: 'Scope.pdf', source: 'uploaded' };
const originalShowModal = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  jest.clearAllMocks();
  getChatFileVersion.mockResolvedValue({ doc_id: file.id, version_id: 'version-1', ingestion_status: 'chunks_completed' });
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  URL.createObjectURL = jest.fn(() => 'blob:original');
  URL.revokeObjectURL = jest.fn();
});

afterEach(() => {
  HTMLDialogElement.prototype.showModal = originalShowModal;
  HTMLDialogElement.prototype.close = originalClose;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

test('opens the PDF and releases its preview when closed', async () => {
  getChatFileOriginal.mockResolvedValue({ blob: new Blob(['PDF']), version: { file_type: 'pdf', file_name: 'Original.pdf' } });
  render(<ChatFileCard file={file} projectId="project-1" onPublished={jest.fn()} />);
  const open = screen.getByRole('button', { name: 'Open' });
  fireEvent.click(open);
  const dialog = await screen.findByRole('dialog', { name: 'Open Scope.pdf' });
  expect(within(dialog).getByTitle('Scope.pdf')).toHaveAttribute('src', 'blob:original');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:original');
  expect(open).toHaveFocus();
});

test('downloads the original filename and lets users retry failures', async () => {
  getChatFileOriginal.mockRejectedValueOnce(new Error('Storage unavailable'))
    .mockResolvedValueOnce({ blob: new Blob(['sheet']), version: { file_type: 'xlsx', file_name: 'Original.xlsx' } });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    expect(this.download).toBe('Original.xlsx');
    expect(this.href).toContain('blob:original');
  });
  render(<ChatFileCard file={file} projectId="project-1" onPublished={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Storage unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  click.mockRestore();
});

test('requires confirmation, handles publish errors, and notifies the list only after success', async () => {
  const onPublished = jest.fn();
  let finishPublish;
  publishChatFile.mockRejectedValueOnce(new Error('Please retry'))
    .mockImplementationOnce(() => new Promise((resolve) => { finishPublish = resolve; }));
  render(<ChatFileCard file={file} projectId="project-1" onPublished={onPublished} />);
  const trigger = screen.getByRole('button', { name: 'Publish…' });
  fireEvent.click(trigger);
  let modal = within(screen.getByRole('dialog', { name: 'Publish Scope.pdf' }));
  expect(publishChatFile).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole('button', { name: 'Cancel' }));
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  modal = within(screen.getByRole('dialog', { name: 'Publish Scope.pdf' }));
  fireEvent.click(modal.getByRole('button', { name: 'Publish to project' }));
  expect(await modal.findByRole('alert')).toHaveTextContent('Please retry');
  expect(onPublished).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole('button', { name: 'Publish to project' }));
  expect(modal.getByRole('button', { name: 'Publishing…' })).toBeDisabled();
  expect(modal.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await act(async () => finishPublish({ scope: 'project', chat_id: null }));
  expect(onPublished).toHaveBeenCalledWith(file.title);
  expect(publishChatFile).toHaveBeenLastCalledWith('project-1', file.id, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

test('shows text safely and aborts a pending original request on unmount', async () => {
  getChatFileOriginal.mockResolvedValueOnce({ blob: { text: async () => '<script>notes</script>' }, version: { file_type: 'txt' } });
  const { unmount } = render(<ChatFileCard file={file} projectId="project-1" onPublished={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  expect(await screen.findByText('<script>notes</script>')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  getChatFileOriginal.mockImplementationOnce(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  const signal = getChatFileOriginal.mock.calls[1][2].signal;
  unmount();
  expect(signal.aborted).toBe(true);
});
