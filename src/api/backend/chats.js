import { apiRequest, getApi, postApi, PROJECTS_ENDPOINT } from '../utils';
import { getProjectDocumentOriginal } from './projects';

const PAGE_SIZE = 100;
export const NEW_CHAT_TITLE = 'New chat';

export function chatDisplayTitle(title) {
  const name = title?.trim();
  return !name || name === 'Postman chat' ? NEW_CHAT_TITLE : name;
}

function projectChatsEndpoint(projectId) {
  return `${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/chats`;
}

function chatEndpoint(chatId) {
  return `/api/v1/chats/${encodeURIComponent(chatId)}`;
}

async function listPages(endpoint, { signal, params } = {}) {
  const items = [];
  let page;
  do {
    page = await getApi(endpoint, {
      signal,
      params: { ...params, limit: PAGE_SIZE, offset: items.length },
    });
    if (!Array.isArray(page)) throw new Error('The API returned an invalid list.');
    items.push(...page);
  } while (page.length === PAGE_SIZE);
  return items;
}

export function listProjectChats(projectId, options) {
  return listPages(projectChatsEndpoint(projectId), options);
}

export function createProjectChat(projectId, title, options) {
  return postApi(projectChatsEndpoint(projectId), { title }, options);
}

export function getChat(chatId, options) {
  return getApi(chatEndpoint(chatId), options);
}

export function renameChat(chatId, title) {
  return apiRequest(chatEndpoint(chatId), { method: 'PATCH', data: { title } });
}

export function listChatMessages(chatId, options) {
  return listPages(`${chatEndpoint(chatId)}/messages`, options);
}

export async function listChatFiles(projectId, chatId, options) {
  const endpoint = `${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/documents`;
  const documents = await listPages(endpoint, { ...options, params: { scope: 'chat' } });
  return documents.filter((document) => document.chat_id === chatId && document.state === 'active');
}

export async function getChatFileOriginal(projectId, document, options = {}) {
  const docId = document.doc_id || document.id;
  const endpoint = `${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/document-uploads/${encodeURIComponent(docId)}/versions`;
  const versions = await getApi(endpoint, { ...options, params: { limit: 1, offset: 0 } });
  if (!Array.isArray(versions) || !versions.length) throw new Error('No original file is available for this document.');
  const version = versions[0];
  const blob = await getProjectDocumentOriginal(projectId, { ...version, doc_id: docId }, options);
  return { blob, version };
}

export function publishChatFile(projectId, documentId, options) {
  return postApi(`${PROJECTS_ENDPOINT}/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(documentId)}/publish`, {}, options);
}

export function sendChatMessage(chatId, content, requestId, { projectId } = {}) {
  if (projectId && process.env.REACT_APP_CHAT_USE_RUNS_PROXY !== 'false') {
    return postApi('/v1/runs', {
      request_id: requestId,
      project_id: projectId,
      chat_id: chatId,
      message: content,
      auto_approve: true,
      doc_filter: { project_id: projectId, chat_id: chatId, doc_ids: null },
      skill: process.env.REACT_APP_CHAT_RUN_SKILL || 'sow-stakeholder-register',
    });
  }
  return postApi(`${chatEndpoint(chatId)}/messages`, { content }, { headers: { 'Idempotency-Key': requestId } });
}

function chatRunEndpoint(chatId, runId) {
  return `${chatEndpoint(chatId)}/runs/${encodeURIComponent(runId)}`;
}

export function getChatRun(chatId, runId, options) {
  return getApi(chatRunEndpoint(chatId, runId), options);
}

export function answerChatRun(chatId, runId, input) {
  return postApi(`${chatRunEndpoint(chatId, runId)}/input`, input);
}
