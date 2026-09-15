export interface EmbeddingSettings {
  provider: 'disabled' | 'openrouter';
  model: string;
  /** Server-owned revision: every change/rebuild invalidates previous vectors. */
  revision?: number;
}
export interface EmbeddingModel {
  id: string;
  name: string;
  canonical: string;
  /** Additional upstream model names published in the model catalog. */
  aliases?: string[];
  contextTokens: number;
  pricePerMillion: number | null;
  maxPricePerMillion: number | null;
  providers: string[];
  /** Dense cost rank (ties share a rank), not a quality score. */
  costRank: number | null;
  qualityRank: number | null;
}
export interface EmbeddingProgress {
  state: 'disabled' | 'checking' | 'indexing' | 'ready' | 'blocked';
  model: string;
  completedChats: number;
  indexedChunks: number;
  totalChunks: number;
  error?: string;
}
