import { uuidv7 } from 'uuidv7';

/** Generates a UUIDv7 primary key in the application (no DB-side default). */
export const newId = (): string => uuidv7();
