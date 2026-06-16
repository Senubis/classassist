import type { DetectionResult, SearchResult, StudyCard } from "../../types";

export interface ILlmProvider {
  detectQuestionOrKeypoint: (context: string) => Promise<DetectionResult>;
  generateStudyCard: (
    context: string,
    detection: DetectionResult,
    searchResults: SearchResult[]
  ) => Promise<StudyCard>;
}
