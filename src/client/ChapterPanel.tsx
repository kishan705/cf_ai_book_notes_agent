import { useEffect, useState } from "react";
import type { ChapterDetail, ChapterInfo } from "../shared";
import type { BookNotesClient } from "./agent-client";

type Props = {
  agent: BookNotesClient;
  chapter: ChapterInfo;
  /** Changes when flashcards are added, so the panel refetches. */
  flashcardCount: number;
  onClose: () => void;
};

/** Side panel with a chapter's summary, key ideas and flashcards. */
export function ChapterPanel({ agent, chapter, flashcardCount, onClose }: Props) {
  const [detail, setDetail] = useState<ChapterDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Refetch when the chapter finishes processing or gets new flashcards.
  useEffect(() => {
    let cancelled = false;
    setError(null);
    agent.stub
      .getChapter(chapter.id)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [agent, chapter.id, chapter.status, flashcardCount]);

  return (
    <aside className="panel" aria-label={`Chapter: ${chapter.title}`}>
      <header className="dialog-header">
        <div>
          <p className="muted small">{detail?.bookTitle}</p>
          <h2>{chapter.title}</h2>
        </div>
        <button type="button" className="btn-ghost" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </header>

      {error && <p className="banner banner-error">{error}</p>}

      {chapter.status === "processing" && (
        <p className="muted">
          Summarizing in the background: {chapter.stage ?? "queued"} (
          {Math.round(chapter.progress * 100)}%).
        </p>
      )}
      {chapter.status === "error" && (
        <p className="banner banner-error">
          Processing failed: {chapter.error}. Try adding the chapter again.
        </p>
      )}

      {detail?.summary && (
        <>
          <h3>Summary</h3>
          <p className="summary">{detail.summary}</p>
        </>
      )}

      {detail && detail.keyIdeas.length > 0 && (
        <>
          <h3>Key ideas</h3>
          <ul className="key-ideas">
            {detail.keyIdeas.map((idea) => (
              <li key={idea}>{idea}</li>
            ))}
          </ul>
        </>
      )}

      {detail && detail.flashcards.length > 0 && (
        <>
          <h3>Flashcards</h3>
          <p className="muted small">Click a card to reveal the answer.</p>
          <div className="flashcards">
            {detail.flashcards.map((card) => (
              <FlashcardView key={card.id} front={card.front} back={card.back} />
            ))}
          </div>
        </>
      )}

      {detail?.status === "ready" && detail.flashcards.length === 0 && (
        <p className="muted small">
          No flashcards yet. Ask in the chat: “make 5 flashcards from {chapter.title}”.
        </p>
      )}
    </aside>
  );
}

function FlashcardView({ front, back }: { front: string; back: string }) {
  const [flipped, setFlipped] = useState(false);
  return (
    <button
      type="button"
      className={`flashcard ${flipped ? "flipped" : ""}`}
      onClick={() => setFlipped((f) => !f)}
      aria-label={flipped ? `Answer: ${back}` : `Question: ${front}`}
    >
      <span className="flashcard-label">{flipped ? "Answer" : "Question"}</span>
      {flipped ? back : front}
    </button>
  );
}
