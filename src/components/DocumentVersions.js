import { useEffect, useId, useRef, useState } from 'react';
import { listDocumentVersions } from '../api/backend/projects';
import { formatApiError } from '../api/utils';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function versionDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? dateFormat.format(date) : null;
}

function uploaderName(version) {
  const uploader = version.uploaded_by ?? version.created_by;
  return typeof uploader === 'string' ? uploader : uploader?.name || uploader?.email;
}

export default function DocumentVersions({ upload, onClose, onOpen, reading, originalError }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef(null);
  const id = useId();

  useEffect(() => {
    const trigger = document.activeElement;
    const modal = dialog.current;
    modal.showModal();
    return () => {
      modal.close();
      trigger?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    listDocumentVersions(upload.doc_id, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setVersions([...result].sort((a, b) => Number(b.version_no) - Number(a.version_no)));
        }
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(formatApiError(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [upload.doc_id, attempt]);

  const latestVersion = Math.max(Number(upload.version_no) || 0, ...versions.map((version) => Number(version.version_no) || 0));

  return (
    <dialog ref={dialog} className="document-versions" aria-labelledby={`${id}-title`} aria-describedby={`${id}-document`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="document-versions-header">
        <div>
          <h2 id={`${id}-title`}>Versions</h2>
          <p id={`${id}-document`}>{upload.title || 'Untitled document'}</p>
        </div>
        <button type="button" className="cancel-project-button" onClick={onClose}>Close</button>
      </header>
      <div className="document-versions-body" aria-busy={loading}>
        {loading && <p role="status">Loading version history…</p>}
        {error && <div className="project-details-error" role="alert">
          <p>Unable to load version history. {error}</p>
          <button type="button" className="cancel-project-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
        </div>}
        {!loading && !error && (versions.length ? <ul className="document-version-list">
          {versions.map((version) => {
            const versionId = version.version_id ?? version.id;
            const date = versionDate(version.created_at);
            const name = uploaderName(version);
            const original = {
              ...upload,
              ...version,
              id: version.document_index_id ?? upload.id,
              version_id: versionId,
              title: version.title || upload.title,
              file_type: version.file_type || upload.file_type,
            };
            const isPdf = original.file_type === 'pdf';
            return <li key={versionId ?? version.version_no}>
              <div>
                <div className="document-version-heading">
                  <strong>v{version.version_no}</strong>
                  {Number(version.version_no) === latestVersion && <span className="document-status document-status-ready">Latest</span>}
                </div>
                {(name || date) && <p>{name}{name && date && ' · '}{date && <time dateTime={version.created_at}>{date}</time>}</p>}
              </div>
              <button type="button" className="cancel-project-button" disabled={reading || !versionId || !original.id}
                aria-label={`${isPdf ? 'Open' : 'Download'} version ${version.version_no}`}
                onClick={() => onOpen(original, isPdf)}>{isPdf ? 'Open' : 'Download'}</button>
            </li>;
          })}
        </ul> : <p>No version history available.</p>)}
        {reading && <p role="status">Retrieving original…</p>}
        {originalError && <p className="project-details-error" role="alert">Unable to retrieve the original. {originalError}</p>}
      </div>
      <footer className="document-versions-footer">
        <button type="button" className="cancel-project-button" onClick={onClose}>Close</button>
      </footer>
    </dialog>
  );
}
