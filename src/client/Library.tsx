import type { BookInfo, ChapterInfo, ReviewReminder } from "../shared";

type Props = {
  books: BookInfo[];
  reminders: ReviewReminder[];
  connected: boolean;
  onAddChapter: () => void;
  onOpenChapter: (chapterId: string) => void;
  onDeleteBook: (book: BookInfo) => void;
  onCancelReminder: (reminderId: string) => void;
};

export function Library({
  books,
  reminders,
  connected,
  onAddChapter,
  onOpenChapter,
  onDeleteBook,
  onCancelReminder
}: Props) {
  return (
    <aside className="library" aria-label="Your library">
      <header className="library-header">
        <h1>📚 Book Notes</h1>
        <span className={`status-dot ${connected ? "online" : ""}`} title={connected ? "Connected" : "Connecting…"} />
      </header>

      <button type="button" className="btn btn-primary btn-block" onClick={onAddChapter}>
        + Add chapter
      </button>

      {books.length === 0 ? (
        <p className="muted small">
          Your library is empty. Paste a chapter you're reading and it will be
          summarized in the background.
        </p>
      ) : (
        <ul className="books">
          {books.map((book) => (
            <li key={book.id} className="book">
              <div className="book-title">
                <div>
                  <strong>{book.title}</strong>
                  {book.author && <span className="muted small"> · {book.author}</span>}
                </div>
                <button
                  type="button"
                  className="btn-ghost small"
                  onClick={() => onDeleteBook(book)}
                  title={`Delete ${book.title}`}
                  aria-label={`Delete ${book.title}`}
                >
                  ✕
                </button>
              </div>
              <ul className="chapters">
                {book.chapters.map((chapter) => (
                  <ChapterRow key={chapter.id} chapter={chapter} onOpen={onOpenChapter} />
                ))}
              </ul>
              {book.flashcardCount > 0 && (
                <p className="muted small">🗂 {book.flashcardCount} flashcards</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {reminders.length > 0 && (
        <section className="reminders">
          <h3>Upcoming reviews</h3>
          <ul>
            {reminders.map((r) => (
              <li key={r.id}>
                <span>
                  ⏰ {r.label}
                  <br />
                  <span className="muted small">{formatWhen(r.dueAt)}</span>
                </span>
                <button
                  type="button"
                  className="btn-ghost small"
                  onClick={() => onCancelReminder(r.id)}
                  aria-label={`Cancel reminder: ${r.label}`}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  );
}

function ChapterRow({
  chapter,
  onOpen
}: {
  chapter: ChapterInfo;
  onOpen: (id: string) => void;
}) {
  return (
    <li className={`chapter chapter-${chapter.status}`}>
      <button type="button" className="chapter-button" onClick={() => onOpen(chapter.id)}>
        <span className="chapter-title">{chapter.title}</span>
        <span className={`badge badge-${chapter.status}`}>
          {chapter.status === "processing" ? "Summarizing" : chapter.status === "ready" ? "Ready" : "Failed"}
        </span>
      </button>
      {chapter.status === "processing" && (
        <div className="progress" aria-label={`${Math.round(chapter.progress * 100)}% done`}>
          <div className="progress-bar" style={{ width: `${Math.max(5, chapter.progress * 100)}%` }} />
          <span className="muted small">{chapter.stage ?? "Queued"}</span>
        </div>
      )}
      {chapter.status === "error" && chapter.error && (
        <p className="small error-text">{chapter.error}</p>
      )}
    </li>
  );
}

function formatWhen(epochMs: number): string {
  return new Date(epochMs).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}
