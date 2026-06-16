import { chromium, type Page } from "playwright";

const ASSISTANT_ENDPOINT = process.env.ASSISTANT_ENDPOINT ?? "http://127.0.0.1:8787/api/transcript";
const CDP_URL = process.env.CDP_URL ?? "http://127.0.0.1:9222";
const PAGE_URL_KEYWORD = (process.env.CUFLOW_URL_KEYWORD ?? "cuflow").toLowerCase();
const TRANSCRIPT_SELECTOR = process.env.CUFLOW_TRANSCRIPT_SELECTOR ?? "";
const POLL_MS = Number(process.env.CUFLOW_POLL_MS ?? 1000);
const STABLE_MS = Number(process.env.CUFLOW_STABLE_MS ?? 2500);
const DEBUG_CANDIDATES = process.env.CUFLOW_DEBUG_CANDIDATES === "1";

const FALLBACK_SELECTORS = [
  "#left-panel section p",
  "#file-view-container section p",
  "[role='log']",
  "[aria-live]",
  "textarea",
  "[contenteditable='true']",
  "[data-testid*='transcript' i]",
  "[data-testid*='caption' i]",
  "[data-testid*='subtitle' i]",
  "[data-testid*='result' i]",
  "[data-testid*='note' i]",
  "[class*='transcript' i]",
  "[class*='caption' i]",
  "[class*='subtitle' i]",
  "[class*='result' i]",
  "[class*='asr' i]",
  "[class*='note' i]",
  "[class*='content' i]"
];

const sent = new Set<string>();
const pendingByKey = new Map<string, { text: string; updatedAt: number }>();

function normalize(text: string) {
  return text.replace(/\s+/g, " ").replace(/[|｜]/g, " ").trim();
}

function isNoise(text: string) {
  return (
    /^(开始|暂停|停止|复制|下载|设置|登录|退出|保存|清空|麦克风|录音|转写)$/.test(text) ||
    /^Cuflow\s*[–-]\s*AI-Powered Learning Platform$/i.test(text) ||
    /^https?:\/\//i.test(text)
  );
}

function stripTimestampPrefix(text: string) {
  return text.replace(/^\d{1,2}:\d{2}(?::\d{2})?\s*/, "").trim();
}

function compactForCompare(text: string) {
  return stripTimestampPrefix(normalize(text)).replace(/[，。？！、；：,.?!\s"“”'‘’《》]/g, "");
}

function isPrefixLike(shortText: string, longText: string) {
  const shortCompact = compactForCompare(shortText);
  const longCompact = compactForCompare(longText);
  return shortCompact.length >= 8 && longCompact.startsWith(shortCompact) && longCompact.length > shortCompact.length;
}

function similarity(left: string, right: string) {
  const a = compactForCompare(left);
  const b = compactForCompare(right);
  if (!a || !b) return 0;
  let prefix = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) prefix += 1;
  return prefix / Math.max(a.length, b.length);
}

function pendingKeyFor(text: string) {
  const compact = compactForCompare(text);
  return compact.slice(0, 18);
}

function hasSentEquivalent(text: string) {
  for (const sentText of sent) {
    if (sentText === text || isPrefixLike(text, sentText) || isPrefixLike(sentText, text) || similarity(sentText, text) > 0.9) {
      return true;
    }
  }
  return false;
}

function rememberSent(text: string) {
  for (const sentText of Array.from(sent)) {
    if (isPrefixLike(sentText, text)) sent.delete(sentText);
  }
  sent.add(text);
}

function splitTranscriptLines(raw: string) {
  return raw
    .split(/\n+/)
    .map(normalize)
    .map(stripTimestampPrefix)
    .filter((line) => line.length >= 4 && !isNoise(line));
}

async function postTranscript(text: string) {
  const response = await fetch(ASSISTANT_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      type: "final",
      source: "cuflow-playwright"
    })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`POST /api/transcript failed: ${response.status} ${body}`);
  }
}

async function readBySelector(page: Page, selector: string) {
  const locator = page.locator(selector);
  const count = Math.min(await locator.count(), 200);
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const text = await locator.nth(index).innerText({ timeout: 1000 }).catch(() => "");
    if (splitTranscriptLines(text).length) lines.push(text);
  }
  return lines.join("\n");
}

async function readTranscriptText(page: Page) {
  if (TRANSCRIPT_SELECTOR) {
    const text = await readBySelector(page, TRANSCRIPT_SELECTOR);
    if (text) return text;
    console.warn(`[bridge] Selector did not match text: ${TRANSCRIPT_SELECTOR}`);
  }

  for (const selector of FALLBACK_SELECTORS) {
    const text = await readBySelector(page, selector);
    if (splitTranscriptLines(text).length) {
      return text;
    }
  }

  return "";
}

async function printCandidates(page: Page) {
  const candidates = await page.evaluate(() => {
    const selector =
      "[role='log'],[aria-live],textarea,[contenteditable='true'],[data-testid],[class],[id]";
    return Array.from(document.querySelectorAll(selector))
      .map((element) => {
        const htmlElement = element as HTMLElement;
        const text = ("value" in htmlElement ? String((htmlElement as HTMLTextAreaElement).value) : htmlElement.innerText)
          ?.replace(/\s+/g, " ")
          .trim();
        if (!text || text.length < 6) return null;
        return {
          tag: htmlElement.tagName.toLowerCase(),
          id: htmlElement.id,
          className: String(htmlElement.className || ""),
          testId: htmlElement.getAttribute("data-testid") || "",
          text: text.slice(0, 160)
        };
      })
      .filter(Boolean)
      .slice(0, 80);
  });

  console.log("[bridge] Candidate text containers:");
  for (const candidate of candidates) {
    console.log(JSON.stringify(candidate));
  }
}

function findTargetPage(pages: Page[]) {
  const visiblePages = pages.filter((page) => !page.isClosed());
  return (
    visiblePages.find((page) => page.url().toLowerCase().includes(PAGE_URL_KEYWORD)) ??
    visiblePages.find((page) => page.url().startsWith("http")) ??
    visiblePages[0]
  );
}

async function main() {
  const browser = await chromium.connectOverCDP(CDP_URL);
  const contexts = browser.contexts();
  const pages = contexts.flatMap((context) => context.pages());
  const page = findTargetPage(pages);

  if (!page) {
    throw new Error("No browser page found. Start Edge/Chrome with --remote-debugging-port=9222 first.");
  }

  console.log("[bridge] Connected to:", page.url());
  console.log("[bridge] Assistant endpoint:", ASSISTANT_ENDPOINT);
  console.log("[bridge] Selector:", TRANSCRIPT_SELECTOR || "(auto)");
  console.log("[bridge] Open the classroom assistant page separately and keep it connected.");

  if (DEBUG_CANDIDATES) {
    await printCandidates(page);
    await browser.close();
    return;
  }

  setInterval(async () => {
    try {
      const raw = await readTranscriptText(page);
      const lines = splitTranscriptLines(raw);
      const now = Date.now();

      for (const line of lines) {
        if (hasSentEquivalent(line)) continue;

        const key = pendingKeyFor(line);
        const existing = pendingByKey.get(key);
        if (!existing || isPrefixLike(existing.text, line) || line.length > existing.text.length) {
          pendingByKey.set(key, { text: line, updatedAt: now });
        }
      }

      for (const [key, pending] of Array.from(pendingByKey)) {
        if (now - pending.updatedAt < STABLE_MS && !/[。？！?]$/.test(pending.text)) continue;
        if (hasSentEquivalent(pending.text)) {
          pendingByKey.delete(key);
          continue;
        }

        rememberSent(pending.text);
        pendingByKey.delete(key);
        await postTranscript(pending.text);
        console.log("[bridge] posted:", pending.text);
      }
    } catch (error) {
      console.warn("[bridge]", error instanceof Error ? error.message : error);
    }
  }, POLL_MS);
}

void main().catch((error) => {
  console.error("[bridge] failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
