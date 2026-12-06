import { ErrorCode } from '@lubriflow/shared';
import { ApiError } from '@/lib/api';

export function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === ErrorCode.INVALID_CREDENTIALS) return 'Correo o contraseña incorrectos';
    if (error.code === ErrorCode.RATE_LIMITED) {
      const minutes = Math.max(1, Math.ceil((error.retryAfter ?? 60) / 60));
      return `Demasiados intentos. Intenta de nuevo en ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`;
    }
  }
  return 'No se pudo iniciar sesión. Intenta de nuevo.';
}
