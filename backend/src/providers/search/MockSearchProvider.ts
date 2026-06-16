import type { SearchResult } from "../../types";
import type { ISearchProvider } from "./ISearchProvider";

export class MockSearchProvider implements ISearchProvider {
  async search(query: string): Promise<SearchResult[]> {
    const cleanQuery = query.slice(0, 42) || "课堂问题";

    return [
      {
        title: `${cleanQuery}：课程背景资料`,
        snippet: "模拟资料：帮助学生回到概念定义、历史背景和课堂语境中理解问题。",
        url: "mock://course/background",
        sourceType: "courseware"
      },
      {
        title: "高校思政课常见分析框架",
        snippet: "模拟资料：可按概念、原因、过程、影响四个层次组织短答案。",
        url: "mock://course/framework",
        sourceType: "article"
      },
      {
        title: "马克思主义理论基础概念索引",
        snippet: "模拟资料：包含生产力、生产关系、社会意识等基础概念解释。",
        url: "mock://encyclopedia/marxism",
        sourceType: "encyclopedia"
      }
    ];
  }
}
