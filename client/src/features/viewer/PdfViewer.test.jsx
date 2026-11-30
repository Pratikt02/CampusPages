import { render, screen, fireEvent, createEvent, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./pdfjs.js', () => ({ openPdf: vi.fn(), isRenderCancelled: (e) => e?.name === 'RenderingCancelledException' }));
vi.mock('../../api/client.js', async (orig) => ({ ...(await orig()), notifyUnauthorized: vi.fn() }));
vi.mock('../../api/study.js', () => ({
  studyApi: {
    reading: vi.fn(),
    saveProgress: vi.fn(),
    addBookmark: vi.fn(),
    removeBookmark: vi.fn(),
  },
}));
const { openPdf } = await import('./pdfjs.js');
const { notifyUnauthorized } = await import('../../api/client.js');
const { studyApi } = await import('../../api/study.js');
const { default: PdfViewer } = await import('./PdfViewer.jsx');

let renders; let destroy;
const makePdf = (n) => ({ numPages: n, getPage: vi.fn(async (p) => ({
  getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
  render: vi.fn((options) => { const task = { promise: Promise.resolve(), cancel: vi.fn() }; renders.push({ p, task, viewport: options.viewport }); return task; }),
  cleanup: vi.fn(),
})) });
const load = (n = 5) => { const pdf = makePdf(n); destroy = vi.fn(); openPdf.mockResolvedValue({ promise: Promise.resolve(pdf), destroy }); return pdf; };
const show = (...nums) => globalThis.__setVisible((el) => nums.includes(Number(el.dataset.page)));
const mount = (props = {}) => render(<PdfViewer docId="d1" title="OS Notes" size={123456} {...props} />);
const ready = () => screen.findByRole('toolbar', { name: /document controls/i });

beforeEach(() => {
  renders = []; openPdf.mockReset(); notifyUnauthorized.mockReset();
  studyApi.reading.mockResolvedValue({ page: 1, bookmarks: [] });
  studyApi.saveProgress.mockResolvedValue({ page: 1 });
  studyApi.addBookmark.mockResolvedValue({ bookmark: { page: 1, label: '', createdAt: '2026-01-01T00:00:00Z' } });
  studyApi.removeBookmark.mockResolvedValue(undefined);
  globalThis.__viewport = { width: 800, height: 600 };
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
});

describe('PdfViewer', () => {
  it('keeps zoom steps intact and restarts the centered magnifier on rapid zoom clicks', async () => {
    load(3); mount(); await ready();
    await waitFor(() => expect(screen.getByLabelText('Zoom level')).toHaveTextContent('71%'));
    const scrollViewport = document.querySelector('.viewer-scroll');
    vi.spyOn(scrollViewport, 'getBoundingClientRect').mockReturnValue({
      left: 20, top: 100, right: 720, bottom: 600, width: 700, height: 500,
    });
    vi.useFakeTimers();
    try {
      const zoom = () => screen.getByLabelText('Zoom level');
      const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
      fireEvent.click(zoomIn);
      expect(zoom()).toHaveTextContent('75%');
      const firstAnimation = document.querySelector('.zoom-magnifier');
      expect(firstAnimation).toHaveClass('zoom-magnifier--in');
      const lens = firstAnimation.querySelector('radialGradient[id$="-glossyBlueLens"]');
      expect(Number(lens.querySelector('stop').getAttribute('stop-opacity'))).toBeCloseTo(0.48);
      expect(lens.querySelector('stop:last-child')).toHaveAttribute('stop-color', '#0F172A');
      expect(Number(lens.querySelector('stop:last-child').getAttribute('stop-opacity'))).toBeCloseTo(0.78);
      const overlay = document.querySelector('.zoom-magnifier-overlay');
      expect(overlay.style.left).toBe('20px');
      expect(overlay.style.top).toBe('100px');
      expect(overlay.style.width).toBe('700px');
      expect(overlay.style.height).toBe('500px');

      fireEvent.click(zoomIn);
      expect(zoom()).toHaveTextContent('100%');
      const restartedAnimation = document.querySelector('.zoom-magnifier');
      expect(restartedAnimation).not.toBe(firstAnimation);
      expect(restartedAnimation).toHaveClass('zoom-magnifier--in');

      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
      expect(zoom()).toHaveTextContent('75%');
      expect(document.querySelector('.zoom-magnifier')).toHaveClass('zoom-magnifier--out');

      act(() => vi.advanceTimersByTime(649));
      expect(document.querySelector('.zoom-magnifier')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(1));
      expect(document.querySelector('.zoom-magnifier')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows loading, opens through the authorized range loader with the known length, and has no download/print controls', async () => {
    load(5); mount();
    expect(screen.getByRole('status')).toHaveTextContent(/loading document/i);
    await ready();
    expect(openPdf).toHaveBeenCalledWith('/api/documents/d1/content', expect.objectContaining({ length: 123456 }));
    expect(screen.getByText('of 5')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /download|print|save/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download|print/i })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: /reader: os notes/i })).toBeInTheDocument();
  });
  it('switches every PDF page between white and black themes', async () => {
    load(3); mount(); await ready();
    const pages = [...document.querySelectorAll('.pdf-page')];
    expect(pages).toHaveLength(3);
    expect(pages.every((page) => page.dataset.pageTheme === 'white')).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Use black page theme' }));
    expect(pages.every((page) => page.dataset.pageTheme === 'black')).toBe(true);
    expect(screen.getByRole('button', { name: 'Use black page theme' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Use white page theme' }));
    expect(pages.every((page) => page.dataset.pageTheme === 'white')).toBe(true);
  });
  it('resumes the saved page and adds a page bookmark', async () => {
    studyApi.reading.mockResolvedValue({
      page: 3,
      bookmarks: [{ page: 2, label: 'Review', createdAt: '2026-01-01T00:00:00Z' }],
    });
    studyApi.addBookmark.mockResolvedValue({ bookmark: { page: 3, label: '', createdAt: '2026-01-02T00:00:00Z' } });
    load(5); mount(); await ready();
    await waitFor(() => expect(screen.getByLabelText('Page number')).toHaveValue('3'));
    expect(screen.getByRole('option', { name: 'Page 2 · Review' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Bookmark page 3' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove bookmark from page 3' })).toBeInTheDocument());
    expect(studyApi.addBookmark).toHaveBeenCalledWith('d1', 3);
  });
  it('searches extracted PDF text, jumps to a result, and highlights its text', async () => {
    const pdf = load(3);
    pdf.getPage.mockImplementation(async (pageNumber) => ({
      getViewport: ({ scale }) => ({
        width: 600 * scale,
        height: 800 * scale,
        transform: [1, 0, 0, -1, 0, 800],
      }),
      getTextContent: async () => ({
        items: pageNumber === 2 ? [
          { str: 'Sustainable  ', width: 96, height: 10, transform: [1, 0, 0, 10, 10, 20] },
          { str: 'Development', width: 88, height: 10, transform: [1, 0, 0, 10, 110, 20] },
        ] : [],
      }),
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
      cleanup: vi.fn(),
    }));
    mount(); await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Search inside PDF' }));
    await userEvent.type(screen.getByLabelText('Search text in this PDF'), 'sustainable development');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));

    expect(await screen.findByText('Result 1 of 1')).toBeInTheDocument();
    expect(await screen.findByLabelText('Page number')).toHaveValue('2');
    expect(document.querySelectorAll('.pdf-search-highlight.is-active')).toHaveLength(2);
  });
  it('shows the PDF.js extraction error and failing page instead of masking it', async () => {
    const pdf = load(2);
    pdf.getPage.mockImplementation(async () => ({
      getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale, transform: [1, 0, 0, -1, 0, 800] }),
      getTextContent: async () => { throw new Error('font data is unavailable'); },
      render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
      cleanup: vi.fn(),
    }));
    mount(); await ready();
    await userEvent.click(screen.getByRole('button', { name: 'Search inside PDF' }));
    await userEvent.type(screen.getByLabelText('Search text in this PDF'), 'topic');
    await userEvent.click(screen.getByRole('button', { name: 'Find' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not extract text from PDF page 1: font data is unavailable');
  });
  it('renders pages lazily: only pages near the viewport are drawn, even for a long document', async () => {
    const pdf = load(200); mount(); await ready();
    expect(document.querySelectorAll('.pdf-page')).toHaveLength(200);   // placeholders keep the scroll height
    expect(renders).toHaveLength(0);
    await show(1, 2);
    await waitFor(() => expect(renders.map((r) => r.p).sort()).toEqual([1, 2]));
    expect(pdf.getPage.mock.calls.map(([p]) => p).filter((p) => p > 2)).toEqual([]);
  });
  it('anchors every loading label to its own page, including page 33', async () => {
    load(40); mount(); await ready();
    const page1 = document.querySelector('[data-page="1"]');
    const page33 = document.querySelector('[data-page="33"]');
    expect(page1.style.position).toBe('relative');
    expect(page33.style.position).toBe('relative');
    expect(within(page1).getByText('Loading page 1…')).toBeInTheDocument();
    expect(within(page33).getByText('Loading page 33…')).toBeInTheDocument();
  });
  it('releases and cancels pages that scroll far away, and cancels obsolete renders when zoom changes', async () => {
    load(5); mount(); await ready(); await show(1);
    await waitFor(() => expect(renders).toHaveLength(1));
    const canvas = document.querySelector('[data-page="1"] canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(renders.length).toBeGreaterThan(1));
    expect(renders[0].task.cancel).toHaveBeenCalled();                  // render for the old scale was cancelled
    await globalThis.__setVisible((el) => el.dataset.page === '1', false);
    await waitFor(() => expect(canvas.width).toBe(0));                  // canvas memory released when far away
  });
  it('re-renders visible pages at the updated resolution after browser zoom changes', async () => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
    load(2); mount(); await ready(); await show(1);
    await waitFor(() => expect(renders).toHaveLength(1));
    const initialWidth = renders[0].viewport.width;

    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(renders).toHaveLength(2), { timeout: 1000 });
    expect(renders[1].viewport.width).toBeGreaterThan(initialWidth);
    expect(renders[0].task.cancel).toHaveBeenCalled();
  });
  it('supports fit-to-width, fit-to-page and preset zoom steps with limits', async () => {
    load(3); mount(); await ready();
    const zoom = () => screen.getByLabelText('Zoom level');
    await waitFor(() => expect(zoom()).toHaveTextContent('71%'));       // fit-page: (600-32)/800
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));  expect(zoom()).toHaveTextContent('75%');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' })); expect(zoom()).toHaveTextContent('50%');
    await userEvent.click(screen.getByRole('button', { name: 'Fit to page' })); expect(zoom()).toHaveTextContent('71%');   // height-bound: (600-32)/800
    expect(screen.getByRole('button', { name: 'Fit to page' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Fit to width' })); expect(zoom()).toHaveTextContent('128%');
    for (let i = 0; i < 12; i++) await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(zoom()).toHaveTextContent('400%'); expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  });
  it('minimizes to a floating state and restores without losing PDF controls or page state', async () => {
    load(5); mount(); await ready();
    const viewer = screen.getByRole('region', { name: 'Reader: OS Notes' });
    expect(viewer).toHaveClass('viewer--fullscreen');

    await userEvent.click(screen.getByRole('button', { name: 'Minimize PDF viewer' }));
    expect(viewer).toHaveClass('viewer--minimized');
    expect(viewer).not.toHaveClass('viewer--fullscreen');
    expect(screen.getByRole('button', { name: 'Restore PDF viewer' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByLabelText('Page number')).toHaveValue('2');

    await userEvent.click(screen.getByRole('button', { name: 'Restore PDF viewer' }));
    expect(viewer).toHaveClass('viewer--fullscreen');
    expect(viewer).not.toHaveClass('viewer--minimized');
    expect(screen.getByLabelText('Page number')).toHaveValue('2');
  });
  it('adapts fit-to-width to small screens', async () => {
    globalThis.__viewport = { width: 320, height: 500 }; load(2); mount(); await ready();
    await waitFor(() => expect(screen.getByLabelText('Zoom level')).toHaveTextContent('48%')); // (320-32)/600
    expect(document.querySelector('.pdf-page').style.width).toBe('288px');
  });
  it('navigates pages with buttons and the page field, clamping out-of-range input', async () => {
    load(5); mount(); await ready();
    const input = screen.getByLabelText('Page number');
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' })); expect(input).toHaveValue('2');
    await userEvent.clear(input); await userEvent.type(input, '4{Enter}'); expect(input).toHaveValue('4');
    await userEvent.clear(input); await userEvent.type(input, '99{Enter}'); expect(input).toHaveValue('5');
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
  });
  it('supports keyboard zoom shortcuts on the focusable reader', async () => {
    load(2); mount(); await ready();
    const sc = screen.getByLabelText(/document pages/i); expect(sc).toHaveAttribute('tabindex', '0');
    await waitFor(() => expect(screen.getByLabelText('Zoom level')).toHaveTextContent('71%'));
    fireEvent.keyDown(sc, { key: '+' }); expect(screen.getByLabelText('Zoom level')).toHaveTextContent('75%');
    fireEvent.keyDown(sc, { key: '-' }); fireEvent.keyDown(sc, { key: '0' }); expect(screen.getByLabelText('Zoom level')).toHaveTextContent('128%');
  });
  it('renders no watermark on PDF page placeholders', async () => {
    load(4); mount(); await ready();
    expect(document.querySelector('.watermark')).not.toBeInTheDocument();
  });
  it('blocks the context menu (a casual-copying deterrent only)', async () => {
    load(2); mount(); await ready();
    const sc = screen.getByLabelText(/document pages/i); const ev = createEvent.contextMenu(sc); fireEvent(sc, ev);
    expect(ev.defaultPrevented).toBe(true);
  });
  it.each([[404, /no longer available/i, false], [500, /could not be loaded/i, true], [401, /session has expired/i, true]])('shows a clear error for HTTP %i', async (status, msg, retry) => {
    openPdf.mockRejectedValue(Object.assign(new Error('x'), { status })); mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(msg);
    expect(!!screen.queryByRole('button', { name: /try again/i })).toBe(retry);
    expect(notifyUnauthorized).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  });
  it('retry reloads the document', async () => {
    load(3); openPdf.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500 })); // first call fails, the retry succeeds
    mount();
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    await ready(); expect(openPdf).toHaveBeenCalledTimes(2);
  });
  it('turns a later range failure (session ended / unpublished) into an error state and destroys the task', async () => {
    load(5); mount(); await ready();
    const { onError } = openPdf.mock.calls[0][1];
    await waitFor(() => expect(destroy).not.toHaveBeenCalled());
    await act_(() => onError(Object.assign(new Error('x'), { status: 404 })));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer available/i);
    expect(destroy).toHaveBeenCalled();
  });
  it('destroys the loading task on unmount', async () => {
    load(2); const { unmount } = mount(); await ready(); unmount(); expect(destroy).toHaveBeenCalled();
  });
});
function act_(fn) { return import('@testing-library/react').then(({ act }) => act(fn)); }
