import { useCallback, useEffect, useRef, useState } from 'react';

const HIDE_DELAY = 2600;

export function useAutoHideControls() {
  const [visible, setVisible] = useState(true);
  const timer = useRef(null);

  const reveal = useCallback(() => {
    setVisible(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setVisible(false), HIDE_DELAY);
  }, []);

  useEffect(() => {
    reveal();
    return () => clearTimeout(timer.current);
  }, [reveal]);

  return {
    className: visible ? 'viewer viewer--controls-visible' : 'viewer viewer--controls-hidden',
    onPointerMove: reveal,
    onPointerDown: reveal,
    onFocusCapture: reveal,
    onScroll: reveal,
    reveal,
  };
}
