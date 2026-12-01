import { apiRequest, getApi, postApi, PROJECTS_ENDPOINT } from '../utils';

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

export function sendChatMessage(chatId, content, requestId) {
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
