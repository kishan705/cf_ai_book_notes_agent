// End-to-end test of the whole app against the mock model.
// 1) npm run dev:mock      (in another terminal)
// 2) npm run test:e2e      (CHROME_PATH=/path/to/chrome if not auto-detected)
// Takes ~90s because it waits for a real 1-minute review reminder and for
// the failing workflow to exhaust its retries.
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE_URL ?? "http://localhost:5175";
const SHOTS = path.join(import.meta.dirname, "screenshots");
mkdirSync(SHOTS, { recursive: true });
const CHROME =
  process.env.CHROME_PATH ??
  [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
  ].find((p) => existsSync(p));
if (!CHROME) throw new Error("Chrome not found. Set CHROME_PATH to your Chrome/Chromium binary.");
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const results = [];
const check = (name, ok, extra = "") => { results.push([name, ok]); log(ok ? "PASS" : "FAIL", name, extra); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1320, height: 860 });
page.on("pageerror", (e) => log("PAGE ERROR:", e.message));
page.on("console", (m) => { if (m.type() === "error") log("BROWSER console.error:", m.text().slice(0, 300)); });
page.on("dialog", (d) => d.accept());

const bodyText = () => page.evaluate(() => document.body.innerText);
const waitText = (t, timeout = 30000) => page.waitForFunction((t) => document.body.innerText.includes(t), { timeout, polling: 200 }, t);
const count = (t) => page.evaluate((t) => document.body.innerText.split(t).length - 1, t);
async function clickText(sel, text, timeout = 20000) {
  const h = await page.waitForFunction((sel, text) => [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === text && !e.disabled), { timeout }, sel, text);
  await h.asElement().click();
}
async function setValue(selector, value) {
  await page.waitForSelector(selector);
  await page.evaluate((selector, value) => {
    const el = document.querySelector(selector);
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, selector, value);
}
async function chat(text, expectChip) {
  const before = await count("MOCK REPLY");
  await setValue(".composer textarea", text);
  await clickText("button", "Send");
  await waitText(expectChip, 20000);
  await page.waitForFunction((n) => document.body.innerText.split("MOCK REPLY").length - 1 > n, { timeout: 20000 }, before);
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Send"), { timeout: 20000 });
}
async function addChapter(book, title, text) {
  await clickText("button", "+ Add chapter");
  await setValue('input[list="book-titles"]', book);
  await setValue('input[placeholder^="Chapter 3"]', title);
  await setValue('textarea[placeholder^="Paste the chapter"]', text);
  await clickText("button", "Summarize chapter");
  await page.waitForFunction(() => !document.querySelector(".dialog"), { timeout: 10000 });
}

try {
  await page.goto(BASE, { waitUntil: "networkidle2" });
  await page.waitForSelector(".status-dot.online", { timeout: 20000 });
  check("UI loads and WebSocket connects to the agent", true);
  check("mic button shown (Web Speech API available in Chrome)", (await page.$('button[title="Speak your message"]')) !== null);
  await page.screenshot({ path: `${SHOTS}/1-empty.png` });

  // 1. sample chapter through the real workflow
  await clickText("button", "+ Add chapter");
  await clickText("button", "Use sample chapter");
  await page.screenshot({ path: `${SHOTS}/2-add-dialog.png` });
  await clickText("button", "Summarize chapter");
  await page.waitForSelector(".badge-processing", { timeout: 10000 });
  check("chapter shows 'Summarizing' immediately", true);
  await page.waitForSelector(".badge-ready", { timeout: 60000 });
  check("workflow finishes and chapter becomes Ready", true);
  await waitText("Finished reading", 15000);
  check("agent announces finished chapter in chat (persistMessages)", true);

  // 2. long chapter -> 3 parts, watch live progress stages
  const long = Array.from({ length: 60 }, (_, i) => `Paragraph ${i}. ` + "Spaced repetition and retrieval practice help memory last longer. ".repeat(8)).join("\n\n");
  await addChapter("Notes on Learning", "Chapter 2: A long chapter", long);
  const stages = new Set();
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const s = await page.evaluate(() => [...document.querySelectorAll(".progress .muted")].map((e) => e.textContent));
    s.forEach((x) => stages.add(x));
    if ((await page.$$(".badge-ready")).length >= 2) break;
    if (stages.has("Summarized part 2 of 3") && !(await page.$(".shot-progress-taken"))) {
      await page.screenshot({ path: `${SHOTS}/3-progress.png` });
      await page.evaluate(() => document.body.classList.add("shot-progress-taken"));
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  log("stages seen:", [...stages].join(" | "));
  check("long chapter split into 3 parts with live progress", [...stages].some((s) => s.includes("of 3")));
  check("second chapter Ready", (await page.$$(".badge-ready")).length >= 2);

  // 3. chat + every tool
  await chat("What books have I saved?", "Checked your library");
  check("listBooks tool + reply", (await bodyText()).includes("Notes on Learning"));
  await chat("What did it say about forgetting? search", "Searched your notes");
  check("searchNotes tool finds summary text", (await bodyText()).includes("MOCK REPLY based on tool result"));
  await chat("Save a note for me", "Saved a note");
  check("saveNote tool", true);
  await chat("Make flashcards please", "Made flashcards");
  check("makeFlashcards tool (JSON parsed from fenced/clean output)", (await bodyText()).includes("Mock question"));
  await page.waitForFunction(() => document.body.innerText.includes("3 flashcards"), { timeout: 10000 });
  check("flashcard count synced to sidebar via agent state", true);

  // chapter panel with summary, key ideas, flashcards
  await clickText(".chapter-title", "Chapter 2: A long chapter");
  await page.waitForSelector(".flashcard", { timeout: 10000 });
  const panel = await page.$eval(".panel", (e) => e.innerText);
  check("chapter panel shows summary + key ideas + flashcards", panel.includes("MOCK SUMMARY") && panel.includes("Key ideas") && panel.includes("Mock question 1"));
  await page.click(".flashcard");
  check("flashcard flips to answer", (await page.$eval(".flashcard", (e) => e.innerText)).includes("Mock answer"));
  await page.screenshot({ path: `${SHOTS}/4-chat-and-panel.png` });
  await clickText(".panel button", "✕");

  await chat("Remind me to review", "Scheduled a reminder");
  await page.waitForSelector(".reminders li", { timeout: 10000 });
  check("scheduleReview: reminder listed in sidebar", true);

  // 4. failing chapter -> retries -> onWorkflowError
  await addChapter("Broken Book", "Will fail", "FORCE_MOCK_FAILURE " + "x ".repeat(300));
  log("waiting for reminder (60s) and workflow retries to exhaust...");
  await waitText("Time to review", 120000);
  check("scheduled reminder fires and posts into chat", true);
  await page.waitForFunction(() => !document.querySelector(".reminders li"), { timeout: 10000 });
  check("fired reminder removed from sidebar", true);
  await page.waitForSelector(".badge-error", { timeout: 150000 });
  const errText = await page.$eval(".chapter-error .error-text", (e) => e.innerText).catch(() => "");
  check("failed workflow marks chapter Failed with message", errText.length > 0, errText.slice(0, 120));
  await page.screenshot({ path: `${SHOTS}/5-reminder-and-error.png` });

  // 5. persistence across reload
  await page.reload({ waitUntil: "networkidle2" });
  await page.waitForSelector(".status-dot.online", { timeout: 20000 });
  await waitText("Finished reading", 15000);
  const after = await bodyText();
  check("library + chat history persist after reload", after.includes("Notes on Learning") && after.includes("Time to review") && after.includes("Chapter 2: A long chapter"));

  // 6. delete a book
  await page.click('button[aria-label="Delete Broken Book"]');
  await page.waitForFunction(() => !document.body.innerText.includes("Broken Book"), { timeout: 10000 });
  check("deleteBook removes book from library", true);
  await page.screenshot({ path: `${SHOTS}/6-final.png` });

  // 7. mobile layout
  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/7-mobile.png` });
} catch (e) {
  check("unexpected error", false, e.message);
  await page.screenshot({ path: `${SHOTS}/error.png` });
} finally {
  await browser.close();
  const failed = results.filter(([, ok]) => !ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exitCode = failed.length ? 1 : 0;
}
