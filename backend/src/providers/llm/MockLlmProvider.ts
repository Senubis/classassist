import type { DetectionResult, DetectionType, SearchResult, StudyCard, StudyCardType } from "../../types";
import type { ILlmProvider } from "./ILlmProvider";

const questionPatterns = [
  /为什么/,
  /如何理解/,
  /怎么理解/,
  /怎样理解/,
  /如何看待/,
  /什么是/,
  /什么样/,
  /什么原因/,
  /究竟/,
  /请大家思考/,
  /说明了什么/,
  /意味着什么/,
  /有哪些.*(认识|看法|理解|表现|现象)/,
  /我们应该.*理解/,
  /呢[？?]?$/,
  /[？?]/
];

const keypointPatterns = [/重点是/, /考点是/, /需要掌握/, /注意这里/, /期末可能会考/, /高频考点/];
const selfAnswerCues = ["因为", "这是因为", "原因在于", "所以", "也就是说", "换句话说", "答案是"];
const rhetoricalCues = ["先来看", "接下来", "下面", "主要讲", "回答这些问题", "走进", "进入", "不急着"];
const conceptTerms = [
  "历史唯物主义",
  "新文化运动",
  "五四运动",
  "马克思主义中国化",
  "生产力",
  "生产关系",
  "经济基础",
  "上层建筑",
  "意识",
  "实践"
];

function unique(items: string[]) {
  return [...new Set(items.filter(Boolean))];
}

function trimText(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function pickKeywords(text: string, fallback: string[] = []) {
  const hits = conceptTerms.filter((term) => text.includes(term));
  const shortWords = text
    .replace(/[，。？！、；：,.!?;:"“”‘’（）()《》]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 2 && word.length <= 12);

  return unique([...hits, ...fallback, ...shortWords]).slice(0, 6);
}

function buildDetection(
  type: DetectionType,
  recent: string,
  confidence: number,
  reason: string,
  query = recent
): DetectionResult {
  const shouldSearch =
    (type === "teacher_question" || type === "concept_explanation" || type === "keypoint") && confidence >= 0.6;
  const shouldNotify = type === "teacher_question" && confidence >= 0.75;

  return {
    type,
    query: type === "none" ? "" : trimText(query, 80),
    detectedText: trimText(recent, 120),
    keywords: type === "none" ? [] : pickKeywords(`${query} ${recent}`),
    confidence,
    shouldSearch,
    shouldNotify,
    reason
  };
}

function isCardType(type: DetectionType): type is StudyCardType {
  return type === "teacher_question" || type === "keypoint" || type === "concept_explanation";
}

export class MockLlmProvider implements ILlmProvider {
  async detectQuestionOrKeypoint(context: string): Promise<DetectionResult> {
    const lines = context.split(/\n+/).filter(Boolean);
    const recent = lines.at(-1) ?? "";
    const previous = lines.at(-2) ?? "";
    const questionLike = questionPatterns.some((pattern) => pattern.test(recent));
    const followUpSelfAnswer = questionPatterns.some((pattern) => pattern.test(previous)) &&
      selfAnswerCues.some((cue) => recent.includes(cue));
    const sameLineSelfAnswer = questionLike && selfAnswerCues.some((cue) => recent.includes(cue));
    const keypointHit = keypointPatterns.some((pattern) => pattern.test(recent));
    const conceptHit = conceptTerms.find((term) => recent.includes(term));

    if (sameLineSelfAnswer || followUpSelfAnswer) {
      return buildDetection("self_answered_question", recent, 0.86, "mock: 提问后马上出现自答信号");
    }

    if (questionLike && rhetoricalCues.some((cue) => recent.includes(cue))) {
      return buildDetection("rhetorical_question", recent, 0.82, "mock: 课堂过渡式设问");
    }

    if (questionLike) {
      return buildDetection("teacher_question", recent, 0.88, "mock: 语义上需要学生思考的问题");
    }

    if (keypointHit) {
      return buildDetection("keypoint", recent, 0.78, "mock: 重点/考点提示");
    }

    if (conceptHit) {
      return buildDetection("concept_explanation", recent, 0.68, "mock: 概念解释需求", conceptHit);
    }

    return buildDetection("none", recent, 0.12, "mock: 未检测到需要处理的内容");
  }

  async generateStudyCard(
    context: string,
    detection: DetectionResult,
    searchResults: SearchResult[]
  ): Promise<StudyCard> {
    if (!isCardType(detection.type)) {
      throw new Error(`Cannot create a study card for detection type ${detection.type}.`);
    }

    const keywords = detection.keywords.length ? detection.keywords.slice(0, 6) : pickKeywords(context, ["课堂问题"]);
    const firstKeyword = keywords[0] ?? "课堂问题";
    const titleMap: Record<StudyCardType, string> = {
      teacher_question: "老师正在引导思考",
      keypoint: "这里可能是考试重点",
      concept_explanation: `补充解释：${firstKeyword}`
    };

    return {
      type: detection.type,
      title: titleMap[detection.type],
      detectedQuestion: detection.query || detection.detectedText,
      keywords: keywords.slice(0, 6),
      directAnswer: trimText(
        detection.type === "teacher_question"
          ? `可以先围绕“${firstKeyword}”作简要回答，再结合课堂中的概念、原因和影响展开。`
          : `这部分可围绕“${firstKeyword}”补充理解，重点看它和课堂主线之间的关系。`,
        180
      ),
      background: trimText(`可以从“${firstKeyword}”入手，把课堂表述放回历史背景、理论含义和现实问题之间理解。`, 120),
      explanation: trimText(
        "先抓住老师追问中的关键词，再用“概念含义、形成原因、历史影响”三步整理答案。右侧内容只作辅助提醒，最终理解仍以课堂讲解为准。",
        180
      ),
      reminder: detection.shouldNotify ? "老师正在提问，请开始思考" : undefined,
      confidence: detection.confidence,
      sources: searchResults.slice(0, 3)
    };
  }
}
