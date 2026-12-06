import { ApiError } from '@/lib/api';

/** Maps API errors from user management to Spanish messages. */
export function usersErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.statusCode === 409) {
      if (/at least one owner/i.test(error.message)) {
        return 'La empresa debe tener al menos un propietario';
      }
      if (/email/i.test(error.message)) return 'Ya existe un usuario con ese correo';
      return 'Conflicto: el usuario ya tiene ese rol';
    }
    if (error.statusCode === 403) return 'No tienes permisos para realizar esta acción';
    if (error.statusCode === 400) return 'Los datos ingresados no son válidos';
  }
  return 'No se pudo completar la acción. Intenta de nuevo.';
}
