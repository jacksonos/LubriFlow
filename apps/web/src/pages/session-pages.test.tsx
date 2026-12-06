import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { MeResponse } from '@lubriflow/shared';
import { renderApp } from '@/test-utils';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    bootstrapSession: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    getMe: vi.fn(),
  };
});

import * as api from '@/lib/api';

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';

function makeMe(branches: MeResponse['branches']): MeResponse {
  return {
    user: { id: '33333333-3333-4333-8333-333333333333', name: 'Ana', email: 'ana@example.com' },
    tenant: { id: '44444444-4444-4444-8444-444444444444', tradeName: 'Lubricentro Sol' },
    branches,
    isOwner: false,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.resetAuthState();
  api.setAccessToken(null);
  api.setBranchId(null);
  vi.mocked(api.bootstrapSession).mockResolvedValue(false);
});

describe('LoginPage', () => {
  async function submit() {
    fireEvent.change(await screen.findByLabelText('Correo'), {
      target: { value: 'ana@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ingresar' }));
  }

  it('shows the invalid credentials message', async () => {
    vi.mocked(api.login).mockRejectedValue(
      new api.ApiError({ statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'x' }),
    );
    renderApp('/login');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos');
  });

  it('shows the rate limit message with minutes', async () => {
    vi.mocked(api.login).mockRejectedValue(
      new api.ApiError({ statusCode: 429, code: 'RATE_LIMITED', message: 'x', retryAfter: 600 }),
    );
    renderApp('/login');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Demasiados intentos. Intenta de nuevo en 10 minutos',
    );
  });

  it('navigates after a successful login', async () => {
    vi.mocked(api.login).mockImplementation(async () => {
      api.setAccessToken('token');
      return {} as never;
    });
    vi.mocked(api.getMe).mockResolvedValue(makeMe([{ id: B1, name: 'Centro', role: 'admin' }]));
    const { router } = renderApp('/login');
    await submit();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await screen.findByText('Lubricentro Sol')).toBeInTheDocument();
  });
});

describe('SelectBranchPage', () => {
  beforeEach(() => {
    api.setAccessToken('token');
  });

  it('auto-selects the only branch and redirects', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe([{ id: B1, name: 'Centro', role: 'admin' }]));
    const { router } = renderApp('/select-branch');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(api.getBranchId()).toBe(B1);
  });

  it('lists branches with roles when there are several', async () => {
    vi.mocked(api.getMe).mockResolvedValue(
      makeMe([
        { id: B1, name: 'Centro', role: 'admin' },
        { id: B2, name: 'Norte', role: 'washer' },
      ]),
    );
    renderApp('/select-branch');
    expect(await screen.findByText('Centro')).toBeInTheDocument();
    expect(screen.getByText('Norte')).toBeInTheDocument();
    expect(screen.getByText('Administrador')).toBeInTheDocument();
    expect(screen.getByText('Lavador')).toBeInTheDocument();
    expect(api.getBranchId()).toBeNull();
  });

  it('clears a stale stored branch', async () => {
    api.setBranchId('99999999-9999-4999-8999-999999999999');
    vi.mocked(api.getMe).mockResolvedValue(
      makeMe([
        { id: B1, name: 'Centro', role: 'admin' },
        { id: B2, name: 'Norte', role: 'washer' },
      ]),
    );
    renderApp('/select-branch');
    await screen.findByText('Centro');
    await waitFor(() => expect(api.getBranchId()).toBeNull());
  });

  it('shows a message when there are no branches', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe([]));
    renderApp('/select-branch');
    expect(await screen.findByText('No tienes sucursales asignadas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
  });
});
