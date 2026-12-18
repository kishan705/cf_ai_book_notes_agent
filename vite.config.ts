import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import agents from "agents/vite";
import { defineConfig } from "vite";

// agents(): TC39 decorator transform for @callable() (Vite 8's Oxc can't do it yet).
// cloudflare(): runs the Worker, Durable Objects and Workflows in workerd during
// `vite dev`, and builds the Worker + static assets for `wrangler deploy`.
export default defineConfig({
  plugins: [agents(), react(), cloudflare()]
});
