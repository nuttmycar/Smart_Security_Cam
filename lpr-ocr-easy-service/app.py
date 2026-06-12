import base64
import io
import logging
import os
import re
from difflib import SequenceMatcher

import cv2
import easyocr
import numpy as np
from flask import Flask, jsonify, request
from flask_cors import CORS
from PIL import Image

logging.basicConfig(level=logging.INFO, format='%(asctime)s - [%(levelname)s] - %(message)s')
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

reader = easyocr.Reader(['th', 'en'], gpu=False, verbose=False)
PLATE_DETECT_MIN_SCORE = float(os.getenv('LPR_PLATE_DETECT_MIN_SCORE', '0.48'))

THAI_DIGITS = str.maketrans('๐๑๒๓๔๕๖๗๘๙', '0123456789')
_OCR_FIXES = str.maketrans({
    'O': '0', 'o': '0',
    'I': '1', 'l': '1', '|': '1',
    'S': '5', 'Z': '2', 'B': '8',
    'Q': '0', 'D': '0',
})

# Thai character confusions - commonly misread as digits
# "รถ" (ro-rod) is often read as "50" or "5"
_THAI_CHAR_FIXES = {
    '50': 'รถ',      # 50 might be รถ (common in Thai plates)
    '5': 'รถ',       # Single 5 might also be รถ
}

_RE_TYPE_A = re.compile(r'([ก-ฮ]{2})\s*(\d{4})')
_RE_TYPE_B = re.compile(r'(\d{1,2})\s*([ก-ฮ]{2})\s*(\d{4})')

THAI_PROVINCES = [
    'กรุงเทพมหานคร','กระบี่','กาญจนบุรี','กาฬสินธุ์','กำแพงเพชร','ขอนแก่น','จันทบุรี','ฉะเชิงเทรา',
    'ชลบุรี','ชัยนาท','ชัยภูมิ','ชุมพร','เชียงราย','เชียงใหม่','ตรัง','ตราด','ตาก','นครนายก',
    'นครปฐม','นครพนม','นครราชสีมา','นครศรีธรรมราช','นครสวรรค์','นนทบุรี','นราธิวาส','น่าน',
    'บึงกาฬ','บุรีรัมย์','ปทุมธานี','ประจวบคีรีขันธ์','ปราจีนบุรี','ปัตตานี','พระนครศรีอยุธยา',
    'พะเยา','พังงา','พัทลุง','พิจิตร','พิษณุโลก','เพชรบุรี','เพชรบูรณ์','แพร่','ภูเก็ต','มหาสารคาม',
    'มุกดาหาร','แม่ฮ่องสอน','ยโสธร','ยะลา','ร้อยเอ็ด','ระนอง','ระยอง','ราชบุรี','ลพบุรี','ลำปาง',
    'ลำพูน','เลย','ศรีสะเกษ','สกลนคร','สงขลา','สตูล','สมุทรปราการ','สมุทรสงคราม','สมุทรสาคร',
    'สระแก้ว','สระบุรี','สิงห์บุรี','สุโขทัย','สุพรรณบุรี','สุราษฎร์ธานี','สุรินทร์','หนองคาย',
    'หนองบัวลำภู','อ่างทอง','อุดรธานี','อุทัยธานี','อุตรดิตถ์','อุบลราชธานี','อำนาจเจริญ'
]

PROVINCE_ALIASES = {
    'กทม': 'กรุงเทพมหานคร',
    'กรงเทพ': 'กรุงเทพมหานคร',
    'กรงเทพมหานคร': 'กรุงเทพมหานคร',
    'กรงเทพมหนคร': 'กรุงเทพมหานคร',
    'ฉชงทร': 'ฉะเชิงเทรา',
    'ฉซงทร': 'ฉะเชิงเทรา',
    'ชงทร': 'ฉะเชิงเทรา',
}


def decode_image(image_base64):
    raw = str(image_base64 or '')
    if ',' in raw:
        raw = raw.split(',', 1)[1]
    binary = base64.b64decode(raw)
    image = Image.open(io.BytesIO(binary)).convert('RGB')
    return np.array(image)


def normalize_text(value=''):
    return (
        str(value or '')
        .translate(THAI_DIGITS)
        .translate(_OCR_FIXES)
        .replace('\r', ' ')
        .strip()
    )


def fix_misread_thai_chars(text=''):
    """
    Fix common Thai character confusions in OCR output.
    e.g., "9 50 2019" -> "9 รถ 2019" (รถ was misread as 50)
    """
    result = str(text or '')
    
    # Pattern: single digit + "50" + single digit = likely "digit + รถ + digit"
    # This is common in Thai plates like "9 รถ 2019"
    result = re.sub(r'\b(\d)\s*50\s*(\d{4})\b', r'\1 รถ \2', result)
    
    # Also handle case where 50 is directly attached: "950" -> "9รถ"
    # But only in top plate context (when surrounded by spaces or at word boundary)
    result = re.sub(r'(\s|^)(\d)50(\d)', r'\1\2รถ\3', result)
    
    return result


def split_normalized_lines(value=''):
    raw = str(value or '').translate(THAI_DIGITS).translate(_OCR_FIXES)
    lines = []
    for part in re.split(r'[\r\n]+', raw):
        clean = re.sub(r'\s+', ' ', part).strip()
        if clean:
            lines.append(clean)
    return lines


def normalize_thai_only(value=''):
    return re.sub(r'[^ก-ฮ]', '', str(value or ''))


def format_thai_plate(letters, digits):
    num = digits.lstrip('0') or digits[-1]
    return f'{letters} {num}'


def _split_plate_parts(plate=''):
    src = str(plate or '').strip()
    if not src:
        return {'prefix': '', 'letters': '', 'digits': ''}

    m_with_prefix = re.match(r'^(\d{1,2})([ก-ฮ]{2})\s*(\d{4})$', re.sub(r'\s+', '', src))
    if m_with_prefix:
        return {
            'prefix': m_with_prefix.group(1),
            'letters': m_with_prefix.group(2),
            'digits': m_with_prefix.group(3),
        }

    m_no_prefix = re.match(r'^([ก-ฮ]{2})\s*(\d{4})$', src)
    if m_no_prefix:
        return {
            'prefix': '',
            'letters': m_no_prefix.group(1),
            'digits': m_no_prefix.group(2),
        }

    compact = re.sub(r'\s+', '', src)
    m_no_prefix_compact = re.match(r'^([ก-ฮ]{2})(\d{4})$', compact)
    if m_no_prefix_compact:
        return {
            'prefix': '',
            'letters': m_no_prefix_compact.group(1),
            'digits': m_no_prefix_compact.group(2),
        }

    return {'prefix': '', 'letters': '', 'digits': ''}


def _compose_plate(parts):
    prefix = parts.get('prefix') or ''
    letters = parts.get('letters') or ''
    digits = parts.get('digits') or ''
    if not letters or not digits:
        return ''
    if prefix:
        return f'{prefix}{letters} {digits}'
    return f'{letters} {digits}'


def _apply_plate_province_rules(ranked_plates, province=None):
    if not ranked_plates:
        return ranked_plates

    result = []
    for cand in ranked_plates:
        item = dict(cand)
        plate = str(item.get('plate_number') or '').strip()
        parts = _split_plate_parts(plate)

        if province == 'กรุงเทพมหานคร' and parts.get('letters') == 'ภท':
            parts['letters'] = 'กท'
            fixed = _compose_plate(parts)
            if fixed:
                item['plate_number'] = fixed
                item['score'] = round(float(item.get('score', 0)) + 12.0, 2)
                item['reason'] = f"{item.get('reason', 'cand')}|bkk_gth_fix"

        result.append(item)

    dedup = {}
    for cand in result:
        key = cand.get('plate_number')
        if not key:
            continue
        if key not in dedup or float(cand.get('score', 0)) > float(dedup[key].get('score', 0)):
            dedup[key] = cand

    ranked = sorted(dedup.values(), key=lambda x: float(x.get('score', 0)), reverse=True)
    return ranked


def _collect_plate_candidates(text=''):
    # First, fix any Thai characters that were misread as digits
    text = fix_misread_thai_chars(text)
    
    lines = split_normalized_lines(text)
    if not lines:
        return []

    candidates = []

    def push(plate, score, reason):
        plate_text = str(plate or '').strip()
        if not plate_text:
            return
        candidates.append({
            'plate_number': plate_text,
            'score': round(float(score), 2),
            'reason': reason,
        })

    # Single-line patterns.
    for idx, line in enumerate(lines):
        clean = re.sub(r'[^ก-ฮA-Z0-9\s]', ' ', line)
        compact = re.sub(r'\s+', '', clean)
        m_b = re.search(r'(\d{1,2})([ก-ฮ]{2})(\d{4})', compact)
        if m_b:
            push(
                f'{m_b.group(1)}{format_thai_plate(m_b.group(2), m_b.group(3))}',
                145 - (idx * 4),
                f'line_type_b_{idx}',
            )
        m_a = re.search(r'([ก-ฮ]{2})\s*(\d{4})', clean)
        if m_a:
            push(
                format_thai_plate(m_a.group(1), m_a.group(2)),
                132 - (idx * 4),
                f'line_type_a_{idx}',
            )
        m_split = re.search(r'([ก-ฮ]{2})\s*((?:\d\s*){4,8})', clean)
        if m_split:
            digits = re.sub(r'\D', '', m_split.group(2) or '')
            if len(digits) >= 4:
                exact_bonus = 18 if len(digits) == 4 else max(0, 12 - ((len(digits) - 4) * 4))
                push(
                    format_thai_plate(m_split.group(1), digits[-4:]),
                    108 + exact_bonus - (idx * 3),
                    f'line_split_{idx}',
                )

    # Cross-line assembly for formats split over multiple lines, e.g. 2058 + กท.
    letter_lines = []
    digit_lines = []
    for idx, line in enumerate(lines):
        thai_only = normalize_thai_only(line)
        compact = re.sub(r'\s+', '', line)
        digits = re.sub(r'\D', '', compact)
        if len(thai_only) == 2 and len(compact) <= 8:
            letter_lines.append((idx, thai_only))
        if len(digits) >= 4:
            digit_lines.append((idx, digits))

    long_thai_line_idx = [i for i, line in enumerate(lines) if len(normalize_thai_only(line)) >= 6]
    for l_idx, letters in letter_lines:
        for d_idx, digits in digit_lines:
            if abs(l_idx - d_idx) > 3:
                continue
            score = 100
            score += 24 if len(digits) == 4 else max(-15, 10 - ((len(digits) - 4) * 4))
            score += max(0, 18 - (abs(l_idx - d_idx) * 6))
            score += max(0, 12 - (min(l_idx, d_idx) * 3))
            if d_idx < l_idx:
                score += 6
            if any(i < l_idx for i in long_thai_line_idx):
                # Avoid favoring noisy two-letter fragments found below province text.
                score -= 12

            push(
                format_thai_plate(letters, digits[-4:]),
                score,
                f'cross_{d_idx}_{l_idx}',
            )

    # De-duplicate by keeping the highest score per normalized plate text.
    merged = {}
    for cand in candidates:
        key = cand['plate_number']
        if key not in merged or cand['score'] > merged[key]['score']:
            merged[key] = cand

    ranked = sorted(merged.values(), key=lambda x: x['score'], reverse=True)
    return ranked


def _expand_bbox(x, y, w, h, img_w, img_h):
    # Keep extra context around the detected plate so OCR does not lose edge chars.
    pad_x = max(12, int(w * 0.14))
    pad_y = max(8, int(h * 0.35))
    x1 = max(0, x - pad_x)
    y1 = max(0, y - pad_y)
    x2 = min(img_w, x + w + pad_x)
    y2 = min(img_h, y + h + pad_y)
    return x1, y1, x2, y2


def find_plate_crop(image):
    h_img, w_img = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    blur = cv2.bilateralFilter(gray, 9, 75, 75)
    edges = cv2.Canny(blur, 30, 180)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    masks = [edges, otsu, cv2.bitwise_not(otsu)]
    img_area = h_img * w_img
    best = None
    best_score = -1.0
    best_coords = None  # Will store (x1, y1, x2, y2) in pixel coordinates

    for mask in masks:
        closed = cv2.morphologyEx(
            mask,
            cv2.MORPH_CLOSE,
            cv2.getStructuringElement(cv2.MORPH_RECT, (5, 3)),
            iterations=1,
        )
        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        contours = sorted(contours, key=cv2.contourArea, reverse=True)[:50]
        for cnt in contours:
            x, y, w, h = cv2.boundingRect(cnt)
            if h == 0:
                continue
            area = w * h
            aspect = w / float(h)
            if not (1.8 <= aspect <= 9.5):
                continue
            if not (img_area * 0.0008 <= area <= img_area * 0.65):
                continue
            if w < 24 or h < 8:
                continue
            aspect_score = max(0.0, 1.0 - min(abs(aspect - 4.2) / 4.2, 1.0))
            area_score = min(1.0, (area / float(img_area)) / 0.03)
            score = (0.6 * aspect_score) + (0.4 * area_score)
            if score <= best_score:
                continue
            x1, y1, x2, y2 = _expand_bbox(x, y, w, h, w_img, h_img)
            best = image[y1:y2, x1:x2]
            best_coords = (x1, y1, x2, y2)
            best_score = score
    detected = best is not None and best_score >= PLATE_DETECT_MIN_SCORE
    if not detected:
        return None, None, best_score
    return best, best_coords, best_score


def generate_roi_crops(image):
    h, w = image.shape[:2]
    rois = [
        (int(w * 0.20), int(h * 0.40), int(w * 0.80), int(h * 0.82)),
        (int(w * 0.12), int(h * 0.46), int(w * 0.88), int(h * 0.90)),
        (int(w * 0.05), int(h * 0.55), int(w * 0.95), int(h * 0.98)),
    ]
    crops = []
    for x1, y1, x2, y2 in rois:
        crop = image[max(0, y1):min(h, y2), max(0, x1):min(w, x2)]
        if crop.size:
            crops.append(crop)
    return crops


def extract_plate_candidate(text):
    # Fix Thai character confusions first
    text = fix_misread_thai_chars(text)
    
    ranked = _collect_plate_candidates(text)
    if ranked:
        return ranked[0]['plate_number']

    norm = normalize_text(text)
    clean = re.sub(r'[^ก-ฮA-Z0-9\s]', ' ', norm)
    m = _RE_TYPE_B.search(clean)
    if m:
        return f'{m.group(1)}{format_thai_plate(m.group(2), m.group(3))}'
    m = _RE_TYPE_A.search(clean)
    if m:
        return format_thai_plate(m.group(1), m.group(2))
    return None


def extract_province_candidate(text=''):
    lines = split_normalized_lines(text)
    norm = normalize_text(text)
    if not norm and not lines:
        return None

    ordered = []
    if len(lines) >= 2:
        ordered.extend(lines[1:])
        ordered.append(lines[0])
    elif lines:
        ordered.extend(lines)
    elif norm:
        ordered.append(norm)

    parts = []
    for line_text in ordered:
        parts.extend([p for p in re.split(r'\s+', line_text) if p])

    # Pass 1 — exact full-form match (highest precision, preserves vowels).
    # This catches e.g. 'เชียงใหม่' before falling through to consonant-only scoring
    # which can incorrectly prefer 'เชียงราย' when both appear in the same OCR text.
    for part in parts:
        if part in THAI_PROVINCES:
            return part
        if part in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[part]

    # Pass 2 — exact multi-word combinations (with vowels).
    for i in range(len(parts) - 1):
        combo = parts[i] + parts[i + 1]
        if combo in THAI_PROVINCES:
            return combo
        if combo in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[combo]

    # Pass 3 — fuzzy match on full-form parts (better than consonant-only for similarity).
    full_cands = [p for p in parts if len(normalize_thai_only(p)) >= 3]
    best_name = None
    best_score = 0.0
    for part in full_cands:
        for prov in THAI_PROVINCES:
            score = SequenceMatcher(None, part, prov).ratio()
            if score > best_score:
                best_score = score
                best_name = prov
    if best_name and best_score >= 0.72:
        return best_name

    # Pass 4 — consonant-only fallback (original logic, lower threshold).
    candidates = []
    for part in parts:
        thai = normalize_thai_only(part)
        if len(thai) >= 2 and thai in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[thai]
        if len(thai) >= 3:
            candidates.append(thai)
    for i in range(len(parts) - 1):
        joined = normalize_thai_only(parts[i] + parts[i + 1])
        if len(joined) >= 4:
            candidates.append(joined)
    for line_text in ordered:
        line_joined = normalize_thai_only(line_text)
        if len(line_joined) >= 4:
            candidates.append(line_joined)

    seen = set()
    uniq = []
    for cand in candidates:
        if cand and cand not in seen:
            seen.add(cand)
            uniq.append(cand)

    for cand in uniq:
        if cand in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[cand]

    for cand in uniq:
        for prov in THAI_PROVINCES:
            score = SequenceMatcher(None, cand, prov).ratio()
            if score > best_score:
                best_score = score
                best_name = prov
    if best_name and best_score >= 0.58:
        return best_name
    return None


def preprocess_variants(image, deep=False):
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    h, _ = gray.shape[:2]
    scale = max(3.0, 160.0 / max(h, 1))
    enlarged = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    blur = cv2.GaussianBlur(enlarged, (3, 3), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    variants = [enlarged, otsu]
    if deep:
        adaptive = cv2.adaptiveThreshold(
            enlarged, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 10
        )
        variants.extend([cv2.bitwise_not(otsu), adaptive])
    return variants


def preprocess_top_plate_variants(image):
    """Specialized preprocessing for top plate area (registration numbers)."""
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    h, _ = gray.shape[:2]
    scale = max(4.0, 200.0 / max(h, 1))
    enlarged = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    
    variants = []
    
    # Apply CLAHE for better contrast on numbers
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    clahe_img = clahe.apply(enlarged)
    variants.append(clahe_img)
    
    # CLAHE + binary threshold
    _, clahe_binary = cv2.threshold(clahe_img, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    variants.append(clahe_binary)
    
    # Morphological enhancement for digits
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))
    morph = cv2.morphologyEx(clahe_binary, cv2.MORPH_CLOSE, kernel, iterations=1)
    variants.append(morph)
    
    # Inverted for white text on dark background
    variants.append(cv2.bitwise_not(clahe_binary))
    
    # Regular Gaussian blur + Otsu
    blur = cv2.GaussianBlur(enlarged, (3, 3), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    variants.append(otsu)
    
    # Adaptive threshold
    adaptive = cv2.adaptiveThreshold(
        enlarged, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 25, 10
    )
    variants.append(adaptive)
    
    return variants


def _easyocr_text(src):
    rgb = src if len(src.shape) == 3 else cv2.cvtColor(src, cv2.COLOR_GRAY2RGB)
    results = reader.readtext(rgb, detail=1, paragraph=False, decoder='greedy')
    if not results:
        return '', 0.0

    def sort_key(item):
        box = item[0]
        min_y = min(p[1] for p in box)
        min_x = min(p[0] for p in box)
        return (round(min_y / 20), min_x)

    ordered = sorted(results, key=sort_key)
    text = '\n'.join(str(item[1]).strip() for item in ordered if str(item[1]).strip())
    confs = [float(item[2]) for item in ordered if item[2] is not None]
    confidence = round((sum(confs) / len(confs)) * 100, 2) if confs else 0.0
    return text, confidence


def _normalize_crop_coords(crop_coords, image_h, image_w):
    """Convert pixel coordinates to normalized (0-1) format for frontend."""
    if not crop_coords:
        return None
    x1, y1, x2, y2 = crop_coords
    return {
        'x': max(0, min(1, x1 / float(image_w))),
        'y': max(0, min(1, y1 / float(image_h))),
        'w': max(0, min(1, (x2 - x1) / float(image_w))),
        'h': max(0, min(1, (y2 - y1) / float(image_h))),
    }


def run_ocr(image, include_debug=False, auto_crop=True):
    image_h, image_w = image.shape[:2]
    cropped_img = None
    crop_coords = None
    plate_region_score = -1.0
    plate_region_detected = False
    if auto_crop:
        result = find_plate_crop(image)
        plate_region_score = float(result[2]) if len(result) >= 3 else -1.0
        if result[0] is not None:
            cropped_img, crop_coords = result[0], result[1]
            plate_region_detected = True
    
    # Store normalized crop coords to include in response
    normalized_crop_coords = _normalize_crop_coords(crop_coords, image_h, image_w) if crop_coords else None
    
    images_to_try = []
    
    if cropped_img is not None:
        images_to_try.append(('full_plate', cropped_img, True))
        h_crop = cropped_img.shape[0]
        if h_crop >= 20:
            # Top plate (registration number) - typically top 35-45% of plate
            top_plate_crop = cropped_img[:int(h_crop * 0.45), :]
            images_to_try.append(('top_plate', top_plate_crop, True))
            # Bottom plate (province) - typically bottom 35-55% of plate
            images_to_try.append(('bottom_plate', cropped_img[int(h_crop * 0.40):, :], True))

    images_to_try.append(('full_image', image, False))
    for roi in generate_roi_crops(image):
        images_to_try.append(('roi', roi, False))

    candidates = []
    debug_candidates = []
    best_text = ''
    best_conf = 0.0

    # Quick pass: fewer variants on all regions for lower latency on CPU.
    for img_type, src, is_cropped in images_to_try:
        # Use specialized preprocessing for top plate area
        if img_type == 'top_plate':
            variants = preprocess_top_plate_variants(src)
        else:
            variants = preprocess_variants(src, deep=False)
            
        for variant in variants:
            text, conf = _easyocr_text(variant)
            norm = normalize_text(text)
            if norm and conf > best_conf:
                best_conf = conf
                best_text = text
            province = extract_province_candidate(text)
            ranked_plates = _collect_plate_candidates(text)
            ranked_plates = _apply_plate_province_rules(ranked_plates, province)
            plate = ranked_plates[0]['plate_number'] if ranked_plates else None
            if include_debug and (norm or plate or province):
                debug_candidates.append({
                    'stage': 'quick',
                    'region': img_type,
                    'cropped': is_cropped,
                    'confidence': conf,
                    'plate_candidates': ranked_plates[:3],
                    'province_candidate': province,
                    'text': text,
                })
            if plate or province:
                candidates.append({
                    'plate_number': plate,
                    'province': province,
                    'confidence': conf,
                    'text': text,
                    'cropped': is_cropped,
                    'region': img_type,
                })
                # Early exit if we have high confidence with top plate AND bottom plate
                if img_type == 'top_plate' and plate and conf >= 70:
                    picked = candidates[-1]
                    if include_debug:
                        picked['debug_candidates'] = debug_candidates[:80]
                    picked['crop_coordinates'] = normalized_crop_coords
                    picked['plate_region_detected'] = plate_region_detected
                    picked['plate_region_score'] = plate_region_score
                    return picked
                elif plate and province and conf >= 68:
                    picked = candidates[-1]
                    if include_debug:
                        picked['debug_candidates'] = debug_candidates[:80]
                    picked['crop_coordinates'] = normalized_crop_coords
                    picked['plate_region_detected'] = plate_region_detected
                    picked['plate_region_score'] = plate_region_score
                    return picked

    # Deep pass: continue until we find a plate from cropped regions.
    # If quick pass found only full-image plates, keep searching cropped variants.
    if not any(item.get('plate_number') and item.get('cropped') for item in candidates):
        deep_targets = []
        for i, (img_type, src, is_cropped) in enumerate(images_to_try):
            if i < 3 or img_type == 'top_plate':
                deep_targets.append((i, img_type, src, is_cropped))
        
        for idx, img_type, src, is_cropped in deep_targets:
            # Use specialized preprocessing for top plate area
            if img_type == 'top_plate':
                variants = preprocess_top_plate_variants(src)
            else:
                variants = preprocess_variants(src, deep=True)
                
            for variant in variants:
                text, conf = _easyocr_text(variant)
                norm = normalize_text(text)
                if norm and conf > best_conf:
                    best_conf = conf
                    best_text = text
                province = extract_province_candidate(text)
                ranked_plates = _collect_plate_candidates(text)
                ranked_plates = _apply_plate_province_rules(ranked_plates, province)
                plate = ranked_plates[0]['plate_number'] if ranked_plates else None
                if include_debug and (norm or plate or province):
                    debug_candidates.append({
                        'stage': 'deep',
                        'region': img_type,
                        'cropped': is_cropped,
                        'confidence': conf,
                        'plate_candidates': ranked_plates[:3],
                        'province_candidate': province,
                        'text': text,
                    })
                if plate or province:
                    candidates.append({
                        'plate_number': plate,
                        'province': province,
                        'confidence': conf,
                        'text': text,
                        'cropped': is_cropped,
                        'region': img_type,
                    })
                    if plate and province and conf >= 65:
                        picked = candidates[-1]
                        if include_debug:
                            picked['debug_candidates'] = debug_candidates[:80]
                        picked['crop_coordinates'] = normalized_crop_coords
                        picked['plate_region_detected'] = plate_region_detected
                        picked['plate_region_score'] = plate_region_score
                        return picked

    if candidates:
        # Strict crop-first selection: if any cropped plate candidate exists, prefer it.
        if auto_crop and normalized_crop_coords:
            cropped_candidates = [
                item for item in candidates
                if item.get('cropped') and item.get('plate_number')
            ]
            if cropped_candidates:
                cropped_candidates.sort(
                    key=lambda item: (
                        item.get('region') == 'top_plate',
                        item.get('region') == 'full_plate',
                        item.get('province') is not None,
                        item.get('confidence', 0),
                    ),
                    reverse=True,
                )
                picked = cropped_candidates[0]
                if include_debug:
                    picked['debug_candidates'] = debug_candidates[:80]
                picked['crop_coordinates'] = normalized_crop_coords
                picked['plate_region_detected'] = plate_region_detected
                picked['plate_region_score'] = plate_region_score
                return picked

        # Fallback ranking when no cropped plate candidate is available.
        candidates.sort(
            key=lambda item: (
                item.get('region') == 'top_plate',
                item.get('plate_number') is not None,
                item.get('province') is not None,
                item.get('cropped'),
                item.get('confidence', 0),
            ),
            reverse=True,
        )
        picked = candidates[0]
        if include_debug:
            picked['debug_candidates'] = debug_candidates[:80]
        picked['crop_coordinates'] = normalized_crop_coords
        picked['plate_region_detected'] = plate_region_detected
        picked['plate_region_score'] = plate_region_score
        return picked

    if best_text:
        payload = {
            'plate_number': extract_plate_candidate(best_text),
            'province': extract_province_candidate(best_text),
            'confidence': best_conf,
            'text': best_text,
            'cropped': False,
            'region': 'full_image',
            'crop_coordinates': normalized_crop_coords,
            'plate_region_detected': plate_region_detected,
            'plate_region_score': plate_region_score,
        }
        if include_debug:
            payload['debug_candidates'] = debug_candidates[:80]
        return payload
    if include_debug:
        return {
            'plate_number': None,
            'province': None,
            'confidence': 0,
            'text': None,
            'crop_coordinates': normalized_crop_coords,
            'plate_region_detected': plate_region_detected,
            'plate_region_score': plate_region_score,
            'debug_candidates': debug_candidates[:80],
        }
    return None


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'healthy', 'engine': 'easyocr', 'lang': 'th+en'})


@app.route('/ocr', methods=['POST'])
def ocr():
    try:
        payload = request.get_json(silent=True) or {}
        image_base64 = payload.get('image_base64')
        debug_enabled = bool(payload.get('debug'))
        auto_crop = payload.get('auto_crop', True)
        if not image_base64:
            return jsonify({'message': 'image_base64 required'}), 400

        image = decode_image(image_base64)
        result = run_ocr(image, include_debug=debug_enabled, auto_crop=bool(auto_crop))
        if not result:
            return jsonify({
                'plate_number': None,
                'province': None,
                'confidence': 0,
                'text': None,
                'engine': 'easyocr',
                'crop_used': False,
                'crop_region': None,
                'crop_coordinates': None,
                'plate_region_detected': False,
                'plate_region_score': -1.0,
            })

        response = {
            'plate_number': result.get('plate_number'),
            'province': result.get('province'),
            'confidence': result.get('confidence', 0),
            'text': result.get('text'),
            'engine': 'easyocr',
            'crop_used': bool(result.get('cropped')),
            'crop_region': result.get('region'),
            'crop_coordinates': result.get('crop_coordinates'),
            'plate_region_detected': bool(result.get('plate_region_detected')),
            'plate_region_score': result.get('plate_region_score'),
        }
        if debug_enabled:
            response['debug_candidates'] = result.get('debug_candidates', [])

        return jsonify(response)
    except Exception as err:
        logger.exception('EasyOCR request failed')
        return jsonify({'message': str(err)}), 500


if __name__ == '__main__':
    logger.info('[LPR OCR EASY] Starting EasyOCR service on 0.0.0.0:5002')
    app.run(host='0.0.0.0', port=5002, debug=False)