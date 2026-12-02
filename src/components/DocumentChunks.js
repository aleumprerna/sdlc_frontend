import { useEffect, useRef } from 'react';

export default function DocumentChunks({ title, chunks, onClose }) {
  const dialog = useRef(null);

  useEffect(() => {
    const trigger = document.activeElement;
    const modal = dialog.current;
    modal.showModal();
    return () => {
      modal.close();
      trigger?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} className="document-versions" aria-label={`Chunks for ${title}`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="document-versions-header">
        <div><h2>Document chunks</h2><p>{title}</p></div>
        <button type="button" className="cancel-project-button" onClick={onClose}>Close</button>
      </header>
      <div className="document-versions-body">
        <p>{chunks.segments.length} {chunks.segments.length === 1 ? 'chunk' : 'chunks'}</p>
        {chunks.segments.length ? chunks.segments.map((segment, index) => (
          <article className="document-chunk" key={segment.segment_id || index}>
            <h3>{segment.heading || `Chunk ${index + 1}`}</h3>
            <p className="document-chunk-lines">Lines {segment.start_line}–{segment.end_line}</p>
            <pre>{segment.text}</pre>
          </article>
        )) : <p>No chunks were returned for this document.</p>}
      </div>
    </dialog>
  );
}
