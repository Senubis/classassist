import type { TranscriptEvent } from "../../types";

export interface AsrStreamController {
  stop: () => void;
  sendAudio?: (audioBase64: string) => void;
  endAudio?: () => void;
}

export interface IAsrProvider {
  startStream: (
    onTranscript: (event: TranscriptEvent) => void,
    onError?: (error: Error) => void
  ) => AsrStreamController;
}
