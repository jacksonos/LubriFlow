import { SetMetadata } from '@nestjs/common';

export const SHARED_DEVICE_ALLOWED_KEY = 'sharedDeviceAllowed';

/**
 * Whitelists a route for tokens with scope 'shared_device'. Deny by default: JwtAuthGuard rejects
 * a shared-device token on every route that is not public or marked with this decorator.
 *
 * Business actions an operator performs on the tablet use the trio
 * `@SharedDeviceAllowed()` + `@BranchScoped()` + `@RequiresOperator()`: the device token lets the
 * request in, the branch is pinned to the device, and the single-use operator assertion
 * attributes the action to the identified operator. Only operator-facing routes should ever
 * carry `@SharedDeviceAllowed()`.
 */
export const SharedDeviceAllowed = () => SetMetadata(SHARED_DEVICE_ALLOWED_KEY, true);
