import crypto from "node:crypto";
import { WebSocket } from "ws";
import type { TranscriptEvent } from "../../types";
import type { AsrStreamController, IAsrProvider } from "./IAsrProvider";

interface XfyunAsrConfig {
  wsUrl?: string;
  appId?: string;
  apiKey?: string;
  apiSecret?: string;
}

export class CuflowAsrProvider implements IAsrProvider {
  constructor(private readonly config: XfyunAsrConfig = {}) {}

  startStream(onTranscript: (event: TranscriptEvent) => void): AsrStreamController {
    if (!this.config.wsUrl || !this.config.appId || !this.config.apiKey || !this.config.apiSecret) {
      throw new Error(
        "ASR_WS_URL, ASR_APP_ID, ASR_API_KEY, and ASR_API_SECRET are required when ASR_PROVIDER=cuflow."
      );
    }

    let sequence = 0;
    let stopped = false;
    let ending = false;
    let pendingText = "";
    let socket: WebSocket | null = null;
    let opened = false;
    let firstFrameSent = false;
    const pendingAudio: string[] = [];

    const emitTranscript = (text: string, type: TranscriptEvent["type"]) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      sequence += 1;
      onTranscript({
        id: `xfyun-${sequence}-${type}-${Date.now()}`,
        type,
        text: trimmed,
        timestamp: Date.now(),
        sequence
      });
    };

    const resetSessionState = () => {
      socket = null;
      opened = false;
      firstFrameSent = false;
      pendingText = "";
    };

    const sendFrame = (audioBase64: string, status: 0 | 1 | 2) => {
      if (stopped || !socket || socket.readyState !== WebSocket.OPEN) return;
      const frame =
        status === 0
          ? {
              common: { app_id: this.config.appId },
              business: {
                language: "zh_cn",
                domain: "iat",
                accent: "mandarin",
                vad_eos: 1500
              },
              data: {
                status,
                format: "audio/L16;rate=16000",
                encoding: "raw",
                audio: audioBase64
              }
            }
          : {
              data: {
                status,
                format: "audio/L16;rate=16000",
                encoding: "raw",
                audio: audioBase64
              }
            };

      socket.send(JSON.stringify(frame));
      if (status === 0) firstFrameSent = true;
    };

    const flushPendingAudio = () => {
      while (pendingAudio.length) {
        const audioBase64 = pendingAudio.shift();
        if (!audioBase64) continue;
        sendFrame(audioBase64, firstFrameSent ? 1 : 0);
      }

      if (ending && firstFrameSent) {
        sendFrame("", 2);
      }
    };

    const ensureSocket = () => {
      if (
        stopped ||
        ending ||
        (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING))
      ) {
        return;
      }

      socket = new WebSocket(this.createAuthorizedUrl());
      opened = false;
      firstFrameSent = false;

      socket.on("open", () => {
        opened = true;
        flushPendingAudio();
      });

      socket.on("message", (raw) => {
        const message = JSON.parse(raw.toString()) as {
          code?: number;
          message?: string;
          data?: {
            status?: number;
            result?: {
              ws?: Array<{ cw?: Array<{ w?: string }> }>;
            };
          };
        };

        if (message.code && message.code !== 0) {
          console.error(`iFlytek ASR error ${message.code}: ${message.message ?? "Unknown error"}`);
          return;
        }

        const text =
          message.data?.result?.ws
            ?.flatMap((item) => item.cw ?? [])
            .map((item) => item.w ?? "")
            .join("") ?? "";
        if (text.trim()) {
          pendingText += text;
          const shouldFinalize = /[。？！?]$/.test(pendingText) || pendingText.length >= 48;
          emitTranscript(pendingText, shouldFinalize ? "final" : "partial");
          if (shouldFinalize) pendingText = "";
        }

        if (message.data?.status === 2) {
          emitTranscript(pendingText, "final");
          const completedSocket = socket;
          resetSessionState();
          completedSocket?.close();
        }
      });

      socket.on("close", () => {
        if (!ending && !stopped) {
          resetSessionState();
          if (pendingAudio.length) ensureSocket();
        }
      });

      socket.on("error", (error) => {
        console.error("iFlytek ASR WebSocket error:", error);
      });
    };

    ensureSocket();

    const stop = () => {
      stopped = true;
      pendingAudio.length = 0;
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
      }
      resetSessionState();
    };

    return {
      stop,
      sendAudio: (audioBase64: string) => {
        if (stopped || ending) return;
        ensureSocket();
        if (opened) {
          sendFrame(audioBase64, firstFrameSent ? 1 : 0);
        } else {
          pendingAudio.push(audioBase64);
        }
      },
      endAudio: () => {
        ending = true;
        if (socket && opened && firstFrameSent) {
          sendFrame("", 2);
        }
      }
    };
  }

  private createAuthorizedUrl() {
    const url = new URL(this.config.wsUrl!);
    const host = url.host;
    const date = new Date().toUTCString();
    const requestLine = `GET ${url.pathname} HTTP/1.1`;
    const signatureOrigin = `host: ${host}\ndate: ${date}\n${requestLine}`;
    const signature = crypto.createHmac("sha256", this.config.apiSecret!).update(signatureOrigin).digest("base64");
    const authorizationOrigin = `api_key="${this.config.apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`;

    url.searchParams.set("authorization", Buffer.from(authorizationOrigin).toString("base64"));
    url.searchParams.set("date", date);
    url.searchParams.set("host", host);
    return url.toString();
  }
}
