/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import type { DailyCareLog, PetProfile } from '../services/carelinkStore';

export interface DesktopWidgetPayload {
  petName: string;
  conditionLabel: string;
  waterMl: number;
  waterTargetMl: number;
  waterPct: number;
  fgsScore: number;
  fgsStatusText: string;
  updatedAt: string;
}

export function buildWidgetPayload(
  pet: PetProfile,
  careLog: DailyCareLog,
  latestFgsScore: number
): DesktopWidgetPayload {
  const waterPct = Math.min(
    100,
    Math.round((careLog.water_ml / Math.max(1, careLog.water_target_ml)) * 100)
  );
  const fgsStatusText =
    latestFgsScore >= 4
      ? `${latestFgsScore}/10 疼痛紅燈警示`
      : latestFgsScore >= 2
      ? `${latestFgsScore}/10 微幅緊繃觀察`
      : `${latestFgsScore}/10 無疼痛徵兆`;

  return {
    petName: pet.name,
    conditionLabel: `${pet.breed} · ${pet.chronic_conditions[0] || 'IRIS 照護基線'}`,
    waterMl: careLog.water_ml,
    waterTargetMl: careLog.water_target_ml,
    waterPct,
    fgsScore: latestFgsScore,
    fgsStatusText,
    updatedAt: new Date().toISOString(),
  };
}

export function syncDesktopWidgetState(
  pet: PetProfile,
  careLog: DailyCareLog,
  latestFgsScore: number
): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const payload = buildWidgetPayload(pet, careLog, latestFgsScore);
  const msg = { type: 'SYNC_WIDGET_STATE', payload };
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage(msg);
    return;
  }
  void navigator.serviceWorker.ready
    .then((reg) => {
      reg.active?.postMessage(msg);
    })
    .catch(() => undefined);
}
