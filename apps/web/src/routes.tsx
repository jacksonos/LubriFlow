import { Outlet, type RouteObject } from 'react-router';
import { AppLayout } from '@/components/layout/app-layout';
import { OperatorsPage } from '@/features/operators/operators-page';
import { SharedPage } from '@/features/shared-mode/shared-page';
import { RequireAuth, RequireBranch } from '@/features/session/guards';
import { SessionProvider } from '@/features/session/session-provider';
import { RequireUserManager } from '@/features/users/require-user-manager';
import { UsersPage } from '@/features/users/users-page';
import { HomePage } from '@/pages/home';
import { LoginPage } from '@/pages/login';
import { SelectBranchPage } from '@/pages/select-branch';

// eslint-disable-next-line react-refresh/only-export-components
function Root() {
  return (
    <SessionProvider>
      <Outlet />
    </SessionProvider>
  );
}

/**
 * Screens rendered inside the app shell (top bar) for authenticated users with
 * a selected branch. Extension point: add users (7.3), operator PINs (7.4) and
 * shared mode (7.5) routes here.
 */
export const appRoutes: RouteObject[] = [
  { index: true, element: <HomePage /> },
  { element: <RequireUserManager />, children: [{ path: 'users', element: <UsersPage /> }] },
  { path: 'operators', element: <OperatorsPage /> },
];

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: '/login', element: <LoginPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/select-branch', element: <SelectBranchPage /> },
          { path: '/shared', element: <SharedPage /> },
          {
            element: <RequireBranch />,
            children: [{ path: '/', element: <AppLayout />, children: appRoutes }],
          },
        ],
      },
    ],
  },
];
