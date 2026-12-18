import { useAgent } from "agents/react";
import type { BookNotesAgent } from "../agent";
import type { AgentState } from "../shared";

/**
 * WebSocket connection to this browser's BookNotesAgent instance
 * (/agents/book-notes-agent/<userId>). Gives synced state (agent.state) and
 * typed RPC to the @callable() methods (agent.stub.addChapter(...)).
 */
export function useBookNotesAgent(userId: string) {
  return useAgent<BookNotesAgent, AgentState>({
    agent: "BookNotesAgent",
    name: userId
  });
}

export type BookNotesClient = ReturnType<typeof useBookNotesAgent>;

const USER_ID_KEY = "book-notes:user-id";
let sessionFallbackId: string | null = null;

/**
 * Anonymous per-browser identity: a random UUID kept in localStorage, so each
 * visitor gets their own agent (and their own SQLite library). There is no
 * login; see "Limitations" in the README.
 */
export function getUserId(): string {
  try {
    let id = localStorage.getItem(USER_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(USER_ID_KEY, id);
    }
    return id;
  } catch {
    // Storage blocked (private mode, strict settings): private for this page load only.
    sessionFallbackId ??= crypto.randomUUID();
    return sessionFallbackId;
  }
}
