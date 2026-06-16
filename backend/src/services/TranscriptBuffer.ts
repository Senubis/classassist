import type { TranscriptEvent } from "../types";

export class TranscriptBuffer {
  private readonly items: TranscriptEvent[] = [];

  constructor(private readonly windowSeconds: number) {}

  add(event: TranscriptEvent) {
    if (event.type !== "final") return;
    this.items.push(event);
    this.prune();
  }

  getContext() {
    this.prune();
    return this.items.map((item) => item.text).join("\n");
  }

  private prune() {
    const threshold = Date.now() - this.windowSeconds * 1000;
    while (this.items.length && this.items[0].timestamp < threshold) {
      this.items.shift();
    }
  }
}
