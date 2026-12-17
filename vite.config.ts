import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  base: './',
  define: { __GUM_FREEZE__: command !== 'build' },
  resolve: { dedupe: ['react', 'react-dom', '@gum-jsx/core', '@gum-jsx/math', '@gum-jsx/maps'] },
  optimizeDeps: { include: ['fontkit', 'linebreak', 'acorn-jsx', 'canvaskit-wasm', 'react-reconciler'] },
}))
