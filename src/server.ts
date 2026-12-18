import { routeAgentRequest } from "agents";
import { generateText } from "ai";
import { LLAMA_33, llama } from "./llm";

// Durable Object and Workflow classes must be exported from the Worker entry,
// with the same names as class_name in wrangler.jsonc.
export { BookNotesAgent } from "./agent";
export { IngestChapterWorkflow } from "./workflows/ingest-chapter";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    // Smoke test: every binding in wrangler.jsonc is present.
    if (url.pathname === "/api/health") {
      return Response.json({
        ok: true,
        model: LLAMA_33,
        bindings: {
          AI: Boolean(env.AI),
          BookNotesAgent: Boolean(env.BookNotesAgent),
          INGEST_CHAPTER_WORKFLOW: Boolean(env.INGEST_CHAPTER_WORKFLOW)
        }
      });
    }

    // Smoke test: one real Llama 3.3 call through the AI binding (use it after deploying).
    if (url.pathname === "/api/llm-ping") {
      try {
        const { text } = await generateText({
          model: llama(env),
          prompt: "Reply with exactly one word: pong",
          maxOutputTokens: 10
        });
        return Response.json({ ok: true, model: LLAMA_33, reply: text.trim() });
      } catch (err) {
        return Response.json(
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          { status: 502 }
        );
      }
    }

    // WebSocket + HTTP traffic for /agents/book-notes-agent/<user-id>.
    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  }
} satisfies ExportedHandler<Env>;
