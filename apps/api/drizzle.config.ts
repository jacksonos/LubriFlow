import { defineConfig } from 'drizzle-kit';

// drizzle-kit always runs as the migrator role (DDL owner).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_MIGRATOR_URL ?? '' },
});
