import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vite runs this file in Node; the project has no Node types, so declare the one thing used.
declare const process: { env: Record<string, string | undefined> };

// The backend of this service. Port 8000 belongs to the Portal on a dev machine.
// AGENTS_BACKEND and VITE_PORT let a second copy run against a test backend.
const backend = process.env.AGENTS_BACKEND ?? 'http://127.0.0.1:8100';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: Number(process.env.VITE_PORT ?? 5190),
    strictPort: true,
    proxy: { '/api': backend, '/auth': backend, '/downloads': backend },
  },
});
