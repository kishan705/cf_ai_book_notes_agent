import { generateText } from "ai";
import { createWorkersAI } from "workers-ai-provider";
import type { z } from "zod";

/**
 * Llama 3.3 70B on Workers AI.
 * Checked on the Workers AI models page (Dec 2026): supports function calling,
 * 24,000-token context window.
 */
export const LLAMA_33 = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/**
 * Workers AI defaults max_tokens to 256, which silently cuts off summaries.
 * Every call passes an explicit limit.
 */
export const MAX_OUTPUT_TOKENS = 1024;

/** AI SDK model handle for Llama 3.3, backed by the Workers AI binding (no API key). */
export function llama(env: Env) {
  return createWorkersAI({ binding: env.AI })(LLAMA_33);
}

/**
 * Pull the JSON object out of a model reply. Llama sometimes wraps JSON in
 * ```json fences or adds a sentence before it, so take the outermost {...}.
 */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("No JSON object found in the model reply");
  }
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Ask Llama 3.3 for JSON and validate it with a Zod schema. If the reply is
 * malformed, retry with the validation error so the model can correct itself.
 */
export async function generateJson<T>(
  env: Env,
  options: {
    prompt: string;
    schema: z.ZodType<T>;
    maxOutputTokens?: number;
    attempts?: number;
  }
): Promise<T> {
  const attempts = options.attempts ?? 2;
  let prompt = options.prompt;
  let lastError = "";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const { text } = await generateText({
      model: llama(env),
      prompt,
      temperature: 0.2,
      maxOutputTokens: options.maxOutputTokens ?? MAX_OUTPUT_TOKENS
    });
    try {
      return options.schema.parse(extractJson(text));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      prompt = `${options.prompt}\n\nYour previous reply could not be used (${lastError.slice(0, 300)}). Reply again with ONLY the JSON object.`;
    }
  }
  throw new Error(
    `Llama 3.3 did not return valid JSON after ${attempts} attempts: ${lastError}`
  );
}
