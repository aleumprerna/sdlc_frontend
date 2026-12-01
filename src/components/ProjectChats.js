import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { chatDisplayTitle, createProjectChat, listProjectChats, NEW_CHAT_TITLE } from '../api/backend/chats';
import { formatApiError } from '../api/utils';
import './ProjectChats.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export default function ProjectChats({ projectId }) {
  const navigate = useNavigate();
  const createRequest = useRef(null);
  const [chats, setChats] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [listAttempt, setListAttempt] = useState(0);
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const chatPath = (chatId) => `/projects/${encodeURIComponent(projectId)}/chats/${encodeURIComponent(chatId)}`;

  useEffect(() => {
    const controller = new AbortController();
    listProjectChats(projectId, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setChats(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setListError(formatApiError(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [projectId, listAttempt]);

  useEffect(() => () => createRequest.current?.abort(), []);

  function retryList() {
    setListError('');
    setIsLoading(true);
    setListAttempt((attempt) => attempt + 1);
  }

  async function handleNewChat() {
    if (createRequest.current || isLoading) return;
    const controller = new AbortController();
    createRequest.current = controller;
    setIsCreating(true);
    setCreateError('');
    try {
      const chat = await createProjectChat(projectId, NEW_CHAT_TITLE, { signal: controller.signal });
      if (!controller.signal.aborted) navigate(chatPath(chat.id));
    } catch (error) {
      if (!controller.signal.aborted) setCreateError(formatApiError(error));
    } finally {
      createRequest.current = null;
      if (!controller.signal.aborted) setIsCreating(false);
    }
  }

  return (
    <div className="project-chats">
      <div className="project-chats-heading project-details-section-title">
        <h2>Chats in this project</h2>
        <button className="button-primary" type="button" disabled={isCreating || isLoading} onClick={handleNewChat}>
          {isCreating ? 'Creating chat…' : '+ New chat'}
        </button>
      </div>
      {createError && <p className="project-details-error" role="alert">Unable to create chat. {createError}</p>}
      {listError && (
        <div className="project-details-error" role="alert">
          <p>Unable to load chats. {listError}</p>
          <button className="cancel-project-button" type="button" onClick={retryList} disabled={isCreating}>Retry</button>
        </div>
      )}
      {isLoading && <p role="status">Loading chats…</p>}
      {chats.length > 0 && (
        <div className="project-chat-table">
          <table aria-label="Project chats">
            <thead><tr><th scope="col">Chat</th><th scope="col">Started by</th><th scope="col">Updated</th></tr></thead>
            <tbody>
              {chats.map((chat) => (
                <tr key={chat.id}>
                  <th scope="row"><Link to={chatPath(chat.id)}>{chatDisplayTitle(chat.title)}</Link></th>
                  <td>You</td>
                  <td><time dateTime={chat.updated_at}>{dateFormat.format(new Date(chat.updated_at))}</time></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!isLoading && !listError && chats.length === 0 && <p className="project-documents-empty">No chats yet. Select New chat to start one.</p>}
    </div>
  );
}
