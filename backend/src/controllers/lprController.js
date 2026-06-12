const { Op } = require('sequelize');
const { v4: uuidv4 } = require('uuid');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const Jimp = require('jimp');
const { LprEvent, Camera } = require('../models');
const dedup = require('../utils/deduplication');
const img = require('../utils/imageStorage');
const { broadcastEvent } = require('../services/socketService');
const alertService = require('../services/alertService');

const MIN_CONFIDENCE = parseInt(process.env.HIK_CONFIDENCE_MIN, 10) || 80;
const LPR_OCR_STRICT_CROP_FIRST = String(process.env.LPR_OCR_STRICT_CROP_FIRST || '1') !== '0';
const LPR_OCR_CROP_BONUS = parseInt(process.env.LPR_OCR_CROP_BONUS || '28', 10);
const CROP_MIN_SHARPNESS = parseInt(process.env.LPR_CROP_MIN_SHARPNESS || '14', 10);
const CROP_MIN_CONTRAST = parseInt(process.env.LPR_CROP_MIN_CONTRAST || '22', 10);
const CROP_MIN_WIDTH = parseInt(process.env.LPR_CROP_MIN_WIDTH || '60', 10);
const CROP_MIN_HEIGHT = parseInt(process.env.LPR_CROP_MIN_HEIGHT || '20', 10);
const CROP_MIN_ASPECT = parseFloat(process.env.LPR_CROP_MIN_ASPECT || '2.0');
const CROP_MAX_ASPECT = parseFloat(process.env.LPR_CROP_MAX_ASPECT || '9.5');
const HARD_SAMPLE_DIR = path.resolve(__dirname, '../../artifacts/lpr-hard-samples');
const HARD_SAMPLE_FILE = path.join(HARD_SAMPLE_DIR, 'history.ndjson');

function monthDir() {
  const d = new Date();
  return `lpr/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function stripDataUrlPrefix(value = '') {
  const raw = String(value || '').trim();
  return raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
}

function normalizeCropCoordinates(crop = null) {
  const x = Number(crop?.x);
  const y = Number(crop?.y);
  const w = Number(crop?.w);
  const h = Number(crop?.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  if (w <= 0 || h <= 0) return null;
  return {
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    w: Math.max(0.01, Math.min(1, w)),
    h: Math.max(0.01, Math.min(1, h)),
  };
}

async function cropBase64ByNormalizedRect(imageB64, cropCoords) {
  const rect = normalizeCropCoordinates(cropCoords);
  if (!rect) return null;

  try {
    const raw = stripDataUrlPrefix(imageB64 || '');
    if (!raw) return null;
    const image = await Jimp.read(Buffer.from(raw, 'base64'));
    const iw = image.bitmap.width;
    const ih = image.bitmap.height;
    if (!iw || !ih) return null;

    let x = Math.floor(rect.x * iw);
    let y = Math.floor(rect.y * ih);
    let w = Math.floor(rect.w * iw);
    let h = Math.floor(rect.h * ih);

    x = Math.max(0, Math.min(iw - 1, x));
    y = Math.max(0, Math.min(ih - 1, y));
    w = Math.max(20, Math.min(iw - x, w));
    h = Math.max(10, Math.min(ih - y, h));

    if (w < 20 || h < 10) return null;

    const out = image.clone().crop(x, y, w, h);
    const dataUrl = await out.quality(90).getBase64Async(Jimp.MIME_JPEG);
    return stripDataUrlPrefix(dataUrl);
  } catch (_err) {
    return null;
  }
}

function buildDataUrlFromBase64(imageB64) {
  const raw = stripDataUrlPrefix(imageB64 || '');
  return raw ? `data:image/jpeg;base64,${raw}` : null;
}

async function analyzeCropQuality(imageB64) {
  const raw = stripDataUrlPrefix(imageB64 || '');
  if (!raw) {
    return {
      passed: false,
      score: 0,
      reasons: ['empty_crop'],
      metrics: null,
    };
  }

  try {
    const image = await Jimp.read(Buffer.from(raw, 'base64'));
    const { width, height, data } = image.bitmap;
    if (!width || !height) {
      return {
        passed: false,
        score: 0,
        reasons: ['invalid_dimensions'],
        metrics: null,
      };
    }

    let sum = 0;
    let sumSq = 0;
    let sharpAccum = 0;
    let pxCount = 0;
    let edgeCount = 0;

    const grayAt = (x, y) => {
      const idx = ((y * width) + x) * 4;
      const r = data[idx] || 0;
      const g = data[idx + 1] || 0;
      const b = data[idx + 2] || 0;
      return (0.299 * r) + (0.587 * g) + (0.114 * b);
    };

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const cur = grayAt(x, y);
        sum += cur;
        sumSq += cur * cur;
        pxCount += 1;

        if (x > 0 && y > 0) {
          const left = grayAt(x - 1, y);
          const up = grayAt(x, y - 1);
          sharpAccum += Math.abs(cur - left) + Math.abs(cur - up);
          edgeCount += 2;
        }
      }
    }

    const mean = pxCount > 0 ? (sum / pxCount) : 0;
    const variance = pxCount > 0 ? Math.max(0, (sumSq / pxCount) - (mean * mean)) : 0;
    const contrast = Math.sqrt(variance);
    const sharpness = edgeCount > 0 ? (sharpAccum / edgeCount) : 0;
    const aspect = width / Math.max(1, height);

    const reasons = [];
    if (width < CROP_MIN_WIDTH || height < CROP_MIN_HEIGHT) reasons.push('crop_too_small');
    if (aspect < CROP_MIN_ASPECT || aspect > CROP_MAX_ASPECT) reasons.push('aspect_out_of_range');
    if (contrast < CROP_MIN_CONTRAST) reasons.push('low_contrast');
    if (sharpness < CROP_MIN_SHARPNESS) reasons.push('low_sharpness');

    let score = 100;
    score -= Math.max(0, CROP_MIN_CONTRAST - contrast) * 1.8;
    score -= Math.max(0, CROP_MIN_SHARPNESS - sharpness) * 2.2;
    if (width < CROP_MIN_WIDTH) score -= 20;
    if (height < CROP_MIN_HEIGHT) score -= 15;
    if (aspect < CROP_MIN_ASPECT || aspect > CROP_MAX_ASPECT) score -= 20;
    score = clampScore(score, 0, 100);

    return {
      passed: reasons.length === 0,
      score,
      reasons,
      metrics: {
        width,
        height,
        aspect: Number(aspect.toFixed(3)),
        contrast: Number(contrast.toFixed(2)),
        sharpness: Number(sharpness.toFixed(2)),
      },
      thresholds: {
        min_width: CROP_MIN_WIDTH,
        min_height: CROP_MIN_HEIGHT,
        min_aspect: CROP_MIN_ASPECT,
        max_aspect: CROP_MAX_ASPECT,
        min_contrast: CROP_MIN_CONTRAST,
        min_sharpness: CROP_MIN_SHARPNESS,
      },
    };
  } catch (_err) {
    return {
      passed: false,
      score: 0,
      reasons: ['quality_analysis_failed'],
      metrics: null,
    };
  }
}

function normalizeDirection(direction) {
  return ['entry', 'exit'].includes(String(direction || '').toLowerCase())
    ? String(direction).toLowerCase()
    : 'unknown';
}

function parseNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeThaiDigits(value = '') {
  const map = {
    '๐': '0', '๑': '1', '๒': '2', '๓': '3', '๔': '4',
    '๕': '5', '๖': '6', '๗': '7', '๘': '8', '๙': '9',
  };
  return String(value).replace(/[๐-๙]/g, (ch) => map[ch] || ch);
}

function normalizeOcrText(value = '') {
  return normalizeThaiDigits(String(value || ''))
    .replace(/[OoQ]/g, '0')
    .replace(/[Il]/g, '1')
    .replace(/[Ss]/g, '5')
    .replace(/[Bb]/g, '8')
    .replace(/[|]/g, '1')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeThaiOnly(value = '') {
  return String(value || '').replace(/[^ก-ฮ]/g, '');
}

function fixMisreadThaiChars(text = '') {
  let result = String(text || '');
  
  // Fix "9 50 2019" -> "9 รถ 2019" (รถ was misread as 50)
  // Pattern: single digit + 50 + 4 digits
  result = result.replace(/\b(\d)\s*50\s*(\d{4})\b/g, '$1 รถ $2');
  
  // Also handle compact form: "950" -> "9รถ" (but preserve spacing if present)
  result = result.replace(/(\s|^)(\d)50(\d)/g, '$1$2รถ$3');
  
  return result;
}

const PROVINCE_ALIASES = {
  กทม: 'กรุงเทพมหานคร',
  'กทม.': 'กรุงเทพมหานคร',
  กรงเทพ: 'กรุงเทพมหานคร',
  กรงเทพมหานคร: 'กรุงเทพมหานคร',
  กรงทพมหนคร: 'กรุงเทพมหานคร',
  กรงเทมหานคร: 'กรุงเทพมหานคร',
  กรงเทพมหนคร: 'กรุงเทพมหานคร',
  กรงเทพมหานค: 'กรุงเทพมหานคร',
  กรุงเทพ: 'กรุงเทพมหานคร',
  // Consonant-only variants after normalizeThaiOnly(...)
  ฉชงทร: 'ฉะเชิงเทรา',
  ฉซงทร: 'ฉะเชิงเทรา',
  ชงทร: 'ฉะเชิงเทรา',
};

const THAI_PROVINCES = [
  'กรุงเทพมหานคร','กระบี่','กาญจนบุรี','กาฬสินธุ์','กำแพงเพชร','ขอนแก่น','จันทบุรี','ฉะเชิงเทรา',
  'ชลบุรี','ชัยนาท','ชัยภูมิ','ชุมพร','เชียงราย','เชียงใหม่','ตรัง','ตราด','ตาก','นครนายก',
  'นครปฐม','นครพนม','นครราชสีมา','นครศรีธรรมราช','นครสวรรค์','นนทบุรี','นราธิวาส','น่าน',
  'บึงกาฬ','บุรีรัมย์','ปทุมธานี','ประจวบคีรีขันธ์','ปราจีนบุรี','ปัตตานี','พระนครศรีอยุธยา',
  'พะเยา','พังงา','พัทลุง','พิจิตร','พิษณุโลก','เพชรบุรี','เพชรบูรณ์','แพร่','ภูเก็ต','มหาสารคาม',
  'มุกดาหาร','แม่ฮ่องสอน','ยโสธร','ยะลา','ร้อยเอ็ด','ระนอง','ระยอง','ราชบุรี','ลพบุรี','ลำปาง',
  'ลำพูน','เลย','ศรีสะเกษ','สกลนคร','สงขลา','สตูล','สมุทรปราการ','สมุทรสงคราม','สมุทรสาคร',
  'สระแก้ว','สระบุรี','สิงห์บุรี','สุโขทัย','สุพรรณบุรี','สุราษฎร์ธานี','สุรินทร์','หนองคาย',
  'หนองบัวลำภู','อ่างทอง','อุดรธานี','อุทัยธานี','อุตรดิตถ์','อุบลราชธานี','อำนาจเจริญ',
];

function pickProvinceCandidate(value) {
  const raw = String(value || '');
  if (!raw.trim()) return null;

  const normalized = normalizeOcrText(raw);
  const parts = normalized.split(/\s+/).filter(Boolean);
  const candidates = [];

  for (const part of parts) {
    const thai = normalizeThaiOnly(part);
    if (thai.length >= 2 && PROVINCE_ALIASES[thai]) return PROVINCE_ALIASES[thai];
    if (thai.length >= 3) candidates.push(thai);
  }

  // Join nearby tokens because province text is often split by OCR noise.
  for (let i = 0; i < parts.length - 1; i += 1) {
    const joined2 = normalizeThaiOnly(parts[i] + parts[i + 1]);
    if (joined2.length >= 4) candidates.push(joined2);
  }
  for (let i = 0; i < parts.length - 2; i += 1) {
    const joined3 = normalizeThaiOnly(parts[i] + parts[i + 1] + parts[i + 2]);
    if (joined3.length >= 5) candidates.push(joined3);
  }

  const lineCandidates = String(raw)
    .split(/[\r\n]+/)
    .map((line) => normalizeThaiOnly(line))
    .filter((s) => s.length >= 4);
  candidates.push(...lineCandidates);

  for (const cand of candidates) {
    if (PROVINCE_ALIASES[cand]) return PROVINCE_ALIASES[cand];
  }

  // Exact province name check first.
  for (const cand of candidates) {
    const exact = THAI_PROVINCES.find((p) => p === cand || cand.includes(p));
    if (exact) return exact;
  }

  return null;
}

function pickPlateCandidate(value) {
  // Fix Thai character confusions first (e.g., "950" -> "9รถ")
  let fixed = fixMisreadThaiChars(value);
  
  const normalized = normalizeOcrText(fixed).toUpperCase();
  if (!normalized) return null;

  const thaiPlateRegex = /([0-9]{1,2}\s*[ก-ฮ]{2}\s*[0-9]{4}|[ก-ฮ]{2}\s*[0-9]{4})/g;
  const thaiMatches = normalized.match(thaiPlateRegex);
  if (thaiMatches?.length) {
    const bestThai = thaiMatches.sort((a, b) => b.length - a.length)[0];
    return bestThai || null;
  }

  const compact = normalized.replace(/\s+/g, '');
  const bracketClean = compact.replace(/[^A-Z0-9\u0E00-\u0E7F-]/g, '');
  if (/^[0-9]{1,2}[ก-ฮ]{2}[0-9]{4}$/.test(bracketClean) || /^[ก-ฮ]{2}[0-9]{4}$/.test(bracketClean)) {
    return bracketClean;
  }

  const tokens = normalized.split(/\n|\r|\s+/).map((t) => t.trim()).filter(Boolean);
  for (const token of tokens) {
    const cleaned = token.replace(/[^A-Z0-9\u0E00-\u0E7F-]/g, '');
    if (/^[0-9]{1,2}[ก-ฮ]{2}[0-9]{4}$/.test(cleaned) || /^[ก-ฮ]{2}[0-9]{4}$/.test(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

function getPlatePatternType(plate = '') {
  const compact = String(plate || '').replace(/\s+/g, '');
  if (/^\d{1,2}[ก-ฮ]{2}\d{4}$/.test(compact)) return 'type_b';
  if (/^[ก-ฮ]{2}\d{4}$/.test(compact)) return 'type_a';
  return 'unknown';
}

function normalizePlateNumber(value = '') {
  const fixed = fixMisreadThaiChars(value);
  const compact = normalizeOcrText(fixed).replace(/\s+/g, '');

  const mTypeB = compact.match(/^(\d{1,2})([ก-ฮ]{2})(\d{4})$/);
  if (mTypeB) {
    return `${mTypeB[1]}${mTypeB[2]} ${mTypeB[3]}`;
  }

  const mTypeA = compact.match(/^([ก-ฮ]{2})(\d{4})$/);
  if (mTypeA) {
    return `${mTypeA[1]} ${mTypeA[2]}`;
  }

  const plain = String(value || '').trim().toUpperCase();
  return plain || null;
}

function clampScore(value, min = 0, max = 99) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function buildThaiOcrAssessment({ plate, province, rawText, confidence }) {
  const normalizedPlate = normalizePlateNumber(plate || '');
  const patternType = getPlatePatternType(normalizedPlate || '');
  const isValidPlate = patternType !== 'unknown';
  const isValidProvince = Boolean(province && THAI_PROVINCES.includes(String(province)));
  const text = String(rawText || '');

  const reasons = [];
  let score = parseNumber(confidence, 0);

  if (isValidPlate) {
    score += 15;
    reasons.push('plate_pattern_valid');
  } else {
    score -= 20;
    reasons.push('plate_pattern_invalid');
  }

  if (patternType === 'type_b') {
    score += 4;
    reasons.push('type_b_bonus');
  }

  if (isValidProvince) {
    score += 8;
    reasons.push('province_valid');
  }

  if (/[ก-ฮ]/.test(text) && /\d/.test(text)) {
    score += 4;
    reasons.push('raw_text_contains_thai_and_digits');
  }

  if (!text.trim()) {
    score -= 5;
    reasons.push('raw_text_empty');
  }

  const finalScore = clampScore(score);
  const tier = finalScore >= 85 ? 'high' : (finalScore >= 70 ? 'medium' : 'low');

  return {
    score: finalScore,
    tier,
    reasons,
    normalized_plate: normalizedPlate,
    pattern_type: patternType,
    is_valid_plate: isValidPlate,
    is_valid_province: isValidProvince,
  };
}

function buildOcrContractPayload({ ocr, provider, autoCrop = true, sourceImage = 'scene' }) {
  const normalizedPlate = normalizePlateNumber(ocr?.plate_number || '');
  const normalizedProvince = ocr?.province && THAI_PROVINCES.includes(String(ocr.province))
    ? String(ocr.province)
    : (pickProvinceCandidate(ocr?.raw_text || '') || null);
  const assessment = buildThaiOcrAssessment({
    plate: normalizedPlate,
    province: normalizedProvince,
    rawText: ocr?.raw_text,
    confidence: ocr?.confidence,
  });

  return {
    contract_version: '2026-05-10',
    pipeline: {
      provider: provider || ocr?.provider_name || 'default',
      auto_crop: Boolean(autoCrop),
      source_image: sourceImage,
      crop_used: Boolean(ocr?.crop_used),
      crop_region: ocr?.crop_region || null,
      crop_coordinates: normalizeCropCoordinates(ocr?.crop_coordinates),
    },
    plate: {
      value: normalizedPlate,
      pattern_type: assessment.pattern_type,
      is_valid: assessment.is_valid_plate,
    },
    province: {
      value: normalizedProvince,
      is_valid: assessment.is_valid_province,
    },
    score: {
      value: assessment.score,
      tier: assessment.tier,
      reasons: assessment.reasons,
    },
  };
}

function logHardSample(entry = {}) {
  try {
    fs.mkdirSync(HARD_SAMPLE_DIR, { recursive: true });
    const record = {
      ts: new Date().toISOString(),
      ...entry,
    };
    fs.appendFileSync(HARD_SAMPLE_FILE, `${JSON.stringify(record)}\n`, 'utf8');
  } catch (err) {
    console.warn('[LPR] Failed to write hard-sample log:', err.message);
  }
}

function readLatestHardSamples(limit = 50) {
  const safeLimit = Math.max(1, Math.min(200, parseInt(limit, 10) || 50));
  if (!fs.existsSync(HARD_SAMPLE_FILE)) {
    return [];
  }

  const raw = fs.readFileSync(HARD_SAMPLE_FILE, 'utf8');
  if (!raw.trim()) {
    return [];
  }

  const lines = raw.split(/\r?\n/).filter(Boolean);
  const latest = lines.slice(-safeLimit).reverse();
  const records = [];

  for (const line of latest) {
    try {
      records.push(JSON.parse(line));
    } catch (_err) {
      // Skip malformed lines while preserving the rest of the dataset.
    }
  }

  return records;
}

async function callOcrSpace(providerUrl, imageB64, timeoutMs, apiKey) {
  const ocrLang = String(process.env.LPR_OCR_LANG || 'tha').trim();
  const ocrEngine = String(process.env.LPR_OCR_ENGINE || '2').trim();

  const params = new URLSearchParams();
  params.append('base64Image', `data:image/jpeg;base64,${stripDataUrlPrefix(imageB64)}`);
  params.append('language', ocrLang);
  params.append('OCREngine', ocrEngine);
  params.append('isOverlayRequired', 'false');

  const { data } = await axios.post(providerUrl, params.toString(), {
    headers: {
      apikey: apiKey || 'helloworld',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    timeout: timeoutMs,
  });

  const parsedText = data?.ParsedResults?.[0]?.ParsedText || '';
  const parsedWords = (data?.ParsedResults || [])
    .flatMap((r) => r?.TextOverlay?.Lines || [])
    .flatMap((line) => line?.Words || [])
    .map((w) => w?.WordText)
    .filter(Boolean);

  const extracted = pickPlateCandidate([parsedText, ...parsedWords].join(' '));
  const province = pickProvinceCandidate(parsedText);
  return {
    plate_number: extracted || null,
    confidence: extracted ? 85 : 0,
    province: province || null,
    provider_used: true,
    raw_text: parsedText || null,
  };
}

function getOcrProviderConfig(provider = 'default') {
  if (provider === 'easyocr') {
    return {
      providerType: 'generic',
      providerUrl: process.env.LPR_OCR_EASY_PROVIDER_URL || 'http://lpr-ocr-easy:5002/ocr',
      timeoutMs: parseInt(process.env.LPR_OCR_EASY_TIMEOUT_MS || '90000', 10),
      apiKey: process.env.LPR_OCR_EASY_PROVIDER_KEY || '',
    };
  }

  return {
    providerType: String(process.env.LPR_OCR_PROVIDER_TYPE || 'generic').toLowerCase(),
    providerUrl: process.env.LPR_OCR_PROVIDER_URL,
    timeoutMs: parseInt(process.env.LPR_OCR_TIMEOUT_MS || '4000', 10),
    apiKey: process.env.LPR_OCR_PROVIDER_KEY || '',
  };
}

async function detectPlateByOcr(imageB64, cameraId, options = {}) {
  const providerName = String(options.provider || 'default').toLowerCase();
  const { providerUrl, providerType, timeoutMs, apiKey } = getOcrProviderConfig(providerName);
  if (!providerUrl) {
    return { plate_number: null, confidence: 0, province: null, provider_used: false };
  }

  const envRetries = Math.max(0, parseInt(process.env.LPR_OCR_MAX_RETRIES || '1', 10));
  const maxRetries = Number.isFinite(Number(options.maxRetries))
    ? Math.max(0, parseInt(options.maxRetries, 10))
    : envRetries;
  const retryOnTimeout = Boolean(options.retryOnTimeout);

  try {
    if (providerType === 'ocrspace') {
      return await callOcrSpace(providerUrl, imageB64, timeoutMs, apiKey);
    }

    const payload = {
      image_base64: stripDataUrlPrefix(imageB64),
      camera_id: cameraId || null,
      auto_crop: options.autoCrop !== false,
    };
    if (options.debug) {
      payload.debug = true;
    }
    const headers = {};
    if (apiKey) {
      headers['x-api-key'] = apiKey;
    }

    let data = null;
    let lastErr = null;
    // Retry briefly for cold-start/recreate windows (connection refused/timeouts).
    for (let attempt = 1; attempt <= (1 + maxRetries); attempt += 1) {
      try {
        const res = await axios.post(providerUrl, payload, {
          headers,
          timeout: timeoutMs,
        });
        data = res.data;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const code = err.code || '';
        // Retry only on transient connection startup errors.
        // Do not retry read timeouts, otherwise a single capture can exceed
        // reverse-proxy timeout and return 504 to the UI.
        const retriable = code === 'ECONNREFUSED'
          || code === 'ECONNRESET'
          || (retryOnTimeout && code === 'ECONNABORTED');
        if (!retriable || attempt >= (1 + maxRetries)) break;
        await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
      }
    }

    if (!data && lastErr) {
      throw lastErr;
    }

    const candidate = data?.data || data || {};
    // If the OCR service already extracted a plate_number, trust it directly.
    // Only fall back to pickPlateCandidate on raw text fields.
    const directPlate = String(candidate.plate_number || candidate.plate || '').trim() || null;
     const rawText = candidate.text || candidate.raw_text || '';
     const plate = directPlate || pickPlateCandidate(rawText);
    const confidence = parseNumber(candidate.confidence ?? candidate.score ?? 0, 0);
    const province = candidate.province || pickProvinceCandidate(rawText) || null;
   
     if (!plate) {
       console.log('[LPR OCR] No plate detected', {
         directPlate,
         rawText: rawText?.substring?.(0, 120),
         candidate: { plate_number: candidate.plate_number, confidence: candidate.confidence }
       });
     }

    return {
      plate_number: plate || null,
      // Use raw Tesseract avg_conf when available, but guarantee at least 85
      // when the OCR service already confirmed a plate_number — prevents
      // the MIN_CONFIDENCE guard from silently dropping OCR captures.
      confidence: plate ? Math.max(85, confidence) : confidence,
      province,
      raw_text: rawText || null,
      debug_candidates: candidate.debug_candidates || [],
      crop_used: Boolean(candidate.crop_used),
      crop_region: candidate.crop_region || null,
      crop_coordinates: normalizeCropCoordinates(candidate.crop_coordinates),
      plate_region_detected: Boolean(candidate.plate_region_detected),
      plate_region_score: parseNumber(candidate.plate_region_score, -1),
      provider_used: true,
      provider_name: providerName,
    };
  } catch (err) {
    return {
      plate_number: null,
      confidence: 0,
      province: null,
      raw_text: null,
      debug_candidates: [],
      plate_region_detected: false,
      plate_region_score: -1,
      provider_used: true,
      provider_name: providerName,
      provider_error: err.response?.data?.message || err.code || err.message,
    };
  }
}

async function previewOcrRun({ camera_id, image_scene_b64, image_plate_b64, provider, debug = false }) {
  const images = [
    image_scene_b64 ? { source: 'scene', image: image_scene_b64 } : null,
    image_plate_b64 ? { source: 'plate_hint', image: image_plate_b64 } : null,
  ].filter(Boolean);
  let best = null;

  const rankOcr = (item) => {
    const hasPlate = item?.plate_number ? 100 : 0;
    const hasProvince = item?.province ? 25 : 0;
    const conf = parseNumber(item?.confidence, 0);
    const hasCropCoordinates = normalizeCropCoordinates(item?.crop_coordinates) ? 1 : 0;
    const cropBonus = item?.crop_used ? LPR_OCR_CROP_BONUS : 0;
    const cropUsedBonus = item?.crop_used ? 12 : 0;
    const sceneAutoCropBonus = (item?.input_source === 'scene' && item?.crop_used) ? 10 : 0;
    const weakCoordBonus = (!item?.crop_used && hasCropCoordinates) ? 4 : 0;
    return hasPlate + hasProvince + conf + cropBonus + cropUsedBonus + sceneAutoCropBonus + weakCoordBonus;
  };

  for (const imageItem of images) {
    const ocr = await detectPlateByOcr(imageItem.image, camera_id, {
      provider,
      retryOnTimeout: true,
      maxRetries: 2,
      debug,
      autoCrop: true,
    });
    ocr.input_source = imageItem.source;

    // Part 1: strict crop-first. Early-return only when OCR result came from cropped region.
    // trust this result immediately and skip weaker alternatives.
    if (
      LPR_OCR_STRICT_CROP_FIRST
      && imageItem.source === 'scene'
      && ocr?.plate_number
      && ocr?.crop_used
    ) {
      return ocr;
    }

    if (!best) {
      best = ocr;
      continue;
    }

    // Part 2: bias scoring toward crop-based OCR to reduce full-scene false positives.
    const bestScore = rankOcr(best);
    const curScore = rankOcr(ocr);
    if (curScore > bestScore) {
      best = ocr;
    }

    if (best.plate_number && best.province && parseNumber(best.confidence, 0) >= 70) {
      break;
    }
  }

  return best || {
    plate_number: null,
    confidence: 0,
    province: null,
    raw_text: null,
    debug_candidates: [],
    provider_used: false,
  };
}

async function persistLprEvent(payload) {
  const {
    camera_id, plate_number, province, confidence, direction,
    image_plate, image_scene,
    image_plate_b64, image_scene_b64,
    raw_payload, captured_at,
  } = payload;

  const normalizedDirection = normalizeDirection(direction);

  if (!plate_number || !camera_id) {
    return { status: 400, body: { message: 'camera_id and plate_number required' } };
  }

  if ((confidence || 0) < MIN_CONFIDENCE) {
    return { status: 200, body: { message: 'Below confidence threshold — ignored' } };
  }

  if (dedup.isDuplicate('lpr', camera_id, plate_number)) {
    return { status: 200, body: { message: 'Duplicate — skipped' } };
  }

  dedup.mark('lpr', camera_id, plate_number);

  const uid = uuidv4().slice(0, 12);
  const dir = monthDir();
  const platePath = image_plate_b64 ? img.saveBase64(stripDataUrlPrefix(image_plate_b64), dir, `plate_${uid}`) : (image_plate || null);
  const scenePath = image_scene_b64 ? img.saveBase64(stripDataUrlPrefix(image_scene_b64), dir, `scene_${uid}`) : (image_scene || null);

  const event = await LprEvent.create({
    camera_id,
    plate_number,
    province,
    confidence,
    direction: normalizedDirection,
    image_plate: platePath,
    image_scene: scenePath,
    raw_payload: raw_payload || null,
    captured_at: captured_at || new Date(),
  });

  Camera.update({ last_seen: new Date() }, { where: { id: camera_id } });
  broadcastEvent('lpr:new', event.toJSON());
  alertService.checkLprAlert(event).catch(() => {});

  return { status: 201, body: event };
}

exports.ingest = async (req, res) => {
  try {
    const result = await persistLprEvent(req.body || {});
    return res.status(result.status).json(result.body);
  } catch (err) {
    console.error('[LPR] Ingest error:', err.message);
    res.status(500).json({ message: err.message });
  }
};

exports.capture = async (req, res) => {
  try {
    const {
      camera_id,
      image_scene_b64,
      image_plate_b64,
      plate_number,
      confidence,
      province,
      direction,
      raw_payload,
    } = req.body || {};

    const sceneLen = String(image_scene_b64 || '').length;
    const plateLen = String(image_plate_b64 || '').length;

    if (!camera_id || !image_scene_b64) {
      return res.status(400).json({ message: 'camera_id and image_scene_b64 are required' });
    }

    // Always evaluate the uploaded scene with auto-crop before deciding OCR result.
    // This avoids trusting a bad pre-cropped plate image that truncates key chars.
    let ocr = await previewOcrRun({
      camera_id,
      image_scene_b64,
      image_plate_b64,
      provider: 'easyocr',
      debug: false,
    });
    const finalPlate = String(plate_number || ocr.plate_number || '').trim().toUpperCase();
    const normalizedPlate = normalizePlateNumber(finalPlate);
    const normalizedProvince = province || ocr.province || pickProvinceCandidate(ocr.raw_text || '') || null;
    const assessment = buildThaiOcrAssessment({
      plate: normalizedPlate,
      province: normalizedProvince,
      rawText: ocr.raw_text,
      confidence: parseNumber(confidence, parseNumber(ocr.confidence, 0)),
    });
    const finalConfidence = Math.max(
      parseNumber(confidence, parseNumber(ocr.confidence, 0)),
      assessment.score,
    );
    const finalProvince = normalizedProvince;

    if (!normalizedPlate) {
      const regionDetected = Boolean(ocr?.plate_region_detected);
      logHardSample({
        reason: 'no_plate_detected',
        camera_id,
        provider: ocr.provider_name || 'default',
        assessment,
        ocr_text: (ocr.raw_text || '').slice(0, 200),
        province_candidate: ocr.province || null,
        plate_region_detected: regionDetected,
        plate_region_score: parseNumber(ocr?.plate_region_score, -1),
        scene_len: sceneLen,
        plate_len: plateLen,
      });
      console.log('[LPR OCR] Capture failed', {
        camera_id,
        scene_len: sceneLen,
        plate_len: plateLen,
        ocr_confidence: ocr.confidence || 0,
        ocr_text: (ocr.raw_text || '').slice(0, 120) || null,
      });
      return res.status(422).json({
        message: ocr.provider_used
          ? (regionDetected
            ? 'OCR could not read plate text clearly. Please recapture a sharper image or enter plate_number manually.'
            : 'System could not detect plate region in this image. Please upload a clearer car image or crop plate manually.')
          : 'No plate_number provided and OCR provider is not configured.',
        ocr_text: ocr.raw_text || null,
        provider_error: ocr.provider_error || null,
        plate_region_detected: regionDetected,
        plate_region_score: parseNumber(ocr?.plate_region_score, -1),
        debug_image_lengths: {
          scene_len: sceneLen,
          plate_len: plateLen,
        },
        ocr,
      });
    }

    let finalPlateB64 = image_plate_b64 || null;
    const sceneAutoCrop = await cropBase64ByNormalizedRect(image_scene_b64, ocr?.crop_coordinates);
    const sceneAutoCropQuality = await analyzeCropQuality(sceneAutoCrop);

    // Quality gate for auto-crop: reject low-quality crops before using them for OCR result persistence.
    if (!sceneAutoCropQuality.passed && normalizeCropCoordinates(ocr?.crop_coordinates)) {
      const sceneNoCropFallback = await detectPlateByOcr(image_scene_b64, camera_id, {
        provider: 'easyocr',
        retryOnTimeout: true,
        maxRetries: 1,
        debug: false,
        autoCrop: false,
      });
      sceneNoCropFallback.input_source = 'scene_no_crop_fallback';

      const currentScore = (ocr.plate_number ? 100 : 0) + (ocr.province ? 25 : 0) + parseNumber(ocr.confidence, 0);
      const fallbackScore = (sceneNoCropFallback.plate_number ? 100 : 0)
        + (sceneNoCropFallback.province ? 25 : 0)
        + parseNumber(sceneNoCropFallback.confidence, 0);

      if (fallbackScore >= currentScore) {
        ocr = {
          ...sceneNoCropFallback,
          crop_quality: sceneAutoCropQuality,
        };
      }
    }

    if (sceneAutoCrop && sceneAutoCropQuality.passed) {
      finalPlateB64 = sceneAutoCrop;
    }

    const result = await persistLprEvent({
      camera_id,
      plate_number: normalizedPlate,
      confidence: finalConfidence,
      province: finalProvince,
      direction: normalizeDirection(direction),
      image_scene_b64,
      image_plate_b64: finalPlateB64,
      raw_payload: {
        source: 'ui_capture',
        ocr,
        ...(raw_payload || {}),
      },
      captured_at: new Date(),
    });

    if (assessment.tier === 'low') {
      logHardSample({
        reason: 'low_tier_capture',
        camera_id,
        provider: ocr.provider_name || 'default',
        assessment,
        plate_number: normalizedPlate,
        province: finalProvince,
        ocr_text: (ocr.raw_text || '').slice(0, 200),
        crop_used: Boolean(ocr.crop_used),
        crop_region: ocr.crop_region || null,
      });
    }

    return res.status(result.status).json({
      ...(result.body?.toJSON ? result.body.toJSON() : result.body),
      ocr_assessment: assessment,
      ocr_contract: buildOcrContractPayload({
        ocr: {
          ...ocr,
          plate_number: normalizedPlate,
          province: finalProvince,
          confidence: finalConfidence,
        },
        provider: ocr.provider_name || 'default',
        autoCrop: true,
        sourceImage: ocr.input_source || (image_plate_b64 ? 'plate_hint' : 'scene'),
      }),
      capture_meta: {
        used_ocr: Boolean(ocr.provider_used),
        ocr_plate: normalizePlateNumber(ocr.plate_number || '') || null,
        crop_coordinates: normalizeCropCoordinates(ocr?.crop_coordinates),
        image_plate_autocrop_used: Boolean(sceneAutoCrop && sceneAutoCropQuality.passed),
        crop_quality: sceneAutoCropQuality,
      },
    });
  } catch (err) {
    console.error('[LPR] Capture error:', err.message);
    return res.status(500).json({ message: err.message });
  }
};

exports.previewAutoCrop = async (req, res) => {
  try {
    const body = req.body || {};
    const delegatedReq = {
      body: {
        ...body,
        provider: body.provider || 'easyocr',
        auto_crop: body.auto_crop !== false,
      },
    };
    req.body = delegatedReq.body;
    return exports.preview(req, res);
  } catch (err) {
    console.error('[LPR] Preview auto-crop OCR error:', err.message);
    return res.status(500).json({ message: err.message });
  }
};

exports.preview = async (req, res) => {
  try {
    const {
      camera_id,
      image_scene_b64,
      image_plate_b64,
      provider = 'easyocr',
      auto_crop = true,
    } = req.body || {};

    if (!image_scene_b64) {
      return res.status(400).json({ message: 'image_scene_b64 is required' });
    }

    const ocr = await previewOcrRun({ camera_id, image_scene_b64, image_plate_b64, provider, debug: false });
    const ocrContract = buildOcrContractPayload({
      ocr,
      provider,
      autoCrop: auto_crop,
      sourceImage: ocr?.input_source || (image_plate_b64 ? 'plate_hint' : 'scene'),
    });
    return res.json({
      preview_only: true,
      provider,
      auto_crop: Boolean(auto_crop),
      plate_number: ocr?.plate_number || null,
      province: ocr?.province || null,
      confidence: parseNumber(ocr?.confidence, 0),
      ocr_text: ocr?.raw_text || null,
      crop_coordinates: normalizeCropCoordinates(ocr?.crop_coordinates),
      plate_region_detected: Boolean(ocr?.plate_region_detected),
      plate_region_score: parseNumber(ocr?.plate_region_score, -1),
      provider_error: ocr?.provider_error || null,
      ocr_assessment: buildThaiOcrAssessment({
        plate: ocr?.plate_number,
        province: ocr?.province,
        rawText: ocr?.raw_text,
        confidence: ocr?.confidence,
      }),
      ocr_contract: ocrContract,
      ocr,
    });
  } catch (err) {
    console.error('[LPR] Preview OCR error:', err.message);
    return res.status(500).json({ message: err.message });
  }
};

exports.previewDebug = async (req, res) => {
  try {
    const {
      camera_id,
      image_scene_b64,
      image_plate_b64,
      provider = 'easyocr',
      auto_crop = true,
    } = req.body || {};

    if (!image_scene_b64) {
      return res.status(400).json({ message: 'image_scene_b64 is required' });
    }

    const ocr = await previewOcrRun({ camera_id, image_scene_b64, image_plate_b64, provider, debug: true });
    const ocrContract = buildOcrContractPayload({
      ocr,
      provider,
      autoCrop: auto_crop,
      sourceImage: ocr?.input_source || (image_plate_b64 ? 'plate_hint' : 'scene'),
    });
    return res.json({
      preview_only: true,
      debug_mode: true,
      provider,
      auto_crop: Boolean(auto_crop),
      plate_number: ocr?.plate_number || null,
      province: ocr?.province || null,
      confidence: parseNumber(ocr?.confidence, 0),
      ocr_text: ocr?.raw_text || null,
      crop_coordinates: normalizeCropCoordinates(ocr?.crop_coordinates),
      plate_region_detected: Boolean(ocr?.plate_region_detected),
      plate_region_score: parseNumber(ocr?.plate_region_score, -1),
      provider_error: ocr?.provider_error || null,
      ocr_assessment: buildThaiOcrAssessment({
        plate: ocr?.plate_number,
        province: ocr?.province,
        rawText: ocr?.raw_text,
        confidence: ocr?.confidence,
      }),
      ocr_contract: ocrContract,
      ocr_debug_candidates: ocr?.debug_candidates || [],
      ocr,
    });
  } catch (err) {
    console.error('[LPR] Preview debug OCR error:', err.message);
    return res.status(500).json({ message: err.message });
  }
};

exports.previewCropDebug = async (req, res) => {
  try {
    const {
      camera_id,
      image_scene_b64,
      image_plate_b64,
      provider = 'easyocr',
      auto_crop = true,
    } = req.body || {};

    if (!image_scene_b64) {
      return res.status(400).json({ message: 'image_scene_b64 is required' });
    }

    const ocr = await previewOcrRun({ camera_id, image_scene_b64, image_plate_b64, provider, debug: true });
    const cropCoords = normalizeCropCoordinates(ocr?.crop_coordinates);
    const sceneAutoCrop = cropCoords ? await cropBase64ByNormalizedRect(image_scene_b64, cropCoords) : null;
    const cropQuality = await analyzeCropQuality(sceneAutoCrop);

    return res.json({
      preview_only: true,
      debug_mode: true,
      debug_crop: true,
      provider,
      auto_crop: Boolean(auto_crop),
      crop_coordinates: cropCoords,
      crop_quality: cropQuality,
      cropped_image_b64: sceneAutoCrop,
      cropped_image_data_url: buildDataUrlFromBase64(sceneAutoCrop),
      plate_number: ocr?.plate_number || null,
      province: ocr?.province || null,
      confidence: parseNumber(ocr?.confidence, 0),
      ocr_text: ocr?.raw_text || null,
      ocr_debug_candidates: ocr?.debug_candidates || [],
      ocr,
    });
  } catch (err) {
    console.error('[LPR] Preview crop-debug error:', err.message);
    return res.status(500).json({ message: err.message });
  }
};

exports.listHardSamples = async (req, res) => {
  try {
    const { limit = 50 } = req.query || {};
    const rows = readLatestHardSamples(limit);
    return res.json({
      total: rows.length,
      limit: Math.max(1, Math.min(200, parseInt(limit, 10) || 50)),
      data: rows,
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

exports.list = async (req, res) => {
  const { page = 1, limit = 50, plate, camera_id, from, to } = req.query;
  const where = {};
  if (plate)     where.plate_number = { [Op.like]: `%${plate}%` };
  if (camera_id) where.camera_id = camera_id;
  if (from || to) {
    where.captured_at = {};
    if (from) where.captured_at[Op.gte] = new Date(from);
    if (to)   where.captured_at[Op.lte] = new Date(to);
  }
  const { rows, count } = await LprEvent.findAndCountAll({
    where,
    include: [{ model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] }],
    order: [['captured_at', 'DESC']],
    limit: parseInt(limit, 10),
    offset: (parseInt(page, 10) - 1) * parseInt(limit, 10),
  });
  res.json({ total: count, page: parseInt(page, 10), data: rows });
};

exports.get = async (req, res) => {
  const event = await LprEvent.findByPk(req.params.id, {
    include: [{ model: Camera, as: 'camera', attributes: ['id', 'name', 'location'] }],
  });
  if (!event) return res.status(404).json({ message: 'Not found' });
  res.json(event);
};

// ─── Stats (GET /api/lpr/stats) ──────────────────────────────────────────────
exports.stats = async (req, res) => {
  try {
    const { from, to, camera_id } = req.query;
    const where = {};
    if (camera_id) where.camera_id = camera_id;
    const start = from ? new Date(from) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const end   = to   ? new Date(to)   : new Date();
    where.captured_at = { [Op.between]: [start, end] };
    const total = await LprEvent.count({ where });
    res.json({ total, from: start, to: end });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};
