import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProjectDetails from './ProjectDetails';
import { PROJECTS_ENDPOINT } from '../api/utils';

jest.mock('./Header', () => () => null);

const originalFetch = global.fetch;
const project = {
  id: 'project-1', name: 'Northwind rollout', client_name: 'Northwind Logistics',
  description: 'Original description', project_context: 'Kick-off complete',
  status: 'in_review', start_date: '2026-10-20',
};
const endpoint = `${PROJECTS_ENDPOINT}/${project.id}`;
const response = (data, status = 200) => ({
  ok: status < 400, status, headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(data),
});

function openSettings() {
  return render(
    <MemoryRouter initialEntries={[`/projects/${project.id}?tab=settings`]}>
      <Routes><Route path="/projects/:projectId" element={<ProjectDetails />} /></Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.setItem('access_token', 'settings-token');
  global.fetch = jest.fn((url) => Promise.resolve(response(url === endpoint ? project : [])));
});

afterEach(() => {
  localStorage.clear();
  global.fetch = originalFetch;
});

test('opens populated Settings, saves every field, prevents duplicate saves and updates the heading', async () => {
  openSettings();
  const name = await screen.findByRole('textbox', { name: 'Project name' });
  expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
  expect(name).toHaveValue(project.name);
  expect(screen.getByLabelText('Client')).toHaveValue(project.client_name);
  expect(screen.getByLabelText('Start date')).toHaveValue('2026-10-20');
  expect(screen.getByLabelText('Description')).toHaveValue(project.description);
  expect(screen.getByLabelText('Project context')).toHaveValue(project.project_context);

  const changes = {
    name: 'Updated project', client_name: 'Client name', description: 'Updated description',
    project_context: 'Discovery context', status: 'in_review', start_date: '2026-12-03',
  };
  for (const [label, value] of [
    ['Project name', `  ${changes.name}  `], ['Client', changes.client_name],
    ['Description', changes.description], ['Project context', changes.project_context], ['Start date', changes.start_date],
  ]) fireEvent.change(screen.getByLabelText(label), { target: { value } });

  let finishSave;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.getByRole('button', { name: 'Saving changes…' })).toBeDisabled();
  expect(name).toBeDisabled();
  expect(screen.getByRole('combobox', { name: 'Project status' })).toBeDisabled();
  fireEvent.submit(screen.getByRole('form', { name: 'Project settings' }));
  expect(fetch.mock.calls.filter(([, options]) => options.method === 'PATCH')).toHaveLength(1);
  expect(fetch).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
    method: 'PATCH', body: JSON.stringify(changes),
    headers: expect.objectContaining({ authorization: 'Bearer settings-token', 'content-type': 'application/json' }),
  }));

  await act(async () => finishSave(response({ ...project, ...changes, name: 'Updated project (saved)' })));
  expect(screen.getByRole('heading', { name: 'Updated project (saved)' })).toBeVisible();
  expect(name).toHaveValue('Updated project (saved)');
  expect(screen.getByText(/Client name/)).toBeVisible();
  expect(screen.getByText('Project changes saved.')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Project status' })).toBeEnabled();

  fireEvent.change(name, { target: { value: 'Unsaved draft' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
  expect(name).toHaveValue('Unsaved draft');
  expect(screen.queryByText('Project changes saved.')).not.toBeInTheDocument();
});

test('preserves edits after validation errors and supports clearing optional fields with a 204 response', async () => {
  openSettings();
  const name = await screen.findByLabelText('Project name');
  fireEvent.change(name, { target: { value: 'Retry project' } });
  for (const label of ['Client', 'Description', 'Project context']) {
    fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
  }
  fetch.mockResolvedValueOnce(response({ detail: [{ loc: ['body', 'start_date'], msg: 'Invalid date' }] }, 422));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('start_date: Invalid date');
  expect(name).toHaveValue('Retry project');
  expect(screen.getByRole('heading', { name: project.name })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();

  fetch.mockResolvedValueOnce(response(null, 204));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('Project changes saved.')).toBeVisible();
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({
    name: 'Retry project', client_name: null, description: null, project_context: null,
    status: 'in_review', start_date: '2026-10-20',
  });
  expect(screen.getByRole('heading', { name: 'Retry project' })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('rejects whitespace-only names and aborts pending saves when leaving the project', async () => {
  const { unmount } = openSettings();
  const name = await screen.findByLabelText('Project name');
  fireEvent.change(name, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a project name.');
  expect(fetch.mock.calls.some(([, options]) => options.method === 'PATCH')).toBe(false);

  fireEvent.change(name, { target: { value: 'Updated project' } });
  let finishSave;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  const { signal } = fetch.mock.calls.at(-1)[1];
  unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finishSave(response({ ...project, name: 'Updated project' })));
  await waitFor(() => expect(screen.queryByText('Project changes saved.')).not.toBeInTheDocument());
});
