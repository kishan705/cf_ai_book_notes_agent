// Types and limits shared by the Worker (agent + workflow) and the React client.

export type ChapterStatus = "processing" | "ready" | "error";

export type ChapterInfo = {
  id: string;
  title: string;
  status: ChapterStatus;
  /** 0..1 while IngestChapterWorkflow runs, 1 when ready. */
  progress: number;
  /** Human-readable workflow stage, e.g. "Summarized part 2 of 4". */
  stage: string | null;
  error: string | null;
  createdAt: number;
};

export type BookInfo = {
  id: string;
  title: string;
  author: string | null;
  chapters: ChapterInfo[];
  flashcardCount: number;
};

export type ReviewReminder = {
  /** Schedule id from the agent's scheduler. */
  id: string;
  bookId: string | null;
  label: string;
  /** Epoch milliseconds. */
  dueAt: number;
};

/**
 * Agent state, synced to every open tab over the WebSocket.
 * Kept small on purpose: no chapter text or summaries, only the library index
 * and live workflow progress. Details are fetched on demand with getChapter().
 */
export type AgentState = {
  books: BookInfo[];
  reminders: ReviewReminder[];
};

export const INITIAL_STATE: AgentState = { books: [], reminders: [] };

export type Flashcard = {
  id: string;
  bookId: string;
  chapterId: string | null;
  front: string;
  back: string;
  createdAt: number;
};

export type ChapterDetail = {
  id: string;
  bookId: string;
  bookTitle: string;
  title: string;
  status: ChapterStatus;
  charCount: number;
  summary: string | null;
  keyIdeas: string[];
  flashcards: Flashcard[];
  error: string | null;
};

export type AddChapterInput = {
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  text: string;
};

/** Progress messages the workflow reports back to the agent. */
export type IngestProgress = {
  chapterId: string;
  stage: string;
  /** 0..1 */
  percent: number;
};

export const LIMITS = {
  minChapterChars: 200,
  /**
   * About 25k tokens. Keeps Workflow params well under the 1 MiB limit and the
   * pipeline to at most 9 Llama calls plus one merge call.
   */
  maxChapterChars: 100_000,
  maxTitleChars: 200,
  maxNoteChars: 2_000,
  maxFlashcardsPerCall: 10,
  maxReminderMinutes: 60 * 24 * 30
} as const;
