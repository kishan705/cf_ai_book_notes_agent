// TEST-ONLY config (npm run dev:mock): the real app, with workers-ai-provider
// swapped for a scripted mock model and remote bindings turned off, so the
// agent, tools, SQL, workflow, scheduler and UI run with no Cloudflare login.
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import agents from "agents/vite";
import { defineConfig } from "vite";
export default defineConfig({
  resolve: { alias: { "workers-ai-provider": path.resolve(import.meta.dirname, "mock-workers-ai.ts") } },
  plugins: [agents(), react(), cloudflare({ remoteBindings: false })]
});
