import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type {
  ClientMessage,
  DetectionResult,
  ExternalTranscriptInput,
  ProviderConfig,
  ServerMessage,
  TranscriptEvent
} from "./types";
import { AliyunFunAsrProvider } from "./providers/asr/AliyunFunAsrProvider";
import { AliyunGummyAsrProvider } from "./providers/asr/AliyunGummyAsrProvider";
import { CuflowAsrProvider } from "./providers/asr/CuflowAsrProvider";
import { MockAsrProvider } from "./providers/asr/MockAsrProvider";
import { XfyunIatAsrProvider } from "./providers/asr/XfyunIatAsrProvider";
import type { IAsrProvider } from "./providers/asr/IAsrProvider";
import { MockLlmProvider } from "./providers/llm/MockLlmProvider";
import { RealLlmProvider } from "./providers/llm/RealLlmProvider";
import type { ILlmProvider } from "./providers/llm/ILlmProvider";
import { MockSearchProvider } from "./providers/search/MockSearchProvider";
import { RealSearchProvider } from "./providers/search/RealSearchProvider";
import type { ISearchProvider } from "./providers/search/ISearchProvider";
import { CooldownService } from "./services/CooldownService";
import { DetectionService, hasSelfAnswerCue } from "./services/DetectionService";
import { StudyCardService } from "./services/StudyCardService";
import { TranscriptBuffer } from "./services/TranscriptBuffer";

const PENDING_QUESTION_DELAY_MS = 2200;

interface PendingQuestion {
  detection: DetectionResult;
  context: string;
  followUps: string[];
  timer: ReturnType<typeof setTimeout>;
  createdAt: number;
}

function createAsrProvider(config: ProviderConfig): IAsrProvider {
  if (config.asrProvider === "aliyun_gummy_asr") {
    return new AliyunGummyAsrProvider({
      apiKey: config.aliyunApiKey ?? config.dashscopeApiKey,
      model: config.aliyunAsrModel,
      wsUrl: config.aliyunAsrWsUrl,
      format: config.aliyunAsrFormat,
      sampleRate: config.aliyunAsrSampleRate,
      sourceLanguage: config.aliyunAsrSourceLanguage,
      transcriptionEnabled: config.aliyunAsrTranscriptionEnabled,
      translationEnabled: config.aliyunAsrTranslationEnabled
    });
  }

  if (config.asrProvider === "aliyun_fun_asr") {
    return new AliyunFunAsrProvider({
      apiKey: config.aliyunApiKey,
      model: config.aliyunAsrModel,
      wsUrl: config.aliyunAsrWsUrl
    });
  }

  if (config.asrProvider === "xfyun_iat") {
    return new XfyunIatAsrProvider({
      wsUrl: config.asrWsUrl,
      appId: config.asrAppId,
      apiKey: config.asrApiKey,
      apiSecret: config.asrApiSecret
    });
  }

  if (config.asrProvider === "cuflow") {
    return new CuflowAsrProvider({
      wsUrl: config.asrWsUrl,
      appId: config.asrAppId,
      apiKey: config.asrApiKey,
      apiSecret: config.asrApiSecret
    });
  }

  return new MockAsrProvider();
}

function createLlmProvider(config: ProviderConfig): ILlmProvider {
  if (config.llmProvider === "real") {
    return new RealLlmProvider({
      baseUrl: config.llmBaseUrl,
      model: config.llmModel,
      apiKey: config.llmApiKey
    });
  }
  return new MockLlmProvider();
}

function createSearchProvider(config: ProviderConfig): ISearchProvider {
  if (config.searchProvider === "real") {
    return new RealSearchProvider({
      baseUrl: config.searchBaseUrl,
      apiKey: config.searchApiKey
    });
  }
  return new MockSearchProvider();
}

function send(socket: WebSocket, message: ServerMessage) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function canCreateCard(detection: DetectionResult) {
  return (
    (detection.type === "teacher_question" ||
      detection.type === "keypoint" ||
      detection.type === "concept_explanation") &&
    detection.shouldSearch &&
    detection.confidence >= 0.6
  );
}

function logPendingSelfAnswered(detection: DetectionResult, followUps: string[]) {
  console.log(
    "[DetectionService]",
    JSON.stringify({
      type: "self_answered_question",
      query: detection.query,
      confidence: detection.confidence,
      shouldSearch: false,
      shouldNotify: false,
      reason: `pending 后续文本出现自答信号：${followUps.join(" ").slice(0, 80)}`
    })
  );
}

const externalTranscriptHandlers = new Set<(event: TranscriptEvent) => void>();
let externalTranscriptSequence = 0;

export function pushExternalTranscript(input: ExternalTranscriptInput) {
  const text = input.text.trim();
  if (!text) {
    throw new Error("Transcript text is required.");
  }

  externalTranscriptSequence += 1;
  const event: TranscriptEvent = {
    id: `external-${externalTranscriptSequence}-${Date.now()}`,
    type: input.type === "partial" ? "partial" : "final",
    text,
    timestamp: input.timestamp && Number.isFinite(input.timestamp) ? input.timestamp : Date.now(),
    sequence: externalTranscriptSequence,
    source: "external"
  };

  externalTranscriptHandlers.forEach((handler) => handler(event));
  return {
    event,
    clients: externalTranscriptHandlers.size
  };
}

export function attachClassroomWebSocket(server: HttpServer, config: ProviderConfig) {
  const wss = new WebSocketServer({ server, path: "/ws/classroom" });
  const llmProvider = createLlmProvider(config);
  const searchProvider = createSearchProvider(config);

  wss.on("connection", (socket) => {
    const asrProvider = createAsrProvider(config);
    const buffer = new TranscriptBuffer(config.contextWindowSeconds);
    const cooldown = new CooldownService(config.cooldownMs);
    const detectionService = new DetectionService(llmProvider);
    const studyCardService = new StudyCardService(searchProvider, llmProvider);
    let busy = false;
    let rerunRequested = false;
    let activeQuestion = false;
    let pendingQuestion: PendingQuestion | null = null;
    let stream = null as ReturnType<IAsrProvider["startStream"]> | null;

    send(socket, {
      event: "status",
      data: { connected: true, message: "已连接课堂助手，点击开始后接收转写。", asrProvider: config.asrProvider }
    });

    const clearPendingQuestion = () => {
      if (pendingQuestion) {
        clearTimeout(pendingQuestion.timer);
        pendingQuestion = null;
      }
    };

    const createAndSendCard = async (
      detection: DetectionResult,
      context: string,
      mode: "formal" | "silent"
    ) => {
      if (!canCreateCard(detection)) return;
      if (activeQuestion) return;
      if (!cooldown.canPush(detection)) return;

      const card = await studyCardService.createCard(context, detection);
      cooldown.markPushed(detection);

      if (mode === "formal") {
        activeQuestion = true;
        send(socket, { event: "study_card", data: card });
        return;
      }

      send(socket, { event: "silent_update", data: card });
    };

    const finalizePendingQuestion = async () => {
      const pending = pendingQuestion;
      if (!pending) return;

      clearPendingQuestion();

      if (pending.followUps.some(hasSelfAnswerCue)) {
        logPendingSelfAnswered(pending.detection, pending.followUps);
        return;
      }

      const context = [pending.context, ...pending.followUps].filter(Boolean).join("\n");
      const mode = pending.detection.shouldNotify ? "formal" : "silent";
      await createAndSendCard(pending.detection, context, mode);
    };

    const startPendingQuestion = (detection: DetectionResult, context: string) => {
      clearPendingQuestion();
      pendingQuestion = {
        detection,
        context,
        followUps: [],
        createdAt: Date.now(),
        timer: setTimeout(() => {
          void finalizePendingQuestion().catch((error) => {
            send(socket, {
              event: "error",
              data: { message: error instanceof Error ? error.message : "Unknown pending detection error" }
            });
          });
        }, PENDING_QUESTION_DELAY_MS)
      };
    };

    const appendPendingFollowUp = (text: string) => {
      if (!pendingQuestion) return;
      if (text === pendingQuestion.detection.detectedText || text === pendingQuestion.detection.query) return;

      pendingQuestion.followUps.push(text);
      if (hasSelfAnswerCue(text)) {
        logPendingSelfAnswered(pendingQuestion.detection, pendingQuestion.followUps);
        clearPendingQuestion();
      }
    };

    const processLatestContext = async () => {
      if (busy) {
        rerunRequested = true;
        return;
      }

      busy = true;
      try {
        do {
          rerunRequested = false;
          const context = buffer.getContext();
          const detection = await detectionService.detectQuestionOrKeypoint(context);

          if (detection.type === "self_answered_question" || detection.type === "rhetorical_question") {
            if (pendingQuestion) clearPendingQuestion();
            continue;
          }

          if (activeQuestion) continue;

          if (detection.type === "teacher_question" && detection.shouldSearch && detection.confidence >= 0.6) {
            startPendingQuestion(detection, context);
            continue;
          }

          if (detection.type === "concept_explanation" || detection.type === "keypoint") {
            await createAndSendCard(detection, context, "silent");
          }
        } while (rerunRequested);
      } catch (error) {
        send(socket, {
          event: "error",
          data: { message: error instanceof Error ? error.message : "Unknown detection error" }
        });
      } finally {
        busy = false;
      }
    };

    const handleTranscriptEvent = (event: TranscriptEvent) => {
      send(socket, { event: "transcript", data: event });

      if (event.type === "final") {
        appendPendingFollowUp(event.text);
        buffer.add(event);
        void processLatestContext();
      }
    };

    const startStream = () => {
      if (stream) return;
      stream = asrProvider.startStream(handleTranscriptEvent, (error) => {
        send(socket, {
          event: "error",
          data: { message: error.message }
        });
      });
      send(socket, {
        event: "status",
        data: { connected: true, message: "转写进行中。", asrProvider: config.asrProvider }
      });
    };

    const pauseStream = () => {
      const currentStream = stream;
      clearPendingQuestion();
      if (currentStream?.endAudio) {
        currentStream.endAudio();
        setTimeout(() => {
          currentStream.stop();
          if (stream === currentStream) stream = null;
        }, 1000);
      } else {
        currentStream?.stop();
        stream = null;
      }
      send(socket, {
        event: "status",
        data: { connected: true, message: "转写已暂停。", asrProvider: config.asrProvider }
      });
    };

    socket.on("message", (raw) => {
      try {
        const message = JSON.parse(raw.toString()) as ClientMessage;

        if (message.event === "start_transcript") {
          startStream();
          return;
        }

        if (message.event === "pause_transcript") {
          pauseStream();
          return;
        }

        if (message.event === "audio_chunk") {
          stream?.sendAudio?.(message.data.audioBase64);
          return;
        }

        if (message.event === "audio_end") {
          stream?.endAudio?.();
          return;
        }

        if (message.event === "resolve_question") {
          activeQuestion = false;
          clearPendingQuestion();
          send(socket, { event: "study_card_cleared", data: { reason: "resolved" } });
        }
      } catch (error) {
        send(socket, {
          event: "error",
          data: { message: error instanceof Error ? error.message : "Invalid client message." }
        });
      }
    });

    socket.on("close", () => {
      clearPendingQuestion();
      stream?.stop();
      externalTranscriptHandlers.delete(handleTranscriptEvent);
    });

    externalTranscriptHandlers.add(handleTranscriptEvent);
  });

  return wss;
}
