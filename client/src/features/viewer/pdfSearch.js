const MAX_SEARCH_RESULTS = 500;

const abortIfNeeded = (signal) => {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Search cancelled.', 'AbortError');
};

function getMatchRectangles(items, start, end, viewport, styles) {
  const rectangles = [];
  const matrix = viewport?.transform;
  if (!matrix || matrix.length < 6) return rectangles;
  const [a, b, c, d, e, f] = matrix;
  const context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  for (const { item, from, to } of items) {
    const overlapStart = Math.max(start, from);
    const overlapEnd = Math.min(end, to);
    if (overlapStart >= overlapEnd || !item.transform || !Number.isFinite(item.width)) continue;
    let leftRatio = (overlapStart - from) / Math.max(item.str.length, 1);
    let rightRatio = (overlapEnd - from) / Math.max(item.str.length, 1);
    const font = item.fontName && styles?.[item.fontName];
    if (context?.measureText && font?.fontFamily) {
      const fontSize = Math.hypot(item.transform[2], item.transform[3]);
      context.font = `${fontSize}px ${font.fontFamily}`;
      const fullWidth = context.measureText(item.str).width;
      if (fullWidth > 0) {
        leftRatio = context.measureText(item.str.slice(0, overlapStart - from)).width / fullWidth;
        rightRatio = context.measureText(item.str.slice(0, overlapEnd - from)).width / fullWidth;
      }
    }
    const advanceLength = Math.hypot(item.transform[0], item.transform[1]) || 1;
    const advanceX = item.transform[0] / advanceLength;
    const advanceY = item.transform[1] / advanceLength;
    const originX = item.transform[4];
    const originY = item.transform[5];
    const baselineStart = originX + item.width * leftRatio * advanceX;
    const baselineStartY = originY + item.width * leftRatio * advanceY;
    const baselineEnd = originX + item.width * rightRatio * advanceX;
    const baselineEndY = originY + item.width * rightRatio * advanceY;
    const rawVerticalLength = Math.hypot(item.transform[2], item.transform[3]);
    const fontSize = rawVerticalLength || item.height || 1;
    const verticalLength = rawVerticalLength || 1;
    const verticalX = rawVerticalLength ? item.transform[2] / verticalLength : 0;
    const verticalY = rawVerticalLength ? item.transform[3] / verticalLength : 1;
    const ascent = Number.isFinite(font?.ascent) ? font.ascent * fontSize : fontSize * 0.8;
    const descent = Number.isFinite(font?.descent) ? font.descent * fontSize : -fontSize * 0.2;
    const points = [
      [baselineStart + ascent * verticalX, baselineStartY + ascent * verticalY],
      [baselineEnd + ascent * verticalX, baselineEndY + ascent * verticalY],
      [baselineStart + descent * verticalX, baselineStartY + descent * verticalY],
      [baselineEnd + descent * verticalX, baselineEndY + descent * verticalY],
    ].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    rectangles.push({
      left: Math.min(...xs),
      top: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
  }
  return rectangles;
}

function normalizeText(text) {
  let normalized = '';
  const sourceRanges = [];
  for (let sourceStart = 0; sourceStart < text.length;) {
    const character = String.fromCodePoint(text.codePointAt(sourceStart));
    const sourceEnd = sourceStart + character.length;
    if (/\s/u.test(character)) {
      if (normalized && !normalized.endsWith(' ')) {
        normalized += ' ';
        sourceRanges.push({ start: sourceStart, end: sourceEnd });
      }
    } else {
      const lower = character.toLowerCase();
      normalized += lower;
      for (let i = 0; i < lower.length; i += 1) sourceRanges.push({ start: sourceStart, end: sourceEnd });
    }
    sourceStart = sourceEnd;
  }
  return { text: normalized, sourceRanges };
}

export async function searchPdf(pdf, query, { signal, onProgress } = {}) {
  const term = normalizeText(query.trim()).text.trim();
  if (!term) return { matches: [], total: 0, hasText: false };
  const matches = [];
  let total = 0;
  let hasText = false;

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    abortIfNeeded(signal);
    let page;
    let content;
    let viewport;
    try {
      page = await pdf.getPage(pageNumber);
      [content, viewport] = await Promise.all([
        page.getTextContent(),
        Promise.resolve(page.getViewport({ scale: 1 })),
      ]);
    } catch (error) {
      abortIfNeeded(signal);
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not extract text from PDF page ${pageNumber}: ${detail}`, { cause: error });
    }
    abortIfNeeded(signal);
    let text = '';
    const spans = [];
    for (const item of content.items) {
      if (typeof item.str !== 'string' || !item.str) continue;
      const from = text.length;
      text += item.str;
      spans.push({ item, from, to: text.length });
      text += ' ';
    }
    if (text.trim()) hasText = true;
    const normalized = normalizeText(text);
    let index = normalized.text.indexOf(term);
    while (index !== -1) {
      total += 1;
      if (matches.length < MAX_SEARCH_RESULTS) {
        const start = normalized.sourceRanges[index]?.start;
        const end = normalized.sourceRanges[index + term.length - 1]?.end;
        if (start !== undefined && end !== undefined) {
          matches.push({
            page: pageNumber,
            index: matches.length,
            snippet: text.slice(Math.max(start - 45, 0), Math.min(end + 45, text.length)).replace(/\s+/g, ' ').trim(),
            rectangles: getMatchRectangles(spans, start, end, viewport, content.styles),
          });
        }
      }
      index = normalized.text.indexOf(term, index + term.length);
    }
    onProgress?.(pageNumber, pdf.numPages);
  }
  return { matches, total, hasText };
}
