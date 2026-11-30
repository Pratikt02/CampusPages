import { describe, expect, it, vi } from 'vitest';
import { searchPdf } from './pdfSearch.js';

const textItem = (str, x) => ({ str, width: str.length * 8, height: 10, transform: [1, 0, 0, 10, x, 20] });

describe('PDF text search', () => {
  it('finds matches across text items and returns page-relative highlight rectangles', async () => {
    const pdf = {
      numPages: 2,
      getPage: vi.fn(async (pageNumber) => ({
        getTextContent: async () => ({ items: pageNumber === 1 ? [textItem('Operating', 10), textItem('Systems', 90)] : [textItem('Scheduling', 20)] }),
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 100] }),
      })),
    };
    const onProgress = vi.fn();

    const result = await searchPdf(pdf, 'operating systems', { onProgress });

    expect(result).toMatchObject({ total: 1, hasText: true });
    expect(result.matches[0]).toMatchObject({ page: 1, index: 0, snippet: 'Operating Systems' });
    expect(result.matches[0].rectangles).toHaveLength(2);
    expect(result.matches[0].rectangles[0]).toEqual({ left: 10, top: 72, width: 72, height: 10 });
    expect(result.matches[0].rectangles[1]).toEqual({ left: 90, top: 72, width: 56, height: 10 });
    expect(onProgress).toHaveBeenLastCalledWith(2, 2);
  });

  it('reports PDFs without extractable text and stops when cancelled', async () => {
    const emptyPdf = { numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({}) }) };
    await expect(searchPdf(emptyPdf, 'term')).resolves.toMatchObject({ total: 0, hasText: false });

    const controller = new AbortController();
    controller.abort();
    await expect(searchPdf(emptyPdf, 'term', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('ignores repeated whitespace around words split across PDF text items', async () => {
    const pdf = {
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({ items: [textItem('Operating  ', 10), textItem('Systems', 110)] }),
        getViewport: () => ({ transform: [1, 0, 0, 1, 0, 0] }),
      }),
    };

    const result = await searchPdf(pdf, 'operating   systems');

    expect(result.total).toBe(1);
    expect(result.matches[0].snippet).toBe('Operating Systems');
    expect(result.matches[0].rectangles).toHaveLength(2);
  });

  it('uses measured glyph widths to place narrow matches accurately', async () => {
    const item = { ...textItem('MiW', 10), fontName: 'mock-font' };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      measureText: (text) => ({ width: [...text].reduce((sum, char) => sum + ({ M: 10, i: 2, W: 12 }[char] ?? 0), 0) }),
    });
    const pdf = {
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({ items: [item], styles: { 'mock-font': { fontFamily: 'Mock' } } }),
        getViewport: () => ({ transform: [1, 0, 0, 1, 0, 0] }),
      }),
    };

    try {
      const result = await searchPdf(pdf, 'i');
      expect(result.matches[0].rectangles[0]).toMatchObject({ left: 20, width: 2 });
    } finally {
      getContext.mockRestore();
    }
  });
});
