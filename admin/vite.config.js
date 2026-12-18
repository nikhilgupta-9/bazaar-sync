import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Fixed dev port — deliberately different from client/'s 5173 so both apps
// can run side by side. See CLAUDE.md Phase 10 for why this is a fully
// separate app/deployment, not a route inside client/.
//
// Moved from 5174 to 5175 (2026-11-10): port 5174 is permanently occupied
// on this machine by an unrelated project's (printmont/frontend) long-running
// Vite dev server, not a stale/orphaned bazaar-sync process — confirmed via
// `lsof -iTCP:5174 -sTCP:LISTEN` + `ps` (live parent, not orphaned), so it
// was left running rather than killed. If deploying for real, pick whichever
// port is actually free in that environment.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5175,
    strictPort: true,
  },
})
