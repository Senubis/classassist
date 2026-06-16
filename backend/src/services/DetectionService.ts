import type { DetectionResult, DetectionType, StudyCardType } from "../types";
import type { ILlmProvider } from "../providers/llm/ILlmProvider";

const QUESTION_CANDIDATE_PATTERNS = [
  /为什么/,
  /如何理解/,
  /怎么理解/,
  /怎样理解/,
  /如何看待/,
  /怎么看待/,
  /什么是/,
  /什么样/,
  /什么原因/,
  /究竟/,
  /怎么/,
  /怎样/,
  /请大家思考/,
  /这个问题/,
  /说明了什么/,
  /意味着什么/,
  /我们.*理解/,
  /有哪些.*(认识|看法|理解|表现|现象)/,
  /这.*(说明|体现|意味着).{0,12}什么/,
  /呢[？?]?$/,
  /吗[？?]?$/,
  /[？?]/
];

const KEYPOINT_CANDIDATE_PATTERNS = [
  /重点是/,
  /考点是/,
  /需要掌握/,
  /注意这里/,
  /期末可能会考/,
  /高频考点/,
  /这里很重要/
];

const SELF_ANSWER_CUES = ["因为", "这是因为", "原因在于", "所以", "也就是说", "换句话说", "答案是"];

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
  "物质",
  "实践"
];

const supportedTypes = new Set<DetectionType>([
  "teacher_question",
  "keypoint",
  "concept_explanation",
  "self_answered_question",
  "rhetorical_question",
  "none"
]);

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function unique(items: string[]) {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

function keywordsFrom(text: string) {
  const terms = conceptTerms.filter((term) => text.includes(term));
  const tokens = text
    .replace(/[，。？！、；：,.!?;:"“”‘’（）()《》]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && token.length <= 12);
  return unique([...terms, ...tokens]).slice(0, 6);
}

export function hasSelfAnswerCue(text: string) {
  return SELF_ANSWER_CUES.some((cue) => text.includes(cue));
}

function isCardType(type: DetectionType): type is StudyCardType {
  return type === "teacher_question" || type === "keypoint" || type === "concept_explanation";
}

function defaultFlags(type: DetectionType, confidence: number) {
  if (type === "teacher_question") {
    return {
      shouldSearch: confidence >= 0.6,
      shouldNotify: confidence >= 0.75
    };
  }

  if (type === "concept_explanation" || type === "keypoint") {
    return {
      shouldSearch: confidence >= 0.6,
      shouldNotify: false
    };
  }

  return {
    shouldSearch: false,
    shouldNotify: false
  };
}

function normalizeDetection(
  input: Partial<DetectionResult>,
  fallbackText: string,
  fallbackReason: string
): DetectionResult {
  const requestedType = String(input.type || "none") as DetectionType;
  const type = supportedTypes.has(requestedType) ? requestedType : "none";
  const confidence = Math.max(0, Math.min(1, Number(input.confidence) || 0));
  const detectedText = clip(String(input.detectedText || input.query || fallbackText || ""), 120);
  const query = clip(String(input.query || detectedText || ""), 80);
  const keywords = Array.isArray(input.keywords)
    ? unique(input.keywords.map(String)).slice(0, 6)
    : keywordsFrom(`${query} ${detectedText}`);
  const flags = defaultFlags(type, confidence);

  return {
    type,
    query: type === "none" ? "" : query,
    detectedText,
    keywords: type === "none" ? [] : keywords,
    confidence,
    shouldSearch: input.shouldSearch ?? flags.shouldSearch,
    shouldNotify: input.shouldNotify ?? flags.shouldNotify,
    reason: String(input.reason || fallbackReason)
  };
}

function ruleDetect(context: string): DetectionResult {
  const recent = context.split(/\n+/).filter(Boolean).at(-1) ?? "";
  const concept = conceptTerms.find((term) => recent.includes(term));

  if (hasSelfAnswerCue(recent) && QUESTION_CANDIDATE_PATTERNS.some((pattern) => pattern.test(recent))) {
    return normalizeDetection(
      {
        type: "self_answered_question",
        query: clip(recent, 80),
        detectedText: recent,
        keywords: keywordsFrom(recent),
        confidence: 0.7
      },
      recent,
      "规则候选：同一句中出现提问形态和自答信号"
    );
  }

  if (QUESTION_CANDIDATE_PATTERNS.some((pattern) => pattern.test(recent))) {
    return normalizeDetection(
      {
        type: "teacher_question",
        query: clip(recent, 80),
        detectedText: recent,
        keywords: keywordsFrom(recent),
        confidence: 0.62,
        shouldSearch: false,
        shouldNotify: false
      },
      recent,
      "规则候选：疑似课堂提问，等待 LLM 语义确认"
    );
  }

  if (KEYPOINT_CANDIDATE_PATTERNS.some((pattern) => pattern.test(recent))) {
    return normalizeDetection(
      {
        type: "keypoint",
        query: clip(recent, 80),
        detectedText: recent,
        keywords: keywordsFrom(recent),
        confidence: 0.58,
        shouldSearch: false,
        shouldNotify: false
      },
      recent,
      "规则候选：疑似重点提示，等待 LLM 语义确认"
    );
  }

  if (concept) {
    return normalizeDetection(
      {
        type: "concept_explanation",
        query: concept,
        detectedText: recent,
        keywords: keywordsFrom(recent),
        confidence: 0.56,
        shouldSearch: false,
        shouldNotify: false
      },
      recent,
      "规则候选：疑似概念解释，等待 LLM 语义确认"
    );
  }

  return normalizeDetection({ type: "none", confidence: 0.1 }, recent, "未命中候选规则");
}

function mergeDetection(ruleResult: DetectionResult, llmResult: DetectionResult): DetectionResult {
  if (llmResult.type !== "none") {
    const keywords = unique([...llmResult.keywords, ...ruleResult.keywords]).slice(0, 6);
    return normalizeDetection(
      {
        ...llmResult,
        keywords,
        query: llmResult.query || ruleResult.query,
        detectedText: llmResult.detectedText || ruleResult.detectedText,
        reason: `LLM 语义分类：${llmResult.reason}`
      },
      ruleResult.detectedText,
      "LLM 语义分类"
    );
  }

  if (ruleResult.type !== "none") {
    return normalizeDetection(
      {
        ...ruleResult,
        confidence: Math.min(ruleResult.confidence, 0.59),
        shouldSearch: false,
        shouldNotify: false,
        reason: `${ruleResult.reason}；LLM 未确认，暂不搜索`
      },
      ruleResult.detectedText,
      "候选未被 LLM 确认"
    );
  }

  return normalizeDetection(llmResult, ruleResult.detectedText, llmResult.reason || ruleResult.reason);
}

function logDetection(result: DetectionResult) {
  console.log(
    "[DetectionService]",
    JSON.stringify({
      type: result.type,
      query: result.query,
      confidence: result.confidence,
      shouldSearch: result.shouldSearch,
      shouldNotify: result.shouldNotify,
      reason: result.reason
    })
  );
}

export class DetectionService {
  constructor(private readonly llmProvider: ILlmProvider) {}

  async detectQuestionOrKeypoint(context: string): Promise<DetectionResult> {
    const ruleResult = ruleDetect(context);
    const latest = ruleResult.detectedText;
    const llmResult = normalizeDetection(
      await this.llmProvider.detectQuestionOrKeypoint(context),
      latest,
      "LLM 未提供 reason"
    );
    const merged = mergeDetection(ruleResult, llmResult);

    if (!isCardType(merged.type)) {
      merged.shouldSearch = false;
      merged.shouldNotify = false;
    }

    logDetection(merged);
    return merged;
  }
}
