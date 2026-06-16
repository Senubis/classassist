import type { SearchResult } from "../../types";

export interface ISearchProvider {
  search: (query: string) => Promise<SearchResult[]>;
}
