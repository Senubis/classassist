import { CheckCircle2 } from "lucide-react";
import type { StudyCard, StudyCardType } from "../types";
import { ReminderBanner } from "./ReminderBanner";

interface StudyCardPanelProps {
  card: StudyCard | null;
  mode: "formal" | "silent" | null;
  onResolve: () => void;
}

const typeLabels: Record<StudyCardType, string> = {
  teacher_question: "教师提问",
  keypoint: "考点提示",
  concept_explanation: "概念解释"
};

const sourceLabels = {
  encyclopedia: "百科",
  article: "文章",
  paper: "论文",
  courseware: "课件",
  news: "新闻",
  other: "资料"
};

export function StudyCardPanel({ card, mode, onResolve }: StudyCardPanelProps) {
  return (
    <section className="pane card-pane" aria-label="辅助卡片">
      {!card ? (
        <div className="empty-block">
          <strong>暂无进行中的问题</strong>
          <span>检测到需要学生思考的问题后，这里会显示提示。</span>
        </div>
      ) : (
        <article className="study-card">
          <ReminderBanner visible={card.confidence >= 0.8} reminder={card.reminder} />

          <div className="card-title-row">
            <span className={`type-badge ${card.type}`}>{typeLabels[card.type]}</span>
            <span className="mode-label">{mode === "silent" ? "静默更新" : "正式提醒"}</span>
          </div>

          <h3>{card.title}</h3>

          <div className="field-block">
            <span>识别内容</span>
            <p>{card.detectedQuestion}</p>
          </div>

          <div className="keyword-row">
            {card.keywords.map((keyword) => (
              <span key={keyword}>{keyword}</span>
            ))}
          </div>

          <div className="field-block direct-answer">
            <span>问题检索与简短回答</span>
            <p>{card.directAnswer}</p>
          </div>

          <div className="field-block">
            <span>背景知识</span>
            <p>{card.background}</p>
          </div>

          <div className="field-block">
            <span>辅助理解</span>
            <p>{card.explanation}</p>
          </div>

          <div className="sources">
            <span>来源</span>
            {card.sources.map((source) => (
              <a href={source.url} key={`${source.title}-${source.url}`} target="_blank" rel="noreferrer">
                <strong>{source.title}</strong>
                <small>{sourceLabels[source.sourceType]}</small>
              </a>
            ))}
          </div>

          <button className="resolve-button" type="button" onClick={onResolve}>
            <CheckCircle2 size={16} />
            结束当前问题
          </button>
        </article>
      )}
    </section>
  );
}
