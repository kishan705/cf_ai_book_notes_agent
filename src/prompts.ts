// All prompts in one place, so they are easy to review and tune.

/**
 * System prompt for the chat agent. The compact library index is included so
 * Llama 3.3 can pass correct chapter/book ids to tools without guessing.
 */
export function chatSystemPrompt(now: Date, libraryIndex: string): string {
  return `You are Book Notes, a friendly reading companion. You help the user remember and understand the books they are reading.

Their library (books, chapter summaries, notes and flashcards) is stored in tools. Rules:
- Never invent what a book says. Before answering a question about the user's books, call searchNotes or getChapterSummary and answer only from what the tools return. Name the book and chapter you used.
- If the tools return nothing relevant, say so plainly and suggest adding the chapter with the "Add chapter" button.
- To compare books or chapters, fetch each chapter summary first, then compare.
- When the user asks you to remember or note something, call saveNote.
- When the user asks for flashcards or a quiz, call makeFlashcards, then show the cards as numbered Q/A pairs. When quizzing, ask one question at a time and wait for the answer.
- When the user asks for a reminder, call scheduleReview and confirm the time it returns.
- Chapters with status "processing" are still being summarized. Tell the user to wait a moment.
- Keep replies short and easy to skim: a few sentences or a short bullet list.

Current date and time (UTC): ${now.toISOString()}

Library index (chapterId | book | chapter | status):
${libraryIndex || "(empty: the user has not added any chapters yet)"}`;
}

export function chunkSummaryPrompt(p: {
  bookTitle: string;
  chapterTitle: string;
  part: number;
  totalParts: number;
  text: string;
}): string {
  return `You are summarizing part ${p.part} of ${p.totalParts} of the chapter "${p.chapterTitle}" from the book "${p.bookTitle}".

Write 5 to 10 concise bullet points covering the main arguments, examples, definitions, and any names or numbers worth remembering. Use only information from the text. Reply with the bullet points only, no introduction.

TEXT:
"""
${p.text}
"""`;
}

export function mergePrompt(p: {
  bookTitle: string;
  chapterTitle: string;
  partSummaries: string[];
}): string {
  const parts = p.partSummaries
    .map((s, i) => `Part ${i + 1}:\n${s}`)
    .join("\n\n");
  return `Below are notes on each part of the chapter "${p.chapterTitle}" from the book "${p.bookTitle}". Combine them into one study summary of the whole chapter.

Reply with ONLY a JSON object, with no code fences and no text before or after it, in exactly this shape:
{"summary": "one paragraph of 120 to 200 words", "keyIdeas": ["5 to 8 key ideas, each under 25 words"]}

NOTES:
${parts}`;
}

export function flashcardPrompt(p: {
  bookTitle: string;
  chapterTitle: string;
  summary: string;
  keyIdeas: string[];
  notes: string[];
  count: number;
}): string {
  const notes = p.notes.length
    ? `\nThe reader's own notes:\n${p.notes.map((n) => `- ${n}`).join("\n")}\n`
    : "";
  return `Create ${p.count} flashcards to help a reader remember the chapter "${p.chapterTitle}" from the book "${p.bookTitle}". Use only the material below. Each question should test one idea; each answer should be under 40 words.

Reply with ONLY a JSON object, with no code fences and no text before or after it, in exactly this shape:
{"cards": [{"front": "question", "back": "answer"}]}

Chapter summary:
${p.summary}

Key ideas:
${p.keyIdeas.map((k) => `- ${k}`).join("\n")}
${notes}`;
}
