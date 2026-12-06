import { SetMetadata, createParamDecorator } from '@nestjs/common';
import { RequestContext } from '../db/request-context.js';

export const REQUIRES_OPERATOR_KEY = 'requiresOperator';

/**
 * Marks a business action as attributable to an identified operator. Use together with
 * `@SharedDeviceAllowed()` + `@BranchScoped()`. The request must carry a valid single-use
 * `X-Operator-Assertion` (see RequiresOperatorInterceptor); the assertion is consumed in the
 * action's own transaction, so a failed action does NOT consume it and can be retried with the
 * same assertion until it expires (60 s). This is intentional.
 */
export const RequiresOperator = () => SetMetadata(REQUIRES_OPERATOR_KEY, true);

export interface CurrentOperatorInfo {
  operatorId: string;
}

/** Injects the operator identified by the consumed assertion. */
export const CurrentOperator = createParamDecorator((): CurrentOperatorInfo => {
  const operatorId = RequestContext.get()?.operatorId;
  if (!operatorId) throw new Error('CurrentOperator used on a route without @RequiresOperator');
  return { operatorId };
});
