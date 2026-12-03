import { apiRequest, getApi, getByIdApi, postApi, updateApi, PROJECTS_ENDPOINT } from '../utils';

const PAGE_SIZE = 100;

export async function listProjects(options = {}) {
  const projects = [];
  let page;
  do {
    page = await getApi(PROJECTS_ENDPOINT, {
      ...options,
      params: { limit: PAGE_SIZE, offset: projects.length },
    });
    if (!Array.isArray(page)) {
      throw new Error('The API returned an invalid project list.');
    }
    projects.push(...page);
  } while (page.length === PAGE_SIZE);
  return projects;
}

export function createProject(data) {
  return postApi(PROJECTS_ENDPOINT, { ...data, status: 'discovery' });
}

export function getProject(projectId, options) {
  return getByIdApi(PROJECTS_ENDPOINT, projectId, options);
}

export function updateProject(projectId, data, options) {
  return apiRequest(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}`, {
    ...options, method: 'PATCH', data,
  });
}

export async function listProjectActivity(projectId, { signal } = {}) {
  const events = [];
  let page;
  do {
    page = await getApi(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/activity`, {
      signal,
      params: { limit: PAGE_SIZE, offset: events.length },
    });
    if (!Array.isArray(page)) {
      throw new Error('The API returned an invalid activity list.');
    }
    events.push(...page);
  } while (page.length === PAGE_SIZE);
  return events;
}

export function updateProjectStatus(projectId, status) {
  return updateApi(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/status`, { status });
}

function documentUploadsEndpoint(projectId) {
  return `${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/document-uploads`;
}

export async function listProjectDocumentUploads(projectId, { signal } = {}) {
  const uploads = [];
  let page;
  do {
    page = await getApi(documentUploadsEndpoint(projectId), {
      signal,
      params: { limit: PAGE_SIZE, offset: uploads.length },
    });
    if (!Array.isArray(page)) {
      throw new Error('The API returned an invalid upload list.');
    }
    uploads.push(...page);
  } while (page.length === PAGE_SIZE);
  return uploads;
}

export function uploadProjectDocument(projectId, file, { docId, scope = 'project', chatId, title = file.name, ...options } = {}) {
  if (scope !== 'project' && scope !== 'chat') throw new TypeError('Upload scope must be project or chat.');
  if (scope === 'chat' && !chatId) throw new TypeError('A chat ID is required for chat attachments.');
  const data = new FormData();
  data.append('file', file);
  if (title) data.append('title', title);
  data.append('scope', scope);
  if (scope === 'chat') data.append('chat_id', chatId);
  if (docId) data.append('doc_id', docId);
  return postApi(documentUploadsEndpoint(projectId), data, options);
}

export async function listDocumentVersions(documentId, options) {
  const response = await getApi(`/api/v1/documents/${encodeURIComponent(documentId)}/versions`, options);
  const versions = Array.isArray(response) ? response : response?.versions;
  if (!Array.isArray(versions)) {
    throw new Error('The API returned an invalid version list.');
  }
  return versions;
}

export function getProjectDocumentOriginal(projectId, upload, options) {
  const versionPath = `document-uploads/${encodeURIComponent(upload.doc_id || upload.id)}/versions/${encodeURIComponent(upload.version_id)}`;
  const endpoint = `${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/${versionPath}/original`;
  return getApi(endpoint, { ...options, responseType: 'blob', headers: { accept: 'application/octet-stream, application/pdf' } });
}

export function getDocumentProcessingStatus(projectId, documentId, versionId, options) {
  const versionPath = `document-uploads/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`;
  return getApi(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/${versionPath}/prepare-markdown`, options);
}

export function retryDocumentMarkdown(projectId, documentId, versionId, options) {
  const versionPath = `document-uploads/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}`;
  return postApi(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/${versionPath}/prepare-markdown`, undefined, options);
}

function documentChunksEndpoint(projectId, documentId, versionId) {
  return `${documentUploadsEndpoint(projectId)}/${encodeURIComponent(documentId)}/versions/${encodeURIComponent(versionId)}/chunks`;
}

export function startDocumentChunks(projectId, documentId, versionId, options) {
  return postApi(documentChunksEndpoint(projectId, documentId, versionId), undefined, options);
}

export function getDocumentChunks(projectId, documentId, versionId, options) {
  return getApi(documentChunksEndpoint(projectId, documentId, versionId), options);
}
