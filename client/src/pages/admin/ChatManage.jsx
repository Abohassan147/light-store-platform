import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { apiErrorMessage } from '../../api/axios';
import { useToast } from '../../components/ToastProvider';
import { userAvatarUrl } from '../../lib/avatar';
import { ChatIcon } from '../../components/icons';

// Admin inbox for in-site conversations: master (list) / detail (thread).
// Polling like the customer widget — list every 15s, open thread every 5s.
const LIST_POLL_MS = 15000;
const THREAD_POLL_MS = 5000;

const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString('ar', { month: 'short', day: 'numeric' });

function MessageBubble({ msg }) {
  if (msg.authorType === 'system') {
    return (
      <div className="mx-auto max-w-[90%] rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2 text-center text-xs leading-relaxed text-neutral-400 whitespace-pre-wrap">
        {msg.body}
      </div>
    );
  }
  const mine = msg.authorType === 'staff';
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
        <p className="mb-0.5 text-[10px] font-bold text-gold">
          {msg.authorName || (mine ? 'الإدارة' : 'العميل')}
        </p>
        {msg.body}
      </div>
      <span className="mt-0.5 px-1 text-[10px] text-neutral-600">{fmtTime(msg.createdAt)}</span>
    </div>
  );
}

export default function ChatManage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusTab, setStatusTab] = useState('open');
  const [conversations, setConversations] = useState(null);
  const [activeId, setActiveId] = useState(searchParams.get('c') || null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef(null);

  const activeConv = (conversations || []).find((c) => c._id === activeId);

  const loadConversations = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/admin/conversations', {
        params: { status: statusTab },
      });
      setConversations(data);
    } catch {
      setConversations((prev) => prev || []);
    }
  }, [statusTab]);

  useEffect(() => {
    setConversations(null);
    loadConversations();
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') loadConversations();
    }, LIST_POLL_MS);
    return () => clearInterval(id);
  }, [loadConversations]);

  // Keep ?c= in sync so the Discord-log deep link and refreshes both work
  useEffect(() => {
    setSearchParams(activeId ? { c: activeId } : {}, { replace: true });
  }, [activeId, setSearchParams]);

  // Thread: initial load + mark read, then cursor-poll
  useEffect(() => {
    if (!activeId) return undefined;
    let stopped = false;
    let lastId = null;

    const load = async () => {
      try {
        const { data } = await api.get(`/chat/admin/conversations/${activeId}/messages`);
        if (stopped) return;
        setMessages(data);
        lastId = data.length ? data[data.length - 1]._id : null;
        await api.post(`/chat/admin/conversations/${activeId}/read`);
      } catch (err) {
        if (!stopped) toast.error(apiErrorMessage(err, 'تعذّر تحميل المحادثة'));
      }
    };
    const poll = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { data } = await api.get(`/chat/admin/conversations/${activeId}/messages`, {
          params: lastId ? { after: lastId } : {},
        });
        if (stopped || !data.length) return;
        setMessages((prev) => [...prev, ...data]);
        lastId = data[data.length - 1]._id;
        api.post(`/chat/admin/conversations/${activeId}/read`).catch(() => {});
      } catch {
        // transient — next tick retries
      }
    };

    setMessages([]);
    load();
    const id = setInterval(poll, THREAD_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const send = async () => {
    const body = input.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const { data } = await api.post(`/chat/admin/conversations/${activeId}/messages`, { body });
      setMessages((prev) => [...prev, data]);
      setInput('');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذّر إرسال الرسالة'));
    } finally {
      setSending(false);
    }
  };

  const setStatus = async (action) => {
    try {
      await api.post(`/chat/admin/conversations/${activeId}/${action}`);
      toast.success(action === 'close' ? 'أُغلقت المحادثة' : 'أُعيد فتح المحادثة');
      loadConversations();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'تعذّر تغيير حالة المحادثة'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-black text-white">محادثات الموقع</h1>
        <div className="flex gap-1 rounded-xl border border-white/10 p-1">
          {[
            ['open', 'مفتوحة'],
            ['closed', 'مغلقة'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setStatusTab(key);
                setActiveId(null);
              }}
              className={`rounded-lg px-4 py-1.5 text-xs font-bold transition ${
                statusTab === key ? 'bg-gold/15 text-gold' : 'text-neutral-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[320px,1fr]">
        {/* Conversation list */}
        <div className="panel max-h-[70vh] overflow-y-auto !p-0">
          {conversations === null ? (
            <p className="py-10 text-center text-sm text-neutral-500">جارٍ التحميل…</p>
          ) : conversations.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-neutral-500">
              لا توجد محادثات {statusTab === 'open' ? 'مفتوحة' : 'مغلقة'}
            </p>
          ) : (
            conversations.map((c) => (
              <button
                key={c._id}
                type="button"
                onClick={() => setActiveId(c._id)}
                className={`flex w-full items-center gap-3 border-b border-white/5 px-4 py-3 text-start transition hover:bg-white/5 ${
                  c._id === activeId ? 'bg-gold/5' : ''
                }`}
              >
                <img
                  src={userAvatarUrl(c.user)}
                  alt=""
                  className="h-9 w-9 shrink-0 rounded-full border border-white/10"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold text-white">
                      {c.user?.globalName || c.user?.username || 'عميل'}
                    </span>
                    {c.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-gold" />}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-neutral-500" dir="auto">
                    {c.type === 'order' ? `طلب ${c.orderNumber} — ` : ''}
                    {c.lastMessagePreview || c.subject}
                  </span>
                </span>
                <span className="shrink-0 text-[10px] text-neutral-600">
                  {fmtDate(c.lastMessageAt)}
                </span>
              </button>
            ))
          )}
        </div>

        {/* Thread */}
        <div className="panel flex max-h-[70vh] min-h-96 flex-col !p-0">
          {!activeId ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-neutral-500">
              <ChatIcon className="h-10 w-10" />
              <p className="text-sm">اختر محادثة من القائمة</p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
                <p className="min-w-0 flex-1 truncate text-sm font-extrabold text-white">
                  {activeConv
                    ? activeConv.type === 'order'
                      ? `طلب ${activeConv.orderNumber} — ${activeConv.subject}`
                      : activeConv.subject || 'محادثة دعم'
                    : 'محادثة'}
                </p>
                {activeConv &&
                  (activeConv.status === 'open' ? (
                    <button
                      type="button"
                      onClick={() => setStatus('close')}
                      className="shrink-0 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-bold text-red-400 transition hover:bg-red-500/10"
                    >
                      إغلاق
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setStatus('reopen')}
                      className="shrink-0 rounded-lg border border-gold/30 px-3 py-1.5 text-xs font-bold text-gold transition hover:bg-gold/10"
                    >
                      إعادة فتح
                    </button>
                  ))}
              </div>
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
                {messages.map((m) => (
                  <MessageBubble key={m._id} msg={m} />
                ))}
                <div ref={bottomRef} />
              </div>
              {activeConv?.status === 'open' && (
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
                    placeholder="اكتب ردك…"
                    className="input input-sm max-h-28 flex-1 resize-none"
                    dir="auto"
                  />
                  <button
                    type="button"
                    onClick={send}
                    disabled={sending || !input.trim()}
                    className="btn-gold shrink-0 px-4 py-2 text-sm disabled:opacity-50"
                  >
                    إرسال
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
