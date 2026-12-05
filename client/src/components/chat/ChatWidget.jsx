import { useTranslation } from 'react-i18next';
import { useChat } from './ChatContext';
import ChatWindow from './ChatWindow';
import { ChatIcon, CloseIcon } from '../icons';

// Floating chat bubble — storefront only (mounted in Layout, which admin
// routes live outside of), logged-in customers only. z-50 sits above the
// sticky navbar (z-40).
export default function ChatWidget() {
  const { t } = useTranslation('common');
  const { open, openChat, closeChat, unread, loggedIn } = useChat();
  if (!loggedIn) return null;

  return (
    <>
      {open && <ChatWindow />}
      <button
        type="button"
        onClick={() => (open ? closeChat() : openChat())}
        className="fixed bottom-4 end-4 z-50 flex h-14 w-14 items-center justify-center rounded-full border border-gold/40 bg-gradient-to-l from-gold-dark to-gold text-night shadow-gold transition hover:scale-105"
        aria-label={open ? t('chat.closeWidget') : t('chat.openWidget')}
      >
        {open ? <CloseIcon className="h-6 w-6" /> : <ChatIcon className="h-6 w-6" />}
        {!open && unread > 0 && (
          <span className="absolute -top-1 -end-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-night bg-red-500 px-1 text-[10px] font-black text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
    </>
  );
}
