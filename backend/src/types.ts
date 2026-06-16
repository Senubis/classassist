export type TranscriptEventType = "partial" | "final";

export interface TranscriptEvent {
  id: string;
  type: TranscriptEventType;
  text: string;
  timestamp: number;
  sequence: number;
  source?: "mock" | "xfyun" | "aliyun_fun_asr" | "aliyun_gummy_asr" | "external";
}

export interface ExternalTranscriptInput {
  text: string;
  type?: TranscriptEventType;
  source?: string;
  timestamp?: number;
}

export type DetectionType =
  | "teacher_question"
  | "keypoint"
  | "concept_explanation"
  | "self_answered_question"
  | "rhetorical_question"
  | "none";

export type StudyCardType = Extract<DetectionType, "teacher_question" | "keypoint" | "concept_explanation">;

export interface DetectionResult {
  type: DetectionType;
  query: string;
  detectedText: string;
  keywords: string[];
  confidence: number;
  shouldSearch: boolean;
  shouldNotify: boolean;
  reason: string;
}

export interface SearchResult {
  title: string;
  snippet: string;
  url: string;
  sourceType: "encyclopedia" | "article" | "paper" | "courseware" | "news" | "other";
}

export interface StudyCard {
  type: StudyCardType;
  title: string;
  detectedQuestion: string;
  keywords: string[];
  directAnswer: string;
  background: string;
  explanation: string;
  reminder?: string;
  confidence: number;
  sources: SearchResult[];
}

export interface ProviderConfig {
  asrProvider: "mock" | "xfyun_iat" | "cuflow" | "aliyun_fun_asr" | "aliyun_gummy_asr";
  llmProvider: "mock" | "real";
  searchProvider: "mock" | "real";
  llmBaseUrl?: string;
  llmModel?: string;
  llmApiKey?: string;
  searchBaseUrl?: string;
  searchApiKey?: string;
  asrWsUrl?: string;
  asrAppId?: string;
  asrApiKey?: string;
  asrApiSecret?: string;
  aliyunApiKey?: string;
  dashscopeApiKey?: string;
  aliyunAsrModel?: string;
  aliyunAsrWsUrl?: string;
  aliyunAsrFormat: string;
  aliyunAsrSampleRate: number;
  aliyunAsrSourceLanguage: string;
  aliyunAsrTranscriptionEnabled: boolean;
  aliyunAsrTranslationEnabled: boolean;
  cooldownMs: number;
  contextWindowSeconds: number;
  port: number;
}

export interface ClientStatus {
  connected: boolean;
  message: string;
  asrProvider?: ProviderConfig["asrProvider"];
}

export type ServerMessage =
  | { event: "status"; data: ClientStatus }
  | { event: "transcript"; data: TranscriptEvent }
  | { event: "study_card"; data: StudyCard }
  | { event: "silent_update"; data: StudyCard }
  | { event: "study_card_cleared"; data: { reason: "resolved" | "paused" } }
  | { event: "error"; data: { message: string } };

export type ClientMessage =
  | { event: "start_transcript" }
  | { event: "pause_transcript" }
  | { event: "resolve_question" }
  | { event: "audio_chunk"; data: { audioBase64: string } }
  | { event: "audio_end" };
