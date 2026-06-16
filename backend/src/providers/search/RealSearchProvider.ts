import type { SearchResult } from "../../types";
import type { ISearchProvider } from "./ISearchProvider";

interface RealSearchConfig {
  baseUrl?: string;
  apiKey?: string;
}

export class RealSearchProvider implements ISearchProvider {
  constructor(private readonly config: RealSearchConfig = {}) {}

  async search(query: string): Promise<SearchResult[]> {
    if (!this.config.baseUrl || !this.config.apiKey) {
      throw new Error("SEARCH_BASE_URL and SEARCH_API_KEY are required when SEARCH_PROVIDER=real.");
    }

    const baseUrl = this.config.baseUrl.replace(/\/$/, "");
    const response = await fetch(`${baseUrl}/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        query,
        max_results: 3,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Search request failed: ${response.status} ${body.slice(0, 240)}`);
    }

    const payload = (await response.json()) as {
      results?: Array<{ title?: string; content?: string; url?: string }>;
    };

    return (payload.results ?? []).slice(0, 3).map((result): SearchResult => ({
      title: result.title || "Tavily search result",
      snippet: (result.content || "").slice(0, 160),
      url: result.url || "#",
      sourceType: "article"
    }));
  }
}
