/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V5 */
import React, { useEffect, useRef, useState } from 'react';

/**
 * Smoothly interpolates a numeric readout using requestAnimationFrame ease-out.
 * Falls back to immediate updates when prefers-reduced-motion is active.
 */
export function useAnimatedNumber(target: number, durationMs = 460): number {
  const [display, setDisplay] = useState<number>(target);
  const currentRef = useRef<number>(target);

  useEffect(() => {
    const startVal = currentRef.current;
    if (startVal === target) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || durationMs <= 0) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextVal = Math.round(startVal + (target - startVal) * eased);
      currentRef.current = nextVal;
      setDisplay(nextVal);
      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = target;
        setDisplay(target);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [target, durationMs]);

  return display;
}

export interface HydrationMeterBarProps {
  waterMl: number;
  targetMl: number;
  resetKey?: string;
  variant?: 'light' | 'dark';
  compact?: boolean;
  showScale?: boolean;
  ariaLabel?: string;
}

/**
 * Liquid hydration progress bar with spring width transition, flowing wave/bubbles,
 * interactive +ml surge splash badge, and goal-completion emerald shift.
 */
export const HydrationMeterBar: React.FC<HydrationMeterBarProps> = ({
  waterMl,
  targetMl,
  resetKey,
  variant = 'light',
  compact = false,
  showScale = true,
  ariaLabel,
}) => {
  const safeTarget = Math.max(1, targetMl);
  const pct = Math.min(100, Math.round((waterMl / safeTarget) * 100));
  const animatedPct = useAnimatedNumber(pct, 480);
  const isGoalMet = waterMl >= safeTarget;

  const prevWaterRef = useRef<number>(waterMl);
  const prevResetKeyRef = useRef<string | undefined>(resetKey);
  const [deltaSplash, setDeltaSplash] = useState<{ amount: number; key: number } | null>(null);
  const [surgeKey, setSurgeKey] = useState<number>(0);

  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      prevWaterRef.current = waterMl;
      setDeltaSplash(null);
      return;
    }
    const prev = prevWaterRef.current;
    if (waterMl !== prev) {
      prevWaterRef.current = waterMl;
      if (waterMl > prev) {
        const nextKey = Date.now() + Math.random();
        setSurgeKey(nextKey);
        setDeltaSplash({ amount: waterMl - prev, key: nextKey });
      }
    }
  }, [waterMl, resetKey]);

  useEffect(() => {
    if (!deltaSplash) return;
    const timer = window.setTimeout(() => {
      setDeltaSplash(null);
    }, 950);
    return () => window.clearTimeout(timer);
  }, [deltaSplash]);

  const rootClass = [
    'hydration-meter',
    variant === 'dark' ? 'hydration-meter--dark' : 'hydration-meter--light',
    compact ? 'hydration-meter--compact' : '',
    isGoalMet ? 'is-goal-met' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={rootClass}>
      {deltaSplash && (
        <span
          key={deltaSplash.key}
          className="hydration-meter__delta mono-val"
          aria-hidden="true"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
          </svg>
          +{deltaSplash.amount} ml
        </span>
      )}

      <div
        className="hydration-meter__track"
        role="progressbar"
        aria-valuenow={waterMl}
        aria-valuemin={0}
        aria-valuemax={safeTarget}
        aria-label={ariaLabel || `今日飲水進度 ${pct}%`}
      >
        <div
          className={`hydration-meter__fill ${pct > 0 ? 'has-water' : ''}`}
          style={{ width: `${pct}%` }}
        >
          {pct > 0 && (
            <>
              <span className="hydration-meter__wave" aria-hidden="true" />
              <span className="hydration-meter__bubbles" aria-hidden="true" />
              {surgeKey > 0 && (
                <span key={surgeKey} className="hydration-meter__surge" aria-hidden="true" />
              )}
              <span className="hydration-meter__meniscus" aria-hidden="true" />
            </>
          )}
        </div>
      </div>

      {showScale && (
        <div className="stitch-scale-row hydration-meter__scale mono-val">
          <span>0</span>
          <span className={isGoalMet ? 'hydration-meter__pct is-goal-met' : 'hydration-meter__pct'}>
            {isGoalMet ? `✓ ${animatedPct}% 達標` : `${animatedPct}%`}
          </span>
          <span>目標 {safeTarget}ml</span>
        </div>
      )}
    </div>
  );
};
