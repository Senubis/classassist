import type { DetectionResult, DetectionType, SearchResult, StudyCard, StudyCardType } from "../../types";
import type { ILlmProvider } from "./ILlmProvider";

interface RealLlmConfig {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}

const allowedTypes = new Set<DetectionType>([
  "teacher_question",
  "keypoint",
  "concept_explanation",
  "self_answered_question",
  "rhetorical_question",
  "none"
]);

function isCardType(type: DetectionType): type is StudyCardType {
  return type === "teacher_question" || type === "keypoint" || type === "concept_explanation";
}

function normalizeFlags(type: DetectionType, confidence: number, input: Partial<DetectionResult>) {
  if (type === "teacher_question") {
    return {
      shouldSearch: input.shouldSearch ?? confidence >= 0.6,
      shouldNotify: input.shouldNotify ?? confidence >= 0.75
    };
  }

  if (type === "concept_explanation" || type === "keypoint") {
    return {
      shouldSearch: input.shouldSearch ?? confidence >= 0.6,
      shouldNotify: false
    };
  }

  return {
    shouldSearch: false,
    shouldNotify: false
  };
}

export class RealLlmProvider implements ILlmProvider {
  constructor(private readonly config: RealLlmConfig = {}) {}

  private assertConfigured() {
    if (!this.config.baseUrl || !this.config.model || !this.config.apiKey) {
      throw new Error("LLM_BASE_URL, LLM_MODEL, and LLM_API_KEY are required when LLM_PROVIDER=real.");
    }
  }

  private async requestJson<T>(messages: Array<{ role: "system" | "user"; content: string }>): Promise<T> {
    this.assertConfigured();

    const baseUrl = this.config.baseUrl!.replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: this.config.model,
        messages,
        temperature: 0.1,
        response_format: { type: "json_object" }
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`LLM request failed: ${response.status} ${body.slice(0, 240)}`);
    }

    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("LLM response did not include message content.");

    try {
      return JSON.parse(content) as T;
    } catch {
      throw new Error(`LLM returned non-JSON content: ${content.slice(0, 240)}`);
    }
  }

  async detectQuestionOrKeypoint(context: string): Promise<DetectionResult> {
    const result = await this.requestJson<Partial<DetectionResult>>([
      {
        role: "system",
        content: [
          "你是课堂语义检测器，只返回 JSON，不要输出解释性自然语言。",
          "任务：根据最近课堂转写，判断最新一句或最近几句是否需要触发学习辅助。",
          "type 只能是 teacher_question、keypoint、concept_explanation、self_answered_question、rhetorical_question、none。",
          "teacher_question：老师确实在等待学生思考或回答的问题，即使没有固定关键词也要识别。",
          "self_answered_question：老师刚提出问题后立刻自己解释或回答，例如后文出现“因为、这是因为、原因在于、所以、也就是说、换句话说、答案是”。这类不要提醒、不要搜索。",
          "rhetorical_question：设问、过渡、引出章节的问题，老师并不期待学生现场作答。这类不要提醒。",
          "concept_explanation：课堂正在解释一个概念，适合静默搜索补充，但不要提醒。",
          "keypoint：老师提示重点、考点、需要掌握，适合静默搜索补充，但不要正式提醒。",
          "必须特别注意：像“人们对意识的现象有哪些认识呢？”、“这说明了什么？”、“我们应该怎样理解？”、“这意味着什么？”这种语义上需要学生思考的问题，应判为 teacher_question。",
          "返回字段必须包含 type、query、detectedText、keywords、confidence、shouldSearch、shouldNotify、reason。",
          "confidence 为 0 到 1；keywords 为 3 到 6 个短关键词；reason 简短说明分类依据。"
        ].join("\n")
      },
      {
        role: "user",
        content: [
          "最近课堂上下文如下：",
          context,
          "",
          "请只返回 JSON，例如：",
          JSON.stringify({
            type: "teacher_question",
            query: "人们对意识的现象有哪些认识呢？",
            detectedText: "人们对意识的现象有哪些认识呢？",
            keywords: ["意识", "现象", "认识"],
            confidence: 0.86,
            shouldSearch: true,
            shouldNotify: true,
            reason: "开放式课堂问题，老师可能等待学生回答"
          })
        ].join("\n")
      }
    ]);

    const rawType = String(result.type || "none") as DetectionType;
    const type = allowedTypes.has(rawType) ? rawType : "none";
    const confidence = Math.max(0, Math.min(1, Number(result.confidence) || 0));
    const detectedText = String(result.detectedText || result.query || "").slice(0, 120);
    const keywords = Array.isArray(result.keywords)
      ? result.keywords.map(String).filter(Boolean).slice(0, 6)
      : [];
    const flags = normalizeFlags(type, confidence, result);

    return {
      type,
      query: type === "none" ? "" : String(result.query || detectedText).slice(0, 80),
      detectedText,
      keywords: type === "none" ? [] : keywords,
      confidence,
      shouldSearch: flags.shouldSearch,
      shouldNotify: flags.shouldNotify,
      reason: String(result.reason || "real llm semantic detection")
    };
  }

  async generateStudyCard(
    context: string,
    detection: DetectionResult,
    searchResults: SearchResult[]
  ): Promise<StudyCard> {
    if (!isCardType(detection.type)) {
      throw new Error(`Cannot create a study card for detection type ${detection.type}.`);
    }

    const result = await this.requestJson<Partial<StudyCard>>([
      {
        role: "system",
        content:
          "你是大学文科/思政课堂学习助手，只返回 JSON。生成短卡片辅助学生理解老师问题，不直接替学生完成作业。directAnswer 是对老师问题的简短回答，不超过 180 字；background 不超过 120 字；explanation 不超过 180 字；keywords 3 到 6 个；sources 只保留传入来源的 title、简短 snippet、url、sourceType。"
      },
      {
        role: "user",
        content: `课堂上下文：\n${context}\n\n识别结果：${JSON.stringify(detection)}\n\n搜索结果：${JSON.stringify(
          searchResults.slice(0, 3)
        )}\n\n返回 JSON 字段：type,title,detectedQuestion,keywords,directAnswer,background,explanation,reminder,confidence,sources。`
      }
    ]);

    const keywords = Array.isArray(result.keywords)
      ? result.keywords.map(String).filter(Boolean).slice(0, 6)
      : detection.keywords.slice(0, 6);
    const normalizedSources = Array.isArray(result.sources) && result.sources.length ? result.sources : searchResults;

    return {
      type: detection.type,
      title: String(result.title || "老师正在提问"),
      detectedQuestion: String(result.detectedQuestion || detection.query || detection.detectedText),
      keywords,
      directAnswer: String(
        result.directAnswer ||
          `可以先围绕“${detection.query || detection.detectedText}”给出简要回答，再结合课堂语境补充原因和影响。`
      ).slice(0, 180),
      background: String(result.background || "").slice(0, 120),
      explanation: String(result.explanation || "").slice(0, 180),
      reminder: detection.shouldNotify ? String(result.reminder || "老师正在提问，请开始思考") : undefined,
      confidence: detection.confidence,
      sources: normalizedSources.slice(0, 3).map((source) => ({
        title: String(source.title || "检索结果"),
        snippet: String(source.snippet || "").slice(0, 120),
        url: String(source.url || "#"),
        sourceType: source.sourceType || "other"
      }))
    };
  }
}
