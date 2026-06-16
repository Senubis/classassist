import type { DetectionResult } from "../types";

function keywordOverlap(left: string[], right: string[]) {
  if (!left.length || !right.length) return 0;
  const leftSet = new Set(left);
  const shared = right.filter((word) => leftSet.has(word)).length;
  return shared / Math.max(left.length, right.length);
}

function characterSimilarity(left: string, right: string) {
  const a = new Set(left.replace(/\s/g, "").split(""));
  const b = new Set(right.replace(/\s/g, "").split(""));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const char of b) {
    if (a.has(char)) shared += 1;
  }
  return shared / Math.max(a.size, b.size);
}

export class CooldownService {
  private lastPushedAt = 0;
  private lastQuery = "";
  private lastKeywords: string[] = [];

  constructor(private readonly cooldownMs: number) {}

  canPush(detection: DetectionResult) {
    const now = Date.now();
    const inCooldown = now - this.lastPushedAt < this.cooldownMs;
    const similar =
      characterSimilarity(this.lastQuery, detection.query) > 0.72 ||
      keywordOverlap(this.lastKeywords, detection.keywords) > 0.58;

    return !(inCooldown || similar);
  }

  markPushed(detection: DetectionResult) {
    this.lastPushedAt = Date.now();
    this.lastQuery = detection.query;
    this.lastKeywords = detection.keywords;
  }
}
