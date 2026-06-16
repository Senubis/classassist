import type { DetectionResult, DetectionType, StudyCard, StudyCardType } from "../types";
import type { ILlmProvider } from "../providers/llm/ILlmProvider";
import type { ISearchProvider } from "../providers/search/ISearchProvider";

export class StudyCardService {
  constructor(
    private readonly searchProvider: ISearchProvider,
    private readonly llmProvider: ILlmProvider
  ) {}

  async createCard(context: string, detection: DetectionResult): Promise<StudyCard> {
    if (!isCardType(detection.type)) {
      throw new Error(`Cannot create a study card for detection type ${detection.type}.`);
    }

    const cardType: StudyCard["type"] = detection.type;
    const searchResults = await this.searchProvider.search(detection.query);
    const card = await this.llmProvider.generateStudyCard(context, detection, searchResults);

    return {
      ...card,
      type: cardType,
      confidence: detection.confidence,
      keywords: card.keywords.slice(0, 6),
      directAnswer: card.directAnswer.slice(0, 180),
      background: card.background.slice(0, 120),
      explanation: card.explanation.slice(0, 180),
      sources: card.sources.slice(0, 3)
    };
  }
}

function isCardType(type: DetectionType): type is StudyCardType {
  return type === "teacher_question" || type === "keypoint" || type === "concept_explanation";
}
