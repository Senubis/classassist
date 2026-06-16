// ==UserScript==
// @name         Classroom Assistant Cuflow Transcript Bridge
// @namespace    local-classroom-assistant
// @version      0.1.0
// @description  Push Cuflow page transcript text into the local classroom assistant.
// @match        *://*/*
// @connect      127.0.0.1
// @connect      localhost
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function () {
  "use strict";

  const ASSISTANT_ENDPOINT = "http://127.0.0.1:8787/api/transcript";

  // Fill this after inspecting the Cuflow transcript DOM.
  // Example: ".transcript-list" or "[data-testid='transcript-content']"
  const TRANSCRIPT_SELECTOR = "";

  const STABLE_TEXT_MS = 1000;
  const MIN_TEXT_LENGTH = 4;
  const sentTexts = new Set();
  let lastCandidate = "";
  let stableTimer = 0;

  function normalizeText(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .replace(/[|｜]/g, " ")
      .trim();
  }

  function isUiNoise(text) {
    return /^(开始|暂停|停止|复制|下载|设置|登录|退出|保存|清空|麦克风|录音|转写)$/.test(text);
  }

  function findTranscriptContainer() {
    if (TRANSCRIPT_SELECTOR) {
      const selected = document.querySelector(TRANSCRIPT_SELECTOR);
      if (selected) return selected;
      console.warn("[Classroom bridge] TRANSCRIPT_SELECTOR did not match any element:", TRANSCRIPT_SELECTOR);
    }

    const candidates = [
      "[role='log']",
      "[aria-live]",
      "textarea",
      "[contenteditable='true']",
      "[class*='transcript' i]",
      "[class*='caption' i]",
      "[class*='subtitle' i]",
      "[class*='result' i]",
      "[class*='asr' i]"
    ];

    for (const selector of candidates) {
      const element = document.querySelector(selector);
      if (element) return element;
    }

    return document.body;
  }

  function readLines() {
    const container = findTranscriptContainer();
    const rawText = "value" in container ? container.value : container.innerText;

    return String(rawText || "")
      .split(/\n+/)
      .map(normalizeText)
      .filter((line) => line.length >= MIN_TEXT_LENGTH && !isUiNoise(line));
  }

  function postTranscript(text) {
    const normalized = normalizeText(text);
    if (!normalized || sentTexts.has(normalized)) return;

    sentTexts.add(normalized);
    const body = JSON.stringify({
      text: normalized,
      type: "final",
      source: "cuflow-tampermonkey"
    });

    if (typeof GM_xmlhttpRequest === "function") {
      GM_xmlhttpRequest({
        method: "POST",
        url: ASSISTANT_ENDPOINT,
        headers: { "Content-Type": "application/json" },
        data: body,
        onerror: (error) => console.warn("[Classroom bridge] POST failed:", error)
      });
      return;
    }

    fetch(ASSISTANT_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    }).catch((error) => console.warn("[Classroom bridge] POST failed:", error));
  }

  function scheduleStablePost(text) {
    const normalized = normalizeText(text);
    if (!normalized || sentTexts.has(normalized)) return;

    lastCandidate = normalized;
    window.clearTimeout(stableTimer);
    stableTimer = window.setTimeout(() => {
      const latest = readLines().at(-1);
      if (normalizeText(latest) === lastCandidate) {
        postTranscript(lastCandidate);
      }
    }, /[。？！?]$/.test(normalized) ? 200 : STABLE_TEXT_MS);
  }

  function scanTranscript() {
    const lines = readLines();
    if (!lines.length) return;

    for (const line of lines.slice(0, -1)) {
      postTranscript(line);
    }
    scheduleStablePost(lines.at(-1));
  }

  const observer = new MutationObserver(scanTranscript);

  function start() {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    scanTranscript();
    console.info("[Classroom bridge] Running. Endpoint:", ASSISTANT_ENDPOINT);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
