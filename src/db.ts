import type {
  BookInfo,
  ChapterDetail,
  ChapterInfo,
  ChapterStatus,
  Flashcard
} from "./shared";

type SqlValue = string | number | boolean | null;

/** The Agent's `this.sql` template tag (synchronous SQLite in the Durable Object). */
export type SqlTag = <T = Record<string, SqlValue>>(
  strings: TemplateStringsArray,
  ...values: SqlValue[]
) => T[];

type ChapterRow = {
  id: string;
  book_id: string;
  title: string;
  char_count: number;
  status: ChapterStatus;
  stage: string | null;
  progress: number;
  summary: string | null;
  key_ideas: string | null;
  error: string | null;
  workflow_id: string | null;
  created_at: number;
};

type FlashcardRow = {
  id: string;
  book_id: string;
  chapter_id: string | null;
  front: string;
  back: string;
  created_at: number;
};

export type SearchHit = {
  source: "chapter" | "note";
  bookTitle: string;
  chapterTitle: string | null;
  chapterId: string | null;
  text: string;
};

/** Normalized key so "Atomic Habits " and "atomic habits" are the same book. */
function titleKey(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

function parseKeyIdeas(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function toFlashcard(r: FlashcardRow): Flashcard {
  return {
    id: r.id,
    bookId: r.book_id,
    chapterId: r.chapter_id,
    front: r.front,
    back: r.back,
    createdAt: r.created_at
  };
}

/** Snippet of `text` around the first matching term, so search results stay short. */
function snippet(text: string, terms: string[], size = 400): string {
  const lower = text.toLowerCase();
  const first = terms
    .map((t) => lower.indexOf(t))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b)[0];
  if (first === undefined || text.length <= size) return text.slice(0, size);
  const start = Math.max(0, first - size / 4);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + size)}…`;
}

/**
 * All SQL for one user's library. Each BookNotesAgent instance (one per user)
 * has its own SQLite database, so there is no user_id column anywhere.
 */
export class LibraryDb {
  constructor(private readonly sql: SqlTag) {}

  /** Idempotent schema setup, run once per agent wake-up. */
  migrate(): void {
    this.sql`CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      title_key TEXT NOT NULL UNIQUE,
      author TEXT,
      created_at INTEGER NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS chapters (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      char_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      stage TEXT,
      progress REAL NOT NULL DEFAULT 0,
      summary TEXT,
      key_ideas TEXT,
      error TEXT,
      workflow_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`;
    this.sql`CREATE INDEX IF NOT EXISTS chapters_book ON chapters(book_id)`;
    this.sql`CREATE INDEX IF NOT EXISTS chapters_workflow ON chapters(workflow_id)`;
    this.sql`CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      book_id TEXT REFERENCES books(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS flashcards (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      chapter_id TEXT REFERENCES chapters(id) ON DELETE CASCADE,
      front TEXT NOT NULL,
      back TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`;
    this.sql`CREATE INDEX IF NOT EXISTS flashcards_book ON flashcards(book_id)`;
  }

  // ---------- books ----------

  findOrCreateBook(title: string, author: string | null): string {
    const key = titleKey(title);
    const [existing] = this.sql<{ id: string }>`
      SELECT id FROM books WHERE title_key = ${key}`;
    if (existing) {
      if (author) {
        this.sql`UPDATE books SET author = ${author} WHERE id = ${existing.id} AND author IS NULL`;
      }
      return existing.id;
    }
    const id = crypto.randomUUID();
    this.sql`INSERT INTO books (id, title, title_key, author, created_at)
      VALUES (${id}, ${title.trim()}, ${key}, ${author}, ${Date.now()})`;
    return id;
  }

  getBook(bookId: string): { id: string; title: string } | null {
    const [book] = this.sql<{ id: string; title: string }>`
      SELECT id, title FROM books WHERE id = ${bookId}`;
    return book ?? null;
  }

  deleteBook(bookId: string): boolean {
    const exists = this.getBook(bookId);
    if (!exists) return false;
    // Explicit deletes: Durable Object SQLite does not enforce foreign keys by default.
    this.sql`DELETE FROM flashcards WHERE book_id = ${bookId}`;
    this.sql`DELETE FROM notes WHERE book_id = ${bookId}`;
    this.sql`DELETE FROM chapters WHERE book_id = ${bookId}`;
    this.sql`DELETE FROM books WHERE id = ${bookId}`;
    return true;
  }

  /** Library index for agent state and tools: books, chapters, flashcard counts. */
  listBooks(): BookInfo[] {
    const books = this.sql<{
      id: string;
      title: string;
      author: string | null;
      flashcard_count: number;
    }>`
      SELECT b.id, b.title, b.author,
        (SELECT COUNT(*) FROM flashcards f WHERE f.book_id = b.id) AS flashcard_count
      FROM books b ORDER BY b.created_at DESC`;
    const chapters = this.sql<ChapterRow>`
      SELECT * FROM chapters ORDER BY created_at ASC`;

    return books.map((b) => ({
      id: b.id,
      title: b.title,
      author: b.author,
      flashcardCount: b.flashcard_count,
      chapters: chapters
        .filter((c) => c.book_id === b.id)
        .map(
          (c): ChapterInfo => ({
            id: c.id,
            title: c.title,
            status: c.status,
            progress: c.progress,
            stage: c.stage,
            error: c.error,
            createdAt: c.created_at
          })
        )
    }));
  }

  /** One line per chapter, for the chat system prompt (capped to protect the context window). */
  chapterIndex(limit = 60): string {
    const rows = this.sql<{
      id: string;
      book: string;
      title: string;
      status: string;
    }>`
      SELECT c.id, b.title AS book, c.title, c.status
      FROM chapters c JOIN books b ON b.id = c.book_id
      ORDER BY c.created_at DESC LIMIT ${limit}`;
    return rows
      .map((r) => `${r.id} | ${r.book} | ${r.title} | ${r.status}`)
      .join("\n");
  }

  // ---------- chapters ----------

  insertChapter(c: {
    id: string;
    bookId: string;
    title: string;
    charCount: number;
  }): void {
    const now = Date.now();
    this.sql`INSERT INTO chapters
      (id, book_id, title, char_count, status, stage, progress, created_at, updated_at)
      VALUES (${c.id}, ${c.bookId}, ${c.title}, ${c.charCount}, 'processing', 'Queued', 0, ${now}, ${now})`;
  }

  setChapterWorkflow(chapterId: string, workflowId: string): void {
    this.sql`UPDATE chapters SET workflow_id = ${workflowId}, updated_at = ${Date.now()}
      WHERE id = ${chapterId}`;
  }

  setChapterProgress(chapterId: string, stage: string, progress: number): void {
    // Only while processing, so a late progress message can't overwrite "ready".
    this.sql`UPDATE chapters SET stage = ${stage}, progress = ${progress}, updated_at = ${Date.now()}
      WHERE id = ${chapterId} AND status = 'processing'`;
  }

  /** Returns false if the chapter no longer exists or was already completed (idempotent). */
  completeChapter(chapterId: string, summary: string, keyIdeas: string[]): boolean {
    const [row] = this.sql<{ status: string }>`
      SELECT status FROM chapters WHERE id = ${chapterId}`;
    if (!row || row.status === "ready") return false;
    this.sql`UPDATE chapters
      SET status = 'ready', stage = 'Ready', progress = 1, error = NULL,
          summary = ${summary}, key_ideas = ${JSON.stringify(keyIdeas)}, updated_at = ${Date.now()}
      WHERE id = ${chapterId}`;
    return true;
  }

  failChapter(chapterId: string, error: string): void {
    this.sql`UPDATE chapters SET status = 'error', stage = 'Failed', error = ${error.slice(0, 500)},
      updated_at = ${Date.now()} WHERE id = ${chapterId} AND status != 'ready'`;
  }

  chapterIdForWorkflow(workflowId: string): string | null {
    const [row] = this.sql<{ id: string }>`
      SELECT id FROM chapters WHERE workflow_id = ${workflowId}`;
    return row?.id ?? null;
  }

  getChapter(chapterId: string): ChapterDetail | null {
    const [c] = this.sql<ChapterRow & { book_title: string }>`
      SELECT c.*, b.title AS book_title FROM chapters c JOIN books b ON b.id = c.book_id
      WHERE c.id = ${chapterId}`;
    if (!c) return null;
    return {
      id: c.id,
      bookId: c.book_id,
      bookTitle: c.book_title,
      title: c.title,
      status: c.status,
      charCount: c.char_count,
      summary: c.summary,
      keyIdeas: parseKeyIdeas(c.key_ideas),
      flashcards: this.sql<FlashcardRow>`
        SELECT * FROM flashcards WHERE chapter_id = ${chapterId} ORDER BY created_at ASC`.map(
        toFlashcard
      ),
      error: c.error
    };
  }

  // ---------- notes ----------

  insertNote(content: string, bookId: string | null): string {
    const id = crypto.randomUUID();
    this.sql`INSERT INTO notes (id, book_id, content, created_at)
      VALUES (${id}, ${bookId}, ${content}, ${Date.now()})`;
    return id;
  }

  notesForBook(bookId: string, limit = 10): string[] {
    return this.sql<{ content: string }>`
      SELECT content FROM notes WHERE book_id = ${bookId}
      ORDER BY created_at DESC LIMIT ${limit}`.map((n) => n.content);
  }

  // ---------- flashcards ----------

  insertFlashcards(
    bookId: string,
    chapterId: string,
    cards: { front: string; back: string }[]
  ): Flashcard[] {
    const now = Date.now();
    return cards.map((card, i) => {
      const id = crypto.randomUUID();
      // +i keeps insertion order stable when sorting by created_at.
      this.sql`INSERT INTO flashcards (id, book_id, chapter_id, front, back, created_at)
        VALUES (${id}, ${bookId}, ${chapterId}, ${card.front}, ${card.back}, ${now + i})`;
      return { id, bookId, chapterId, front: card.front, back: card.back, createdAt: now + i };
    });
  }

  countFlashcards(bookId: string | null): number {
    const [row] = bookId
      ? this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM flashcards WHERE book_id = ${bookId}`
      : this.sql<{ n: number }>`SELECT COUNT(*) AS n FROM flashcards`;
    return row?.n ?? 0;
  }

  // ---------- search ----------

  /**
   * Keyword search over chapter summaries, key ideas and notes. A user's
   * library is small (it lives in one Durable Object), so scoring in memory is
   * simple and fast. Semantic search with Vectorize is the planned upgrade.
   */
  search(query: string, limit = 6): SearchHit[] {
    const terms = [
      ...new Set(
        query
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter((t) => t.length >= 3)
      )
    ].slice(0, 8);
    if (terms.length === 0) return [];

    const chapters = this.sql<{
      id: string;
      title: string;
      book: string;
      summary: string;
      key_ideas: string | null;
    }>`
      SELECT c.id, c.title, b.title AS book, c.summary, c.key_ideas
      FROM chapters c JOIN books b ON b.id = c.book_id
      WHERE c.status = 'ready' AND c.summary IS NOT NULL`;
    const notes = this.sql<{ content: string; book: string | null }>`
      SELECT n.content, b.title AS book FROM notes n LEFT JOIN books b ON b.id = n.book_id`;

    const score = (text: string) => {
      const lower = text.toLowerCase();
      return terms.reduce((s, t) => s + (lower.includes(t) ? 1 : 0), 0);
    };

    const hits: (SearchHit & { score: number })[] = [
      ...chapters.map((c) => {
        const ideas = parseKeyIdeas(c.key_ideas).join(" ");
        const titleBoost = score(`${c.book} ${c.title}`) > 0 ? 1 : 0;
        return {
          source: "chapter" as const,
          bookTitle: c.book,
          chapterTitle: c.title,
          chapterId: c.id,
          text: snippet(`${c.summary}\nKey ideas: ${ideas}`, terms),
          score: score(`${c.summary} ${ideas}`) + titleBoost
        };
      }),
      ...notes.map((n) => ({
        source: "note" as const,
        bookTitle: n.book ?? "(no book)",
        chapterTitle: null,
        chapterId: null,
        text: snippet(n.content, terms),
        score: score(n.content) + (n.book && score(n.book) > 0 ? 1 : 0)
      }))
    ];

    return hits
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ score: _score, ...hit }) => hit);
  }
}
