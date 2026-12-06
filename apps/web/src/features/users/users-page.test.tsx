import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { MeResponse } from '@lubriflow/shared';
import { renderApp } from '@/test-utils';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    bootstrapSession: vi.fn(),
    getMe: vi.fn(),
    apiFetch: vi.fn(),
  };
});

import * as api from '@/lib/api';

const B1 = '11111111-1111-4111-8111-111111111111';
const U1 = '55555555-5555-4555-8555-555555555555';
const U2 = '66666666-6666-4666-8666-666666666666';
const R1 = '77777777-7777-4777-8777-777777777777';
const R2 = '88888888-8888-4888-8888-888888888888';

function makeMe(role: MeResponse['branches'][number]['role']): MeResponse {
  return {
    user: { id: '33333333-3333-4333-8333-333333333333', name: 'Ana', email: 'ana@example.com' },
    tenant: { id: '44444444-4444-4444-8444-444444444444', tradeName: 'Lubricentro Sol' },
    branches: [{ id: B1, name: 'Centro', role }],
    isOwner: role === 'owner',
  };
}

const USERS = [
  {
    id: U1,
    name: 'Luis Pérez',
    email: 'luis@example.com',
    status: 'active',
    roles: [{ id: R1, role: 'cashier', branchId: B1 }],
  },
  {
    id: U2,
    name: 'Pedro Gómez',
    email: null,
    status: 'active',
    roles: [{ id: R2, role: 'washer', branchId: B1 }],
  },
];

function setup(role: MeResponse['branches'][number]['role'], path = '/users') {
  api.setAccessToken('token');
  api.setBranchId(B1);
  vi.mocked(api.getMe).mockResolvedValue(makeMe(role));
  vi.mocked(api.apiFetch).mockImplementation((async (p: string, opts?: { method?: string }) => {
    if (p === '/users' && !opts?.method) return USERS;
    return undefined;
  }) as never);
  return renderApp(path);
}

beforeEach(() => {
  vi.resetAllMocks();
  api.resetAuthState();
  api.setAccessToken(null);
  api.setBranchId(null);
  vi.mocked(api.bootstrapSession).mockResolvedValue(false);
});

describe('users access', () => {
  it('hides the link and redirects a cashier', async () => {
    const { router } = setup('cashier');
    expect(await screen.findByText('Lubricentro Sol')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Usuarios' })).toBeNull();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('shows the link for an admin', async () => {
    setup('admin', '/');
    expect(await screen.findByRole('link', { name: 'Usuarios' })).toBeInTheDocument();
  });
});

describe('UsersPage', () => {
  it('renders the users list', async () => {
    setup('admin');
    expect(await screen.findByText('Luis Pérez')).toBeInTheDocument();
    expect(screen.getByText('luis@example.com')).toBeInTheDocument();
    expect(screen.getByText('Sin cuenta')).toBeInTheDocument();
    expect(screen.getByText('Pedro Gómez')).toBeInTheDocument();
  });

  it('does not offer owner or admin roles to an admin', async () => {
    setup('admin');
    const select = await screen.findByLabelText('Rol');
    const labels = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual(['Cajero', 'Técnico', 'Lavador']);
  });

  it('offers admin to an owner', async () => {
    setup('owner');
    const select = await screen.findByLabelText('Rol');
    expect(within(select).getByRole('option', { name: 'Administrador' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: 'Propietario' })).toBeNull();
  });

  it('allows a PIN-only operator without email', async () => {
    setup('admin');
    fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Juan' } });
    fireEvent.change(screen.getByLabelText('Rol'), { target: { value: 'technician' } });
    fireEvent.click(screen.getByLabelText('Sin correo (solo PIN)'));
    expect(screen.queryByLabelText('Correo')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));
    await waitFor(() =>
      expect(api.apiFetch).toHaveBeenCalledWith(
        '/users',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            name: 'Juan',
            email: null,
            password: null,
            roles: [{ role: 'technician', branchId: B1 }],
          }),
        }),
      ),
    );
  });

  it('requires email for a non-operator role', async () => {
    setup('admin');
    fireEvent.change(await screen.findByLabelText('Nombre'), { target: { value: 'Juan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ingresa un correo válido');
    expect(
      vi
        .mocked(api.apiFetch)
        .mock.calls.some(([, o]) => (o as { method?: string })?.method === 'POST'),
    ).toBe(false);
  });

  it('shows the last owner conflict in Spanish', async () => {
    api.setAccessToken('token');
    api.setBranchId(B1);
    vi.mocked(api.getMe).mockResolvedValue(makeMe('owner'));
    vi.mocked(api.apiFetch).mockImplementation((async (p: string, opts?: { method?: string }) => {
      if (p === '/users' && !opts?.method) return USERS;
      throw new api.ApiError({
        statusCode: 409,
        code: 'CONFLICT',
        message: 'A tenant needs at least one owner',
      });
    }) as never);
    renderApp('/users');
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar rol Cajero de Luis Pérez' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La empresa debe tener al menos un propietario',
    );
  });

  it('asks for confirmation before deactivating', async () => {
    setup('admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Desactivar a Luis Pérez' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() =>
      expect(api.apiFetch).toHaveBeenCalledWith(
        `/users/${U1}/deactivate`,
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
