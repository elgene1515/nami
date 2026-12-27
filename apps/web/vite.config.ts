import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The API allows the browser origin http://localhost:5173 (CORS), so the
// dev server and `vite preview` both use exactly that address.
export default defineConfig({
  plugins: [react()],
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 5173, strictPort: true },
  build: { outDir: 'dist', sourcemap: true },
});
