/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S4 R5 V4 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  FGSAnnotationCanvas,
  type CanvasThemeMode,
} from '../components/FGSAnnotationCanvas';
import {
  calculateFGSGeometryAndScores,
  createLandmarksFromVisionAssessment,
  createPresetLandmarks,
  type FGSLandmarkPoint,
  type FGSRegion,
  type FGSScores,
} from '../utils/fgsGeometryCalculator';
import {
  CARELINK_ASSETS,
  carelinkStore,
  PARTNER_CLINICS,
  type PetProfile,
} from '../services/carelinkStore';
import { apiClient, type FgsAiAnalysisResponse } from '../services/apiClient';
import { useR2Upload } from '../hooks/useR2Upload';
import { useAuth } from '../contexts/AuthContext';
import {
  QUALITY_REASON_LABELS,
  TRAIT_REGION_LABELS,
  createEmptyPassport,
  type PetFeaturePassport,
  type PetIndividualTrait,
  type SuspectedNewChange,
} from '../types/petPassport';
import { PetPassportDrawer, TraitEditorSheet } from '../components/widgets/PetPassportSheets';

export interface FGSScannerPageProps {
  selectedPet: PetProfile;
  onPetUpdated: () => void;
  onTriggerTap?: () => void;
  onTriggerConfirm?: () => void;
  onNotify?: (msg: string, detail?: string) => void;
}

async function imageUrlToCompressedDataUrl(src: string): Promise<string> {
  if (src.startsWith('data:image/')) return src;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const maxEdge = 768;
      const scale = Math.min(1, maxEdge / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(64, Math.round(img.width * scale));
      const h = Math.max(64, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Canvas context unavailable'));
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => reject(new Error('無法載入影像進行 AI 分析'));
    img.src = src;
  });
}

export const FGSScannerPage: React.FC<FGSScannerPageProps> = ({
  selectedPet,
  onPetUpdated,
  onTriggerTap,
  onTriggerConfirm,
  onNotify,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshWorkspace } = useAuth();
  const { uploadImageToR2 } = useR2Upload();

  const [themeMode, setThemeMode] = useState<CanvasThemeMode>('darkroom');
  const [activeRegionFilter, setActiveRegionFilter] = useState<'all' | FGSRegion>('all');
  const [presetMode, setPresetMode] = useState<'baseline_0' | 'mild_asymmetric_3' | 'pain_alert_5'>(
    'mild_asymmetric_3'
  );
  const [imageUrl, setImageUrl] = useState<string>(CARELINK_ASSETS.fgsPortrait);
  const [imageDataUrlForAi, setImageDataUrlForAi] = useState<string | null>(null);
  const [landmarks, setLandmarks] = useState<FGSLandmarkPoint[]>(() =>
    createPresetLandmarks('mild_asymmetric_3')
  );
  const [selectedPointId, setSelectedPointId] = useState<number | null>(15);
  const [aiReport, setAiReport] = useState<FgsAiAnalysisResponse | null>(null);
  const [inferenceMeta, setInferenceMeta] = useState<{
    provider: string;
    model: string;
    latencyMs: number;
    exifOrientation: number;
    r2Key: string;
    isRealAi: boolean;
  }>({
    provider: 'Local 48-Pt Template',
    model: '未執行雲端視覺推論',
    latencyMs: 0,
    exifOrientation: 1,
    r2Key: `fgs-scan/${selectedPet.id}/sample-portrait.jpg`,
    isRealAi: false,
  });
  const [isRunningInference, setIsRunningInference] = useState<boolean>(false);
  const [hasManualEdit, setHasManualEdit] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'starting' | 'streaming' | 'fallback'>('idle');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [guideVisible, setGuideVisible] = useState<boolean>(true);
  const lastCameraTriggerRef = useRef<string>('');
  const [passportDrawerOpen, setPassportDrawerOpen] = useState<boolean>(false);
  const [pendingChangeTrait, setPendingChangeTrait] = useState<PetIndividualTrait | null>(null);
  const [changeEditorOpen, setChangeEditorOpen] = useState<boolean>(false);

  const geoEval = calculateFGSGeometryAndScores(landmarks, selectedPet.baseline_metrics);

  const isHardRejected = Boolean(
    aiReport && (!aiReport.can_score || aiReport.quality_gate?.level === 'hard_reject')
  );
  const isSoftCaution = Boolean(
    aiReport && !isHardRejected && aiReport.quality_gate?.level === 'soft_caution'
  );

  // If Real Vision AI has analyzed this photo and the user hasn't manually dragged landmarks yet,
  // display the Vision AI's real AU scores & findings; once dragged, immediately recalculate live!
  const effectiveScores: FGSScores =
    aiReport && aiReport.scores && !hasManualEdit
      ? {
          ear: Math.min(2, Math.max(0, aiReport.scores.ear)) as 0 | 1 | 2,
          orbital: Math.min(2, Math.max(0, aiReport.scores.orbital)) as 0 | 1 | 2,
          muzzle: Math.min(2, Math.max(0, aiReport.scores.muzzle)) as 0 | 1 | 2,
          whisker: Math.min(2, Math.max(0, aiReport.scores.whisker)) as 0 | 1 | 2,
          head: Math.min(2, Math.max(0, aiReport.scores.head)) as 0 | 1 | 2,
          total: aiReport.scores.total,
        }
      : geoEval.scores;

  const effectiveUrgency: 'green' | 'yellow' | 'red' =
    effectiveScores.total >= 4 ? 'red' : effectiveScores.total >= 2 ? 'yellow' : 'green';

  const effectiveObservation =
    aiReport && !hasManualEdit
      ? `${aiReport.visual_findings} ${aiReport.triage_advice}`
      : geoEval.observationNotes;

  const runRealCloudVisionAnalysis = async (
    targetDataUrl: string,
    r2Key: string,
    exifOrientation: number
  ): Promise<void> => {
    setIsRunningInference(true);
    setHasManualEdit(false);
    try {
      const res = await apiClient.analyzeFgsWithAI({
        imageDataUrl: targetDataUrl,
        petId: selectedPet.id,
        petName: selectedPet.name,
        species: selectedPet.species,
        breed: selectedPet.breed,
        coatLength: selectedPet.coat_length === 'long' ? 'long' : 'short',
      });

      const safeScoresForProjection = res.scores || {
        ear: 0,
        orbital: 0,
        muzzle: 0,
        whisker: 0,
        head: 0,
      };
      const projected = createLandmarksFromVisionAssessment(
        res.face_box,
        safeScoresForProjection,
        res.confidence
      );
      setLandmarks(projected);
      setAiReport(res);
      setInferenceMeta({
        provider: res.provider === 'gemini' ? 'Gemini 2.5 Flash Vision' : 'Workers AI Vision',
        model: res.model.split('/').pop() || res.model,
        latencyMs: res.latencyMs,
        exifOrientation,
        r2Key,
        isRealAi: true,
      });
      onTriggerConfirm?.();
      if (!res.can_score || res.quality_gate?.level === 'hard_reject') {
        onNotify?.(
          '拍攝條件不足，無法安全判讀 FGS 分數',
          res.quality_gate?.retake_guidance || '請依畫面提示重新拍攝清晰正面照片'
        );
      } else if (res.quality_gate?.level === 'soft_caution') {
        onNotify?.(
          `真實 AI 分析完成（含拍攝提醒）：FGS ${res.scores?.total ?? 0}/10`,
          res.quality_gate.retake_guidance
        );
      } else {
        onNotify?.(
          `真實 AI 視覺分析完成：FGS ${res.scores?.total ?? 0}/10`,
          `${res.model.split('/').pop()} · 耗時 ${res.latencyMs}ms · 置信度 ${Math.round(res.confidence * 100)}%`
        );
      }
    } catch (err) {
      onNotify?.(
        '雲端 AI 視覺推論失敗',
        err instanceof Error ? err.message : '請確認網路連線或重新登入'
      );
    } finally {
      setIsRunningInference(false);
    }
  };

  const handleAnalyzeCurrentPhoto = async (): Promise<void> => {
    onTriggerTap?.();
    try {
      const dataUrl = imageDataUrlForAi || (await imageUrlToCompressedDataUrl(imageUrl));
      setImageDataUrlForAi(dataUrl);
      await runRealCloudVisionAnalysis(dataUrl, inferenceMeta.r2Key, inferenceMeta.exifOrientation);
    } catch (err) {
      onNotify?.('無法編碼目前影像', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSelectPreset = (
    mode: 'baseline_0' | 'mild_asymmetric_3' | 'pain_alert_5'
  ): void => {
    onTriggerTap?.();
    setPresetMode(mode);
    setImageUrl(CARELINK_ASSETS.fgsPortrait);
    setImageDataUrlForAi(null);
    setAiReport(null);
    setHasManualEdit(false);
    setLandmarks(createPresetLandmarks(mode));
    setInferenceMeta({
      provider: 'Local 48-Pt Template',
      model: '幾何範本（點擊下方執行真實 AI）',
      latencyMs: 0,
      exifOrientation: 1,
      r2Key: `fgs-scan/${selectedPet.id}/preset-${mode}.jpg`,
      isRealAi: false,
    });
  };

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsRunningInference(true);
    try {
      const uploaded = await uploadImageToR2(file, 'fgs-scan', selectedPet.id);
      setImageUrl(uploaded.publicUrl || uploaded.dataUrl);
      setImageDataUrlForAi(uploaded.dataUrl);
      await runRealCloudVisionAnalysis(
        uploaded.dataUrl,
        uploaded.r2ObjectKey,
        uploaded.exifOrientation
      );
    } catch {
      setIsRunningInference(false);
      onNotify?.('影像讀取失敗，請選擇 JPG 或 PNG 寵物照片');
    }
  };

  const stopCameraStream = useCallback((): void => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startLiveCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode): Promise<void> => {
      stopCameraStream();
      setCameraActive(true);
      setCameraStatus('starting');

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('fallback');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 960 },
            height: { ideal: 1200 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraStatus('streaming');
        window.setTimeout(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => undefined);
          }
        }, 40);
      } catch {
        setCameraStatus('fallback');
      }
    },
    [facingMode, stopCameraStream]
  );

  // Stop webcam automatically on unmount
  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // Auto-open live camera + guide lines whenever entered with ?camera=1 or openCameraTs state
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const wantsCamera = params.get('camera') === '1';
    const stateObj = location.state as { openCamera?: boolean; openCameraTs?: number } | null;
    const triggerKey = wantsCamera
      ? `q:${location.search}:${stateObj?.openCameraTs ?? ''}`
      : stateObj?.openCamera || stateObj?.openCameraTs
      ? `s:${stateObj?.openCameraTs ?? '1'}`
      : '';

    if (triggerKey && triggerKey !== lastCameraTriggerRef.current) {
      lastCameraTriggerRef.current = triggerKey;
      void startLiveCamera(facingMode);
    }
  }, [location.search, location.state, facingMode, startLiveCamera]);

  const handleToggleCamera = async (): Promise<void> => {
    onTriggerTap?.();
    if (cameraActive) {
      stopCameraStream();
      setCameraActive(false);
      setCameraStatus('idle');
      return;
    }
    await startLiveCamera(facingMode);
  };

  const handleFlipCamera = async (): Promise<void> => {
    onTriggerTap?.();
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    if (cameraActive) {
      await startLiveCamera(nextMode);
    }
  };

  const handleCaptureCameraFrame = async (): Promise<void> => {
    if (!videoRef.current) return;
    onTriggerTap?.();
    const video = videoRef.current;
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 900;
    const targetW = 720;
    const targetH = 900;
    const targetAspect = targetW / targetH;
    const srcAspect = vw / vh;

    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;
    if (srcAspect > targetAspect) {
      sw = Math.round(vh * targetAspect);
      sx = Math.round((vw - sw) / 2);
    } else {
      sh = Math.round(vw / targetAspect);
      sy = Math.round((vh - sh) / 2);
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);

    const frameUrl = canvas.toDataURL('image/jpeg', 0.86);
    setImageUrl(frameUrl);
    setImageDataUrlForAi(frameUrl);

    stopCameraStream();
    setCameraActive(false);
    setCameraStatus('idle');

    let cloudKey = `fgs-scan/${selectedPet.id}/camera-${Date.now()}.jpg`;
    try {
      const uploaded = await apiClient.uploadMedia(frameUrl, 'fgs-scan', selectedPet.id);
      cloudKey = uploaded.r2Key;
      setImageUrl(uploaded.publicUrl);
    } catch {
      // keep dataUrl
    }

    await runRealCloudVisionAnalysis(frameUrl, cloudKey, 1);
  };

  const handleSaveAsHealthyBaseline = (): void => {
    carelinkStore.updatePetBaseline(
      selectedPet.id,
      landmarks,
      geoEval.metrics,
      imageUrl
    );
    onPetUpdated();
    onTriggerConfirm?.();
    onNotify?.(
      `已將目前 48 點儲存為「${selectedPet.short_name || selectedPet.name}」的 0 分健康基線`,
      '毛孩正面基準頭像與基線指標已同步寫入雲端檔案'
    );
  };

  const handleOpenAddSuspectedChange = (change: SuspectedNewChange): void => {
    onTriggerTap?.();
    setPendingChangeTrait({
      id: `trait-obs-${Date.now().toString(36)}`,
      region: change.region,
      label: change.label,
      status: 'unverified',
      excludeFromPainScore: false,
      normalRange: {
        relaxed: change.note || '近期快篩新發現，待持續觀察或經獸醫評估確認',
      },
      updatedAt: new Date().toISOString(),
    });
    setChangeEditorOpen(true);
  };

  const handleSaveAddedTrait = async (trait: PetIndividualTrait): Promise<void> => {
    const basePassport =
      selectedPet.trait_passport || createEmptyPassport(selectedPet.baseline_image_url);
    const nextPassport: PetFeaturePassport = {
      ...basePassport,
      traits: [trait, ...basePassport.traits.filter((t) => t.id !== trait.id)],
      updatedAt: new Date().toISOString(),
    };
    await carelinkStore.updatePetPassport(selectedPet.id, nextPassport, {
      passportCompleted: true,
    });
    await refreshWorkspace();
    onPetUpdated();
    onTriggerConfirm?.();
    onNotify?.(`已將「${trait.label}」加入個體特徵護照`, '下次快篩時 AI 將自動比對這項紀錄');
  };

  const handleSaveRecordToStore = (): void => {
    const rec = carelinkStore.addFGSRecord({
      pet_id: selectedPet.id,
      pet_name: selectedPet.name,
      r2_image_key: inferenceMeta.r2Key,
      image_url: imageUrl,
      image_width: 720,
      image_height: 864,
      raw_onnx_landmarks: landmarks,
      verified_landmarks: landmarks,
      geometric_metrics: geoEval.metrics,
      scores: effectiveScores,
      ai_provider: inferenceMeta.provider,
      ai_model: inferenceMeta.model,
      ai_confidence: aiReport?.confidence ?? geoEval.metrics.avgConfidence,
      ai_observation_notes: effectiveObservation,
      camera_warnings: aiReport?.warnings || geoEval.cameraWarnings,
      is_verified: true,
      verified_by: hasManualEdit ? '飼主手動微調 48 點存檔' : `飼主確認 (${inferenceMeta.provider})`,
    });
    onTriggerConfirm?.();
    onNotify?.(
      `已寫入雲端 FGS ${rec.scores.total}/10 紀錄`,
      `引擎：${inferenceMeta.provider} (${inferenceMeta.model})`
    );
  };

  const handleDispatchEmergencyReferral = (): void => {
    const targetClinic = PARTNER_CLINICS[0];
    const saved = carelinkStore.addFGSRecord({
      pet_id: selectedPet.id,
      pet_name: selectedPet.name,
      r2_image_key: inferenceMeta.r2Key,
      image_url: imageUrl,
      image_width: 720,
      image_height: 864,
      raw_onnx_landmarks: landmarks,
      verified_landmarks: landmarks,
      geometric_metrics: geoEval.metrics,
      scores: effectiveScores,
      ai_provider: inferenceMeta.provider,
      ai_model: inferenceMeta.model,
      ai_confidence: aiReport?.confidence ?? geoEval.metrics.avgConfidence,
      ai_observation_notes: effectiveObservation,
      camera_warnings: aiReport?.warnings || geoEval.cameraWarnings,
      is_verified: true,
      verified_by: '轉診預審隨附 48 點快取',
    });

    const latestBlood = carelinkStore
      .getBloodTestRecords(selectedPet.id)
      .slice(-1)[0];

    const referral = carelinkStore.createClinicReferral({
      pet_id: selectedPet.id,
      pet_name: selectedPet.name,
      breed: selectedPet.breed,
      age_years: 8,
      clinic_id: targetClinic.id,
      clinic_name: targetClinic.name,
      urgency_level: effectiveUrgency,
      trigger_reason: `FGS 視覺初篩總分 ${effectiveScores.total}/10 : ${effectiveObservation.slice(0, 140)}`,
      latest_fgs_record_id: saved.id,
      fgs_total_score: effectiveScores.total,
      crea_value: latestBlood?.metrics.CREA.val ?? 2.3,
      sdma_value: latestBlood?.metrics.SDMA.val ?? 14,
    });

    onTriggerConfirm?.();
    onNotify?.(
      `已同步建立轉診摘要至 ${targetClinic.name}`,
      `通行碼 ${referral.share_token}`
    );
  };

  const avgEar = Number(
    ((geoEval.metrics.leftEAR + geoEval.metrics.rightEAR) / 2).toFixed(3)
  );
  const avgConfPct = Math.round(
    (aiReport?.confidence ??
      landmarks.reduce((acc, pt) => acc + pt.conf, 0) / Math.max(1, landmarks.length)) * 100
  );

  const earFillPct = Math.min(100, Math.max(10, (effectiveScores.ear / 2) * 88 + 8));
  const orbitalFillPct = Math.min(100, Math.max(10, (effectiveScores.orbital / 2) * 88 + 8));
  const whiskerFillPct = Math.min(100, Math.max(10, ((effectiveScores.whisker + effectiveScores.muzzle) / 4) * 88 + 8));
  const earStatusShort =
    effectiveUrgency === 'red'
      ? 'Alert'
      : effectiveUrgency === 'yellow'
        ? 'Slight'
        : 'Normal';

  return (
    <>
      <section className="fgs-darkroom-stage" aria-label="48 點寵物臉部視覺初篩暗房">
        {/* Top Telemetry & Mode Bar */}
        <div className="fgs-telemetry-bar">
          <div className="fgs-telemetry-left">
            <span className="fgs-dot fgs-dot--whisker" aria-hidden="true" />
            <span className="fgs-telemetry-code mono-val">
              {inferenceMeta.isRealAi ? 'LIVE VISION AI · 48P' : '48P TEMPLATE · READY'}
            </span>
          </div>

          <div className="fgs-mode-switch" role="group" aria-label="暗房標註與透析模式切換">
            <button
              type="button"
              className={themeMode === 'darkroom' ? 'fgs-mode-opt is-active' : 'fgs-mode-opt'}
              onClick={() => {
                onTriggerTap?.();
                setThemeMode('darkroom');
              }}
            >
              分區標註
            </button>
            <button
              type="button"
              className={themeMode === 'clinical-light' ? 'fgs-mode-opt is-active' : 'fgs-mode-opt'}
              onClick={() => {
                onTriggerTap?.();
                setThemeMode('clinical-light');
              }}
            >
              透析
            </button>
          </div>
        </div>

        {/* 5-Region Colored Anatomical Legend Track */}
        <div className="fgs-legend-scroll" role="group" aria-label="五官特徵點分區圖例">
          <button
            type="button"
            className={activeRegionFilter === 'all' ? 'fgs-zone-pill fgs-zone-pill--all is-active' : 'fgs-zone-pill fgs-zone-pill--all'}
            onClick={() => setActiveRegionFilter('all')}
          >
            全臉 48P
          </button>
          <button
            type="button"
            className={activeRegionFilter === 'ears' ? 'fgs-zone-pill fgs-zone-pill--ear is-active' : 'fgs-zone-pill fgs-zone-pill--ear'}
            onClick={() => setActiveRegionFilter('ears')}
          >
            <span className="fgs-dot fgs-dot--ear" aria-hidden="true" />
            <span className="mono-val">01-10 雙耳</span>
          </button>
          <button
            type="button"
            className={activeRegionFilter === 'eyes' ? 'fgs-zone-pill fgs-zone-pill--eye is-active' : 'fgs-zone-pill fgs-zone-pill--eye'}
            onClick={() => setActiveRegionFilter('eyes')}
          >
            <span className="fgs-dot fgs-dot--eye" aria-hidden="true" />
            <span className="mono-val">11-26 眼眶</span>
          </button>
          <button
            type="button"
            className={activeRegionFilter === 'nose' ? 'fgs-zone-pill fgs-zone-pill--nose is-active' : 'fgs-zone-pill fgs-zone-pill--nose'}
            onClick={() => setActiveRegionFilter('nose')}
          >
            <span className="fgs-dot fgs-dot--nose" aria-hidden="true" />
            <span className="mono-val">27-34 鼻樑</span>
          </button>
          <button
            type="button"
            className={activeRegionFilter === 'mouth' ? 'fgs-zone-pill fgs-zone-pill--mouth is-active' : 'fgs-zone-pill fgs-zone-pill--mouth'}
            onClick={() => setActiveRegionFilter('mouth')}
          >
            <span className="fgs-dot fgs-dot--mouth" aria-hidden="true" />
            <span className="mono-val">35-38 口唇</span>
          </button>
          <button
            type="button"
            className={activeRegionFilter === 'whiskers' ? 'fgs-zone-pill fgs-zone-pill--whisker is-active' : 'fgs-zone-pill fgs-zone-pill--whisker'}
            onClick={() => setActiveRegionFilter('whiskers')}
          >
            <span className="fgs-dot fgs-dot--whisker" aria-hidden="true" />
            <span className="mono-val">39-48 頰墊</span>
          </button>
        </div>

        {/* Full-bleed Portrait Canvas Frame */}
        <div className="fgs-portrait-frame fgs-portrait-frame--bleed">
          <div className="fgs-hud-chip">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-landmark-eye-dot)" strokeWidth="2.1" aria-hidden="true">
              <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            <div className="fgs-hud-chip__text">
              <span className="fgs-hud-chip__eyebrow">EAR ASPECT RATIO</span>
              <span className="fgs-hud-chip__val mono-val">
                {avgEar.toFixed(3)} ({isRunningInference ? '真實 AI 推論中...' : earStatusShort})
              </span>
            </div>
          </div>

          {cameraActive ? (
            <div className="fgs-viewfinder" data-no-swipe="true">
              <div className="fgs-viewfinder__stage">
                {cameraStatus === 'streaming' ? (
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    autoPlay
                    className={
                      facingMode === 'user'
                        ? 'fgs-viewfinder__video is-mirrored'
                        : 'fgs-viewfinder__video'
                    }
                  />
                ) : (
                  <img
                    src={imageUrl}
                    alt="相機等待授權預覽"
                    className="fgs-viewfinder__video fgs-viewfinder__video--dim"
                  />
                )}

                {guideVisible && (
                  <svg
                    className="fgs-guide-svg"
                    viewBox="0 0 400 500"
                    preserveAspectRatio="xMidYMid slice"
                    aria-hidden="true"
                  >
                    {/* Subtle Rule-of-Thirds Grid */}
                    <line x1="133" y1="24" x2="133" y2="476" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeDasharray="4 6" />
                    <line x1="267" y1="24" x2="267" y2="476" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeDasharray="4 6" />
                    <line x1="24" y1="167" x2="376" y2="167" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeDasharray="4 6" />
                    <line x1="24" y1="333" x2="376" y2="333" stroke="rgba(255,255,255,0.16)" strokeWidth="1" strokeDasharray="4 6" />

                    {/* Outer Framing Safe Corner Brackets */}
                    <path d="M 36 74 L 36 38 L 72 38" fill="none" stroke="#4DEBA9" strokeWidth="3" strokeLinecap="round" />
                    <path d="M 328 38 L 364 38 L 364 74" fill="none" stroke="#4DEBA9" strokeWidth="3" strokeLinecap="round" />
                    <path d="M 36 410 L 36 446 L 72 446" fill="none" stroke="#4DEBA9" strokeWidth="3" strokeLinecap="round" />
                    <path d="M 328 446 L 364 446 L 364 410" fill="none" stroke="#4DEBA9" strokeWidth="3" strokeLinecap="round" />

                    {/* Symmetrical Bilateral Ear Tip Alignment Arcs (Violet P1-P10) */}
                    <path d="M 76 168 L 96 92 L 154 140" fill="none" stroke="#A78BFA" strokeWidth="2.4" strokeDasharray="6 4" strokeLinecap="round" />
                    <path d="M 246 140 L 304 92 L 324 168" fill="none" stroke="#A78BFA" strokeWidth="2.4" strokeDasharray="6 4" strokeLinecap="round" />
                    <text x="86" y="82" fill="#DDD6FE" fontSize="11" fontWeight="700">左耳尖區</text>
                    <text x="272" y="82" fill="#DDD6FE" fontSize="11" fontWeight="700">右耳尖區</text>

                    {/* Eye Horizontal Calibration Line & Target Reticles (Cyan D_base) */}
                    <line x1="78" y1="226" x2="322" y2="226" stroke="rgba(56,189,248,0.8)" strokeWidth="1.6" strokeDasharray="5 4" />
                    <circle cx="144" cy="226" r="24" fill="none" stroke="#38BDF8" strokeWidth="2.2" />
                    <circle cx="144" cy="226" r="4" fill="#38BDF8" />
                    <circle cx="256" cy="226" r="24" fill="none" stroke="#38BDF8" strokeWidth="2.2" />
                    <circle cx="256" cy="226" r="4" fill="#38BDF8" />
                    <text x="200" y="216" textAnchor="middle" fill="#BAE6FD" fontSize="10.5" fontWeight="700">雙眼水平基線 (D_base)</text>

                    {/* Center Nasal Vertical Line & Muzzle/Whisker Guide */}
                    <line x1="200" y1="138" x2="200" y2="365" stroke="rgba(251,191,36,0.75)" strokeWidth="1.4" strokeDasharray="4 4" />
                    <path d="M 164 294 Q 200 342 236 294" fill="none" stroke="#FBBF24" strokeWidth="2" strokeDasharray="5 3" />
                    <ellipse cx="200" cy="306" rx="88" ry="44" fill="none" stroke="rgba(52,211,153,0.55)" strokeWidth="1.5" strokeDasharray="4 5" />
                  </svg>
                )}

                {cameraStatus === 'fallback' && (
                  <div className="fgs-viewfinder__fallback">
                    <div className="fgs-viewfinder__fallback-card">
                      <strong>鏡頭待開啟或裝置無即時視訊</strong>
                      <p>可使用原生手機相機對齊輔助線直接拍攝，或重試即時瀏覽器鏡頭</p>
                      <div className="pet-pill-group" style={{ justifyContent: 'center' }}>
                        <label className="btn btn--primary btn--sm" style={{ cursor: 'pointer' }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                            <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                            <circle cx="12" cy="13" r="4" />
                          </svg>
                          <span>呼叫系統相機拍攝</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            hidden
                            disabled={isRunningInference}
                            onChange={(e) => {
                              stopCameraStream();
                              setCameraActive(false);
                              setCameraStatus('idle');
                              void handleFileUpload(e);
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => void startLiveCamera(facingMode)}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                            <path d="M23 4v6h-6" />
                            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                          </svg>
                          重試鏡頭
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="fgs-guide-hint mono-val">
                  {cameraStatus === 'starting'
                    ? '正在啟動相機與對位輔助線...'
                    : '請將毛孩雙眼對齊藍圈 ‧ 雙耳置於紫弧內 ‧ 距離 30–50cm'}
                </div>
              </div>

              <div className="fgs-viewfinder__bar">
                <button
                  type="button"
                  className={guideVisible ? 'fgs-region-pill is-active' : 'fgs-region-pill'}
                  onClick={() => {
                    onTriggerTap?.();
                    setGuideVisible((v) => !v);
                  }}
                >
                  輔助線：{guideVisible ? '開啟' : '關閉'}
                </button>

                {cameraStatus === 'streaming' ? (
                  <button
                    type="button"
                    className={isRunningInference ? 'fgs-shutter-btn is-busy' : 'fgs-shutter-btn'}
                    disabled={isRunningInference}
                    aria-label={isRunningInference ? 'AI 分析中' : '拍攝貓臉快篩照片'}
                    onClick={() => void handleCaptureCameraFrame()}
                  >
                    <span className="fgs-shutter-btn__core" aria-hidden="true">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                        <circle cx="12" cy="13" r="4" />
                      </svg>
                    </span>
                  </button>
                ) : (
                  <label
                    className={isRunningInference ? 'fgs-shutter-btn is-busy' : 'fgs-shutter-btn'}
                    aria-label="拍攝或上傳毛孩正臉照片"
                  >
                    <span className="fgs-shutter-btn__core" aria-hidden="true">
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                        <circle cx="12" cy="13" r="4" />
                      </svg>
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      hidden
                      disabled={isRunningInference}
                      onChange={(e) => {
                        stopCameraStream();
                        setCameraActive(false);
                        setCameraStatus('idle');
                        void handleFileUpload(e);
                      }}
                    />
                  </label>
                )}

                <button
                  type="button"
                  className="fgs-region-pill fgs-viewfinder__flip"
                  onClick={() => void handleFlipCamera()}
                  aria-label={facingMode === 'environment' ? '切換前鏡' : '切換後鏡'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                    <path d="M23 4v6h-6" />
                    <path d="M1 20v-6h6" />
                    <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                  </svg>
                  <span>{facingMode === 'environment' ? '前鏡' : '後鏡'}</span>
                </button>
              </div>
            </div>
          ) : (
            <FGSAnnotationCanvas
              imageUrl={imageUrl}
              landmarks={landmarks}
              selectedPointId={selectedPointId}
              editable={true}
              themeMode={themeMode}
              activeRegionFilter={activeRegionFilter}
              earAspectRatio={avgEar}
              hideBuiltInChrome={true}
              onSelectPoint={setSelectedPointId}
              onUpdateLandmarks={(pts) => {
                setHasManualEdit(true);
                setLandmarks(pts);
              }}
            />
          )}
        </div>

        {/* Upload / Camera / Real AI Trigger Strip */}
        <div className="fgs-dark-actions">
          <div className="pet-pill-group">
            <label className="fgs-region-pill is-active" style={{ cursor: 'pointer' }}>
              <span>{isRunningInference ? 'AI 辨識中...' : '上傳毛孩照片 (真實AI)'}</span>
              <input type="file" accept="image/*" hidden disabled={isRunningInference} onChange={(e) => void handleFileUpload(e)} />
            </label>
            <button type="button" className="fgs-region-pill" onClick={() => void handleToggleCamera()}>
              {cameraActive ? '關閉鏡頭' : '相機拍攝'}
            </button>
          </div>

          <div className="pet-pill-group">
            <button
              type="button"
              className="fgs-region-pill"
              disabled={isRunningInference}
              onClick={() => void handleAnalyzeCurrentPhoto()}
            >
              {isRunningInference ? '推論中...' : '立即 AI 分析此圖'}
            </button>
            {[
              { id: 'baseline_0' as const, label: '0分範本' },
              { id: 'pain_alert_5' as const, label: '5分範本' },
            ].map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={!inferenceMeta.isRealAi && presetMode === preset.id ? 'fgs-region-pill is-active' : 'fgs-region-pill'}
                onClick={() => handleSelectPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Overlapping White Clinical Sheet */}
      <section className="fgs-overlapping-sheet" aria-labelledby="fgs-score-heading">
        <div className="fgs-sheet-handle" aria-hidden="true" />

        {/* Pet Feature Passport Compact Status Strip */}
        <div className="stitch-pet-row" style={{ marginBottom: '2px' }}>
          <span className="brand-subtitle" style={{ fontSize: '12px' }}>
            個體護照：已登錄{' '}
            <strong className="mono-val">{selectedPet.trait_passport?.traits.length ?? 0}</strong> 項專屬特徵
          </span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              onTriggerTap?.();
              setPassportDrawerOpen(true);
            }}
          >
            管理個體特徵護照
          </button>
        </div>

        {/* Tier 1: Hard Reject Card — Never guess a fake pain score */}
        {isHardRejected && aiReport ? (
          <div className="fgs-gate-card fgs-gate-card--reject" role="alert">
            <h1 id="fgs-score-heading" style={{ fontSize: '18px', fontWeight: 800 }}>
              拍攝條件不足，無法判讀
            </h1>
            <p style={{ fontSize: '13.5px', lineHeight: 1.55 }}>
              {aiReport.quality_gate.retake_guidance || aiReport.visual_findings}
            </p>
            {aiReport.quality_gate.reasons.length > 0 && (
              <div className="pet-pill-group">
                {aiReport.quality_gate.reasons.map((r) => (
                  <span key={r} className="status-chip status-chip--red">
                    {QUALITY_REASON_LABELS[r] || r}
                  </span>
                ))}
              </div>
            )}
            <p style={{ fontSize: '12px', opacity: 0.9 }}>
              為避免把環境光影、閃光燈反光或打哈欠瞬間誤判為毛孩疼痛，系統不會勉強輸出 FGS 分數。
            </p>
            <div className="split-grid-2">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  onTriggerTap?.();
                  void startLiveCamera(facingMode);
                }}
              >
                開啟輔助線相機重拍
              </button>
              <label className="btn" style={{ cursor: 'pointer' }}>
                <span>重新選擇清晰照片</span>
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  disabled={isRunningInference}
                  onChange={(e) => void handleFileUpload(e)}
                />
              </label>
            </div>
          </div>
        ) : (
          <>
            {/* Tier 2: Soft Caution Card — Score shown with explicit uncertainty reminder */}
            {isSoftCaution && aiReport && (
              <div className="fgs-gate-card fgs-gate-card--caution" role="status">
                <div className="stitch-pet-row">
                  <strong style={{ fontSize: '13.5px' }}>拍攝條件提醒 · 結果僅供參考</strong>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      onTriggerTap?.();
                      void startLiveCamera(facingMode);
                    }}
                  >
                    補拍更清晰照片
                  </button>
                </div>
                <p style={{ fontSize: '12.5px', lineHeight: 1.45 }}>
                  {aiReport.quality_gate.retake_guidance}
                </p>
                {aiReport.quality_gate.reasons.length > 0 && (
                  <div className="pet-pill-group">
                    {aiReport.quality_gate.reasons.map((r) => (
                      <span key={r} className="status-chip status-chip--yellow">
                        {QUALITY_REASON_LABELS[r] || r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="fgs-score-header">
              <div>
                <div className="pet-pill-group">
                  <h1 id="fgs-score-heading" className="fgs-score-big mono-val">
                    FGS {effectiveScores.total}/10
                  </h1>
                  <span
                    className={
                      effectiveUrgency === 'red'
                        ? 'status-chip status-chip--red'
                        : effectiveUrgency === 'yellow'
                          ? 'status-chip status-chip--yellow'
                          : 'status-chip status-chip--green'
                    }
                  >
                    {effectiveUrgency === 'red'
                      ? '疼痛紅燈警示'
                      : effectiveUrgency === 'yellow'
                        ? '輕度緊繃觀察'
                        : '綠色安全觀察'}
                  </span>
                </div>
                <p className="brand-subtitle" style={{ marginTop: '4px' }}>
                  {effectiveObservation}
                </p>
              </div>

              <div className="fgs-conf-box">
                <span className="fgs-conf-box__label">置信度</span>
                <strong className="fgs-conf-box__val mono-val">{avgConfPct}%</strong>
              </div>
            </div>

            {/* Individual Feature Passport Matched & Excluded Traits */}
            {aiReport && aiReport.matched_known_traits?.length > 0 && (
              <div className="fgs-passport-applied-card">
                <strong style={{ fontSize: '13px', color: 'var(--color-brand-primary)' }}>
                  已套用個體特徵護照（排除以下已知正常特徵）
                </strong>
                {aiReport.matched_known_traits.map((m, idx) => (
                  <div key={`${m.trait_id}-${idx}`} style={{ fontSize: '12px', lineHeight: 1.45 }}>
                    <strong>[{TRAIT_REGION_LABELS[m.region]}] {m.label}</strong>
                    <span className="brand-subtitle"> — {m.exclusion_note}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Actionable New Changes Detected -> 1-Tap Save into Layer 2 Trait Editor */}
            {aiReport && aiReport.suspected_new_changes?.length > 0 && (
              <div className="stitch-subbox">
                <strong style={{ fontSize: '13px' }}>本次觀察到護照未記載之外觀變化</strong>
                {aiReport.suspected_new_changes.map((chg, idx) => (
                  <div key={idx} className="ledger-row" style={{ gap: '8px', alignItems: 'center' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '12.5px', display: 'block' }}>
                        [{TRAIT_REGION_LABELS[chg.region]}] {chg.label}
                      </strong>
                      <span className="brand-subtitle">{chg.note}</span>
                    </div>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => handleOpenAddSuspectedChange(chg)}
                    >
                      加入護照（標記為尚未確認）
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Action Unit Progress Deconstruction Box */}
            <div className="fgs-au-card">
              <div className="stitch-pet-row">
                <span className="stitch-list-title">表情動作單元解構 (FGS 5-AU)</span>
                <span className="stitch-list-count mono-val">
                  {inferenceMeta.provider}
                  {inferenceMeta.latencyMs > 0 ? ` · ${inferenceMeta.latencyMs}ms` : ''}
                </span>
              </div>

              <div className="au-meter-list">
                <div className="au-meter-row">
                  <div className="au-meter-head">
                    <span className="fgs-au-label">
                      <span className="fgs-dot fgs-dot--ear" aria-hidden="true" />
                      雙耳位置 (Ear Position · {geoEval.metrics.meanEarAngleDeg}°)
                    </span>
                    <span className="mono-val">{effectiveScores.ear} / 2</span>
                  </div>
                  <div className="au-meter-track">
                    <div className="au-meter-fill--ear" style={{ width: `${earFillPct}%` }} />
                  </div>
                </div>

                <div className="au-meter-row">
                  <div className="au-meter-head">
                    <span className="fgs-au-label">
                      <span className="fgs-dot fgs-dot--eye" aria-hidden="true" />
                      眼眶收緊度 (Orbital · EAR {geoEval.metrics.meanEAR.toFixed(2)})
                    </span>
                    <span className="mono-val">{effectiveScores.orbital} / 2</span>
                  </div>
                  <div className="au-meter-track">
                    <div className="au-meter-fill--eye" style={{ width: `${orbitalFillPct}%` }} />
                  </div>
                </div>

                <div className="au-meter-row">
                  <div className="au-meter-head">
                    <span className="fgs-au-label">
                      <span className="fgs-dot fgs-dot--whisker" aria-hidden="true" />
                      口鼻與鬍鬚緊張度 (Muzzle {effectiveScores.muzzle}/2 · Whisker {effectiveScores.whisker}/2 · Head {effectiveScores.head}/2)
                    </span>
                    <span className="mono-val">
                      {effectiveScores.muzzle + effectiveScores.whisker + effectiveScores.head} / 6
                    </span>
                  </div>
                  <div className="au-meter-track">
                    <div className="au-meter-fill--whisker" style={{ width: `${whiskerFillPct}%` }} />
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        <p className="brand-subtitle">
          活躍引擎：<strong className="mono-val">{inferenceMeta.model}</strong> ‧ 參考 Feline Grimace Scale 規範，拖曳畫布任一點位可即時重算，非獸醫醫療診斷。
        </p>

        {/* AI Triage Context Forward Highlight Panel */}
        <div className="fgs-ai-forward-card">
          <span className="fgs-ai-forward-badge">
            自動掛載雲端病歷 Context (最新 FGS / 飲水紀錄 / 血檢指標)
          </span>
          <div className="stitch-pet-row">
            <strong style={{ fontSize: '15px' }}>AI 智慧問診深入分析</strong>
            <span className="stitch-list-count mono-val">Live LLM</span>
          </div>
          <p className="brand-subtitle">
            先儲存本次檢測結果，再帶入 AI 問診室由真實大語言模型結合病歷提供分流與居家照護建議。
          </p>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            disabled={isHardRejected}
            onClick={() => {
              handleSaveRecordToStore();
              navigate('/app/chat');
            }}
          >
            <span>儲存並進入 AI 智慧問診</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>

        <div className="split-grid-2">
          <button
            type="button"
            className="stitch-soft-action"
            disabled={isHardRejected}
            onClick={handleSaveRecordToStore}
          >
            儲存至雲端健康紀錄
          </button>
          <button
            type="button"
            className="stitch-soft-action"
            disabled={isHardRejected}
            onClick={handleDispatchEmergencyReferral}
          >
            產出獸醫轉診摘要
          </button>
        </div>

        <button
          type="button"
          className="btn"
          disabled={isHardRejected}
          onClick={handleSaveAsHealthyBaseline}
        >
          設為 {selectedPet.short_name || selectedPet.name} 0 分健康基線
        </button>
      </section>

      <PetPassportDrawer
        open={passportDrawerOpen}
        pet={selectedPet}
        onClose={() => setPassportDrawerOpen(false)}
        onSavePassport={async (updatedPassport: PetFeaturePassport) => {
          await carelinkStore.updatePetPassport(selectedPet.id, updatedPassport, {
            passportCompleted: true,
          });
          await refreshWorkspace();
          onPetUpdated();
          onNotify?.(
            `已更新「${selectedPet.short_name || selectedPet.name}」個體特徵護照`,
            'AI 下次快篩時會直接套用最新設定'
          );
        }}
        onTriggerTap={onTriggerTap}
        onTriggerConfirm={onTriggerConfirm}
        onNotify={onNotify}
      />

      <TraitEditorSheet
        open={changeEditorOpen}
        petId={selectedPet.id}
        initialTrait={pendingChangeTrait}
        onClose={() => setChangeEditorOpen(false)}
        onApplyTrait={(t) => void handleSaveAddedTrait(t)}
        onTriggerTap={onTriggerTap}
        onNotify={onNotify}
      />
    </>
  );
};
