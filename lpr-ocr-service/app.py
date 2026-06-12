import base64
import io
import logging
import os
import re
import time
from difflib import SequenceMatcher

import cv2
import numpy as np
import pytesseract
from flask import Flask, jsonify, request
from flask_cors import CORS
from PIL import Image

logging.basicConfig(level=logging.INFO, format='%(asctime)s - [%(levelname)s] - %(message)s')
logger = logging.getLogger(__name__)

app = Flask(__name__)
CORS(app)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
THAI_DIGITS = str.maketrans('๐๑๒๓๔๕๖๗๘๙', '0123456789')

# Thai license-plate patterns (all Thai consonants range ก-ฮ):
#   Type A  - Bangkok / general:  กขค 1234  (2-3 Thai + 1-4 digits)
#   Type B  - Old-style:          1 กข 1234 (1-2 digits + 2-3 Thai + 1-4 digits)
# ── Strict patterns used in post-processing ────────────────────────────────
# Province abbrev sits between letters and digits (e.g. "กข กทม 1234")
# but we focus on extracting at least the chars+number core.
_RE_TYPE_A = re.compile(r'([ก-ฮ]{2})\s*(\d{4})')
_RE_TYPE_B = re.compile(r'(\d{1,2})\s*([ก-ฮ]{2})\s*(\d{4})')

# Loose pattern used while scanning raw OCR output
THAI_PLATE_RE = re.compile(r'(\d{1,2}[ก-ฮ]{2}\d{4}|[ก-ฮ]{2}\d{4})')

# Common OCR confusions for Thai plates
_OCR_FIXES = str.maketrans({
    'O': '0', 'o': '0',
    'I': '1', 'l': '1', '|': '1',
    'S': '5', 'Z': '2', 'B': '8',
    'Q': '0', 'D': '0',
})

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
    'กทม.': 'กรุงเทพมหานคร',
    'กรงเทพ': 'กรุงเทพมหานคร',
    'กรงเทพมหานคร': 'กรุงเทพมหานคร',
    'กรงทพมหนคร': 'กรุงเทพมหานคร',
    'กรงเทมหานคร': 'กรุงเทพมหานคร',
    'กรงเทพมหนคร': 'กรุงเทพมหานคร',
    'กรงเทพมหานค': 'กรุงเทพมหานคร',
    # Consonant-only variants after normalize_thai_only(...)
    'ฉชงทร': 'ฉะเชิงเทรา',
    'ฉซงทร': 'ฉะเชิงเทรา',
    'ชงทร': 'ฉะเชิงเทรา',
}

# ---------------------------------------------------------------------------
# Image decoding
# ---------------------------------------------------------------------------

def decode_image(image_base64):
    raw = str(image_base64 or '')
    if ',' in raw:
        raw = raw.split(',', 1)[1]
    binary = base64.b64decode(raw)
    image = Image.open(io.BytesIO(binary)).convert('RGB')
    return np.array(image)


# ---------------------------------------------------------------------------
# 1. Plate crop — find rectangular plate region before OCR
# ---------------------------------------------------------------------------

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
    """
    Attempt to locate the license-plate rectangle inside `image` (RGB ndarray).
    Returns a cropped sub-image (RGB) of the plate, or None if not found.
    Strategy: multi-mask contour search (edge + threshold) with geometric scoring.
    """
    h_img, w_img = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    blur = cv2.bilateralFilter(gray, 9, 75, 75)

    # Build multiple binary masks because scene conditions vary heavily.
    edges = cv2.Canny(blur, 30, 180)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    otsu_inv = cv2.bitwise_not(otsu)
    adaptive = cv2.adaptiveThreshold(
        blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 8
    )
    adaptive_inv = cv2.bitwise_not(adaptive)

    masks = [edges, otsu, otsu_inv, adaptive, adaptive_inv]

    img_area = h_img * w_img
    best = None
    best_score = -1.0

    for mask in masks:
        # Morph close to bridge small gaps in borders/text blocks.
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

            # Relaxed bounds to catch small/far plates and perspective distortion.
            if not (1.8 <= aspect <= 9.5):
                continue
            if not (img_area * 0.0008 <= area <= img_area * 0.65):
                continue
            if w < 24 or h < 8:
                continue

            # Prefer near-horizontal rectangles with plate-like aspect and size.
            target_aspect = 4.2
            aspect_score = max(0.0, 1.0 - min(abs(aspect - target_aspect) / target_aspect, 1.0))
            area_ratio = area / float(img_area)
            area_score = min(1.0, area_ratio / 0.03)  # up to ~3% area gets full size score

            rect = cv2.minAreaRect(cnt)
            angle = rect[2]
            angle = angle if angle >= -45 else angle + 90
            angle_score = max(0.0, 1.0 - min(abs(angle) / 25.0, 1.0))

            score = (0.50 * aspect_score) + (0.35 * area_score) + (0.15 * angle_score)
            if score <= best_score:
                continue

            x1, y1, x2, y2 = _expand_bbox(x, y, w, h, w_img, h_img)
            candidate = image[y1:y2, x1:x2]
            ch, cw = candidate.shape[:2]
            if ch < 10 or cw < 20:
                continue

            best = candidate
            best_score = score

    if best is not None:
        ch, cw = best.shape[:2]
        logger.info('Plate crop found: %dx%d from %dx%d (score %.2f)', cw, ch, w_img, h_img, best_score)
        return best

    logger.info('No plate crop found, using full image')
    return None


def generate_roi_crops(image):
    """
    Generate fallback ROIs for scenes where the plate is too small for contour
    detection. These regions focus on where vehicle plates are commonly seen.
    """
    h, w = image.shape[:2]
    rois = []

    # Priority ROIs from center-lower region where rear/front plates usually appear.
    rois.append((int(w * 0.20), int(h * 0.40), int(w * 0.80), int(h * 0.82)))
    rois.append((int(w * 0.12), int(h * 0.46), int(w * 0.88), int(h * 0.90)))
    rois.append((int(w * 0.05), int(h * 0.55), int(w * 0.95), int(h * 0.98)))
    # Add two narrower center strips to catch small distant vehicles.
    rois.append((int(w * 0.30), int(h * 0.45), int(w * 0.70), int(h * 0.78)))
    rois.append((int(w * 0.34), int(h * 0.52), int(w * 0.66), int(h * 0.88)))

    crops = []
    for x1, y1, x2, y2 in rois:
        x1 = max(0, min(x1, w - 1))
        y1 = max(0, min(y1, h - 1))
        x2 = max(x1 + 1, min(x2, w))
        y2 = max(y1 + 1, min(y2, h))
        crop = image[y1:y2, x1:x2]
        ch, cw = crop.shape[:2]
        if ch >= 20 and cw >= 40:
            crops.append(crop)
    return crops


# ---------------------------------------------------------------------------
# 2. Post-processing — format Thai plate text
# ---------------------------------------------------------------------------

def normalize_text(value=''):
    """Translate Thai digits, fix common OCR substitutions, upper-case."""
    return (
        str(value or '')
        .translate(THAI_DIGITS)
        .translate(_OCR_FIXES)
        .replace('\n', ' ')
        .replace('\r', ' ')
        .strip()
    )


def split_normalized_lines(value=''):
    """Normalize OCR text but keep line boundaries for two-line Thai plates."""
    raw = str(value or '').translate(THAI_DIGITS).translate(_OCR_FIXES)
    lines = []
    for part in re.split(r'[\r\n]+', raw):
        clean = re.sub(r'\s+', ' ', part).strip()
        if clean:
            lines.append(clean)
    return lines


def normalize_thai_only(value=''):
    return re.sub(r'[^ก-ฮ]', '', str(value or ''))


def extract_province_candidate(text=''):
    """Best-effort province detection from OCR text with alias + fuzzy matching."""
    lines = split_normalized_lines(text)
    norm = normalize_text(text)
    if not norm and not lines:
        return None

    # Prioritize second line onward (typical Thai plate layout: line 2 = province).
    ordered_line_text = []
    if len(lines) >= 2:
        ordered_line_text.extend(lines[1:])
        ordered_line_text.append(lines[0])
    elif lines:
        ordered_line_text.extend(lines)
    elif norm:
        ordered_line_text.append(norm)

    parts = []
    for line_text in ordered_line_text:
        parts.extend([p for p in re.split(r'\s+', line_text) if p])

    candidates = []

    for p in parts:
        thai = normalize_thai_only(p)
        if len(thai) >= 2 and thai in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[thai]
        if len(thai) >= 3:
            candidates.append(thai)

    # include adjacent pair join, useful when province split across tokens
    for i in range(len(parts) - 1):
        joined = normalize_thai_only(parts[i] + parts[i + 1])
        if len(joined) >= 4:
            candidates.append(joined)

    # include wider token joins (3-4 tokens) for heavily fragmented OCR text
    for win in (3, 4):
        if len(parts) < win:
            continue
        for i in range(len(parts) - win + 1):
            joined = normalize_thai_only(''.join(parts[i:i + win]))
            if len(joined) >= 5:
                candidates.append(joined)

    # include entire line condensed to Thai-only (helps when a province is split by spaces/noise)
    for line_text in ordered_line_text:
        line_joined = normalize_thai_only(line_text)
        if len(line_joined) >= 4:
            candidates.append(line_joined)

    # De-duplicate while preserving order
    seen = set()
    uniq_candidates = []
    for cand in candidates:
        if cand and cand not in seen:
            seen.add(cand)
            uniq_candidates.append(cand)
    candidates = uniq_candidates

    # direct alias hit
    for cand in candidates:
        if cand in PROVINCE_ALIASES:
            return PROVINCE_ALIASES[cand]

    best_name = None
    best_score = 0.0
    best_cand = None
    for cand in candidates:
        for prov in THAI_PROVINCES:
            score = SequenceMatcher(None, cand, prov).ratio()
            if score > best_score:
                best_score = score
                best_name = prov
                best_cand = cand

    # Threshold tuned to accept common OCR distortions like "กรงทพมหนคร"
    if best_name:
        threshold = 0.58
        # Long candidates are usually closer to full province names but may include OCR noise.
        if best_cand and len(best_cand) >= 8:
            threshold = 0.50
        # Bangkok tends to appear in highly distorted long forms; allow slightly lower threshold.
        if best_name == 'กรุงเทพมหานคร' and best_cand and len(best_cand) >= 6:
            threshold = min(threshold, 0.46)

        if best_score >= threshold:
            return best_name
    return None


def format_thai_plate(letters, digits):
    """
    Return a canonical Thai plate string: 'กข 1234'.
    Strips leading zeros from the digit part only when it would leave
    at least 1 digit (single digit plates like '5' are valid).
    """
    num = digits.lstrip('0') or digits[-1]
    return f'{letters} {num}'


def extract_plate_candidate(text):
    """
    Parse raw OCR text and return the best plate string, or None.
        Priority order:
            1. Strict Type-B  (digit-prefix + Thai + digits)
            2. Type-A with optional province text in the middle
            3. Strict Type-A  (Thai + digits) — most common Thai plate
            4. Loose THAI_PLATE_RE scan
            5. Thai+digit token fallback
            6. Compact fallback
    """
    lines = split_normalized_lines(text)

    # Primary path: enforce two-line interpretation when OCR keeps line breaks.
    if lines:
        plate_line = lines[0]
        # Remove common noise characters but keep Thai, digits, spaces
        plate_clean = re.sub(r'[^ก-ฮA-Z0-9\s]', ' ', plate_line)
        plate_tokens = [t for t in re.split(r'\s+', plate_clean) if t]
        thai_tokens = [re.sub(r'[^ก-ฮ]', '', t) for t in plate_tokens]
        digit_tokens = [re.sub(r'[^0-9]', '', t) for t in plate_tokens]

        # Type B line (preferred): 5 กข 2662 or 5กข2662
        if len(plate_tokens) >= 2:
            lead_num = digit_tokens[0]
            lead_letters = thai_tokens[1] if len(thai_tokens) > 1 else ''
            tail_num = digit_tokens[-1]
            if re.fullmatch(r'\d{1,2}', lead_num or '') and re.fullmatch(r'[ก-ฮ]{2}', lead_letters or '') and re.fullmatch(r'\d{4}', tail_num or ''):
                plate = f'{lead_num}{format_thai_plate(lead_letters, tail_num)}'
                logger.info('Type-B(line) plate: %s', plate)
                return plate

        # Direct compact Type B (no reliable token split): 5กข2662
        compact_line = re.sub(r'\s+', '', plate_clean)
        m_line_b = re.search(r'(\d{1,2})([ก-ฮ]{2})(\d{4})', compact_line)
        if m_line_b:
            prefix, letters, digits = m_line_b.group(1), m_line_b.group(2), m_line_b.group(3)
            plate = f'{prefix}{format_thai_plate(letters, digits)}'
            logger.info('Type-B(compact line) plate: %s', plate)
            return plate

        # Type A line: กข 2662 / กข2662
        m_line_a = re.search(r'([ก-ฮ]{2})\s*(\d{4})', plate_clean)
        if m_line_a:
            letters, digits = m_line_a.group(1), m_line_a.group(2)
            plate = format_thai_plate(letters, digits)
            logger.info('Type-A(line) plate: %s', plate)
            return plate

        # Type A with split digits: กข 205 8 / กข 2 0 5 8
        m_line_a_split = re.search(r'([ก-ฮ]{2})\s*((?:\d\s*){4,6})', plate_clean)
        if m_line_a_split:
            letters = m_line_a_split.group(1)
            digits_joined = re.sub(r'\D', '', m_line_a_split.group(2) or '')
            if len(digits_joined) >= 4:
                digits = digits_joined[-4:]
                plate = format_thai_plate(letters, digits)
                logger.info('Type-A(split-digit line) plate: %s', plate)
                return plate

    norm = normalize_text(text)
    # Remove common noise characters but keep Thai, digits, spaces
    clean = re.sub(r'[^ก-ฮA-Z0-9\s]', ' ', norm)

    tokens = [t for t in re.split(r'\s+', clean) if t]
    thai_tokens = [re.sub(r'[^ก-ฮ]', '', t) for t in tokens]
    digit_tokens = [re.sub(r'[^0-9]', '', t) for t in tokens]

    # Type B + province tokenized: 1 กข กรุงเทพมหานคร 1234
    if len(tokens) >= 3:
        lead_num = digit_tokens[0]
        lead_letters = thai_tokens[1]
        tail_num = digit_tokens[-1]
        if re.fullmatch(r'\d{1,2}', lead_num or '') and re.fullmatch(r'[ก-ฮ]{2}', lead_letters or '') and re.fullmatch(r'\d{4}', tail_num or ''):
            plate = f'{lead_num}{format_thai_plate(lead_letters, tail_num)}'
            logger.info('Type-B+province(token) plate: %s', plate)
            return plate

    # Type B: 1-2 leading digits  e.g.  "1 กข 5678"
    m = _RE_TYPE_B.search(clean)
    if m:
        prefix, letters, digits = m.group(1), m.group(2), m.group(3)
        plate = f'{prefix}{format_thai_plate(letters, digits)}'
        logger.info('Type-B plate: %s', plate)
        return plate

    # Type A + province tokenized: กข กรุงเทพมหานคร 1234
    if len(tokens) >= 2:
        lead_letters = thai_tokens[0]
        tail_num = digit_tokens[-1]
        if re.fullmatch(r'[ก-ฮ]{2}', lead_letters or '') and re.fullmatch(r'\d{4}', tail_num or ''):
            plate = format_thai_plate(lead_letters, tail_num)
            logger.info('Type-A+province(token) plate: %s', plate)
            return plate

    # Type A: Thai letters + digits  e.g.  "กขค 1234"
    m = _RE_TYPE_A.search(clean)
    if m:
        letters, digits = m.group(1), m.group(2)
        plate = format_thai_plate(letters, digits)
        logger.info('Type-A plate: %s', plate)
        return plate

    # Type A with split digits in noisy text block.
    m = re.search(r'([ก-ฮ]{2})\s*((?:\d\s*){4,6})', clean)
    if m:
        letters = m.group(1)
        digits_joined = re.sub(r'\D', '', m.group(2) or '')
        if len(digits_joined) >= 4:
            plate = format_thai_plate(letters, digits_joined[-4:])
            logger.info('Type-A(split-digit block) plate: %s', plate)
            return plate

    # Token fallback: only accept self-contained tokens.
    # Avoid compacting the whole OCR block, which can create false positives
    # by stitching unrelated characters from noisy lines.
    tokens = re.split(r'\s+', clean)
    token_candidates = []
    for tok in tokens:
        compact_tok = re.sub(r'[^ก-ฮA-Z0-9]', '', tok)
        if not compact_tok:
            continue
        if re.fullmatch(r'\d{1,2}[ก-ฮ]{2}\d{4}', compact_tok) or re.fullmatch(r'[ก-ฮ]{2}\d{4}', compact_tok):
            token_candidates.append(compact_tok)
    if token_candidates:
        best = sorted(token_candidates, key=len, reverse=True)[0]
        logger.info('Token fallback plate: %s', best)
        return best

    return None


# ---------------------------------------------------------------------------
# 3. Preprocessing variants for OCR
# ---------------------------------------------------------------------------

def preprocess_variants(image):
    """
    Return a list of grayscale/binary image variants to try OCR on.
    Works on an RGB ndarray (already cropped if available).
    """
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)

    # Upscale 4x — tiny plate crops need high resolution for Tesseract
    h, w = gray.shape[:2]
    scale = max(4.0, 200.0 / max(h, 1))  # ensure at least 200px tall after scale
    enlarged = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

    # Sharpening kernel — plate fonts have sharp edges
    sharpen_kernel = np.array([[-1, -1, -1], [-1, 9, -1], [-1, -1, -1]])
    sharpened = cv2.filter2D(enlarged, -1, sharpen_kernel)
    sharpened = np.clip(sharpened, 0, 255).astype(np.uint8)

    # CLAHE to normalise local contrast (helps uneven lighting)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    equalized = clahe.apply(enlarged)

    # Otsu threshold on bilateral-filtered image
    blur = cv2.bilateralFilter(enlarged, 9, 75, 75)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    invert = cv2.bitwise_not(otsu)

    # Adaptive threshold — robust to uneven background
    adaptive = cv2.adaptiveThreshold(
        cv2.GaussianBlur(enlarged, (5, 5), 0),
        255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 10
    )
    adaptive_inv = cv2.bitwise_not(adaptive)

    return [equalized, sharpened, otsu, invert, adaptive, adaptive_inv]


# ---------------------------------------------------------------------------
# 4. OCR runner
# ---------------------------------------------------------------------------

# Thai consonants used on license plates (full set).
_PLATE_WHITELIST = '0123456789กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'
# Province text also includes vowels and tone marks — use wider whitelist.
_PROVINCE_WHITELIST = (
    '0123456789กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'
    'เแโใไาิีึืุูั็่้๊๋์ๆฯ'
)


def is_strong_plate_candidate(plate):
    if not plate:
        return False
    compact = re.sub(r'\s+', '', str(plate))
    # Thai private plate common forms:
    # - 1-2 digits + 2 Thai letters + 4 digits (e.g. 5กข2662)
    # - 2 Thai letters + 4 digits (e.g. กข2662)
    return bool(
        re.fullmatch(r'\d{1,2}[ก-ฮ]{2}\d{4}', compact)
        or re.fullmatch(r'[ก-ฮ]{2}\d{4}', compact)
    )


def is_noisy_ocr_text(text):
    lines = split_normalized_lines(text)
    normalized = normalize_text(text)
    # Long multiline OCR blocks from full-scene scans tend to produce
    # structurally valid but incorrect stitched plate strings.
    return len(lines) >= 4 or len(normalized) >= 120


def _compact_plate(value=''):
    return re.sub(r'\s+', '', str(value or ''))


def _pick_best_candidate(candidates):
    """
    Select the most stable plate across OCR passes.
    Prioritises vote count (same plate seen repeatedly), then quality signals.
    """
    if not candidates:
        return None

    grouped = {}
    for item in candidates:
        plate = str(item.get('plate_number') or '').strip()
        key = _compact_plate(plate)
        if not key:
            continue

        bucket = grouped.get(key)
        if not bucket:
            bucket = {
                'count': 0,
                'max_conf': 0.0,
                'best': item,
                'has_province': False,
                'cropped_hits': 0,
            }
            grouped[key] = bucket

        conf = float(item.get('confidence') or 0.0)
        bucket['count'] += 1
        bucket['max_conf'] = max(bucket['max_conf'], conf)
        if item.get('cropped'):
            bucket['cropped_hits'] += 1
        if item.get('province'):
            bucket['has_province'] = True

        best_conf = float(bucket['best'].get('confidence') or 0.0)
        if conf > best_conf or (conf == best_conf and item.get('province') and not bucket['best'].get('province')):
            bucket['best'] = item

    if not grouped:
        return None

    ranked = sorted(
        grouped.values(),
        key=lambda b: (
            b['count'],
            b['has_province'],
            b['max_conf'],
            b['cropped_hits'],
            len(_compact_plate(b['best'].get('plate_number') or '')),
        ),
        reverse=True,
    )
    return ranked[0]['best']


def _extract_digits_votes(region_gray):
    """OCR only the digit area and return a vote map for 4-digit tails."""
    votes = {}
    digit_configs = [
        '--oem 1 --psm 7 -c tessedit_char_whitelist=0123456789',
        '--oem 1 --psm 8 -c tessedit_char_whitelist=0123456789',
        '--oem 1 --psm 13 -c tessedit_char_whitelist=0123456789',
        '--oem 3 --psm 7 -c tessedit_char_whitelist=0123456789',
    ]

    variants = []
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    variants.append(clahe.apply(region_gray))
    variants.append(cv2.GaussianBlur(region_gray, (3, 3), 0))
    _, otsu = cv2.threshold(region_gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    variants.append(otsu)
    variants.append(cv2.bitwise_not(otsu))

    for var in variants:
        pil = Image.fromarray(var)
        for config in digit_configs:
            try:
                text = pytesseract.image_to_string(pil, lang='eng', config=config)
                num = re.sub(r'\D', '', str(text or ''))
                if len(num) >= 4:
                    tail = num[-4:]
                    votes[tail] = votes.get(tail, 0) + 1
            except Exception:
                continue

    return votes


def _refine_plate_digits(plate, plate_crop):
    """
    Re-read the numeric tail from the right side of the plate crop.
    Helps with close confusions like 2058 vs 2098.
    """
    if plate_crop is None:
        return plate

    match = re.search(r'([ก-ฮ]{2})\s*(\d{4})$', str(plate or ''))
    if not match:
        # Type-B keeps prefix digits before Thai letters; still ends with 4 digits.
        match = re.search(r'(\d{1,2}[ก-ฮ]{2})\s*(\d{4})$', str(plate or ''))
    if not match:
        return plate

    current_tail = match.group(2)

    try:
        gray = cv2.cvtColor(plate_crop, cv2.COLOR_RGB2GRAY)
        h, w = gray.shape[:2]
        if h < 8 or w < 24:
            return plate

        # Right side mostly contains the numeric tail on Thai plates.
        x1 = int(w * 0.38)
        y1 = int(h * 0.05)
        x2 = int(w * 0.98)
        y2 = int(h * 0.98)
        num_region = gray[y1:y2, x1:x2]
        if num_region.size == 0:
            return plate

        scale = max(4.0, 140.0 / max(num_region.shape[0], 1))
        num_region = cv2.resize(num_region, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)

        votes = _extract_digits_votes(num_region)
        if not votes:
            return plate

        best_tail, best_count = sorted(votes.items(), key=lambda kv: kv[1], reverse=True)[0]
        if best_tail == current_tail or best_count < 2:
            return plate

        # Apply only conservative correction: same length and <=2 differing digits.
        diff = sum(1 for a, b in zip(current_tail, best_tail) if a != b)
        if diff > 2:
            return plate

        refined = str(plate).replace(current_tail, best_tail)
        logger.info('Refined tail digits: %s -> %s (votes: %d)', current_tail, best_tail, best_count)
        return refined
    except Exception as exc:
        logger.warning('Digit refinement error: %s', exc)
        return plate


def _quick_province_scan(image, plate_crop=None):
    """
    Quick targeted province scan using a small set of likely regions.
    Prioritises plate-crop bottom area when available.
    """
    regions = []

    if plate_crop is not None and getattr(plate_crop, 'shape', None) is not None:
        ph = plate_crop.shape[0]
        if ph >= 16:
            regions.append(plate_crop[int(ph * 0.38):, :])  # bottom (province line)
        regions.append(plate_crop)

    h, w = image.shape[:2]
    if h >= 30:
        regions.append(image[int(h * 0.45):, :])
    if h >= 40:
        regions.append(image[int(h * 0.52):int(h * 0.92), int(w * 0.10):int(w * 0.90)])
    if h >= 24:
        regions.append(image[int(h * 0.35):int(h * 0.98), int(w * 0.04):int(w * 0.96)])
    regions.append(image)

    province_configs = [
        f'--oem 1 --psm 7 -c tessedit_char_whitelist={_PROVINCE_WHITELIST}',
        f'--oem 1 --psm 6 -c tessedit_char_whitelist={_PROVINCE_WHITELIST}',
        f'--oem 3 --psm 6 -c tessedit_char_whitelist={_PROVINCE_WHITELIST}',
        '--oem 3 --psm 11',
        '--oem 3 --psm 12',
    ]

    for src in regions:
        if src is None or src.size == 0:
            continue
        try:
            gray = cv2.cvtColor(src, cv2.COLOR_RGB2GRAY)
            scale = max(3.0, 150.0 / max(gray.shape[0], 1))
            enlarged = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
            clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
            enhanced = clahe.apply(enlarged)
            adaptive = cv2.adaptiveThreshold(
                cv2.GaussianBlur(enlarged, (5, 5), 0),
                255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 10
            )
            for variant in (enhanced, adaptive):
                pil = Image.fromarray(variant)
                for config in province_configs:
                    text = pytesseract.image_to_string(pil, lang='tha', config=config)
                    province = extract_province_candidate(text)
                    if not province:
                        data = pytesseract.image_to_data(
                            pil, lang='tha', config=config, output_type=pytesseract.Output.DICT
                        )
                        rebuilt = _rebuild_text_from_data(data)
                        if rebuilt:
                            province = extract_province_candidate(rebuilt)
                    if province:
                        logger.info('Quick province scan found: %s', province)
                        return province
        except Exception as exc:
            logger.warning('Quick province scan error: %s', exc)
            continue

    return None


def _rebuild_text_from_data(data):
    """
    Reconstruct OCR text line-by-line from image_to_data output.
    Useful when image_to_string returns fragmented newlines.
    """
    if not isinstance(data, dict):
        return ''

    texts = data.get('text', []) or []
    n = len(texts)
    if n == 0:
        return ''

    def _col(name, default=0):
        values = data.get(name, []) or []
        if len(values) != n:
            return [default] * n
        return values

    blocks = _col('block_num', 0)
    pars = _col('par_num', 0)
    lines = _col('line_num', 0)
    lefts = _col('left', 0)
    tops = _col('top', 0)
    confs = _col('conf', '-1')

    rows = []
    for i, raw in enumerate(texts):
        token = str(raw or '').strip()
        if not token:
            continue
        try:
            conf = float(confs[i])
        except Exception:
            conf = -1.0
        if conf < 0:
            continue
        rows.append((int(blocks[i]), int(pars[i]), int(lines[i]), int(lefts[i]), int(tops[i]), token))

    if not rows:
        return ''

    rows.sort(key=lambda r: (r[0], r[1], r[2], r[4], r[3]))
    grouped = {}
    for b, p, l, x, y, token in rows:
        key = (b, p, l)
        grouped.setdefault(key, []).append((x, token))

    out_lines = []
    for key in sorted(grouped.keys()):
        parts = [tok for _, tok in sorted(grouped[key], key=lambda item: item[0])]
        line = ' '.join(parts).strip()
        if line:
            out_lines.append(line)

    return '\n'.join(out_lines)


def _scan_image_with_configs(pil_img, configs, lang, candidates, cropped_flag,
                              wall_limit, t_start, is_cropped_src):
    """
    Run Tesseract on a single PIL image with a list of configs.
    Appends matched plates to `candidates` list.
    Returns (best_effort_text, best_effort_conf, found_strong_plate) tuple.
    `found_strong_plate` is the first strongly matched candidate dict, or None.
    Respects wall_limit. Returns early if a strong plate is found.
    """
    best_text = ''
    best_conf = -1.0
    for config in configs:
        if time.monotonic() - t_start > wall_limit:
            break
        try:
            text = pytesseract.image_to_string(pil_img, lang=lang, config=config)
            data = pytesseract.image_to_data(
                pil_img, lang=lang, config=config,
                output_type=pytesseract.Output.DICT,
            )
        except Exception as exc:
            logger.warning('Tesseract error (%s): %s', config, exc)
            continue

        confs = [float(c) for c in data.get('conf', []) if str(c).lstrip('-').isdigit() and float(c) >= 0]
        avg_conf = round(sum(confs) / len(confs), 2) if confs else 0

        normalized_text = normalize_text(text)
        if normalized_text and avg_conf > best_conf:
            best_conf = avg_conf
            best_text = text.strip()

        rebuilt_text = _rebuild_text_from_data(data)

        plate = extract_plate_candidate(text)
        if not plate and rebuilt_text:
            plate = extract_plate_candidate(rebuilt_text)
        if not plate:
            continue

        province = extract_province_candidate(text)
        if not province and rebuilt_text:
            province = extract_province_candidate(rebuilt_text)

        chosen_text = rebuilt_text if rebuilt_text and len(rebuilt_text) > len(text or '') else text

        # For tight plate crops, reject noisy text (4+ lines, 120+ chars) without province.
        # For scene/ROI scans, relax the threshold: allow up to 8 lines before rejecting,
        # since the ROI may contain plate + nearby text.
        noise_line_limit = 4 if is_cropped_src else 8
        lines = split_normalized_lines(chosen_text)
        norm_len = len(normalize_text(chosen_text))
        is_noisy = len(lines) >= noise_line_limit or norm_len >= 120
        if is_noisy and not province:
            # Only reject if a STRONG plate format is NOT found (avoid hiding real plates).
            if not is_strong_plate_candidate(plate):
                logger.info('Reject noisy candidate without province: %s', plate)
                continue
            logger.info('Noisy but strong plate candidate accepted: %s', plate)

        entry = {
            'plate_number': plate,
            'province': province,
            'confidence': avg_conf,
            'text': str(chosen_text or '').strip(),
            'cropped': cropped_flag,
        }
        candidates.append(entry)

        if avg_conf >= 70 and len(plate) >= 5:
            return best_text, best_conf, entry
        if is_strong_plate_candidate(plate):
            logger.info('Strong plate candidate: %s (conf: %.2f)', plate, avg_conf)
            return best_text, best_conf, entry

    return best_text, best_conf, None


def run_ocr(image):
    lang = 'tha+eng'
    configs = [
        f'--oem 1 --psm 7 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 1 --psm 8 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 1 --psm 13 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 1 --psm 6 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 3 --psm 7 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 3 --psm 6 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
        f'--oem 1 --psm 6 -c tessedit_char_whitelist={_PROVINCE_WHITELIST}',
        f'--oem 3 --psm 3',
        f'--oem 1 --psm 11 -c tessedit_char_whitelist={_PLATE_WHITELIST}',
    ]

    cropped = find_plate_crop(image)
    images_to_try = []
    if cropped is not None:
        images_to_try.append(cropped)
        h_crop = cropped.shape[0]
        if h_crop >= 20:
            top_half = cropped[:int(h_crop * 0.6), :]
            bottom_half = cropped[int(h_crop * 0.4):, :]
            if top_half.shape[0] >= 10:
                images_to_try.append(top_half)
            if bottom_half.shape[0] >= 10:
                images_to_try.append(bottom_half)

    images_to_try.append(image)
    h_full = image.shape[0]
    if h_full >= 40:
        images_to_try.append(image[:int(h_full * 0.6), :])
        images_to_try.append(image[int(h_full * 0.4):, :])
    # Try ROI crops after full-scene attempts so we don't starve useful passes.
    images_to_try.extend(generate_roi_crops(image))

    max_passes = max(24, int(os.getenv('LPR_OCR_MAX_PASSES', '24')))
    wall_limit = float(os.getenv('LPR_OCR_WALL_SECONDS', '28'))
    t_start = time.monotonic()
    passes = 0

    candidates = []
    strong_vote_counts = {}
    best_effort_text = ''
    best_effort_conf = -1.0

    for src in images_to_try:
        for variant in preprocess_variants(src):
            pil_img = Image.fromarray(variant)
            for config in configs:
                passes += 1
                elapsed = time.monotonic() - t_start
                if passes > max_passes or elapsed > wall_limit:
                    reason = f'pass limit ({max_passes})' if passes > max_passes else f'wall limit ({elapsed:.1f}s)'
                    logger.info('Stopping OCR: %s, returning best candidate so far', reason)
                    if candidates:
                        best = _pick_best_candidate(candidates) or candidates[0]
                        if not best.get('province'):
                            prov = _quick_province_scan(image, plate_crop=cropped)
                            if prov:
                                best['province'] = prov
                        return best
                    break

                try:
                    text = pytesseract.image_to_string(pil_img, lang=lang, config=config)
                    data = pytesseract.image_to_data(
                        pil_img, lang=lang, config=config,
                        output_type=pytesseract.Output.DICT,
                    )
                except Exception as exc:
                    logger.warning('Tesseract error (%s): %s', config, exc)
                    continue

                confs = [float(c) for c in data.get('conf', []) if str(c).lstrip('-').isdigit() and float(c) >= 0]
                avg_conf = round(sum(confs) / len(confs), 2) if confs else 0

                rebuilt_text = _rebuild_text_from_data(data)
                chosen_text = rebuilt_text if rebuilt_text and len(rebuilt_text) > len(text or '') else text

                normalized_text = normalize_text(chosen_text)
                if normalized_text:
                    # Keep the first non-empty text even at low/zero confidence,
                    # then prefer higher-confidence text when available.
                    if not best_effort_text or avg_conf > best_effort_conf:
                        best_effort_conf = avg_conf
                        best_effort_text = str(chosen_text or '').strip()

                plate = extract_plate_candidate(chosen_text)
                if not plate and rebuilt_text:
                    plate = extract_plate_candidate(text)
                if not plate:
                    continue

                province = extract_province_candidate(chosen_text)
                if not province and rebuilt_text:
                    province = extract_province_candidate(text)

                # Keep strong-format plates even in noisy OCR text.
                if is_noisy_ocr_text(chosen_text) and not province and not is_strong_plate_candidate(plate):
                    logger.info('Reject noisy non-strong candidate without province: %s', plate)
                    continue

                candidates.append({
                    'plate_number': plate,
                    'province': province,
                    'confidence': avg_conf,
                    'text': str(chosen_text or '').strip(),
                    'cropped': cropped is not None and src is cropped,
                })

                if is_strong_plate_candidate(plate):
                    compact = _compact_plate(plate)
                    strong_vote_counts[compact] = strong_vote_counts.get(compact, 0) + 1

                    # Avoid lock-in from one noisy OCR pass (e.g. 2058 vs 2098).
                    # Return early only when the same strong plate repeats,
                    # or confidence is very high.
                    if strong_vote_counts[compact] >= 2 or avg_conf >= 88:
                        logger.info(
                            'Stable strong plate candidate: %s (votes: %d, conf: %.2f)',
                            plate,
                            strong_vote_counts[compact],
                            avg_conf,
                        )
                        best_now = _pick_best_candidate(candidates) or candidates[-1]
                        if best_now.get('cropped') and cropped is not None and best_now.get('plate_number'):
                            best_now['plate_number'] = _refine_plate_digits(best_now['plate_number'], cropped)

                        if not best_now.get('province'):
                            province_now = _quick_province_scan(image, plate_crop=cropped)
                            if province_now:
                                best_now['province'] = province_now
                        return best_now

            if passes > max_passes or time.monotonic() - t_start > wall_limit:
                break
        if passes > max_passes or time.monotonic() - t_start > wall_limit:
            break

    if not candidates:
        if not best_effort_text:
            # Last-resort pass: no whitelist, full image, auto layout.
            # This keeps service usable even when strict plate configs fail.
            try:
                full = Image.fromarray(image)
                raw_fallback = pytesseract.image_to_string(full, lang=lang, config='--oem 3 --psm 3')
                raw_norm = normalize_text(raw_fallback)
                if raw_norm:
                    best_effort_text = str(raw_fallback or '').strip()
                    best_effort_conf = max(best_effort_conf, 0)
            except Exception as exc:
                logger.warning('Last-resort OCR pass failed: %s', exc)

        if best_effort_text:
            logger.info('No strict plate match. Best OCR text: %s (conf: %.2f)', best_effort_text[:120], best_effort_conf)
            return {
                'plate_number': None,
                'province': extract_province_candidate(best_effort_text),
                'confidence': round(max(best_effort_conf, 0), 2),
                'text': best_effort_text,
                'cropped': False,
            }
        return None

    best = _pick_best_candidate(candidates) or candidates[0]
    if best.get('cropped') and cropped is not None and best.get('plate_number'):
        best['plate_number'] = _refine_plate_digits(best['plate_number'], cropped)
    if not best.get('province'):
        prov = _quick_province_scan(image, plate_crop=cropped)
        if prov:
            best['province'] = prov
    return best


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'healthy', 'engine': 'tesseract', 'lang': 'tha+eng'})


@app.route('/ocr', methods=['POST'])
def ocr():
    try:
        payload = request.get_json(silent=True) or {}
        image_base64 = payload.get('image_base64')
        if not image_base64:
            return jsonify({'message': 'image_base64 required'}), 400

        image = decode_image(image_base64)
        result = run_ocr(image)
        if not result:
            return jsonify({
                'plate_number': None,
                'confidence': 0,
                'text': None,
                'engine': 'tesseract',
            })

        return jsonify({
            'plate_number': result['plate_number'],
            'province': result.get('province'),
            'confidence': result['confidence'],
            'text': result['text'],
            'engine': 'tesseract',
        })
    except Exception as err:
        logger.exception('OCR request failed')
        return jsonify({'message': str(err)}), 500


if __name__ == '__main__':
    logger.info('[LPR OCR] Starting local OCR service on 0.0.0.0:5001')
    app.run(host='0.0.0.0', port=5001, debug=False)
