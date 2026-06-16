import dotenv from "dotenv";
import type { ProviderConfig } from "./types";

dotenv.config();

function readNumber(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? value : fallback;
}

function readOptionalString(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function readBoolean(name: string, fallback: boolean) {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function loadConfig(): ProviderConfig {
  const asrProvider =
    process.env.ASR_PROVIDER === "mock" ||
    process.env.ASR_PROVIDER === "xfyun_iat" ||
    process.env.ASR_PROVIDER === "cuflow" ||
    process.env.ASR_PROVIDER === "aliyun_fun_asr" ||
    process.env.ASR_PROVIDER === "aliyun_gummy_asr"
      ? process.env.ASR_PROVIDER
      : "aliyun_gummy_asr";

  return {
    asrProvider,
    llmProvider: process.env.LLM_PROVIDER === "real" ? "real" : "mock",
    searchProvider: process.env.SEARCH_PROVIDER === "real" ? "real" : "mock",
    llmBaseUrl: readOptionalString("LLM_BASE_URL"),
    llmModel: readOptionalString("LLM_MODEL"),
    llmApiKey: readOptionalString("LLM_API_KEY"),
    searchBaseUrl: readOptionalString("SEARCH_BASE_URL"),
    searchApiKey: readOptionalString("SEARCH_API_KEY"),
    asrWsUrl: readOptionalString("ASR_WS_URL"),
    asrAppId: readOptionalString("ASR_APP_ID"),
    asrApiKey: readOptionalString("ASR_API_KEY"),
    asrApiSecret: readOptionalString("ASR_API_SECRET"),
    aliyunApiKey: readOptionalString("ALIYUN_API_KEY"),
    dashscopeApiKey: readOptionalString("DASHSCOPE_API_KEY"),
    aliyunAsrModel: readOptionalString("ALIYUN_ASR_MODEL") ?? "gummy-realtime-v1",
    aliyunAsrWsUrl: readOptionalString("ALIYUN_ASR_WS_URL") ?? "wss://dashscope.aliyuncs.com/api-ws/v1/inference",
    aliyunAsrFormat: readOptionalString("ALIYUN_ASR_FORMAT") ?? "pcm",
    aliyunAsrSampleRate: readNumber("ALIYUN_ASR_SAMPLE_RATE", 16000),
    aliyunAsrSourceLanguage: readOptionalString("ALIYUN_ASR_SOURCE_LANGUAGE") ?? "zh",
    aliyunAsrTranscriptionEnabled: readBoolean("ALIYUN_ASR_TRANSCRIPTION_ENABLED", true),
    aliyunAsrTranslationEnabled: readBoolean("ALIYUN_ASR_TRANSLATION_ENABLED", false),
    cooldownMs: readNumber("COOLDOWN_MS", 10_000),
    contextWindowSeconds: readNumber("CONTEXT_WINDOW_SECONDS", 60),
    port: readNumber("PORT", 8787)
  };
}
