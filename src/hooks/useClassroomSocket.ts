import { useEffect, useMemo, useRef, useState } from "react";
import type { ClientMessage, ServerMessage, StudyCard, TranscriptEvent } from "../types";

type ConnectionState = "connecting" | "connected" | "disconnected" | "error";
type AsrProvider = "mock" | "xfyun_iat" | "cuflow" | "aliyun_fun_asr" | "aliyun_gummy_asr";

function getSocketUrl() {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  return "ws://127.0.0.1:8787/ws/classroom";
}

export function useClassroomSocket() {
  const [finalTranscripts, setFinalTranscripts] = useState<TranscriptEvent[]>([]);
  const [partialTranscript, setPartialTranscript] = useState<TranscriptEvent | null>(null);
  const [studyCard, setStudyCard] = useState<StudyCard | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [statusMessage, setStatusMessage] = useState("正在连接课堂助手...");
  const [lastCardMode, setLastCardMode] = useState<"formal" | "silent" | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [asrProvider, setAsrProvider] = useState<AsrProvider>("mock");
  const socketRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const audioStreamingRef = useRef(false);

  const socketUrl = useMemo(() => getSocketUrl(), []);

  const sendClientMessage = (message: ClientMessage) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };

  const encodePcm16ToBase64 = (samples: Float32Array, inputSampleRate: number) => {
    const targetSampleRate = 16000;
    const ratio = inputSampleRate / targetSampleRate;
    const outputLength = Math.max(0, Math.floor(samples.length / ratio));
    const pcm = new Int16Array(outputLength);

    for (let index = 0; index < outputLength; index += 1) {
      const sample = samples[Math.floor(index * ratio)] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[index] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }

    const bytes = new Uint8Array(pcm.buffer);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
  };

  const stopMicrophone = (sendEnd: boolean) => {
    audioStreamingRef.current = false;
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    void audioContextRef.current?.close();

    processorRef.current = null;
    sourceRef.current = null;
    mediaStreamRef.current = null;
    audioContextRef.current = null;

    if (sendEnd) {
      sendClientMessage({ event: "audio_end" });
    }
  };

  const startMicrophone = async () => {
    if (mediaStreamRef.current) return;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    const AudioContextClass =
      window.AudioContext ||
      (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error("当前浏览器不支持 Web Audio API。");
    }
    const audioContext = new AudioContextClass();
    const source = audioContext.createMediaStreamSource(stream);
    const processor = audioContext.createScriptProcessor(2048, 1, 1);

    processor.onaudioprocess = (event) => {
      if (!audioStreamingRef.current) return;
      const channelData = event.inputBuffer.getChannelData(0);
      const audioBase64 = encodePcm16ToBase64(channelData, audioContext.sampleRate);
      if (audioBase64) {
        sendClientMessage({ event: "audio_chunk", data: { audioBase64 } });
      }
    };

    source.connect(processor);
    processor.connect(audioContext.destination);

    mediaStreamRef.current = stream;
    audioContextRef.current = audioContext;
    sourceRef.current = source;
    processorRef.current = processor;
  };

  useEffect(() => {
    let closedByEffect = false;
    const socket = new WebSocket(socketUrl);
    socketRef.current = socket;
    setConnectionState("connecting");

    socket.onopen = () => {
      setConnectionState("connected");
      setStatusMessage("已连接，等待转写流。");
    };

    socket.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerMessage;

      if (message.event === "status") {
        setStatusMessage(message.data.message);
        setConnectionState(message.data.connected ? "connected" : "disconnected");
        if (message.data.asrProvider) setAsrProvider(message.data.asrProvider);
        return;
      }

      if (message.event === "transcript") {
        if (message.data.type === "partial") {
          setPartialTranscript(message.data);
        } else {
          setFinalTranscripts((items) => [...items, message.data]);
          setPartialTranscript(null);
        }
        return;
      }

      if (message.event === "study_card" || message.event === "silent_update") {
        setStudyCard(message.data);
        setLastCardMode(message.event === "study_card" ? "formal" : "silent");
        return;
      }

      if (message.event === "study_card_cleared") {
        setStudyCard(null);
        setLastCardMode(null);
        return;
      }

      if (message.event === "error") {
        setConnectionState("error");
        setStatusMessage(message.data.message);
      }
    };

    socket.onerror = () => {
      setConnectionState("error");
      setStatusMessage("WebSocket 连接出错，请确认后端已启动。");
    };

    socket.onclose = () => {
      if (!closedByEffect) {
        setConnectionState("disconnected");
        setStatusMessage("连接已断开，请检查后端服务。");
        setIsStreaming(false);
      }
    };

    return () => {
      closedByEffect = true;
      stopMicrophone(false);
      socketRef.current = null;
      socket.close();
    };
  }, [socketUrl]);

  const startTranscript = async () => {
    if (
      asrProvider === "cuflow" ||
      asrProvider === "xfyun_iat" ||
      asrProvider === "aliyun_fun_asr" ||
      asrProvider === "aliyun_gummy_asr"
    ) {
      try {
        await startMicrophone();
        sendClientMessage({ event: "start_transcript" });
        audioStreamingRef.current = true;
        setStatusMessage("麦克风已开启，正在识别课堂语音。");
        setIsStreaming(true);
      } catch (error) {
        sendClientMessage({ event: "pause_transcript" });
        setIsStreaming(false);
        setStatusMessage(error instanceof Error ? `无法打开麦克风：${error.message}` : "无法打开麦克风。");
      }
      return;
    }

    sendClientMessage({ event: "start_transcript" });
    setIsStreaming(true);
  };

  const pauseTranscript = () => {
    audioStreamingRef.current = false;
    stopMicrophone(true);
    sendClientMessage({ event: "pause_transcript" });
    setIsStreaming(false);
    setPartialTranscript(null);
  };

  const resolveQuestion = () => {
    sendClientMessage({ event: "resolve_question" });
    setStudyCard(null);
    setLastCardMode(null);
  };

  return {
    finalTranscripts,
    partialTranscript,
    studyCard,
    connectionState,
    statusMessage,
    lastCardMode,
    isStreaming,
    startTranscript,
    pauseTranscript,
    resolveQuestion
  };
}
