import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  base: './',
  define: { __GUM_FREEZE__: command !== 'build' },
  resolve: { dedupe: ['react', 'react-dom', '@gum-jsx/core', '@gum-jsx/math', '@gum-jsx/maps'] },
  optimizeDeps: {
    // Layout and GPU rendering share live glyphs through the local core module.
    // Keep edits to either package out of Vite's dependency bundle cache.
    exclude: ['@gum-jsx/core', '@gum-jsx/gpu'],
    include: ['fontkit', 'linebreak', 'acorn-jsx', 'canvaskit-wasm', 'react-reconciler'],
  },
}))
