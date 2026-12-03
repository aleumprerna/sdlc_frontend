import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { answerChatRun, chatDisplayTitle, getChat, getChatRun, listChatFiles, listChatMessages, NEW_CHAT_TITLE, renameChat, sendChatMessage } from '../api/backend/chats';
import { getProject, listProjectDocumentUploads, uploadProjectDocument } from '../api/backend/projects';
import { formatApiError } from '../api/utils';
import Header from './Header';
import ChatFileCard from './ChatFileCard';
import ChatMarkdown from './ChatMarkdown';
import './ChatPage.css';

const RUN_POLL_INTERVAL = 1500;
const RUN_POLL_LIMIT = 60;
const CHAT_TITLE_LENGTH = 72;

function titleFromMessage(content) {
  const title = content.trim().replace(/\s+/g, ' ');
  const characters = Array.from(title);
  if (characters.length <= CHAT_TITLE_LENGTH) return title;
  return `${characters.slice(0, CHAT_TITLE_LENGTH - 1).join('').trimEnd()}…`;
}

function ChatFileList({ projectId, chatId, projectFiles = false, refresh = 0, onPublished }) {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setError('');
    const request = projectFiles
      ? listProjectDocumentUploads(projectId, options)
      : listChatFiles(projectId, chatId, options);
    request.then((result) => {
      if (!controller.signal.aborted) setFiles(result);
    }).catch((requestError) => {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    });
    return () => controller.abort();
  }, [projectId, chatId, projectFiles, attempt, refresh]);

  return (
    <section className="chat-file-list">
      <h2>{projectFiles ? 'Project documents' : 'Files in this chat'}</h2>
      {!projectFiles && <p className="chat-file-help">Only this chat can see these files. Publish a file to share it with the project.</p>}
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button className="cancel-project-button" type="button" onClick={() => {
            setError('');
            setAttempt((value) => value + 1);
          }}>Retry</button>
        </>
      ) : !files ? (
        <p role="status">{projectFiles ? 'Loading project documents…' : 'Loading chat files…'}</p>
      ) : files.length ? (
        projectFiles ? <ul>{files.map((file) => <li key={file.doc_id || file.id}>{file.title || 'Untitled document'}</li>)}</ul>
          : <div className="chat-file-cards">{files.map((file) => (
            <ChatFileCard key={file.doc_id || file.id} file={file} projectId={projectId} onPublished={onPublished} />
          ))}</div>
      ) : (
        <p>{projectFiles ? 'No project documents yet.' : 'No files in this chat.'}</p>
      )}
    </section>
  );
}

function ChatConversation({ projectId, chatId, onFirstMessage, onFileUploaded }) {
  const [messages, setMessages] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [runId, setRunId] = useState(null);
  const [question, setQuestion] = useState(null);
  const [runError, setRunError] = useState('');
  const [runAttempt, setRunAttempt] = useState(0);
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const fileInput = useRef(null);
  const uploadRequest = useRef(null);
  const requestKey = useRef(null);
  const transcript = useRef(null);

  useEffect(() => () => uploadRequest.current?.abort(), []);

  async function attachFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadRequest.current || isSending || !messages || (runId && !question)) return;
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploadingFile(file.name);
    setUploadError('');
    setUploadNotice('');
    try {
      await uploadProjectDocument(projectId, file, { scope: 'chat', chatId, signal: controller.signal });
      if (!controller.signal.aborted) {
        setUploadNotice(`Attached ${file.name}.`);
        onFileUploaded();
      }
    } catch (error) {
      if (!controller.signal.aborted) setUploadError(`Unable to attach ${file.name}. ${formatApiError(error)}`);
    } finally {
      uploadRequest.current = null;
      if (!controller.signal.aborted) setUploadingFile('');
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    listChatMessages(chatId, { signal: controller.signal }).then((history) => {
      if (controller.signal.aborted) return;
      setMessages(history);
      onFirstMessage(history.find((message) => message.role === 'user')?.content || '');
      const activeReply = history.find((message) => message.role === 'assistant' && message.status === 'streaming');
      setRunId(activeReply?.run_id || null);
    }).catch((error) => {
      if (!controller.signal.aborted) setHistoryError(formatApiError(error));
    });
    return () => controller.abort();
  }, [chatId, historyAttempt, onFirstMessage]);

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    let nextPoll;
    let checks = 0;

    async function poll() {
      try {
        const turn = await getChatRun(chatId, runId, { signal: controller.signal });
        if (controller.signal.aborted) return;
        checks += 1;
        if (turn.status === 'queued' || turn.status === 'running') {
          if (checks < RUN_POLL_LIMIT) {
            nextPoll = window.setTimeout(poll, RUN_POLL_INTERVAL);
          } else {
            setRunError('The assistant is still working. Check again to resume waiting.');
          }
          return;
        }
        const pendingQuestion = turn.status === 'waiting_for_user' ? turn.pending_question : null;
        if (turn.status === 'waiting_for_user' && !pendingQuestion?.text) {
          setRunError('The assistant is waiting for input. Check again to load its question.');
          return;
        }
        const reply = pendingQuestion
          ? { ...turn.assistant_message, content: pendingQuestion.text }
          : turn.assistant_message;
        setMessages((current) => [...current.filter((message) => message.id !== reply.id), reply]);
        if (pendingQuestion) {
          setQuestion(pendingQuestion);
          return;
        }

        // The run already returned the saved reply. Keep it visible if refreshing history fails.
        try {
          const history = await listChatMessages(chatId, { signal: controller.signal });
          if (!controller.signal.aborted && history.some((message) => message.id === reply.id && message.status !== 'streaming')) {
            setMessages(history);
          }
        } catch {
          // The transcript will load again the next time this chat opens.
        } finally {
          if (!controller.signal.aborted) setRunId(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setRunError(`Unable to check for a reply. ${formatApiError(error)}`);
      }
    }

    poll();
    return () => {
      controller.abort();
      window.clearTimeout(nextPoll);
    };
  }, [chatId, runId, runAttempt]);

  useEffect(() => {
    transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages]);

  async function send(inputType) {
    const content = draft.trim();
    if (isSending || uploadRequest.current || !messages || (runId && !question)) return;
    if ((inputType === 'answer' || inputType === 'change_plan' || !inputType) && !content) return;
    setIsSending(true);
    setSendError('');
    try {
      if (question) {
        const key = JSON.stringify([runId, question.question_id, inputType, content]);
        if (requestKey.current?.key !== key) requestKey.current = { key, id: crypto.randomUUID() };
        await answerChatRun(chatId, runId, {
          input_id: requestKey.current.id,
          question_id: question.question_id,
          plan_version: question.plan_version,
          type: inputType,
          ...(inputType === 'answer' || inputType === 'change_plan' ? { text: content } : {}),
        });
        setQuestion(null);
        setRunAttempt((value) => value + 1);
      } else {
        if (requestKey.current?.key !== content) requestKey.current = { key: content, id: crypto.randomUUID() };
        const message = await sendChatMessage(chatId, content, requestKey.current.id);
        if (!messages.some((item) => item.role === 'user')) onFirstMessage(message.content);
        setMessages((current) => [...current.filter((item) => item.id !== message.id), message]);
        setRunId(message.run_id || null);
      }
      requestKey.current = null;
      setDraft('');
    } catch (error) {
      setSendError(formatApiError(error));
    } finally {
      setIsSending(false);
    }
  }

  const awaitingReply = Boolean(runId && !question);
  const isApproval = question?.kind === 'approve_plan';

  return (
    <section className="chat-conversation" aria-label="Conversation">
      <div className="chat-transcript" ref={transcript} role="log" aria-label="Chat messages">
        {historyError ? (
          <div className="chat-error" role="alert">
            <p>Unable to load messages. {historyError}</p>
            <button className="cancel-project-button" type="button" onClick={() => {
              setHistoryError('');
              setHistoryAttempt((value) => value + 1);
            }}>Retry</button>
          </div>
        ) : !messages ? (
          <p role="status">Loading messages…</p>
        ) : messages.length === 0 && (
          <p className="chat-welcome">Ask a question about this project.</p>
        )}
        {messages?.filter((message) => message.content).map((message) => (
          <article className={`chat-message chat-message-${message.role}`} key={message.id}>
            <strong>{message.role === 'user' ? 'You' : 'Assistant'}</strong>
            {message.role === 'assistant'
              ? <ChatMarkdown content={message.content} />
              : <p>{message.content}</p>}
          </article>
        ))}
        {awaitingReply && !runError && <p role="status">Waiting for a reply…</p>}
        {runError && (
          <div className="chat-error" role="alert">
            <p>{runError}</p>
            <button className="cancel-project-button" type="button" onClick={() => {
              setRunError('');
              setRunAttempt((value) => value + 1);
            }}>Check again</button>
          </div>
        )}
      </div>
      <form className="chat-composer" onSubmit={(event) => {
        event.preventDefault();
        send(question ? (isApproval ? 'change_plan' : 'answer') : undefined);
      }}>
        {sendError && <p className="chat-error" role="alert">Unable to send. {sendError}</p>}
        {uploadError && <p className="chat-error" role="alert">{uploadError}</p>}
        {(uploadingFile || uploadNotice) && (
          <p className="chat-upload-status" role="status">{uploadingFile ? `Uploading ${uploadingFile}…` : uploadNotice}</p>
        )}
        {isApproval && (
          <div className="chat-approval-actions">
            <button className="cancel-project-button" type="button" disabled={isSending || Boolean(uploadingFile)} onClick={() => send('approve')}>Approve plan</button>
            <button className="cancel-project-button" type="button" disabled={isSending || Boolean(uploadingFile)} onClick={() => send('reject')}>Reject plan</button>
          </div>
        )}
        <div className="chat-composer-controls">
          <textarea aria-label={isApproval ? 'Request plan changes' : 'Message'} rows={2} maxLength={20000}
            placeholder={isApproval ? 'Describe what should change' : 'Ask a question'} value={draft}
            disabled={!messages || awaitingReply || isSending} onChange={(event) => setDraft(event.target.value)} />
          <input ref={fileInput} type="file" hidden aria-label="Chat attachment" onChange={attachFile}
            disabled={!messages || awaitingReply || isSending || Boolean(uploadingFile)} />
          <button className="cancel-project-button chat-attach-button" type="button" aria-label="Attach file" title="Attach file"
            disabled={!messages || awaitingReply || isSending || Boolean(uploadingFile)} onClick={() => fileInput.current?.click()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m21 11-8.3 8.3a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.3-8.3" />
            </svg>
          </button>
          <button className="button-primary" type="submit" disabled={!messages || awaitingReply || isSending || Boolean(uploadingFile) || !draft.trim()}>
            {isSending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
    </section>
  );
}

function ChatWorkspace({ projectId, chatId }) {
  const [workspace, setWorkspace] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [firstMessage, setFirstMessage] = useState('');
  const [titleError, setTitleError] = useState('');
  const [titleAttempt, setTitleAttempt] = useState(0);
  const [filesRefresh, setFilesRefresh] = useState(0);
  const [publishNotice, setPublishNotice] = useState('');
  const chatsPath = `/projects/${encodeURIComponent(projectId)}?tab=chats`;
  const savedTitle = chatDisplayTitle(workspace?.chat.title);
  const messageTitle = chatDisplayTitle(titleFromMessage(firstMessage));
  const generatedTitle = savedTitle === NEW_CHAT_TITLE && messageTitle !== NEW_CHAT_TITLE ? messageTitle : null;

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([getProject(projectId, options), getChat(chatId, options)]).then(([project, chat]) => {
      if (controller.signal.aborted) return;
      if (chat.project_id !== projectId) throw new Error('This chat does not belong to this project.');
      setWorkspace({ project, chat });
    }).catch((requestError) => {
      if (!controller.signal.aborted) setError(formatApiError(requestError));
    });
    return () => controller.abort();
  }, [projectId, chatId, attempt]);

  useEffect(() => {
    if (!generatedTitle) return;
    let active = true;
    renameChat(chatId, generatedTitle).then((chat) => {
      if (active) setWorkspace((current) => ({ ...current, chat }));
    }).catch((requestError) => {
      if (active) setTitleError(formatApiError(requestError));
    });
    return () => { active = false; };
  }, [chatId, generatedTitle, titleAttempt]);

  return (
    <div className="chat-page">
      <Header />
      <main className="chat-content workspace-container">
        <Link className="project-back-link" to={chatsPath}>← {workspace ? `${workspace.project.name} / Chats` : 'Project chats'}</Link>
        {error ? (
          <div className="chat-error" role="alert">
            <p>Unable to open this chat. {error}</p>
            <button className="cancel-project-button" type="button" onClick={() => {
              setError('');
              setAttempt((value) => value + 1);
            }}>Retry</button>
          </div>
        ) : !workspace ? (
          <p role="status">Opening chat…</p>
        ) : (
          <>
            <h1 className="workspace-title">{generatedTitle || savedTitle}</h1>
            {titleError && (
              <div className="chat-error" role="alert">
                <p>Unable to save the chat title. {titleError}</p>
                <button type="button" className="cancel-project-button" onClick={() => {
                  setTitleError('');
                  setTitleAttempt((value) => value + 1);
                }}>Retry title save</button>
              </div>
            )}
            <div className="chat-layout">
              <ChatConversation projectId={projectId} chatId={chatId} onFirstMessage={setFirstMessage}
                onFileUploaded={() => setFilesRefresh((value) => value + 1)} />
              <aside className="chat-sidebar" aria-label="Chat and project files">
                {publishNotice && <p className="chat-publish-status" role="status">{publishNotice}</p>}
                <ChatFileList projectId={projectId} chatId={chatId} refresh={filesRefresh} onPublished={(title) => {
                  setPublishNotice(`Published ${title} to the project.`);
                  setFilesRefresh((value) => value + 1);
                }} />
                <ChatFileList projectId={projectId} chatId={chatId} projectFiles refresh={filesRefresh} />
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

export default function ChatPage() {
  const { projectId, chatId } = useParams();
  return <ChatWorkspace key={`${projectId}/${chatId}`} projectId={projectId} chatId={chatId} />;
}
