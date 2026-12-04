import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cloudflare } from '@cloudflare/vite-plugin';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) =>
  mode === 'snapshot'
    ? // `npm run snapshot`: one self-contained HTML file, data injected by scripts/snapshot.ts.
      { plugins: [react(), viteSingleFile()], build: { outDir: 'dist-snapshot', emptyOutDir: true } }
    : // The Cloudflare plugin runs worker/index.ts inside the Vite dev server, so
      // `npm run dev` gives the same /auth and /osm routes as production.
      { plugins: [react(), cloudflare()] },
);
