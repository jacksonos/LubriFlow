import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ErrorCode, type ApiError } from '@lubriflow/shared';

const CODE_BY_STATUS: Record<number, string> = {
  400: ErrorCode.VALIDATION_ERROR,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  429: ErrorCode.RATE_LIMITED,
};

/** Renders every error as the shared apiErrorSchema shape; unknown errors never leak internals. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(exception);
    if (exception instanceof HttpException && exception.getStatus() === 429) {
      const retryAfter = (exception.getResponse() as { retryAfterSeconds?: unknown })
        .retryAfterSeconds;
      if (typeof retryAfter === 'number') res.setHeader('Retry-After', String(retryAfter));
    }
    res.status(body.statusCode).json(body);
  }

  private toBody(exception: unknown): ApiError {
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const raw = exception.getResponse();
      const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      const code =
        typeof obj.code === 'string' ? obj.code : (CODE_BY_STATUS[statusCode] ?? 'ERROR');
      const message =
        typeof obj.code === 'string' && typeof obj.message === 'string'
          ? obj.message
          : statusCode >= 500
            ? 'Internal server error'
            : exception.message;
      const body: ApiError = { statusCode, code, message };
      if (obj.details !== undefined) body.details = obj.details;
      return body;
    }
    this.logUnexpected(exception);
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    };
  }

  /**
   * Drizzle query errors embed the SQL parameters (emails, hashes) in their message, so for those
   * only the class name, pg diagnostics and the stack frames (message line removed) are logged.
   * Every other error is logged with its message and stack.
   */
  private logUnexpected(exception: unknown): void {
    if (!(exception instanceof Error)) {
      this.logger.error(`Unhandled non-Error thrown: ${typeof exception}`);
      return;
    }
    const name = exception.constructor.name;
    if (name !== 'DrizzleQueryError') {
      this.logger.error(`Unhandled ${name}: ${exception.message}`, exception.stack);
      return;
    }
    const pg = pgDiagnostics(exception) ?? pgDiagnostics(exception.cause);
    const details = pg
      ? ` (${Object.entries(pg)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')})`
      : '';
    this.logger.error(`Unhandled ${name}${details}`, framesOnly(exception));
  }
}

function pgDiagnostics(err: unknown): Record<string, string> | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of ['code', 'constraint', 'table', 'column', 'routine']) {
    if (typeof e[key] === 'string') out[key] = e[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Stack trace without the leading "Name: message" lines (the message may contain parameters). */
function framesOnly(err: Error): string {
  const lines = (err.stack ?? '').split('\n');
  const firstFrame = lines.findIndex((l) => /^\s+at /.test(l));
  return firstFrame === -1 ? '' : lines.slice(firstFrame).join('\n');
}
