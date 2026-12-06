import { SetMetadata } from '@nestjs/common';

export const SHARED_DEVICE_ALLOWED_KEY = 'sharedDeviceAllowed';

/**
 * Whitelists a route for tokens with scope 'shared_device'. Deny by default: JwtAuthGuard rejects
 * a shared-device token on every route that is not public or marked with this decorator.
 *
 * Task 6.4 MUST mark the operator-auth routes (identify, operator list, ...) with it; the
 * operator-facing routes the tablet needs are the only ones that should ever carry it.
 */
export const SharedDeviceAllowed = () => SetMetadata(SHARED_DEVICE_ALLOWED_KEY, true);
