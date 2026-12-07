/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import { useEffect, useRef, useState } from 'react';

export interface UseSwipeTabsOptions {
  routes: readonly string[];
  currentIndex: number;
  enabled: boolean;
  onNavigate: (nextRoute: string, direction: 'left' | 'right') => void;
}

function hasHorizontalScrollAncestor(el: HTMLElement | null, boundary: HTMLElement | null): boolean {
  let node = el;
  while (node && node !== boundary) {
    if (node.scrollWidth > node.clientWidth + 6) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

export function useSwipeTabs(
  viewportRef: React.RefObject<HTMLElement | null>,
  { routes, currentIndex, enabled, onNavigate }: UseSwipeTabsOptions
): { dragOffsetX: number; isSwiping: boolean } {
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);

  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  const stateRef = useRef({
    active: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    axis: null as 'x' | 'y' | null,
    lastDx: 0,
  });

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !enabled || currentIndex < 0) {
      setDragOffsetX(0);
      setIsSwiping(false);
      return;
    }

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'canvas, .fgs-canvas-stage, .fgs-darkroom-stage, .canvas-stage, input, textarea, select, [role="slider"], [data-no-swipe="true"], .sheet-backdrop'
        ) ||
        hasHorizontalScrollAncestor(target, el)
      ) {
        stateRef.current.active = false;
        return;
      }
      const touch = e.touches[0];
      stateRef.current = {
        active: true,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: performance.now(),
        axis: null,
        lastDx: 0,
      };
    };

    const onTouchMove = (e: TouchEvent): void => {
      const st = stateRef.current;
      if (!st.active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - st.startX;
      const dy = touch.clientY - st.startY;

      if (!st.axis) {
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
          st.axis = 'y';
          st.active = false;
          setIsSwiping(false);
          setDragOffsetX(0);
          return;
        }
        if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          st.axis = 'x';
          setIsSwiping(true);
        }
      }

      if (st.axis === 'x') {
        st.lastDx = dx;
        const atEdge =
          (dx > 0 && currentIndex === 0) ||
          (dx < 0 && currentIndex === routes.length - 1);
        const damped = dx * (atEdge ? 0.18 : 0.42);
        setDragOffsetX(Math.max(-56, Math.min(56, damped)));
      }
    };

    const finish = (): void => {
      const st = stateRef.current;
      if (!st.active) {
        setDragOffsetX(0);
        setIsSwiping(false);
        return;
      }
      const dx = st.lastDx;
      const dt = Math.max(1, performance.now() - st.startTime);
      const velocity = Math.abs(dx) / dt;
      const axis = st.axis;

      st.active = false;
      st.axis = null;
      st.lastDx = 0;
      setDragOffsetX(0);
      setIsSwiping(false);

      if (axis !== 'x') return;
      if (Math.abs(dx) > 58 || (Math.abs(dx) > 36 && velocity > 0.35)) {
        if (dx < 0 && currentIndex < routes.length - 1) {
          onNavigateRef.current(routes[currentIndex + 1], 'left');
        } else if (dx > 0 && currentIndex > 0) {
          onNavigateRef.current(routes[currentIndex - 1], 'right');
        }
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', finish, { passive: true });
    el.addEventListener('touchcancel', finish, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finish);
      el.removeEventListener('touchcancel', finish);
    };
  }, [viewportRef, enabled, currentIndex, routes]);

  return { dragOffsetX, isSwiping };
}
