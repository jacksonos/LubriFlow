import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
/** Marks a route as not requiring authentication (enforced by a global guard later). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
