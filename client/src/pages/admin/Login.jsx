import { Navigate } from 'react-router-dom';
import { useUser } from '../../context/UserContext';
import Seo from '../../components/Seo';
import { noindexSeo } from '../../lib/seo';
import { DiscordIcon } from '../../components/icons';
import Loader from '../../components/Loader';
import useAdminArabic from './useAdminArabic';

/* Admin sign-in — Discord only.

   The email/password form was removed on 2026-08-03 along with its server
   endpoint. It was a single shared password with no lockout that minted a
   token carrying the highest privilege in the app, and it was being actively
   guessed by scanners. Discord sign-in replaces it with a live guild-role
   check: access is granted by holding the Admin/Manager role and is revoked
   the moment that role is removed, centrally, without touching the code.

   A stale ls_token from the old flow is meaningless now — the server ignores
   Authorization headers entirely — so any leftover is cleared on load. */

export default function AdminLogin() {
  useAdminArabic();
  const { user, loading, loginWithDiscord } = useUser();

  // One-time cleanup of the removed flow's leftovers
  if (typeof localStorage !== 'undefined' && localStorage.getItem('ls_token')) {
    localStorage.removeItem('ls_token');
    localStorage.removeItem('ls_admin');
  }

  if (loading) return <Loader className="min-h-screen" />;
  if (user?.isAdmin) return <Navigate to="/admin" replace />;

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Seo seo={noindexSeo('/admin/login', 'تسجيل دخول الإدارة | LIGHT STORE')} />
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <span className="text-3xl font-black gold-text">LIGHT STORE</span>
          <p className="mt-2 text-sm text-neutral-500">لوحة تحكم الإدارة</p>
        </div>

        <div className="card !border-gold/15 space-y-5 !p-8">
          <button
            type="button"
            onClick={() => loginWithDiscord('/admin')}
            className="btn-gold w-full"
          >
            <DiscordIcon />
            دخول عبر ديسكورد
          </button>

          <p className="text-center text-[11px] leading-relaxed text-neutral-600">
            الدخول متاح فقط للحسابات التي تحمل رتبة الإدارة في سيرفر ديسكورد — أي حساب آخر
            يُرفض تلقائياً. سحب الرتبة يُلغي الوصول خلال دقيقة.
          </p>

          {user && !user.isAdmin && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-center text-sm text-amber-300">
              أنت مسجّل الدخول بحساب لا يملك صلاحية الإدارة.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
