import { useEffect, useRef, useState } from 'react';
import { getDocumentProcessingStatus, retryDocumentMarkdown, startDocumentChunks } from '../api/backend/projects';
import { formatApiError } from '../api/utils';
import './DocumentProcessingStatus.css';

const POLL_INTERVAL = 3000;
const POLLING_STATUS = {
  markdown_queued: 'queued',
  markdown_processing: 'processing',
  markdown_completed: 'processing',
  markdown_failed: 'failed',
  chunks_queued: 'processing',
  chunks_processing: 'processing',
  chunks_completed: 'completed',
  chunks_failed: 'failed',
};
const STATUS_LABELS = {
  queued: 'Queued', processing: 'Processing', completed: 'Completed', failed: 'Failed',
};
const STATUS_DETAILS = {
  queued: 'Your document is queued for processing.',
  processing: 'Your document is being processed in the background.',
  completed: 'Your document is ready.',
  failed: 'Document processing failed. Retry to continue.',
};

function validateProgress(result) {
  if (!Object.hasOwn(POLLING_STATUS, result?.status)) {
    throw new Error('The API returned an invalid document processing status.');
  }
  return result;
}

export default function DocumentProcessingStatus({ projectId, upload }) {
  const documentId = upload.doc_id || upload.id;
  const versionId = upload.version_id;
  const listedStatus = Object.hasOwn(POLLING_STATUS, upload.ingestion_status) ? upload.ingestion_status : null;
  const [progress, setProgress] = useState(listedStatus ? { status: listedStatus } : null);
  const [error, setError] = useState(null);
  const [operation, setOperation] = useState('');
  const retryRequest = useRef(null);
  const title = upload.title || 'Untitled document';
  const checking = Boolean(operation);

  useEffect(() => {
    let disposed = false;
    let timer = null;
    let request = null;
    let currentProgress = listedStatus ? { status: listedStatus } : null;
    let chunksStarted = ['chunks_queued', 'chunks_processing', 'chunks_completed'].includes(listedStatus);
    setOperation('');
    setError(null);
    setProgress(currentProgress);

    function updateProgress(result) {
      currentProgress = { ...currentProgress, ...result };
      setProgress(currentProgress);
    }

    async function run({ retry = false } = {}) {
      if (disposed || request) return;
      const controller = new AbortController();
      request = controller;
      let keepPolling = false;
      setOperation('check');
      setError(null);
      try {
        const options = { signal: controller.signal };
        let result = await getDocumentProcessingStatus(projectId, documentId, versionId, options);
        if (disposed) return;
        validateProgress(result);
        // A stale Markdown response must not enqueue a second accepted chunk job.
        if (result.status === 'markdown_completed' && chunksStarted) {
          keepPolling = true;
          return;
        }
        updateProgress(result);

        if (retry && result.status === 'markdown_failed') {
          setOperation('markdown');
          result = await retryDocumentMarkdown(projectId, documentId, versionId, options);
          if (disposed) return;
          validateProgress(result);
          updateProgress(result);
        }

        if (result.status === 'markdown_completed' || (retry && result.status === 'chunks_failed')) {
          setOperation('start');
          result = await startDocumentChunks(projectId, documentId, versionId, options);
          if (disposed) return;
          if (!['chunks_queued', 'chunks_processing', 'chunks_completed', 'chunks_failed'].includes(result?.status)) {
            throw new Error('The API did not return a valid chunk processing status.');
          }
          updateProgress(result);
        }
        if (['chunks_queued', 'chunks_processing', 'chunks_completed'].includes(result.status)) {
          chunksStarted = true;
        } else if (result.status === 'chunks_failed') {
          chunksStarted = false;
        }

        keepPolling = !['completed', 'failed'].includes(POLLING_STATUS[result.status]);
      } catch (requestError) {
        if (!disposed) {
          setError({ message: formatApiError(requestError), status: requestError.status });
        }
      } finally {
        if (request === controller) request = null;
        if (!disposed) {
          setOperation('');
          // Schedule after completion so slow requests never overlap.
          if (keepPolling) timer = window.setTimeout(() => { timer = null; run(); }, POLL_INTERVAL);
        }
      }
    }

    retryRequest.current = () => run({ retry: true });
    if (!['failed', 'completed'].includes(POLLING_STATUS[listedStatus])) run();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      request?.abort();
      retryRequest.current = null;
    };
  }, [projectId, documentId, versionId, listedStatus]);

  const status = progress?.status;
  const pollingStatus = POLLING_STATUS[status];
  const failed = pollingStatus === 'failed';
  const ready = pollingStatus === 'completed';
  const label = error && !progress ? (error.status === 404 ? 'Not prepared' : 'Unavailable')
    : checking && !progress ? 'Checking…' : STATUS_LABELS[pollingStatus] || 'Waiting';
  const style = !progress ? 'unavailable' : failed ? 'failed' : ready ? 'ready' : 'processing';
  const detail = error?.message || progress?.error?.message || STATUS_DETAILS[pollingStatus] || 'Checking processing status in the background.';

  return (
    <div className="document-processing-status">
      <span className={`document-status document-status-${style}`} role="status"
        data-status={status} data-polling-status={pollingStatus}
        aria-label={`Status for ${title}: ${label}. ${detail}`} title={detail}>{label}</span>
      {(error || failed) && (
        <button type="button" className="cancel-project-button document-status-retry" disabled={checking}
          aria-label={`Retry status for ${title}`} title="Retry document processing" onClick={() => retryRequest.current?.()}>
          {checking ? 'Retrying…' : 'Retry'}
        </button>
      )}
      {error && <span className="document-processing-error" role="alert">{error.message}</span>}
    </div>
  );
}
