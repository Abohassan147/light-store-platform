import { useEffect, useState } from 'react';
import { NavLink, Outlet, Link, useNavigate } from 'react-router-dom';
import { useUser } from '../../context/UserContext';
import api from '../../api/axios';
import Seo from '../../components/Seo';
import { noindexSeo } from '../../lib/seo';
import { ToastProvider } from '../../components/ToastProvider';
import { ConfirmProvider } from '../../components/admin/ConfirmDialog';
import useAdminPrefs from '../../components/admin/useAdminPrefs';
import useAdminArabic from './useAdminArabic';
import Ico from '../../components/admin/Ico';
import {
  MenuIcon,
  CloseIcon,
  ChartIcon,
  BoxIcon,
  GridIcon,
  FolderIcon,
  LayersIcon,
  TicketIcon,
  ChatIcon,
  ImageIcon,
  MegaphoneIcon,
  BroomIcon,
  DocIcon,
  CogIcon,
  ChevronLeftIcon,
  StarIcon,
  ShieldIcon,
} from '../../components/icons';

/* Grouped navigation.

   The flat list of ten emoji links gave no sense of which pages belong
   together — "التصنيفات" sat between "الكوبونات" and "الأعمال" with nothing
   signalling that it is catalog structure rather than content. Groups make
   the panel's shape legible, and the icons come from the app's own SVG set
   (which existed but the admin nav never used). */
const NAV_GROUPS = [
  {
    group: 'التحليلات',
    items: [{ to: '/admin', label: 'نظرة عامة', Icon: ChartIcon, end: true }],
  },
  {
    group: 'المبيعات',
    items: [
      { to: '/admin/orders', label: 'الطلبات', Icon: BoxIcon, badge: 'orders' },
      { to: '/admin/chat', label: 'المحادثات', Icon: ChatIcon, badge: 'chat' },
      { to: '/admin/coupons', label: 'الكوبونات', Icon: TicketIcon },
      { to: '/admin/reviews', label: 'المراجعات', Icon: StarIcon },
    ],
  },
  {
    group: 'الكتالوج',
    items: [
      { to: '/admin/services', label: 'المنتجات', Icon: GridIcon },
      { to: '/admin/categories', label: 'التصنيفات والأقسام', Icon: FolderIcon },
    ],
  },
  {
    group: 'المحتوى',
    items: [
      { to: '/admin/portfolio', label: 'الأعمال', Icon: LayersIcon },
      { to: '/admin/homepage-ads', label: 'إعلانات الرئيسية', Icon: MegaphoneIcon },
      { to: '/admin/media', label: 'الوسائط', Icon: ImageIcon },
      { to: '/admin/policies', label: 'السياسات', Icon: DocIcon },
    ],
  },
  {
    group: 'النظام',
    items: [
      {
        to: '/admin/monitoring',
        label: 'مركز المراقبة والتحكم',
        Icon: ShieldIcon,
        badge: 'security',
      },
      { to: '/admin/settings', label: 'إعدادات الموقع', Icon: CogIcon },
    ],
  },
];

export default function AdminLayout() {
  useAdminArabic();
  const { user, logout: userLogout } = useUser();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [prefs, setPref] = useAdminPrefs();
  const [pendingOrders, setPendingOrders] = useState(0);

  const collapsed = prefs.sidebarCollapsed;

  /* Badge on الطلبات: orders still awaiting payment — the one tab count that
     always means "someone has to do something". /orders/meta returns a flat
     { tabKey: count } object keyed by ORDER_TABS. Deliberately NOT the `quote`
     tab, whose query is broad ($or over paymentProvider/paymentStatus/status)
     and would overstate the backlog.
     Fails silently — a missing count must never block the panel. */
  useEffect(() => {
    api
      .get('/admin/orders/meta')
      .then(({ data }) => setPendingOrders(Number(data?.pending_payment) || 0))
      .catch(() => setPendingOrders(0));
  }, []);

  /* Badge on المحادثات: open site-chat conversations whose last message is an
     unanswered customer message. Polled — customers message at any time and
     the panel may stay open for hours. Fails silently like the orders badge.
     A 403 stops the polling for the rest of the session: this session simply
     doesn't have ticket-staff access, and re-asking every minute flooded the
     browser console AND the Discord security log with one denial per tick. */
  const [unreadChat, setUnreadChat] = useState(0);
  useEffect(() => {
    let denied = false;
    const tick = () => {
      if (denied || document.visibilityState !== 'visible') return;
      api
        .get('/chat/admin/unread')
        .then(({ data }) => setUnreadChat(Number(data?.count) || 0))
        .catch((err) => {
          if (err.response?.status === 403) denied = true;
        });
    };
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);

  /* Badge on مركز المراقبة: security events of medium severity or worse that
     nobody has reviewed yet. Polled on the same 60s cadence and with the same
     discipline as the chat badge above — visibility-gated, silent on failure,
     and a 403 stops it for the session. */
  const [openSecurity, setOpenSecurity] = useState(0);
  useEffect(() => {
    let denied = false;
    const tick = () => {
      if (denied || document.visibilityState !== 'visible') return;
      api
        .get('/admin/monitoring/security-events', { params: { reviewed: 'no', limit: 1 } })
        .then(({ data }) => setOpenSecurity(Number(data?.openCount) || 0))
        .catch((err) => {
          if (err.response?.status === 403) denied = true;
        });
    };
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);

  // One identity: the Discord admin account
  const identity = user ? `@${user.username} (ديسكورد)` : '';

  const logout = async () => {
    await userLogout();
    navigate('/', { replace: true });
  };

  const navLinkClass = ({ isActive }) =>
    `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition ${
      isActive ? 'bg-gold/10 text-gold' : 'text-neutral-400 hover:bg-white/5 hover:text-white'
    }`;

  const renderNav = (showLabels) => (
    <nav className="space-y-5">
      {NAV_GROUPS.map(({ group, items }) => (
        <div key={group}>
          {showLabels && (
            <p className="mb-1.5 px-3 text-[10px] font-bold tracking-widest text-neutral-600">
              {group}
            </p>
          )}
          <div className="space-y-0.5">
            {items.map(({ to, label, Icon, end, badge }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={navLinkClass}
                onClick={() => setOpen(false)}
                title={showLabels ? undefined : label}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {showLabels && <span className="min-w-0 flex-1 truncate">{label}</span>}
                {badge === 'orders' && pendingOrders > 0 && (
                  <span
                    className="shrink-0 rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] font-black text-gold"
                    dir="ltr"
                    title={`${pendingOrders} طلب بانتظار إجراء`}
                  >
                    {pendingOrders}
                  </span>
                )}
                {badge === 'chat' && unreadChat > 0 && (
                  <span
                    className="shrink-0 rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] font-black text-gold"
                    dir="ltr"
                    title={`${unreadChat} محادثة بانتظار رد`}
                  >
                    {unreadChat}
                  </span>
                )}
                {/* Red, not gold: an unreviewed security event is a warning,
                    not a work queue like orders and chat */}
                {badge === 'security' && openSecurity > 0 && (
                  <span
                    className="shrink-0 rounded-full bg-red-500/20 px-1.5 py-0.5 text-[10px] font-black text-red-300"
                    dir="ltr"
                    title={`${openSecurity} حدث أمني بانتظار المراجعة`}
                  >
                    {openSecurity}
                  </span>
                )}
                {!showLabels && <span className="sr-only">{label}</span>}
              </NavLink>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <ConfirmProvider>
      <ToastProvider>
        <div className="min-h-screen lg:flex">
          <Seo seo={noindexSeo('/admin', 'لوحة الإدارة | LIGHT STORE')} />

          {/* Sidebar (desktop). border-l is the correct outer edge in RTL. */}
          <aside
            className={`hidden shrink-0 border-l border-white/5 bg-coal/60 p-4 lg:flex lg:flex-col ${
              collapsed ? 'w-[72px]' : 'w-64'
            }`}
          >
            <div className="mb-6 flex items-center justify-between gap-2">
              <Link to="/" className={collapsed ? 'sr-only' : 'block'}>
                <span className="text-xl font-black gold-text">LIGHT STORE</span>
                <span className="block text-[10px] tracking-widest text-neutral-500">
                  ADMIN PANEL
                </span>
              </Link>
              <button
                type="button"
                onClick={() => setPref('sidebarCollapsed', !collapsed)}
                aria-label={collapsed ? 'توسيع القائمة' : 'طيّ القائمة'}
                title={collapsed ? 'توسيع القائمة' : 'طيّ القائمة'}
                className="rounded-lg p-1.5 text-neutral-500 transition hover:bg-white/5 hover:text-white"
              >
                {/* Points at the collapse direction; RTL flips the meaning */}
                <ChevronLeftIcon className={`h-4 w-4 ${collapsed ? '' : 'rotate-180'}`} />
              </button>
            </div>

            {renderNav(!collapsed)}

            <div className="mt-auto border-t border-white/5 pt-4">
              {!collapsed && (
                <p className="mb-2 truncate text-xs text-neutral-500" dir="ltr">
                  {identity}
                </p>
              )}
              <button
                type="button"
                onClick={logout}
                title="تسجيل الخروج"
                className="w-full rounded-xl border border-red-500/30 px-3 py-2 text-sm font-bold text-red-400 transition hover:bg-red-500/10"
              >
                {collapsed ? (
                  <Ico name="logout" className="mx-auto h-4 w-4" label="تسجيل الخروج" />
                ) : (
                  'تسجيل الخروج'
                )}
              </button>
            </div>
          </aside>

          {/* Mobile header */}
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="flex items-center justify-between border-b border-white/5 bg-coal/60 px-4 py-3 lg:hidden">
              <Link to="/admin" className="font-black gold-text">
                LIGHT STORE
              </Link>
              <button
                type="button"
                onClick={() => setOpen(!open)}
                className="text-neutral-300"
                aria-label="القائمة"
                aria-expanded={open}
              >
                {open ? <CloseIcon /> : <MenuIcon />}
              </button>
            </header>

            {open && (
              <div className="border-b border-white/5 bg-coal p-4 lg:hidden">
                {renderNav(true)}
                <button
                  type="button"
                  onClick={logout}
                  className="mt-4 w-full rounded-xl border border-red-500/30 px-4 py-2 text-sm font-bold text-red-400"
                >
                  تسجيل الخروج
                </button>
              </div>
            )}

            <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
              <Outlet />
            </main>
          </div>
        </div>
      </ToastProvider>
    </ConfirmProvider>
  );
}
