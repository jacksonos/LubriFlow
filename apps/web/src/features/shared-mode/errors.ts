import { ErrorCode } from '@lubriflow/shared';
import { ApiError } from '@/lib/api';

function minutesFrom(error: ApiError): number {
  return Math.max(1, Math.ceil((error.retryAfter ?? 60) / 60));
}

export function identifyErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.statusCode === 429 || error.code === ErrorCode.RATE_LIMITED) {
      const m = minutesFrom(error);
      return `Operario bloqueado. Intenta en ${m} ${m === 1 ? 'minuto' : 'minutos'}`;
    }
    if (error.statusCode === 401) return 'PIN incorrecto';
  }
  return 'No se pudo identificar. Intenta de nuevo.';
}

export function exitErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.statusCode === 401) return 'Credenciales incorrectas';
    if (error.statusCode === 403) {
      return 'Solo un administrador de esta sucursal puede salir del modo operarios';
    }
    if (error.statusCode === 429 || error.code === ErrorCode.RATE_LIMITED) {
      const m = minutesFrom(error);
      return `Demasiados intentos. Intenta de nuevo en ${m} ${m === 1 ? 'minuto' : 'minutos'}`;
    }
  }
  return 'No se pudo salir del modo operarios. Intenta de nuevo.';
}
