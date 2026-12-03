import { useEffect, useRef, useState } from 'react';
import { formatApiError } from '../api/utils';
import './ProjectSettings.css';

function projectFields(project) {
  return {
    name: project.name || '',
    client_name: project.client_name || '',
    start_date: project.start_date || '',
    description: project.description || '',
    project_context: project.project_context || '',
  };
}

export default function ProjectSettings({ project, onSave, disabled }) {
  const [fields, setFields] = useState(() => projectFields(project));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  function changeField(event) {
    const { name, value } = event.target;
    setFields((current) => ({ ...current, [name]: value }));
    setError('');
    setSaved(false);
  }

  async function saveChanges(event) {
    event.preventDefault();
    if (request.current || disabled) return;
    setError('');
    setSaved(false);
    if (!fields.name.trim()) {
      setError('Enter a project name.');
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setIsSaving(true);
    try {
      const updated = await onSave({
        name: fields.name.trim(),
        client_name: fields.client_name.trim() || null,
        description: fields.description.trim() || null,
        project_context: fields.project_context.trim() || null,
        status: project.status,
        start_date: fields.start_date || null,
      }, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setFields(projectFields(updated));
        setSaved(true);
      }
    } catch (requestError) {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setIsSaving(false);
    }
  }

  return (
    <form className="project-settings" aria-label="Project settings" aria-busy={isSaving} onSubmit={saveChanges}>
      <fieldset disabled={disabled || isSaving}>
        <div className="project-settings-field">
          <label htmlFor="settings-project-name">Project name</label>
          <input id="settings-project-name" name="name" value={fields.name} onChange={changeField} required />
        </div>
        <div className="project-settings-row">
          <div className="project-settings-field">
            <label htmlFor="settings-project-client">Client</label>
            <input id="settings-project-client" name="client_name" value={fields.client_name} onChange={changeField} />
          </div>
          <div className="project-settings-field">
            <label htmlFor="settings-project-start-date">Start date</label>
            <input id="settings-project-start-date" name="start_date" type="date" value={fields.start_date} onChange={changeField} />
          </div>
        </div>
        <div className="project-settings-field">
          <label htmlFor="settings-project-description">Description</label>
          <p id="settings-description-hint">Short text for people.</p>
          <textarea id="settings-project-description" name="description" rows={2} aria-describedby="settings-description-hint"
            value={fields.description} onChange={changeField} />
        </div>
        <div className="project-settings-field">
          <label htmlFor="settings-project-context">Project context</label>
          <p id="settings-context-hint">Used only by the AI. Progress so far, special notes, hints.</p>
          <textarea id="settings-project-context" name="project_context" rows={4} aria-describedby="settings-context-hint"
            value={fields.project_context} onChange={changeField} />
        </div>
        <button className="button-primary" type="submit">{isSaving ? 'Saving changes…' : 'Save changes'}</button>
      </fieldset>
      {error && <p className="project-details-error" role="alert">Unable to save project. {error}</p>}
      {saved && <p className="project-settings-success" role="status">Project changes saved.</p>}
    </form>
  );
}
