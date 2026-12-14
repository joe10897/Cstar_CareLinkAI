/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
export type TraitStatus =
  | 'congenital'
  | 'stable_long_term'
  | 'vet_cleared_change'
  | 'unverified';

export type TraitRegion =
  | 'whisker'
  | 'ear'
  | 'eye'
  | 'nose_muzzle'
  | 'coat_skin'
  | 'other';

export interface TraitNormalRange {
  relaxed: string;
  alertOrEating?: string;
  symmetryNote?: string;
  contextNote?: string;
}

export interface PetIndividualTrait {
  id: string;
  region: TraitRegion;
  label: string;
  status: TraitStatus;
  excludeFromPainScore: boolean;
  normalRange: TraitNormalRange;
  evidenceImageUrl?: string;
  vetClearedNote?: string;
  updatedAt: string;
}

export interface PetFeaturePassport {
  version: 1;
  frontFaceImageUrl: string;
  sideProfileImageUrl?: string;
  captureEnvironment?: string;
  aiExtractedSummary: string;
  traits: PetIndividualTrait[];
  normalRangesSummary: {
    whiskers: string;
    ears: string;
    eyes: string;
    muzzleAndNose: string;
  };
  updatedAt: string;
}

export type PhotoQualityLevel = 'pass' | 'soft_caution' | 'hard_reject';

export type PhotoQualityReason =
  | 'no_animal_face'
  | 'severe_blur'
  | 'low_light_or_backlit'
  | 'flash_glare'
  | 'extreme_angle'
  | 'yawning_or_grooming'
  | 'minor_occlusion'
  | 'slight_angle'
  | 'dim_lighting';

export interface FgsQualityGate {
  level: PhotoQualityLevel;
  reasons: PhotoQualityReason[];
  retake_guidance: string;
}

export interface MatchedKnownTrait {
  trait_id: string;
  label: string;
  region: TraitRegion;
  exclusion_note: string;
}

export interface SuspectedNewChange {
  region: TraitRegion;
  label: string;
  note: string;
}

export const TRAIT_STATUS_META: Record<
  TraitStatus,
  {
    label: string;
    shortLabel: string;
    description: string;
    chipClass: string;
  }
> = {
  congenital: {
    label: '出生或幼年時就存在',
    shortLabel: '天生特徵',
    description: '屬個體天生外觀，快篩時自動排除疼痛異常警示',
    chipClass: 'status-chip status-chip--green',
  },
  stable_long_term: {
    label: '長期穩定存在',
    shortLabel: '長期穩定',
    description: '長期觀察無明顯惡化之日常特徵，列入正常基準範圍',
    chipClass: 'status-chip status-chip--green',
  },
  vet_cleared_change: {
    label: '曾經改變，但獸醫確認屬正常',
    shortLabel: '獸醫核可正常',
    description: '如舊傷癒合無毛或疤痕等，已由獸醫評估確認屬正常個體差異',
    chipClass: 'status-chip status-chip--yellow',
  },
  unverified: {
    label: '尚未確認',
    shortLabel: '尚未確認',
    description: '新觀察到或待獸醫確認之變化，快篩時保留追蹤提醒',
    chipClass: 'status-chip status-chip--red',
  },
};

export const TRAIT_REGION_LABELS: Record<TraitRegion, string> = {
  whisker: '鬍鬚',
  ear: '耳朵',
  eye: '眼睛',
  nose_muzzle: '口鼻與鼻頭',
  coat_skin: '毛髮與皮膚',
  other: '其他臉部特徵',
};

export const QUALITY_REASON_LABELS: Record<PhotoQualityReason, string> = {
  no_animal_face: '未偵測到完整清晰的犬貓臉部',
  severe_blur: '畫面晃動或失焦嚴重，五官邊緣無法辨識',
  low_light_or_backlit: '環境過暗或逆光嚴重，缺乏有效細節',
  flash_glare: '閃光燈造成強反光／瞳孔過曝，影響眼眶與鬍鬚判讀',
  extreme_angle: '拍攝角度過低（仰拍）或過於側偏／俯拍，比例嚴重失真',
  yawning_or_grooming: '毛孩正在打哈欠、舔毛或張口，暫時改變五官形狀',
  minor_occlusion: '長毛、前景物或手部輕微遮擋局部五官',
  slight_angle: '鏡頭略微側偏，建議下次保持正面平視以提升精準度',
  dim_lighting: '光線略微偏暗，細節對比度稍低',
};

export const REGION_RANGE_PRESETS: Record<
  TraitRegion,
  {
    relaxedOptions: string[];
    alertOptions: string[];
    symmetryOptions: string[];
    contextOptions: string[];
  }
> = {
  whisker: {
    relaxedOptions: [
      '長而自然微幅下垂弧度',
      '雙側平緩微彎向外伸展',
      '尾端較軟自然垂落於頰側',
    ],
    alertOptions: [
      '警覺或進食時稍微向前集中，屬日常動態變化',
      '聞氣味時兩側鬍鬚輕微張開',
    ],
    symmetryOptions: [
      '左右鬍鬚曲線大致對稱，不同頭角時透視長度會自然不同',
      '左側鬍鬚天生較右側略低約 5 度',
    ],
    contextOptions: [
      '室內暖黃光下對比度略低，進食後常微向前聚攏',
      '不同照護者靠近時可能略微收攏但表情仍放鬆',
    ],
  },
  ear: {
    relaxedOptions: [
      '雙耳自然立正微微向前敞開',
      '雙耳放鬆時耳根間距寬鬆、角度略外偏',
      '單側耳尖天生微彎或有剪耳缺角',
    ],
    alertOptions: [
      '聽見聲音或環境有人移動時會短暫轉向音源',
      '進食或專注時雙耳略向前傾',
    ],
    symmetryOptions: [
      '左右耳形狀或高度天生略有微幅差異（屬正常）',
      '低頭或側偏時遠側耳朵在視覺上顯得較窄屬正常透視',
    ],
    contextOptions: [
      '陌生訪客在場時耳朵較容易警覺轉動',
      '剛睡醒時雙耳偶有短暫半垂屬放鬆狀態',
    ],
  },
  eye: {
    relaxedOptions: [
      '平靜休憩時自然半瞇或柔和微張',
      '雙眼圓潤明亮，上眼瞼弧度自然平順',
    ],
    alertOptions: [
      '注視玩具或食物時瞳孔與眼裂明顯放大',
      '強光環境下會自然微瞇保護眼睛',
    ],
    symmetryOptions: [
      '雙眼天生開合比例大致對稱',
      '單側天生眼裂略小或曾有舊傷痕但不紅腫流淚',
    ],
    contextOptions: [
      '午後陽光強時雙眼自然略瞇，非眼眶疼痛緊繃',
      '剛睡醒 5 分鐘內眼神較慵懶半閉',
    ],
  },
  nose_muzzle: {
    relaxedOptions: [
      '鼻頭有固定色塊或斑點，口鼻輪廓平順飽滿',
      '唇線柔和闭合，無向內緊縮或扁平拉扯',
    ],
    alertOptions: [
      '進食後舔嘴或嗅聞時鼻翼與頰墊輕微牽動',
      '呼嚕放鬆時嘴角略微飽滿外擴',
    ],
    symmetryOptions: [
      '鼻面花紋左右不對稱屬天生毛色／色塊分佈',
      '鬍鬚墊飽滿度於不同頭部側角略有視覺差異',
    ],
    contextOptions: [
      '進食後口周毛髮微濕屬正常清潔狀態',
    ],
  },
  coat_skin: {
    relaxedOptions: [
      '局部天生稀疏或舊傷癒合後無毛，皮膚乾燥無紅腫',
      '長毛自然垂落覆蓋兩頰與耳根邊緣',
    ],
    alertOptions: [
      '緊張或受驚時背毛與頰側毛髮可能短暫蓬起',
    ],
    symmetryOptions: [
      '左右臉頰或眼周毛色斑紋呈自然不對稱分佈',
    ],
    contextOptions: [
      '換毛季前後毛量蓬鬆度與臉型輪廓感會略有不同',
    ],
  },
  other: {
    relaxedOptions: [
      '日常舒服放鬆下呈現穩定外觀基準',
    ],
    alertOptions: [
      '專注或進食時可能隨表情肌肉自然變化',
    ],
    symmetryOptions: [
      '左右兩側存在穩定可預期的微幅不對稱',
    ],
    contextOptions: [
      '不同照護者與光線下僅呈現輕微視覺差異',
    ],
  },
};

export function shouldExcludeByDefault(status: TraitStatus): boolean {
  return status !== 'unverified';
}

export function createEmptyPassport(frontFaceImageUrl = ''): PetFeaturePassport {
  return {
    version: 1,
    frontFaceImageUrl,
    aiExtractedSummary: '',
    traits: [],
    normalRangesSummary: {
      whiskers: '日常自然放鬆微弧度，無前傾緊繃',
      ears: '雙耳自然立正或平緩微張',
      eyes: '眼眶柔和明亮，放鬆與警覺開合對稱',
      muzzleAndNose: '口鼻輪廓平順柔和，無緊繃扁平',
    },
    updatedAt: new Date().toISOString(),
  };
}
