/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import { useEffect, useRef, useState } from 'react';

const openSheetStack: symbol[] = [];

export function useSwipeSheet(
  open: boolean,
  onClose: () => void,
  panelRef: React.RefObject<HTMLElement | null>,
  dismissible = true
): { dragY: number; isDragging: boolean } {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setIsDragging(false);
      return;
    }

    const layerToken = Symbol('sheet-layer');
    openSheetStack.push(layerToken);
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent): void => {
      if (!dismissible) return;
      if (e.key === 'Escape' && openSheetStack[openSheetStack.length - 1] === layerToken) {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      const idx = openSheetStack.lastIndexOf(layerToken);
      if (idx >= 0) openSheetStack.splice(idx, 1);
      if (openSheetStack.length === 0) {
        document.body.style.overflow = '';
      }
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, dismissible]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel || !dismissible) return;

    let startY = 0;
    let startTime = 0;
    let tracking = false;
    let lastDy = 0;

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return;
      if (panel.scrollTop > 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select')) return;
      tracking = true;
      startY = e.touches[0].clientY;
      startTime = performance.now();
      lastDy = 0;
    };

    const onTouchMove = (e: TouchEvent): void => {
      if (!tracking || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0) {
        if (lastDy > 0) {
          lastDy = 0;
          setDragY(0);
        }
        return;
      }
      if (dy > 8) {
        setIsDragging(true);
        lastDy = dy;
        setDragY(Math.min(360, dy));
      }
    };

    const onTouchEnd = (): void => {
      if (!tracking) return;
      const dy = lastDy;
      const dt = Math.max(1, performance.now() - startTime);
      const velocity = dy / dt;
      tracking = false;
      setIsDragging(false);
      setDragY(0);
      if (dy > 80 || (dy > 40 && velocity > 0.4)) {
        onCloseRef.current();
      }
    };

    panel.addEventListener('touchstart', onTouchStart, { passive: true });
    panel.addEventListener('touchmove', onTouchMove, { passive: true });
    panel.addEventListener('touchend', onTouchEnd, { passive: true });
    panel.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      panel.removeEventListener('touchstart', onTouchStart);
      panel.removeEventListener('touchmove', onTouchMove);
      panel.removeEventListener('touchend', onTouchEnd);
      panel.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [open, panelRef, dismissible]);

  return { dragY, isDragging };
}
