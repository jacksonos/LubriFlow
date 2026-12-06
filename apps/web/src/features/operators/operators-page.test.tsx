import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { MeResponse } from '@lubriflow/shared';
import { renderApp } from '@/test-utils';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, bootstrapSession: vi.fn(), getMe: vi.fn(), apiFetch: vi.fn() };
});

import * as api from '@/lib/api';

const B1 = '11111111-1111-4111-8111-111111111111';
const WASHER = '55555555-5555-4555-8555-555555555555';

function makeMe(role: 'admin' | 'cashier'): MeResponse {
  return {
    user: { id: '33333333-3333-4333-8333-333333333333', name: 'Ana', email: 'ana@example.com' },
    tenant: { id: '44444444-4444-4444-8444-444444444444', tradeName: 'Lubricentro Sol' },
    branches: [{ id: B1, name: 'Centro', role }],
    isOwner: false,
  };
}

const USERS = [
  {
    id: '66666666-6666-4666-8666-666666666666',
    name: 'Zoe Owner',
    email: null,
    status: 'active',
    hasPin: false,
    pinLocked: false,
    roles: [{ id: 'r0', role: 'owner', branchId: null }],
  },
  {
    id: WASHER,
    name: 'Luis Lavador',
    email: null,
    status: 'active',
    hasPin: true,
    pinLocked: true,
    roles: [{ id: 'r1', role: 'washer', branchId: B1 }],
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  api.resetAuthState();
  api.setAccessToken('token');
  api.setBranchId(B1);
  vi.mocked(api.bootstrapSession).mockResolvedValue(true);
  vi.mocked(api.apiFetch).mockImplementation(async (path: string) =>
    path === '/users' ? USERS : undefined,
  );
});

function putCalls() {
  return vi.mocked(api.apiFetch).mock.calls.filter(([, o]) => o?.method === 'PUT');
}

async function openDialog() {
  vi.mocked(api.getMe).mockResolvedValue(makeMe('admin'));
  renderApp('/operators');
  fireEvent.click(await screen.findByRole('button', { name: /Cambiar PIN de Luis/ }));
  return {
    pin: await screen.findByLabelText('PIN (4 dígitos)'),
    confirm: screen.getByLabelText('Confirmar PIN'),
  };
}

function submit(pin: HTMLElement, confirm: HTMLElement, a: string, b: string) {
  fireEvent.change(pin, { target: { value: a } });
  fireEvent.change(confirm, { target: { value: b } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
}

describe('OperatorsPage', () => {
  it('lists only non-owner users of the branch', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe('admin'));
    renderApp('/operators');
    expect(await screen.findByText('Luis Lavador')).toBeInTheDocument();
    expect(screen.queryByText('Zoe Owner')).not.toBeInTheDocument();
  });

  it.each(['1234', '0000'])('rejects trivial PIN %s without calling the API', async (v) => {
    const { pin, confirm } = await openDialog();
    submit(pin, confirm, v, v);
    expect(
      await screen.findByText('El PIN es muy fácil de adivinar (evita 1234 o 1111)'),
    ).toBeInTheDocument();
    expect(putCalls()).toHaveLength(0);
  });

  it('rejects a PIN with the wrong length', async () => {
    const { pin, confirm } = await openDialog();
    submit(pin, confirm, '48', '48');
    expect(await screen.findByText('El PIN debe tener 4 dígitos')).toBeInTheDocument();
    expect(putCalls()).toHaveLength(0);
  });

  it('rejects mismatching confirmation', async () => {
    const { pin, confirm } = await openDialog();
    submit(pin, confirm, '4821', '4822');
    expect(await screen.findByText('Los PIN no coinciden')).toBeInTheDocument();
    expect(putCalls()).toHaveLength(0);
  });

  it('saves a valid PIN with branch scope and does not display it', async () => {
    const { pin, confirm } = await openDialog();
    submit(pin, confirm, '4821', '4821');
    expect(await screen.findByText('PIN guardado')).toBeInTheDocument();
    expect(putCalls()).toHaveLength(1);
    expect(putCalls()[0]).toEqual([
      `/operators/${WASHER}/pin`,
      { method: 'PUT', body: { pin: '4821' }, branchScoped: true },
    ]);
    expect(screen.queryByText('4821')).not.toBeInTheDocument();
  });

  it('unlocks an operator', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe('admin'));
    renderApp('/operators');
    fireEvent.click(await screen.findByRole('button', { name: /Desbloquear a Luis/ }));
    await waitFor(() =>
      expect(api.apiFetch).toHaveBeenCalledWith(`/operators/${WASHER}/unlock`, {
        method: 'POST',
        branchScoped: true,
      }),
    );
  });

  it('shows PIN and lock status and gates the actions on it', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe('admin'));
    vi.mocked(api.apiFetch).mockImplementation(async (path: string) =>
      path === '/users'
        ? [
            ...USERS,
            {
              id: '77777777-7777-4777-8777-777777777777',
              name: 'Pia Cajera',
              email: null,
              status: 'active',
              hasPin: false,
              pinLocked: false,
              roles: [{ id: 'r2', role: 'cashier', branchId: B1 }],
            },
          ]
        : undefined,
    );
    renderApp('/operators');
    expect(await screen.findByText(/Con PIN · Bloqueado/)).toBeInTheDocument();
    expect(screen.getByText('Sin PIN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cambiar PIN de Luis/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Quitar PIN de Luis/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Desbloquear a Luis/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Asignar PIN de Pia/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Quitar PIN de Pia/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Desbloquear a Pia/ })).toBeDisabled();
  });

  it('hides the nav link and blocks the page for a cashier', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe('cashier'));
    renderApp('/operators');
    expect(await screen.findByRole('alert')).toHaveTextContent('No tienes permiso');
    expect(screen.queryByRole('link', { name: 'PIN de operarios' })).not.toBeInTheDocument();
    expect(api.apiFetch).not.toHaveBeenCalled();
  });

  it('shows the nav link for an admin', async () => {
    vi.mocked(api.getMe).mockResolvedValue(makeMe('admin'));
    renderApp('/');
    expect(await screen.findByRole('link', { name: 'PIN de operarios' })).toBeInTheDocument();
  });
});
