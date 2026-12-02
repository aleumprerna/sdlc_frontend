import { useEffect, useRef, useState } from 'react';
import { getDocumentProcessingStatus } from '../api/backend/projects';
import { formatApiError } from '../api/utils';

const labels = {
  markdown_queued: 'Queued',
  markdown_processing: 'Processing',
  markdown_completed: 'Ready',
  markdown_failed: 'Failed',
  chunks_queued: 'Queued',
  chunks_processing: 'Processing',
  chunks_completed: 'Ready',
  chunks_failed: 'Failed',
};

export default function DocumentProcessingStatus({ projectId, upload }) {
  const documentId = upload.doc_id || upload.id;
  const versionId = upload.version_id;
  const listedStatus = typeof labels[upload.ingestion_status] === 'string' ? upload.ingestion_status : null;
  const [progress, setProgress] = useState(listedStatus ? { status: listedStatus } : null);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const request = useRef(null);
  const title = upload.title || 'Untitled document';

  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setChecking(false);
    setError(null);
    setProgress(listedStatus ? { status: listedStatus } : null);
    return () => request.current?.abort();
  }, [projectId, documentId, versionId, listedStatus]);

  async function check() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    setError(null);
    try {
      const result = await getDocumentProcessingStatus(projectId, documentId, versionId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (typeof labels[result?.status] !== 'string') throw new Error('The API returned an invalid document processing status.');
      setProgress(result);
    } catch (requestError) {
      if (!controller.signal.aborted) {
        setError({ message: formatApiError(requestError), status: requestError.status });
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  const status = progress?.status;
  const failed = status?.endsWith('_failed');
  const ready = status?.endsWith('_completed');
  const label = error && !progress ? (error.status === 404 ? 'Not prepared' : 'Unavailable')
    : checking && !progress ? 'Checking…' : labels[status] || 'Not checked';
  const style = !progress ? 'unavailable' : failed ? 'failed' : ready ? 'ready' : 'processing';
  const detail = error?.message || progress?.error?.message || (status ? status.replace(/_/g, ' ') : 'Click Check status to get the latest processing status.');

  return (
    <div className="document-processing-status">
      <span className={`document-status document-status-${style}`} role="status"
        aria-label={`Status for ${title}: ${label}. ${detail}`} title={detail}>{label}</span>
      {(!ready || error) && (
        <button type="button" className="cancel-project-button document-status-retry" disabled={checking}
          aria-label={`${error || failed ? 'Retry status' : 'Check status'} for ${title}`}
          title="Check processing status" onClick={check}>
          {checking ? 'Checking…' : error || failed ? 'Retry' : 'Check status'}
        </button>
      )}
    </div>
  );
}
