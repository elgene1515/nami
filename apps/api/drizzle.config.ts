import { defineConfig } from 'drizzle-kit';

// `npm run db:generate -w apps/api` writes SQL migration files into ./drizzle.
// It reads the schema file only; it never connects to a database.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
