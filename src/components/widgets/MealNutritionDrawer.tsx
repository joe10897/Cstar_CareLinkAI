/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/* Hallmark · pre-emit critique: P5 H5 E5 S5 R5 V5 */
import React, { useEffect, useState } from 'react';
import { BottomSheetDrawer } from '../overlays/BottomSheetDrawer';
import type {
  DailyCareLog,
  MealEntry,
  MealFoodType,
  PetProfile,
} from '../../services/carelinkStore';
import { apiClient, type FoodLabelAiResponse } from '../../services/apiClient';
import { compressImageFileToDataUrl } from '../../utils/imageResize';

export interface MealNutritionDrawerProps {
  open: boolean;
  onClose: () => void;
  selectedPet: PetProfile;
  careLog: DailyCareLog;
  onUpdateCareLog: (patch: Partial<DailyCareLog>) => void;
  onTriggerTap: () => void;
  onTriggerConfirm: () => void;
  onNotify: (msg: string, detail?: string) => void;
  initialTab?: 'log' | 'label';
}

export const FOOD_TYPE_META: Record<MealFoodType, { label: string; shortLabel: string }> = {
  dry: { label: '乾糧', shortLabel: '乾糧' },
  canned: { label: '主食罐', shortLabel: '主食罐' },
  wet: { label: '濕食 / 副食罐', shortLabel: '濕食' },
  freeze_dried: { label: '凍乾 / 生食', shortLabel: '凍乾' },
};

const OFFERED_PRESETS = [30, 50, 80, 100] as const;
const EATEN_PCT_OPTIONS = [
  { pct: 100, label: '完食 100%' },
  { pct: 75, label: '3/4' },
  { pct: 50, label: '一半 50%' },
  { pct: 25, label: '少量 25%' },
  { pct: 0, label: '未吃 0%' },
] as const;

export const MealNutritionDrawer: React.FC<MealNutritionDrawerProps> = ({
  open,
  onClose,
  selectedPet,
  careLog,
  onUpdateCareLog,
  onTriggerTap,
  onTriggerConfirm,
  onNotify,
  initialTab = 'log',
}) => {
  const [activeTab, setActiveTab] = useState<'log' | 'label'>(initialTab);
  const [foodType, setFoodType] = useState<MealFoodType>('canned');
  const [labelName, setLabelName] = useState<string>('');
  const [offeredG, setOfferedG] = useState<string>('80');
  const [eatenPct, setEatenPct] = useState<number>(100);
  const [targetGInput, setTargetGInput] = useState<string>(String(careLog.meal_target_g ?? 150));

  const [labelPreviewUrl, setLabelPreviewUrl] = useState<string | null>(null);
  const [labelLoading, setLabelLoading] = useState<boolean>(false);
  const [labelResult, setLabelResult] = useState<FoodLabelAiResponse | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTargetGInput(String(careLog.meal_target_g ?? 150));
      setActiveTab(initialTab);
    }
  }, [open, initialTab, selectedPet.id, careLog.meal_target_g]);

  const meals = careLog.meals || [];
  const totalEatenG = meals.reduce((sum, m) => sum + m.eaten_g, 0);
  const mealTargetG = careLog.meal_target_g ?? 150;
  const currentEatenG = Math.round(((Number(offeredG) || 0) * eatenPct) / 100);

  const handleSaveTargetG = (): void => {
    const next = Math.max(20, Math.min(1500, Math.round(Number(targetGInput) || 150)));
    setTargetGInput(String(next));
    onTriggerConfirm();
    onUpdateCareLog({ meal_target_g: next });
    onNotify(`已更新每日目標食量為 ${next} g`);
  };

  const handleAddMealEntry = (): void => {
    const offeredNum = Math.max(5, Math.min(1000, Math.round(Number(offeredG) || 50)));
    const eatenNum = Math.round((offeredNum * eatenPct) / 100);
    const nowTime = new Date().toTimeString().slice(0, 5);
    const entry: MealEntry = {
      id: `meal-${Date.now().toString().slice(-6)}`,
      food_type: foodType,
      label_name: labelName.trim() || FOOD_TYPE_META[foodType].label,
      offered_g: offeredNum,
      eaten_pct: eatenPct,
      eaten_g: eatenNum,
      recorded_at: nowTime,
      suitability: labelResult?.suitability,
    };

    const nextMeals = [entry, ...meals];
    const nextTotal = nextMeals.reduce((sum, m) => sum + m.eaten_g, 0);
    const nextAppetite: 'normal' | 'half' | 'refused' =
      nextTotal <= 0 ? 'refused' : nextTotal < mealTargetG * 0.55 ? 'half' : 'normal';

    onTriggerConfirm();
    onUpdateCareLog({
      meals: nextMeals,
      appetite: nextAppetite,
    });
    setLabelName('');
    onNotify(
      `已記錄 ${FOOD_TYPE_META[foodType].label} 實吃 ${eatenNum} g`,
      `今日累計 ${nextTotal} / ${mealTargetG} g`
    );
  };

  const handleRemoveMeal = (mealId: string): void => {
    const nextMeals = meals.filter((m) => m.id !== mealId);
    const nextTotal = nextMeals.reduce((sum, m) => sum + m.eaten_g, 0);
    const nextAppetite: 'normal' | 'half' | 'refused' =
      nextMeals.length === 0
        ? careLog.appetite
        : nextTotal <= 0
        ? 'refused'
        : nextTotal < mealTargetG * 0.55
        ? 'half'
        : 'normal';
    onTriggerTap();
    onUpdateCareLog({ meals: nextMeals, appetite: nextAppetite });
  };

  const handleScanFoodLabel = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLabelError(null);
    setLabelResult(null);
    setLabelLoading(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1080, 0.85);
      setLabelPreviewUrl(dataUrl);
      const res = await apiClient.analyzeFoodLabelWithAI({
        imageDataUrl: dataUrl,
        foodType,
        petId: selectedPet.id,
        petSpecies: selectedPet.species,
        petName: selectedPet.short_name || selectedPet.name,
        petAgeLabel: selectedPet.age_label,
        petWeightKg: careLog.weight_kg,
        chronicConditions: selectedPet.chronic_conditions,
      });
      setLabelResult(res);
      onTriggerConfirm();
    } catch (err) {
      setLabelError(err instanceof Error ? err.message : '成分表 AI 辨識失敗，請對焦包裝成分欄重試');
    } finally {
      setLabelLoading(false);
      e.target.value = '';
    }
  };

  const handleApplyLabelToMeal = (): void => {
    if (!labelResult) return;
    setFoodType(labelResult.detected_food_type);
    setLabelName(labelResult.product_name);
    const suggestedPerMeal = Math.max(20, Math.round(labelResult.recommended_daily_g / 2));
    setOfferedG(String(suggestedPerMeal));
    setTargetGInput(String(labelResult.recommended_daily_g));
    onUpdateCareLog({ meal_target_g: labelResult.recommended_daily_g });
    setActiveTab('log');
    onTriggerTap();
    onNotify(`已帶入「${labelResult.product_name}」與建議份量`);
  };

  return (
    <BottomSheetDrawer
      open={open}
      onClose={onClose}
      title="餐食紀錄與成分表 AI 鑑定"
      subtitle="支援乾糧、主食罐、濕食與凍乾分類，並依 AAFCO 公版營養基準檢測成分表"
    >
      <div className="ledger-list">
        {/* Top Tab Switcher */}
        <div className="split-grid-2">
          <button
            type="button"
            className={activeTab === 'log' ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
            onClick={() => {
              onTriggerTap();
              setActiveTab('log');
            }}
          >
            餐食分類與份量打卡
          </button>
          <button
            type="button"
            className={activeTab === 'label' ? 'btn btn--primary btn--sm' : 'btn btn--sm'}
            onClick={() => {
              onTriggerTap();
              setActiveTab('label');
            }}
          >
            拍成分表 AI 鑑定
          </button>
        </div>

        {activeTab === 'log' ? (
          <>
            {/* Custom Daily Target Grams */}
            <div className="stitch-subbox">
              <div className="stitch-pet-row">
                <strong style={{ fontSize: '12.5px' }}>每日目標餐食量 (g)</strong>
                <span className="status-chip status-chip--green mono-val">
                  今日已吃 {totalEatenG} / {mealTargetG} g
                </span>
              </div>
              <div className="inline-input-row" style={{ marginTop: '6px' }}>
                <input
                  type="number"
                  min={20}
                  max={1500}
                  step={5}
                  className="input-field mono-val"
                  aria-label="每日餐食目標克數"
                  value={targetGInput}
                  onChange={(e) => setTargetGInput(e.target.value)}
                />
                <button type="button" className="btn btn--sm" onClick={handleSaveTargetG}>
                  儲存目標
                </button>
              </div>
            </div>

            {/* Add Meal Entry Form */}
            <div className="stitch-subbox">
              <strong style={{ fontSize: '12.5px' }}>新增一餐（選擇分類與實吃量）</strong>

              <div className="preset-chip-row" style={{ marginTop: '6px' }}>
                {(Object.keys(FOOD_TYPE_META) as MealFoodType[]).map((ft) => (
                  <button
                    key={ft}
                    type="button"
                    className={foodType === ft ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
                    onClick={() => {
                      onTriggerTap();
                      setFoodType(ft);
                    }}
                  >
                    {FOOD_TYPE_META[ft].label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                className="input-field"
                style={{ marginTop: '8px' }}
                placeholder="品牌或口味（選填，例如：鮮雞低磷主食罐）"
                value={labelName}
                onChange={(e) => setLabelName(e.target.value)}
              />

              <div style={{ marginTop: '8px' }}>
                <span className="brand-subtitle">給予份量 (g)：</span>
                <div className="preset-chip-row" style={{ marginTop: '4px' }}>
                  {OFFERED_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={Number(offeredG) === g ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
                      onClick={() => setOfferedG(String(g))}
                    >
                      {g}g
                    </button>
                  ))}
                  <input
                    type="number"
                    min={5}
                    max={1000}
                    className="input-field mono-val"
                    style={{ width: '82px', padding: '6px 8px' }}
                    aria-label="給予克數"
                    value={offeredG}
                    onChange={(e) => setOfferedG(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ marginTop: '8px' }}>
                <span className="brand-subtitle">實際吃掉比例：</span>
                <div className="preset-chip-row" style={{ marginTop: '4px' }}>
                  {EATEN_PCT_OPTIONS.map((opt) => (
                    <button
                      key={opt.pct}
                      type="button"
                      className={eatenPct === opt.pct ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
                      onClick={() => setEatenPct(opt.pct)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className="btn btn--primary"
                style={{ marginTop: '10px', width: '100%' }}
                onClick={handleAddMealEntry}
              >
                記錄此餐（實吃 {currentEatenG} g）
              </button>
            </div>

            {/* Today's Meal List */}
            {meals.length > 0 && (
              <div className="stitch-subbox">
                <strong style={{ fontSize: '12.5px' }}>今日餐食明細 ({meals.length} 餐)</strong>
                <div className="meal-history-list">
                  {meals.map((item) => (
                    <div key={item.id} className="meal-history-row">
                      <div style={{ minWidth: 0 }}>
                        <div className="meal-history-row__title">
                          <span className="status-chip status-chip--green">
                            {FOOD_TYPE_META[item.food_type].shortLabel}
                          </span>
                          <strong>{item.label_name}</strong>
                        </div>
                        <span className="brand-subtitle mono-val">
                          {item.recorded_at} ‧ 給 {item.offered_g}g ‧ 實吃 {item.eaten_g}g ({item.eaten_pct}%)
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn--sm"
                        aria-label={`刪除 ${item.label_name}`}
                        onClick={() => handleRemoveMeal(item.id)}
                      >
                        移除
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          /* Food Ingredient Label AI Scanner Tab */
          <div className="stitch-subbox">
            <strong style={{ fontSize: '13px' }}>
              拍成分表 AI 營養鑑定（內建 {selectedPet.species === 'cat' ? '貓咪' : '犬隻'} AAFCO 公版基準）
            </strong>
            <p className="brand-subtitle">
              自動換算乾物質比例（粗蛋白、粗脂肪、推估碳水）、核對牛磺酸與貓咪風險成分，並結合{' '}
              {selectedPet.short_name || selectedPet.name} 的體重與病史給予建議。
            </p>

            <div className="preset-chip-row" style={{ marginTop: '6px' }}>
              {(Object.keys(FOOD_TYPE_META) as MealFoodType[]).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  className={foodType === ft ? 'stitch-seg-option is-active' : 'stitch-seg-option'}
                  onClick={() => setFoodType(ft)}
                >
                  {FOOD_TYPE_META[ft].shortLabel}
                </button>
              ))}
            </div>

            <label className="btn btn--primary" style={{ cursor: 'pointer', marginTop: '8px' }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              <span>{labelLoading ? 'AI 正在分析營養標示與成分...' : '拍攝 / 上傳飼料或罐頭成分表'}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                disabled={labelLoading}
                onChange={(e) => void handleScanFoodLabel(e)}
              />
            </label>

            {labelError && <p className="emergency-finder__warn">{labelError}</p>}

            {labelResult && (
              <div className="ai-result-card">
                <div className="ai-result-card__head">
                  {labelPreviewUrl && (
                    <img
                      src={labelPreviewUrl}
                      alt="飼料成分表預覽"
                      className="ai-result-card__thumb"
                    />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="stitch-pet-row">
                      <strong>{labelResult.product_name}</strong>
                      <span
                        className={
                          labelResult.suitability === 'suitable'
                            ? 'status-chip status-chip--green mono-val'
                            : labelResult.suitability === 'caution'
                            ? 'status-chip status-chip--yellow mono-val'
                            : 'status-chip status-chip--red mono-val'
                        }
                      >
                        {labelResult.suitability === 'suitable'
                          ? `適合食用 ${labelResult.suitability_score}分`
                          : labelResult.suitability === 'caution'
                          ? `留意份量 ${labelResult.suitability_score}分`
                          : `不建議主食 ${labelResult.suitability_score}分`}
                      </span>
                    </div>
                    <p className="brand-subtitle mono-val">
                      分類：{FOOD_TYPE_META[labelResult.detected_food_type].label} ‧ 建議每日約{' '}
                      {labelResult.recommended_daily_g}g
                    </p>
                  </div>
                </div>

                {/* Dry Matter Baseline Grid */}
                <div className="nutrition-dm-grid mono-val">
                  <div className="nutrition-dm-cell">
                    <span>粗蛋白 (DM)</span>
                    <strong>
                      {labelResult.dry_matter.protein_dm_pct !== null
                        ? `${labelResult.dry_matter.protein_dm_pct}%`
                        : '未標示'}
                    </strong>
                    <small>公版 ≥ {labelResult.baseline_standard.protein_min_dm}%</small>
                  </div>
                  <div className="nutrition-dm-cell">
                    <span>粗脂肪 (DM)</span>
                    <strong>
                      {labelResult.dry_matter.fat_dm_pct !== null
                        ? `${labelResult.dry_matter.fat_dm_pct}%`
                        : '未標示'}
                    </strong>
                    <small>公版 ≥ {labelResult.baseline_standard.fat_min_dm}%</small>
                  </div>
                  <div className="nutrition-dm-cell">
                    <span>推估碳水 (DM)</span>
                    <strong>
                      {labelResult.dry_matter.carb_dm_pct !== null
                        ? `${labelResult.dry_matter.carb_dm_pct}%`
                        : '未標示'}
                    </strong>
                    <small>理想 &lt; {labelResult.baseline_standard.carb_max_ideal_dm}%</small>
                  </div>
                </div>

                {labelResult.flagged_ingredients.length > 0 && (
                  <div className="nutrition-flags">
                    <strong>需留意成分：</strong>
                    <span>{labelResult.flagged_ingredients.join('、')}</span>
                  </div>
                )}

                <p className="brand-subtitle">{labelResult.ai_summary}</p>

                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={handleApplyLabelToMeal}
                >
                  帶入餐食打卡並套用每日目標 ({labelResult.recommended_daily_g}g)
                </button>
              </div>
            )}

            {/* Always-visible Standard Baseline Reference */}
            <div className="nutrition-ref-box">
              <strong>
                內建 {selectedPet.species === 'cat' ? '貓咪' : '犬隻'} 公版營養基準 (AAFCO / FEDIAF 乾物質)
              </strong>
              <p className="brand-subtitle">
                {selectedPet.species === 'cat'
                  ? '成貓粗蛋白 ≥ 26%（理想 35–55%）、粗脂肪 ≥ 9%、推估碳水理想 < 15%、主食必含牛磺酸；自動過濾洋蔥/大蒜/丙二醇/腎病高磷風險。'
                  : '成犬粗蛋白 ≥ 18%、粗脂肪 ≥ 5.5%、碳水建議 < 45%；自動過濾洋蔥/葡萄/木糖醇/巧克力風險。'}
              </p>
            </div>
          </div>
        )}
      </div>
    </BottomSheetDrawer>
  );
};
