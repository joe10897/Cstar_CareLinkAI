/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V4 */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useSwipeSheet } from '../../hooks/useSwipeSheet';

export interface BottomSheetDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const BottomSheetDrawer: React.FC<BottomSheetDrawerProps> = ({
  open,
  title,
  subtitle,
  onClose,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const { dragY, isDragging } = useSwipeSheet(open, onClose, panelRef);

  useEffect(() => {
    if (!open || !panelRef.current) return;
    panelRef.current.scrollTop = 0;
  }, [open]);

  if (!open) return null;

  const backdropStyle =
    dragY > 0
      ? { backgroundColor: `rgba(24, 24, 27, ${Math.max(0.08, 0.48 * (1 - dragY / 360))})` }
      : undefined;

  const panelStyle =
    dragY > 0 || isDragging
      ? { transform: `translate3d(0, ${dragY}px, 0)`, transition: 'none' }
      : undefined;

  const content = (
    <div
      className="sheet-backdrop"
      style={backdropStyle}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={panelRef} className="sheet-panel" style={panelStyle}>
        <div className="sheet-handle" aria-hidden="true" />
        <div className="section-header">
          <div>
            <h3>{title}</h3>
            {subtitle && <p className="brand-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="btn" onClick={onClose}>
            收合抽屜
          </button>
        </div>
        <div>{children}</div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
