import crypto from "node:crypto";
import { WebSocket } from "ws";
import type { TranscriptEvent } from "../../types";
import type { AsrStreamController, IAsrProvider } from "./IAsrProvider";

interface AliyunGummyAsrConfig {
  apiKey?: string;
  model?: string;
  wsUrl?: string;
  format?: string;
  sampleRate?: number;
  sourceLanguage?: string;
  transcriptionEnabled?: boolean;
  translationEnabled?: boolean;
}

interface GummyEvent {
  header?: {
    event?: "task-started" | "result-generated" | "task-finished" | "task-failed";
    error_code?: string;
    error_message?: string;
  };
  payload?: {
    output?: {
      transcription?: {
        text?: string;
        sentence_end?: boolean;
      };
      sentence?: {
        text?: string;
        sentence_end?: boolean;
      };
    };
  };
}

interface ParsedGummyResult {
  text: string;
  type: TranscriptEvent["type"];
}

function base64ToBuffer(audioBase64: string) {
  return Buffer.from(audioBase64, "base64");
}

function parseBoolean(value: boolean | undefined, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

export function parseGummyResult(message: GummyEvent): ParsedGummyResult | null {
  const transcription = message.payload?.output?.transcription;
  const sentence = message.payload?.output?.sentence;
  const text = transcription?.text ?? sentence?.text ?? "";
  const sentenceEnd = transcription?.sentence_end ?? sentence?.sentence_end ?? false;

  if (!text.trim()) return null;

  return {
    text,
    type: sentenceEnd ? "final" : "partial"
  };
}

export class AliyunGummyAsrProvider implements IAsrProvider {
  constructor(private readonly config: AliyunGummyAsrConfig = {}) {}

  startStream(onTranscript: (event: TranscriptEvent) => void, onError?: (error: Error) => void): AsrStreamController {
    const format = this.config.format ?? "pcm";
    const sampleRate = this.config.sampleRate ?? 16000;
    const sourceLanguage = this.config.sourceLanguage ?? "zh";
    const transcriptionEnabled = parseBoolean(this.config.transcriptionEnabled, true);
    const translationEnabled = parseBoolean(this.config.translationEnabled, false);

    if (!this.config.apiKey || !this.config.model || !this.config.wsUrl) {
      throw new Error(
        "ALIYUN_API_KEY or DASHSCOPE_API_KEY, ALIYUN_ASR_MODEL, and ALIYUN_ASR_WS_URL are required when ASR_PROVIDER=aliyun_gummy_asr."
      );
    }

    if (format !== "pcm" || sampleRate !== 16000) {
      throw new Error("AliyunGummyAsrProvider currently supports only 16kHz 16-bit mono PCM audio.");
    }

    let sequence = 0;
    let stopped = false;
    let finishing = false;
    let socket: WebSocket | null = null;
    let taskStarted = false;
    let lastPartialText = "";
    const taskId = crypto.randomUUID();
    const pendingAudio: Buffer[] = [];

    const emitTranscript = (text: string, type: TranscriptEvent["type"]) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      sequence += 1;
      onTranscript({
        id: `aliyun-gummy-asr-${sequence}-${type}-${Date.now()}`,
        type,
        text: trimmed,
        timestamp: Date.now(),
        sequence,
        source: "aliyun_gummy_asr"
      });
    };

    const fail = (message: string) => {
      const error = new Error(message);
      console.error(message);
      onError?.(error);
    };

    const sendRunTask = () => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      console.log("[AliyunGummyAsrProvider] websocket connected; sending run-task.");
      socket.send(
        JSON.stringify({
          header: {
            action: "run-task",
            task_id: taskId,
            streaming: "duplex"
          },
          payload: {
            task_group: "audio",
            task: "asr",
            function: "recognition",
            model: this.config.model,
            parameters: {
              format,
              sample_rate: sampleRate,
              source_language: sourceLanguage,
              transcription_enabled: transcriptionEnabled,
              translation_enabled: translationEnabled
            },
            input: {}
          }
        })
      );
    };

    const flushAudio = () => {
      if (!taskStarted || !socket || socket.readyState !== WebSocket.OPEN) return;
      while (pendingAudio.length) {
        const chunk = pendingAudio.shift();
        if (chunk) socket.send(chunk);
      }
    };

    const sendFinishTask = () => {
      if (!socket || socket.readyState !== WebSocket.OPEN || !taskStarted) return;
      console.log("[AliyunGummyAsrProvider] sending finish-task.");
      socket.send(
        JSON.stringify({
          header: {
            action: "finish-task",
            task_id: taskId,
            streaming: "duplex"
          },
          payload: {
            input: {}
          }
        })
      );
    };

    socket = new WebSocket(this.config.wsUrl, {
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`
      }
    });

    socket.on("open", sendRunTask);

    socket.on("message", (raw, isBinary) => {
      if (isBinary) return;
      let message: GummyEvent;
      try {
        message = JSON.parse(raw.toString()) as GummyEvent;
      } catch {
        fail("Aliyun Gummy ASR returned a non-JSON message.");
        return;
      }

      const event = message.header?.event;

      if (event === "task-started") {
        console.log("[AliyunGummyAsrProvider] task-started.");
        taskStarted = true;
        flushAudio();
        if (finishing) sendFinishTask();
        return;
      }

      if (event === "task-failed") {
        fail(
          `Aliyun Gummy ASR task failed: ${message.header?.error_code ?? "unknown"} ${
            message.header?.error_message ?? ""
          }`.trim()
        );
        return;
      }

      if (event === "result-generated") {
        console.log("[AliyunGummyAsrProvider] result-generated.");
        const parsed = parseGummyResult(message);
        if (!parsed) return;

        lastPartialText = parsed.type === "partial" ? parsed.text : "";
        emitTranscript(parsed.text, parsed.type);
        return;
      }

      if (event === "task-finished") {
        console.log("[AliyunGummyAsrProvider] task-finished.");
        emitTranscript(lastPartialText, "final");
        const completedSocket = socket;
        socket = null;
        completedSocket?.close();
      }
    });

    socket.on("error", (error) => {
      fail(error instanceof Error ? `Aliyun Gummy ASR WebSocket error: ${error.message}` : "Aliyun Gummy ASR WebSocket error.");
    });

    socket.on("close", (code, reason) => {
      if (!stopped && !finishing) {
        console.warn(
          `[AliyunGummyAsrProvider] websocket closed before finish-task. code=${code} reason=${reason.toString()}`
        );
      }
    });

    return {
      stop: () => {
        stopped = true;
        pendingAudio.length = 0;
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
          socket.close();
        }
        socket = null;
      },
      sendAudio: (audioBase64: string) => {
        if (stopped || finishing) return;
        // TODO: The frontend currently sends 16kHz 16-bit mono PCM. If another frontend is used,
        // validate or transcode before sending chunks to DashScope.
        pendingAudio.push(base64ToBuffer(audioBase64));
        flushAudio();
      },
      endAudio: () => {
        finishing = true;
        sendFinishTask();
      }
    };
  }
}
