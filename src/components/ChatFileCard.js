import { useEffect, useRef, useState } from 'react';
import { getChatFileOriginal, publishChatFile } from '../api/backend/chats';
import { formatApiError } from '../api/utils';
import ChatFileProcessingStatus from './ChatFileProcessingStatus';

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export default function ChatFileCard({ file, projectId, onPublished }) {
  const title = file.title || 'Untitled document';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const request = useRef(null);
  const dialog = useRef(null);
  const trigger = useRef(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!preview && !confirmPublish) return;
    dialog.current.showModal();
    return () => trigger.current?.focus();
  }, [preview, confirmPublish]);
  useEffect(() => () => { if (preview?.url) URL.revokeObjectURL(preview.url); }, [preview]);

  function closeDialog() {
    if (busy === 'publish') return;
    dialog.current?.close();
    setPreview(null);
    setConfirmPublish(false);
  }

  async function readFile(open, event) {
    if (request.current) return;
    trigger.current = event.currentTarget;
    const controller = new AbortController();
    request.current = controller;
    setBusy(open ? 'open' : 'download');
    setError('');
    try {
      const { blob, version } = await getChatFileOriginal(projectId, file, { signal: controller.signal });
      const filename = version.file_name || version.title || title;
      const type = (version.file_type || filename.split('.').pop()).toLowerCase();
      const text = open && ['txt', 'md'].includes(type) ? await blob.text() : null;
      if (controller.signal.aborted) return;
      if (open) {
        const url = type === 'pdf' ? URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })) : null;
        setPreview({ blob, filename, type, text, url });
      } else {
        download(blob, filename);
      }
    } catch (requestError) {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  async function publish() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy('publish');
    setError('');
    try {
      await publishChatFile(projectId, file.doc_id || file.id, { signal: controller.signal });
      if (!controller.signal.aborted) {
        dialog.current.close();
        setConfirmPublish(false);
        onPublished(title);
      }
    } catch (requestError) {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  return (
    <article className="chat-file-card" aria-label={title}>
      <h3>{title}</h3>
      <span className="chat-file-source">{file.source === 'ai_generated' ? 'AI-generated' : 'Uploaded'}</span>
      <ChatFileProcessingStatus key={`${file.doc_id || file.id}/${file.version_id || ''}`} projectId={projectId} file={file} />
      <div className="chat-file-actions">
        <button className="cancel-project-button" type="button" disabled={Boolean(busy)} onClick={(event) => readFile(true, event)}>
          {busy === 'open' ? 'Opening…' : 'Open'}
        </button>
        <button className="cancel-project-button" type="button" disabled={Boolean(busy)} onClick={(event) => readFile(false, event)}>
          {busy === 'download' ? 'Downloading…' : 'Download'}
        </button>
        <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={(event) => {
          trigger.current = event.currentTarget;
          setError('');
          setConfirmPublish(true);
        }}>Publish…</button>
      </div>
      {error && !confirmPublish && <p className="chat-error" role="alert">{error}</p>}
      <dialog ref={dialog} className="chat-file-dialog" aria-label={confirmPublish ? `Publish ${title}` : `Open ${title}`}
        onCancel={(event) => { event.preventDefault(); closeDialog(); }}
        onClose={() => { setPreview(null); setConfirmPublish(false); }}>
        {confirmPublish ? (
          <>
            <h2>Publish to project</h2>
            <p>Share “{title}” with the project? It will move from this chat into Project documents and be available to all project members.</p>
            {error && <p className="chat-error" role="alert">{error}</p>}
            <div className="chat-file-actions">
              <button className="cancel-project-button" type="button" disabled={Boolean(busy)} onClick={closeDialog}>Cancel</button>
              <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={publish}>
                {busy === 'publish' ? 'Publishing…' : 'Publish to project'}
              </button>
            </div>
          </>
        ) : preview && (
          <>
            <div className="chat-file-dialog-heading">
              <h2>{title}</h2>
              <button className="cancel-project-button" type="button" onClick={closeDialog}>Close</button>
            </div>
            {preview.url ? <iframe title={title} src={preview.url} />
              : preview.text !== null ? <pre className="chat-file-text">{preview.text}</pre>
                : <p>Preview is available for PDF and text files. Download this file to open it in your application.</p>}
            <button className="cancel-project-button" type="button" onClick={() => download(preview.blob, preview.filename)}>Download original</button>
          </>
        )}
      </dialog>
    </article>
  );
}
