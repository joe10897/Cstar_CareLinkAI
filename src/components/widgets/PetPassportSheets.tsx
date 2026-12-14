/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import React, { useEffect, useRef, useState } from 'react';
import { BottomSheetDrawer } from '../overlays/BottomSheetDrawer';
import {
  createEmptyPassport,
  QUALITY_REASON_LABELS,
  REGION_RANGE_PRESETS,
  shouldExcludeByDefault,
  TRAIT_REGION_LABELS,
  TRAIT_STATUS_META,
  type FgsQualityGate,
  type PetFeaturePassport,
  type PetIndividualTrait,
  type TraitNormalRange,
  type TraitRegion,
  type TraitStatus,
} from '../../types/petPassport';
import { apiClient } from '../../services/apiClient';
import { useR2Upload } from '../../hooks/useR2Upload';
import type { PetProfile } from '../../services/carelinkStore';

const REGION_LABEL_EXAMPLES: Record<TraitRegion, string[]> = {
  whisker: ['鬍鬚天生較長且自然向下微彎', '雙側鬍鬚微不對稱伸展'],
  ear: ['左右耳形微幅差異', '單側耳尖微缺角剪耳', '長毛遮蓋耳根邊緣'],
  eye: ['平靜休憩時眼裂微半瞇', '右眼天生較小但不紅腫'],
  nose_muzzle: ['鼻頭固定黑色色塊', '口鼻花紋左右天生不對稱'],
  coat_skin: ['舊傷癒合後局部無毛皮膚', '兩頰長飾毛自然垂落'],
  other: ['日常穩定個體外觀差異'],
};

/* ===================================================================
   Layer 3 — Trait Dynamic Normal Range Micro-Sheet
   =================================================================== */

export interface TraitRangeSheetProps {
  open: boolean;
  region: TraitRegion;
  traitLabel: string;
  initialRange: TraitNormalRange;
  onClose: () => void;
  onSaveRange: (range: TraitNormalRange) => void;
  onTriggerTap?: () => void;
}

export const TraitRangeSheet: React.FC<TraitRangeSheetProps> = ({
  open,
  region,
  traitLabel,
  initialRange,
  onClose,
  onSaveRange,
  onTriggerTap,
}) => {
  const [relaxed, setRelaxed] = useState(initialRange.relaxed || '');
  const [alertOrEating, setAlertOrEating] = useState(initialRange.alertOrEating || '');
  const [symmetryNote, setSymmetryNote] = useState(initialRange.symmetryNote || '');
  const [contextNote, setContextNote] = useState(initialRange.contextNote || '');

  useEffect(() => {
    if (!open) return;
    setRelaxed(initialRange.relaxed || '');
    setAlertOrEating(initialRange.alertOrEating || '');
    setSymmetryNote(initialRange.symmetryNote || '');
    setContextNote(initialRange.contextNote || '');
  }, [open, initialRange]);

  const presets = REGION_RANGE_PRESETS[region] || REGION_RANGE_PRESETS.other;

  const handleConfirm = (e: React.FormEvent): void => {
    e.preventDefault();
    onTriggerTap?.();
    onSaveRange({
      relaxed: relaxed.trim() || presets.relaxedOptions[0] || '日常放鬆呈現穩定自然外觀',
      alertOrEating: alertOrEating.trim() || undefined,
      symmetryNote: symmetryNote.trim() || undefined,
      contextNote: contextNote.trim() || undefined,
    });
    onClose();
  };

  return (
    <BottomSheetDrawer
      open={open}
      layer={3}
      title="設定個體正常動態範圍"
      subtitle={`${TRAIT_REGION_LABELS[region]} · ${traitLabel || '個體特徵'}（不是死記單張照片）`}
      closeLabel="返回上層"
      onClose={onClose}
    >
      <form onSubmit={handleConfirm} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div className="stitch-subbox">
          <strong style={{ fontSize: '13px' }}>1. 放鬆／舒服時的自然表現 *</strong>
          <div className="fgs-legend-scroll">
            {presets.relaxedOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={relaxed === opt ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
                onClick={() => {
                  onTriggerTap?.();
                  setRelaxed(opt);
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="input-field"
            value={relaxed}
            onChange={(e) => setRelaxed(e.target.value)}
            placeholder="例如：平時鬍鬚自然向下彎曲約 15 度"
          />
        </div>

        <div className="stitch-subbox">
          <strong style={{ fontSize: '13px' }}>2. 警覺、進食或專注時的變化</strong>
          <div className="fgs-legend-scroll">
            {presets.alertOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={alertOrEating === opt ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
                onClick={() => {
                  onTriggerTap?.();
                  setAlertOrEating(opt);
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="input-field"
            value={alertOrEating}
            onChange={(e) => setAlertOrEating(e.target.value)}
            placeholder="例如：吃罐頭或聞氣味時會稍微向前聚攏"
          />
        </div>

        <div className="stitch-subbox">
          <strong style={{ fontSize: '13px' }}>3. 左右對稱度與不同頭角外觀</strong>
          <div className="fgs-legend-scroll">
            {presets.symmetryOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={symmetryNote === opt ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
                onClick={() => {
                  onTriggerTap?.();
                  setSymmetryNote(opt);
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="input-field"
            value={symmetryNote}
            onChange={(e) => setSymmetryNote(e.target.value)}
            placeholder="例如：側偏頭時左右鬍鬚視覺長度會有差異"
          />
        </div>

        <div className="stitch-subbox">
          <strong style={{ fontSize: '13px' }}>4. 環境光線或不同照護者差異（選填）</strong>
          <div className="fgs-legend-scroll">
            {presets.contextOptions.map((opt) => (
              <button
                key={opt}
                type="button"
                className={contextNote === opt ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
                onClick={() => {
                  onTriggerTap?.();
                  setContextNote(opt);
                }}
              >
                {opt}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="input-field"
            value={contextNote}
            onChange={(e) => setContextNote(e.target.value)}
            placeholder="例如：陌生人來訪時雙耳較常機警前轉"
          />
        </div>

        <button type="submit" className="btn btn--primary btn--lg">
          確認正常範圍並返回
        </button>
      </form>
    </BottomSheetDrawer>
  );
};

/* ===================================================================
   Layer 2 — Individual Trait Editor Sheet (Status + Evidence + Trigger L3)
   =================================================================== */

export interface TraitEditorSheetProps {
  open: boolean;
  petId: string;
  initialTrait: PetIndividualTrait | null;
  onClose: () => void;
  onApplyTrait: (trait: PetIndividualTrait) => void;
  onDeleteTrait?: (traitId: string) => void;
  onTriggerTap?: () => void;
  onNotify?: (msg: string, detail?: string) => void;
}

export const TraitEditorSheet: React.FC<TraitEditorSheetProps> = ({
  open,
  petId,
  initialTrait,
  onClose,
  onApplyTrait,
  onDeleteTrait,
  onTriggerTap,
  onNotify,
}) => {
  const { isUploading, uploadImageToR2 } = useR2Upload();
  const [region, setRegion] = useState<TraitRegion>('whisker');
  const [label, setLabel] = useState('');
  const [status, setStatus] = useState<TraitStatus>('congenital');
  const [excludeFromPainScore, setExcludeFromPainScore] = useState(true);
  const [vetClearedNote, setVetClearedNote] = useState('');
  const [evidenceImageUrl, setEvidenceImageUrl] = useState('');
  const [normalRange, setNormalRange] = useState<TraitNormalRange>({
    relaxed: REGION_RANGE_PRESETS.whisker.relaxedOptions[0],
  });
  const [rangeSheetOpen, setRangeSheetOpen] = useState(false);

  useEffect(() => {
    if (!open) {
      setRangeSheetOpen(false);
      return;
    }
    if (initialTrait) {
      setRegion(initialTrait.region);
      setLabel(initialTrait.label);
      setStatus(initialTrait.status);
      setExcludeFromPainScore(initialTrait.excludeFromPainScore);
      setVetClearedNote(initialTrait.vetClearedNote || '');
      setEvidenceImageUrl(initialTrait.evidenceImageUrl || '');
      setNormalRange(initialTrait.normalRange || { relaxed: '' });
    } else {
      setRegion('whisker');
      setLabel('');
      setStatus('congenital');
      setExcludeFromPainScore(true);
      setVetClearedNote('');
      setEvidenceImageUrl('');
      setNormalRange({ relaxed: REGION_RANGE_PRESETS.whisker.relaxedOptions[0] });
    }
  }, [open, initialTrait]);

  const handleStatusChange = (nextStatus: TraitStatus): void => {
    onTriggerTap?.();
    setStatus(nextStatus);
    setExcludeFromPainScore(shouldExcludeByDefault(nextStatus));
  };

  const handleUploadEvidence = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await uploadImageToR2(file, 'pet-passport', petId);
      setEvidenceImageUrl(uploaded.publicUrl || uploaded.dataUrl);
      onNotify?.('已上傳特徵佐證照', '將隨個體特徵護照保存');
    } catch {
      onNotify?.('佐證照片上傳失敗', '請選擇清晰 JPG 或 PNG 圖片');
    }
  };

  const handleSaveTrait = (e: React.FormEvent): void => {
    e.preventDefault();
    const cleanLabel = label.trim() || REGION_LABEL_EXAMPLES[region][0] || '個體穩定外觀特徵';
    onTriggerTap?.();
    onApplyTrait({
      id: initialTrait?.id || `trait-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      region,
      label: cleanLabel,
      status,
      excludeFromPainScore,
      normalRange: {
        relaxed: normalRange.relaxed.trim() || REGION_RANGE_PRESETS[region].relaxedOptions[0],
        alertOrEating: normalRange.alertOrEating?.trim() || undefined,
        symmetryNote: normalRange.symmetryNote?.trim() || undefined,
        contextNote: normalRange.contextNote?.trim() || undefined,
      },
      vetClearedNote: vetClearedNote.trim() || undefined,
      evidenceImageUrl: evidenceImageUrl || undefined,
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <>
      <BottomSheetDrawer
        open={open}
        layer={2}
        title={initialTrait?.id ? '編輯個體特徵與狀態' : '新增個體外觀特徵'}
        subtitle="區分天生／穩定／獸醫確認與未確認變化"
        closeLabel="取消"
        onClose={onClose}
      >
        <form onSubmit={handleSaveTrait} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Region Selector */}
          <div className="stitch-subbox">
            <strong style={{ fontSize: '13px' }}>1. 特徵部位</strong>
            <div className="fgs-legend-scroll">
              {(Object.keys(TRAIT_REGION_LABELS) as TraitRegion[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={region === r ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
                  onClick={() => {
                    onTriggerTap?.();
                    setRegion(r);
                    if (!initialTrait && !normalRange.relaxed) {
                      setNormalRange({ relaxed: REGION_RANGE_PRESETS[r].relaxedOptions[0] });
                    }
                  }}
                >
                  {TRAIT_REGION_LABELS[r]}
                </button>
              ))}
            </div>
          </div>

          {/* Label Input + Quick Fill Examples */}
          <div className="stitch-subbox">
            <strong style={{ fontSize: '13px' }}>2. 特徵描述（讓 AI 記得這個特徵）*</strong>
            <input
              type="text"
              required
              className="input-field"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：鬍鬚天生較長且自然向下彎曲"
            />
            <div className="fgs-legend-scroll">
              {REGION_LABEL_EXAMPLES[region].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    onTriggerTap?.();
                    setLabel(ex);
                  }}
                >
                  ＋ {ex}
                </button>
              ))}
            </div>
          </div>

          {/* 4 Lifecycle Status Options */}
          <div className="stitch-subbox">
            <strong style={{ fontSize: '13px' }}>3. 特徵狀態分類</strong>
            <div className="trait-status-grid">
              {(Object.keys(TRAIT_STATUS_META) as TraitStatus[]).map((key) => {
                const meta = TRAIT_STATUS_META[key];
                const selected = status === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={selected ? 'trait-status-btn is-selected' : 'trait-status-btn'}
                    onClick={() => handleStatusChange(key)}
                  >
                    <strong>{meta.label}</strong>
                    <span>{meta.description}</span>
                  </button>
                );
              })}
            </div>

            <label className="ledger-row" style={{ marginTop: '6px' }}>
              <span style={{ fontSize: '12.5px' }}>快篩時排除於疼痛異常警示之外（屬正常個體差異）</span>
              <input
                type="checkbox"
                checked={excludeFromPainScore}
                onChange={(e) => setExcludeFromPainScore(e.target.checked)}
              />
            </label>
          </div>

          {/* Optional Vet Cleared Note & Evidence Upload */}
          {(status === 'vet_cleared_change' || status === 'unverified' || evidenceImageUrl) && (
            <div className="stitch-subbox">
              <strong style={{ fontSize: '13px' }}>
                {status === 'vet_cleared_change' ? '獸醫評估紀錄與佐證照片' : '變化追蹤備註與特寫照片（選填）'}
              </strong>
              <input
                type="text"
                className="input-field"
                value={vetClearedNote}
                onChange={(e) => setVetClearedNote(e.target.value)}
                placeholder="例如：曾因外傷局部無毛，獸醫已確認皮膚完全癒合正常"
              />
              <div className="stitch-pet-row" style={{ marginTop: '4px' }}>
                <label className="btn btn--sm" style={{ cursor: 'pointer' }}>
                  <span>{isUploading ? '上傳中...' : evidenceImageUrl ? '更換佐證照片' : '上傳局部／舊傷佐證照'}</span>
                  <input type="file" accept="image/*" hidden disabled={isUploading} onChange={(e) => void handleUploadEvidence(e)} />
                </label>
                {evidenceImageUrl && (
                  <img
                    src={evidenceImageUrl}
                    alt="特徵佐證縮圖"
                    style={{ width: '40px', height: '40px', borderRadius: '8px', objectFit: 'cover' }}
                  />
                )}
              </div>
            </div>
          )}

          {/* Layer 3 Trigger Row */}
          <button
            type="button"
            className="trait-range-trigger"
            onClick={() => {
              onTriggerTap?.();
              setRangeSheetOpen(true);
            }}
          >
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: '13px', display: 'block', color: 'var(--color-brand-primary)' }}>
                設定正常動態範圍（放鬆／警覺／對稱／環境）
              </strong>
              <span className="brand-subtitle" style={{ display: 'block', marginTop: '2px' }}>
                {normalRange.relaxed || '尚未填寫放鬆範圍'}
                {normalRange.alertOrEating ? ` · 動態：${normalRange.alertOrEating}` : ''}
              </span>
            </div>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-primary)" strokeWidth="2.2" aria-hidden="true">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>

          <div className="split-grid-2">
            {initialTrait?.id && onDeleteTrait ? (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  onTriggerTap?.();
                  onDeleteTrait(initialTrait.id);
                  onClose();
                }}
              >
                刪除此特徵
              </button>
            ) : (
              <button type="button" className="btn" onClick={onClose}>
                取消
              </button>
            )}
            <button type="submit" className="btn btn--primary">
              套用此特徵
            </button>
          </div>
        </form>
      </BottomSheetDrawer>

      <TraitRangeSheet
        open={rangeSheetOpen}
        region={region}
        traitLabel={label}
        initialRange={normalRange}
        onClose={() => setRangeSheetOpen(false)}
        onSaveRange={(nextRange) => setNormalRange(nextRange)}
        onTriggerTap={onTriggerTap}
      />
    </>
  );
};

/* ===================================================================
   Layer 1 — Pet Feature Passport Management Drawer
   =================================================================== */

export interface PetPassportDrawerProps {
  open: boolean;
  pet: PetProfile;
  onClose: () => void;
  onSavePassport: (passport: PetFeaturePassport) => Promise<void> | void;
  onTriggerTap?: () => void;
  onTriggerConfirm?: () => void;
  onNotify?: (msg: string, detail?: string) => void;
}

export const PetPassportDrawer: React.FC<PetPassportDrawerProps> = ({
  open,
  pet,
  onClose,
  onSavePassport,
  onTriggerTap,
  onTriggerConfirm,
  onNotify,
}) => {
  const { isUploading, uploadImageToR2 } = useR2Upload();
  const [draft, setDraft] = useState<PetFeaturePassport>(() =>
    pet.trait_passport || createEmptyPassport(pet.baseline_image_url)
  );
  const [editingTrait, setEditingTrait] = useState<PetIndividualTrait | null>(null);
  const [traitEditorOpen, setTraitEditorOpen] = useState(false);
  const [showZoneSummary, setShowZoneSummary] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [rejectGate, setRejectGate] = useState<FgsQualityGate | null>(null);
  const prevPetIdRef = useRef<string>(pet.id);

  useEffect(() => {
    if (open || prevPetIdRef.current !== pet.id) {
      prevPetIdRef.current = pet.id;
      const base = pet.trait_passport || createEmptyPassport(pet.baseline_image_url);
      setDraft({
        ...base,
        frontFaceImageUrl: base.frontFaceImageUrl || pet.baseline_image_url,
      });
      setRejectGate(null);
      setTraitEditorOpen(false);
    }
  }, [open, pet]);

  const handleUploadNewFrontPhoto = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRejectGate(null);
    setIsExtracting(true);
    try {
      const uploaded = await uploadImageToR2(file, 'pet-passport', pet.id);
      const extractRes = await apiClient.extractPetPassport({
        imageDataUrl: uploaded.dataUrl,
        petId: pet.id,
        petName: pet.name,
        species: pet.species,
        breed: pet.breed,
        coatLength: pet.coat_length === 'long' ? 'long' : 'short',
        captureEnvironment: draft.captureEnvironment || '居家健康放鬆環境',
      });

      if (extractRes.quality_gate.level === 'hard_reject' || !extractRes.extracted_passport) {
        setRejectGate(extractRes.quality_gate);
        onNotify?.('基準照拍攝條件不足，請依提示重新拍攝', extractRes.quality_gate.retake_guidance);
        return;
      }

      const nextFrontUrl = uploaded.publicUrl || uploaded.dataUrl;
      const existingCustom = draft.traits.filter((t) => t.status === 'vet_cleared_change' || t.evidenceImageUrl);
      const mergedTraits = [
        ...existingCustom,
        ...extractRes.extracted_passport.traits,
      ].slice(0, 8);

      setDraft({
        ...extractRes.extracted_passport,
        frontFaceImageUrl: nextFrontUrl,
        sideProfileImageUrl: draft.sideProfileImageUrl,
        traits: mergedTraits,
      });
      if (extractRes.quality_gate.level === 'soft_caution') {
        setRejectGate(extractRes.quality_gate);
      }
      onTriggerConfirm?.();
      onNotify?.(
        `已完成「${pet.short_name || pet.name}」AI 特徵重新建檔`,
        '正面照將同步更新為毛孩頭像'
      );
    } catch (err) {
      onNotify?.('AI 特徵萃取失敗', err instanceof Error ? err.message : '請稍後重試');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleUploadSidePhoto = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await uploadImageToR2(file, 'pet-passport', pet.id);
      setDraft((prev) => ({
        ...prev,
        sideProfileImageUrl: uploaded.publicUrl || uploaded.dataUrl,
      }));
      onNotify?.('已新增側面輔助基準照');
    } catch {
      onNotify?.('側面照片讀取失敗');
    }
  };

  const handleApplyTrait = (nextTrait: PetIndividualTrait): void => {
    setDraft((prev) => {
      const exists = prev.traits.some((t) => t.id === nextTrait.id);
      return {
        ...prev,
        traits: exists
          ? prev.traits.map((t) => (t.id === nextTrait.id ? nextTrait : t))
          : [nextTrait, ...prev.traits],
      };
    });
  };

  const handleDeleteTrait = (traitId: string): void => {
    setDraft((prev) => ({
      ...prev,
      traits: prev.traits.filter((t) => t.id !== traitId),
    }));
  };

  const handleSaveAll = async (): Promise<void> => {
    setIsSaving(true);
    try {
      await onSavePassport({
        ...draft,
        updatedAt: new Date().toISOString(),
      });
      onTriggerConfirm?.();
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const busy = isUploading || isExtracting;

  return (
    <>
      <BottomSheetDrawer
        open={open}
        layer={1}
        title={`${pet.short_name || pet.name} ‧ 個體特徵護照`}
        subtitle="正面照同步作為毛孩頭像 · AI 快篩優先對照本護照"
        closeLabel="收合"
        onClose={onClose}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Avatar + Update Front Photo Card */}
          <div className="stitch-subbox">
            <div className="stitch-pet-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <img
                  src={draft.frontFaceImageUrl || pet.baseline_image_url}
                  alt={pet.name}
                  className="passport-avatar-preview"
                />
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: '14px', display: 'block' }}>{pet.name}</strong>
                  <span className="brand-subtitle" style={{ display: 'block' }}>
                    {draft.aiExtractedSummary || '正面建檔照將同步設為 App 頭像，可隨時更新'}
                  </span>
                </div>
              </div>
            </div>

            <div className="split-grid-2" style={{ marginTop: '4px' }}>
              <label className="btn btn--primary btn--sm" style={{ cursor: 'pointer' }}>
                <span>{busy ? 'AI 分析建檔中...' : '更換正面頭像並重建特徵'}</span>
                <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => void handleUploadNewFrontPhoto(e)} />
              </label>
              <label className="btn btn--sm" style={{ cursor: 'pointer' }}>
                <span>{draft.sideProfileImageUrl ? '更新側面輔助照' : '補充側面照（選填）'}</span>
                <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => void handleUploadSidePhoto(e)} />
              </label>
            </div>
          </div>

          {/* Quality Gate Warning / Reject Banner inside Layer 1 */}
          {rejectGate && (
            <div
              className={
                rejectGate.level === 'hard_reject'
                  ? 'fgs-gate-card fgs-gate-card--reject'
                  : 'fgs-gate-card fgs-gate-card--caution'
              }
              role="alert"
            >
              <strong>
                {rejectGate.level === 'hard_reject'
                  ? '新正面照拍攝條件不足，未覆蓋原頭像'
                  : '拍攝條件輕微提醒（仍可採用，建議日後補拍更清晰正面照）'}
              </strong>
              <p style={{ fontSize: '12.5px', lineHeight: 1.5 }}>{rejectGate.retake_guidance}</p>
              {rejectGate.reasons.length > 0 && (
                <div className="pet-pill-group">
                  {rejectGate.reasons.map((r) => (
                    <span key={r} className="status-chip status-chip--yellow">
                      {QUALITY_REASON_LABELS[r] || r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Trait List (Tap opens Layer 2) */}
          <div className="stitch-subbox">
            <div className="stitch-list-head">
              <strong style={{ fontSize: '13.5px' }}>已記憶個體特徵 ({draft.traits.length})</strong>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  onTriggerTap?.();
                  setEditingTrait(null);
                  setTraitEditorOpen(true);
                }}
              >
                ＋ 新增特徵
              </button>
            </div>

            {draft.traits.length === 0 ? (
              <p className="brand-subtitle">
                尚未新增個體外觀特徵，建議記錄如鬍鬚天生垂度、鼻頭色塊或左右耳微差，點擊右上方即可新增。
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {draft.traits.map((trait) => {
                  const statusMeta = TRAIT_STATUS_META[trait.status];
                  return (
                    <button
                      key={trait.id}
                      type="button"
                      className="trait-card"
                      onClick={() => {
                        onTriggerTap?.();
                        setEditingTrait(trait);
                        setTraitEditorOpen(true);
                      }}
                    >
                      <div className="trait-card__head">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <span className="engine-badge">{TRAIT_REGION_LABELS[trait.region]}</span>
                          <strong style={{ fontSize: '13px', color: 'var(--color-text-main)' }}>{trait.label}</strong>
                        </span>
                        <span className={statusMeta.chipClass}>{statusMeta.shortLabel}</span>
                      </div>
                      <span className="trait-card__meta">
                        正常範圍：{trait.normalRange.relaxed}
                        {trait.excludeFromPainScore ? ' · 已排除異常警示' : ' · 追蹤觀察中'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Collapsible 4-Zone Summary */}
          <div className="stitch-subbox">
            <button
              type="button"
              className="ledger-row"
              style={{ width: '100%', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
              onClick={() => {
                onTriggerTap?.();
                setShowZoneSummary((v) => !v);
              }}
            >
              <strong style={{ fontSize: '13px' }}>四區日常基線文字摘要（鬍鬚／耳／眼／口鼻）</strong>
              <span className="brand-subtitle">{showZoneSummary ? '收合' : '展開編輯'}</span>
            </button>

            {showZoneSummary && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
                <input
                  type="text"
                  className="input-field"
                  value={draft.normalRangesSummary.whiskers}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      normalRangesSummary: { ...p.normalRangesSummary, whiskers: e.target.value },
                    }))
                  }
                  placeholder="鬍鬚日常範圍"
                />
                <input
                  type="text"
                  className="input-field"
                  value={draft.normalRangesSummary.ears}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      normalRangesSummary: { ...p.normalRangesSummary, ears: e.target.value },
                    }))
                  }
                  placeholder="雙耳日常範圍"
                />
                <input
                  type="text"
                  className="input-field"
                  value={draft.normalRangesSummary.eyes}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      normalRangesSummary: { ...p.normalRangesSummary, eyes: e.target.value },
                    }))
                  }
                  placeholder="眼眶開合日常範圍"
                />
                <input
                  type="text"
                  className="input-field"
                  value={draft.normalRangesSummary.muzzleAndNose}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      normalRangesSummary: { ...p.normalRangesSummary, muzzleAndNose: e.target.value },
                    }))
                  }
                  placeholder="口鼻與鼻頭色塊摘要"
                />
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn btn--primary btn--lg"
            disabled={isSaving || busy}
            onClick={() => void handleSaveAll()}
          >
            {isSaving ? '正在寫入 Cloudflare D1...' : '儲存個體特徵護照'}
          </button>
        </div>
      </BottomSheetDrawer>

      <TraitEditorSheet
        open={traitEditorOpen}
        petId={pet.id}
        initialTrait={editingTrait}
        onClose={() => setTraitEditorOpen(false)}
        onApplyTrait={handleApplyTrait}
        onDeleteTrait={handleDeleteTrait}
        onTriggerTap={onTriggerTap}
        onNotify={onNotify}
      />
    </>
  );
};
