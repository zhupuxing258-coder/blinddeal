import { defineConfig } from 'vite'
import { createRequire } from 'node:module'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const proxy = { '/api': 'http://127.0.0.1:8787' }
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Windows sandbox profiles can deny esbuild's parent-directory scan.
  // Resolve only relative imports inside prebundled dependencies via Node.
  optimizeDeps: process.platform === 'win32' ? {
    esbuildOptions: {
      plugins: [{
        name: 'windows-relative-dependencies',
        setup(build) {
          build.onResolve({ filter: /^\.{1,2}\// }, args => {
            if (args.importer.includes('node_modules'))
              return { path: createRequire(args.importer).resolve(args.path) }
          })
        },
      }],
    },
  } : undefined,
  server: { proxy },
  preview: { proxy },
  build: { outDir: 'dist' },
})
