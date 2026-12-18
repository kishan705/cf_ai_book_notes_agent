import { generateText } from "ai";
import { AgentWorkflow } from "agents/workflows";
import type { AgentWorkflowEvent, AgentWorkflowStep } from "agents/workflows";
import { z } from "zod";
import type { BookNotesAgent } from "../agent";
import { generateJson, llama } from "../llm";
import { chunkSummaryPrompt, mergePrompt } from "../prompts";
import type { IngestProgress } from "../shared";

/** Input for one run, sent by BookNotesAgent.addChapter() via runWorkflow(). */
export type IngestChapterParams = {
  bookId: string;
  chapterId: string;
  bookTitle: string;
  chapterTitle: string;
  text: string;
};

/**
 * ~12k characters ≈ 3k tokens per part. With the prompt and a 700-token
 * answer that is far inside Llama 3.3's 24k-token window, and small parts give
 * better, more detailed bullet points than one giant prompt.
 */
export const CHUNK_CHARS = 12_000;

/** Every Llama call is its own step: retried with backoff, never re-run once it succeeds. */
const LLM_STEP = {
  retries: { limit: 3, delay: "10 seconds", backoff: "exponential" },
  timeout: "3 minutes"
} as const;

const ChapterSummarySchema = z.object({
  summary: z.string().min(50),
  keyIdeas: z.array(z.string().min(3)).min(3).max(10)
});

/**
 * Durable background pipeline for a pasted chapter:
 *   split into parts -> summarize each part (one step per Llama call)
 *   -> merge into a chapter summary + key ideas -> save into the user's agent.
 *
 * Why a Workflow instead of doing this inside the chat agent: a long chapter
 * needs up to 10 model calls (a minute or more). Workflows persist every
 * finished step, so a crash or a failed call resumes at the failed part
 * instead of starting over, and the chat stays responsive meanwhile.
 */
export class IngestChapterWorkflow extends AgentWorkflow<
  BookNotesAgent,
  IngestChapterParams,
  IngestProgress
> {
  async run(
    event: AgentWorkflowEvent<IngestChapterParams>,
    step: AgentWorkflowStep
  ) {
    const { chapterId, bookTitle, chapterTitle, text } = event.payload;

    // Deterministic and cheap, so it doesn't need to be a step: a replay
    // produces exactly the same parts, which keeps the step names stable.
    const parts = splitIntoChunks(text, CHUNK_CHARS);
    await this.reportProgress({
      chapterId,
      stage: `Split into ${parts.length} part${parts.length === 1 ? "" : "s"}`,
      percent: 0.05
    });

    const partSummaries: string[] = [];
    for (const [i, part] of parts.entries()) {
      const summary = await step.do(
        `summarize-part-${i + 1}-of-${parts.length}`,
        LLM_STEP,
        async () => {
          const { text: bullets } = await generateText({
            model: llama(this.env),
            prompt: chunkSummaryPrompt({
              bookTitle,
              chapterTitle,
              part: i + 1,
              totalParts: parts.length,
              text: part
            }),
            temperature: 0.2,
            maxOutputTokens: 700
          });
          if (!bullets.trim()) throw new Error("Llama 3.3 returned an empty summary");
          return bullets.trim();
        }
      );
      partSummaries.push(summary);
      await this.reportProgress({
        chapterId,
        stage: `Summarized part ${i + 1} of ${parts.length}`,
        percent: 0.1 + (0.75 * (i + 1)) / parts.length
      });
    }

    const merged = await step.do("merge-into-chapter-summary", LLM_STEP, async () =>
      generateJson(this.env, {
        prompt: mergePrompt({ bookTitle, chapterTitle, partSummaries }),
        schema: ChapterSummarySchema,
        maxOutputTokens: 1200
      })
    );
    await this.reportProgress({ chapterId, stage: "Saving to your library", percent: 0.95 });

    await step.do(
      "save-to-library",
      { retries: { limit: 5, delay: "2 seconds", backoff: "exponential" } },
      async () => {
        await this.agent.saveChapterResult(chapterId, {
          summary: merged.summary,
          keyIdeas: merged.keyIdeas,
          parts: parts.length
        });
      }
    );

    await step.reportComplete({ chapterId, parts: parts.length });
    return { chapterId, parts: parts.length };
  }
}

/**
 * Split text into parts of at most `maxChars`, breaking on paragraph, then
 * sentence, then word boundaries so no part starts mid-sentence if avoidable.
 */
export function splitIntoChunks(text: string, maxChars: number): string[] {
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pieces: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length <= maxChars) {
      pieces.push(paragraph);
      continue;
    }
    // Oversized paragraph: fall back to sentences, then hard-wrap on spaces.
    let current = "";
    for (const sentence of paragraph.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [paragraph]) {
      if ((current + sentence).length > maxChars && current) {
        pieces.push(current.trim());
        current = "";
      }
      if (sentence.length > maxChars) {
        for (let s = 0; s < sentence.length; s += maxChars) {
          pieces.push(sentence.slice(s, s + maxChars).trim());
        }
      } else {
        current += sentence;
      }
    }
    if (current.trim()) pieces.push(current.trim());
  }

  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    const next = current ? `${current}\n\n${piece}` : piece;
    if (next.length > maxChars && current) {
      chunks.push(current);
      current = piece;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [text.slice(0, maxChars)];
}
