import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// No <StrictMode>: its dev-only double mount opens and closes the agent
// WebSocket once, which logs a stale-socket warning. Cloudflare's
// agents-starter renders without it for the same reason.
createRoot(document.getElementById("root")!).render(<App />);
