import { AIChatAgent } from "@cloudflare/ai-chat";
import { callable } from "agents";
import {
  convertToModelMessages,
  pruneMessages,
  stepCountIs,
  streamText,
  type UIMessage
} from "ai";
import { z } from "zod";
import { LibraryDb } from "./db";
import { MAX_OUTPUT_TOKENS, generateJson, llama } from "./llm";
import { chatSystemPrompt, flashcardPrompt } from "./prompts";
import {
  INITIAL_STATE,
  LIMITS,
  type AddChapterInput,
  type AgentState,
  type ChapterDetail,
  type IngestProgress,
  type ReviewReminder
} from "./shared";
import { createTools } from "./tools";

/**
 * Only the most recent messages go to the model. Llama 3.3 on Workers AI has a
 * 24k-token context, and the full history stays in SQLite anyway.
 */
const MAX_CONTEXT_MESSAGES = 20;

const FlashcardsSchema = z.object({
  cards: z
    .array(z.object({ front: z.string().min(3), back: z.string().min(1) }))
    .min(1)
});

type ReminderPayload = { bookId: string | null; label: string };

/**
 * One BookNotesAgent per user: a Durable Object with its own SQLite database.
 *
 * - Chat: AIChatAgent stores the conversation and streams Llama 3.3 replies.
 * - Memory: books, chapter summaries, notes and flashcards live in SQL (db.ts);
 *   a small library index is synced to the UI as agent state.
 * - Coordination: addChapter() starts IngestChapterWorkflow, which reports
 *   progress back here and calls saveChapterResult() when it finishes.
 * - Scheduling: scheduleReview() uses the agent's built-in scheduler.
 */
export class BookNotesAgent extends AIChatAgent<Env, AgentState> {
  initialState: AgentState = INITIAL_STATE;
  maxPersistedMessages = 300;

  #library: LibraryDb | null = null;

  /** SQL access, with the schema created the first time it is used after a wake-up. */
  get library(): LibraryDb {
    if (!this.#library) {
      this.#library = new LibraryDb(this.sql.bind(this));
      this.#library.migrate();
    }
    return this.#library;
  }

  // ---------- chat ----------

  async onChatMessage(
    _onFinish?: unknown,
    options?: { abortSignal?: AbortSignal }
  ) {
    const result = streamText({
      model: llama(this.env),
      system: chatSystemPrompt(new Date(), this.library.chapterIndex()),
      messages: pruneMessages({
        messages: await convertToModelMessages(recentMessages(this.messages)),
        toolCalls: "before-last-2-messages"
      }),
      tools: createTools(this),
      stopWhen: stepCountIs(5),
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      temperature: 0.3,
      abortSignal: options?.abortSignal,
      onError: ({ error }) => console.error("Llama 3.3 chat error", error)
    });

    return result.toUIMessageStreamResponse({
      onError: (error) =>
        `Sorry, the model call failed: ${error instanceof Error ? error.message : String(error)}`
    });
  }

  // ---------- methods the React UI calls over the WebSocket ----------

  @callable()
  async addChapter(
    input: AddChapterInput
  ): Promise<{ bookId: string; chapterId: string }> {
    const bookTitle = input.bookTitle?.trim() ?? "";
    const chapterTitle = input.chapterTitle?.trim() ?? "";
    const author = input.author?.trim() || null;
    const text = input.text?.trim() ?? "";

    if (!bookTitle || !chapterTitle) {
      throw new Error("Book title and chapter title are required.");
    }
    if (
      bookTitle.length > LIMITS.maxTitleChars ||
      chapterTitle.length > LIMITS.maxTitleChars
    ) {
      throw new Error(`Titles must be under ${LIMITS.maxTitleChars} characters.`);
    }
    if (text.length < LIMITS.minChapterChars) {
      throw new Error(
        `Paste at least ${LIMITS.minChapterChars} characters of chapter text.`
      );
    }
    if (text.length > LIMITS.maxChapterChars) {
      throw new Error(
        `That's ${text.length.toLocaleString()} characters. The limit is ${LIMITS.maxChapterChars.toLocaleString()}; split it into two chapters.`
      );
    }

    const bookId = this.library.findOrCreateBook(bookTitle, author);
    const chapterId = crypto.randomUUID();
    this.library.insertChapter({
      id: chapterId,
      bookId,
      title: chapterTitle,
      charCount: text.length
    });
    await this.syncState();

    try {
      const workflowId = await this.runWorkflow(
        "INGEST_CHAPTER_WORKFLOW",
        { bookId, chapterId, bookTitle, chapterTitle, text },
        {
          id: `ingest-${chapterId}`,
          agentBinding: "BookNotesAgent",
          metadata: { chapterId }
        }
      );
      this.library.setChapterWorkflow(chapterId, workflowId);
    } catch (err) {
      this.library.failChapter(chapterId, `Could not start processing: ${errorMessage(err)}`);
      await this.syncState();
      throw err;
    }
    return { bookId, chapterId };
  }

  @callable()
  async getChapter(chapterId: string): Promise<ChapterDetail | null> {
    return this.library.getChapter(chapterId);
  }

  @callable()
  async deleteBook(bookId: string): Promise<boolean> {
    const deleted = this.library.deleteBook(bookId);
    for (const r of this.state.reminders.filter((r) => r.bookId === bookId)) {
      await this.cancelSchedule(r.id);
    }
    await this.syncState();
    return deleted;
  }

  @callable()
  async cancelReminder(reminderId: string): Promise<boolean> {
    const cancelled = await this.cancelSchedule(reminderId);
    await this.syncState();
    return cancelled;
  }

  // ---------- called by IngestChapterWorkflow ----------

  /** RPC from the workflow's last step. Safe to call twice (step retries). */
  async saveChapterResult(
    chapterId: string,
    result: { summary: string; keyIdeas: string[]; parts: number }
  ): Promise<void> {
    const updated = this.library.completeChapter(
      chapterId,
      result.summary,
      result.keyIdeas
    );
    if (!updated) return;
    await this.syncState();

    const chapter = this.library.getChapter(chapterId);
    if (!chapter) return;
    const ideas = chapter.keyIdeas.slice(0, 3).map((k) => `- ${k}`).join("\n");
    await this.announce(
      `📗 Finished reading **${chapter.title}** (${chapter.bookTitle}). Top ideas:\n${ideas}\n\nAsk me about it, or say "make flashcards" to start studying.`
    );
  }

  async onWorkflowProgress(
    _workflowName: string,
    _instanceId: string,
    progress: unknown
  ): Promise<void> {
    const p = progress as IngestProgress;
    this.library.setChapterProgress(p.chapterId, p.stage, p.percent);
    await this.syncState();
  }

  async onWorkflowError(
    _workflowName: string,
    instanceId: string,
    error: string
  ): Promise<void> {
    const chapterId = this.library.chapterIdForWorkflow(instanceId);
    if (!chapterId) return;
    this.library.failChapter(chapterId, error);
    await this.syncState();
  }

  // ---------- used by tools ----------

  async makeFlashcards(chapterId: string, count: number) {
    const chapter = this.library.getChapter(chapterId);
    if (!chapter) return { error: `No chapter with id ${chapterId}.` };
    if (chapter.status !== "ready" || !chapter.summary) {
      return {
        error: `Chapter "${chapter.title}" is not ready yet, so there's nothing to make cards from.`
      };
    }

    const { cards } = await generateJson(this.env, {
      prompt: flashcardPrompt({
        bookTitle: chapter.bookTitle,
        chapterTitle: chapter.title,
        summary: chapter.summary,
        keyIdeas: chapter.keyIdeas,
        notes: this.library.notesForBook(chapter.bookId),
        count
      }),
      schema: FlashcardsSchema,
      maxOutputTokens: 1500
    });

    const saved = this.library.insertFlashcards(
      chapter.bookId,
      chapter.id,
      cards.slice(0, count)
    );
    await this.syncState();
    return {
      book: chapter.bookTitle,
      chapter: chapter.title,
      cards: saved.map((c) => ({ front: c.front, back: c.back }))
    };
  }

  async scheduleReview(minutesFromNow: number, bookId?: string) {
    const book = bookId ? this.library.getBook(bookId) : null;
    if (bookId && !book) {
      return { error: `No book with id ${bookId}. Call listBooks to get valid ids.` };
    }
    const label = book ? `Review "${book.title}"` : "Review your flashcards";
    const schedule = await this.schedule<ReminderPayload>(
      minutesFromNow * 60,
      "sendReviewReminder",
      { bookId: book?.id ?? null, label }
    );
    await this.syncState();
    return {
      scheduled: true,
      label,
      remindAt: new Date(schedule.time * 1000).toISOString()
    };
  }

  /** Scheduler callback: posts the reminder into the chat. */
  async sendReviewReminder(payload: ReminderPayload): Promise<void> {
    const cards = this.library.countFlashcards(payload.bookId);
    await this.announce(
      cards > 0
        ? `⏰ Time to review! ${payload.label}: you have ${cards} flashcard${cards === 1 ? "" : "s"}. Say "quiz me" and I'll ask them one at a time.`
        : `⏰ ${payload.label}. You don't have flashcards yet. Ask me to make some from a chapter.`
    );
    await this.syncState();
  }

  // ---------- helpers ----------

  /** Rebuild the small library index that every open tab renders. */
  private async syncState(): Promise<void> {
    const now = Date.now();
    const reminders: ReviewReminder[] = (await this.listSchedules())
      .filter((s) => s.callback === "sendReviewReminder" && s.time * 1000 > now)
      .map((s) => {
        const payload = s.payload as ReminderPayload;
        return {
          id: s.id,
          bookId: payload.bookId,
          label: payload.label,
          dueAt: s.time * 1000
        };
      })
      .sort((a, b) => a.dueAt - b.dueAt);
    this.setState({ books: this.library.listBooks(), reminders });
  }

  /**
   * Add an assistant message to the chat without running the model, e.g. when
   * a chapter finishes or a reminder fires. persistMessages() stores it and
   * broadcasts it to every open tab.
   */
  private async announce(text: string): Promise<void> {
    await this.waitUntilStable({ timeout: 15_000 });
    const message: UIMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      parts: [{ type: "text", text }]
    };
    await this.persistMessages([...this.messages, message]);
  }
}

/** Last N messages, starting at a user message so the model sees a clean turn order. */
function recentMessages(messages: UIMessage[]): UIMessage[] {
  const recent = messages.slice(-MAX_CONTEXT_MESSAGES);
  const firstUser = recent.findIndex((m) => m.role === "user");
  return firstUser > 0 ? recent.slice(firstUser) : recent;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
