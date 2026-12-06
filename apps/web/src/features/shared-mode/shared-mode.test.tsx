import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { MeResponse } from '@lubriflow/shared';
import { renderApp } from '@/test-utils';
import { decodeTokenClaims } from '@/lib/api/token-claims';
import { setOperatorAssertion } from './assertion-store';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    bootstrapSession: vi.fn(),
    getMe: vi.fn(),
    enableSharedMode: vi.fn(),
    exitSharedMode: vi.fn(),
    listOperators: vi.fn(),
    identifyOperator: vi.fn(),
  };
});

import * as api from '@/lib/api';

const B1 = '11111111-1111-4111-8111-111111111111';
const OP1 = '55555555-5555-4555-8555-555555555555';
const OP2 = '66666666-6666-4666-8666-666666666666';

function jwt(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=/g, '').replace(/\+/g, '-');
  return `${b64({ alg: 'HS256' })}.${b64(claims)}.sig`;
}
const deviceToken = () => jwt({ scope: 'shared_device', bid: B1 });
const userToken = () => jwt({ scope: 'user' });

const me: MeResponse = {
  user: { id: '33333333-3333-4333-8333-333333333333', name: 'Ana', email: 'ana@example.com' },
  tenant: { id: '44444444-4444-4444-8444-444444444444', tradeName: 'Lubricentro Sol' },
  branches: [{ id: B1, name: 'Centro', role: 'admin' }],
  isOwner: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  api.resetAuthState();
  api.setAccessToken(null);
  api.setBranchId(null);
  setOperatorAssertion(null);
  vi.mocked(api.bootstrapSession).mockResolvedValue(false);
  vi.mocked(api.getMe).mockResolvedValue(me);
  vi.mocked(api.listOperators).mockResolvedValue([
    { id: OP1, name: 'Luis', locked: false },
    { id: OP2, name: 'Marta', locked: true },
  ]);
});

function enterShared() {
  api.setAccessToken(deviceToken());
  api.setBranchId(B1);
}

async function typePin(digits: string) {
  for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d }));
}

describe('decodeTokenClaims', () => {
  it('reads shared-device scope and branch', () => {
    expect(decodeTokenClaims(deviceToken())).toEqual({ scope: 'shared_device', branchId: B1 });
  });
  it('falls back to user scope for other or malformed tokens', () => {
    expect(decodeTokenClaims(userToken()).scope).toBe('user');
    expect(decodeTokenClaims('token').scope).toBe('user');
    expect(decodeTokenClaims(null).scope).toBe('user');
  });
});

describe('shared mode screen', () => {
  it('identifies an operator with name and PIN, then shows the countdown', async () => {
    enterShared();
    vi.mocked(api.identifyOperator).mockResolvedValue({
      assertion: 'assertion-jwt',
      expiresIn: 60,
      operator: { id: OP1, name: 'Luis' },
    });
    renderApp('/shared');
    fireEvent.click(await screen.findByRole('button', { name: 'Luis' }));
    await typePin('1234');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Identificado: Luis')).toBeInTheDocument();
    expect(api.identifyOperator).toHaveBeenCalledWith({ userId: OP1, pin: '1234' });
    expect(screen.getByTestId('countdown')).toHaveTextContent(/^(60|59) s$/);
    expect(api.getMe).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Hecho' }));
    expect(await screen.findByRole('button', { name: 'Luis' })).toBeInTheDocument();
  });

  it('shows a wrong PIN message', async () => {
    enterShared();
    vi.mocked(api.identifyOperator).mockRejectedValue(
      new api.ApiError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Identification failed' }),
    );
    renderApp('/shared');
    fireEvent.click(await screen.findByRole('button', { name: 'Luis' }));
    await typePin('0000');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('PIN incorrecto');
  });

  it('shows the lockout message with minutes', async () => {
    enterShared();
    vi.mocked(api.identifyOperator).mockRejectedValue(
      new api.ApiError({ statusCode: 429, code: 'RATE_LIMITED', message: 'x', retryAfter: 840 }),
    );
    renderApp('/shared');
    fireEvent.click(await screen.findByRole('button', { name: 'Luis' }));
    await typePin('0000');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Operario bloqueado. Intenta en 14 minutos',
    );
  });

  it('disables locked operators', async () => {
    enterShared();
    renderApp('/shared');
    const locked = await screen.findByRole('button', { name: /Marta/ });
    expect(locked).toBeDisabled();
    expect(locked).toHaveTextContent('Bloqueado');
  });

  it('redirects other routes to /shared without calling /me', async () => {
    enterShared();
    const { router } = renderApp('/users');
    await waitFor(() => expect(router.state.location.pathname).toBe('/shared'));
    await screen.findByRole('button', { name: 'Luis' });
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it('restores shared mode after reload from the refreshed token', async () => {
    vi.mocked(api.bootstrapSession).mockImplementation(async () => {
      api.setAccessToken(deviceToken());
      return true;
    });
    const { router } = renderApp('/');
    await waitFor(() => expect(router.state.location.pathname).toBe('/shared'));
    expect(await screen.findByRole('button', { name: 'Luis' })).toBeInTheDocument();
    expect(api.getBranchId()).toBe(B1);
  });
});

describe('exit shared mode', () => {
  async function openExit() {
    enterShared();
    renderApp('/shared');
    fireEvent.click(await screen.findByRole('button', { name: 'Salir del modo operarios' }));
    return {
      email: await screen.findByLabelText('Correo'),
      password: screen.getByLabelText('Contraseña'),
    };
  }
  const submit = () =>
    fireEvent.click(screen.getAllByRole('button', { name: 'Salir del modo operarios' })[0]!);

  it('requires a password', async () => {
    const { email } = await openExit();
    fireEvent.change(email, { target: { value: 'ana@example.com' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('contraseña');
    expect(api.exitSharedMode).not.toHaveBeenCalled();
  });

  it('does not reveal whether a non-admin password was valid', async () => {
    // The API answers 401 INVALID_CREDENTIALS for a valid non-admin password too.
    vi.mocked(api.exitSharedMode).mockRejectedValue(
      new api.ApiError({ statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'x' }),
    );
    const { email, password } = await openExit();
    fireEvent.change(email, { target: { value: 'cajero@example.com' } });
    fireEvent.change(password, { target: { value: 'valid-but-not-admin' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciales incorrectas');
  });

  it('maps 401 to wrong credentials', async () => {
    vi.mocked(api.exitSharedMode).mockRejectedValue(
      new api.ApiError({ statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'x' }),
    );
    const { email, password } = await openExit();
    fireEvent.change(email, { target: { value: 'ana@example.com' } });
    fireEvent.change(password, { target: { value: 'bad' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Credenciales incorrectas');
  });

  it('returns to user mode on success', async () => {
    vi.mocked(api.exitSharedMode).mockImplementation(async () => {
      api.setAccessToken(userToken());
      return {} as never;
    });
    const { email, password } = await openExit();
    fireEvent.change(email, { target: { value: 'ana@example.com' } });
    fireEvent.change(password, { target: { value: 'secret' } });
    submit();
    expect(await screen.findByText('Lubricentro Sol')).toBeInTheDocument();
    expect(api.exitSharedMode).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'secret',
    });
  });
});

describe('enable shared mode', () => {
  it('confirms and switches to /shared', async () => {
    api.setAccessToken(userToken());
    api.setBranchId(B1);
    vi.mocked(api.enableSharedMode).mockImplementation(async () => {
      api.setAccessToken(deviceToken());
      return {} as never;
    });
    const { router } = renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Activar modo operarios' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('solo mostrará la lista de operarios');
    fireEvent.click(screen.getByRole('button', { name: 'Activar' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/shared'));
    expect(await screen.findByRole('button', { name: 'Luis' })).toBeInTheDocument();
  });
});
