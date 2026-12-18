# Book Notes Agent (`cf_ai_book_notes_agent`)

A reading companion built on Cloudflare. Paste a chapter you're reading; a
Cloudflare Workflow summarizes it in the background with **Llama 3.3 on
Workers AI**, and a stateful **Agents SDK** agent (a Durable Object) remembers
your library so you can chat about it, compare books, save notes, generate
flashcards and get review reminders, by typing or by voice.

**Live demo:** _add your `*.workers.dev` URL here after `npm run deploy`_

---

## What it does

- **Add a chapter.** Paste up to 100,000 characters. It is split into parts,
  each part is summarized by Llama 3.3, and the parts are merged into one
  chapter summary plus key ideas. Progress shows live in the sidebar
  ("Summarized part 2 of 3") while you keep chatting.
- **Chat about your books.** "What did chapter 3 say about habits?", "Compare
  these two books". The agent searches your saved summaries and notes with
  tools and answers only from them, naming the chapter it used.
- **Study.** "Make 5 flashcards from chapter 1" creates flashcards you can flip
  in the chapter panel. "Remind me to review in 1 hour" schedules a reminder
  that appears in the chat when it's due, even if the tab was closed.
- **Voice input.** The mic button uses the browser's Web Speech API (Chrome,
  Edge, Safari) to turn speech into a chat message.
- **Memory.** Every browser gets its own agent instance with its own SQLite
  database: chat history, books, chapters, notes, flashcards and schedules all
  survive reloads and restarts.

## How it meets the assignment

| Requirement | Implementation | Where |
| --- | --- | --- |
| **LLM** | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on Workers AI via the `AI` binding and `workers-ai-provider`. Used for chat with tool calling, part summaries, the merged chapter summary and flashcards. No external API keys. | `src/llm.ts`, `src/agent.ts`, `src/workflows/ingest-chapter.ts`, `src/prompts.ts` |
| **Workflow / coordination** | `IngestChapterWorkflow` (Cloudflare Workflows): one durable, retried step per Llama call, progress reported back to the agent, result saved via RPC. Plus the agent's scheduler (Durable Object alarms) for reminders. | `src/workflows/ingest-chapter.ts`, `src/agent.ts` (`addChapter`, `onWorkflowProgress`, `saveChapterResult`, `scheduleReview`) |
| **User input (chat or voice)** | React chat UI served as Workers static assets, connected to the agent over WebSocket (`useAgent` + `useAgentChat`, streaming replies). Voice via the Web Speech API. | `src/client/` (`Chat.tsx`, `useSpeechInput.ts`) |
| **Memory / state** | `BookNotesAgent` extends `AIChatAgent` (a Durable Object). Chat history is persisted by the SDK; the library lives in the agent's SQLite (`db.ts`); a small library index is synced to every open tab as agent state. | `src/agent.ts`, `src/db.ts`, `src/shared.ts` |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React UI<br/>chat · library · voice"]
  end

  subgraph Worker["Cloudflare Worker (src/server.ts)"]
    Agent["BookNotesAgent<br/>AIChatAgent · Durable Object<br/>SQLite: chat, books, chapters,<br/>notes, flashcards, schedules"]
    WF["IngestChapterWorkflow<br/>Cloudflare Workflows"]
  end

  AI["Workers AI<br/>Llama 3.3 70B"]

  UI <-- "WebSocket: chat stream,<br/>state sync, @callable RPC" --> Agent
  Agent -- "runWorkflow()" --> WF
  WF -- "reportProgress() /<br/>saveChapterResult() RPC" --> Agent
  Agent -- "streamText + tools,<br/>flashcards" --> AI
  WF -- "summarize each part,<br/>merge to JSON" --> AI
  Agent -- "schedule() → alarm" --> Agent
```

**Life of a chapter**

1. The UI calls `agent.stub.addChapter()` (a `@callable` method over the WebSocket).
2. The agent validates the input, inserts the chapter as `processing`, syncs
   state (the sidebar shows it right away) and starts `IngestChapterWorkflow`.
3. The workflow splits the text into ~12k-character parts. Each part is
   summarized in its own `step.do()` with 3 retries and exponential backoff,
   so a failed call resumes at that part instead of starting over.
   `reportProgress()` updates the sidebar after every part.
4. A final step merges the part summaries into `{ summary, keyIdeas }` JSON,
   validated with Zod (with one self-correcting retry if Llama returns bad JSON).
5. The workflow calls `this.agent.saveChapterResult()`. The agent stores the
   result, marks the chapter `ready` and posts a "Finished reading…" message
   into the chat with `persistMessages()`. If the workflow ultimately fails,
   `onWorkflowError` marks the chapter `Failed` with the reason.

**A chat turn**

`onChatMessage` sends the last 20 messages plus a system prompt that includes
a compact library index (chapter ids and titles, so the model can call tools
with real ids) to Llama 3.3 with six tools: `listBooks`, `searchNotes`,
`getChapterSummary`, `saveNote`, `makeFlashcards`, `scheduleReview`. Up to 5
tool steps run per turn, and the reply streams back over the WebSocket.

## Try it (walkthrough)

1. Open the app and click **+ Add chapter**, then **Use sample chapter** (a
   short original text about memory) and **Summarize chapter**.
2. Watch the chapter go from *Summarizing* to *Ready* in the sidebar; the agent
   posts the top ideas in the chat. Click the chapter to see the full summary
   and key ideas.
3. In the chat, try:
   - `What books have I saved?`
   - `What does chapter 1 say about re-reading?`
   - `Make 5 flashcards from chapter 1`, then open the chapter and click a card to flip it
   - `Save a note: try spaced repetition for one week`
   - `Remind me to review in 1 minute` (the reminder appears in the sidebar, then in the chat)
4. Click the 🎤 button and ask a question by voice (Chrome/Edge/Safari).
5. Reload the page: the library and the conversation are still there.
6. Add a long chapter (10k+ characters) to see multi-part progress.

## Run it locally

**Requirements:** Node.js **22.19+** and a Cloudflare account (the free plan is
enough to try it). Workers AI models always run on Cloudflare, so local dev
uses your account for Llama calls.

```bash
git clone https://github.com/<your-username>/cf_ai_book_notes_agent.git
cd cf_ai_book_notes_agent
npm install
npx wrangler login     # once, opens the browser
npm run types          # generates env.d.ts from wrangler.jsonc
npm run check          # typecheck
npm run dev            # http://localhost:5173
```

Quick checks:

- `http://localhost:5173/api/health`: all bindings should be `true`
- `http://localhost:5173/api/llm-ping`: a live Llama 3.3 call that replies `pong`

## Deploy

```bash
npm run deploy
```

This builds the React app and deploys the Worker, the Durable Object (with
its SQLite migration) and the Workflow in one step. Open the printed
`https://cf-ai-book-notes-agent.<your-subdomain>.workers.dev` URL and check
`/api/llm-ping` there too.

## Run without a Cloudflare account (mock model + end-to-end test)

`test/` contains a scripted stand-in for `workers-ai-provider`. With it, the
real agent, tools, SQL, Workflow (including retries), scheduler and UI all
run locally with no login:

```bash
npm run dev:mock       # http://localhost:5175 (replies are clearly marked MOCK)
npm run test:e2e       # in a second terminal; needs Chrome (set CHROME_PATH if not found)
```

The end-to-end test (about 90 seconds) drives the UI with headless Chrome. It
covers: adding chapters, live 3-part workflow progress, every chat tool,
flashcards syncing to the sidebar, the chapter panel, a reminder that fires
after one minute, a forced workflow failure surfacing as *Failed* after
retries, persistence across reloads, and deleting a book.

## Project structure

```
src/
├── server.ts                 Worker entry: /api/health, /api/llm-ping, /agents/* routing
├── agent.ts                  BookNotesAgent: chat, callable methods, workflow callbacks, scheduler
├── tools.ts                  The six LLM tools
├── db.ts                     SQLite schema + queries (one database per user)
├── llm.ts                    Llama 3.3 model handle, JSON extraction + validated retries
├── prompts.ts                Every prompt in one place
├── shared.ts                 Types and limits shared by server and client
├── workflows/
│   └── ingest-chapter.ts     IngestChapterWorkflow + text splitter
└── client/
    ├── main.tsx, App.tsx     Entry and layout
    ├── agent-client.ts       useAgent wrapper + anonymous per-browser user id
    ├── Chat.tsx              Streaming chat, tool-call chips, voice button
    ├── Library.tsx           Books, chapter status/progress, reminders
    ├── AddChapterDialog.tsx  Paste a chapter (or load the sample)
    ├── ChapterPanel.tsx      Summary, key ideas, flashcards
    ├── useSpeechInput.ts     Web Speech API hook
    ├── sample.ts             Original sample chapter
    └── styles.css            Light/dark styles
test/                         Mock model, mock dev config, end-to-end test
wrangler.jsonc                AI, Durable Object, Workflow bindings + SQLite migration
```

## Design decisions

- **Workflow for ingestion, agent for chat.** Summarizing a long chapter takes
  up to 10 model calls. As a Workflow each call is a durable, retried step, and
  the chat stays responsive. The Agents SDK docs suggest Workflows over the
  agent's own `queue()` for work longer than ~30 seconds.
- **Chunk size from the model's limits.** Llama 3.3 on Workers AI has a 24k-token
  context. Parts of ~12k characters (~3k tokens) leave plenty of room for the
  prompt and output, and smaller parts give more detailed notes. Workers AI
  defaults `max_tokens` to 256, so every call sets it explicitly.
- **One Durable Object per user.** Each browser gets an unguessable UUID and its
  own agent, so data is isolated by construction and there's no `user_id`
  column anywhere. The agent's SQLite holds the library; only a small index
  (titles, status, progress) is broadcast as state, and details are fetched on
  demand with `getChapter()`.
- **Grounded answers.** The system prompt includes a compact library index so
  Llama passes real chapter ids to tools, and tells it to answer only from tool
  results. Expected tool problems (unknown id, chapter still processing) are
  returned as `{ error }` so the model can explain them instead of failing.
- **Robust JSON from an open model.** Llama sometimes wraps JSON in code fences
  or adds a sentence. `generateJson()` extracts the outermost object, validates
  it with Zod and retries once with the validation error.
- **Idempotent callbacks.** `saveChapterResult()` is safe to run twice (the
  workflow step may retry), and late progress messages can't overwrite a
  finished chapter.
- **Workers static assets instead of a separate Pages project.** The UI and
  agent deploy together on one origin, so the WebSocket needs no CORS setup.
  This is the same layout as Cloudflare's `agents-starter`.
- **`@cloudflare/vite-plugin` v1.** v2 moved to `cloudflare.config.ts` and the
  new `cf` CLI; the Agents docs and starter still use v1 with `wrangler.jsonc`.

## Limitations and next steps

- **No login.** Identity is an anonymous UUID in `localStorage`; clearing site
  data starts a fresh library. Next: Cloudflare Access or OAuth, with the agent
  named by user id.
- **Keyword search.** `searchNotes` scores keywords across summaries, key ideas
  and notes in memory, which is fine for one user's library. Next: Vectorize +
  a Workers AI embedding model for semantic search across raw chapter text.
- **Voice input depends on the browser** (no Firefox support). Next: Workers AI
  Whisper for server-side transcription, or Cloudflare Realtime for voice chat.
- **Chapters are capped at 100,000 characters** to stay within Workflow
  parameter limits and keep each run to at most ~10 model calls.

## AI assistance

This project was built with an AI coding assistant (Claude), as the assignment
allows. Every prompt I used is in [PROMPTS.md](./PROMPTS.md).
