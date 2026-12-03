import { useEffect, useState } from 'react';
import { getChatFileVersion } from '../api/backend/chats';
import { formatApiError } from '../api/utils';
import DocumentProcessingStatus from './DocumentProcessingStatus';

export default function ChatFileProcessingStatus({ projectId, file }) {
  const documentId = file.doc_id || file.id;
  const [version, setVersion] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const title = file.title || 'Untitled document';

  useEffect(() => {
    if (file.version_id) return;
    const controller = new AbortController();
    setVersion(null);
    setError('');
    getChatFileVersion(projectId, { doc_id: documentId }, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setVersion(result);
    }).catch((requestError) => {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    });
    return () => controller.abort();
  }, [projectId, documentId, file.version_id, attempt]);

  const upload = file.version_id ? file : version ? { ...file, ...version, title } : null;
  return upload ? <DocumentProcessingStatus projectId={projectId} upload={upload} /> : (
    <div className="document-processing-status">
      <span className="document-status" role="status" aria-label={`Status for ${title}: ${error ? 'Unavailable' : 'Checking'}`}>
        {error ? 'Unavailable' : 'Checking…'}
      </span>
      {error && (
        <>
          <button className="cancel-project-button document-status-retry" type="button"
            aria-label={`Retry status for ${title}`} onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          <span className="document-processing-error" role="alert">{error}</span>
        </>
      )}
    </div>
  );
}
