import { Navigate } from 'react-router-dom';
import { useUser } from '../context/UserContext';
import Loader from './Loader';

// Admin-panel gate. ONE way in since the email/password login was removed:
// a Discord session whose account holds the admin role (user.isAdmin from
// /auth/me, which reflects a live guild-role check).
// This is UX only — every /api/admin endpoint re-checks on the server.
export default function ProtectedRoute({ children }) {
  const { user, loading } = useUser();

  if (loading) return <Loader className="min-h-screen" />;
  if (user?.isAdmin) return children;

  // Logged-in customer who is not an admin: back to the storefront
  if (user) return <Navigate to="/" replace />;

  return <Navigate to="/admin/login" replace />;
}
