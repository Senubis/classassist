import type { TranscriptEvent } from "../../types";
import { lectureSamples } from "../../mock/lectureSamples";
import type { AsrStreamController, IAsrProvider } from "./IAsrProvider";

function makeId(sequence: number, type: TranscriptEvent["type"]) {
  return `mock-${sequence}-${type}-${Date.now()}`;
}

export class MockAsrProvider implements IAsrProvider {
  private index = 0;

  constructor(
    private readonly samples = lectureSamples,
    private readonly intervalMs = 1800
  ) {}

  startStream(onTranscript: (event: TranscriptEvent) => void): AsrStreamController {
    let index = 0;
    let stopped = false;
    const timers = new Set<NodeJS.Timeout>();

    const schedule = (callback: () => void, delay: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        callback();
      }, delay);
      timers.add(timer);
    };

    const emitNext = () => {
      if (stopped) return;
      const text = this.samples[this.index % this.samples.length];
      const sequence = this.index + 1;
      const half = Math.max(6, Math.floor(text.length * 0.58));

      onTranscript({
        id: makeId(sequence, "partial"),
        type: "partial",
        text: text.slice(0, half),
        timestamp: Date.now(),
        sequence
      });

      schedule(() => {
        if (stopped) return;
        onTranscript({
          id: makeId(sequence, "final"),
          type: "final",
          text,
          timestamp: Date.now(),
          sequence
        });
        this.index += 1;
        schedule(emitNext, this.intervalMs);
      }, 650);
    };

    schedule(emitNext, 400);

    return {
      stop: () => {
        stopped = true;
        timers.forEach((timer) => clearTimeout(timer));
        timers.clear();
      }
    };
  }
}
