/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useR2Upload } from '../hooks/useR2Upload';
import { apiClient } from '../services/apiClient';
import { carelinkStore, type PetProfile } from '../services/carelinkStore';
import {
  createEmptyPassport,
  QUALITY_REASON_LABELS,
  TRAIT_REGION_LABELS,
  TRAIT_STATUS_META,
  type FgsQualityGate,
  type PetFeaturePassport,
  type PetIndividualTrait,
} from '../types/petPassport';
import {
  calculateFGSGeometryAndScores,
  createLandmarksFromVisionAssessment,
} from '../utils/fgsGeometryCalculator';
import { TraitEditorSheet } from '../components/widgets/PetPassportSheets';

export interface PetPassportOnboardingPageProps {
  selectedPet: PetProfile;
  onPetUpdated: () => void;
  onTriggerTap: () => void;
  onTriggerConfirm: () => void;
  onNotify: (msg: string, detail?: string) => void;
}

export const PetPassportOnboardingPage: React.FC<PetPassportOnboardingPageProps> = ({
  selectedPet,
  onPetUpdated,
  onTriggerTap,
  onTriggerConfirm,
  onNotify,
}) => {
  const navigate = useNavigate();
  const { logout, refreshWorkspace } = useAuth();
  const { isUploading, uploadImageToR2 } = useR2Upload();

  const [step, setStep] = useState<1 | 2>(1);
  const [petName, setPetName] = useState(selectedPet.name);
  const [species, setSpecies] = useState<'cat' | 'dog'>(selectedPet.species);
  const [breed, setBreed] = useState(selectedPet.breed);
  const [coatLength, setCoatLength] = useState<'short' | 'long'>(
    selectedPet.coat_length === 'long' ? 'long' : 'short'
  );
  const [captureEnv, setCaptureEnv] = useState('居家自然光、毛孩健康放鬆狀態');

  const [passport, setPassport] = useState<PetFeaturePassport>(() =>
    createEmptyPassport(selectedPet.baseline_image_url)
  );
  const [faceBox, setFaceBox] = useState<{ cx: number; cy: number; w: number; h: number } | null>(
    null
  );
  const [qualityGate, setQualityGate] = useState<FgsQualityGate | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Layer 2 Trait Editor inside Onboarding Step 2
  const [traitEditorOpen, setTraitEditorOpen] = useState(false);
  const [editingTrait, setEditingTrait] = useState<PetIndividualTrait | null>(null);

  useEffect(() => {
    setPetName(selectedPet.name);
    setSpecies(selectedPet.species);
    setBreed(selectedPet.breed);
    setCoatLength(selectedPet.coat_length === 'long' ? 'long' : 'short');
  }, [selectedPet.id, selectedPet.name, selectedPet.species, selectedPet.breed, selectedPet.coat_length]);

  const handleUploadFrontFace = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQualityGate(null);
    setIsExtracting(true);
    onTriggerTap();

    try {
      const uploaded = await uploadImageToR2(file, 'pet-passport', selectedPet.id);
      const res = await apiClient.extractPetPassport({
        imageDataUrl: uploaded.dataUrl,
        petId: selectedPet.id,
        petName: petName.trim() || selectedPet.name,
        species,
        breed: breed.trim() || selectedPet.breed,
        coatLength,
        captureEnvironment: captureEnv.trim() || '居家健康放鬆環境',
      });

      if (res.quality_gate.level === 'hard_reject' || !res.extracted_passport) {
        setQualityGate(res.quality_gate);
        onNotify('此照片未通過建檔品質檢查', res.quality_gate.retake_guidance);
        return;
      }

      const nextFrontUrl = uploaded.publicUrl || uploaded.dataUrl;
      setFaceBox(res.face_box);
      setQualityGate(res.quality_gate.level === 'soft_caution' ? res.quality_gate : null);
      setPassport({
        ...res.extracted_passport,
        frontFaceImageUrl: nextFrontUrl,
        captureEnvironment: captureEnv.trim() || res.extracted_passport.captureEnvironment,
      });
      setStep(2);
      onTriggerConfirm();
      onNotify(
        `AI 已認識「${petName.trim() || selectedPet.name}」的個體特徵`,
        '請確認下方特徵清單與狀態即可啟用服務'
      );
    } catch (err) {
      onNotify('建立個體特徵失敗', err instanceof Error ? err.message : '請確認網路後重試');
    } finally {
      setIsExtracting(false);
    }
  };

  const handleUploadSideProfile = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await uploadImageToR2(file, 'pet-passport', selectedPet.id);
      setPassport((prev) => ({
        ...prev,
        sideProfileImageUrl: uploaded.publicUrl || uploaded.dataUrl,
      }));
      onTriggerConfirm();
      onNotify('已補充側面日常姿態照');
    } catch {
      onNotify('側面照片讀取失敗');
    }
  };

  const handleApplyTrait = (nextTrait: PetIndividualTrait): void => {
    setPassport((prev) => {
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
    setPassport((prev) => ({
      ...prev,
      traits: prev.traits.filter((t) => t.id !== traitId),
    }));
  };

  const handleCompleteOnboarding = async (): Promise<void> => {
    setIsSaving(true);
    onTriggerTap();
    try {
      const computedLandmarks = faceBox
        ? createLandmarksFromVisionAssessment(
            faceBox,
            { ear: 0, orbital: 0, muzzle: 0, whisker: 0, head: 0 },
            0.94
          )
        : selectedPet.baseline_landmarks;
      const computedGeo = calculateFGSGeometryAndScores(computedLandmarks, null);

      await carelinkStore.updatePetPassport(selectedPet.id, passport, {
        passportCompleted: true,
        baselineLandmarks: computedLandmarks,
        baselineMetrics: computedGeo.metrics,
        name: petName.trim() || selectedPet.name,
        species,
        breed: breed.trim() || selectedPet.breed,
        coatLength,
      });

      await refreshWorkspace();
      onPetUpdated();
      onTriggerConfirm();
      onNotify(
        `已完成「${petName.trim() || selectedPet.name}」的個體特徵護照`,
        '正面照已設為頭像，日後可於毛孩檔案隨時更新'
      );
      navigate('/app/home', { replace: true });
    } catch (err) {
      onNotify('儲存個體特徵護照失敗', err instanceof Error ? err.message : '請稍後重試');
    } finally {
      setIsSaving(false);
    }
  };

  const busy = isUploading || isExtracting;

  return (
    <div className="passport-onboarding-stage">
      {/* Compact Header Bar */}
      <div className="passport-step-bar">
        <div>
          <strong style={{ fontSize: '15px', display: 'block' }}>建立毛孩個體 AI 特徵護照</strong>
          <span className="brand-subtitle">首次啟用必填 · 讓 AI 先認識牠天生特徵，才不會誤判疼痛</span>
        </div>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            void logout().then(() => navigate('/login', { replace: true }));
          }}
        >
          登出
        </button>
      </div>

      <div className="passport-step-pills" role="status" aria-label="建檔步驟進度">
        <span className={step === 1 ? 'passport-step-pill is-active' : 'passport-step-pill'}>
          1. 上傳健康正面照（設為頭像）
        </span>
        <span className={step === 2 ? 'passport-step-pill is-active' : 'passport-step-pill'}>
          2. 確認個體特徵與正常範圍
        </span>
      </div>

      {step === 1 ? (
        <>
          {/* Quick Pet Profile Confirmation */}
          <section className="stitch-card" aria-label="確認毛孩基本資料">
            <h2 style={{ fontSize: '14.5px', fontWeight: 700 }}>毛孩基本識別</h2>
            <div className="split-grid-2">
              <label className="stitch-subbox">
                <span className="brand-subtitle">毛孩姓名 *</span>
                <input
                  type="text"
                  className="input-field"
                  value={petName}
                  onChange={(e) => setPetName(e.target.value)}
                  placeholder="例：吉吉"
                />
              </label>
              <label className="stitch-subbox">
                <span className="brand-subtitle">品種</span>
                <input
                  type="text"
                  className="input-field"
                  value={breed}
                  onChange={(e) => setBreed(e.target.value)}
                  placeholder="米克斯 / 布偶 / 柴犬"
                />
              </label>
            </div>
            <div className="split-grid-2">
              <label className="stitch-subbox">
                <span className="brand-subtitle">物種</span>
                <select
                  className="select-field"
                  value={species}
                  onChange={(e) => setSpecies(e.target.value as 'cat' | 'dog')}
                >
                  <option value="cat">貓咪 (Cat)</option>
                  <option value="dog">狗狗 (Dog)</option>
                </select>
              </label>
              <label className="stitch-subbox">
                <span className="brand-subtitle">毛髮長度</span>
                <select
                  className="select-field"
                  value={coatLength}
                  onChange={(e) => setCoatLength(e.target.value as 'short' | 'long')}
                >
                  <option value="short">短毛</option>
                  <option value="long">長毛（啟用長毛遮擋考量）</option>
                </select>
              </label>
            </div>
            <label className="stitch-subbox">
              <span className="brand-subtitle">拍攝環境備註（讓 AI 了解正常日常光影）</span>
              <input
                type="text"
                className="input-field"
                value={captureEnv}
                onChange={(e) => setCaptureEnv(e.target.value)}
                placeholder="例如：客廳白天自然光、舒服趴臥時拍攝"
              />
            </label>
          </section>

          {/* Front Face Capture Card */}
          <section className="stitch-card" aria-label="拍攝或上傳正面基準照">
            <h2 style={{ fontSize: '15px', fontWeight: 700 }}>拍攝／上傳毛孩健康放鬆正面照</h2>
            <p className="brand-subtitle">
              這張正面照會同步設為您的毛孩頭像，並用來建立 0 分放鬆五官與天生特徵基準（日後隨時可更新）。
            </p>

            <div className="passport-checklist">
              <span className="passport-check-chip">自然光平視正面</span>
              <span className="passport-check-chip">關閉閃光燈</span>
              <span className="passport-check-chip">毛孩放鬆未打哈欠</span>
            </div>

            {qualityGate?.level === 'hard_reject' && (
              <div className="fgs-gate-card fgs-gate-card--reject" role="alert">
                <strong>拍攝條件不足，無法建立個體基準照</strong>
                <p style={{ fontSize: '13px', lineHeight: 1.5 }}>{qualityGate.retake_guidance}</p>
                {qualityGate.reasons.length > 0 && (
                  <div className="pet-pill-group">
                    {qualityGate.reasons.map((r) => (
                      <span key={r} className="status-chip status-chip--red">
                        {QUALITY_REASON_LABELS[r] || r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <label className="passport-upload-dropzone" aria-label="上傳正面基準照進行 AI 特徵建檔">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--color-brand-primary)" strokeWidth="2" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              <strong style={{ fontSize: '14.5px', color: 'var(--color-brand-primary)' }}>
                {busy ? 'AI 正在認識毛孩五官與天生特徵...' : '點擊拍攝或選擇清晰正面照 *'}
              </strong>
              <span className="brand-subtitle">
                支援 JPG / PNG / WebP（自動壓縮並安全儲存於雲端）
              </span>
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={busy}
                onChange={(e) => void handleUploadFrontFace(e)}
              />
            </label>
          </section>
        </>
      ) : (
        <>
          {/* Step 2: Review Extracted Avatar + Traits + Complete */}
          <section className="stitch-card" aria-label="確認個體特徵護照">
            <div className="stitch-pet-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <img
                  src={passport.frontFaceImageUrl || selectedPet.baseline_image_url}
                  alt={petName}
                  className="passport-avatar-preview"
                />
                <div style={{ minWidth: 0 }}>
                  <div className="pet-pill-group">
                    <strong style={{ fontSize: '16px' }}>{petName}</strong>
                    <span className="status-chip status-chip--green">正面照已設為頭像</span>
                  </div>
                  <p className="brand-subtitle" style={{ marginTop: '4px' }}>
                    {passport.aiExtractedSummary}
                  </p>
                </div>
              </div>
            </div>

            {qualityGate?.level === 'soft_caution' && (
              <div className="fgs-gate-card fgs-gate-card--caution" role="status">
                <strong>拍攝條件輕微提醒</strong>
                <p style={{ fontSize: '12.5px' }}>{qualityGate.retake_guidance}</p>
              </div>
            )}

            <div className="split-grid-2">
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  onTriggerTap();
                  setStep(1);
                }}
              >
                重新拍攝正面照
              </button>
              <label className="btn btn--sm" style={{ cursor: 'pointer' }}>
                <span>{passport.sideProfileImageUrl ? '已附側面照（更換）' : '補充側面照（選填）'}</span>
                <input type="file" accept="image/*" hidden onChange={(e) => void handleUploadSideProfile(e)} />
              </label>
            </div>
          </section>

          <section className="stitch-card" aria-label="個體特徵與正常範圍清單">
            <div className="stitch-list-head">
              <div>
                <h2 style={{ fontSize: '15px', fontWeight: 700 }}>
                  AI 認識的個體特徵 ({passport.traits.length})
                </h2>
                <span className="brand-subtitle">點擊任一項目可修改狀態（天生／獸醫核可／未確認）或動態範圍</span>
              </div>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  onTriggerTap();
                  setEditingTrait(null);
                  setTraitEditorOpen(true);
                }}
              >
                ＋ 新增特徵
              </button>
            </div>

            {passport.traits.map((trait) => {
              const meta = TRAIT_STATUS_META[trait.status];
              return (
                <button
                  key={trait.id}
                  type="button"
                  className="trait-card"
                  onClick={() => {
                    onTriggerTap();
                    setEditingTrait(trait);
                    setTraitEditorOpen(true);
                  }}
                >
                  <div className="trait-card__head">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                      <span className="engine-badge">{TRAIT_REGION_LABELS[trait.region]}</span>
                      <strong style={{ fontSize: '13.5px', color: 'var(--color-text-main)' }}>
                        {trait.label}
                      </strong>
                    </span>
                    <span className={meta.chipClass}>{meta.shortLabel}</span>
                  </div>
                  <span className="trait-card__meta">
                    日常正常範圍：{trait.normalRange.relaxed}
                    {trait.excludeFromPainScore ? ' · 快篩時排除異常' : ' · 保持追蹤'}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              className="btn btn--primary btn--lg"
              disabled={isSaving}
              onClick={() => void handleCompleteOnboarding()}
            >
              {isSaving ? '寫入雲端個體護照中...' : '完成個體護照並開始使用 PetPulse AI'}
            </button>
          </section>
        </>
      )}

      {/* Layer 2 -> Layer 3 Nested Sheet */}
      <TraitEditorSheet
        open={traitEditorOpen}
        petId={selectedPet.id}
        initialTrait={editingTrait}
        onClose={() => setTraitEditorOpen(false)}
        onApplyTrait={handleApplyTrait}
        onDeleteTrait={handleDeleteTrait}
        onTriggerTap={onTriggerTap}
        onNotify={onNotify}
      />
    </div>
  );
};
