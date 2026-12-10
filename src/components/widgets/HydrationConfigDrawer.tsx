/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S5 R5 V5 */
import React, { useEffect, useState } from 'react';
import { BottomSheetDrawer } from '../overlays/BottomSheetDrawer';
import type {
  DailyCareLog,
  PetProfile,
  WaterTrackingMode,
} from '../../services/carelinkStore';
import { apiClient, type WaterBowlAiResponse } from '../../services/apiClient';
import { compressImageFileToDataUrl } from '../../utils/imageResize';

export interface HydrationConfigDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedPet: PetProfile;
  careLog: DailyCareLog;
  onUpdateCareLog: (patch: Partial<DailyCareLog>) => void;
  onTriggerTap: () => void;
  onTriggerConfirm: () => void;
  onNotify: (msg: string, detail?: string) => void;
}

const BOWL_PRESETS = [
  { label: '淺碟 200ml', ml: 200 },
  { label: '標準碗 300ml', ml: 300 },
  { label: '大陶瓷碗 500ml', ml: 500 },
  { label: '飲水機 1500ml', ml: 1500 },
] as const;

const FILL_STEPS = [
  { pct: 75, label: '剩 3/4' },
  { pct: 50, label: '剩一半' },
  { pct: 25, label: '剩 1/4' },
  { pct: 0, label: '已見底' },
] as const;

export const HydrationConfigDrawer: React.FC<HydrationConfigDrawerProps> = ({
  open,
  onClose,
  selectedPet,
  careLog,
  onUpdateCareLog,
  onTriggerTap,
  onTriggerConfirm,
  onNotify,
}) => {
  const mode: WaterTrackingMode = careLog.water_mode || 'bowl';
  const bowlCapacity = careLog.bowl_capacity_ml ?? 300;
  const lastFillPct = careLog.bowl_last_fill_pct ?? 100;

  const [targetInput, setTargetInput] = useState<string>(String(careLog.water_target_ml));
  const [bowlCapInput, setBowlCapInput] = useState<string>(String(bowlCapacity));
  const [customMlInput, setCustomMlInput] = useState<string>(String(careLog.water_ml));
  const [aiPreviewUrl, setAiPreviewUrl] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<WaterBowlAiResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTargetInput(String(careLog.water_target_ml));
      setBowlCapInput(String(careLog.bowl_capacity_ml ?? 300));
      setCustomMlInput(String(careLog.water_ml));
    }
  }, [open, selectedPet.id, careLog.water_target_ml, careLog.bowl_capacity_ml, careLog.water_ml]);

  const recommendedWaterMl = Math.max(
    100,
    Math.round((careLog.weight_kg || selectedPet.weight_kg || 4.5) * 50)
  );

  const handleSwitchMode = (nextMode: WaterTrackingMode): void => {
    onTriggerTap();
    onUpdateCareLog({ water_mode: nextMode });
    onNotify(
      nextMode === 'bowl'
        ? '已切換為「一般容器版」（水碗容量估算＋AI 拍照）'
        : '已切換為「醫療精準版」（ml 精準加減與腎病追蹤）'
    );
  };

  const handleSaveTarget = (): void => {
    const parsed = Math.max(50, Math.min(3000, Math.round(Number(targetInput) || 220)));
    setTargetInput(String(parsed));
    onTriggerConfirm();
    onUpdateCareLog({ water_target_ml: parsed });
    onNotify(`已更新每日飲水目標為 ${parsed} ml`);
  };

  const handleSaveBowlCap = (mlVal: number): void => {
    const clamped = Math.max(50, Math.min(3000, Math.round(mlVal)));
    setBowlCapInput(String(clamped));
    onTriggerTap();
    onUpdateCareLog({ bowl_capacity_ml: clamped });
  };

  const handleRefillBowl = (): void => {
    onTriggerConfirm();
    onUpdateCareLog({ bowl_last_fill_pct: 100 });
    onNotify('已將水碗基準設為 100% 滿水', `下次拍攝或點選剩餘水位即可自動換算喝水量`);
  };

  const handleLogRemainingPct = (nextPct: number): void => {
    const deltaPct = Math.max(0, lastFillPct - nextPct);
    const drankMl = Math.round((bowlCapacity * deltaPct) / 100);
    const nextWater = Math.min(3000, careLog.water_ml + drankMl);
    onTriggerConfirm();
    onUpdateCareLog({
      water_ml: nextWater,
      bowl_last_fill_pct: nextPct,
    });
    setCustomMlInput(String(nextWater));
    onNotify(
      drankMl > 0
        ? `已由水碗水位換算飲水 +${drankMl} ml`
        : `已更新水碗目前水位為 ${nextPct}%`,
      `目前累計 ${nextWater} / ${careLog.water_target_ml} ml`
    );
  };

  const handleBowlPhotoScan = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAiError(null);
    setAiResult(null);
    setAiLoading(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 960, 0.82);
      setAiPreviewUrl(dataUrl);
      const res = await apiClient.analyzeWaterBowlWithAI({
        imageDataUrl: dataUrl,
        bowlCapacityMl: bowlCapacity,
        previousFillPct: lastFillPct,
        petId: selectedPet.id,
        petName: selectedPet.short_name || selectedPet.name,
        petWeightKg: careLog.weight_kg,
      });
      setAiResult(res);
      onTriggerConfirm();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 水位辨識失敗，請重新拍攝或手動點選水位');
    } finally {
      setAiLoading(false);
      e.target.value = '';
    }
  };

  const handleApplyAiBowlResult = (): void => {
    if (!aiResult) return;
    const drank = Math.max(0, aiResult.estimated_drank_ml);
    const nextWater = Math.min(3000, careLog.water_ml + drank);
    onTriggerConfirm();
    onUpdateCareLog({
      water_ml: nextWater,
      bowl_last_fill_pct: aiResult.estimated_fill_pct,
    });
    setCustomMlInput(String(nextWater));
    onNotify(
      drank > 0 ? `已套用 AI 水碗估算 +${drank} ml` : `已更新水碗基準水位 ${aiResult.estimated_fill_pct}%`,
      `今日累計 ${nextWater} / ${careLog.water_target_ml} ml`
    );
    onClose();
  };

  return (
    <BottomSheetDrawer
      open={open}
      onClose={onClose}
      title="飲水模式與目標設定"
      subtitle="自由切換「一般容器／拍照 AI」或「生病精準 ml」，並自訂每日飲水目標"
    >
      <div className="ledger-list">
        {/* 1. Dual Mode Switch */}
        <div className="stitch-subbox">
          <strong style={{ fontSize: '12.5px' }}>選擇飲水紀錄版本</strong>
          <div className="split-grid-2" style={{ marginTop: '6px' }}>
            <button
              type="button"
              className={mode === 'bowl' ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
              onClick={() => handleSwitchMode('bowl')}
            >
              一般容器 / AI 拍照版
            </button>
            <button
              type="button"
              className={mode === 'clinical' ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
              onClick={() => handleSwitchMode('clinical')}
            >
              醫療精準版 (ml)
            </button>
          </div>
          <p className="brand-subtitle" style={{ marginTop: '4px' }}>
            {mode === 'bowl'
              ? '適合一般日常飼主：設定水碗容量後，用拍照或水位比例自動換算喝了多少 ml。'
              : '適合腎病或生病照護：精準加減每次 ml 數並連動皮下輸液記錄。'}
          </p>
        </div>

        {/* 2. Customizable Daily Water Target */}
        <div className="stitch-subbox">
          <div className="stitch-pet-row">
            <strong style={{ fontSize: '12.5px' }}>自訂每日飲水目標 (ml)</strong>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setTargetInput(String(recommendedWaterMl));
                onUpdateCareLog({ water_target_ml: recommendedWaterMl });
                onTriggerTap();
                onNotify(`已套用體重建議目標 ${recommendedWaterMl} ml`);
              }}
            >
              依體重建議 {recommendedWaterMl}ml
            </button>
          </div>
          <div className="inline-input-row" style={{ marginTop: '6px' }}>
            <input
              type="number"
              min={50}
              max={3000}
              step={10}
              className="input-field mono-val"
              aria-label="每日飲水目標 ml"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
            />
            <button type="button" className="btn btn--primary btn--sm" onClick={handleSaveTarget}>
              儲存目標
            </button>
          </div>
        </div>

        {/* 3. Mode-Specific Controls */}
        {mode === 'bowl' ? (
          <>
            <div className="stitch-subbox">
              <div className="stitch-pet-row">
                <strong style={{ fontSize: '12.5px' }}>水碗滿水容量設定</strong>
                <span className="status-chip status-chip--water mono-val">
                  目前基準水位 {lastFillPct}%
                </span>
              </div>
              <div className="preset-chip-row">
                {BOWL_PRESETS.map((p) => (
                  <button
                    key={p.ml}
                    type="button"
                    className={bowlCapacity === p.ml ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
                    onClick={() => handleSaveBowlCap(p.ml)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="inline-input-row" style={{ marginTop: '6px' }}>
                <input
                  type="number"
                  min={50}
                  max={3000}
                  step={10}
                  className="input-field mono-val"
                  aria-label="自訂水碗容量 ml"
                  value={bowlCapInput}
                  onChange={(e) => setBowlCapInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => handleSaveBowlCap(Number(bowlCapInput) || 300)}
                >
                  設定容量
                </button>
                <button type="button" className="btn btn--sm" onClick={handleRefillBowl}>
                  倒滿 100%
                </button>
              </div>
            </div>

            {/* AI Water Bowl Photo Estimation */}
            <div className="stitch-subbox">
              <strong style={{ fontSize: '12.5px' }}>拍水碗 AI 自動判斷剩餘水量</strong>
              <p className="brand-subtitle">
                從斜上方 45 度拍攝目前水碗，AI 依設定容量 ({bowlCapacity}ml) 自動估算剩餘水位與喝掉的 ml 數
              </p>
              <label className="btn btn--primary" style={{ cursor: 'pointer', marginTop: '6px' }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
                <span>{aiLoading ? 'AI 正在估算水碗水位...' : '拍攝 / 上傳水碗照片 AI 偵測'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  disabled={aiLoading}
                  onChange={(e) => void handleBowlPhotoScan(e)}
                />
              </label>

              {aiError && <p className="emergency-finder__warn">{aiError}</p>}

              {aiPreviewUrl && aiResult && (
                <div className="ai-result-card">
                  <div className="ai-result-card__head">
                    <img
                      src={aiPreviewUrl}
                      alt="水碗 AI 偵測預覽"
                      className="ai-result-card__thumb"
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="stitch-pet-row">
                        <strong>估算剩餘 {aiResult.estimated_fill_pct}%</strong>
                        <span className="status-chip status-chip--water mono-val">
                          +{aiResult.estimated_drank_ml} ml
                        </span>
                      </div>
                      <p className="brand-subtitle mono-val">
                        剩約 {aiResult.estimated_remaining_ml} / {aiResult.bowl_capacity_ml} ml ‧{' '}
                        水質：
                        {aiResult.water_clarity === 'clean'
                          ? '清澈'
                          : aiResult.water_clarity === 'cloudy'
                          ? '略混濁建議換水'
                          : aiResult.water_clarity === 'debris'
                          ? '有雜質建議清洗'
                          : '待確認'}
                      </p>
                    </div>
                  </div>
                  <p className="brand-subtitle">{aiResult.ai_summary}</p>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={handleApplyAiBowlResult}
                  >
                    套用估算結果 (+{aiResult.estimated_drank_ml} ml)
                  </button>
                </div>
              )}

              {/* Quick manual visual water-level shortcuts */}
              <div style={{ marginTop: '8px' }}>
                <span className="brand-subtitle">或直接點選目前水碗剩餘水位：</span>
                <div className="preset-chip-row" style={{ marginTop: '4px' }}>
                  {FILL_STEPS.map((step) => (
                    <button
                      key={step.pct}
                      type="button"
                      className="btn btn--sm"
                      onClick={() => handleLogRemainingPct(step.pct)}
                    >
                      {step.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="stitch-subbox">
            <strong style={{ fontSize: '12.5px' }}>醫療精準 ml 調整</strong>
            <div className="preset-chip-row" style={{ marginTop: '6px' }}>
              {[-20, 20, 50, 100].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  className="btn btn--sm mono-val"
                  onClick={() => {
                    const next = Math.max(0, Math.min(3000, careLog.water_ml + delta));
                    setCustomMlInput(String(next));
                    onTriggerTap();
                    onUpdateCareLog({ water_ml: next });
                  }}
                >
                  {delta > 0 ? `+${delta}ml` : `${delta}ml`}
                </button>
              ))}
            </div>
            <div className="inline-input-row" style={{ marginTop: '8px' }}>
              <input
                type="number"
                min={0}
                max={3000}
                step={5}
                className="input-field mono-val"
                aria-label="今日累計飲水量 ml"
                value={customMlInput}
                onChange={(e) => setCustomMlInput(e.target.value)}
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  const next = Math.max(0, Math.min(3000, Math.round(Number(customMlInput) || 0)));
                  onTriggerConfirm();
                  onUpdateCareLog({ water_ml: next });
                  onNotify(`已將今日飲水調整為 ${next} ml`);
                }}
              >
                直接套用 ml
              </button>
            </div>
          </div>
        )}
      </div>
    </BottomSheetDrawer>
  );
};
