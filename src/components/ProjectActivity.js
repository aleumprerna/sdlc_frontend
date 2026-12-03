import { useEffect, useState } from 'react';
import { getCurrentUser } from '../api/backend/auth';
import { listProjectActivity } from '../api/backend/projects';
import { formatApiError } from '../api/utils';
import './ProjectActivity.css';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function ActivityTime({ value }) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return <span>Unknown time</span>;
  return <time dateTime={value} title={date.toLocaleString()}>{dateFormat.format(date)}, {timeFormat.format(date)}</time>;
}

function activityAction(event) {
  const title = event.new_value?.title || event.new_value?.name || event.new_value?.filename
    || event.old_value?.title || event.old_value?.name || event.old_value?.filename;
  const target = title ? ` "${title}"` : '';
  const actions = {
    'chat.created': `created the chat${target}`,
    'chat.updated': `updated the chat${target}`,
    'chat.deleted': `deleted the chat${target}`,
    'document.uploaded': title ? `uploaded${target}` : 'uploaded a document',
    'document.updated': `updated the document${target}`,
    'document.archived': `archived the document${target}`,
    'document.deleted': `deleted the document${target}`,
    'project.created': `created the project${target}`,
    'project.updated': `updated the project${target}`,
    'project.status_updated': 'updated the project status',
  };
  return actions[event.action] || (event.action || 'performed an action').replace(/[_.:-]+/g, ' ');
}

export default function ProjectActivity({ projectId }) {
  const [events, setEvents] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [currentUser, setCurrentUser] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    getCurrentUser({ signal: controller.signal })
      .then((user) => {
        if (!controller.signal.aborted) setCurrentUser(user);
      })
      .catch(() => {
        // Activity remains available when the profile cannot be loaded.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError('');
    setEvents([]);
    listProjectActivity(projectId, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setEvents([...result].sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at)));
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(formatApiError(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [projectId, attempt]);

  return (
    <section aria-label="Project activity">
      <p className="project-activity-intro">Who did what and when. Read-only.</p>
      {isLoading && <p role="status">Loading activity…</p>}
      {error && (
        <div className="project-details-error" role="alert">
          <p>Unable to load activity. {error}</p>
          <button type="button" className="cancel-project-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
        </div>
      )}
      {!isLoading && !error && events.length === 0 && <p className="project-documents-empty">No activity yet.</p>}
      {events.length > 0 && (
        <ol className="project-activity-list" aria-label="Activity events">
          {events.map((event) => (
            <li key={event.id}>
              <div className="project-activity-time"><ActivityTime value={event.occurred_at} /></div>
              <div>
                <strong title={event.actor_user_id || undefined}>
                  {event.actor_name || (event.actor_user_id
                    ? (currentUser?.id === event.actor_user_id && currentUser.name) || 'Unknown user'
                    : 'System')}
                </strong>{' '}
                {activityAction(event)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
