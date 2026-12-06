import { z } from 'zod';

export const passwordSchema = z.string().min(10).max(256);

export const loginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** The refresh token travels only in an HttpOnly cookie, never in the body. */
export const loginResponseSchema = z.object({
  accessToken: z.string().min(1),
  /** Access token lifetime in seconds. */
  expiresIn: z.number().int().positive(),
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const refreshResponseSchema = loginResponseSchema;
export type RefreshResponse = LoginResponse;

/** Logout responds 200 with { ok: true }. */
export const logoutResponseSchema = z.object({ ok: z.literal(true) });
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

/** Enabling shared operator mode returns the device token and its fixed branch. */
export const sharedDeviceResponseSchema = loginResponseSchema.extend({ branchId: z.uuid() });
export type SharedDeviceResponse = z.infer<typeof sharedDeviceResponseSchema>;

/** Leaving shared mode: credentials of an owner/admin of the device's branch. */
export const sharedDeviceExitRequestSchema = loginRequestSchema;
export type SharedDeviceExitRequest = LoginRequest;
