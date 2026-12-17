/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
/**
 * PetPulse AI — Production Cloudflare Workers Full-Stack Edge API
 *
 * Capabilities:
 * - Complete Authentication: Email + PBKDF2-SHA256 Password, Invite Codes (20-30 testers),
 *   HttpOnly Session Cookies + Bearer token fallback, One-Click Demo Sandbox, Admin RBAC.
 * - Cloudflare D1 Relational Persistence: Users, Pets, Daily Care Logs, FGS 48-Pt Scans,
 *   Blood Test OCR Records, AI Chat History, Clinic Referrals, Public Share Packets,
 *   D1-backed Media Objects, User Event Telemetry, and Beta Tester Pricing/Usability Surveys.
 * - Real Multimodal AI Inference: Cloudflare Workers AI (Llama 4 Scout Vision + Mistral Small 3.1
 *   Vision fallback) with optional Gemini 2.5 Flash primary when GEMINI_API_KEY secret is set.
 * - Admin Beta Analytics & CSV/JSON Data Export for 20-30 user validation cohort.
 */

export interface Env {
  DB: D1Database;
  AI: Ai;
  ASSETS: Fetcher;
  APP_NAME?: string;
  APP_ENV?: string;
  REQUIRE_INVITE_CODE?: string;
  WORKERS_AI_VISION_MODEL?: string;
  WORKERS_AI_VISION_FALLBACK_MODEL?: string;
  WORKERS_AI_CHAT_MODEL?: string;
  SESSION_SECRET?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_INVITE_CODE?: string;
  GEMINI_API_KEY?: string;
  LINE_CHANNEL_ID?: string;
}

interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  role: 'owner' | 'sitter' | 'admin';
  invite_code_used: string | null;
  cohort_label: string;
  is_demo: boolean;
  created_at: string;
  last_login_at: string;
}

type TraitStatus = 'congenital' | 'stable_long_term' | 'vet_cleared_change' | 'unverified';
type TraitRegion = 'whisker' | 'ear' | 'eye' | 'nose_muzzle' | 'coat_skin' | 'other';
type PhotoQualityLevel = 'pass' | 'soft_caution' | 'hard_reject';
type PhotoQualityReason =
  | 'no_animal_face'
  | 'severe_blur'
  | 'low_light_or_backlit'
  | 'flash_glare'
  | 'extreme_angle'
  | 'yawning_or_grooming'
  | 'minor_occlusion'
  | 'slight_angle'
  | 'dim_lighting';

interface TraitNormalRange {
  relaxed: string;
  alertOrEating?: string;
  symmetryNote?: string;
  contextNote?: string;
}

interface PetIndividualTrait {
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

interface PetFeaturePassport {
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

interface FgsQualityGate {
  level: PhotoQualityLevel;
  reasons: PhotoQualityReason[];
  retake_guidance: string;
}

const VALID_TRAIT_REGIONS = new Set<TraitRegion>([
  'whisker',
  'ear',
  'eye',
  'nose_muzzle',
  'coat_skin',
  'other',
]);

const VALID_TRAIT_STATUSES = new Set<TraitStatus>([
  'congenital',
  'stable_long_term',
  'vet_cleared_change',
  'unverified',
]);

const HARD_REJECT_REASONS = new Set<PhotoQualityReason>([
  'no_animal_face',
  'severe_blur',
  'low_light_or_backlit',
  'flash_glare',
  'extreme_angle',
  'yawning_or_grooming',
]);

const ALL_QUALITY_REASONS = new Set<PhotoQualityReason>([
  'no_animal_face',
  'severe_blur',
  'low_light_or_backlit',
  'flash_glare',
  'extreme_angle',
  'yawning_or_grooming',
  'minor_occlusion',
  'slight_angle',
  'dim_lighting',
]);

const QUALITY_GUIDANCE_DEFAULTS: Record<PhotoQualityReason, string> = {
  no_animal_face: '畫面中未清楚偵測到犬貓正臉，請對準毛孩正面並靠近至 30–50 公分重新拍攝。',
  severe_blur: '相片晃動或失焦嚴重，請穩定手機待毛孩靜止後重新拍攝。',
  low_light_or_backlit: '環境過暗或背光嚴重，請開啟室內柔和照明並面向光源拍攝。',
  flash_glare: '偵測到閃光燈反光或瞳孔過曝，請關閉閃光燈改以自然光拍攝。',
  extreme_angle: '角度過低仰拍或過於側偏，請與毛孩視線保持平行正面拍攝。',
  yawning_or_grooming: '毛孩正在打哈欠、舔毛或張口，請待放鬆閉嘴平靜後重新拍攝。',
  minor_occlusion: '局部毛髮或前景物稍微遮擋，建議撥開額前雜毛再補拍正面照以提升精準度。',
  slight_angle: '鏡頭略微側偏，已參考個體基線估算，下次建議盡量正對雙眼。',
  dim_lighting: '室內光線略暗，細節對比稍弱，建議於較明亮處複查確認。',
};

function normalizeTraitRegion(raw: unknown): TraitRegion {
  const s = String(raw || '').trim() as TraitRegion;
  return VALID_TRAIT_REGIONS.has(s) ? s : 'other';
}

function normalizeTraitStatus(raw: unknown): TraitStatus {
  const s = String(raw || '').trim() as TraitStatus;
  return VALID_TRAIT_STATUSES.has(s) ? s : 'stable_long_term';
}

function sanitizeQualityGate(
  rawGate: unknown,
  animalDetected: boolean,
  fallbackFlags?: { lighting?: boolean; blur?: boolean; coat?: boolean }
): FgsQualityGate {
  const g = (rawGate && typeof rawGate === 'object' ? rawGate : {}) as {
    level?: unknown;
    reasons?: unknown;
    retake_guidance?: unknown;
  };
  const reasonsRaw = Array.isArray(g.reasons) ? g.reasons : [];
  const reasonsSet = new Set<PhotoQualityReason>();
  for (const r of reasonsRaw) {
    const key = String(r || '').trim() as PhotoQualityReason;
    if (ALL_QUALITY_REASONS.has(key)) reasonsSet.add(key);
  }
  if (!animalDetected) reasonsSet.add('no_animal_face');
  if (fallbackFlags?.blur && reasonsSet.size === 0) reasonsSet.add('severe_blur');
  if (fallbackFlags?.lighting && reasonsSet.size === 0) reasonsSet.add('low_light_or_backlit');
  if (fallbackFlags?.coat && reasonsSet.size === 0) reasonsSet.add('minor_occlusion');

  const reasons = Array.from(reasonsSet);
  const hasHardReason = reasons.some((r) => HARD_REJECT_REASONS.has(r));
  let level: PhotoQualityLevel = 'pass';
  if (!animalDetected || g.level === 'hard_reject' || hasHardReason) {
    level = 'hard_reject';
  } else if (g.level === 'soft_caution' || reasons.length > 0) {
    level = 'soft_caution';
  }

  let guidance =
    typeof g.retake_guidance === 'string' && g.retake_guidance.trim()
      ? g.retake_guidance.trim()
      : '';
  if (!guidance && reasons.length > 0) {
    guidance = QUALITY_GUIDANCE_DEFAULTS[reasons[0]];
  }
  if (!guidance && level === 'hard_reject') {
    guidance = QUALITY_GUIDANCE_DEFAULTS.no_animal_face;
  }
  return { level, reasons, retake_guidance: guidance };
}

function parseStoredPassport(raw: unknown): PetFeaturePassport | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '{}' || trimmed === 'null') return null;
  const parsed = safeJsonParse<Partial<PetFeaturePassport> | null>(trimmed, null);
  if (!parsed || typeof parsed !== 'object') return null;
  if (!parsed.frontFaceImageUrl && (!Array.isArray(parsed.traits) || parsed.traits.length === 0)) {
    return null;
  }
  return {
    version: 1,
    frontFaceImageUrl: String(parsed.frontFaceImageUrl || ''),
    sideProfileImageUrl: parsed.sideProfileImageUrl ? String(parsed.sideProfileImageUrl) : undefined,
    captureEnvironment: parsed.captureEnvironment ? String(parsed.captureEnvironment) : undefined,
    aiExtractedSummary: String(parsed.aiExtractedSummary || ''),
    traits: Array.isArray(parsed.traits) ? parsed.traits : [],
    normalRangesSummary: {
      whiskers: String(parsed.normalRangesSummary?.whiskers || '日常自然放鬆弧度'),
      ears: String(parsed.normalRangesSummary?.ears || '雙耳自然立正微微向前'),
      eyes: String(parsed.normalRangesSummary?.eyes || '眼眶自然柔和明亮'),
      muzzleAndNose: String(parsed.normalRangesSummary?.muzzleAndNose || '口鼻輪廓平順無緊繃'),
    },
    updatedAt: String(parsed.updatedAt || new Date().toISOString()),
  };
}

function buildDemoPassport(petKey: 'miso' | 'latte' | 'yuan', imageUrl: string): PetFeaturePassport {
  const now = '2026-12-01T10:00:00Z';
  if (petKey === 'latte') {
    return {
      version: 1,
      frontFaceImageUrl: imageUrl,
      captureEnvironment: '客廳自然散射光，毛孩平靜趴臥',
      aiExtractedSummary: '橘貓短毛個體基準：鼻頭帶有天生微色素斑點、左耳具穩定剪耳小缺角，放鬆時鬍鬚自然平緩微垂。',
      traits: [
        {
          id: 'trait-latte-nose',
          region: 'nose_muzzle',
          label: '鼻頭固定黑色小斑點與口鼻不對稱花紋',
          status: 'congenital',
          excludeFromPainScore: true,
          normalRange: {
            relaxed: '粉橘鼻頭偏右側有穩定黑色素斑點，無紅腫破皮',
            symmetryNote: '口鼻左右橘白分界本就不對稱',
          },
          updatedAt: now,
        },
        {
          id: 'trait-latte-ear',
          region: 'ear',
          label: '左耳尖天生剪耳微缺角',
          status: 'vet_cleared_change',
          excludeFromPainScore: true,
          vetClearedNote: '領養前結紮剪耳標記，耳緣已完全癒合',
          normalRange: {
            relaxed: '左耳尖輪廓較右耳平切約 4mm，聽覺立耳角度正常',
            symmetryNote: '因缺角導致雙耳頂端高度與尖度視覺微差',
          },
          updatedAt: now,
        },
      ],
      normalRangesSummary: {
        whiskers: '短毛臉頰鬍鬚平直向外自然微微下垂',
        ears: '雙耳自然立正向前，左耳尖具穩定剪耳缺角',
        eyes: '休憩時眼神柔和，強光下略微半瞇',
        muzzleAndNose: '粉橘鼻頭帶天生固定斑點，口唇線自然閉合',
      },
      updatedAt: now,
    };
  }
  if (petKey === 'yuan') {
    return {
      version: 1,
      frontFaceImageUrl: imageUrl,
      captureEnvironment: '居家書房窗邊散射光，安靜坐姿',
      aiExtractedSummary: '赤柴犬個體基準：雙三角立耳自然微向前傾，臉頰毛色具典型裏白漸層。',
      traits: [
        {
          id: 'trait-yuan-ears',
          region: 'ear',
          label: '柴犬雙三角立耳微前傾且耳內厚毛',
          status: 'congenital',
          excludeFromPainScore: true,
          normalRange: {
            relaxed: '雙耳呈穩固正三角向前傾約 15 度',
            alertOrEating: '聽到指令時耳朵迅速前轉對焦',
          },
          updatedAt: now,
        },
      ],
      normalRangesSummary: {
        whiskers: '短硬鬍鬚向外散開，無向下緊貼',
        ears: '天然立耳微向前傾，非疼痛飛機耳',
        eyes: '杏仁狀深褐色雙眼，開合自然對稱',
        muzzleAndNose: '黑色鼻頭與微上揚嘴角弧度',
      },
      updatedAt: now,
    };
  }
  return {
    version: 1,
    frontFaceImageUrl: imageUrl,
    captureEnvironment: '主臥室溫暖柔和光源，咪寶健康放鬆狀態',
    aiExtractedSummary: '長毛布偶貓個體基準：耳根與頰側覆蓋蓬鬆飾毛、長鬍鬚尾端自然微垂，雙眼呈現大而柔和藍眸。',
    traits: [
      {
        id: 'trait-miso-whisker',
        region: 'whisker',
        label: '長鬍鬚尾端天生自然微幅下垂弧度',
        status: 'congenital',
        excludeFromPainScore: true,
        normalRange: {
          relaxed: '長鬍鬚向外伸展且中後段自然輕微下垂，非疼痛前傾緊縮',
          alertOrEating: '進食罐頭或注視逗貓棒時會微幅向前集中，屬正常動態',
          symmetryNote: '左右側臉略偏時視覺下垂角度會有 5–10 度差',
          contextNote: '居家暖光環境拍攝為主，若剛舔完毛髭毛會微濕聚攏',
        },
        updatedAt: now,
      },
      {
        id: 'trait-miso-earhair',
        region: 'coat_skin',
        label: '長毛品種耳根飾毛局部覆蓋耳道邊緣',
        status: 'congenital',
        excludeFromPainScore: true,
        normalRange: {
          relaxed: '白色長飾毛自然蓋住部分內耳邊界，雙耳實則自然立正',
          symmetryNote: '換毛期飾毛蓬鬆度會微幅改變臉部輪廓比例',
        },
        updatedAt: now,
      },
    ],
    normalRangesSummary: {
      whiskers: '較長且尾端柔和自然微垂，放鬆時不繃直向前',
      ears: '耳根被長毛半覆蓋，雙耳平時自然朝前微開',
      eyes: '深藍圓眼，平時柔和放鬆、睡意時微半瞇',
      muzzleAndNose: '深褐色重點面具紋理與飽滿白色頰墊',
    },
    updatedAt: now,
  };
}

function buildPassportPromptContext(passport: PetFeaturePassport | null, petName: string): string {
  if (!passport) {
    return `【個體特徵護照】此毛孩（${petName}）尚未建立自訂特徵護照，請依一般規範謹慎評估並於無法判斷時要求重拍。`;
  }
  const confirmedTraits = (passport.traits || []).filter(
    (t) => t.status !== 'unverified' && t.excludeFromPainScore !== false
  );
  const unverifiedTraits = (passport.traits || []).filter((t) => t.status === 'unverified');
  const traitLines = confirmedTraits
    .slice(0, 8)
    .map(
      (t) =>
        `- [trait_id=${t.id} | 部位=${t.region} | 狀態=${t.status}] 「${t.label}」：放鬆表現=${t.normalRange?.relaxed || '正常'}${t.normalRange?.alertOrEating ? `；警覺/進食=${t.normalRange.alertOrEating}` : ''}${t.normalRange?.symmetryNote ? `；對稱/角度=${t.normalRange.symmetryNote}` : ''}${t.normalRange?.contextNote ? `；情境=${t.normalRange.contextNote}` : ''}${t.vetClearedNote ? `（獸醫核可：${t.vetClearedNote}）` : ''}`
    )
    .join('\n');

  const unverifiedLines =
    unverifiedTraits.length > 0
      ? `\n【待確認觀察項目（未排除，仍需比較是否變化）】：${unverifiedTraits.map((t) => `${t.label}(${t.region})`).join('、')}`
      : '';

  return `【${petName} 專屬個體特徵護照（請務必先對照此個體正常範圍，切勿把天生／穩定／獸醫核可特徵誤判成疼痛！）】
- AI 建檔基準摘要：${passport.aiExtractedSummary || '已建立個人健康放鬆基準'}
- 各區日常正常範圍：
  * 鬍鬚：${passport.normalRangesSummary?.whiskers || '正常'}
  * 耳朵：${passport.normalRangesSummary?.ears || '正常'}
  * 眼睛：${passport.normalRangesSummary?.eyes || '正常'}
  * 口鼻：${passport.normalRangesSummary?.muzzleAndNose || '正常'}
- 已確認屬正常、快篩須排除異常之個體特徵：
${traitLines || '（暫無額外例外條目，請嚴格對照上述四區正常範圍）'}${unverifiedLines}`;
}

async function runVisionQualityGate(
  env: Env,
  imageDataUrl: string
): Promise<{
  animalDetected: boolean;
  detectedSpecies: 'cat' | 'dog' | 'unknown';
  qualityGate: FgsQualityGate;
  literalScene: string;
  provider: string;
  model: string;
}> {
  const systemPrompt = `你是嚴格且誠實的影像拍攝品質檢查員。
請只看這張圖片的實際像素內容，不要猜測圖片外不存在的東西。
只要畫面全黑、全白、空拍、極暗逆光、閃光燈過曝、嚴重晃動模糊、看不到清晰完整的貓/狗正臉（眼睛、耳朵與口鼻），或動物正在打哈欠／舔毛張口，請誠實標註 false / hard_reject。只回傳純 JSON，不加 markdown。`;

  const userPrompt = `檢查這張照片是否適合進行犬貓臉部視覺分析，回傳 JSON：
{
  "literal_scene": "客觀一句話描述畫面實際看見的內容、亮度與物體",
  "has_clear_pet_face": <true 或 false，必須清楚看見貓或狗的雙眼、雙耳與口鼻才能為 true>,
  "detected_species": <"cat" 或 "dog" 或 "unknown">,
  "is_too_dark_or_blank": <true 或 false，全黑/全白/極暗逆光>,
  "has_flash_glare": <true 或 false，閃光燈強烈反光或瞳孔過曝>,
  "is_severe_blur": <true 或 false，晃動或嚴重失焦>,
  "is_extreme_angle": <true 或 false，低角度仰拍或過度側偏>,
  "is_yawning_or_grooming": <true 或 false，正在打哈欠或舔毛張大嘴>,
  "soft_reasons": [<可選 "minor_occlusion", "slight_angle", "dim_lighting">],
  "retake_guidance": "<若有拍攝問題，用繁中明確寫出原因與重拍建議>"
}`;

  const res = await runVisionOrTextAI(env, {
    systemPrompt,
    userPrompt,
    imageDataUrl,
    maxTokens: 240,
    temperature: 0.05,
  });

  const p = extractJsonObject(res.text) || {};
  const literalScene = String(p.literal_scene || '').trim();
  const emptySceneMatch =
    /全黑|一片黑|全白|純色|空白|無內容|沒有任何|沒有貓|沒有狗|看不到.*動物|看不到.*臉|not contain|no animal|no cat|no dog|pitch black|solid black|blank/i.test(
      literalScene
    );

  const reasonsSet = new Set<PhotoQualityReason>();
  const hasClearFace = p.has_clear_pet_face === true && !emptySceneMatch;
  if (!hasClearFace) reasonsSet.add('no_animal_face');
  if (p.is_too_dark_or_blank === true) reasonsSet.add('low_light_or_backlit');
  if (p.has_flash_glare === true) reasonsSet.add('flash_glare');
  if (p.is_severe_blur === true) reasonsSet.add('severe_blur');
  if (p.is_extreme_angle === true) reasonsSet.add('extreme_angle');
  if (p.is_yawning_or_grooming === true) reasonsSet.add('yawning_or_grooming');

  if (Array.isArray(p.soft_reasons)) {
    for (const sr of p.soft_reasons) {
      const k = String(sr || '').trim() as PhotoQualityReason;
      if (ALL_QUALITY_REASONS.has(k)) reasonsSet.add(k);
    }
  }

  const reasons = Array.from(reasonsSet);
  const hasHard = !hasClearFace || reasons.some((r) => HARD_REJECT_REASONS.has(r));
  const level: PhotoQualityLevel = hasHard
    ? 'hard_reject'
    : reasons.length > 0
      ? 'soft_caution'
      : 'pass';

  const guidance =
    typeof p.retake_guidance === 'string' && p.retake_guidance.trim()
      ? p.retake_guidance.trim()
      : reasons.length > 0
        ? QUALITY_GUIDANCE_DEFAULTS[reasons[0]]
        : hasHard
          ? QUALITY_GUIDANCE_DEFAULTS.no_animal_face
          : '';

  const speciesRaw = String(p.detected_species || '').trim();
  const detectedSpecies: 'cat' | 'dog' | 'unknown' =
    speciesRaw === 'cat' || speciesRaw === 'dog' ? speciesRaw : 'unknown';

  return {
    animalDetected: hasClearFace,
    detectedSpecies,
    qualityGate: { level, reasons, retake_guidance: guidance },
    literalScene,
    provider: res.provider,
    model: res.model,
  };
}

const SESSION_COOKIE_NAME = 'petpulse_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14; // 14 days
const MAX_MEDIA_DATA_URL_CHARS = 920_000; // Fits safely under D1 1MB row limit
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Credentials': 'true',
};

function getCorsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (origin) {
    return { ...BASE_CORS_HEADERS, 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }
  return { ...BASE_CORS_HEADERS, 'Access-Control-Allow-Origin': '*' };
}

function jsonResponse(
  request: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return bytesToHex(new Uint8Array(buf));
}

async function hashPasswordPbkdf2(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const salt = saltHex || bytesToHex(saltBytes);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return { hash: bytesToHex(new Uint8Array(bits)), salt };
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function buildSessionCookie(token: string, requestUrl: URL, maxAgeSeconds: number): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (requestUrl.protocol === 'https:') {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function extractSessionToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookies(request.headers.get('Cookie'));
  return cookies[SESSION_COOKIE_NAME] || null;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

async function createSession(
  env: Env,
  userId: string,
  request: Request
): Promise<{ token: string; cookieHeader: string }> {
  const rawToken = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256Hex(rawToken + (env.SESSION_SECRET || 'petpulse-edge-salt'));
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  const ua = (request.headers.get('User-Agent') || '').slice(0, 240);

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, user_agent, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      `sess-${crypto.randomUUID().slice(0, 12)}`,
      userId,
      tokenHash,
      ua,
      now.toISOString(),
      expires.toISOString()
    )
    .run();

  const url = new URL(request.url);
  return {
    token: rawToken,
    cookieHeader: buildSessionCookie(rawToken, url, SESSION_TTL_SECONDS),
  };
}

async function getAuthenticatedUser(request: Request, env: Env): Promise<AuthUser | null> {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken + (env.SESSION_SECRET || 'petpulse-edge-salt'));
  const nowIso = new Date().toISOString();

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.role, u.invite_code_used, u.cohort_label,
            u.is_demo, u.created_at, u.last_login_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
     LIMIT 1`
  )
    .bind(tokenHash, nowIso)
    .first<{
      id: string;
      email: string;
      display_name: string;
      role: 'owner' | 'sitter' | 'admin';
      invite_code_used: string | null;
      cohort_label: string;
      is_demo: number;
      created_at: string;
      last_login_at: string;
    }>();

  if (!row) return null;
  return {
    ...row,
    is_demo: Boolean(row.is_demo),
  };
}

async function logUserEvent(
  env: Env,
  userId: string,
  eventType: string,
  pagePath = '',
  petId = '',
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO user_events (id, user_id, event_type, page_path, pet_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        `evt-${crypto.randomUUID().slice(0, 12)}`,
        userId,
        eventType.slice(0, 64),
        pagePath.slice(0, 180),
        petId.slice(0, 64),
        JSON.stringify(metadata).slice(0, 2000),
        new Date().toISOString()
      )
      .run();
  } catch (err) {
    console.error('Event logging failed:', err);
  }
}

function buildStarterBaselineMetrics() {
  return {
    interOcularBaseDist: 0.24,
    leftEAR: 0.42,
    rightEAR: 0.42,
    meanEAR: 0.42,
    earSymmetryRatio: 0.0,
    leftEarAngleDeg: 18,
    rightEarAngleDeg: 18,
    meanEarAngleDeg: 18,
    earSpanRatio: 2.08,
    muzzleRatio: 1.48,
    muzzleEllipticity: 0.34,
    whiskerForwardAngleDeg: 6,
    headRollAngleDeg: 0,
  };
}

async function seedStarterPetForUser(
  env: Env,
  userId: string,
  petInput?: {
    name?: string;
    species?: 'cat' | 'dog';
    breed?: string;
    age_label?: string;
    weight_kg?: number;
    coat_length?: 'short' | 'long';
    chronic_conditions?: string[];
  }
): Promise<string> {
  const now = new Date().toISOString();
  const petId = `pet-${crypto.randomUUID().slice(0, 10)}`;
  const species = petInput?.species === 'dog' ? 'dog' : 'cat';
  const rawName = (petInput?.name || (species === 'dog' ? '毛寶（Buddy）' : '小橘（Mimi）')).trim();
  const shortName = rawName.split(/[（(]/)[0].trim().slice(0, 12) || rawName.slice(0, 8);
  const breed = (petInput?.breed || (species === 'dog' ? '米克斯犬' : '米克斯貓')).trim();
  const ageLabel = (petInput?.age_label || '7y').trim();
  const weightKg = Number(petInput?.weight_kg) > 0 ? Number(petInput?.weight_kg) : species === 'dog' ? 9.5 : 4.5;
  const coatLength = petInput?.coat_length === 'long' ? 'long' : 'short';
  const conditions =
    Array.isArray(petInput?.chronic_conditions) && petInput.chronic_conditions.length > 0
      ? petInput.chronic_conditions
      : ['居家健康與疼痛定期追蹤'];
  const avatar = species === 'dog' ? '/images/yuanyuan-shiba.jpg' : '/images/latte-ginger.jpg';

  await env.DB.prepare(
    `INSERT INTO pets (
      id, user_id, name, short_name, species, breed, age_label, weight_kg, microchip_id,
      coat_length, birth_date, chronic_conditions_json, baseline_landmarks_json,
      baseline_metrics_json, baseline_image_url, trait_passport_json, passport_completed, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      petId,
      userId,
      rawName,
      shortName,
      species,
      breed,
      ageLabel,
      weightKg,
      '',
      coatLength,
      '2019-06-01',
      JSON.stringify(conditions),
      '[]',
      JSON.stringify(buildStarterBaselineMetrics()),
      avatar,
      '{}',
      0,
      now,
      now
    )
    .run();

  await env.DB.prepare(
    `INSERT INTO daily_care_logs (
      id, user_id, pet_id, log_date, water_ml, water_target_ml, appetite, bristol_scale,
      urine_clumps, subq_fluid_ml, subq_target_ml, weight_kg, med_evening_bp_done,
      memo_text, memo_image_url, sitter_handover_active, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      `care-${crypto.randomUUID().slice(0, 10)}`,
      userId,
      petId,
      todayIsoDate(),
      150,
      species === 'dog' ? 450 : 220,
      'normal',
      4,
      3,
      0,
      100,
      weightKg,
      0,
      '歡迎開始 PetPulse AI 居家照護紀錄！可點擊 +50ml 或立即體驗真實 AI 貓臉快篩。',
      '',
      0,
      now
    )
    .run();

  return petId;
}

async function seedDemoSandboxData(env: Env, userId: string): Promise<void> {
  const now = new Date().toISOString();
  const baseMetrics = JSON.stringify(buildStarterBaselineMetrics());
  const misoId = `pet-${crypto.randomUUID().slice(0, 8)}`;
  const latteId = `pet-${crypto.randomUUID().slice(0, 8)}`;
  const yuanId = `pet-${crypto.randomUUID().slice(0, 8)}`;

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pets (id, user_id, name, short_name, species, breed, age_label, weight_kg, microchip_id, coat_length, birth_date, chronic_conditions_json, baseline_landmarks_json, baseline_metrics_json, baseline_image_url, trait_passport_json, passport_completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, 1, ?, ?)`
    ).bind(
      misoId,
      userId,
      '咪寶（Miso）',
      '咪寶',
      'cat',
      '布偶貓',
      '8y 2m',
      4.82,
      '900138001049281',
      'long',
      '2018-04-12',
      JSON.stringify(['IRIS 腎病第 2 期', '每日皮下點滴']),
      baseMetrics,
      '/images/miso-ragdoll.jpg',
      JSON.stringify(buildDemoPassport('miso', '/images/miso-ragdoll.jpg')),
      now,
      now
    ),
    env.DB.prepare(
      `INSERT INTO pets (id, user_id, name, short_name, species, breed, age_label, weight_kg, microchip_id, coat_length, birth_date, chronic_conditions_json, baseline_landmarks_json, baseline_metrics_json, baseline_image_url, trait_passport_json, passport_completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, 1, ?, ?)`
    ).bind(
      latteId,
      userId,
      '拿鐵（Latte）',
      '拿鐵',
      'cat',
      '橘貓米克斯',
      '13y',
      3.85,
      '900138001083712',
      'short',
      '2013-09-20',
      JSON.stringify(['齒吸收術後照護', '早期腎指數監測']),
      baseMetrics,
      '/images/latte-ginger.jpg',
      JSON.stringify(buildDemoPassport('latte', '/images/latte-ginger.jpg')),
      now,
      now
    ),
    env.DB.prepare(
      `INSERT INTO pets (id, user_id, name, short_name, species, breed, age_label, weight_kg, microchip_id, coat_length, birth_date, chronic_conditions_json, baseline_landmarks_json, baseline_metrics_json, baseline_image_url, trait_passport_json, passport_completed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, 1, ?, ?)`
    ).bind(
      yuanId,
      userId,
      '圓圓（Yuan）',
      '圓圓',
      'dog',
      '赤柴犬',
      '11y',
      9.6,
      '900138001092455',
      'short',
      '2015-02-14',
      JSON.stringify(['退化性關節炎追蹤', '心臟瓣膜定期聽診']),
      baseMetrics,
      '/images/yuanyuan-shiba.jpg',
      JSON.stringify(buildDemoPassport('yuan', '/images/yuanyuan-shiba.jpg')),
      now,
      now
    ),
    env.DB.prepare(
      `INSERT INTO daily_care_logs (id, user_id, pet_id, log_date, water_ml, water_target_ml, appetite, bristol_scale, urine_clumps, subq_fluid_ml, subq_target_ml, weight_kg, med_evening_bp_done, memo_text, memo_image_url, sitter_handover_active, updated_at)
       VALUES (?, ?, ?, ?, 180, 250, 'normal', 4, 3, 100, 100, 4.82, 0, '精神活力良好，呼吸頻率 22 次/分，早餐主食罐 45g 已完食。', '', 1, ?)`
    ).bind(`care-${crypto.randomUUID().slice(0, 8)}`, userId, misoId, todayIsoDate(), now),
    env.DB.prepare(
      `INSERT INTO blood_test_records (id, user_id, pet_id, test_date, clinic_name, analyzer_brand, r2_image_key, image_url, metrics_json, iris_stage, ai_provider, ai_summary, recommended_supplements_json, is_confirmed_by_owner, created_at)
       VALUES (?, ?, ?, '2026-09-12', '沐光伴侶動物內科暨影像中心', 'IDEXX Catalyst', 'demo/blood-0912.jpg', '', ?, 'Stage 2', 'demo-seed', '跨院檢驗顯示 CREA 2.5 mg/dL、SDMA 16 µg/dL，建議維持飲水與低磷飲食追蹤。', '[]', 1, ?)`
    ).bind(
      `blood-${crypto.randomUUID().slice(0, 8)}`,
      userId,
      misoId,
      JSON.stringify({
        CREA: { val: 2.5, unit: 'mg/dL', ref_min: 0.8, ref_max: 2.4, flag: 'HIGH', label: '肌酸酐' },
        BUN: { val: 38, unit: 'mg/dL', ref_min: 16, ref_max: 36, flag: 'HIGH', label: '血中尿素氮' },
        SDMA: { val: 16, unit: 'µg/dL', ref_min: 0, ref_max: 14, flag: 'HIGH', label: '對稱二甲基精氨酸' },
        PHOS: { val: 5.1, unit: 'mg/dL', ref_min: 3.1, ref_max: 6.8, flag: 'NORMAL', label: '血磷' },
        ALB: { val: 3.1, unit: 'g/dL', ref_min: 2.3, ref_max: 3.9, flag: 'NORMAL', label: '白蛋白' },
        K: { val: 4.1, unit: 'mmol/L', ref_min: 3.5, ref_max: 5.8, flag: 'NORMAL', label: '血鉀' },
        HCT: { val: 32.8, unit: '%', ref_min: 30.3, ref_max: 52.3, flag: 'NORMAL', label: '血容比' },
      }),
      now
    ),
    env.DB.prepare(
      `INSERT INTO blood_test_records (id, user_id, pet_id, test_date, clinic_name, analyzer_brand, r2_image_key, image_url, metrics_json, iris_stage, ai_provider, ai_summary, recommended_supplements_json, is_confirmed_by_owner, created_at)
       VALUES (?, ?, ?, '2026-11-02', '安禾高齡貓專科動物醫院', 'IDEXX Catalyst', 'demo/blood-1102.jpg', '', ?, 'Stage 3', 'demo-seed', '最新血檢 CREA 2.9 mg/dL、PHOS 5.9 mg/dL，建議與主治獸醫師討論血磷控制與補水計畫。', '[]', 1, ?)`
    ).bind(
      `blood-${crypto.randomUUID().slice(0, 8)}`,
      userId,
      misoId,
      JSON.stringify({
        CREA: { val: 2.9, unit: 'mg/dL', ref_min: 0.8, ref_max: 2.4, flag: 'HIGH', label: '肌酸酐' },
        BUN: { val: 44, unit: 'mg/dL', ref_min: 16, ref_max: 36, flag: 'HIGH', label: '血中尿素氮' },
        SDMA: { val: 19, unit: 'µg/dL', ref_min: 0, ref_max: 14, flag: 'HIGH', label: '對稱二甲基精氨酸' },
        PHOS: { val: 5.9, unit: 'mg/dL', ref_min: 3.1, ref_max: 6.8, flag: 'NORMAL', label: '血磷' },
        ALB: { val: 3.0, unit: 'g/dL', ref_min: 2.3, ref_max: 3.9, flag: 'NORMAL', label: '白蛋白' },
        K: { val: 3.7, unit: 'mmol/L', ref_min: 3.5, ref_max: 5.8, flag: 'NORMAL', label: '血鉀' },
        HCT: { val: 30.8, unit: '%', ref_min: 30.3, ref_max: 52.3, flag: 'NORMAL', label: '血容比' },
      }),
      now
    ),
  ]);
}

// ============================================================
// Real Multimodal AI Helpers (Gemini optional + Workers AI)
// ============================================================

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), base64: match[2].replace(/\s+/g, '') };
}

function extractWorkersAiText(result: unknown): string {
  if (!result) return '';
  if (typeof result === 'string') return result;
  const obj = result as Record<string, unknown>;
  if (typeof obj.response === 'string') return obj.response;
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    const msg = (obj.choices[0] as Record<string, unknown>).message as Record<string, unknown> | undefined;
    if (typeof msg?.content === 'string') return msg.content;
  }
  return JSON.stringify(result);
}

async function runVisionOrTextAI(
  env: Env,
  options: {
    systemPrompt: string;
    userPrompt: string;
    imageDataUrl?: string;
    secondaryImageDataUrl?: string;
    maxTokens?: number;
    temperature?: number;
  }
): Promise<{ text: string; provider: string; model: string }> {
  const maxTokens = options.maxTokens ?? 1100;
  const temperature = options.temperature ?? 0.2;

  // 1. Optional Gemini 2.5 Flash primary if user later sets GEMINI_API_KEY secret
  if (env.GEMINI_API_KEY) {
    try {
      const parts: Array<Record<string, unknown>> = [{ text: `${options.systemPrompt}\n\n${options.userPrompt}` }];
      if (options.imageDataUrl) {
        const parsed = parseDataUrl(options.imageDataUrl);
        if (parsed) {
          parts.push({ inline_data: { mime_type: parsed.mimeType, data: parsed.base64 } });
        }
      }
      if (options.secondaryImageDataUrl) {
        const parsedSecondary = parseDataUrl(options.secondaryImageDataUrl);
        if (parsedSecondary) {
          parts.push({ inline_data: { mime_type: parsedSecondary.mimeType, data: parsedSecondary.base64 } });
        }
      }
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim();
        if (text) {
          return { text, provider: 'gemini', model: 'gemini-2.5-flash' };
        }
      }
    } catch (err) {
      console.warn('Gemini call failed, falling back to Cloudflare Workers AI:', err);
    }
  }

  // 2. Cloudflare Workers AI (Native Multimodal Llama 4 Scout -> Fallback Mistral Small 3.1)
  const primaryModel = env.WORKERS_AI_VISION_MODEL || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const fallbackModel = env.WORKERS_AI_VISION_FALLBACK_MODEL || '@cf/mistralai/mistral-small-3.1-24b-instruct';

  const contentParts: Array<Record<string, unknown>> = options.imageDataUrl
    ? [
        { type: 'text', text: options.userPrompt },
        { type: 'image_url', image_url: { url: options.imageDataUrl } },
      ]
    : [];
  if (options.secondaryImageDataUrl && contentParts.length > 0) {
    contentParts.push({ type: 'image_url', image_url: { url: options.secondaryImageDataUrl } });
  }
  const userContent = contentParts.length > 0 ? contentParts : options.userPrompt;

  const messages = [
    { role: 'system', content: options.systemPrompt },
    { role: 'user', content: userContent },
  ];

  const modelsToTry = [primaryModel, fallbackModel];
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    try {
      const output = await env.AI.run(model as keyof AiModels, {
        messages,
        max_tokens: maxTokens,
        temperature,
      } as never);
      const text = extractWorkersAiText(output).trim();
      if (text) {
        return { text, provider: 'cloudflare-workers-ai', model };
      }
    } catch (err) {
      lastError = err;
      console.warn(`Workers AI model ${model} failed:`, err);
    }
  }

  throw new Error(`AI 推論服務暫時繁忙：${lastError instanceof Error ? lastError.message : 'unknown error'}`);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function rowsToCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n'); // UTF-8 BOM for Windows Excel
}

const DECK_ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DECK_ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const DECK_REMOTE_PRESENCE_TTL_MS = 12_000;

interface DeckRemoteSessionRow {
  room_code: string;
  slide_index: number;
  total_slides: number;
  action_type: string;
  action_payload_json: string;
  seq: number;
  host_last_seen: string;
  remote_last_seen: string | null;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

function generateDeckRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += DECK_ROOM_CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

function isDeckPeerConnected(lastSeenIso: string | null | undefined, nowMs: number): boolean {
  if (!lastSeenIso) return false;
  const parsed = Date.parse(lastSeenIso);
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed < DECK_REMOTE_PRESENCE_TTL_MS;
}

function serializeDeckRemoteSession(row: DeckRemoteSessionRow, serverTime: string) {
  const nowMs = Date.parse(serverTime);
  const parsedPayload = safeJsonParse<Record<string, unknown>>(row.action_payload_json, {});
  const actionPayload =
    parsedPayload && typeof parsedPayload === 'object' && !Array.isArray(parsedPayload)
      ? parsedPayload
      : {};
  return {
    ok: true,
    roomCode: row.room_code,
    slideIndex: row.slide_index,
    totalSlides: row.total_slides,
    actionType: row.action_type || '',
    actionPayload,
    seq: row.seq,
    updatedBy: row.updated_by,
    hostConnected: isDeckPeerConnected(row.host_last_seen, nowMs),
    remoteConnected: isDeckPeerConnected(row.remote_last_seen, nowMs),
    hostLastSeen: row.host_last_seen,
    remoteLastSeen: row.remote_last_seen || null,
    updatedAt: row.updated_at,
    serverTime,
  };
}

async function findDeckRemoteSession(env: Env, rawCode: string): Promise<DeckRemoteSessionRow | null> {
  const roomCode = rawCode.trim().toUpperCase();
  if (!DECK_ROOM_CODE_RE.test(roomCode)) return null;
  const row = await env.DB.prepare(`SELECT * FROM deck_remote_sessions WHERE room_code = ? LIMIT 1`)
    .bind(roomCode)
    .first<DeckRemoteSessionRow>();
  return row || null;
}

// ============================================================
// Main Worker Entrypoint
// ============================================================

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // Redirect friendly presentation aliases cleanly to the CDN-hosted interactive deck
    let decodedPath = path;
    try {
      decodedPath = decodeURIComponent(path);
    } catch {
      // keep raw path on malformed encoding
    }
    if (
      request.method === 'GET' &&
      (decodedPath === '/deck.html' || decodedPath === '/PetPulse AI-決賽互動簡報.html')
    ) {
      return Response.redirect(new URL('/deck/', request.url).toString(), 302);
    }

    // Non-API routes are served by Cloudflare Workers Static Assets (SPA)
    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    try {
      // ----------------------------------------------------------
      // 0. Health Check
      // ----------------------------------------------------------
      if (request.method === 'GET' && path === '/api/health') {
        const dbCheck = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
        return jsonResponse(request, {
          service: 'PetPulse AI Edge API',
          status: 'healthy',
          db: dbCheck?.ok === 1 ? 'connected' : 'error',
          aiProvider: env.GEMINI_API_KEY ? 'gemini-2.5-flash + workers-ai' : 'cloudflare-workers-ai',
          visionModel: env.WORKERS_AI_VISION_MODEL || '@cf/meta/llama-4-scout-17b-16e-instruct',
          timestamp: new Date().toISOString(),
        });
      }

      // ----------------------------------------------------------
      // 1. Public Media Serving (GET /api/media/:id)
      // ----------------------------------------------------------
      const mediaMatch = /^\/api\/media\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'GET' && mediaMatch) {
        const mediaId = mediaMatch[1];
        const row = await env.DB.prepare(
          'SELECT mime_type, data_base64 FROM media_objects WHERE id = ? LIMIT 1'
        )
          .bind(mediaId)
          .first<{ mime_type: string; data_base64: string }>();

        if (!row) {
          return jsonResponse(request, { error: '找不到影像檔案' }, 404);
        }

        const binStr = atob(row.data_base64);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i += 1) {
          bytes[i] = binStr.charCodeAt(i);
        }
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': row.mime_type || 'image/jpeg',
            'Cache-Control': 'public, max-age=31536000, immutable',
            ...getCorsHeaders(request),
          },
        });
      }

      // ----------------------------------------------------------
      // 2. Public Vet Share Packet (GET /api/packets/:token)
      // ----------------------------------------------------------
      const packetMatch = /^\/api\/packets\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'GET' && packetMatch) {
        const token = packetMatch[1];
        const referral = await env.DB.prepare(
          `SELECT * FROM clinic_referrals WHERE share_token = ? LIMIT 1`
        )
          .bind(token)
          .first<Record<string, unknown>>();

        if (!referral) {
          return jsonResponse(request, { error: '找不到對應之看診預審封包或連結已失效' }, 404);
        }

        const fgsRow = referral.latest_fgs_record_id
          ? await env.DB.prepare(`SELECT * FROM fgs_records WHERE id = ? LIMIT 1`)
              .bind(String(referral.latest_fgs_record_id))
              .first<Record<string, unknown>>()
          : await env.DB.prepare(
              `SELECT * FROM fgs_records WHERE pet_id = ? ORDER BY created_at DESC LIMIT 1`
            )
              .bind(String(referral.pet_id))
              .first<Record<string, unknown>>();

        const bloodRows = await env.DB.prepare(
          `SELECT * FROM blood_test_records WHERE pet_id = ? ORDER BY test_date ASC`
        )
          .bind(String(referral.pet_id))
          .all<Record<string, unknown>>();

        return jsonResponse(request, {
          referral,
          linkedFgs: fgsRow
            ? {
                ...fgsRow,
                raw_onnx_landmarks: safeJsonParse(String(fgsRow.raw_onnx_landmarks_json || '[]'), []),
                verified_landmarks: fgsRow.verified_landmarks_json
                  ? safeJsonParse(String(fgsRow.verified_landmarks_json), [])
                  : null,
                geometric_metrics: safeJsonParse(String(fgsRow.geometric_metrics_json || '{}'), {}),
                scores: safeJsonParse(String(fgsRow.scores_json || '{}'), {}),
                camera_warnings: safeJsonParse(String(fgsRow.camera_warnings_json || '[]'), []),
                is_verified: Boolean(fgsRow.is_verified),
              }
            : null,
          bloodRecords: (bloodRows.results || []).map((b) => ({
            ...b,
            metrics: safeJsonParse(String(b.metrics_json || '{}'), {}),
            recommended_supplements: safeJsonParse(String(b.recommended_supplements_json || '[]'), []),
            is_confirmed_by_owner: Boolean(b.is_confirmed_by_owner),
          })),
        });
      }

      // ----------------------------------------------------------
      // 2b. Public Deck Remote Sync (Host <-> Mobile Teleprompter)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/deck-remote/sessions') {
        const body = (await request.json().catch(() => ({}))) as {
          roomCode?: string;
          totalSlides?: number;
        };
        const now = new Date().toISOString();
        const requestedCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
        const hasTotalSlides = typeof body.totalSlides === 'number' && Number.isFinite(body.totalSlides);

        if (DECK_ROOM_CODE_RE.test(requestedCode)) {
          const existing = await env.DB.prepare(
            `SELECT * FROM deck_remote_sessions WHERE room_code = ? LIMIT 1`
          )
            .bind(requestedCode)
            .first<DeckRemoteSessionRow>();

          if (existing) {
            const nextTotalSlides = hasTotalSlides
              ? clampInt(body.totalSlides, 1, 50, existing.total_slides)
              : existing.total_slides;
            const nextSlideIndex = clampInt(
              existing.slide_index,
              0,
              Math.max(0, nextTotalSlides - 1),
              0
            );
            await env.DB.prepare(
              `UPDATE deck_remote_sessions
               SET host_last_seen = ?, total_slides = ?, slide_index = ?
               WHERE room_code = ?`
            )
              .bind(now, nextTotalSlides, nextSlideIndex, existing.room_code)
              .run();
            existing.host_last_seen = now;
            existing.total_slides = nextTotalSlides;
            existing.slide_index = nextSlideIndex;
            return jsonResponse(request, serializeDeckRemoteSession(existing, now));
          }
        }

        const totalSlides = hasTotalSlides ? clampInt(body.totalSlides, 1, 50, 7) : 7;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const roomCode = generateDeckRoomCode();
          try {
            await env.DB.prepare(
              `INSERT INTO deck_remote_sessions (
                room_code, slide_index, total_slides, action_type, action_payload_json,
                seq, host_last_seen, remote_last_seen, updated_by, created_at, updated_at
              ) VALUES (?, 0, ?, '', '{}', 1, ?, NULL, 'host', ?, ?)`
            )
              .bind(roomCode, totalSlides, now, now, now)
              .run();

            const createdRow: DeckRemoteSessionRow = {
              room_code: roomCode,
              slide_index: 0,
              total_slides: totalSlides,
              action_type: '',
              action_payload_json: '{}',
              seq: 1,
              host_last_seen: now,
              remote_last_seen: null,
              updated_by: 'host',
              created_at: now,
              updated_at: now,
            };
            return jsonResponse(request, serializeDeckRemoteSession(createdRow, now));
          } catch (err) {
            if (attempt === 4) {
              throw err;
            }
          }
        }
        return jsonResponse(request, { error: '無法建立遙控配對房間，請重試' }, 500);
      }

      const deckRoomMatch = /^\/api\/deck-remote\/([^/]+)$/.exec(path);
      if (request.method === 'GET' && deckRoomMatch) {
        const row = await findDeckRemoteSession(env, deckRoomMatch[1]);
        if (!row) {
          return jsonResponse(request, { error: '找不到對應的遙控配對房間，請重新掃描簡報 QR Code' }, 404);
        }

        const now = new Date().toISOString();
        const roleParam = url.searchParams.get('role');
        if (roleParam === 'host' || roleParam === 'remote') {
          const seenCol = roleParam === 'host' ? 'host_last_seen' : 'remote_last_seen';
          await env.DB.prepare(`UPDATE deck_remote_sessions SET ${seenCol} = ? WHERE room_code = ?`)
            .bind(now, row.room_code)
            .run();
          row[seenCol] = now;
        }

        return jsonResponse(request, serializeDeckRemoteSession(row, now));
      }

      const deckCommandMatch = /^\/api\/deck-remote\/([^/]+)\/command$/.exec(path);
      if (request.method === 'POST' && deckCommandMatch) {
        const row = await findDeckRemoteSession(env, deckCommandMatch[1]);
        if (!row) {
          return jsonResponse(request, { error: '找不到對應的遙控配對房間，請重新掃描簡報 QR Code' }, 404);
        }

        const body = (await request.json().catch(() => ({}))) as {
          role?: 'host' | 'remote';
          slideIndex?: number;
          delta?: number;
          actionType?: string;
          actionPayload?: Record<string, unknown>;
        };

        const role: 'host' | 'remote' = body.role === 'host' ? 'host' : 'remote';
        const seenCol = role === 'host' ? 'host_last_seen' : 'remote_last_seen';
        const maxSlideIndex = Math.max(0, row.total_slides - 1);
        const nextActionType =
          typeof body.actionType === 'string' && body.actionType.trim()
            ? body.actionType.trim().slice(0, 64)
            : '';
        const nextActionPayloadObj =
          nextActionType &&
          body.actionPayload &&
          typeof body.actionPayload === 'object' &&
          !Array.isArray(body.actionPayload)
            ? body.actionPayload
            : {};
        const rawPayloadJson = JSON.stringify(nextActionPayloadObj);
        const nextActionPayloadJson = rawPayloadJson.length <= 4096 ? rawPayloadJson : '{}';

        let slideSetClause = 'slide_index = slide_index';
        const updateParams: unknown[] = [];

        if (typeof body.slideIndex === 'number' && Number.isFinite(body.slideIndex)) {
          slideSetClause = 'slide_index = ?';
          updateParams.push(clampInt(body.slideIndex, 0, maxSlideIndex, row.slide_index));
        } else if (typeof body.delta === 'number' && Number.isFinite(body.delta)) {
          slideSetClause = 'slide_index = MIN(MAX(0, total_slides - 1), MAX(0, slide_index + ?))';
          updateParams.push(Math.round(body.delta));
        } else if (
          nextActionType === 'goto' &&
          typeof nextActionPayloadObj.slideIndex === 'number' &&
          Number.isFinite(nextActionPayloadObj.slideIndex)
        ) {
          slideSetClause = 'slide_index = ?';
          updateParams.push(clampInt(nextActionPayloadObj.slideIndex, 0, maxSlideIndex, row.slide_index));
        }

        const now = new Date().toISOString();
        updateParams.push(nextActionType, nextActionPayloadJson, now, role, now, row.room_code);

        const [, selectRes] = await env.DB.batch<DeckRemoteSessionRow>([
          env.DB.prepare(
            `UPDATE deck_remote_sessions
             SET ${slideSetClause},
                 action_type = ?,
                 action_payload_json = ?,
                 seq = seq + 1,
                 ${seenCol} = ?,
                 updated_by = ?,
                 updated_at = ?
             WHERE room_code = ?`
          ).bind(...updateParams),
          env.DB.prepare(`SELECT * FROM deck_remote_sessions WHERE room_code = ? LIMIT 1`).bind(row.room_code),
        ]);

        const updatedRow = selectRes.results?.[0];
        if (!updatedRow) {
          return jsonResponse(request, { error: '遙控狀態同步失敗，請重試' }, 500);
        }

        return jsonResponse(request, serializeDeckRemoteSession(updatedRow, now));
      }

      // ----------------------------------------------------------
      // 3. Authentication Routes
      // ----------------------------------------------------------
      if (request.method === 'GET' && path === '/api/auth/me') {
        const user = await getAuthenticatedUser(request, env);
        return jsonResponse(request, { user });
      }

      if (request.method === 'POST' && path === '/api/auth/register') {
        const body = (await request.json().catch(() => ({}))) as {
          email?: string;
          password?: string;
          displayName?: string;
          inviteCode?: string;
          role?: 'owner' | 'sitter';
          petName?: string;
          petSpecies?: 'cat' | 'dog';
          petBreed?: string;
          petAgeLabel?: string;
        };

        const email = (body.email || '').trim().toLowerCase();
        const password = body.password || '';
        const displayName = (body.displayName || '').trim() || email.split('@')[0] || 'PetPulse 測試飼主';
        const rawInviteCode = (body.inviteCode || '').trim().toUpperCase();

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonResponse(request, { error: '請輸入有效的 Email 地址' }, 400);
        }
        if (password.length < 6) {
          return jsonResponse(request, { error: '密碼長度至少需 6 個字元' }, 400);
        }

        const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1')
          .bind(email)
          .first<{ id: string }>();
        if (existing) {
          return jsonResponse(request, { error: '此 Email 已註冊，請直接登入' }, 409);
        }

        let assignedRole: 'owner' | 'sitter' | 'admin' = body.role === 'sitter' ? 'sitter' : 'owner';
        let cohortLabel = 'beta-2026-open';
        let validatedCode: string | null = null;

        if (env.ADMIN_INVITE_CODE && rawInviteCode && rawInviteCode === env.ADMIN_INVITE_CODE.toUpperCase()) {
          assignedRole = 'admin';
          cohortLabel = 'admin-team';
          validatedCode = 'ADMIN';
        } else if (rawInviteCode) {
          const inviteRow = await env.DB.prepare(
            `SELECT code, cohort_label, max_uses, used_count, is_active
             FROM invite_codes WHERE code = ? LIMIT 1`
          )
            .bind(rawInviteCode)
            .first<{
              code: string;
              cohort_label: string;
              max_uses: number;
              used_count: number;
              is_active: number;
            }>();

          if (!inviteRow || !inviteRow.is_active) {
            return jsonResponse(request, { error: `邀請碼「${rawInviteCode}」無效，請確認後重試（或使用 PETPULSE2026）` }, 400);
          }
          if (inviteRow.used_count >= inviteRow.max_uses) {
            return jsonResponse(request, { error: `邀請碼「${rawInviteCode}」已達使用上限` }, 400);
          }
          cohortLabel = inviteRow.cohort_label;
          validatedCode = inviteRow.code;
          await env.DB.prepare('UPDATE invite_codes SET used_count = used_count + 1 WHERE code = ?')
            .bind(inviteRow.code)
            .run();
        } else if (env.REQUIRE_INVITE_CODE === 'true') {
          return jsonResponse(request, { error: '本階段為受邀封測，請輸入測試邀請碼（如 PETPULSE2026 或 PP-01）' }, 400);
        }

        const { hash, salt } = await hashPasswordPbkdf2(password);
        const now = new Date().toISOString();
        const userId = `usr-${crypto.randomUUID().slice(0, 12)}`;

        await env.DB.prepare(
          `INSERT INTO users (id, email, password_hash, password_salt, display_name, role, invite_code_used, cohort_label, is_demo, created_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
          .bind(userId, email, hash, salt, displayName, assignedRole, validatedCode, cohortLabel, now, now)
          .run();

        const starterPetId = await seedStarterPetForUser(env, userId, {
          name: body.petName,
          species: body.petSpecies,
          breed: body.petBreed,
          age_label: body.petAgeLabel,
        });

        const { token, cookieHeader } = await createSession(env, userId, request);
        ctx.waitUntil(
          logUserEvent(env, userId, 'user_registered', '/login', starterPetId, {
            role: assignedRole,
            inviteCode: validatedCode,
            cohort: cohortLabel,
          })
        );

        const user: AuthUser = {
          id: userId,
          email,
          display_name: displayName,
          role: assignedRole,
          invite_code_used: validatedCode,
          cohort_label: cohortLabel,
          is_demo: false,
          created_at: now,
          last_login_at: now,
        };

        return jsonResponse(
          request,
          { user, sessionToken: token, starterPetId },
          201,
          { 'Set-Cookie': cookieHeader }
        );
      }

      if (request.method === 'POST' && path === '/api/auth/login') {
        const body = (await request.json().catch(() => ({}))) as {
          email?: string;
          password?: string;
        };
        const email = (body.email || '').trim().toLowerCase();
        const password = body.password || '';

        if (!email || !password) {
          return jsonResponse(request, { error: '請輸入 Email 與密碼' }, 400);
        }

        // Lazy admin bootstrap & secret sync if configured via Cloudflare Worker Secrets
        const configuredAdminEmail = (env.ADMIN_EMAIL || 'admin@petpulse.ai').trim().toLowerCase();
        if (email === configuredAdminEmail && env.ADMIN_PASSWORD && password === env.ADMIN_PASSWORD) {
          const { hash, salt } = await hashPasswordPbkdf2(env.ADMIN_PASSWORD);
          const now = new Date().toISOString();
          const adminRow = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1')
            .bind(configuredAdminEmail)
            .first<{ id: string }>();
          if (!adminRow) {
            const adminId = `usr-admin-${crypto.randomUUID().slice(0, 8)}`;
            await env.DB.prepare(
              `INSERT INTO users (id, email, password_hash, password_salt, display_name, role, invite_code_used, cohort_label, is_demo, created_at, last_login_at)
               VALUES (?, ?, ?, ?, 'PetPulse 系統管理員', 'admin', 'ADMIN', 'admin-team', 0, ?, ?)`
            )
              .bind(adminId, configuredAdminEmail, hash, salt, now, now)
              .run();
            await seedDemoSandboxData(env, adminId);
          } else {
            await env.DB.prepare(
              `UPDATE users SET password_hash = ?, password_salt = ?, role = 'admin' WHERE id = ?`
            )
              .bind(hash, salt, adminRow.id)
              .run();
          }
        }

        const userRow = await env.DB.prepare(
          `SELECT id, email, password_hash, password_salt, display_name, role,
                  invite_code_used, cohort_label, is_demo, created_at, last_login_at
           FROM users WHERE email = ? LIMIT 1`
        )
          .bind(email)
          .first<{
            id: string;
            email: string;
            password_hash: string;
            password_salt: string;
            display_name: string;
            role: 'owner' | 'sitter' | 'admin';
            invite_code_used: string | null;
            cohort_label: string;
            is_demo: number;
            created_at: string;
            last_login_at: string;
          }>();

        if (!userRow) {
          return jsonResponse(request, { error: '帳號或密碼不正確' }, 401);
        }

        const { hash } = await hashPasswordPbkdf2(password, userRow.password_salt);
        if (!constantTimeEqualHex(hash, userRow.password_hash)) {
          return jsonResponse(request, { error: '帳號或密碼不正確' }, 401);
        }

        const now = new Date().toISOString();
        await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, userRow.id).run();

        const { token, cookieHeader } = await createSession(env, userRow.id, request);
        ctx.waitUntil(logUserEvent(env, userRow.id, 'user_login', '/login', '', { role: userRow.role }));

        const user: AuthUser = {
          id: userRow.id,
          email: userRow.email,
          display_name: userRow.display_name,
          role: userRow.role,
          invite_code_used: userRow.invite_code_used,
          cohort_label: userRow.cohort_label,
          is_demo: Boolean(userRow.is_demo),
          created_at: userRow.created_at,
          last_login_at: now,
        };

        return jsonResponse(request, { user, sessionToken: token }, 200, { 'Set-Cookie': cookieHeader });
      }

      if (request.method === 'POST' && path === '/api/auth/demo') {
        const body = (await request.json().catch(() => ({}))) as { role?: 'owner' | 'sitter' };
        const role = body.role === 'sitter' ? 'sitter' : 'owner';
        const suffix = crypto.randomUUID().slice(0, 6);
        const now = new Date().toISOString();
        const userId = `demo-${suffix}`;
        const email = `demo-${suffix}@sandbox.petpulse.ai`;
        const { hash, salt } = await hashPasswordPbkdf2(crypto.randomUUID());

        await env.DB.prepare(
          `INSERT INTO users (id, email, password_hash, password_salt, display_name, role, invite_code_used, cohort_label, is_demo, created_at, last_login_at)
           VALUES (?, ?, ?, ?, ?, ?, 'DEMO', 'demo-sandbox', 1, ?, ?)`
        )
          .bind(
            userId,
            email,
            hash,
            salt,
            role === 'sitter' ? `體驗保姆 #${suffix.slice(0, 3)}` : `展示體驗飼主 #${suffix.slice(0, 3)}`,
            role,
            now,
            now
          )
          .run();

        await seedDemoSandboxData(env, userId);
        const { token, cookieHeader } = await createSession(env, userId, request);
        ctx.waitUntil(logUserEvent(env, userId, 'demo_session_started', '/login', '', { role }));

        const user: AuthUser = {
          id: userId,
          email,
          display_name: role === 'sitter' ? `體驗保姆 #${suffix.slice(0, 3)}` : `展示體驗飼主 #${suffix.slice(0, 3)}`,
          role,
          invite_code_used: 'DEMO',
          cohort_label: 'demo-sandbox',
          is_demo: true,
          created_at: now,
          last_login_at: now,
        };

        return jsonResponse(request, { user, sessionToken: token }, 201, { 'Set-Cookie': cookieHeader });
      }

      if (request.method === 'POST' && path === '/api/auth/logout') {
        const rawToken = extractSessionToken(request);
        if (rawToken) {
          const tokenHash = await sha256Hex(rawToken + (env.SESSION_SECRET || 'petpulse-edge-salt'));
          await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
            .bind(new Date().toISOString(), tokenHash)
            .run();
        }
        return jsonResponse(request, { ok: true }, 200, {
          'Set-Cookie': buildSessionCookie('', url, 0),
        });
      }

      // ----------------------------------------------------------
      // All routes below require an authenticated user
      // ----------------------------------------------------------
      const user = await getAuthenticatedUser(request, env);
      if (!user) {
        return jsonResponse(request, { error: '請先登入 PetPulse AI 帳號' }, 401);
      }

      // ----------------------------------------------------------
      // 4. Full User Workspace Bootstrap (GET /api/bootstrap)
      // ----------------------------------------------------------
      if (request.method === 'GET' && path === '/api/bootstrap') {
        const [petsRes, careRes, fgsRes, bloodRes, refRes, surveyRes] = await Promise.all([
          env.DB.prepare('SELECT * FROM pets WHERE user_id = ? ORDER BY created_at ASC').bind(user.id).all<Record<string, unknown>>(),
          env.DB.prepare('SELECT * FROM daily_care_logs WHERE user_id = ? ORDER BY log_date DESC').bind(user.id).all<Record<string, unknown>>(),
          user.role === 'admin'
            ? env.DB.prepare('SELECT * FROM fgs_records ORDER BY created_at DESC LIMIT 80').all<Record<string, unknown>>()
            : env.DB.prepare('SELECT * FROM fgs_records WHERE user_id = ? ORDER BY created_at DESC LIMIT 60').bind(user.id).all<Record<string, unknown>>(),
          env.DB.prepare('SELECT * FROM blood_test_records WHERE user_id = ? ORDER BY test_date ASC').bind(user.id).all<Record<string, unknown>>(),
          user.role === 'admin'
            ? env.DB.prepare('SELECT * FROM clinic_referrals ORDER BY created_at DESC LIMIT 80').all<Record<string, unknown>>()
            : env.DB.prepare('SELECT * FROM clinic_referrals WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').bind(user.id).all<Record<string, unknown>>(),
          env.DB.prepare('SELECT * FROM beta_feedback_surveys WHERE user_id = ? ORDER BY created_at DESC LIMIT 1').bind(user.id).first<Record<string, unknown>>(),
        ]);

        // Ensure every authenticated user always has at least 1 pet
        let rawPets = petsRes.results || [];
        if (rawPets.length === 0) {
          await seedStarterPetForUser(env, user.id);
          const refreshed = await env.DB.prepare('SELECT * FROM pets WHERE user_id = ? ORDER BY created_at ASC').bind(user.id).all<Record<string, unknown>>();
          rawPets = refreshed.results || [];
        }

        const pets = rawPets.map((p) => ({
          id: String(p.id),
          owner_line_id: user.id,
          name: String(p.name),
          short_name: String(p.short_name),
          species: String(p.species) as 'cat' | 'dog',
          breed: String(p.breed),
          age_label: String(p.age_label),
          weight_kg: Number(p.weight_kg),
          microchip_id: String(p.microchip_id || ''),
          coat_length: String(p.coat_length) as 'short' | 'long',
          birth_date: String(p.birth_date || '2019-01-01'),
          chronic_conditions: safeJsonParse<string[]>(String(p.chronic_conditions_json || '[]'), []),
          baseline_landmarks: safeJsonParse(String(p.baseline_landmarks_json || '[]'), []),
          baseline_metrics: safeJsonParse(String(p.baseline_metrics_json || '{}'), buildStarterBaselineMetrics()),
          baseline_image_url: String(p.baseline_image_url || '/images/miso-ragdoll.jpg'),
          trait_passport: parseStoredPassport(p.trait_passport_json),
          passport_completed: Boolean(p.passport_completed),
          created_at: String(p.created_at),
        }));

        const dailyCareMap: Record<string, unknown> = {};
        for (const row of careRes.results || []) {
          const petId = String(row.pet_id);
          if (!dailyCareMap[petId]) {
            dailyCareMap[petId] = {
              pet_id: petId,
              date: String(row.log_date),
              water_ml: Number(row.water_ml),
              water_target_ml: Number(row.water_target_ml),
              appetite: String(row.appetite),
              bristol_scale: Number(row.bristol_scale),
              urine_clumps: Number(row.urine_clumps),
              subq_fluid_ml: Number(row.subq_fluid_ml),
              subq_target_ml: Number(row.subq_target_ml),
              weight_kg: Number(row.weight_kg),
              med_evening_bp_done: Boolean(row.med_evening_bp_done),
              memo_text: String(row.memo_text || ''),
              memo_image_url: String(row.memo_image_url || ''),
              sitter_handover_active: Boolean(row.sitter_handover_active),
            };
          }
        }

        const fgsRecords = (fgsRes.results || []).map((r) => ({
          id: String(r.id),
          pet_id: String(r.pet_id),
          pet_name: String(r.pet_name),
          r2_image_key: String(r.r2_image_key || ''),
          image_url: String(r.image_url || '/images/fgs-ragdoll-portrait.jpg'),
          image_width: Number(r.image_width || 720),
          image_height: Number(r.image_height || 864),
          raw_onnx_landmarks: safeJsonParse(String(r.raw_onnx_landmarks_json || '[]'), []),
          verified_landmarks: r.verified_landmarks_json ? safeJsonParse(String(r.verified_landmarks_json), []) : null,
          geometric_metrics: safeJsonParse(String(r.geometric_metrics_json || '{}'), buildStarterBaselineMetrics()),
          scores: safeJsonParse(String(r.scores_json || '{}'), { ear: 0, orbital: 0, muzzle: 0, whisker: 0, head: 0, total: 0 }),
          ai_provider: String(r.ai_provider || 'cloudflare-workers-ai'),
          ai_model: String(r.ai_model || ''),
          ai_confidence: Number(r.ai_confidence ?? 0.85),
          ai_observation_notes: String(r.ai_observation_notes || ''),
          camera_warnings: safeJsonParse(String(r.camera_warnings_json || '[]'), []),
          is_verified: Boolean(r.is_verified),
          verified_by: r.verified_by ? String(r.verified_by) : null,
          created_at: String(r.created_at),
        }));

        const bloodRecords = (bloodRes.results || []).map((b) => ({
          id: String(b.id),
          pet_id: String(b.pet_id),
          test_date: String(b.test_date),
          clinic_name: String(b.clinic_name),
          analyzer_brand: String(b.analyzer_brand || 'IDEXX Catalyst'),
          r2_image_key: String(b.r2_image_key || ''),
          image_url: String(b.image_url || ''),
          metrics: safeJsonParse(String(b.metrics_json || '{}'), {}),
          iris_stage: String(b.iris_stage || 'Stage 1'),
          ai_provider: String(b.ai_provider || 'manual'),
          ai_summary: String(b.ai_summary || ''),
          recommended_supplements: safeJsonParse(String(b.recommended_supplements_json || '[]'), []),
          is_confirmed_by_owner: Boolean(b.is_confirmed_by_owner),
          created_at: String(b.created_at),
        }));

        return jsonResponse(request, {
          user,
          pets,
          dailyCareMap,
          fgsRecords,
          bloodRecords,
          referrals: refRes.results || [],
          hasSubmittedSurvey: Boolean(surveyRes),
        });
      }

      // ----------------------------------------------------------
      // 5. Media Upload (POST /api/media/upload)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/media/upload') {
        const body = (await request.json().catch(() => ({}))) as {
          dataUrl?: string;
          category?: string;
          petId?: string;
        };

        if (!body.dataUrl || body.dataUrl.length > MAX_MEDIA_DATA_URL_CHARS) {
          return jsonResponse(request, { error: '影像檔案過大（壓縮後請小於 650KB）或格式不正確' }, 400);
        }

        const parsed = parseDataUrl(body.dataUrl);
        if (!parsed || !ALLOWED_MIME_TYPES.has(parsed.mimeType)) {
          return jsonResponse(request, { error: '僅支援 JPG、PNG 或 WebP 圖片格式' }, 400);
        }

        const mediaId = `med_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const byteSize = Math.floor((parsed.base64.length * 3) / 4);
        const category = (body.category || 'general').slice(0, 32);
        const petId = (body.petId || '').slice(0, 64);

        await env.DB.prepare(
          `INSERT INTO media_objects (id, user_id, pet_id, category, mime_type, byte_size, data_base64, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(mediaId, user.id, petId, category, parsed.mimeType, byteSize, parsed.base64, new Date().toISOString())
          .run();

        const publicUrl = `/api/media/${mediaId}`;
        ctx.waitUntil(
          logUserEvent(env, user.id, 'media_uploaded', path, petId, { category, byteSize, mimeType: parsed.mimeType })
        );

        return jsonResponse(
          request,
          {
            mediaId,
            r2Key: `${category}/${petId || 'pet'}/${mediaId}`,
            publicUrl,
            byteSize,
          },
          201
        );
      }

      // ----------------------------------------------------------
      // 6. Pets CRUD (POST /api/pets, PATCH /api/pets/:id)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/pets') {
        const body = (await request.json().catch(() => ({}))) as {
          name?: string;
          species?: 'cat' | 'dog';
          breed?: string;
          age_label?: string;
          weight_kg?: number;
          coat_length?: 'short' | 'long';
          microchip_id?: string;
          chronic_conditions?: string[];
        };

        if (!body.name?.trim()) {
          return jsonResponse(request, { error: '請輸入毛孩姓名' }, 400);
        }

        const petId = await seedStarterPetForUser(env, user.id, body);
        if (body.microchip_id) {
          await env.DB.prepare('UPDATE pets SET microchip_id = ? WHERE id = ? AND user_id = ?')
            .bind(body.microchip_id.trim().slice(0, 40), petId, user.id)
            .run();
        }
        ctx.waitUntil(logUserEvent(env, user.id, 'pet_created', '/app/profile', petId, { species: body.species || 'cat' }));
        return jsonResponse(request, { id: petId, ok: true }, 201);
      }

      const petPatchMatch = /^\/api\/pets\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'PATCH' && petPatchMatch) {
        const petId = petPatchMatch[1];
        const body = (await request.json().catch(() => ({}))) as {
          name?: string;
          species?: 'cat' | 'dog';
          breed?: string;
          age_label?: string;
          coat_length?: 'short' | 'long';
          baseline_landmarks?: unknown[];
          baseline_metrics?: Record<string, unknown>;
          baseline_image_url?: string;
          trait_passport?: PetFeaturePassport;
          passport_completed?: boolean;
          weight_kg?: number;
          chronic_conditions?: string[];
        };

        const existing = await env.DB.prepare('SELECT id, baseline_image_url FROM pets WHERE id = ? AND user_id = ? LIMIT 1')
          .bind(petId, user.id)
          .first<{ id: string; baseline_image_url: string }>();
        if (!existing) {
          return jsonResponse(request, { error: '找不到毛孩檔案' }, 404);
        }

        const now = new Date().toISOString();

        if (body.name && body.name.trim()) {
          const cleanName = body.name.trim().slice(0, 48);
          const cleanShort = cleanName.split(/[（(]/)[0].trim().slice(0, 12) || cleanName.slice(0, 8);
          await env.DB.prepare('UPDATE pets SET name = ?, short_name = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(cleanName, cleanShort, now, petId, user.id)
            .run();
        }
        if (body.species === 'cat' || body.species === 'dog') {
          await env.DB.prepare('UPDATE pets SET species = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.species, now, petId, user.id)
            .run();
        }
        if (typeof body.breed === 'string' && body.breed.trim()) {
          await env.DB.prepare('UPDATE pets SET breed = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.breed.trim().slice(0, 48), now, petId, user.id)
            .run();
        }
        if (typeof body.age_label === 'string' && body.age_label.trim()) {
          await env.DB.prepare('UPDATE pets SET age_label = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.age_label.trim().slice(0, 24), now, petId, user.id)
            .run();
        }
        if (body.coat_length === 'short' || body.coat_length === 'long') {
          await env.DB.prepare('UPDATE pets SET coat_length = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.coat_length, now, petId, user.id)
            .run();
        }
        if (Array.isArray(body.chronic_conditions)) {
          await env.DB.prepare('UPDATE pets SET chronic_conditions_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(JSON.stringify(body.chronic_conditions), now, petId, user.id)
            .run();
        }

        const safeExplicitImage =
          typeof body.baseline_image_url === 'string' &&
          body.baseline_image_url.trim() &&
          !body.baseline_image_url.startsWith('data:')
            ? body.baseline_image_url.trim()
            : null;
        const safePassportFrontImage =
          body.trait_passport &&
          typeof body.trait_passport.frontFaceImageUrl === 'string' &&
          body.trait_passport.frontFaceImageUrl.trim() &&
          !body.trait_passport.frontFaceImageUrl.startsWith('data:')
            ? body.trait_passport.frontFaceImageUrl.trim()
            : null;
        const nextAvatarUrl = safeExplicitImage || safePassportFrontImage;

        if (body.baseline_landmarks && body.baseline_metrics) {
          await env.DB.prepare(
            `UPDATE pets
             SET baseline_landmarks_json = ?, baseline_metrics_json = ?,
                 baseline_image_url = COALESCE(?, baseline_image_url), updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
            .bind(
              JSON.stringify(body.baseline_landmarks),
              JSON.stringify(body.baseline_metrics),
              nextAvatarUrl,
              now,
              petId,
              user.id
            )
            .run();
          ctx.waitUntil(logUserEvent(env, user.id, 'pet_baseline_saved', '/app/fgs-scan', petId));
        } else if (nextAvatarUrl) {
          await env.DB.prepare('UPDATE pets SET baseline_image_url = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(nextAvatarUrl, now, petId, user.id)
            .run();
        }

        if (body.trait_passport && typeof body.trait_passport === 'object') {
          const normalizedPassport: PetFeaturePassport = {
            version: 1,
            frontFaceImageUrl: nextAvatarUrl || existing.baseline_image_url || '',
            sideProfileImageUrl: body.trait_passport.sideProfileImageUrl || undefined,
            captureEnvironment: body.trait_passport.captureEnvironment || undefined,
            aiExtractedSummary: String(body.trait_passport.aiExtractedSummary || ''),
            traits: Array.isArray(body.trait_passport.traits) ? body.trait_passport.traits : [],
            normalRangesSummary: {
              whiskers: String(body.trait_passport.normalRangesSummary?.whiskers || '日常自然放鬆微弧度'),
              ears: String(body.trait_passport.normalRangesSummary?.ears || '雙耳自然立正或平緩微張'),
              eyes: String(body.trait_passport.normalRangesSummary?.eyes || '眼眶自然柔和明亮'),
              muzzleAndNose: String(body.trait_passport.normalRangesSummary?.muzzleAndNose || '口鼻輪廓平順無緊繃'),
            },
            updatedAt: now,
          };
          await env.DB.prepare(
            `UPDATE pets SET trait_passport_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`
          )
            .bind(JSON.stringify(normalizedPassport), now, petId, user.id)
            .run();
        }

        if (typeof body.passport_completed === 'boolean') {
          await env.DB.prepare('UPDATE pets SET passport_completed = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.passport_completed ? 1 : 0, now, petId, user.id)
            .run();
          ctx.waitUntil(
            logUserEvent(env, user.id, 'pet_passport_saved', '/app/profile', petId, {
              completed: body.passport_completed,
              traitCount: Array.isArray(body.trait_passport?.traits) ? body.trait_passport?.traits.length : 0,
            })
          );
        }

        if (typeof body.weight_kg === 'number' && body.weight_kg > 0) {
          await env.DB.prepare('UPDATE pets SET weight_kg = ?, updated_at = ? WHERE id = ? AND user_id = ?')
            .bind(body.weight_kg, now, petId, user.id)
            .run();
        }

        return jsonResponse(request, { ok: true, id: petId, avatarUrl: nextAvatarUrl || existing.baseline_image_url });
      }

      // ----------------------------------------------------------
      // 7. Daily Care Log Upsert (PUT /api/daily-care/:petId)
      // ----------------------------------------------------------
      const careMatch = /^\/api\/daily-care\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'PUT' && careMatch) {
        const petId = careMatch[1];
        const body = (await request.json().catch(() => ({}))) as {
          date?: string;
          water_ml?: number;
          water_target_ml?: number;
          appetite?: 'normal' | 'half' | 'refused';
          bristol_scale?: number;
          urine_clumps?: number;
          subq_fluid_ml?: number;
          subq_target_ml?: number;
          weight_kg?: number;
          med_evening_bp_done?: boolean;
          memo_text?: string;
          memo_image_url?: string;
          sitter_handover_active?: boolean;
        };

        const logDate = (body.date || todayIsoDate()).slice(0, 10);
        const now = new Date().toISOString();
        const id = `care-${crypto.randomUUID().slice(0, 10)}`;

        await env.DB.prepare(
          `INSERT INTO daily_care_logs (
            id, user_id, pet_id, log_date, water_ml, water_target_ml, appetite, bristol_scale,
            urine_clumps, subq_fluid_ml, subq_target_ml, weight_kg, med_evening_bp_done,
            memo_text, memo_image_url, sitter_handover_active, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(pet_id, log_date) DO UPDATE SET
            water_ml = excluded.water_ml,
            water_target_ml = excluded.water_target_ml,
            appetite = excluded.appetite,
            bristol_scale = excluded.bristol_scale,
            urine_clumps = excluded.urine_clumps,
            subq_fluid_ml = excluded.subq_fluid_ml,
            subq_target_ml = excluded.subq_target_ml,
            weight_kg = excluded.weight_kg,
            med_evening_bp_done = excluded.med_evening_bp_done,
            memo_text = excluded.memo_text,
            memo_image_url = excluded.memo_image_url,
            sitter_handover_active = excluded.sitter_handover_active,
            updated_at = excluded.updated_at`
        )
          .bind(
            id,
            user.id,
            petId,
            logDate,
            clampInt(body.water_ml, 0, 3000, 150),
            clampInt(body.water_target_ml, 50, 3000, 220),
            body.appetite === 'half' || body.appetite === 'refused' ? body.appetite : 'normal',
            clampInt(body.bristol_scale, 1, 7, 4),
            clampInt(body.urine_clumps, 0, 30, 3),
            clampInt(body.subq_fluid_ml, 0, 1000, 0),
            clampInt(body.subq_target_ml, 0, 1000, 100),
            clampFloat(body.weight_kg, 0.2, 80, 4.5),
            body.med_evening_bp_done ? 1 : 0,
            (body.memo_text || '').slice(0, 1000),
            (body.memo_image_url || '').slice(0, 300),
            body.sitter_handover_active ? 1 : 0,
            now
          )
          .run();

        ctx.waitUntil(
          logUserEvent(env, user.id, 'daily_care_saved', '/app/home', petId, {
            water_ml: body.water_ml,
            appetite: body.appetite,
            bristol_scale: body.bristol_scale,
            subq_fluid_ml: body.subq_fluid_ml,
          })
        );
        return jsonResponse(request, { ok: true, pet_id: petId, date: logDate });
      }

      // ----------------------------------------------------------
      // 8. FGS Records (POST /api/fgs-records, PATCH verify)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/fgs-records') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id = `fgs-${crypto.randomUUID().slice(0, 10)}`;
        const now = new Date().toISOString();
        const petId = String(body.pet_id || '');
        const scores = (body.scores as Record<string, unknown>) || {};

        await env.DB.prepare(
          `INSERT INTO fgs_records (
            id, user_id, pet_id, pet_name, r2_image_key, image_url, image_width, image_height,
            raw_onnx_landmarks_json, verified_landmarks_json, geometric_metrics_json, scores_json,
            ai_provider, ai_model, ai_confidence, ai_observation_notes, camera_warnings_json,
            is_verified, verified_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            user.id,
            petId,
            String(body.pet_name || '毛孩'),
            String(body.r2_image_key || ''),
            String(body.image_url || '').slice(0, 500),
            clampInt(body.image_width, 64, 4096, 720),
            clampInt(body.image_height, 64, 4096, 864),
            JSON.stringify(body.raw_onnx_landmarks || []),
            body.verified_landmarks ? JSON.stringify(body.verified_landmarks) : null,
            JSON.stringify(body.geometric_metrics || {}),
            JSON.stringify(scores),
            String(body.ai_provider || 'cloudflare-workers-ai'),
            String(body.ai_model || ''),
            clampFloat(body.ai_confidence, 0, 1, 0.85),
            String(body.ai_observation_notes || '').slice(0, 2000),
            JSON.stringify(body.camera_warnings || []),
            body.is_verified ? 1 : 0,
            body.verified_by ? String(body.verified_by) : null,
            now
          )
          .run();

        ctx.waitUntil(
          logUserEvent(env, user.id, 'fgs_record_saved', '/app/fgs-scan', petId, {
            recordId: id,
            totalScore: scores.total ?? 0,
            provider: body.ai_provider,
          })
        );

        return jsonResponse(request, { id, created_at: now, ok: true }, 201);
      }

      const fgsVerifyMatch = /^\/api\/fgs-records\/([a-zA-Z0-9_-]+)\/verify$/.exec(path);
      if (request.method === 'PATCH' && fgsVerifyMatch) {
        const recordId = fgsVerifyMatch[1];
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const whereClause = user.role === 'admin' ? 'WHERE id = ?' : 'WHERE id = ? AND user_id = ?';
        const stmt = env.DB.prepare(
          `UPDATE fgs_records
           SET verified_landmarks_json = ?, geometric_metrics_json = ?, scores_json = ?,
               ai_observation_notes = ?, is_verified = 1, verified_by = ?
           ${whereClause}`
        );
        const bindings: unknown[] = [
          JSON.stringify(body.verified_landmarks || []),
          JSON.stringify(body.geometric_metrics || {}),
          JSON.stringify(body.scores || {}),
          String(body.ai_observation_notes || ''),
          String(body.verified_by || user.display_name),
          recordId,
        ];
        if (user.role !== 'admin') bindings.push(user.id);
        await stmt.bind(...bindings).run();

        ctx.waitUntil(logUserEvent(env, user.id, 'fgs_record_verified', '/admin/fgs-dataset', '', { recordId }));
        return jsonResponse(request, { ok: true, id: recordId });
      }

      // ----------------------------------------------------------
      // 9. Blood Test Records (POST /api/blood-records)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/blood-records') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id = `blood-${crypto.randomUUID().slice(0, 10)}`;
        const now = new Date().toISOString();
        const petId = String(body.pet_id || '');

        await env.DB.prepare(
          `INSERT INTO blood_test_records (
            id, user_id, pet_id, test_date, clinic_name, analyzer_brand, r2_image_key, image_url,
            metrics_json, iris_stage, ai_provider, ai_summary, recommended_supplements_json,
            is_confirmed_by_owner, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            user.id,
            petId,
            String(body.test_date || todayIsoDate()).slice(0, 10),
            String(body.clinic_name || '合作動物醫院').slice(0, 120),
            String(body.analyzer_brand || 'IDEXX Catalyst').slice(0, 64),
            String(body.r2_image_key || '').slice(0, 200),
            String(body.image_url || '').slice(0, 500),
            JSON.stringify(body.metrics || {}),
            String(body.iris_stage || 'Stage 1'),
            String(body.ai_provider || 'cloudflare-workers-ai'),
            String(body.ai_summary || '').slice(0, 1500),
            JSON.stringify(body.recommended_supplements || []),
            1,
            now
          )
          .run();

        ctx.waitUntil(
          logUserEvent(env, user.id, 'blood_record_saved', '/app/trends', petId, {
            recordId: id,
            irisStage: body.iris_stage,
          })
        );
        return jsonResponse(request, { id, created_at: now, ok: true }, 201);
      }

      // ----------------------------------------------------------
      // 10. Clinic Referrals (POST /api/referrals, PATCH status)
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/referrals') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id = `ref-${crypto.randomUUID().slice(0, 10)}`;
        const shareToken = `pp-${bytesToHex(crypto.getRandomValues(new Uint8Array(4)))}`;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + 48 * 3600 * 1000).toISOString();

        const urgency = body.urgency_level === 'red' || body.urgency_level === 'green' ? body.urgency_level : 'yellow';

        await env.DB.prepare(
          `INSERT INTO clinic_referrals (
            id, user_id, pet_id, pet_name, breed, age_years, clinic_id, clinic_name, urgency_level,
            trigger_reason, latest_fgs_record_id, fgs_total_score, crea_value, sdma_value,
            share_token, expires_at, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
        )
          .bind(
            id,
            user.id,
            String(body.pet_id || ''),
            String(body.pet_name || '毛孩'),
            String(body.breed || ''),
            clampInt(body.age_years, 0, 35, 8),
            String(body.clinic_id || 'clinic-taipei-01'),
            String(body.clinic_name || '安禾高齡貓專科動物醫院'),
            urgency,
            String(body.trigger_reason || '').slice(0, 600),
            String(body.latest_fgs_record_id || ''),
            clampInt(body.fgs_total_score, 0, 10, 0),
            clampFloat(body.crea_value, 0, 30, 2.0),
            clampFloat(body.sdma_value, 0, 100, 14.0),
            shareToken,
            expiresAt,
            now.toISOString()
          )
          .run();

        ctx.waitUntil(
          logUserEvent(env, user.id, 'referral_created', '/app/trends', String(body.pet_id || ''), {
            shareToken,
            urgency,
          })
        );

        return jsonResponse(
          request,
          { id, share_token: shareToken, expires_at: expiresAt, status: 'pending', created_at: now.toISOString() },
          201
        );
      }

      const refPatchMatch = /^\/api\/referrals\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'PATCH' && refPatchMatch) {
        const referralId = refPatchMatch[1];
        const body = (await request.json().catch(() => ({}))) as { status?: 'pending' | 'accepted' | 'completed' };
        const status = body.status === 'accepted' || body.status === 'completed' ? body.status : 'pending';
        const whereClause = user.role === 'admin' ? 'WHERE id = ?' : 'WHERE id = ? AND user_id = ?';
        const bindings: unknown[] = [status, referralId];
        if (user.role !== 'admin') bindings.push(user.id);
        await env.DB.prepare(`UPDATE clinic_referrals SET status = ? ${whereClause}`).bind(...bindings).run();
        return jsonResponse(request, { ok: true, id: referralId, status });
      }

      // ----------------------------------------------------------
      // 10B. REAL AI: Pet Feature Passport Extraction (First-time & Profile Update)
      //      POST /api/ai/passport-extract
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/ai/passport-extract') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          sideImageDataUrl?: string;
          petId?: string;
          petName?: string;
          species?: 'cat' | 'dog';
          breed?: string;
          coatLength?: 'short' | 'long';
          captureEnvironment?: string;
        };

        if (!body.imageDataUrl || !parseDataUrl(body.imageDataUrl)) {
          return jsonResponse(request, { error: '請拍攝或上傳清晰的毛孩正面照（JPG/PNG/WebP）' }, 400);
        }

        const gate = await runVisionQualityGate(env, body.imageDataUrl);
        if (gate.qualityGate.level === 'hard_reject' || !gate.animalDetected) {
          const rejectLatency = Date.now() - startedAt;
          ctx.waitUntil(
            logUserEvent(env, user.id, 'ai_passport_extract', '/app/onboarding-passport', body.petId || '', {
              provider: gate.provider,
              model: gate.model,
              latencyMs: rejectLatency,
              qualityLevel: gate.qualityGate.level,
              reasons: gate.qualityGate.reasons,
            })
          );
          return jsonResponse(request, {
            ok: true,
            provider: gate.provider,
            model: gate.model,
            latencyMs: rejectLatency,
            animal_detected: gate.animalDetected,
            quality_gate: gate.qualityGate,
            face_box: null,
            extracted_passport: null,
          });
        }

        const speciesLabel = body.species === 'dog' ? '犬（Dog）' : '貓（Cat）';
        const systemPrompt = `你是 PetPulse AI 的「毛孩個體特徵護照（Feature Passport）」建檔引擎。
你的任務是在毛孩健康、放鬆、環境舒適的基準照中，萃取其天生臉部特徵與正常範圍，避免未來 AI 把天生特徵（例如天生鬍鬚向下彎、左右耳形微差、鼻頭色塊、舊傷無毛）誤判為疼痛。
你必須只回傳一個合法 JSON 物件，不要加任何 markdown 說明。遵守台灣《獸醫師法》，不作任何臨床診斷。`;

        const userPrompt = `請檢視這隻毛孩（名稱：${body.petName || '毛孩'}，物種：${speciesLabel}，品種：${body.breed || '未填'}，毛長：${body.coatLength === 'long' ? '長毛' : '短毛'}，環境備註：${body.captureEnvironment || '居家放鬆自然光'}）的正面基準照${body.sideImageDataUrl ? '與輔助側面照' : ''}。

請回傳以下精確 JSON：
{
  "face_box": { "cx": 0.50, "cy": 0.48, "w": 0.62, "h": 0.68 },
  "aiExtractedSummary": "繁體中文簡述這隻毛孩最鮮明的個體外觀辨識要點（40-75字）",
  "normalRangesSummary": {
    "whiskers": "描述牠平時鬍鬚自然彎曲／垂落／對稱的正常範圍",
    "ears": "描述牠雙耳放鬆與立起時的角度、耳型與對稱範圍",
    "eyes": "描述牠眼睛大小、開合程度與神態之正常範圍",
    "muzzleAndNose": "描述牠鼻頭色塊、唇線、口鼻飽滿度之正常範圍"
  },
  "traits": [
    {
      "region": "whisker" | "ear" | "eye" | "nose_muzzle" | "coat_skin" | "other",
      "label": "繁中短標題（描述你在畫面真實看到的特徵）",
      "status": "congenital" | "stable_long_term",
      "normalRange": {
        "relaxed": "放鬆舒服時該特徵的自然外觀表現",
        "alertOrEating": "警覺或進食時可能出現的正常變化",
        "symmetryNote": "左右對稱性或不同頭部角度時的透視差異說明"
      }
    }
  ]
}
注意：請務必萃取 2 到 4 個最值得 AI 記住的個體特徵（traits），每個都用繁體中文具體描述你在照片裡真實看到的特徵；絕對不要捏造看不到的特徵。`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl,
          secondaryImageDataUrl:
            body.sideImageDataUrl && parseDataUrl(body.sideImageDataUrl) ? body.sideImageDataUrl : undefined,
          maxTokens: 960,
          temperature: 0.15,
        });

        const parsed = extractJsonObject(aiResult.text) || {};
        const qualityGate = gate.qualityGate;
        const latencyMs = Date.now() - startedAt;

        const rawBox = (parsed.face_box as Record<string, unknown>) || {};
        const faceBox = {
          cx: clampFloat(rawBox.cx, 0.25, 0.75, 0.5),
          cy: clampFloat(rawBox.cy, 0.25, 0.75, 0.48),
          w: clampFloat(rawBox.w, 0.35, 0.92, 0.64),
          h: clampFloat(rawBox.h, 0.35, 0.92, 0.7),
        };

        const nowIso = new Date().toISOString();
        const rawTraits = Array.isArray(parsed.traits) ? parsed.traits : [];
        const traits: PetIndividualTrait[] = rawTraits.slice(0, 6).map((item, idx) => {
          const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const nr = (obj.normalRange && typeof obj.normalRange === 'object' ? obj.normalRange : {}) as Record<
            string,
            unknown
          >;
          const status = normalizeTraitStatus(obj.status);
          return {
            id: `trait-${crypto.randomUUID().slice(0, 8)}-${idx}`,
            region: normalizeTraitRegion(obj.region),
            label: String(obj.label || '個體臉部穩定外觀特徵').trim().slice(0, 80),
            status,
            excludeFromPainScore: status !== 'unverified',
            normalRange: {
              relaxed: String(nr.relaxed || '居家放鬆時呈現穩定自然狀態').trim().slice(0, 140),
              alertOrEating: nr.alertOrEating ? String(nr.alertOrEating).trim().slice(0, 140) : undefined,
              symmetryNote: nr.symmetryNote ? String(nr.symmetryNote).trim().slice(0, 140) : undefined,
            },
            updatedAt: nowIso,
          };
        });

        const rawRanges = (parsed.normalRangesSummary && typeof parsed.normalRangesSummary === 'object'
          ? parsed.normalRangesSummary
          : {}) as Record<string, unknown>;

        const extractedPassport: PetFeaturePassport = {
          version: 1,
          frontFaceImageUrl: '',
          captureEnvironment: body.captureEnvironment || '健康放鬆居家環境',
          aiExtractedSummary:
            typeof parsed.aiExtractedSummary === 'string' && parsed.aiExtractedSummary.trim()
              ? parsed.aiExtractedSummary.trim()
              : `${body.petName || '毛孩'} 已建立正面五官個體基準與日常自然範圍。`,
          traits,
          normalRangesSummary: {
            whiskers: String(rawRanges.whiskers || '日常自然放鬆微弧度，無明顯前傾繃緊'),
            ears: String(rawRanges.ears || '雙耳自然立正或平緩向外打開'),
            eyes: String(rawRanges.eyes || '雙眼自然明亮柔和'),
            muzzleAndNose: String(rawRanges.muzzleAndNose || '口鼻輪廓平順飽滿'),
          },
          updatedAt: nowIso,
        };

        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_passport_extract', '/app/onboarding-passport', body.petId || '', {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            qualityLevel: qualityGate.level,
            traitCount: traits.length,
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          animal_detected: true,
          quality_gate: qualityGate,
          face_box: faceBox,
          extracted_passport: extractedPassport,
        });
      }

      // ----------------------------------------------------------
      // 11. REAL AI #1: Multimodal FGS Visual Pain Screening
      //     POST /api/ai/fgs-analyze
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/ai/fgs-analyze') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          petId?: string;
          petName?: string;
          species?: 'cat' | 'dog';
          breed?: string;
          coatLength?: 'short' | 'long';
        };

        if (!body.imageDataUrl || !parseDataUrl(body.imageDataUrl)) {
          return jsonResponse(request, { error: '請上傳清晰的 JPG、PNG 或 WebP 寵物正面照片' }, 400);
        }

        const petRow = body.petId
          ? await env.DB.prepare(
              `SELECT name, species, breed, coat_length, trait_passport_json
               FROM pets WHERE id = ? AND user_id = ? LIMIT 1`
            )
              .bind(body.petId, user.id)
              .first<{
                name: string;
                species: string;
                breed: string;
                coat_length: string;
                trait_passport_json: string;
              }>()
          : null;

        const petName = petRow?.name || body.petName || '毛孩';
        const effectiveSpecies = (petRow?.species === 'dog' || body.species === 'dog' ? 'dog' : 'cat') as 'cat' | 'dog';
        const effectiveBreed = petRow?.breed || body.breed || '未填';
        const effectiveCoat = (petRow?.coat_length === 'long' || body.coatLength === 'long' ? 'long' : 'short') as
          | 'long'
          | 'short';
        const storedPassport = parseStoredPassport(petRow?.trait_passport_json);

        // Stage 1: Zero-Bias Quality Gate (never leaks pet passport text into quality check!)
        const gate = await runVisionQualityGate(env, body.imageDataUrl);
        if (gate.qualityGate.level === 'hard_reject' || !gate.animalDetected) {
          const rejectLatency = Date.now() - startedAt;
          const rejectFindings =
            gate.qualityGate.retake_guidance ||
            '拍攝條件不符合安全判讀門檻，為避免誤判毛孩情緒與疼痛狀態，請依提示重新拍攝。';
          const rejectAdvice = '請於室內明亮散射光、關閉閃光燈且毛孩平靜平視鏡頭時重新拍攝正臉。';

          ctx.waitUntil(
            logUserEvent(env, user.id, 'ai_fgs_analyze', '/app/fgs-scan', body.petId || '', {
              provider: gate.provider,
              model: gate.model,
              latencyMs: rejectLatency,
              animalDetected: gate.animalDetected,
              canScore: false,
              qualityLevel: gate.qualityGate.level,
              passportApplied: Boolean(storedPassport),
              totalScore: null,
              confidence: 0.25,
            })
          );

          return jsonResponse(request, {
            ok: true,
            provider: gate.provider,
            model: gate.model,
            latencyMs: rejectLatency,
            animal_detected: gate.animalDetected,
            detected_species: gate.detectedSpecies !== 'unknown' ? gate.detectedSpecies : effectiveSpecies,
            can_score: false,
            quality_gate: gate.qualityGate,
            passport_applied: Boolean(storedPassport),
            matched_known_traits: [],
            suspected_new_changes: [],
            face_box: { cx: 0.5, cy: 0.48, w: 0.64, h: 0.7 },
            scores: null,
            confidence: 0.25,
            warnings: gate.qualityGate.reasons,
            visual_findings: rejectFindings,
            triage_advice: rejectAdvice,
          });
        }

        const passportContext = buildPassportPromptContext(storedPassport, petName);
        const speciesLabel = effectiveSpecies === 'dog' ? '犬（Dog）' : '貓（Cat）';
        const systemPrompt = `你是 PetPulse AI 的專業伴侶動物個體化視覺初篩系統，依據蒙特婁大學 Feline Grimace Scale (FGS) 與犬隻臉部緊繃觀察指標進行非診斷性視覺評估。
先比對個體護照，再判讀疼痛變化：若上方提供這隻毛孩的個體特徵護照（例如天生鬍鬚下垂、特定色塊、雙耳微不對稱、獸醫核可之舊傷無毛），看到這些「已知正常範圍內特徵」時，必須在 matched_known_traits 列出且「排除於疼痛分數之外（不列異常）」。
你必須只回傳一個合法 JSON 物件，不要加任何 markdown 說明。遵守台灣《獸醫師法》：只提供居家視覺觀察與就醫分流參考，絕不下醫療確診。`;

        const userPrompt = `請仔細觀察這張照片（對象：${petName}，物種：${speciesLabel}，品種：${effectiveBreed}，毛長：${effectiveCoat === 'long' ? '長毛' : '短毛'}）。

${passportContext}

請回傳以下精確 JSON 格式：
{
  "face_box": { "cx": 0.50, "cy": 0.48, "w": 0.62, "h": 0.68 },
  "coat_occlusion": false,
  "scores": { "ear": <0|1|2>, "orbital": <0|1|2>, "muzzle": <0|1|2>, "whisker": <0|1|2>, "head": <0|1|2> },
  "confidence": 0.88,
  "matched_known_traits": [
    { "trait_id": "護照內的 trait_id", "label": "特徵名稱", "region": "whisker", "exclusion_note": "說明本次看到此已知特徵並已排除異常警示" }
  ],
  "suspected_new_changes": [
    { "region": "coat_skin", "label": "護照尚未記錄的新顯著外觀變化", "note": "簡短描述供飼主考慮加入追蹤" }
  ],
  "visual_findings": "用繁體中文描述在排除個體已知特徵後，這張照片實際看到的五官狀態（50-100字）",
  "triage_advice": "用繁體中文給飼主具體的居家觀察建議，並提醒非醫療診斷（40-80字）"
}`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl,
          maxTokens: 780,
          temperature: 0.15,
        });

        const parsed = extractJsonObject(aiResult.text) || {};
        const animalDetected = true;
        const qualityGate = gate.qualityGate;
        const canScore = true;

        const rawScores = (parsed.scores as Record<string, unknown>) || {};
        const ear = clampInt(rawScores.ear, 0, 2, 0);
        const orbital = clampInt(rawScores.orbital, 0, 2, 0);
        const muzzle = clampInt(rawScores.muzzle, 0, 2, 0);
        const whisker = clampInt(rawScores.whisker, 0, 2, 0);
        const head = clampInt(rawScores.head, 0, 2, 0);
        const scoresPayload = {
          ear,
          orbital,
          muzzle,
          whisker,
          head,
          total: ear + orbital + muzzle + whisker + head,
        };

        const rawBox = (parsed.face_box as Record<string, unknown>) || {};
        const faceBox = {
          cx: clampFloat(rawBox.cx, 0.25, 0.75, 0.5),
          cy: clampFloat(rawBox.cy, 0.25, 0.75, 0.48),
          w: clampFloat(rawBox.w, 0.35, 0.92, 0.64),
          h: clampFloat(rawBox.h, 0.35, 0.92, 0.7),
        };

        const warnings: string[] = [...qualityGate.reasons];
        if (parsed.coat_occlusion && !warnings.includes('long_hair_occlusion')) warnings.push('long_hair_occlusion');
        if (parsed.lighting_warning && !warnings.includes('low_light')) warnings.push('low_light');
        if (parsed.blur_warning && !warnings.includes('motion_blur')) warnings.push('motion_blur');
        if (!animalDetected && !warnings.includes('no_animal_face_detected')) warnings.push('no_animal_face_detected');

        const rawMatched = Array.isArray(parsed.matched_known_traits) ? parsed.matched_known_traits : [];
        const matchedKnownTraits = rawMatched
          .filter((item) => item && typeof item === 'object')
          .slice(0, 6)
          .map((item) => {
            const obj = item as Record<string, unknown>;
            return {
              trait_id: String(obj.trait_id || ''),
              label: String(obj.label || '').trim().slice(0, 80),
              region: normalizeTraitRegion(obj.region),
              exclusion_note: String(obj.exclusion_note || '符合已登錄之個體正常特徵，已排除異常警示')
                .trim()
                .slice(0, 140),
            };
          })
          .filter((item) => item.label.length > 0);

        const rawChanges = Array.isArray(parsed.suspected_new_changes) ? parsed.suspected_new_changes : [];
        const suspectedNewChanges = canScore
          ? rawChanges
              .filter((item) => item && typeof item === 'object')
              .slice(0, 4)
              .map((item) => {
                const obj = item as Record<string, unknown>;
                return {
                  region: normalizeTraitRegion(obj.region),
                  label: String(obj.label || '').trim().slice(0, 80),
                  note: String(obj.note || '').trim().slice(0, 140),
                };
              })
              .filter((item) => item.label.length > 0)
          : [];

        const latencyMs = Date.now() - startedAt;
        const visualFindings = !canScore
          ? qualityGate.retake_guidance ||
            (typeof parsed.visual_findings === 'string' && parsed.visual_findings.trim()
              ? parsed.visual_findings.trim()
              : '拍攝條件不符合安全判讀門檻，為避免誤判毛孩情緒與疼痛狀態，請依提示重新拍攝。')
          : typeof parsed.visual_findings === 'string' && parsed.visual_findings.trim()
            ? parsed.visual_findings.trim()
            : 'AI 視覺模型已完成個體基準對照與五官結構評估，建議可搭配手動微調 48 點確認邊界。';

        const triageAdvice = !canScore
          ? typeof parsed.triage_advice === 'string' && parsed.triage_advice.trim()
            ? parsed.triage_advice.trim()
            : '請於室內明亮散射光、關閉閃光燈且毛孩平靜平視鏡頭時重新拍攝正臉。'
          : typeof parsed.triage_advice === 'string' && parsed.triage_advice.trim()
            ? parsed.triage_advice.trim()
            : '本結果僅供居家健康初篩參考，若毛孩出現食慾下降或呼吸急促，請儘速洽詢執業獸醫師。';

        const confidence = clampFloat(parsed.confidence, 0.2, 0.99, canScore ? 0.86 : 0.25);

        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_fgs_analyze', '/app/fgs-scan', body.petId || '', {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            animalDetected,
            canScore,
            qualityLevel: qualityGate.level,
            passportApplied: Boolean(storedPassport),
            totalScore: scoresPayload?.total ?? null,
            confidence,
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          animal_detected: animalDetected,
          detected_species: gate.detectedSpecies !== 'unknown' ? gate.detectedSpecies : effectiveSpecies,
          can_score: canScore,
          quality_gate: qualityGate,
          passport_applied: Boolean(storedPassport),
          matched_known_traits: matchedKnownTraits,
          suspected_new_changes: suspectedNewChanges,
          face_box: faceBox,
          scores: scoresPayload,
          confidence,
          warnings,
          visual_findings: visualFindings,
          triage_advice: triageAdvice,
        });
      }

      // ----------------------------------------------------------
      // 12. REAL AI #2: Blood Test Sheet Multimodal OCR
      //     POST /api/ai/blood-ocr
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/ai/blood-ocr') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          clinicName?: string;
          analyzerBrand?: string;
          petId?: string;
        };

        if (!body.imageDataUrl || !parseDataUrl(body.imageDataUrl)) {
          return jsonResponse(request, { error: '請上傳清晰的血檢報告影像（JPG/PNG/WebP）' }, 400);
        }

        const systemPrompt = `你是 PetPulse AI 的獸醫紙本血檢單 OCR 結構化辨識引擎。
你必須只回傳一個合法 JSON 物件，不要加任何 markdown 說明。
請極度小心辨識小數點（例如 2.4 與 24 的差別）。未出現在報告中的項目填 null，切勿捏造數字！遵守《獸醫師法》，僅提供數據整理與衛教提示，不作醫療診斷。`;

        const userPrompt = `請讀取這張動物醫院血檢單影像（提示醫院：${body.clinicName || '自動辨識'}，檢驗儀器：${body.analyzerBrand || '自動辨識'}），回傳以下 JSON：
{
  "is_blood_sheet": true,
  "clinic_name": "辨識出的醫院名稱或空字串",
  "test_date": "YYYY-MM-DD（若無則空字串）",
  "analyzer_brand": "IDEXX Catalyst" | "Abaxis VetScan" | "Fujifilm DRI-CHEM",
  "confidence": 0.90,
  "markers": {
    "CREA": 2.4,
    "BUN": 36,
    "SDMA": 15,
    "PHOS": 4.8,
    "ALB": 3.1,
    "K": 4.2,
    "HCT": 33.5
  },
  "ai_summary": "以繁體中文整理本次實際讀到的重點指標與衛教提醒（50-100字，若非血檢單請誠實說明）",
  "warnings": ["列出模糊或建議飼主人工再次確認小數點的欄位名稱"]
}
重要：只有圖片中實際看到的數值才填數字，沒看到的填 null。`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl,
          maxTokens: 750,
          temperature: 0.1,
        });

        const parsed = extractJsonObject(aiResult.text) || {};
        const rawMarkers = (parsed.markers as Record<string, unknown>) || {};
        const cleanMarker = (key: string): number | null => {
          const v = rawMarkers[key];
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : null;
        };

        const markers = {
          CREA: cleanMarker('CREA'),
          BUN: cleanMarker('BUN'),
          SDMA: cleanMarker('SDMA'),
          PHOS: cleanMarker('PHOS'),
          ALB: cleanMarker('ALB'),
          K: cleanMarker('K'),
          HCT: cleanMarker('HCT'),
        };

        const latencyMs = Date.now() - startedAt;
        const extractedCount = Object.values(markers).filter((v) => v !== null).length;

        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_blood_ocr', '/app/trends', body.petId || '', {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            isBloodSheet: parsed.is_blood_sheet !== false,
            extractedCount,
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          is_blood_sheet: parsed.is_blood_sheet !== false,
          clinic_name: typeof parsed.clinic_name === 'string' ? parsed.clinic_name.trim() : '',
          test_date: typeof parsed.test_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.test_date) ? parsed.test_date : '',
          analyzer_brand:
            parsed.analyzer_brand === 'Abaxis VetScan' || parsed.analyzer_brand === 'Fujifilm DRI-CHEM'
              ? parsed.analyzer_brand
              : 'IDEXX Catalyst',
          confidence: clampFloat(parsed.confidence, 0.2, 0.99, extractedCount > 0 ? 0.88 : 0.4),
          markers,
          ai_summary:
            typeof parsed.ai_summary === 'string' && parsed.ai_summary.trim()
              ? parsed.ai_summary.trim()
              : extractedCount > 0
                ? `AI 已辨識出 ${extractedCount} 項血檢指標，請核對小數點後存入跨院病歷。`
                : '未能從此圖片清晰讀出標準血檢數值，請確認圖片為紙本血檢報告，或直接於下方手動填寫數值。',
          warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String).slice(0, 6) : [],
        });
      }

      // ----------------------------------------------------------
      // 12B. REAL AI #2B: Water Bowl Level Visual Estimation
      //      POST /api/ai/water-bowl
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/ai/water-bowl') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          bowlCapacityMl?: number;
          previousFillPct?: number;
          petId?: string;
          petName?: string;
          petWeightKg?: number;
        };

        if (!body.imageDataUrl || !parseDataUrl(body.imageDataUrl)) {
          return jsonResponse(request, { error: '請拍攝或上傳清晰的水碗照片（JPG/PNG/WebP）' }, 400);
        }

        const bowlCapacityMl = clampInt(body.bowlCapacityMl, 50, 3000, 300);
        const previousFillPct = clampInt(body.previousFillPct, 0, 100, 100);

        const systemPrompt = `你是 PetPulse AI 的寵物水碗視覺水量估算引擎。
你必須只回傳一個合法 JSON 物件，不要加任何 markdown 說明。
請根據照片中容器（水碗或飲水機）目前的水面高度、折射反光與濕潤線，估算剩餘水量佔滿容器容量的百分比（0-100）。
若影像模糊或不是水碗，請誠實標註 is_water_bowl: false 並在 warnings 提醒飼主從斜上方 45 度拍攝。`;

        const userPrompt = `容器滿水容量為 ${bowlCapacityMl} ml，上次補水基準水位為 ${previousFillPct}%（毛孩：${body.petName || '貓咪'}，體重 ${body.petWeightKg ?? 4.5} kg）。
請回傳以下 JSON：
{
  "is_water_bowl": true,
  "estimated_fill_pct": 65,
  "water_clarity": "clean" | "cloudy" | "debris" | "unknown",
  "confidence": 0.84,
  "ai_summary": "以繁體中文簡述目視水位高度、估算剩餘水量與換水建議（40-90字）",
  "warnings": ["如有反光、角度過平或水面雜質請簡短提醒"]
}`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl,
          maxTokens: 520,
          temperature: 0.15,
        });

        const parsed = extractJsonObject(aiResult.text) || {};
        const isWaterBowl = parsed.is_water_bowl !== false;
        const estimatedFillPct = clampInt(parsed.estimated_fill_pct, 0, 100, 55);
        const estimatedRemainingMl = Math.round((bowlCapacityMl * estimatedFillPct) / 100);
        const estimatedDrankMl =
          previousFillPct > estimatedFillPct
            ? Math.round((bowlCapacityMl * (previousFillPct - estimatedFillPct)) / 100)
            : 0;
        const clarityRaw = String(parsed.water_clarity || 'clean');
        const waterClarity =
          clarityRaw === 'cloudy' || clarityRaw === 'debris' || clarityRaw === 'unknown'
            ? clarityRaw
            : 'clean';
        const latencyMs = Date.now() - startedAt;

        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_water_bowl_scan', '/app/home', body.petId || '', {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            bowlCapacityMl,
            estimatedFillPct,
            estimatedDrankMl,
            isWaterBowl,
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          is_water_bowl: isWaterBowl,
          bowl_capacity_ml: bowlCapacityMl,
          previous_fill_pct: previousFillPct,
          estimated_fill_pct: estimatedFillPct,
          estimated_remaining_ml: estimatedRemainingMl,
          estimated_drank_ml: estimatedDrankMl,
          water_clarity: waterClarity,
          confidence: clampFloat(parsed.confidence, 0.25, 0.99, isWaterBowl ? 0.82 : 0.35),
          ai_summary:
            typeof parsed.ai_summary === 'string' && parsed.ai_summary.trim()
              ? parsed.ai_summary.trim()
              : isWaterBowl
                ? `目視容器目前約剩 ${estimatedFillPct}%（約 ${estimatedRemainingMl} ml），推估自上次水位起已飲用約 ${estimatedDrankMl} ml。`
                : '畫面未能明確辨識水碗輪廓，建議以斜上方 45 度重新拍攝，或直接點擊下方水位百分比記錄。',
          warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map(String).slice(0, 5) : [],
        });
      }

      // ----------------------------------------------------------
      // 12C. REAL AI #2C: Pet Food Label Nutrition & Safety Analysis
      //      POST /api/ai/food-label
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/ai/food-label') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          imageDataUrl?: string;
          foodType?: 'dry' | 'wet' | 'canned' | 'freeze_dried';
          petId?: string;
          petSpecies?: 'cat' | 'dog';
          petName?: string;
          petAgeLabel?: string;
          petWeightKg?: number;
          chronicConditions?: string[];
        };

        if (!body.imageDataUrl || !parseDataUrl(body.imageDataUrl)) {
          return jsonResponse(request, { error: '請拍攝或上傳清晰的飼料或罐頭成分標示（JPG/PNG/WebP）' }, 400);
        }

        const species = body.petSpecies === 'dog' ? 'dog' : 'cat';
        const weightKg = clampFloat(body.petWeightKg, 0.5, 60, 4.5);
        const conditions = Array.isArray(body.chronicConditions)
          ? body.chronicConditions.map(String).slice(0, 4)
          : [];
        const hasRenalCondition = conditions.some((c) => /腎|CKD|IRIS/i.test(c));

        const baselinePrompt =
          species === 'cat'
            ? `【貓咪公版基礎營養安全基準 (AAFCO / FEDIAF 乾物質基礎 DM%)】
- 粗蛋白 DM%：成貓最低 >= 26%，理想高肉量 35% - 55%（幼貓 >= 30%）
- 粗脂肪 DM%：最低 >= 9%，理想 12% - 28%
- 推估碳水 DM%：貓咪為純肉食動物，理想 < 12%，可接受 < 20%，>= 28% 屬於高碳水需留意體重與血糖
- 必備胺基酸：主食必須含有牛磺酸 (Taurine)
- 禁忌與風險成分檢查：洋蔥/大蒜/韭菜粉、丙二醇 (Propylene Glycol)、木糖醇、BHA/BHT/Ethoxyquin、過量人工色素與高鹽分；若標示為「副食罐/零食」，不可單獨當作主食
${hasRenalCondition ? '- 特別注意：此貓咪有腎病病史，須額外留意磷含量（建議低磷 < 0.8% DM）與適量優質蛋白。' : ''}`
            : `【犬隻公版基礎營養安全基準 (AAFCO / FEDIAF 乾物質基礎 DM%)】
- 粗蛋白 DM%：成犬最低 >= 18%，理想 22% - 35%
- 粗脂肪 DM%：最低 >= 5.5%，理想 10% - 20%
- 推估碳水 DM%：建議 < 45%
- 禁忌與風險成分檢查：洋蔥/大蒜、葡萄/葡萄乾、木糖醇、巧克力、夏威夷豆、BHA/BHT/Ethoxyquin。`;

        const systemPrompt = `你是 PetPulse AI 的寵物飼料／罐頭成分表與營養標示分析引擎。
你必須只回傳一個合法 JSON 物件，不要加任何 markdown 說明。
${baselinePrompt}
遵守《獸醫師法》，僅提供成分標示整理、公版營養比例比對與衛教提示，不構成醫療處方或臨床診斷。未見於標籤的數值請填 null，切勿捏造。`;

        const userPrompt = `毛孩檔案：${body.petName || '毛孩'}（${species === 'cat' ? '貓' : '犬'} / ${body.petAgeLabel || '成齡'} / ${weightKg}kg / 病史：${conditions.join('、') || '一般健康'}），飼主選擇餐食類型：${body.foodType || '自動辨識'}。
請讀取這張包裝成分表或營養標示照片，回傳以下 JSON：
{
  "is_food_label": true,
  "product_name": "辨識出的品牌或品名（若無法辨識填「未標示品名」）",
  "detected_food_type": "dry" | "wet" | "canned" | "freeze_dried",
  "is_complete_meal": true,
  "suitability": "suitable" | "caution" | "not_recommended",
  "suitability_score": 82,
  "as_fed": {
    "protein_pct": 11.5,
    "fat_pct": 5.2,
    "fiber_pct": 0.6,
    "moisture_pct": 78.0,
    "ash_pct": 2.2,
    "phosphorus_pct": 0.22
  },
  "taurine_found": true,
  "flagged_ingredients": ["列出檢出之風險或需留意成分，若無則回傳空陣列"],
  "pros": ["最多 3 項營養優點"],
  "ai_summary": "以繁體中文總結是否適合此毛孩食用、與公版營養基準的差異及餵食建議（60-120字）"
}`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl,
          maxTokens: 900,
          temperature: 0.15,
        });

        const parsed = extractJsonObject(aiResult.text) || {};
        const isFoodLabel = parsed.is_food_label !== false;
        const detectedTypeRaw = String(parsed.detected_food_type || body.foodType || 'canned');
        const detectedFoodType: 'dry' | 'wet' | 'canned' | 'freeze_dried' =
          detectedTypeRaw === 'dry' ||
          detectedTypeRaw === 'wet' ||
          detectedTypeRaw === 'canned' ||
          detectedTypeRaw === 'freeze_dried'
            ? detectedTypeRaw
            : 'canned';

        const rawAsFed = (parsed.as_fed as Record<string, unknown>) || {};
        const cleanPct = (k: string): number | null => {
          const v = rawAsFed[k];
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) && n >= 0 && n <= 100 ? Number(n.toFixed(2)) : null;
        };

        const proteinAsFed = cleanPct('protein_pct');
        const fatAsFed = cleanPct('fat_pct');
        const fiberAsFed = cleanPct('fiber_pct');
        const moistureDefault = detectedFoodType === 'dry' ? 10 : detectedFoodType === 'freeze_dried' ? 5 : 78;
        const moistureAsFed = cleanPct('moisture_pct');
        const ashAsFed = cleanPct('ash_pct');
        const phosAsFed = cleanPct('phosphorus_pct');

        const effectiveMoisture = moistureAsFed ?? moistureDefault;
        const dryMatterFactor = Math.max(5, 100 - effectiveMoisture);
        const proteinDm =
          proteinAsFed !== null ? Number(((proteinAsFed / dryMatterFactor) * 100).toFixed(1)) : null;
        const fatDm = fatAsFed !== null ? Number(((fatAsFed / dryMatterFactor) * 100).toFixed(1)) : null;
        const rawCarbAsFed =
          proteinAsFed !== null && fatAsFed !== null
            ? Math.max(
                0,
                Number(
                  (
                    100 -
                    proteinAsFed -
                    fatAsFed -
                    effectiveMoisture -
                    (fiberAsFed ?? (detectedFoodType === 'dry' ? 3 : 0.6)) -
                    (ashAsFed ?? (detectedFoodType === 'dry' ? 7 : 2.2))
                  ).toFixed(1)
                )
              )
            : null;
        const carbDm =
          rawCarbAsFed !== null ? Number(((rawCarbAsFed / dryMatterFactor) * 100).toFixed(1)) : null;
        const phosDm = phosAsFed !== null ? Number(((phosAsFed / dryMatterFactor) * 100).toFixed(2)) : null;

        // Deterministic baseline evaluation (AAFCO / FEDIAF)
        const minProtein = species === 'cat' ? 26 : 18;
        const idealProtein = species === 'cat' ? 35 : 22;
        const minFat = species === 'cat' ? 9 : 5.5;
        const maxIdealCarb = species === 'cat' ? 15 : 40;
        const highCarbThreshold = species === 'cat' ? 28 : 55;

        const proteinStatus: 'good' | 'low' | 'unknown' =
          proteinDm === null ? 'unknown' : proteinDm >= minProtein ? 'good' : 'low';
        const fatStatus: 'good' | 'low' | 'unknown' =
          fatDm === null ? 'unknown' : fatDm >= minFat ? 'good' : 'low';
        const carbStatus: 'good' | 'moderate' | 'high' | 'unknown' =
          carbDm === null
            ? 'unknown'
            : carbDm <= maxIdealCarb
              ? 'good'
              : carbDm < highCarbThreshold
                ? 'moderate'
                : 'high';

        const flaggedIngredients = Array.isArray(parsed.flagged_ingredients)
          ? parsed.flagged_ingredients.map(String).filter(Boolean).slice(0, 8)
          : [];
        if (hasRenalCondition && phosDm !== null && phosDm > 0.85) {
          flaggedIngredients.push(`乾物質磷含量偏高 (${phosDm}% DM，腎病貓建議 < 0.8%)`);
        }

        // Daily recommended gram estimate from RER = 70 * kg^0.75 * 1.2
        const dailyKcal = 70 * Math.pow(weightKg, 0.75) * 1.2;
        const kcalPerGram =
          detectedFoodType === 'dry' ? 3.8 : detectedFoodType === 'freeze_dried' ? 4.5 : 0.95;
        const recommendedDailyG = Math.max(15, Math.round(dailyKcal / kcalPerGram));

        let suitability: 'suitable' | 'caution' | 'not_recommended' =
          parsed.suitability === 'not_recommended' || parsed.suitability === 'caution'
            ? parsed.suitability
            : 'suitable';
        if (flaggedIngredients.length > 0 && suitability === 'suitable') {
          suitability = 'caution';
        }
        if (proteinStatus === 'low' && suitability === 'suitable') {
          suitability = 'caution';
        }

        const suitabilityScore = clampInt(
          parsed.suitability_score,
          10,
          100,
          suitability === 'suitable' ? (proteinDm !== null && proteinDm >= idealProtein ? 88 : 80) : suitability === 'caution' ? 65 : 38
        );

        const latencyMs = Date.now() - startedAt;
        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_food_label_scan', '/app/home', body.petId || '', {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            detectedFoodType,
            suitability,
            suitabilityScore,
            isFoodLabel,
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          is_food_label: isFoodLabel,
          product_name:
            typeof parsed.product_name === 'string' && parsed.product_name.trim()
              ? parsed.product_name.trim()
              : '成分標示分析項目',
          detected_food_type: detectedFoodType,
          is_complete_meal: parsed.is_complete_meal !== false,
          suitability,
          suitability_score: suitabilityScore,
          as_fed: {
            protein_pct: proteinAsFed,
            fat_pct: fatAsFed,
            fiber_pct: fiberAsFed,
            moisture_pct: moistureAsFed,
            ash_pct: ashAsFed,
            phosphorus_pct: phosAsFed,
            carb_est_pct: rawCarbAsFed,
          },
          dry_matter: {
            protein_dm_pct: proteinDm,
            fat_dm_pct: fatDm,
            carb_dm_pct: carbDm,
            phosphorus_dm_pct: phosDm,
          },
          baseline_standard: {
            species,
            protein_min_dm: minProtein,
            protein_ideal_dm: idealProtein,
            fat_min_dm: minFat,
            carb_max_ideal_dm: maxIdealCarb,
            protein_status: proteinStatus,
            fat_status: fatStatus,
            carb_status: carbStatus,
            taurine_found: parsed.taurine_found !== false,
          },
          flagged_ingredients: flaggedIngredients,
          pros: Array.isArray(parsed.pros) ? parsed.pros.map(String).filter(Boolean).slice(0, 4) : [],
          recommended_daily_g: recommendedDailyG,
          ai_summary:
            typeof parsed.ai_summary === 'string' && parsed.ai_summary.trim()
              ? parsed.ai_summary.trim()
              : isFoodLabel
                ? `已依 ${species === 'cat' ? 'AAFCO 貓咪' : 'AAFCO 犬隻'} 乾物質基準完成初篩，依 ${weightKg}kg 推估每日建議主食量約 ${recommendedDailyG}g。`
                : '未能清晰辨識營養標示或成分表，建議將包裝背面成分欄平放對焦後重新拍攝。',
        });
      }

      // ----------------------------------------------------------
      // 13. REAL AI #3: Contextual AI Triage Chat + History
      //     GET /api/chat/:petId  &  POST /api/ai/chat-triage
      // ----------------------------------------------------------
      const chatGetMatch = /^\/api\/chat\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (request.method === 'GET' && chatGetMatch) {
        const petId = chatGetMatch[1];
        const rows = await env.DB.prepare(
          `SELECT id, role, content, urgency, attachment_url, ai_provider, ai_model, home_checks_json, created_at
           FROM ai_chat_messages
           WHERE user_id = ? AND pet_id = ?
           ORDER BY created_at ASC LIMIT 60`
        )
          .bind(user.id, petId)
          .all<Record<string, unknown>>();

        return jsonResponse(request, {
          messages: (rows.results || []).map((m) => ({
            id: String(m.id),
            role: String(m.role) as 'user' | 'assistant',
            text: String(m.content),
            urgency: m.urgency ? (String(m.urgency) as 'green' | 'yellow' | 'red') : undefined,
            attachmentUrl: m.attachment_url ? String(m.attachment_url) : undefined,
            aiProvider: m.ai_provider ? String(m.ai_provider) : undefined,
            aiModel: m.ai_model ? String(m.ai_model) : undefined,
            homeChecks: m.home_checks_json ? safeJsonParse<string[]>(String(m.home_checks_json), []) : undefined,
            created_at: String(m.created_at),
          })),
        });
      }

      if (request.method === 'POST' && path === '/api/ai/chat-triage') {
        const startedAt = Date.now();
        const body = (await request.json().catch(() => ({}))) as {
          petId?: string;
          message?: string;
          imageDataUrl?: string;
          attachmentUrl?: string;
        };

        const petId = (body.petId || '').trim();
        const userText = (body.message || '').trim();
        if (!petId || !userText) {
          return jsonResponse(request, { error: '請輸入毛孩症狀或提問內容' }, 400);
        }

        // Load real live DB context for this pet
        const [petRow, fgsRow, bloodRow, careRow, recentChat] = await Promise.all([
          env.DB.prepare('SELECT * FROM pets WHERE id = ? AND user_id = ? LIMIT 1').bind(petId, user.id).first<Record<string, unknown>>(),
          env.DB.prepare('SELECT scores_json, ai_observation_notes, created_at FROM fgs_records WHERE pet_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1')
            .bind(petId, user.id)
            .first<Record<string, unknown>>(),
          env.DB.prepare('SELECT test_date, clinic_name, metrics_json, iris_stage FROM blood_test_records WHERE pet_id = ? AND user_id = ? ORDER BY test_date DESC LIMIT 1')
            .bind(petId, user.id)
            .first<Record<string, unknown>>(),
          env.DB.prepare('SELECT water_ml, water_target_ml, appetite, bristol_scale, subq_fluid_ml, weight_kg, memo_text FROM daily_care_logs WHERE pet_id = ? AND user_id = ? ORDER BY log_date DESC LIMIT 1')
            .bind(petId, user.id)
            .first<Record<string, unknown>>(),
          env.DB.prepare('SELECT role, content FROM ai_chat_messages WHERE pet_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 6')
            .bind(petId, user.id)
            .all<{ role: string; content: string }>(),
        ]);

        const petName = petRow ? String(petRow.name) : '毛孩';
        const petSpecies = petRow?.species === 'dog' ? '犬' : '貓';
        const conditions = safeJsonParse<string[]>(String(petRow?.chronic_conditions_json || '[]'), []).join('、') || '無紀錄';
        const latestFgsScore = safeJsonParse<Record<string, number>>(String(fgsRow?.scores_json || '{}'), {}).total ?? '尚無';
        const latestBloodMetrics = safeJsonParse<Record<string, { val?: number }>>(String(bloodRow?.metrics_json || '{}'), {});
        const creaVal = latestBloodMetrics.CREA?.val ?? '尚無';
        const bunVal = latestBloodMetrics.BUN?.val ?? '尚無';
        const sdmaVal = latestBloodMetrics.SDMA?.val ?? '尚無';
        const historySummary = (recentChat.results || [])
          .reverse()
          .map((m) => `${m.role === 'user' ? '飼主' : 'AI'}：${m.content.slice(0, 120)}`)
          .join('\n');

        const systemPrompt = `你是 PetPulse AI 的伴侶動物居家衛教與就醫分流助理，以繁體中文（台灣用語）回覆。
核心原則：
1. 嚴格遵守台灣《獸醫師法》：只做「分流警示（綠燈居家觀察 / 黃燈24-48小時門診 / 紅燈立即急診）」與「居家照護觀察指引」，絕不下疾病確診或開立處方藥劑量。
2. 必須結合該毛孩實際的即時病歷數據回答，不可答非所問。
3. 你必須只回傳一個合法 JSON 物件：
{
  "urgency": "green" | "yellow" | "red",
  "headline": "精簡分流建議標題（12-22字）",
  "reply": "完整衛教與照護分析（100-220字，語氣溫暖專業，結尾簡短註明僅供分流參考）",
  "home_checks": ["居家檢查項目1", "居家檢查項目2", "居家檢查項目3"],
  "should_book_vet": true
}`;

        const userPrompt = `【毛孩即時雲端檔案】
- 姓名／物種：${petName}（${petSpecies}，${petRow?.breed || '米克斯'}，${petRow?.age_label || '未知年齡'}，體重 ${careRow?.weight_kg ?? petRow?.weight_kg ?? '未知'} kg）
- 慢性病史：${conditions}
- 最新 FGS 臉部疼痛初篩：${latestFgsScore}/10（${fgsRow?.ai_observation_notes || '尚無掃描'}）
- 最新血檢（${bloodRow?.test_date || '尚無'}）：CREA ${creaVal} / BUN ${bunVal} / SDMA ${sdmaVal}（${bloodRow?.iris_stage || '無分期'}）
- 今日日常打卡：飲水 ${careRow?.water_ml ?? '無'}/${careRow?.water_target_ml ?? 220} ml、食慾 ${careRow?.appetite || '無'}、大便布里斯托第 ${careRow?.bristol_scale ?? '無'} 型、皮下輸液 ${careRow?.subq_fluid_ml ?? 0} ml
${historySummary ? `\n【近期對話摘要】\n${historySummary}` : ''}

【飼主本次提問】
${userText}`;

        const aiResult = await runVisionOrTextAI(env, {
          systemPrompt,
          userPrompt,
          imageDataUrl: body.imageDataUrl && parseDataUrl(body.imageDataUrl) ? body.imageDataUrl : undefined,
          maxTokens: 900,
          temperature: 0.25,
        });

        const parsed = extractJsonObject(aiResult.text);
        const isRedKeyword = /喘|張口呼吸|癱軟|抽搐|吐血|血便|尿不出|休克|昏迷|中毒/.test(userText);
        const urgency: 'green' | 'yellow' | 'red' =
          parsed?.urgency === 'red' || parsed?.urgency === 'green' || parsed?.urgency === 'yellow'
            ? (parsed.urgency as 'green' | 'yellow' | 'red')
            : isRedKeyword
              ? 'red'
              : 'yellow';

        const headline =
          typeof parsed?.headline === 'string' && parsed.headline.trim()
            ? parsed.headline.trim()
            : urgency === 'red'
              ? '偵測到急症高風險徵兆，建議立即就醫'
              : urgency === 'green'
                ? '目前狀態穩定，可持續居家觀察'
                : '建議 24 至 48 小時內安排門診觀察';

        const replyText =
          typeof parsed?.reply === 'string' && parsed.reply.trim()
            ? parsed.reply.trim()
            : aiResult.text.slice(0, 600);

        const homeChecks =
          Array.isArray(parsed?.home_checks) && parsed.home_checks.length > 0
            ? parsed.home_checks.map(String).slice(0, 4)
            : [
                '翻開牙齦確認黏膜呈淡粉色且微濕潤（微血管回充 < 2 秒）',
                '輕拉肩頸皮膚測試回彈時間（確認有無脫水徵兆）',
                '計算安靜睡眠時每分鐘呼吸次數（貓犬靜止多為 15–30 次/分）',
              ];

        const now1 = new Date().toISOString();
        const now2 = new Date(Date.now() + 5).toISOString();
        const userMsgId = `msg-u-${crypto.randomUUID().slice(0, 10)}`;
        const aiMsgId = `msg-a-${crypto.randomUUID().slice(0, 10)}`;
        const latencyMs = Date.now() - startedAt;

        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO ai_chat_messages (id, user_id, pet_id, role, content, urgency, attachment_url, created_at)
             VALUES (?, ?, ?, 'user', ?, NULL, ?, ?)`
          ).bind(userMsgId, user.id, petId, userText.slice(0, 2000), body.attachmentUrl || null, now1),
          env.DB.prepare(
            `INSERT INTO ai_chat_messages (id, user_id, pet_id, role, content, urgency, ai_provider, ai_model, home_checks_json, created_at)
             VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?, ?)`
          ).bind(
            aiMsgId,
            user.id,
            petId,
            replyText.slice(0, 3000),
            urgency,
            aiResult.provider,
            aiResult.model,
            JSON.stringify(homeChecks),
            now2
          ),
        ]);

        ctx.waitUntil(
          logUserEvent(env, user.id, 'ai_chat_triage', '/app/chat', petId, {
            provider: aiResult.provider,
            model: aiResult.model,
            latencyMs,
            urgency,
            hasImage: Boolean(body.imageDataUrl),
          })
        );

        return jsonResponse(request, {
          ok: true,
          provider: aiResult.provider,
          model: aiResult.model,
          latencyMs,
          userMessageId: userMsgId,
          assistantMessageId: aiMsgId,
          urgency,
          headline,
          reply: replyText,
          homeChecks,
          shouldBookVet: Boolean(parsed?.should_book_vet ?? urgency !== 'green'),
        });
      }

      // ----------------------------------------------------------
      // 14. User Event Telemetry & Beta Tester Feedback Survey
      // ----------------------------------------------------------
      if (request.method === 'POST' && path === '/api/events') {
        const body = (await request.json().catch(() => ({}))) as {
          eventType?: string;
          pagePath?: string;
          petId?: string;
          metadata?: Record<string, unknown>;
        };
        if (!body.eventType) {
          return jsonResponse(request, { error: '缺少 eventType' }, 400);
        }
        await logUserEvent(env, user.id, body.eventType, body.pagePath || '', body.petId || '', body.metadata || {});
        return jsonResponse(request, { ok: true }, 201);
      }

      if (request.method === 'GET' && path === '/api/beta-feedback/mine') {
        const rows = await env.DB.prepare(
          'SELECT * FROM beta_feedback_surveys WHERE user_id = ? ORDER BY created_at DESC LIMIT 5'
        )
          .bind(user.id)
          .all<Record<string, unknown>>();
        return jsonResponse(request, { surveys: rows.results || [] });
      }

      if (request.method === 'POST' && path === '/api/beta-feedback') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const id = `surv-${crypto.randomUUID().slice(0, 10)}`;
        const now = new Date().toISOString();

        await env.DB.prepare(
          `INSERT INTO beta_feedback_surveys (
            id, user_id, pet_species, pet_age_group, has_chronic_disease,
            usability_score, fgs_trust_score, ocr_helpfulness_score, nps_score,
            vw_too_cheap_ntd, vw_bargain_ntd, vw_expensive_ntd, vw_too_expensive_ntd,
            most_useful_feature, pain_point_quote, improvement_suggestion, willing_to_subscribe, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            id,
            user.id,
            String(body.pet_species || 'cat').slice(0, 24),
            String(body.pet_age_group || '7-11歲熟齡').slice(0, 40),
            body.has_chronic_disease ? 1 : 0,
            clampInt(body.usability_score, 1, 5, 4),
            clampInt(body.fgs_trust_score, 1, 5, 4),
            clampInt(body.ocr_helpfulness_score, 1, 5, 4),
            clampInt(body.nps_score, 0, 10, 8),
            clampInt(body.vw_too_cheap_ntd, 0, 2000, 49),
            clampInt(body.vw_bargain_ntd, 0, 2000, 99),
            clampInt(body.vw_expensive_ntd, 0, 3000, 199),
            clampInt(body.vw_too_expensive_ntd, 0, 5000, 299),
            String(body.most_useful_feature || 'AI 48點臉部疼痛初篩').slice(0, 100),
            String(body.pain_point_quote || '').slice(0, 1000),
            String(body.improvement_suggestion || '').slice(0, 1000),
            String(body.willing_to_subscribe || 'yes_149').slice(0, 40),
            now
          )
          .run();

        ctx.waitUntil(
          logUserEvent(env, user.id, 'beta_survey_submitted', '/app/feedback', '', {
            usability: body.usability_score,
            nps: body.nps_score,
            willing: body.willing_to_subscribe,
          })
        );
        return jsonResponse(request, { ok: true, id, created_at: now }, 201);
      }

      // ----------------------------------------------------------
      // 15. Admin Beta Analytics & Full CSV/JSON Export
      // ----------------------------------------------------------
      if (path.startsWith('/api/admin/')) {
        if (user.role !== 'admin') {
          return jsonResponse(request, { error: '需要系統管理員權限（請以管理員帳號登入）' }, 403);
        }

        if (request.method === 'GET' && path === '/api/admin/beta-summary') {
          const [counts, userRoster, surveys, inviteCodes, recentEvents, eventBreakdown] = await Promise.all([
            env.DB.prepare(
              `SELECT
                (SELECT COUNT(*) FROM users WHERE is_demo = 0 AND role != 'admin') AS real_testers,
                (SELECT COUNT(*) FROM users WHERE is_demo = 1) AS demo_users,
                (SELECT COUNT(*) FROM pets) AS total_pets,
                (SELECT COUNT(*) FROM daily_care_logs) AS total_care_logs,
                (SELECT COUNT(*) FROM fgs_records) AS total_fgs_records,
                (SELECT COUNT(*) FROM blood_test_records) AS total_blood_records,
                (SELECT COUNT(*) FROM ai_chat_messages WHERE role = 'user') AS total_ai_chats,
                (SELECT COUNT(*) FROM clinic_referrals) AS total_referrals,
                (SELECT COUNT(*) FROM media_objects) AS total_media_uploads,
                (SELECT COUNT(*) FROM user_events) AS total_events,
                (SELECT COUNT(*) FROM beta_feedback_surveys) AS total_surveys`
            ).first<Record<string, number>>(),
            env.DB.prepare(
              `SELECT
                u.id, u.email, u.display_name, u.role, u.invite_code_used, u.cohort_label, u.is_demo,
                u.created_at, u.last_login_at,
                (SELECT COUNT(*) FROM pets p WHERE p.user_id = u.id) AS pets_count,
                (SELECT COUNT(*) FROM daily_care_logs d WHERE d.user_id = u.id) AS care_logs_count,
                (SELECT COUNT(*) FROM fgs_records f WHERE f.user_id = u.id) AS fgs_count,
                (SELECT COUNT(*) FROM blood_test_records b WHERE b.user_id = u.id) AS blood_count,
                (SELECT COUNT(*) FROM ai_chat_messages c WHERE c.user_id = u.id AND c.role = 'user') AS chat_count,
                (SELECT COUNT(*) FROM user_events e WHERE e.user_id = u.id) AS events_count,
                (SELECT COUNT(*) FROM beta_feedback_surveys s WHERE s.user_id = u.id) AS survey_count
               FROM users u
               ORDER BY u.created_at DESC LIMIT 100`
            ).all<Record<string, unknown>>(),
            env.DB.prepare(
              `SELECT s.*, u.display_name, u.email, u.invite_code_used, u.cohort_label
               FROM beta_feedback_surveys s
               JOIN users u ON u.id = s.user_id
               ORDER BY s.created_at DESC LIMIT 100`
            ).all<Record<string, unknown>>(),
            env.DB.prepare('SELECT * FROM invite_codes ORDER BY code ASC').all<Record<string, unknown>>(),
            env.DB.prepare(
              `SELECT e.id, e.event_type, e.page_path, e.pet_id, e.metadata_json, e.created_at,
                      u.display_name, u.email, u.invite_code_used
               FROM user_events e
               JOIN users u ON u.id = e.user_id
               ORDER BY e.created_at DESC LIMIT 80`
            ).all<Record<string, unknown>>(),
            env.DB.prepare(
              `SELECT event_type, COUNT(*) AS count
               FROM user_events
               GROUP BY event_type
               ORDER BY count DESC`
            ).all<{ event_type: string; count: number }>(),
          ]);

          const surveyList = surveys.results || [];
          const avg = (key: string) =>
            surveyList.length
              ? Number(
                  (
                    surveyList.reduce((acc, s) => acc + Number(s[key] || 0), 0) / surveyList.length
                  ).toFixed(2)
                )
              : 0;

          return jsonResponse(request, {
            counts: counts || {},
            surveyAverages: {
              usability_score: avg('usability_score'),
              fgs_trust_score: avg('fgs_trust_score'),
              ocr_helpfulness_score: avg('ocr_helpfulness_score'),
              nps_score: avg('nps_score'),
              vw_too_cheap_ntd: avg('vw_too_cheap_ntd'),
              vw_bargain_ntd: avg('vw_bargain_ntd'),
              vw_expensive_ntd: avg('vw_expensive_ntd'),
              vw_too_expensive_ntd: avg('vw_too_expensive_ntd'),
            },
            users: userRoster.results || [],
            surveys: surveyList,
            inviteCodes: inviteCodes.results || [],
            recentEvents: recentEvents.results || [],
            eventBreakdown: eventBreakdown.results || [],
          });
        }

        if (request.method === 'GET' && path === '/api/admin/export') {
          const dataset = url.searchParams.get('dataset') || 'all';
          const format = url.searchParams.get('format') || 'json';
          const stamp = new Date().toISOString().slice(0, 10);

          if (format === 'csv' && dataset !== 'all') {
            const queryMap: Record<string, { sql: string; headers: string[] }> = {
              users: {
                sql: `SELECT id, email, display_name, role, invite_code_used, cohort_label, is_demo, created_at, last_login_at FROM users ORDER BY created_at DESC`,
                headers: ['id', 'email', 'display_name', 'role', 'invite_code_used', 'cohort_label', 'is_demo', 'created_at', 'last_login_at'],
              },
              surveys: {
                sql: `SELECT s.id, u.display_name, u.email, u.invite_code_used, s.pet_species, s.pet_age_group, s.has_chronic_disease, s.usability_score, s.fgs_trust_score, s.ocr_helpfulness_score, s.nps_score, s.vw_too_cheap_ntd, s.vw_bargain_ntd, s.vw_expensive_ntd, s.vw_too_expensive_ntd, s.most_useful_feature, s.willing_to_subscribe, s.pain_point_quote, s.improvement_suggestion, s.created_at FROM beta_feedback_surveys s JOIN users u ON u.id = s.user_id ORDER BY s.created_at DESC`,
                headers: [
                  'id', 'display_name', 'email', 'invite_code_used', 'pet_species', 'pet_age_group',
                  'has_chronic_disease', 'usability_score', 'fgs_trust_score', 'ocr_helpfulness_score',
                  'nps_score', 'vw_too_cheap_ntd', 'vw_bargain_ntd', 'vw_expensive_ntd', 'vw_too_expensive_ntd',
                  'most_useful_feature', 'willing_to_subscribe', 'pain_point_quote', 'improvement_suggestion', 'created_at',
                ],
              },
              events: {
                sql: `SELECT e.id, u.email, u.display_name, u.invite_code_used, e.event_type, e.page_path, e.pet_id, e.metadata_json, e.created_at FROM user_events e JOIN users u ON u.id = e.user_id ORDER BY e.created_at DESC`,
                headers: ['id', 'email', 'display_name', 'invite_code_used', 'event_type', 'page_path', 'pet_id', 'metadata_json', 'created_at'],
              },
              fgs: {
                sql: `SELECT f.id, u.email, f.pet_id, f.pet_name, f.ai_provider, f.ai_model, f.ai_confidence, f.scores_json, f.ai_observation_notes, f.is_verified, f.created_at FROM fgs_records f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC`,
                headers: ['id', 'email', 'pet_id', 'pet_name', 'ai_provider', 'ai_model', 'ai_confidence', 'scores_json', 'ai_observation_notes', 'is_verified', 'created_at'],
              },
              care: {
                sql: `SELECT d.id, u.email, d.pet_id, d.log_date, d.water_ml, d.water_target_ml, d.appetite, d.bristol_scale, d.urine_clumps, d.subq_fluid_ml, d.weight_kg, d.memo_text, d.updated_at FROM daily_care_logs d JOIN users u ON u.id = d.user_id ORDER BY d.updated_at DESC`,
                headers: ['id', 'email', 'pet_id', 'log_date', 'water_ml', 'water_target_ml', 'appetite', 'bristol_scale', 'urine_clumps', 'subq_fluid_ml', 'weight_kg', 'memo_text', 'updated_at'],
              },
              blood: {
                sql: `SELECT b.id, u.email, b.pet_id, b.test_date, b.clinic_name, b.analyzer_brand, b.iris_stage, b.ai_provider, b.metrics_json, b.ai_summary, b.created_at FROM blood_test_records b JOIN users u ON u.id = b.user_id ORDER BY b.created_at DESC`,
                headers: ['id', 'email', 'pet_id', 'test_date', 'clinic_name', 'analyzer_brand', 'iris_stage', 'ai_provider', 'metrics_json', 'ai_summary', 'created_at'],
              },
              chat: {
                sql: `SELECT c.id, u.email, c.pet_id, c.role, c.urgency, c.ai_provider, c.ai_model, c.content, c.created_at FROM ai_chat_messages c JOIN users u ON u.id = c.user_id ORDER BY c.created_at DESC`,
                headers: ['id', 'email', 'pet_id', 'role', 'urgency', 'ai_provider', 'ai_model', 'content', 'created_at'],
              },
            };

            const cfg = queryMap[dataset];
            if (!cfg) {
              return jsonResponse(request, { error: '未知匯出資料集' }, 400);
            }
            const rows = await env.DB.prepare(cfg.sql).all<Record<string, unknown>>();
            const csv = rowsToCsv(cfg.headers, rows.results || []);
            return new Response(csv, {
              status: 200,
              headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="petpulse_${dataset}_${stamp}.csv"`,
                ...getCorsHeaders(request),
              },
            });
          }

          // Full JSON Snapshot
          const [users, pets, careLogs, fgsRecords, bloodRecords, chatMessages, referrals, surveys, events, inviteCodes] =
            await Promise.all([
              env.DB.prepare('SELECT id, email, display_name, role, invite_code_used, cohort_label, is_demo, created_at, last_login_at FROM users ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM pets ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM daily_care_logs ORDER BY updated_at DESC').all(),
              env.DB.prepare('SELECT * FROM fgs_records ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM blood_test_records ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM ai_chat_messages ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM clinic_referrals ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM beta_feedback_surveys ORDER BY created_at DESC').all(),
              env.DB.prepare('SELECT * FROM user_events ORDER BY created_at DESC LIMIT 2000').all(),
              env.DB.prepare('SELECT * FROM invite_codes ORDER BY code ASC').all(),
            ]);

          const payload = {
            exported_at: new Date().toISOString(),
            project: 'PetPulse AI — Beta User Study Full Export',
            users: users.results || [],
            pets: pets.results || [],
            daily_care_logs: careLogs.results || [],
            fgs_records: fgsRecords.results || [],
            blood_test_records: bloodRecords.results || [],
            ai_chat_messages: chatMessages.results || [],
            clinic_referrals: referrals.results || [],
            beta_feedback_surveys: surveys.results || [],
            user_events: events.results || [],
            invite_codes: inviteCodes.results || [],
          };

          return new Response(JSON.stringify(payload, null, 2), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Disposition': `attachment; filename="petpulse_full_export_${stamp}.json"`,
              ...getCorsHeaders(request),
            },
          });
        }
      }

      return jsonResponse(request, { error: `找不到 API 端點：${request.method} ${path}` }, 404);
    } catch (err) {
      console.error('Worker API error:', err);
      return jsonResponse(
        request,
        { error: err instanceof Error ? err.message : '伺服器處理失敗，請稍後再試' },
        500
      );
    }
  },
};
