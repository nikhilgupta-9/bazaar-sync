import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  optimizeDeps: {
    // All page components are statically imported from App.jsx (no
    // React.lazy route-splitting), so Vite's dep scanner should already see
    // every one of these at cold start — but listing them explicitly makes
    // pre-bundling deterministic instead of "whatever the scanner happens to
    // discover first". Without this, the first time a page that only this
    // route imports (e.g. OptionChain's lightweight-charts, StrategyBuilder's
    // recharts) gets hit mid-session, Vite can decide it needs to
    // re-optimize on the fly — that re-optimization changes every dep
    // chunk's content hash, so a tab that already loaded
    // react-dom_client.js?v=<old-hash> starts getting 504 "Outdated
    // Optimize Dep" on every subsequent request. Pre-bundling everything up
    // front removes the mid-session re-optimize trigger entirely.
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
      'react/jsx-dev-runtime',
      'recharts',
      'lightweight-charts',
      'socket.io-client',
      'axios',
      'dompurify',
      'marked',
      'gsap',
      '@gsap/react',
      'embla-carousel-react',
      'react-icons/fi',
      'react-icons/fc',
      'react-icons/io',
      'react-icons/sl',
      'react-icons/tb',
    ],
  },
})