import {
  identifyResponseSchema,
  operatorListItemSchema,
  refreshResponseSchema,
  sharedDeviceResponseSchema,
  type IdentifyRequest,
  type LoginRequest,
} from '@lubriflow/shared';
import { z } from 'zod';
import { apiFetch } from './client';
import { setAccessToken, setBranchId } from './token-store';

/** Converts this device to shared mode for the working branch (owner/admin). */
export async function enableSharedMode() {
  const data = await apiFetch('/auth/shared-device', {
    method: 'POST',
    branchScoped: true,
    schema: sharedDeviceResponseSchema,
  });
  setBranchId(data.branchId);
  setAccessToken(data.accessToken);
  return data;
}

/** Leaves shared mode with an owner/admin password; installs the user token. */
export async function exitSharedMode(input: LoginRequest) {
  const data = await apiFetch('/auth/shared-device/exit', {
    method: 'POST',
    body: input,
    branchScoped: true,
    schema: refreshResponseSchema,
  });
  setAccessToken(data.accessToken);
  return data;
}

export function listOperators() {
  return apiFetch('/operator-auth/operators', {
    branchScoped: true,
    schema: z.array(operatorListItemSchema),
  });
}

export function identifyOperator(input: IdentifyRequest) {
  return apiFetch('/operator-auth/identify', {
    method: 'POST',
    body: input,
    branchScoped: true,
    schema: identifyResponseSchema,
  });
}
