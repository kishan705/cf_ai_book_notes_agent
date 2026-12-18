# Prompt history

This project was built with an AI coding assistant (**Claude**, by Anthropic),
which the assignment encourages. Below is every prompt I sent, in order and
copied as written (typos included), with a one-line note on what came back.

The prompts the *app itself* sends to Llama 3.3 (chat system prompt, part
summaries, merge, flashcards) are a separate thing; they live in
[`src/prompts.ts`](./src/prompts.ts).

---

## 1. Understanding the task

**Prompt 1**

```
https://developers.cloudflare.com/agents/
what is this
```

> Explained what Cloudflare Agents is (agents as Durable Objects with state,
> scheduling, WebSockets, tools).

**Prompt 2**

```
so it is any assingment or something ?
```

> Explained that the link is documentation, not the assignment itself.

**Prompt 3** (I pasted the assignment text)

```
Optional Assignment: Please share GitHub repo URL for the project here
We plan to fast track candidates who complete an assignment to build a type of [AI-powered application](https://agents.cloudflare.com/) on Cloudflare. An AI-powered application should include the following components:

* LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
* Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
* User input via chat or voice (recommend using Pages or Realtime)
* Memory or state

Find additional documentation [here](https://developers.cloudflare.com/agents/).
Note: AI-assisted coding is encouraged, but you have to submit prompt history.
```

**Prompt 4**

```
https://agents.cloudflare.com/
```

> Mapped each of the four requirements to Cloudflare products (Workers AI,
> Workflows / Durable Objects, Pages or static assets, Durable Object state)
> and suggested building on my existing Book Notes idea.

**Prompt 5**

```
can u make this assignement 
??
just give me asnwer yes / no
```

**Prompt 6**

```
ok so give me best prompt for this 
so i can share whole chats and prompt to tehm
```

> The assistant drafted a detailed build prompt (project idea, architecture,
> phases, working rules). I used it as Prompt 7.

## 2. Building it

**Prompt 7** (main build prompt)

```
I'm applying to Cloudflare and building their optional assignment: an AI-powered application on Cloudflare. I want to build it with you step by step. I'll submit this chat as my prompt history, so briefly explain key decisions as we go.

## Assignment requirements (all must be met)
1. LLM: Llama 3.3 on Workers AI (@cf/meta/llama-3.3-70b-instruct-fp8-fast; confirm the exact model ID on the Workers AI models page)
2. Workflow / coordination: Cloudflare Workflows, Workers, or Durable Objects
3. User input via chat or voice: Cloudflare Pages (or Workers static assets) or Realtime
4. Memory or state

Submission: public GitHub repo with the prefix cf_ai_, a README.md with project docs and clear instructions to run it locally and try each component, and a PROMPTS.md with the AI prompts I used.

## What I want to build: cf_ai_book_notes_agent
A reading companion. A user pastes a book chapter or their own notes, and the app:
- turns the chapter into a structured summary + key ideas (in the background, durably)
- lets them chat about everything they've saved ("what did chapter 3 say about habits?", "compare these two books")
- makes flashcards from their notes and schedules a review reminder
- remembers each user's library and chat history across sessions

## Architecture (Agents SDK, `agents` package, TypeScript)
- BookNotesAgent: an AIChatAgent (Durable Object), one instance per user. Holds chat history plus SQL tables for books, chapters, summaries, flashcards. Tools the LLM can call: saveNote, listBooks, getChapterSummary, searchNotes, makeFlashcards, scheduleReview (using the agent's built-in scheduler).
- IngestChapterWorkflow: a Cloudflare Workflow triggered when a chapter is added. Steps: split into chunks → summarize each chunk with Llama 3.3 → merge into one chapter summary + key ideas → write the result back into that user's agent. Each step retryable.
- Frontend: small React chat UI served via Pages/static assets, connected over WebSocket with the agents React hooks (useAgent / useAgentChat), streaming responses. A mic button using the browser Web Speech API for voice input.
- Stretch (only after the core works): Vectorize + a Workers AI embedding model for semantic search over notes.

## How I want you to work
- Check the current Cloudflare docs before using any API (developers.cloudflare.com/agents, /workflows, /workers-ai). The Agents SDK changes fast, so don't guess function names or config keys. Tell me when you're unsure.
- Work in phases and stop after each so I can run it: (1) scaffold + wrangler.jsonc with AI, Durable Object and Workflow bindings and migrations, (2) agent with chat + state, (3) workflow, (4) frontend + voice, (5) README + PROMPTS.md, (6) deploy.
- Give complete files with their paths, not fragments, plus exact commands (npm install, npx wrangler dev, npx wrangler deploy).
- Keep it small and clean: typed code, error handling for LLM/tool failures, no external API keys (Workers AI binding only).
- README: a Mermaid architecture diagram, how each of the 4 requirements is met and where in the code, local setup, and a "try it" walkthrough.

Start with phase 1: show the file tree for the whole project, then only the phase 1 files.
```

> **Phase 1.** The assistant checked the current docs and the docs bundled
> with the `agents` package, confirmed the Llama 3.3 model ID (24k-token
> context, function calling, 256-token default `max_tokens`), then scaffolded
> the project: `wrangler.jsonc` with AI, Durable Object (SQLite migration) and
> Workflow bindings, plus `/api/health` and `/api/llm-ping`. Testing found two
> problems: `@cloudflare/vite-plugin` v2 no longer reads `wrangler.jsonc`
> (pinned to v1, as in Cloudflare's `agents-starter`), and the dry-run deploy
> has to run after the Vite build.

**Prompt 8**

```
make one whole project zip folder and then give me the steps for pusing it on github
```

> **Phases 2–5.** The assistant built the agent (chat with six tools, SQLite
> library, synced state, scheduler), the ingestion Workflow, the React UI with
> voice input, a mock model plus an end-to-end browser test (20/20 checks),
> and this README and PROMPTS.md. The end-to-end test caught a real bug (the
> chapter panel covered the Send button on laptop screens), which was fixed by
> making the panel a third column. It also caught a dev-only WebSocket warning
> caused by React StrictMode, which was removed as in the official starter.
> Then it packaged the project and wrote steps for pushing it to GitHub.
