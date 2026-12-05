import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api, { apiErrorMessage } from '../../api/axios';
import { useChat } from './ChatContext';
import { CloseIcon, ChevronRightIcon, TicketIcon } from '../icons';
import { formatDate, formatTime } from '../../lib/dates';
import { chatMessageText } from '../../lib/chatMessages';

const THREAD_POLL_MS = 5000;

const fmtTime = (iso) => formatTime(iso, { hour: '2-digit', minute: '2-digit' });
const fmtDate = (iso) => formatDate(iso, { month: 'short', day: 'numeric' });

function ConversationRow({ conv, onOpen }) {
  const { t } = useTranslation('common');
  return (
    <button
      type="button"
      onClick={() => onOpen(conv._id)}
      className="flex w-full items-center gap-3 border-b border-white/5 px-4 py-3 text-start transition hover:bg-white/5"
    >
      <span className="icon-tile h-10 w-10 shrink-0">
        <TicketIcon className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-bold text-white">
            {conv.type === 'order'
              ? t('chat.orderConversation', { number: conv.orderNumber })
              : conv.subject || t('chat.supportConversation')}
          </span>
          {conv.status === 'closed' && (
            <span className="shrink-0 text-[10px] text-neutral-500">{t('chat.closed')}</span>
          )}
          {conv.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-gold" />}
        </span>
        <span className="mt-0.5 block truncate text-xs text-neutral-500" dir="auto">
          {conv.lastMessagePreview || conv.subject}
        </span>
      </span>
      <span className="shrink-0 text-[10px] text-neutral-600">{fmtDate(conv.lastMessageAt)}</span>
    </button>
  );
}

function MessageBubble({ msg }) {
  const { t } = useTranslation('common');
  if (msg.authorType === 'system') {
    // Known systemCode → the visitor's language; otherwise the stored Arabic
    // body (lib/chatMessages.js). Rendered as a text node — never HTML.
    return (
      <div className="mx-auto max-w-[90%] rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2 text-center text-xs leading-relaxed text-neutral-400 whitespace-pre-wrap">
        {chatMessageText(msg, t)}
      </div>
    );
  }
  const mine = msg.authorType === 'customer';
  return (
    <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words ${
          mine
            ? 'rounded-be-md border border-gold/25 bg-gold/10 text-gold-light'
            : 'rounded-bs-md border border-white/10 bg-white/5 text-neutral-200'
        }`}
        dir="auto"
      >
        {!mine && (
          <p className="mb-0.5 text-[10px] font-bold text-gold">
            {msg.authorName || t('chat.team')}
          </p>
        )}
        {msg.body}
      </div>
      <span className="mt-0.5 px-1 text-[10px] text-neutral-600">{fmtTime(msg.createdAt)}</span>
    </div>
  );
}

export default function ChatWindow() {
  const { t } = useTranslation('common');
  const { closeChat, activeId, setActiveId, refreshUnread } = useChat();
  const [conversations, setConversations] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef(null);
  const activeConv = (conversations || []).find((c) => c._id === activeId);

  const loadConversations = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/conversations');
      setConversations(data);
    } catch {
      setConversations([]);
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Thread: initial load + mark read, then cursor-poll every 5s
  useEffect(() => {
    if (!activeId) return undefined;
    let stopped = false;
    let lastId = null;

    const load = async () => {
      try {
        const { data } = await api.get(`/chat/conversations/${activeId}/messages`);
        if (stopped) return;
        setMessages(data);
        lastId = data.length ? data[data.length - 1]._id : null;
        await api.post(`/chat/conversations/${activeId}/read`);
        refreshUnread();
      } catch (err) {
        if (!stopped) setError(apiErrorMessage(err, t('chat.loadFailed')));
      }
    };
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { data } = await api.get(`/chat/conversations/${activeId}/messages`, {
          params: lastId ? { after: lastId } : {},
        });
        if (stopped || !data.length) return;
        setMessages((prev) => [...prev, ...data]);
        lastId = data[data.length - 1]._id;
        api.post(`/chat/conversations/${activeId}/read`).catch(() => {});
        refreshUnread();
      } catch {
        // Poll errors are transient — next tick retries
      }
    };

    setMessages([]);
    setError('');
    load();
    const id = setInterval(poll, THREAD_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [activeId, refreshUnread]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const send = async () => {
    const body = input.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      const { data } = await api.post(`/chat/conversations/${activeId}/messages`, { body });
      setMessages((prev) => [...prev, data]);
      setInput('');
    } catch (err) {
      setError(apiErrorMessage(err, t('chat.sendFailed')));
    } finally {
      setSending(false);
    }
  };

  const startSupport = async () => {
    setError('');
    try {
      const { data } = await api.post('/chat/conversations', {});
      await loadConversations();
      setActiveId(data._id);
    } catch (err) {
      setError(apiErrorMessage(err, t('chat.openFailed')));
    }
  };

  return (
    <div className="fixed inset-x-3 bottom-20 z-50 flex max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-white/10 bg-coal shadow-2xl sm:inset-x-auto sm:end-4 sm:w-96">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-white/10 bg-night/60 px-4 py-3">
        {activeId && (
          <button
            type="button"
            onClick={() => {
              setActiveId(null);
              loadConversations();
            }}
            className="text-neutral-400 transition hover:text-white"
            aria-label={t('actions.back')}
          >
            <ChevronRightIcon className="h-5 w-5 ltr:rotate-180" />
          </button>
        )}
        <p className="flex-1 truncate text-sm font-extrabold text-white">
          {activeId
            ? activeConv
              ? activeConv.type === 'order'
                ? t('chat.orderConversation', { number: activeConv.orderNumber })
                : activeConv.subject || t('chat.supportConversation')
              : t('chat.conversation')
            : t('chat.yourConversations')}
        </p>
        <button
          type="button"
          onClick={closeChat}
          className="text-neutral-400 transition hover:text-white"
          aria-label={t('actions.close')}
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      </div>

      {error && (
        <p className="border-b border-red-500/20 bg-red-500/10 px-4 py-2 text-xs text-red-400">
          {error}
        </p>
      )}

      {!activeId ? (
        /* List view */
        <div className="flex min-h-48 flex-1 flex-col overflow-y-auto">
          {conversations === null ? (
            <p className="py-10 text-center text-sm text-neutral-500">{t('loading')}</p>
          ) : conversations.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm leading-relaxed text-neutral-500">
              {t('chat.empty')}
            </p>
          ) : (
            conversations.map((c) => <ConversationRow key={c._id} conv={c} onOpen={setActiveId} />)
          )}
          <div className="mt-auto border-t border-white/5 p-3">
            <button type="button" onClick={startSupport} className="btn-gold w-full text-sm">
              {t('chat.newSupport')}
            </button>
          </div>
        </div>
      ) : (
        /* Thread view */
        <>
          <div className="flex min-h-48 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {messages.map((m) => (
              <MessageBubble key={m._id} msg={m} />
            ))}
            <div ref={bottomRef} />
          </div>
          {activeConv?.status === 'closed' ? (
            <p className="border-t border-white/10 px-4 py-3 text-center text-xs text-neutral-500">
              {t('chat.closedNotice')}
            </p>
          ) : (
            <div className="flex items-end gap-2 border-t border-white/10 p-3">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={1}
                maxLength={2000}
                placeholder={t('chat.inputPlaceholder')}
                className="input input-sm max-h-28 flex-1 resize-none"
                dir="auto"
              />
              <button
                type="button"
                onClick={send}
                disabled={sending || !input.trim()}
                className="btn-gold shrink-0 px-4 py-2 text-sm disabled:opacity-50"
              >
                {t('chat.send')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
