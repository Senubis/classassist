import crypto from "node:crypto";
import { WebSocket } from "ws";
import type { TranscriptEvent } from "../../types";
import type { AsrStreamController, IAsrProvider } from "./IAsrProvider";

interface AliyunFunAsrConfig {
  apiKey?: string;
  model?: string;
  wsUrl?: string;
}

interface DashScopeEvent {
  header?: {
    event?: "task-started" | "result-generated" | "task-finished" | "task-failed";
    error_code?: string;
    error_message?: string;
  };
  payload?: {
    output?: {
      sentence?: {
        text?: string;
        sentence_end?: boolean;
      };
    };
  };
}

function base64ToBuffer(audioBase64: string) {
  return Buffer.from(audioBase64, "base64");
}

export class AliyunFunAsrProvider implements IAsrProvider {
  constructor(private readonly config: AliyunFunAsrConfig = {}) {}

  startStream(onTranscript: (event: TranscriptEvent) => void, onError?: (error: Error) => void): AsrStreamController {
    if (!this.config.apiKey || !this.config.model || !this.config.wsUrl) {
      throw new Error(
        "ALIYUN_API_KEY, ALIYUN_ASR_MODEL, and ALIYUN_ASR_WS_URL are required when ASR_PROVIDER=aliyun_fun_asr."
      );
    }

    let sequence = 0;
    let taskId = crypto.randomUUID();
    let stopped = false;
    let finishing = false;
    let socket: WebSocket | null = null;
    let taskStarted = false;
    let lastPartialText = "";
    const pendingAudio: Buffer[] = [];

    const emitTranscript = (text: string, type: TranscriptEvent["type"]) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      sequence += 1;
      onTranscript({
        id: `aliyun-fun-asr-${sequence}-${type}-${Date.now()}`,
        type,
        text: trimmed,
        timestamp: Date.now(),
        sequence,
        source: "aliyun_fun_asr"
      });
    };

    const resetTaskState = () => {
      taskId = crypto.randomUUID();
      taskStarted = false;
      lastPartialText = "";
      socket = null;
    };

    const sendRunTask = () => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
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
              format: "pcm",
              sample_rate: 16000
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

    const finishTask = () => {
      if (!socket || socket.readyState !== WebSocket.OPEN || !taskStarted) return;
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

    const ensureSocket = () => {
      if (
        stopped ||
        finishing ||
        (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING))
      ) {
        return;
      }

      socket = new WebSocket(this.config.wsUrl!, {
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "X-DashScope-DataInspection": "enable"
        }
      });

      socket.on("open", sendRunTask);

      socket.on("message", (raw, isBinary) => {
        if (isBinary) return;
        const message = JSON.parse(raw.toString()) as DashScopeEvent;
        const header = "header" in message ? message.header : undefined;

        if (header?.event === "task-started") {
          taskStarted = true;
          flushAudio();
          if (finishing) finishTask();
          return;
        }

        if (header?.event === "task-failed") {
          const error = new Error(
            `Aliyun Fun-ASR task failed: ${header.error_code ?? "unknown"} ${header.error_message ?? ""}`.trim()
          );
          console.error(error.message);
          onError?.(error);
          return;
        }

        if (header?.event === "result-generated") {
        const sentence = message.payload?.output?.sentence;
          const text = sentence?.text ?? "";
          const ended = Boolean(sentence?.sentence_end);
          if (!text.trim()) return;

          lastPartialText = text;
          emitTranscript(text, ended ? "final" : "partial");
          if (ended) lastPartialText = "";
          return;
        }

        if (header?.event === "task-finished") {
          emitTranscript(lastPartialText, "final");
          const completedSocket = socket;
          resetTaskState();
          completedSocket?.close();
        }
      });

      socket.on("close", () => {
        if (!stopped && !finishing) {
          resetTaskState();
          if (pendingAudio.length) ensureSocket();
        }
      });

      socket.on("error", (error) => {
        console.error("Aliyun Fun-ASR WebSocket error:", error);
        onError?.(error instanceof Error ? error : new Error("Aliyun Fun-ASR WebSocket error."));
      });
    };

    ensureSocket();

    return {
      stop: () => {
        stopped = true;
        pendingAudio.length = 0;
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
          socket.close();
        }
        resetTaskState();
      },
      sendAudio: (audioBase64: string) => {
        if (stopped || finishing) return;
        pendingAudio.push(base64ToBuffer(audioBase64));
        ensureSocket();
        flushAudio();
      },
      endAudio: () => {
        finishing = true;
        if (taskStarted) finishTask();
      }
    };
  }
}
