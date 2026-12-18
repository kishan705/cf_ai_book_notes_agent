import { useAgentChat } from "@cloudflare/ai-chat/react";
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent
} from "react";
import Markdown from "react-markdown";
import type { BookNotesClient } from "./agent-client";
import { useSpeechInput } from "./useSpeechInput";

const TOOL_LABELS: Record<string, string> = {
  listBooks: "Checked your library",
  searchNotes: "Searched your notes",
  getChapterSummary: "Read a chapter summary",
  saveNote: "Saved a note",
  makeFlashcards: "Made flashcards",
  scheduleReview: "Scheduled a reminder"
};

const SUGGESTIONS = [
  "What books have I saved?",
  "Summarize my latest chapter in 3 bullets",
  "Make 5 flashcards from my latest chapter",
  "Remind me to review in 10 minutes"
];

export function Chat({ agent }: { agent: BookNotesClient }) {
  const { messages, sendMessage, status, stop, clearHistory, error } =
    useAgentChat({ agent });
  const [input, setInput] = useState("");
  const busy = status === "submitted" || status === "streaming";

  const appendSpoken = useCallback(
    (text: string) => setInput((prev) => (prev ? `${prev} ${text}` : text)),
    []
  );
  const speech = useSpeechInput(appendSpoken);

  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    if (speech.listening) speech.stop();
    void sendMessage({ text: trimmed });
    setInput("");
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    send(input);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  };

  return (
    <section className="chat" aria-label="Chat with your reading companion">
      <header className="chat-header">
        <div>
          <h2>Reading companion</h2>
          <p className="muted">Llama 3.3 on Workers AI · remembers your library</p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              if (confirm("Clear the whole conversation? Your library is kept.")) clearHistory();
            }}
          >
            Clear chat
          </button>
        )}
      </header>

      <div className="messages" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty">
            <p>
              Add a chapter on the left, then ask me about it. I can answer
              questions, compare books, save notes, make flashcards and remind
              you to review.
            </p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" className="chip" onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <MessageView key={m.id} message={m} />)
        )}
        {status === "submitted" && <div className="msg msg-assistant typing">Thinking…</div>}
        {error && (
          <div className="banner banner-error" role="alert">
            Something went wrong: {error.message}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={onSubmit}>
        <textarea
          value={speech.listening && speech.interim ? `${input} ${speech.interim}`.trim() : input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={speech.listening ? "Listening…" : "Ask about your books, or say “make flashcards”"}
          rows={2}
          aria-label="Message"
        />
        <div className="composer-actions">
          {speech.supported && (
            <button
              type="button"
              className={`btn-icon ${speech.listening ? "recording" : ""}`}
              onClick={speech.listening ? speech.stop : speech.start}
              aria-pressed={speech.listening}
              title={speech.listening ? "Stop voice input" : "Speak your message"}
            >
              {speech.listening ? "■" : "🎤"}
            </button>
          )}
          {busy ? (
            <button type="button" className="btn" onClick={() => stop()}>
              Stop
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={!input.trim()}>
              Send
            </button>
          )}
        </div>
      </form>
      {speech.error && <p className="hint hint-error">{speech.error}</p>}
    </section>
  );
}

function MessageView({ message }: { message: UIMessage }) {
  const parts = message.parts.filter(
    (p) => (p.type === "text" && p.text.trim()) || isToolUIPart(p)
  );
  if (parts.length === 0) return null;

  return (
    <div className={`msg msg-${message.role}`}>
      {parts.map((part, i) => {
        if (part.type === "text") {
          return (
            <div key={i} className="msg-text">
              <Markdown>{part.text}</Markdown>
            </div>
          );
        }
        if (isToolUIPart(part)) {
          const name = getToolName(part);
          const failed = part.state === "output-error";
          const done = part.state === "output-available";
          return (
            <div key={i} className={`tool-chip ${failed ? "tool-chip-error" : ""}`}>
              <span aria-hidden>{done ? "✓" : failed ? "✕" : "…"}</span>
              {TOOL_LABELS[name] ?? name}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}
