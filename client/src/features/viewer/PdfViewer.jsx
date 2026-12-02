import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, ChevronLeft, ChevronRight, Maximize2, Minimize2, Moon, MoveHorizontal, PanelTopClose, PanelTopOpen, RefreshCw, Search, Sun, ZoomIn, ZoomOut } from 'lucide-react';
import { openPdf, isRenderCancelled } from './pdfjs.js';
import { AnnotationLayer } from './AnnotationLayer.jsx';
import { AnnotationToolbar } from './AnnotationToolbar.jsx';
import { ZoomMagnifierOverlay } from './ZoomMagnifierOverlay.jsx';
import { clamp, contentUrl, fitPageScale, fitWidthScale, nextZoom, outputScaleFor } from './viewMath.js';
import { searchPdf } from './pdfSearch.js';
import { studyApi } from '../../api/study.js';
import { notifyUnauthorized } from '../../api/client.js';
import { useAutoHideControls } from './useAutoHideControls.js';

const errorText = (e) => (e?.status === 401 ? 'Your session has expired. Please sign in again.'
  : e?.status === 404 ? 'This document is no longer available.' : 'The document could not be loaded.');

// One page: a placeholder of the right size until it is near the viewport, then a canvas. Far-away pages release their canvas.
function PdfPage({ pdf, pageNumber, scale, outputDpr, base, root, registerEl, annotations, tool, color, strokeWidth, savePage, pageTheme, searchMatches, activeSearchIndex }) {
  const ref = useRef(null); const canvas = useRef(null);
  const [near, setNear] = useState(false);
  const [dims, setDims] = useState(base);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    registerEl(pageNumber, ref.current);
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: '150% 0px' });
    io.observe(ref.current);
    return () => { io.disconnect(); registerEl(pageNumber, null); };
  }, [pageNumber, root, registerEl]);

  useEffect(() => {
    const c = canvas.current;
    if (!near) { if (c) { c.width = 0; c.height = 0; } setRendered(false); return undefined; }
    let cancelled = false; let task; let page;
    (async () => {
      try {
        page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const unit = page.getViewport({ scale: 1 });
        setDims({ w: unit.width, h: unit.height });
        const out = outputScaleFor(unit.width * scale, unit.height * scale, outputDpr);
        const vp = page.getViewport({ scale: scale * out });
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        task = page.render({ canvasContext: c.getContext('2d'), viewport: vp });
        await task.promise;
        if (!cancelled) { setRendered(true); setFailed(false); }
      } catch (e) { if (!cancelled && !isRenderCancelled(e)) setFailed(true); }
    })();
    return () => { cancelled = true; task?.cancel(); page?.cleanup?.(); }; // cancel obsolete render tasks
  }, [near, scale, outputDpr, pdf, pageNumber]);

  const w = dims.w * scale; const h = dims.h * scale;
  return (
    <div ref={ref} className="pdf-page" data-page={pageNumber} data-page-theme={pageTheme} style={{ position: 'relative', width: w, height: h }} aria-busy={near && !rendered && !failed}>
      <canvas ref={canvas} style={{ width: w, height: h }} role="img" aria-label={`Page ${pageNumber}`} />
      {searchMatches.filter((match) => match.page === pageNumber).flatMap((match) => match.rectangles.map((rect, index) => (
        <span key={`${match.index}-${index}`} className={`pdf-search-highlight${match.index === activeSearchIndex ? ' is-active' : ''}`}
          style={{ left: rect.left * scale, top: rect.top * scale, width: rect.width * scale, height: rect.height * scale }} />
      )))}
      {!rendered && <div className="pdf-page-status muted" role={failed ? 'alert' : undefined}>{failed ? `Page ${pageNumber} could not be displayed.` : `Loading page ${pageNumber}…`}</div>}
      <AnnotationLayer page={pageNumber} width={dims.w} height={dims.h} strokes={annotations.pages[pageNumber] ?? []}
        tool={tool} color={color} strokeWidth={strokeWidth} onSave={savePage} disabled={annotations.status === 'loading' || annotations.status === 'error'} />
    </div>
  );
}

export default function PdfViewer({ docId, title, size: fileSize, annotations = { pages: {}, status: 'ready', savePage: () => {} } }) {
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState(() => window.matchMedia('(max-width: 640px)').matches ? 'width' : 'page'); const [custom, setCustom] = useState(1);
  const [pageTheme, setPageTheme] = useState('white');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchHasText, setSearchHasText] = useState(true);
  const [searching, setSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState({ page: 0, total: 0 });
  const [searchError, setSearchError] = useState('');
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const [reading, setReading] = useState(null);
  const [bookmarks, setBookmarks] = useState([]);
  const [readingError, setReadingError] = useState('');
  const [readingLoaded, setReadingLoaded] = useState(false);
  const [readingDocId, setReadingDocId] = useState('');
  const resumedDocument = useRef('');
  const [isMinimized, setIsMinimized] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [outputDpr, setOutputDpr] = useState(() => (window.devicePixelRatio || 1) * (window.visualViewport?.scale || 1));
  const [current, setCurrent] = useState(1); const [pageInput, setPageInput] = useState('1');
  const [tool, setTool] = useState('pan'); const [color, setColor] = useState('#2563eb'); const [strokeWidth, setStrokeWidth] = useState(0.006);
  const [zoomPulse, setZoomPulse] = useState(null); const zoomPulseId = useRef(0);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const controls = useAutoHideControls();
  const scroller = useRef(null); const els = useRef(new Map()); const raf = useRef(0);
  const registerEl = useCallback((n, el) => { if (el) els.current.set(n, el); else els.current.delete(n); }, []);

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 640px)');
    const syncMode = () => setMode((currentMode) => currentMode === 'custom' ? currentMode : mobile.matches ? 'width' : 'page');
    mobile.addEventListener('change', syncMode);
    return () => mobile.removeEventListener('change', syncMode);
  }, []);

  useEffect(() => {
    let cancelled = false; let task;
    setState({ status: 'loading' });
    const fail = (e) => { // also reached when a later range request fails (e.g. session ended or document unpublished)
      if (cancelled) return;
      if (e?.status === 401) notifyUnauthorized();
      setState({ status: 'error', error: e }); task?.destroy?.();
    };
    (async () => {
      try {
        task = await openPdf(contentUrl(docId), { length: fileSize, onError: fail });
        const pdf = await task.promise;
        const first = await pdf.getPage(1); const vp = first.getViewport({ scale: 1 });
        if (!cancelled) setState({ status: 'ready', pdf, base: { w: vp.width, h: vp.height } });
      } catch (e) { fail(e); }
    })();
    return () => { cancelled = true; task?.destroy?.(); };
  }, [docId, attempt, fileSize]);

  useEffect(() => {
    const controller = new AbortController();
    resumedDocument.current = '';
    setReadingDocId('');
    setReadingLoaded(false);
    setReadingError('');
    setReading(null);
    setBookmarks([]);
    setCurrent(1);
    setPageInput('1');
    studyApi.reading(docId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setReading(result);
      setBookmarks(result.bookmarks);
      setReadingDocId(docId);
      setReadingLoaded(true);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setReadingError(error.message);
      setReading({ page: 1 });
      setReadingDocId(docId);
      setReadingLoaded(true);
    });
    return () => controller.abort();
  }, [docId]);

  useEffect(() => {
    const el = scroller.current; if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el); return () => ro.disconnect();
  }, [state.status]);

  useEffect(() => {
    let timer;
    const updateDpr = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setOutputDpr((window.devicePixelRatio || 1) * (window.visualViewport?.scale || 1));
      }, 120);
    };
    const viewport = window.visualViewport;
    window.addEventListener('resize', updateDpr);
    viewport?.addEventListener('resize', updateDpr);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updateDpr);
      viewport?.removeEventListener('resize', updateDpr);
    };
  }, []);

  const base = state.base ?? { w: 1, h: 1 };
  const scale = mode === 'custom' ? custom : mode === 'page' ? fitPageScale(size.w, size.h, base.w, base.h) : fitWidthScale(size.w, base.w);
  const total = state.pdf?.numPages ?? 0;
  const triggerZoomPulse = (direction) => setZoomPulse({ direction, id: ++zoomPulseId.current });

  const goTo = (n) => {
    const t = clamp(Math.round(n) || 1, 1, Math.max(total, 1)); const el = els.current.get(t);
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - 8;
    setCurrent(t); setPageInput(String(t));
  };
  useEffect(() => {
    if (state.status !== 'ready' || !readingLoaded || readingDocId !== docId || resumedDocument.current === docId) return;
    resumedDocument.current = docId;
    goTo(reading?.page ?? 1);
  }, [state.status, readingLoaded, readingDocId, reading?.page, docId]);

  useEffect(() => {
    if (state.status !== 'ready' || !searchQuery) {
      setSearchMatches([]);
      setSearchTotal(0);
      setSearchHasText(true);
      setSearchError('');
      setSearching(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearching(true);
    setSearchError('');
    setSearchMatches([]);
    setSearchTotal(0);
    setActiveSearchIndex(0);
    searchPdf(state.pdf, searchQuery, {
      signal: controller.signal,
      onProgress: (page, total) => setSearchProgress({ page, total }),
    }).then((result) => {
      if (controller.signal.aborted) return;
      setSearchMatches(result.matches);
      setSearchTotal(result.total);
      setSearchHasText(result.hasText);
      if (result.matches.length) goTo(result.matches[0].page);
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setSearchError(error instanceof Error && error.message ? error.message : 'Couldn’t search this document. Try again.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSearching(false);
    });
    return () => controller.abort();
  }, [state.status, state.pdf, searchQuery]);

  useEffect(() => {
    if (state.status !== 'ready' || !readingLoaded || readingDocId !== docId || resumedDocument.current !== docId) return undefined;
    const timer = setTimeout(() => {
      studyApi.saveProgress(docId, current).then(() => setReadingError('')).catch((error) => setReadingError(error.message));
    }, 500);
    return () => clearTimeout(timer);
  }, [state.status, readingLoaded, readingDocId, docId, current]);

  const toggleCurrentBookmark = async () => {
    const existing = bookmarks.find((bookmark) => bookmark.page === current);
    try {
      if (existing) {
        await studyApi.removeBookmark(docId, current);
        setBookmarks((items) => items.filter((bookmark) => bookmark.page !== current));
      } else {
        const { bookmark } = await studyApi.addBookmark(docId, current);
        setBookmarks((items) => [...items.filter((item) => item.page !== current), bookmark].sort((a, b) => a.page - b.page));
      }
      setReadingError('');
    } catch (error) {
      setReadingError(error.message);
    }
  };
  const activateSearchResult = (index) => {
    const target = searchMatches[index];
    if (!target) return;
    setActiveSearchIndex(index);
    goTo(target.page);
  };
  const moveSearchResult = (direction) => {
    if (!searchMatches.length) return;
    activateSearchResult((activeSearchIndex + direction + searchMatches.length) % searchMatches.length);
  };
  const isCurrentBookmarked = bookmarks.some((bookmark) => bookmark.page === current);
  const onScroll = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const sc = scroller.current; if (!sc) return;
      const line = sc.scrollTop + sc.clientHeight * 0.35; let found = 1;
      for (const [n, el] of els.current) if (el.offsetTop <= line && n >= found) found = n;
      setCurrent(found); if (document.activeElement?.id !== 'page-input') setPageInput(String(found));
    });
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const zoom = (dir) => { setCustom(nextZoom(scale, dir)); setMode('custom'); };
  const onKey = (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom(+1); } else if (e.key === '-') { e.preventDefault(); zoom(-1); } else if (e.key === '0') { e.preventDefault(); setMode('width'); }
  };
  if (state.status === 'loading') return <div className="viewer-state" role="status"><div className="spinner" aria-hidden="true" />Loading document…</div>;
  if (state.status === 'error') {
    return (
      <div className="viewer-state" role="alert"><p><strong>{errorText(state.error)}</strong></p>
        {state.error?.status !== 404 && <button type="button" className="btn" onClick={() => setAttempt((a) => a + 1)}><RefreshCw size={18} aria-hidden="true" />Try again</button>}</div>
    );
  }
  return (
    <section
      className={`${controls.className} ${mobileToolsOpen ? 'viewer--mobile-tools-open' : 'viewer--mobile-tools-closed'} ${isMinimized ? 'viewer--minimized' : 'viewer--fullscreen'}`}
      onPointerMove={controls.onPointerMove}
      onPointerDown={controls.onPointerDown}
      onFocusCapture={controls.onFocusCapture}
      onScroll={controls.onScroll}
      aria-label={`Reader: ${title}`}
    >
      <div className="viewer-mobile-toolbar-toggle-row">
        <button type="button" className="btn viewer-mobile-toolbar-toggle" aria-expanded={mobileToolsOpen}
          aria-controls="pdf-reader-toolbars" onClick={() => setMobileToolsOpen((open) => !open)}>
          {mobileToolsOpen ? <PanelTopClose size={18} aria-hidden="true" /> : <PanelTopOpen size={18} aria-hidden="true" />}
          {mobileToolsOpen ? 'Close tools' : 'Tools'}
        </button>
      </div>
      <div id="pdf-reader-toolbars" className="viewer-toolbar" role="toolbar" aria-label="Document controls">
        <div className="viewer-control-group viewer-page-controls" role="group" aria-label="Page navigation">
          <button type="button" className="btn icon-btn" aria-label="Previous page" onClick={() => goTo(current - 1)} disabled={current <= 1}><ChevronLeft size={20} aria-hidden="true" /></button>
          <form onSubmit={(e) => { e.preventDefault(); goTo(Number(pageInput)); }} className="page-form">
            <label htmlFor="page-input" className="visually-hidden">Page number</label>
            <input id="page-input" inputMode="numeric" pattern="[0-9]*" value={pageInput} onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))} onBlur={() => goTo(Number(pageInput))} />
            <span aria-live="polite">of {total}</span>
          </form>
          <button type="button" className="btn icon-btn" aria-label="Next page" onClick={() => goTo(current + 1)} disabled={current >= total}><ChevronRight size={20} aria-hidden="true" /></button>
        </div>
        <div className="viewer-controls-right">
          <div className="viewer-control-group viewer-zoom-controls" role="group" aria-label="Zoom and fit">
            <button type="button" className="btn icon-btn" aria-label="Zoom out" onClick={() => { zoom(-1); triggerZoomPulse('out'); }} disabled={scale <= 0.25 + 0.001}><ZoomOut size={20} aria-hidden="true" /></button>
            <output className="zoom-label" aria-label="Zoom level">{Math.round(scale * 100)}%</output>
            <button type="button" className="btn icon-btn" aria-label="Zoom in" onClick={() => { zoom(+1); triggerZoomPulse('in'); }} disabled={scale >= 4 - 0.001}><ZoomIn size={20} aria-hidden="true" /></button>
            <button type="button" className="btn icon-btn" aria-label="Fit to width" aria-pressed={mode === 'width'} onClick={() => setMode('width')}><MoveHorizontal size={20} aria-hidden="true" /></button>
            <button type="button" className="btn icon-btn" aria-label="Fit to page" aria-pressed={mode === 'page'} onClick={() => setMode('page')}><Maximize2 size={20} aria-hidden="true" /></button>
          </div>
          <div className="viewer-control-group viewer-reading-controls" role="group" aria-label="Search and bookmarks">
            <button type="button" className="btn icon-btn" aria-label={searchOpen ? 'Close PDF search' : 'Search inside PDF'}
              aria-pressed={searchOpen} title="Search inside PDF" onClick={() => setSearchOpen((open) => !open)}><Search size={20} aria-hidden="true" /></button>
            <button type="button" className={`btn icon-btn${isCurrentBookmarked ? ' page-theme-active' : ''}`}
              aria-label={isCurrentBookmarked ? `Remove bookmark from page ${current}` : `Bookmark page ${current}`}
              aria-pressed={isCurrentBookmarked} title={isCurrentBookmarked ? 'Remove page bookmark' : 'Bookmark current page'}
              onClick={toggleCurrentBookmark}>{isCurrentBookmarked ? <BookmarkCheck size={20} aria-hidden="true" /> : <Bookmark size={20} aria-hidden="true" />}</button>
            <select className="bookmark-select" aria-label="Go to bookmarked page" value="" disabled={!bookmarks.length}
              onChange={(event) => { if (event.target.value) goTo(Number(event.target.value)); }}>
              <option value="">Bookmarks ({bookmarks.length})</option>
              {bookmarks.map((bookmark) => <option key={bookmark.page} value={bookmark.page}>
                Page {bookmark.page}{bookmark.label ? ` · ${bookmark.label}` : ''}
              </option>)}
            </select>
          </div>
          <div className="viewer-control-group viewer-appearance-controls" role="group" aria-label="Page appearance and viewer size">
            <div className="page-theme-control" role="group" aria-label="PDF page theme">
            <button type="button" className={`btn icon-btn${pageTheme === 'white' ? ' page-theme-active' : ''}`} aria-label="Use white page theme"
              aria-pressed={pageTheme === 'white'} title="White page theme" onClick={() => setPageTheme('white')}><Sun size={20} aria-hidden="true" /></button>
            <button type="button" className={`btn icon-btn${pageTheme === 'black' ? ' page-theme-active' : ''}`} aria-label="Use black page theme"
              aria-pressed={pageTheme === 'black'} title="Black page theme" onClick={() => setPageTheme('black')}><Moon size={20} aria-hidden="true" /></button>
            </div>
            <button
              type="button"
              className="btn icon-btn"
              aria-label={isMinimized ? 'Restore PDF viewer' : 'Minimize PDF viewer'}
              aria-pressed={isMinimized}
              title={isMinimized ? 'Restore viewer' : 'Minimize viewer'}
              onClick={() => setIsMinimized((value) => !value)}
            >
              {isMinimized ? <Maximize2 size={20} aria-hidden="true" /> : <Minimize2 size={20} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
      {searchOpen && <div className="pdf-search-panel">
        <form className="pdf-search-form" onSubmit={(event) => { event.preventDefault(); setSearchQuery(searchTerm.trim()); }}>
          <label className="visually-hidden" htmlFor="pdf-search-input">Search text in this PDF</label>
          <input id="pdf-search-input" type="search" maxLength={100} value={searchTerm} placeholder="Find text in this PDF" onChange={(event) => setSearchTerm(event.target.value)} />
          <button className="btn btn-primary btn-small" type="submit" disabled={!searchTerm.trim() || searching}>Find</button>
          {searchQuery && <button className="btn btn-small" type="button" onClick={() => { setSearchTerm(''); setSearchQuery(''); }}>Clear</button>}
        </form>
        <div className="pdf-search-output">
          {searching && <span role="status">Searching page {searchProgress.page} of {searchProgress.total}…</span>}
          {searchError && <span role="alert">{searchError}</span>}
          {!searching && !searchError && searchQuery && !searchTotal && <span role="status">
            {searchHasText ? `No matches for “${searchQuery}”.` : 'This PDF has no searchable text; it may be a scanned document.'}
          </span>}
          {!searching && searchTotal > 0 && <>
            <span role="status">Result {activeSearchIndex + 1} of {searchTotal}{searchTotal > searchMatches.length ? ` · showing first ${searchMatches.length}` : ''}</span>
            <div className="pdf-search-result-controls">
              <button type="button" className="btn btn-small" onClick={() => moveSearchResult(-1)} aria-label="Previous search result">Previous</button>
              <button type="button" className="btn btn-small" onClick={() => moveSearchResult(1)} aria-label="Next search result">Next</button>
            </div>
            <ol className="pdf-search-results">
              {searchMatches.slice(0, 20).map((match, index) => <li key={`${match.page}-${index}`}>
                <button type="button" className="pdf-search-result" aria-current={index === activeSearchIndex ? 'true' : undefined}
                  onClick={() => activateSearchResult(index)}><strong>Page {match.page}</strong><span>{match.snippet}</span></button>
              </li>)}
            </ol>
          </>}
        </div>
      </div>}
      {readingError && <p className="pdf-reader-error" role="status">{readingError}</p>}
      <AnnotationToolbar tool={tool} setTool={setTool} color={color} setColor={setColor} strokeWidth={strokeWidth} setStrokeWidth={setStrokeWidth}
        strokes={annotations.pages[current] ?? []} onUndo={() => annotations.savePage(current, (annotations.pages[current] ?? []).slice(0, -1))}
        onClear={() => annotations.savePage(current, [])} status={annotations.status} />
      <ZoomMagnifierOverlay trigger={zoomPulse} viewportRef={scroller} />
      {/* Context-menu blocking is a casual-copying deterrent only, not a security boundary. */}
      <div ref={scroller} className="viewer-scroll" tabIndex={0} onScroll={(event) => { onScroll(); controls.reveal(); }} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()} aria-label="Document pages. Use plus and minus to zoom, 0 to fit width.">
        <div className="pdf-pages">
          {Array.from({ length: total }, (_, i) => (
            <PdfPage key={i + 1} pdf={state.pdf} pageNumber={i + 1} scale={scale} outputDpr={outputDpr} base={state.base} root={scroller} registerEl={registerEl}
              annotations={annotations} tool={tool} color={color} strokeWidth={strokeWidth} savePage={annotations.savePage} pageTheme={pageTheme}
              searchMatches={searchMatches} activeSearchIndex={activeSearchIndex} />
          ))}
        </div>
      </div>
    </section>
  );
}
