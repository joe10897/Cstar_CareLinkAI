/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V4 */
import React, { useEffect, useRef, useState } from 'react';

export interface SystemSnackbarProps {
  message: string | null;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}

export const SystemSnackbar: React.FC<SystemSnackbarProps> = ({
  message,
  detail,
  actionLabel,
  onAction,
  onDismiss,
}) => {
  const [paused, setPaused] = useState(false);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!message || paused) return;
    const timer = window.setTimeout(() => {
      onDismissRef.current();
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [message, detail, paused]);

  if (!message) return null;

  return (
    <div
      className="snackbar-float"
      role="status"
      aria-live="polite"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        setPaused(true);
        if (e.touches.length === 1) {
          touchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }
      }}
      onTouchEnd={(e) => {
        setPaused(false);
        const start = touchRef.current;
        touchRef.current = null;
        if (!start || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - start.x;
        const dy = e.changedTouches[0].clientY - start.y;
        if (Math.abs(dx) > 44 || dy < -30 || dy > 36) {
          onDismiss();
        }
      }}
    >
      <div className="snackbar-float__content">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path d="M20 6L9 17l-5-5" />
        </svg>
        <div>
          <div className="snackbar-float__title">{message}</div>
          {detail && <div className="snackbar-float__detail">{detail}</div>}
        </div>
      </div>
      <div className="pet-pill-group">
        {actionLabel && onAction && (
          <button type="button" className="snackbar-float__btn" onClick={onAction}>
            {actionLabel}
          </button>
        )}
        <button type="button" className="snackbar-float__btn" onClick={onDismiss}>
          關閉
        </button>
      </div>
    </div>
  );
};
