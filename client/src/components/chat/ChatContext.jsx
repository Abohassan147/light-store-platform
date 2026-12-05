import { createContext, useContext, useCallback, useEffect, useState } from 'react';
import api from '../../api/axios';
import { useUser } from '../../context/UserContext';

// In-site chat state: widget open/closed, which conversation is active, and
// the unread badge. Polling only (no websockets — see server notes): the
// badge polls every 20s while the tab is visible; the open thread polls
// faster inside ChatWindow.
const ChatContext = createContext(null);

const UNREAD_POLL_MS = 20000;

export function ChatProvider({ children }) {
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState(null); // null → list view
  const [unread, setUnread] = useState(0);

  const refreshUnread = useCallback(async () => {
    try {
      const { data } = await api.get('/chat/unread');
      setUnread(data?.count || 0);
    } catch {
      // Badge is best-effort — never surface polling noise
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setUnread(0);
      setOpen(false);
      return undefined;
    }
    const tick = () => {
      if (document.visibilityState === 'visible') refreshUnread();
    };
    tick();
    const id = setInterval(tick, UNREAD_POLL_MS);
    return () => clearInterval(id);
  }, [user, refreshUnread]);

  const openChat = useCallback((conversationId = null) => {
    setActiveId(conversationId);
    setOpen(true);
  }, []);

  const closeChat = useCallback(() => setOpen(false), []);

  return (
    <ChatContext.Provider
      value={{
        open,
        openChat,
        closeChat,
        activeId,
        setActiveId,
        unread,
        refreshUnread,
        loggedIn: !!user,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

const NOOP = {
  open: false,
  openChat: () => {},
  closeChat: () => {},
  activeId: null,
  setActiveId: () => {},
  unread: 0,
  refreshUnread: () => {},
  loggedIn: false,
};

export function useChat() {
  return useContext(ChatContext) || NOOP;
}
