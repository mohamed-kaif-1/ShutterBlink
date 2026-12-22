import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function copyBoothHtmlPlugin(): Plugin {
  let outDir = 'dist-offline';
  return {
    name: 'shutterblink-copy-booth-html',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const resolvedOutDir = path.resolve(outDir);
      const srcHtml = path.join(resolvedOutDir, 'index.html');
      const dstHtml = path.join(resolvedOutDir, 'shutterblink-booth.html');
      if (fs.existsSync(srcHtml)) {
        fs.copyFileSync(srcHtml, dstHtml);
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const isOffline = mode === 'offline' || process.env.VITE_SINGLEFILE === '1';

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isOffline ? [viteSingleFile(), copyBoothHtmlPlugin()] : []),
    ],
    test: {
      include: ['tests/**/*.test.ts'],
    },
  };
});
