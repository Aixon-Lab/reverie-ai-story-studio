import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmbeddingModelPicker, embeddingPrice } from './EmbeddingModelPicker';
import type { EmbeddingModel } from '@shared/embedding';
const model: EmbeddingModel = { id: 'baai/bge-large-en-v1.5', name: 'BAAI: bge-large-en-v1.5', canonical: 'synthetic',
  contextTokens: 512, providers: ['safe'], pricePerMillion: 0.01, maxPricePerMillion: 0.01, costRank: 3, qualityRank: null };
describe('embedding model picker presentation', () => {
  it('renders the model name, price and selection as separate accessible row elements', () => {
    const html = renderToStaticMarkup(<EmbeddingModelPicker models={[model]} value={model.id} loading={false} disabled={false} onChange={vi.fn()} onRefresh={vi.fn()} />);
    expect(html).toContain('BAAI: bge-large-en-v1.5'); expect(html).toContain('$0.01 / 1M');
    expect(html).toContain('class="model-picker-price"'); expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-label="Search embedding models"'); expect(html).not.toContain('Cost #');
    expect(html).not.toContain('type="password"');
  });
  it('shows accurate free, unknown and ranged prices without redundant identical ranges', () => {
    expect(embeddingPrice(model)).toBe('$0.01 / 1M');
    expect(embeddingPrice({ ...model, pricePerMillion: 0, maxPricePerMillion: 0 })).toBe('$0 / 1M');
    expect(embeddingPrice({ ...model, pricePerMillion: null })).toBe('Price unavailable');
    expect(embeddingPrice({ ...model, maxPricePerMillion: 0.02 })).toBe('$0.01–$0.02 / 1M');
  });
  it('hides unavailable routes by default', () => {
    const html = renderToStaticMarkup(<EmbeddingModelPicker models={[{ ...model, providers: [] }]} value="" loading={false} disabled={false} onChange={vi.fn()} onRefresh={vi.fn()} />);
    expect(html).not.toContain('role="option"'); expect(html).toContain('No matching models');
  });
});
