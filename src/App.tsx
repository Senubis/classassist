import { CircleDot } from "lucide-react";
import { StudyCardPanel } from "./components/StudyCardPanel";
import { TranscriptPanel } from "./components/TranscriptPanel";
import { useClassroomSocket } from "./hooks/useClassroomSocket";

const stateLabels = {
  connecting: "连接中",
  connected: "已连接",
  disconnected: "已断开",
  error: "连接异常"
};

export default function App() {
  const {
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
  } = useClassroomSocket();

  return (
    <main className="app-shell">
      <header className="app-header">
        <div>
          <p className="kicker">Pure Text Classroom Assistant MVP</p>
          <h1>课堂提问识别助手</h1>
        </div>
        <div className={`connection-card ${connectionState}`}>
          <CircleDot size={16} />
          <strong>{stateLabels[connectionState]}</strong>
          <span>{statusMessage}</span>
        </div>
      </header>

      <div className="classroom-grid">
        <TranscriptPanel
          finalTranscripts={finalTranscripts}
          partialTranscript={partialTranscript}
          isStreaming={isStreaming}
          onStart={startTranscript}
          onPause={pauseTranscript}
        />
        <StudyCardPanel card={studyCard} mode={lastCardMode} onResolve={resolveQuestion} />
      </div>
    </main>
  );
}
