// drizzle-kit settings for the phone's SQLite schema. `npm run db:generate -w apps/mobile`
// writes SQL migrations into drizzle/ (no database is opened), then
// scripts/bundle-migrations.mjs turns them into src/db/migrations.ts for the app.
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
