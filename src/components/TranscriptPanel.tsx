import { useEffect, useRef } from "react";
import { Pause, Play } from "lucide-react";
import type { TranscriptEvent } from "../types";

interface TranscriptPanelProps {
  finalTranscripts: TranscriptEvent[];
  partialTranscript: TranscriptEvent | null;
  isStreaming: boolean;
  onStart: () => void;
  onPause: () => void;
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(new Date(timestamp));
}

export function TranscriptPanel({
  finalTranscripts,
  partialTranscript,
  isStreaming,
  onStart,
  onPause
}: TranscriptPanelProps) {
  const streamRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);

  const updateStickiness = () => {
    const node = streamRef.current;
    if (!node) return;

    const distanceToBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    shouldStickToBottomRef.current = distanceToBottom < 80;
  };

  useEffect(() => {
    if (shouldStickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  }, [finalTranscripts.length, partialTranscript?.text]);

  return (
    <section className="pane transcript-pane" aria-label="实时转写">
      <div className="pane-header">
        <div>
          <p className="kicker">Live Transcript</p>
          <h2>课堂语音转写</h2>
        </div>
        <div className="pane-actions">
          <span className="counter">{finalTranscripts.length} 条 final</span>
          <button className="control-button" type="button" onClick={isStreaming ? onPause : onStart}>
            {isStreaming ? <Pause size={16} /> : <Play size={16} />}
            <span>{isStreaming ? "暂停" : "开始"}</span>
          </button>
        </div>
      </div>

      <div className="transcript-stream" ref={streamRef} onScroll={updateStickiness}>
        {finalTranscripts.map((item) => (
          <article className="transcript-line final" key={item.id}>
            <time>{formatTime(item.timestamp)}</time>
            <p>{item.text}</p>
          </article>
        ))}

        {partialTranscript && (
          <article className="transcript-line partial">
            <time>partial</time>
            <p>{partialTranscript.text}</p>
          </article>
        )}

        {!finalTranscripts.length && !partialTranscript && (
          <div className="empty-block">
            <strong>{isStreaming ? "等待转写片段" : "转写未开始"}</strong>
            <span>{isStreaming ? "正在等待下一段课堂文本。" : "点击开始后接收课堂转写。"}</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </section>
  );
}
