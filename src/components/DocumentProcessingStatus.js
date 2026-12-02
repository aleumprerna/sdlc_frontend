import { useEffect, useRef, useState } from 'react';
import { getDocumentChunks, getDocumentProcessingStatus, startDocumentChunks } from '../api/backend/projects';
import { formatApiError } from '../api/utils';
import DocumentChunks from './DocumentChunks';

const labels = {
  markdown_queued: 'Queued',
  markdown_processing: 'Processing',
  markdown_completed: 'Markdown ready',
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
  const [operation, setOperation] = useState('');
  const [chunks, setChunks] = useState(null);
  const [showChunks, setShowChunks] = useState(false);
  const request = useRef(null);
  const chunksStarted = useRef(false);
  const title = upload.title || 'Untitled document';
  const checking = Boolean(operation);

  useEffect(() => {
    request.current?.abort();
    request.current = null;
    chunksStarted.current = false;
    setOperation('');
    setChunks(null);
    setShowChunks(false);
    setError(null);
    setProgress(listedStatus ? { status: listedStatus } : null);
    return () => request.current?.abort();
  }, [projectId, documentId, versionId, listedStatus]);

  async function check() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOperation('check');
    setError(null);
    try {
      const options = { signal: controller.signal };
      let result = await getDocumentProcessingStatus(projectId, documentId, versionId, options);
      if (controller.signal.aborted) return;
      if (typeof labels[result?.status] !== 'string') throw new Error('The API returned an invalid document processing status.');
      // A previously accepted chunk job must not be started again from a stale Markdown status.
      if (result.status === 'markdown_completed' && chunksStarted.current) return;
      setProgress(result);
      if (result.status === 'chunks_failed') chunksStarted.current = false;

      if (result.status === 'markdown_completed' || result.status === 'chunks_failed') {
        setOperation('start');
        result = await startDocumentChunks(projectId, documentId, versionId, options);
        if (controller.signal.aborted) return;
        if (!['chunks_queued', 'chunks_processing', 'chunks_completed', 'chunks_failed'].includes(result?.status)) {
          throw new Error('The API did not return a valid chunk processing status.');
        }
        setProgress(result);
      }
      if (['chunks_queued', 'chunks_processing', 'chunks_completed'].includes(result.status)) {
        chunksStarted.current = true;
      }
      if (result.status === 'chunks_completed') {
        setOperation('read');
        const response = await getDocumentChunks(projectId, documentId, versionId, options);
        if (controller.signal.aborted) return;
        if (!Array.isArray(response?.segments) || response.doc_id !== documentId || response.version_id !== versionId) {
          throw new Error('The API returned chunks for an invalid document version.');
        }
        setChunks(response);
      }
    } catch (requestError) {
      if (!controller.signal.aborted) {
        setError({ message: formatApiError(requestError), status: requestError.status });
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setOperation('');
    }
  }

  const status = progress?.status;
  const failed = status?.endsWith('_failed');
  const ready = status === 'chunks_completed';
  const label = error && !progress ? (error.status === 404 ? 'Not prepared' : 'Unavailable')
    : checking && !progress ? 'Checking…' : labels[status] || 'Not checked';
  const style = !progress ? 'unavailable' : failed ? 'failed' : ready ? 'ready' : 'processing';
  const detail = error?.message || progress?.error?.message || (status ? status.replace(/_/g, ' ') : 'Click Check status to get the latest processing status.');

  return (
    <div className="document-processing-status">
      <span className={`document-status document-status-${style}`} role="status"
        aria-label={`Status for ${title}: ${label}. ${detail}`} title={detail}>{label}</span>
      {(!chunks || error) && (
        <button type="button" className="cancel-project-button document-status-retry" disabled={checking}
          aria-label={`${error || failed ? 'Retry status' : 'Check status'} for ${title}`}
          title="Check processing status" onClick={check}>
          {operation === 'start' ? 'Starting chunks…' : operation === 'read' ? 'Reading chunks…' : checking ? 'Checking…' : error || failed ? 'Retry' : 'Check status'}
        </button>
      )}
      {chunks && <button type="button" className="cancel-project-button document-status-retry"
        aria-label={`View chunks for ${title}`} onClick={() => setShowChunks(true)}>View chunks ({chunks.segments.length})</button>}
      {error && <span className="document-processing-error" role="alert">{error.message}</span>}
      {showChunks && chunks && <DocumentChunks title={title} chunks={chunks} onClose={() => setShowChunks(false)} />}
    </div>
  );
}
