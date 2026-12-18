import { useState, type FormEvent } from "react";
import { LIMITS, type BookInfo } from "../shared";
import type { BookNotesClient } from "./agent-client";
import { SAMPLE_CHAPTER } from "./sample";

type Props = {
  agent: BookNotesClient;
  books: BookInfo[];
  onClose: () => void;
};

export function AddChapterDialog({ agent, books, onClose }: Props) {
  const [bookTitle, setBookTitle] = useState(books[0]?.title ?? "");
  const [author, setAuthor] = useState("");
  const [chapterTitle, setChapterTitle] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chars = text.trim().length;
  const tooShort = chars < LIMITS.minChapterChars;
  const tooLong = chars > LIMITS.maxChapterChars;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (tooShort || tooLong || !bookTitle.trim() || !chapterTitle.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      // Returns as soon as the workflow is started; progress then arrives via agent state.
      await agent.stub.addChapter({ bookTitle, author, chapterTitle, text });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  };

  const loadSample = () => {
    setBookTitle(SAMPLE_CHAPTER.bookTitle);
    setAuthor(SAMPLE_CHAPTER.author);
    setChapterTitle(SAMPLE_CHAPTER.chapterTitle);
    setText(SAMPLE_CHAPTER.text);
  };

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-chapter-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={onSubmit}
      >
        <header className="dialog-header">
          <h2 id="add-chapter-title">Add a chapter</h2>
          <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <p className="muted small">
          Paste the text of a chapter (or your own notes on it). A Cloudflare
          Workflow splits it into parts, summarizes each with Llama 3.3 and
          saves the result to your library. You can keep chatting meanwhile.
        </p>

        <div className="field-row">
          <label>
            Book
            <input
              list="book-titles"
              value={bookTitle}
              onChange={(e) => setBookTitle(e.target.value)}
              maxLength={LIMITS.maxTitleChars}
              placeholder="Atomic Habits"
              required
            />
            <datalist id="book-titles">
              {books.map((b) => (
                <option key={b.id} value={b.title} />
              ))}
            </datalist>
          </label>
          <label>
            Author <span className="muted">(optional)</span>
            <input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              maxLength={LIMITS.maxTitleChars}
              placeholder="James Clear"
            />
          </label>
        </div>

        <label>
          Chapter
          <input
            value={chapterTitle}
            onChange={(e) => setChapterTitle(e.target.value)}
            maxLength={LIMITS.maxTitleChars}
            placeholder="Chapter 3: How to Build Better Habits"
            required
          />
        </label>

        <label>
          Text
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={10}
            placeholder="Paste the chapter text here…"
            required
          />
          <span className={`small ${tooLong ? "error-text" : "muted"}`}>
            {chars.toLocaleString()} / {LIMITS.maxChapterChars.toLocaleString()} characters
            {tooShort && chars > 0 && ` · at least ${LIMITS.minChapterChars}`}
          </span>
        </label>

        {error && (
          <p className="banner banner-error" role="alert">
            {error}
          </p>
        )}

        <footer className="dialog-footer">
          <button type="button" className="btn-ghost" onClick={loadSample}>
            Use sample chapter
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || tooShort || tooLong || !bookTitle.trim() || !chapterTitle.trim()}
          >
            {submitting ? "Starting…" : "Summarize chapter"}
          </button>
        </footer>
      </form>
    </div>
  );
}
