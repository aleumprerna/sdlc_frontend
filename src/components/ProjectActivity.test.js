import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProjectActivity from './ProjectActivity';
import ProjectDetails from './ProjectDetails';
import { PROJECTS_ENDPOINT } from '../api/utils';
import { getCurrentUser } from '../api/backend/auth';

jest.mock('./Header', () => () => null);
jest.mock('../api/backend/auth', () => ({ getCurrentUser: jest.fn() }));

const originalFetch = global.fetch;
const event = {
  id: 1, occurred_at: '2026-11-04T16:20:00Z', actor_user_id: 'user-1',
  action: 'document.uploaded', target_type: 'document', target_id: 'doc-1',
  new_value: { title: 'Workshop2_Prep_Notes.docx' }, old_value: null,
};
const response = (data, status = 200) => ({
  ok: status < 400, status, headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(data),
});

beforeEach(() => {
  getCurrentUser.mockReset().mockResolvedValue({ id: 'user-1', name: 'Neha Kapoor' });
  localStorage.setItem('access_token', 'activity-token');
  global.fetch = jest.fn().mockResolvedValue(response([event]));
});

afterEach(() => {
  localStorage.clear();
  global.fetch = originalFetch;
});

test('loads authenticated activity with dates, bold actor names and readable actions, newest first', async () => {
  fetch.mockResolvedValue(response([event, { ...event, id: 2, occurred_at: '2026-11-05T09:00:00Z', action: 'chat.updated', new_value: null }]));
  render(<ProjectActivity projectId="project/1" />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading activity');
  const list = await screen.findByRole('list', { name: 'Activity events' });
  const rows = within(list).getAllByRole('listitem');
  await waitFor(() => expect(rows[0].querySelector('strong')).toHaveTextContent('Neha Kapoor'));
  expect(rows[0]).toHaveTextContent('Neha Kapoor updated the chat');
  expect(rows[1]).toHaveTextContent('Neha Kapoor uploaded "Workshop2_Prep_Notes.docx"');
  expect(rows[1].querySelector('time')).toHaveAttribute('dateTime', event.occurred_at);
  const date = new Date(event.occurred_at);
  const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(date);
  const timeLabel = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  expect(rows[1].querySelector('time')).toHaveTextContent(`${dateLabel}, ${timeLabel}`);
  expect(list).not.toHaveTextContent(event.actor_user_id);
  expect(fetch).toHaveBeenCalledWith(`${PROJECTS_ENDPOINT}/project%2F1/activity?limit=100&offset=0`, expect.objectContaining({
    method: 'GET', signal: expect.any(AbortSignal),
    headers: expect.objectContaining({ authorization: 'Bearer activity-token' }),
  }));
});

test('supports the supplied chat.updated response with null details', async () => {
  fetch.mockResolvedValue(response([{ ...event, action: 'chat.updated', new_value: null, old_value: null }]));
  render(<ProjectActivity projectId="project-1" />);
  expect(await screen.findByRole('listitem')).toHaveTextContent('Neha Kapoor updated the chat');
  expect(getCurrentUser).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) });
});

test('uses supplied actor names and keeps other users distinct from the signed-in user', async () => {
  fetch.mockResolvedValue(response([
    { ...event, id: 2, actor_user_id: 'user-2', actor_name: 'Priya Nair' },
    { ...event, id: 3, actor_user_id: 'user-3' },
    { ...event, id: 4, actor_user_id: null },
  ]));
  render(<ProjectActivity projectId="project-1" />);
  const list = await screen.findByRole('list', { name: 'Activity events' });
  expect(within(list).getByText('Priya Nair').tagName).toBe('STRONG');
  expect(within(list).getByText('Unknown user')).toBeInTheDocument();
  expect(within(list).getByText('System')).toBeInTheDocument();
  expect(list).not.toHaveTextContent('Neha Kapoor');
});

test('keeps activity available if the profile fails and handles invalid timestamps', async () => {
  getCurrentUser.mockRejectedValue(new Error('Profile unavailable'));
  fetch.mockResolvedValue(response([{ ...event, occurred_at: 'invalid' }]));
  render(<ProjectActivity projectId="project-1" />);
  const row = await screen.findByRole('listitem');
  expect(row).toHaveTextContent('Unknown time');
  expect(row).toHaveTextContent('Unknown user uploaded "Workshop2_Prep_Notes.docx"');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('shows an empty state and recovers from failed requests with Retry', async () => {
  fetch.mockResolvedValueOnce(response({ detail: 'Activity unavailable' }, 503)).mockResolvedValueOnce(response([]));
  render(<ProjectActivity projectId="project-1" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Activity unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No activity yet.')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('cancels requests on unmount and ignores late responses from a previous project', async () => {
  let finishFirst;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockResolvedValueOnce(response([{ ...event, new_value: { title: 'New project document' } }]));
  const { rerender, unmount } = render(<ProjectActivity projectId="project-1" />);
  const firstSignal = fetch.mock.calls[0][1].signal;
  rerender(<ProjectActivity projectId="project-2" />);
  expect(firstSignal.aborted).toBe(true);
  expect(await screen.findByText(/uploaded "New project document"/)).toBeInTheDocument();
  finishFirst(response([event]));
  await waitFor(() => expect(screen.queryByText(/Workshop2_Prep_Notes/)).not.toBeInTheDocument());
  const secondSignal = fetch.mock.calls[1][1].signal;
  unmount();
  expect(secondSignal.aborted).toBe(true);
});

test('loads Activity only when selected and supports keyboard navigation across project tabs', async () => {
  fetch.mockImplementation((url) => Promise.resolve(response(
    url.endsWith('/project-1') ? { id: 'project-1', name: 'Northwind', status: 'discovery' }
      : url.includes('/activity?') ? [event] : []
  )));
  render(
    <MemoryRouter initialEntries={['/projects/project-1']}>
      <Routes><Route path="/projects/:projectId" element={<ProjectDetails />} /></Routes>
    </MemoryRouter>
  );
  const documents = await screen.findByRole('tab', { name: 'Documents' });
  expect(fetch.mock.calls.some(([url]) => url.includes('/activity'))).toBe(false);
  fireEvent.keyDown(documents, { key: 'ArrowRight' });
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Chats' }), { key: 'ArrowRight' });
  const activity = screen.getByRole('tab', { name: 'Activity' });
  expect(activity).toHaveFocus();
  expect(activity).toHaveAttribute('aria-selected', 'true');
  expect(await screen.findByText(/uploaded "Workshop2_Prep_Notes.docx"/)).toBeVisible();
  fireEvent.keyDown(activity, { key: 'ArrowRight' });
  const settings = screen.getByRole('tab', { name: 'Settings' });
  expect(settings).toHaveFocus();
  fireEvent.keyDown(settings, { key: 'ArrowRight' });
  expect(documents).toHaveFocus();
  fireEvent.keyDown(documents, { key: 'ArrowLeft' });
  expect(settings).toHaveFocus();
  fireEvent.keyDown(settings, { key: 'ArrowLeft' });
  expect(activity).toHaveFocus();
  expect(await screen.findByText(/uploaded "Workshop2_Prep_Notes.docx"/)).toBeVisible();
});

test('opens Activity directly from its URL query parameter', async () => {
  fetch.mockImplementation((url) => Promise.resolve(response(
    url.endsWith('/project-1') ? { id: 'project-1', name: 'Northwind', status: 'discovery' }
      : url.includes('/activity?') ? [event] : []
  )));
  render(
    <MemoryRouter initialEntries={['/projects/project-1?tab=activity']}>
      <Routes><Route path="/projects/:projectId" element={<ProjectDetails />} /></Routes>
    </MemoryRouter>
  );
  expect(await screen.findByText(/uploaded "Workshop2_Prep_Notes.docx"/)).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
});
