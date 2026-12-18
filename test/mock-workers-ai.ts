// TEST-ONLY stand-in for workers-ai-provider, aliased in by test/vite.config.ts.
// Returns scripted outputs (part bullets, merge JSON, flashcard JSON) and calls
// each chat tool based on keywords, so every code path can be exercised.
// A chapter containing FORCE_MOCK_FAILURE makes every model call throw, to
// test workflow retries and the error path.
import { MockLanguageModelV4 } from "ai/test";

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 }
};

type Msg = { role: string; content: unknown };
function textOf(m: Msg): string {
  if (typeof m.content === "string") return m.content;
  return (m.content as { type: string; text?: string; output?: unknown }[])
    .map((p) => (p.type === "text" ? p.text : p.type === "tool-result" ? JSON.stringify(p.output) : ""))
    .join(" ");
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createWorkersAI(_opts: { binding: unknown }) {
  return (modelId: string) =>
    new MockLanguageModelV4({
      modelId,
      doGenerate: async ({ prompt }) => {
        const all = (prompt as Msg[]).map(textOf).join("\n");
        let text = "pong";
        if (all.includes("FORCE_MOCK_FAILURE")) throw new Error("Mock Workers AI outage");
        if (all.includes("You are summarizing part")) {
          const m = all.match(/part (\d+) of (\d+)/);
          await sleep(700);
          text = `- Mock point A for part ${m?.[1]} of ${m?.[2]}\n- Forgetting curve: memory fades fast, then slower\n- Retrieval practice beats re-reading`;
        } else if (all.includes("Combine them into one study summary")) {
          await sleep(500);
          text = "Sure! ```json\n" + JSON.stringify({
            summary: "MOCK SUMMARY. The chapter explains the forgetting curve discovered by Ebbinghaus, shows that recall (not re-reading) flattens it, and recommends spaced reviews and flashcards written in your own words.",
            keyIdeas: ["Forgetting is fast at first, then slows", "Retrieval practice strengthens memory", "Spacing reviews beats cramming", "Good flashcards test one idea"]
          }) + "\n```";
        } else if (all.includes("Create ") && all.includes("flashcards")) {
          const n = Number(all.match(/Create (\d+) flashcards/)?.[1] ?? 3);
          text = JSON.stringify({ cards: Array.from({ length: n }, (_, i) => ({ front: `Mock question ${i + 1}: what is retrieval practice?`, back: `Mock answer ${i + 1}: testing yourself to recall an idea.` })) });
        }
        return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] };
      },
      doStream: async ({ prompt }) => {
        const msgs = prompt as Msg[];
        const last = msgs[msgs.length - 1];
        const system = msgs.find((m) => m.role === "system");
        const firstChapterId = system ? textOf(system).match(/^([0-9a-f-]{36}) \|/m)?.[1] : undefined;
        const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
        const call = (toolName: string, input: object) =>
          parts.push({ type: "tool-call", toolCallId: crypto.randomUUID(), toolName, input: JSON.stringify(input) },
            { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage });
        const say = (t: string) =>
          parts.push({ type: "text-start", id: "t1" }, ...t.split(/(?<= )/).map((d) => ({ type: "text-delta", id: "t1", delta: d })),
            { type: "text-end", id: "t1" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });

        if (last.role === "tool") {
          say(`MOCK REPLY based on tool result: ${textOf(last).slice(0, 160)}`);
        } else {
          const q = textOf(last).toLowerCase();
          if (q.includes("books")) call("listBooks", {});
          else if (q.includes("flashcard")) call("makeFlashcards", { chapterId: firstChapterId ?? "missing", count: "3" });
          else if (q.includes("remind")) call("scheduleReview", { minutesFromNow: 1 });
          else if (q.includes("note")) call("saveNote", { content: "Review spaced repetition every Sunday" });
          else if (q.includes("search") || q.includes("what")) call("searchNotes", { query: "retrieval practice forgetting" });
          else say("Hello! MOCK plain reply.");
        }
        return {
          stream: new ReadableStream({
            async start(controller) {
              for (const p of parts) { controller.enqueue(p); await sleep(15); }
              controller.close();
            }
          })
        } as never;
      }
    });
}
