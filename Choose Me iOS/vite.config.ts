import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// This iOS build has no server-side secrets or Gemini API keys in its bundle.
export default defineConfig({
  plugins: [react()],
  envPrefix: 'CHOOSEME_PUBLIC_',
  envDir: false,
  server: { host: '127.0.0.1', port: 3002, strictPort: true },
  define: { 'process.env.API_KEY': 'undefined', 'process.env.GEMINI_API_KEY': 'undefined' },
  resolve: { alias: { '@': path.resolve(__dirname, '.') } },
  esbuild: { drop: ['debugger'], pure: ['console.log', 'console.debug', 'console.info'] }
});
