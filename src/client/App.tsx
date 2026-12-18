import { useState } from "react";
import { INITIAL_STATE, type BookInfo } from "../shared";
import { AddChapterDialog } from "./AddChapterDialog";
import { ChapterPanel } from "./ChapterPanel";
import { Chat } from "./Chat";
import { Library } from "./Library";
import { getUserId, useBookNotesAgent } from "./agent-client";

const userId = getUserId();

export function App() {
  const agent = useBookNotesAgent(userId);
  const state = agent.state ?? INITIAL_STATE;
  const [showAdd, setShowAdd] = useState(false);
  const [openChapterId, setOpenChapterId] = useState<string | null>(null);

  const openBook = state.books.find((b) =>
    b.chapters.some((c) => c.id === openChapterId)
  );
  const openChapter = openBook?.chapters.find((c) => c.id === openChapterId);

  const deleteBook = async (book: BookInfo) => {
    if (!confirm(`Delete "${book.title}" with its chapters, notes and flashcards?`)) return;
    if (openBook?.id === book.id) setOpenChapterId(null);
    await agent.stub.deleteBook(book.id);
  };

  return (
    <div className={`app ${openChapter ? "with-panel" : ""}`}>
      <Library
        books={state.books}
        reminders={state.reminders}
        connected={agent.identified}
        onAddChapter={() => setShowAdd(true)}
        onOpenChapter={setOpenChapterId}
        onDeleteBook={deleteBook}
        onCancelReminder={(id) => void agent.stub.cancelReminder(id)}
      />

      <main className="main">
        <Chat agent={agent} />
      </main>

      {openChapter && openBook && (
        <ChapterPanel
          agent={agent}
          chapter={openChapter}
          flashcardCount={openBook.flashcardCount}
          onClose={() => setOpenChapterId(null)}
        />
      )}

      {showAdd && (
        <AddChapterDialog
          agent={agent}
          books={state.books}
          onClose={() => setShowAdd(false)}
        />
      )}
    </div>
  );
}
