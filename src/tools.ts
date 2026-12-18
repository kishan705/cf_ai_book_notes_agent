import { tool } from "ai";
import { z } from "zod";
import type { BookNotesAgent } from "./agent";
import { LIMITS } from "./shared";

/**
 * Tools Llama 3.3 can call during a chat turn. They run on the server inside
 * the user's BookNotesAgent, so they read and write that user's SQLite library.
 *
 * Expected problems (unknown id, chapter still processing) are returned as
 * { error } so the model can explain them instead of the turn failing.
 */
export function createTools(agent: BookNotesAgent) {
  return {
    listBooks: tool({
      description:
        "List the user's books with their chapters (ids, titles, processing status) and flashcard counts.",
      inputSchema: z.object({}),
      execute: async () => ({ books: agent.library.listBooks() })
    }),

    searchNotes: tool({
      description:
        "Keyword search across all chapter summaries, key ideas and the user's saved notes. Use it before answering questions about the user's books.",
      inputSchema: z.object({
        query: z.string().min(1).describe("Keywords to look for, e.g. 'habit loop cue reward'")
      }),
      execute: async ({ query }) => {
        const results = agent.library.search(query);
        return results.length
          ? { results }
          : { results, message: "Nothing in the library matches that query." };
      }
    }),

    getChapterSummary: tool({
      description:
        "Get the full summary and key ideas of one chapter by its chapterId (from the library index or listBooks).",
      inputSchema: z.object({ chapterId: z.string().min(1) }),
      execute: async ({ chapterId }) => {
        const chapter = agent.library.getChapter(chapterId);
        if (!chapter) return { error: `No chapter with id ${chapterId}.` };
        if (chapter.status !== "ready") {
          return {
            error: `Chapter "${chapter.title}" is ${chapter.status === "processing" ? "still being summarized" : "not available (processing failed)"}.`
          };
        }
        return {
          book: chapter.bookTitle,
          chapter: chapter.title,
          summary: chapter.summary,
          keyIdeas: chapter.keyIdeas,
          flashcards: chapter.flashcards.length
        };
      }
    }),

    saveNote: tool({
      description:
        "Save a note the user wants to remember, optionally linked to a book.",
      inputSchema: z.object({
        content: z.string().min(1).max(LIMITS.maxNoteChars),
        bookId: z.string().optional().describe("Book id, if the note is about a specific book")
      }),
      execute: async ({ content, bookId }) => {
        if (bookId && !agent.library.getBook(bookId)) {
          return { error: `No book with id ${bookId}. Call listBooks to get valid ids.` };
        }
        const noteId = agent.library.insertNote(content.trim(), bookId ?? null);
        return { saved: true, noteId };
      }
    }),

    makeFlashcards: tool({
      description:
        "Generate flashcards (question/answer pairs) from one chapter's summary and save them.",
      inputSchema: z.object({
        chapterId: z.string().min(1),
        count: z.coerce
          .number()
          .int()
          .min(1)
          .max(LIMITS.maxFlashcardsPerCall)
          .default(5)
          .describe("How many cards to make (1-10)")
      }),
      execute: async ({ chapterId, count }) => agent.makeFlashcards(chapterId, count)
    }),

    scheduleReview: tool({
      description:
        "Schedule a review reminder that appears in this chat after the given number of minutes.",
      inputSchema: z.object({
        minutesFromNow: z.coerce
          .number()
          .int()
          .min(1)
          .max(LIMITS.maxReminderMinutes)
          .describe("Minutes from now, e.g. 60 for one hour, 1440 for tomorrow"),
        bookId: z.string().optional().describe("Book to review; omit for all flashcards")
      }),
      execute: async ({ minutesFromNow, bookId }) =>
        agent.scheduleReview(minutesFromNow, bookId)
    })
  };
}
