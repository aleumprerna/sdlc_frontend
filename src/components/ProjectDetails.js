import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getProject, getProjectDocumentOriginal, listProjectDocumentUploads, updateProject, updateProjectStatus, uploadProjectDocument } from '../api/backend/projects';
import { formatApiError } from '../api/utils';
import DocumentActions from './DocumentActions';
import DocumentProcessingStatus from './DocumentProcessingStatus';
import DocumentVersions from './DocumentVersions';
import Header from './Header';
import ProjectActivity from './ProjectActivity';
import ProjectChats from './ProjectChats';
import ProjectSettings from './ProjectSettings';
import { projectStatusLabels } from './ProjectStatus';
import './ProjectDetails.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const acceptedFiles = '.pdf,.docx,.xlsx,.pptx,.txt,.md';

function saveOriginal(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function ProjectDocuments({ projectId }) {
  const [uploads, setUploads] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [uploadingFile, setUploadingFile] = useState('');
  const [uploadErrors, setUploadErrors] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [readingOriginal, setReadingOriginal] = useState(false);
  const [originalError, setOriginalError] = useState('');
  const [preview, setPreview] = useState(null);
  const [versionHistory, setVersionHistory] = useState(null);
  const fileInput = useRef(null);
  const versionInput = useRef(null);
  const versionDocumentId = useRef(null);
  const previewDialog = useRef(null);
  const listRequest = useRef(null);
  const uploadRequest = useRef(null);
  const originalRequest = useRef(null);

  const loadUploads = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setIsLoading(true);
    setListError('');
    try {
      const result = await listProjectDocumentUploads(projectId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setUploads(result);
    } catch (error) {
      if (!controller.signal.aborted) setListError(formatApiError(error));
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadUploads();
    return () => {
      listRequest.current?.abort();
      uploadRequest.current?.abort();
      originalRequest.current?.abort();
    };
  }, [loadUploads]);

  useEffect(() => {
    if (!preview) return;
    previewDialog.current.showModal();
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  async function readOriginal(upload, openPdf) {
    if (originalRequest.current) return;
    const controller = new AbortController();
    originalRequest.current = controller;
    setReadingOriginal(true);
    setOriginalError('');
    try {
      const blob = await getProjectDocumentOriginal(projectId, upload, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const title = upload.title || 'Untitled document';
      if (openPdf) {
        setPreview({ title, url: URL.createObjectURL(blob) });
      } else {
        const extension = `.${upload.file_type}`;
        const filename = title.toLowerCase().endsWith(extension) ? title : `${title}${extension}`;
        saveOriginal(blob, filename);
      }
    } catch (error) {
      if (!controller.signal.aborted) setOriginalError(formatApiError(error));
    } finally {
      originalRequest.current = null;
      if (!controller.signal.aborted) setReadingOriginal(false);
    }
  }

  async function uploadFiles(files, docId) {
    if (!files.length || uploadRequest.current) return;
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploadErrors([]);
    try {
      for (const file of files) {
        if (controller.signal.aborted) return;
        setUploadingFile(file.name);
        try {
          const upload = await uploadProjectDocument(projectId, file, { scope: 'project', docId, signal: controller.signal });
          if (!controller.signal.aborted) {
            listRequest.current?.abort();
            setUploads((current) => [upload, ...current.filter((item) => item.doc_id !== upload.doc_id)]);
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            setUploadErrors((current) => [...current, { name: file.name, message: formatApiError(error) }]);
          }
        }
      }
    } finally {
      uploadRequest.current = null;
      if (!controller.signal.aborted) {
        setUploadingFile('');
        loadUploads();
      }
    }
  }

  const rows = uploads.map((upload) => ({
    upload,
    id: upload.doc_id,
    title: upload.title || 'Untitled document',
    source: upload.source || 'uploaded',
    date: upload.created_at,
    dateLabel: dateFormat.format(new Date(upload.created_at)),
    version: `v${upload.version_no}`,
  }));

  return (
    <section aria-label="Documents">
      <input ref={versionInput} type="file" aria-label="New document version" accept={acceptedFiles} hidden
        onChange={(event) => {
          const file = event.currentTarget.files[0];
          const docId = versionDocumentId.current;
          event.currentTarget.value = '';
          if (file && docId) uploadFiles([file], docId);
        }} />
      <div className={`project-dropzone${isDragging ? ' project-dropzone-active' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (!uploadRequest.current) setIsDragging(true);
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            setIsDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsDragging(false);
          uploadFiles(Array.from(event.dataTransfer.files));
        }}>
        <input ref={fileInput} type="file" aria-label="Project document files" accept={acceptedFiles} multiple hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files);
            event.currentTarget.value = '';
            uploadFiles(files);
          }} />
        <span className="project-upload-icon" aria-hidden="true">↑</span>
        <div className="project-upload-copy">
          <p><strong>Drop files here</strong></p>
          <p id="project-file-types">PDF, Word, Excel, PowerPoint, text, or Markdown</p>
          {uploadingFile && <p role="status">Uploading {uploadingFile}…</p>}
        </div>
        <button type="button" className="button-primary project-browse" aria-describedby="project-file-types" disabled={Boolean(uploadingFile)}
          onClick={() => fileInput.current.click()}>Browse files</button>
      </div>
      {readingOriginal && <p role="status">Retrieving original…</p>}
      {originalError && <p className="project-details-error" role="alert">Unable to retrieve the original. {originalError}</p>}
      {uploadErrors.length > 0 && (
        <ul className="project-details-error" role="alert">
          {uploadErrors.map(({ name, message }, index) => <li key={`${name}-${index}`}>{name} — {message}</li>)}
        </ul>
      )}
      {listError && (
        <div className="project-details-error" role="alert">
          <p>Unable to load uploads. {listError}</p>
          <button type="button" className="cancel-project-button" onClick={loadUploads}>Retry</button>
        </div>
      )}
      {isLoading && <p role="status">Loading uploads…</p>}
      {(rows.length > 0 || (!isLoading && !listError)) && (
        <div className="project-document-summary">
          <p aria-live="polite">{rows.length} {rows.length === 1 ? 'document' : 'documents'}</p>
        </div>
      )}
      {rows.length > 0 && (
        <div className="project-document-table" role="region" aria-label="Uploaded documents" tabIndex={0}>
          <table aria-label="Project documents">
            <thead><tr><th scope="col">Name</th><th className="document-meta-column" scope="col">Source</th><th className="document-meta-column" scope="col">Date</th><th scope="col">Status</th><th scope="col">Version</th><th className="document-actions-cell" scope="col" aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    {row.title}
                    <span className="document-mobile-meta" aria-hidden="true">{row.source.replace(/_/g, ' ')} · {row.dateLabel}</span>
                  </th>
                  <td className="document-meta-column">{row.source.replace(/_/g, ' ')}</td>
                  <td className="document-meta-column"><time dateTime={row.date}>{row.dateLabel}</time></td>
                  <td><DocumentProcessingStatus key={`${row.id}/${row.upload.version_id}`} projectId={projectId} upload={row.upload} /></td>
                  <td className="document-version">
                    <div className="document-version-cell">
                      <span>{row.version}</span>
                      <button type="button" className="document-version-history" aria-label={`Version history for ${row.title}`}
                        aria-haspopup="dialog" onClick={() => {
                          setOriginalError('');
                          setVersionHistory(row.upload);
                        }}>Version history</button>
                    </div>
                  </td>
                  <td className="document-actions-cell">
                    <DocumentActions title={row.title} isPdf={row.upload.file_type === 'pdf'}
                      reading={readingOriginal} uploading={Boolean(uploadingFile)}
                      onOpen={() => readOriginal(row.upload, true)}
                      onDownload={() => readOriginal(row.upload, false)}
                      onNewVersion={() => {
                        versionDocumentId.current = row.id;
                        versionInput.current.click();
                      }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!rows.length && !isLoading && !listError && <p className="project-documents-empty">No documents to display.</p>}
      {versionHistory && <DocumentVersions upload={versionHistory} reading={readingOriginal} originalError={originalError}
        onClose={() => setVersionHistory(null)} onOpen={readOriginal} />}
      <dialog ref={previewDialog} className="document-preview" aria-label="Original PDF" onClose={() => setPreview(null)}>
        {preview && <>
          <div className="document-preview-header">
            <h3>{preview.title}</h3>
            <button type="button" className="cancel-project-button" onClick={() => previewDialog.current.close()}>Close</button>
          </div>
          <iframe title={preview.title} src={preview.url} />
        </>}
      </dialog>
    </section>
  );
}

const sections = ['Documents', 'Chats', 'Activity', 'Settings'];

function ProjectSections({ projectId, project, onSave, settingsDisabled }) {
  const id = useId();
  const tabs = useRef(null);
  const [params, setParams] = useSearchParams();
  const selected = sections.findIndex((name) => name.toLowerCase() === params.get('tab'));
  const active = selected < 0 ? 0 : selected;
  const [hasOpenedChats, setHasOpenedChats] = useState(active === 1);

  function selectSection(index) {
    if (index === 1 || active === 1) setHasOpenedChats(true);
    if (active === index) return;
    const next = new URLSearchParams(params);
    if (index > 0) next.set('tab', sections[index].toLowerCase());
    else next.delete('tab');
    setParams(next, { replace: true });
  }

  function moveFocus(event) {
    const destinations = {
      ArrowLeft: (active + sections.length - 1) % sections.length,
      ArrowRight: (active + 1) % sections.length,
      Home: 0,
      End: sections.length - 1,
    };
    const index = destinations[event.key];
    if (index === undefined) return;
    event.preventDefault();
    selectSection(index);
    tabs.current.children[index].focus();
  }

  return (
    <>
      <div className="project-tabs" role="tablist" aria-label="Project sections" ref={tabs} onKeyDown={moveFocus}>
        {sections.map((name, index) => (
          <button key={name} id={`${id}-tab-${index}`} type="button" role="tab"
            aria-controls={`${id}-panel-${index}`} aria-selected={active === index}
            tabIndex={active === index ? 0 : -1} onClick={() => selectSection(index)}>{name}</button>
        ))}
      </div>
      <div id={`${id}-panel-0`} role="tabpanel" aria-labelledby={`${id}-tab-0`} hidden={active !== 0}>
        <div className="project-details-section-title"><h2>Knowledge Base</h2></div>
        <ProjectDocuments projectId={projectId} />
      </div>
      <div id={`${id}-panel-1`} role="tabpanel" aria-labelledby={`${id}-tab-1`} hidden={active !== 1}>
        {(hasOpenedChats || active === 1) && <ProjectChats projectId={projectId} />}
      </div>
      <div id={`${id}-panel-2`} role="tabpanel" aria-labelledby={`${id}-tab-2`} hidden={active !== 2}>
        {active === 2 && <ProjectActivity projectId={projectId} />}
      </div>
      <div id={`${id}-panel-3`} role="tabpanel" aria-labelledby={`${id}-tab-3`} hidden={active !== 3}>
        <ProjectSettings project={project} onSave={onSave} disabled={settingsDisabled} />
      </div>
    </>
  );
}

function ProjectPage({ projectId }) {
  const [project, setProject] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pendingStatus, setPendingStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    getProject(projectId, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setProject(result);
      })
      .catch((requestError) => {
        if (!controller.signal.aborted) setError(formatApiError(requestError));
      });
    return () => controller.abort();
  }, [projectId, attempt]);

  async function changeStatus(event) {
    const status = event.target.value;
    if (isSavingSettings || pendingStatus !== null || status === project.status) return;

    setPendingStatus(status);
    setStatusError('');
    try {
      const updatedProject = await updateProjectStatus(projectId, status);
      setProject(updatedProject);
    } catch (requestError) {
      setStatusError(formatApiError(requestError));
    } finally {
      setPendingStatus(null);
    }
  }

  async function saveSettings(data, { signal }) {
    setIsSavingSettings(true);
    try {
      const result = await updateProject(projectId, data, { signal });
      const updated = { ...project, ...data, ...result };
      if (!signal.aborted) setProject(updated);
      return updated;
    } finally {
      if (!signal.aborted) setIsSavingSettings(false);
    }
  }

  return (
    <div className="project-details-page">
      <Header />
      <main className="project-details-content workspace-container">
        <Link className="project-back-link" to="/home">← Projects</Link>
        {!project && !error && <p role="status">Loading project…</p>}
        {error && (
          <div className="project-details-error" role="alert">
            <p>{error}</p>
            <button type="button" className="cancel-project-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>
          </div>
        )}
        {project && (
          <>
            <div className="project-details-heading">
              <div>
                <h1 className="workspace-title">{project.name}</h1>
                {(project.client_name || project.start_date) && (
                  <p>{[
                    project.client_name,
                    project.start_date && `Started ${dateFormat.format(new Date(project.start_date))}`,
                  ].filter(Boolean).join(' · ')}</p>
                )}
              </div>
              <div className="project-status-control">
                <label htmlFor="project-status-select">Project status</label>
                <select
                  id="project-status-select"
                  className="project-status-select"
                  aria-describedby={statusError ? 'project-status-error' : undefined}
                  value={pendingStatus ?? project.status}
                  disabled={pendingStatus !== null || isSavingSettings}
                  onChange={changeStatus}
                >
                  {Object.entries(projectStatusLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                {pendingStatus !== null && <span role="status">Saving status…</span>}
              </div>
            </div>
            {statusError && (
              <p id="project-status-error" className="project-details-error" role="alert">
                Unable to update project status. {statusError}
              </p>
            )}
            <ProjectSections projectId={projectId} project={project} onSave={saveSettings} settingsDisabled={pendingStatus !== null} />
          </>
        )}
      </main>
    </div>
  );
}

export default function ProjectDetails() {
  const { projectId } = useParams();
  return <ProjectPage key={projectId} projectId={projectId} />;
}
