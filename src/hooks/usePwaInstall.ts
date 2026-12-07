/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import { useCallback, useEffect, useMemo, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export type PwaInstallOutcome = 'accepted' | 'dismissed' | 'ios-guide' | 'unavailable';

export interface PwaInstallState {
  canInstall: boolean;
  isStandalone: boolean;
  isIosSafari: boolean;
  promptInstall: () => Promise<PwaInstallOutcome>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as { standalone?: boolean }).standalone)
  );
}

function detectIosSafari(standalone: boolean): boolean {
  if (typeof navigator === 'undefined' || standalone) return false;
  const ua = navigator.userAgent || '';
  const isIos = /iphone|ipad|ipod/i.test(ua);
  const isSafari = /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);
  return isIos && isSafari;
}

export function usePwaInstall(): PwaInstallState {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => detectStandalone());

  const isIosSafari = useMemo(() => detectIosSafari(isStandalone), [isStandalone]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const syncStandalone = (): void => setIsStandalone(detectStandalone());

    const handleBeforeInstall = (event: Event): void => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleInstalled = (): void => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    mq.addEventListener?.('change', syncStandalone);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
      mq.removeEventListener?.('change', syncStandalone);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<PwaInstallOutcome> => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      return choice.outcome;
    }
    if (isIosSafari) {
      return 'ios-guide';
    }
    return 'unavailable';
  }, [deferredPrompt, isIosSafari]);

  return {
    canInstall: deferredPrompt !== null,
    isStandalone,
    isIosSafari,
    promptInstall,
  };
}
