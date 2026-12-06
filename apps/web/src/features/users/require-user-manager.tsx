import { Navigate, Outlet } from 'react-router';
import { useSession } from '@/features/session/session-context';
import { canManageUsers } from './can-manage-users';

/** Route guard: user management is only for owner/admin of the working branch. */
export function RequireUserManager() {
  const { selectedBranch } = useSession();
  if (!canManageUsers(selectedBranch?.role)) return <Navigate to="/" replace />;
  return <Outlet />;
}
