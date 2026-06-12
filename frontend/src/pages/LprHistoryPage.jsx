import { useEffect, useRef, useState } from 'react';
import api from '../utils/api';
import dayjs from 'dayjs';

function getRoleFromToken() {
  try {
    const token = localStorage.getItem('token');
    if (!token) return '';
    const payloadB64 = token.split('.')[1];
    if (!payloadB64) return '';
    const base64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => `%${(`00${c.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join('')
    );
    const payload = JSON.parse(json);
    return String(payload?.role || '');
  } catch (_err) {
    return '';
  }
}

function exportCSV(rows) {
  const header = 'Plate,Province,Direction,Confidence,Camera,Time\n';
  const body = rows.map(r =>
    [r.plate_number, r.province ?? '', r.direction ?? 'unknown', r.confidence,
     r.camera?.name ?? r.camera_id, dayjs(r.captured_at).format('YYYY-MM-DD HH:mm:ss')].join(',')
  ).join('\n');
  const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lpr_${dayjs().format('YYYYMMDD_HHmmss')}.csv`;
  a.click();
}

const PLATE_STATUS = { blacklist: 'bg-red-600 text-white', whitelist: 'bg-green-700 text-white', vip: 'bg-yellow-500 text-black' };

function tierBadgeClass(tier = '') {
  const t = String(tier || '').toLowerCase();
  if (t === 'high') return 'bg-emerald-700/70 text-emerald-200 border border-emerald-500/40';
  if (t === 'medium') return 'bg-amber-700/60 text-amber-200 border border-amber-500/40';
  if (t === 'low') return 'bg-rose-700/60 text-rose-200 border border-rose-500/40';
  return 'bg-slate-700/60 text-slate-200 border border-slate-500/40';
}

function buildWsUrl(wsPath, wsPort) {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  if (wsPath) return `${protocol}://${window.location.host}${wsPath}`;
  if (wsPort) return `${protocol}://${window.location.hostname}:${wsPort}`;
  return '';
}

function stripDataPrefix(dataUrl = '') {
  return String(dataUrl).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
}

function guessPlateFromOcrText(text = '') {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return '';

  // Type B: 1-2 digits + 2 Thai letters + 4 digits, e.g. 5กข2662
  const typeB = src.match(/(\d{1,2})\s*([ก-ฮ]{2})\s*(\d{4})/);
  if (typeB) return `${typeB[1]}${typeB[2]} ${typeB[3]}`;

  // Type A: 2 Thai letters + 4 digits, e.g. กข2662
  const typeA = src.match(/([ก-ฮ]{2})\s*(\d{4})/);
  if (typeA) return `${typeA[1]} ${typeA[2]}`;

  return '';
}

function buildPlateHintCrop(dataUrl, cropRect = null) {
  return new Promise((resolve) => {
    if (!dataUrl) return resolve('');
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return resolve('');

        let x;
        let y;
        let cw;
        let ch;

        if (
          cropRect
          && Number.isFinite(cropRect.x)
          && Number.isFinite(cropRect.y)
          && Number.isFinite(cropRect.w)
          && Number.isFinite(cropRect.h)
          && cropRect.w > 0.01
          && cropRect.h > 0.01
        ) {
          x = Math.max(0, Math.floor(w * cropRect.x));
          y = Math.max(0, Math.floor(h * cropRect.y));
          cw = Math.max(16, Math.floor(w * cropRect.w));
          ch = Math.max(10, Math.floor(h * cropRect.h));
        } else {
          // Fallback center-lower ROI where plate usually appears in scene captures.
          x = Math.max(0, Math.floor(w * 0.2));
          y = Math.max(0, Math.floor(h * 0.45));
          cw = Math.max(32, Math.floor(w * 0.6));
          ch = Math.max(20, Math.floor(h * 0.4));
        }

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve('');

        ctx.drawImage(img, x, y, cw, ch, 0, 0, cw, ch);
        resolve(canvas.toDataURL('image/jpeg', 0.95));
      } catch (_err) {
        resolve('');
      }
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

function toImageUrl(path) {
  if (!path) return '';
  if (String(path).startsWith('http') || String(path).startsWith('data:')) return path;
  if (String(path).startsWith('/')) return path;
  return `/${String(path).replace(/^\/+/, '')}`;
}

function LiveLprCapturePanel({ cameras, onSaved, canDebug = false }) {
  const canvasRef      = useRef(null);
  const frameCanvasRef = useRef(null);
  const playerRef      = useRef(null);
  const fileInputRef   = useRef(null);
  const cropPreviewRef = useRef(null);

  // mode: 'live' | 'import'
  const [captureMode, setCaptureMode] = useState('live');

  const [camId, setCamId]               = useState('');
  const [stream, setStream]             = useState({ loading: false, url: '', error: '' });
  const [capturedImage, setCapturedImage] = useState('');  // live mode frame
  const [importedImage, setImportedImage] = useState('');  // import mode file
  const [plateInput, setPlateInput]     = useState('');
  const [provinceInput, setProvinceInput] = useState('');
  const [direction, setDirection]       = useState('unknown');
  const [saving, setSaving]             = useState(false);
  const [previewTesting, setPreviewTesting] = useState(false);
  const [resultMsg, setResultMsg]       = useState('');
  const [ocrSuggestion, setOcrSuggestion] = useState({ plate: '', province: '', confidence: 0, rawText: '' });
  const [ocrAssessment, setOcrAssessment] = useState({ tier: '', score: 0, reasons: [] });
  const [pendingMediumConfirm, setPendingMediumConfirm] = useState(false);
  const [ocrDebugCandidates, setOcrDebugCandidates] = useState([]);
  const [hardSamples, setHardSamples] = useState([]);
  const [hardSamplesLoading, setHardSamplesLoading] = useState(false);
  const [cropRect, setCropRect] = useState(null); // normalized {x,y,w,h}
  const [dragStart, setDragStart] = useState(null); // normalized {x,y}
  const [activeNatural, setActiveNatural] = useState({ w: 0, h: 0 });

  // Plate Registry save form — shown after successful OCR
  const [ocrDone, setOcrDone]   = useState(false);
  const [regPlate, setRegPlate] = useState('');
  const [regForm, setRegForm]   = useState({ status: 'whitelist', owner_name: '', notes: '' });
  const [regSaving, setRegSaving] = useState(false);
  const [regMsg, setRegMsg]     = useState('');

  const activeCameras = cameras.filter((c) => c.active);
  const activeImage   = captureMode === 'live' ? capturedImage : importedImage;

  const computePreviewDrawRect = () => {
    const host = cropPreviewRef.current;
    if (!host || !activeNatural.w || !activeNatural.h) return null;
    const rect = host.getBoundingClientRect();
    const scale = Math.min(rect.width / activeNatural.w, rect.height / activeNatural.h);
    const drawW = activeNatural.w * scale;
    const drawH = activeNatural.h * scale;
    const drawX = (rect.width - drawW) / 2;
    const drawY = (rect.height - drawH) / 2;
    return { rect, drawX, drawY, drawW, drawH };
  };

  const toNormalizedPoint = (clientX, clientY) => {
    const m = computePreviewDrawRect();
    if (!m) return null;
    const x = Math.max(m.drawX, Math.min(clientX - m.rect.left, m.drawX + m.drawW));
    const y = Math.max(m.drawY, Math.min(clientY - m.rect.top, m.drawY + m.drawH));
    return {
      x: (x - m.drawX) / m.drawW,
      y: (y - m.drawY) / m.drawH,
    };
  };

  useEffect(() => {
    const first = activeCameras[0];
    if (first && !camId) setCamId(String(first.id));
  }, [activeCameras, camId]);

  useEffect(() => {
    if (!activeImage) {
      setActiveNatural({ w: 0, h: 0 });
      setCropRect(null);
      return;
    }
    const probe = new Image();
    probe.onload = () => {
      setActiveNatural({ w: probe.naturalWidth || probe.width, h: probe.naturalHeight || probe.height });
      setCropRect(null);
    };
    probe.onerror = () => {
      setActiveNatural({ w: 0, h: 0 });
      setCropRect(null);
    };
    probe.src = activeImage;
  }, [activeImage]);

  const stopStream = () => {
    try { playerRef.current?.destroy(); } catch (_err) {}
    playerRef.current = null;
    frameCanvasRef.current = null;
    setStream({ loading: false, url: '', error: '' });
  };

  const startStream = async () => {
    if (!camId) return;
    setStream({ loading: true, url: '', error: '' });
    try {
      const { data } = await api.get(`/cameras/${camId}/browser-stream`, {
        params: { mode: 'full', source: 'main' },
      });
      setStream({ loading: false, url: buildWsUrl(data.wsPath, data.wsPort), error: '' });
    } catch (err) {
      setStream({ loading: false, url: '', error: err.response?.data?.message || 'Unable to start stream' });
    }
  };

  const captureFrame = () => {
    const fc = frameCanvasRef.current;
    if (!fc) {
      setStream((s) => ({ ...s, error: 'No frame available yet. Start stream and wait a moment.' }));
      return;
    }
    try {
      const dataUrl = fc.toDataURL('image/jpeg', 0.92);
      if (!dataUrl || dataUrl.length < 200) {
        setStream((s) => ({ ...s, error: 'No frame available yet. Start stream and wait a moment.' }));
        return;
      }
      setCapturedImage(dataUrl);
      setPlateInput('');
      setProvinceInput('');
      setCropRect(null);
      setOcrDone(false);
      setPendingMediumConfirm(false);
      setOcrAssessment({ tier: '', score: 0, reasons: [] });
      setResultMsg('Frame captured. Click OCR Capture to analyze and save to LPR history.');
      setOcrDebugCandidates([]);
    } catch (_err) {
      setStream((s) => ({ ...s, error: 'Capture failed.' }));
    }
  };

  const handleFileImport = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const imageData = ev.target.result;
      setImportedImage(imageData);
      setPlateInput('');
      setProvinceInput('');
      setCropRect(null);
      setOcrDone(false);
      setPendingMediumConfirm(false);
      setOcrAssessment({ tier: '', score: 0, reasons: [] });
      setRegMsg('');
      setResultMsg('Auto-cropping plate...');
      setOcrDebugCandidates([]);
      
      // Trigger auto-crop immediately after image loads
      await triggerAutoAutoCrop(imageData);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const triggerAutoAutoCrop = async (imageData) => {
    try {
      if (!imageData) return;
      
      const previewPayload = {
        provider: 'easyocr',
        auto_crop: true,
        camera_id: camId ? Number(camId) : undefined,
        image_scene_b64: stripDataPrefix(imageData),
      };
      
      const { data: previewData } = await api.post('/lpr/preview/auto-crop', previewPayload, { timeout: 120000 });
      
      // Extract crop coordinates from response
      const cropCoords = previewData.ocr_contract?.crop_coordinates 
        || previewData.crop_coordinates;
      
      // Update crop rectangle on image if crop coordinates are available
      if (cropCoords && cropCoords.x !== undefined && cropCoords.y !== undefined) {
        setCropRect({
          x: cropCoords.x,
          y: cropCoords.y,
          w: cropCoords.w,
          h: cropCoords.h,
        });
      }
      
      // Extract detection results
      const detectedPlate = String(previewData.plate_number || '').toUpperCase();
      const detectedProvince = String(previewData.province || '');
      const scoreValue = Number(previewData.ocr_contract?.score?.value || previewData.ocr_assessment?.score || 0);
      const tierValue = String(previewData.ocr_contract?.score?.tier || previewData.ocr_assessment?.tier || 'low');
      const reasons = Array.isArray(previewData.ocr_contract?.score?.reasons)
        ? previewData.ocr_contract.score.reasons
        : (Array.isArray(previewData.ocr_assessment?.reasons) ? previewData.ocr_assessment.reasons : []);

      setOcrSuggestion({
        plate: detectedPlate,
        province: detectedProvince,
        confidence: Number(previewData.confidence || 0),
        rawText: previewData.ocr_text || previewData.ocr?.raw_text || '',
      });
      setOcrAssessment({ tier: tierValue, score: scoreValue, reasons });

      if (detectedPlate) setPlateInput(detectedPlate);
      if (detectedProvince) setProvinceInput(detectedProvince);

      if (detectedPlate) {
        setResultMsg(`✓ Auto-crop complete: Detected plate "${detectedPlate}" (${tierValue} tier, score ${scoreValue})`);
      } else {
        setResultMsg(`Auto-crop: No plate detected (score ${scoreValue}). Click OCR Capture to retry or adjust crop manually.`);
      }
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Auto-crop failed';
      setResultMsg(`Auto-crop error: ${msg}`);
      console.error('[LPR] Auto-crop error:', err);
    }
  };

  const submitCapture = async () => {
    if (!activeImage) return;
    let manualPlate = plateInput.trim().toUpperCase();
    let manualProvince = provinceInput.trim();
    setSaving(true);
    setResultMsg('');
    setOcrDone(false);
    setOcrDebugCandidates([]);
    try {
      const plateHintImage = await buildPlateHintCrop(activeImage, cropRect);

      // Gate auto-save by OCR tier when user has not manually provided plate.
      if (!manualPlate && !pendingMediumConfirm) {
        const previewPayload = {
          provider: 'easyocr',
          auto_crop: true,
          camera_id: camId ? Number(camId) : undefined,
          image_scene_b64: stripDataPrefix(activeImage),
          image_plate_b64: plateHintImage ? stripDataPrefix(plateHintImage) : undefined,
        };
        const { data: previewData } = await api.post('/lpr/preview/auto-crop', previewPayload, { timeout: 120000 });
        const detectedPlate = String(previewData.plate_number || '').toUpperCase();
        const detectedProvince = String(previewData.province || '');
        const scoreValue = Number(previewData.ocr_contract?.score?.value || previewData.ocr_assessment?.score || 0);
        const tierValue = String(previewData.ocr_contract?.score?.tier || previewData.ocr_assessment?.tier || 'low');
        const reasons = Array.isArray(previewData.ocr_contract?.score?.reasons)
          ? previewData.ocr_contract.score.reasons
          : (Array.isArray(previewData.ocr_assessment?.reasons) ? previewData.ocr_assessment.reasons : []);

        setOcrSuggestion({
          plate: detectedPlate,
          province: detectedProvince,
          confidence: Number(previewData.confidence || 0),
          rawText: previewData.ocr_text || previewData.ocr?.raw_text || '',
        });
        setOcrAssessment({ tier: tierValue, score: scoreValue, reasons });

        if (detectedPlate) setPlateInput(detectedPlate);
        if (detectedProvince) setProvinceInput(detectedProvince);

        if (tierValue === 'low') {
          setPendingMediumConfirm(false);
          setResultMsg(
            `OCR quality is low (score ${scoreValue}). กรุณาแก้ไข Plate Number ด้วยตนเองก่อนกด OCR Capture อีกครั้ง.`
          );
          return;
        }

        if (tierValue === 'medium') {
          setPendingMediumConfirm(true);
          setResultMsg(
            `OCR quality is medium (score ${scoreValue}). ตรวจสอบข้อมูลแล้วกด OCR Capture อีกครั้งเพื่อยืนยันการบันทึก.`
          );
          return;
        }

        manualPlate = detectedPlate || manualPlate;
        manualProvince = detectedProvince || manualProvince;
      }

      const payload = {
        camera_id: camId ? Number(camId) : undefined,
        image_scene_b64: stripDataPrefix(activeImage),
        image_plate_b64: plateHintImage ? stripDataPrefix(plateHintImage) : undefined,
        plate_number: manualPlate || undefined,
        province: manualProvince || undefined,
        direction,
      };
      const { data } = await api.post('/lpr/capture', payload);
      const detected = data.plate_number || plateInput || '';
      const detectedProvince = data.province || provinceInput || '';
      const captureTier = String(data.ocr_contract?.score?.tier || data.ocr_assessment?.tier || '');
      const captureScore = Number(data.ocr_contract?.score?.value || data.ocr_assessment?.score || 0);
      const captureReasons = Array.isArray(data.ocr_contract?.score?.reasons)
        ? data.ocr_contract.score.reasons
        : (Array.isArray(data.ocr_assessment?.reasons) ? data.ocr_assessment.reasons : []);
      setOcrSuggestion({
        plate: data.capture_meta?.ocr_plate || data.plate_number || '',
        province: data.province || '',
        confidence: Number(data.confidence || 0),
        rawText: data.ocr_text || data.text || '',
      });
      setOcrAssessment({ tier: captureTier, score: captureScore, reasons: captureReasons });
      setPendingMediumConfirm(false);
      setPlateInput(detected);
      setProvinceInput(detectedProvince);
      setRegPlate(detected);
      setRegForm({ status: 'whitelist', owner_name: '', notes: '' });
      setRegMsg('');
      setOcrDone(true);
      setResultMsg(`✓ Saved to LPR History: Plate ${detected}${detectedProvince ? ` | Province ${detectedProvince}` : ''} (${data.confidence || 0}%)`);
      onSaved?.();
    } catch (err) {
      const status = err.response?.status;
      const rawData = err.response?.data;
      const backendMsg =
        (typeof rawData === 'string' ? rawData : rawData?.message)
        || (status === 504 ? 'OCR processing timed out. Please try again or provide Plate Number manually.' : 'Capture save failed');
      const ocrTextHint =
        (typeof rawData === 'object' && rawData)
          ? (rawData.ocr_text || rawData?.ocr?.raw_text || '')
          : '';
      const ocrProvinceHint =
        (typeof rawData === 'object' && rawData)
          ? (rawData?.ocr?.province || rawData?.province || '')
          : '';
      const guessedPlate = guessPlateFromOcrText(ocrTextHint);
      const resolvedSuggestedPlate = guessedPlate || String(rawData?.ocr?.plate_number || '');

      setOcrSuggestion({
        plate: resolvedSuggestedPlate || '',
        province: String(ocrProvinceHint || ''),
        confidence: Number(rawData?.ocr?.confidence || 0),
        rawText: String(ocrTextHint || ''),
      });

      if (ocrProvinceHint && !manualProvince) {
        setProvinceInput(String(ocrProvinceHint));
      }

      if (status === 504) {
        setResultMsg('Error: OCR processing timed out. Please try again or enter Plate Number manually and retry.');
      } else if (status === 422 && backendMsg.includes('OCR could not detect plate')) {
        if (guessedPlate && !manualPlate) {
          setPlateInput(guessedPlate);
          setResultMsg(
            `OCR อ่านได้บางส่วน${ocrProvinceHint ? ` (จังหวัด: ${ocrProvinceHint})` : ''}. Suggested plate: ${guessedPlate}. ` +
            'Please verify/edit, then click OCR Capture again.'
          );
        } else if (ocrProvinceHint) {
          setResultMsg(
            `OCR พบจังหวัด: ${ocrProvinceHint} แต่ยังไม่พบเลขทะเบียนครบถ้วน. ` +
            'Please enter plate number manually and click OCR Capture again.'
          );
        } else {
          setResultMsg('OCR could not auto-detect this image. Please enter plate number manually and click OCR Capture again.');
        }
      } else if (backendMsg.includes('No plate_number provided and OCR provider is not configured')) {
        setResultMsg('OCR provider is not configured. Please enter plate number manually, then click OCR Capture again.');
      } else {
        setResultMsg(`Error: ${backendMsg}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const previewWithEasyOcr = async () => {
    if (!activeImage) return;
    const manualPlate = plateInput.trim().toUpperCase();
    const manualProvince = provinceInput.trim();
    setPreviewTesting(true);
    setResultMsg('');
    setOcrDone(false);
    setPendingMediumConfirm(false);
    try {
      const plateHintImage = await buildPlateHintCrop(activeImage, cropRect);
      const payload = {
        provider: 'easyocr',
        auto_crop: true,
        camera_id: camId ? Number(camId) : undefined,
        image_scene_b64: stripDataPrefix(activeImage),
        image_plate_b64: plateHintImage ? stripDataPrefix(plateHintImage) : undefined,
      };
      const endpoint = canDebug ? '/lpr/preview/debug' : '/lpr/preview/auto-crop';
      const { data } = await api.post(endpoint, payload, { timeout: 120000 });
      setOcrDebugCandidates(Array.isArray(data.ocr_debug_candidates) ? data.ocr_debug_candidates : []);
      const detectedPlate = String(data.plate_number || manualPlate || '');
      const detectedProvince = String(data.province || manualProvince || '');
      const tierValue = String(data.ocr_contract?.score?.tier || data.ocr_assessment?.tier || '');
      const scoreValue = Number(data.ocr_contract?.score?.value || data.ocr_assessment?.score || 0);
      const reasons = Array.isArray(data.ocr_contract?.score?.reasons)
        ? data.ocr_contract.score.reasons
        : (Array.isArray(data.ocr_assessment?.reasons) ? data.ocr_assessment.reasons : []);
      setOcrSuggestion({
        plate: detectedPlate,
        province: detectedProvince,
        confidence: Number(data.confidence || 0),
        rawText: data.ocr_text || data.ocr?.raw_text || '',
      });
      setOcrAssessment({ tier: tierValue, score: scoreValue, reasons });
      if (detectedPlate && !manualPlate) setPlateInput(detectedPlate);
      if (detectedProvince && !manualProvince) setProvinceInput(detectedProvince);
      if (!detectedPlate && !detectedProvince && data.provider_error) {
        setResultMsg(`EasyOCR test only: provider timeout/error (${data.provider_error}). ยังไม่ได้บันทึกลง LPR History`);
        return;
      }
      setResultMsg(
        `EasyOCR test only${detectedPlate ? `: Plate ${detectedPlate}` : ''}${detectedProvince ? ` | Province ${detectedProvince}` : ''}${tierValue ? ` | tier ${tierValue} (${scoreValue})` : ''}. ` +
        'ยังไม่ได้บันทึกลง LPR History'
      );
    } catch (err) {
      const backendMsg = err.response?.data?.message || err.code || 'EasyOCR preview failed';
      const providerErr = err.response?.data?.provider_error || err.response?.data?.ocr?.provider_error;
      setOcrDebugCandidates([]);
      if (providerErr) {
        setResultMsg(`Error: ${backendMsg} (${providerErr})`);
      } else {
        setResultMsg(`Error: ${backendMsg}`);
      }
    } finally {
      setPreviewTesting(false);
    }
  };

  const saveToRegistry = async () => {
    if (!regPlate.trim()) return;
    setRegSaving(true);
    setRegMsg('');
    try {
      await api.post('/plates', { plate_number: regPlate.trim(), ...regForm });
      setRegMsg(`✓ "${regPlate.trim()}" added to Plate Registry as ${regForm.status}`);
    } catch (err) {
      setRegMsg(`Error: ${err.response?.data?.message || 'Save failed'}`);
    } finally {
      setRegSaving(false);
    }
  };

  useEffect(() => {
    if (!stream.url || !canvasRef.current) return;

    const JSMpeg = window.JSMpeg;
    if (!JSMpeg?.Player) {
      setStream((s) => ({ ...s, error: 'JSMpeg not loaded' }));
      return;
    }

    const fc = document.createElement('canvas');
    fc.width = 640;
    fc.height = 360;
    frameCanvasRef.current = fc;
    const fctx = fc.getContext('2d');

    try {
      playerRef.current = new JSMpeg.Player(stream.url, {
        canvas: canvasRef.current,
        autoplay: true,
        audio: false,
        onVideoDecode: () => {
          try {
            const src = canvasRef.current;
            if (!src) return;
            if (fc.width !== src.width || fc.height !== src.height) {
              fc.width = src.width || 640;
              fc.height = src.height || 360;
            }
            fctx.drawImage(src, 0, 0);
          } catch (_e) {}
        },
      });
    } catch (_err) {
      setStream((s) => ({ ...s, error: 'Unable to start stream' }));
    }

    return () => {
      try { playerRef.current?.destroy(); } catch (_e) {}
      playerRef.current = null;
      frameCanvasRef.current = null;
    };
  }, [stream.url]);

  const onCropPointerDown = (e) => {
    if (!activeImage) return;
    const p = toNormalizedPoint(e.clientX, e.clientY);
    if (!p) return;
    setDragStart(p);
    setCropRect({ x: p.x, y: p.y, w: 0, h: 0 });
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onCropPointerMove = (e) => {
    if (!dragStart) return;
    const p = toNormalizedPoint(e.clientX, e.clientY);
    if (!p) return;
    const x1 = Math.min(dragStart.x, p.x);
    const y1 = Math.min(dragStart.y, p.y);
    const x2 = Math.max(dragStart.x, p.x);
    const y2 = Math.max(dragStart.y, p.y);
    setCropRect({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
  };

  const onCropPointerUp = (e) => {
    if (dragStart) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    setDragStart(null);
  };

  const loadHardSamples = async () => {
    if (!canDebug) return;
    setHardSamplesLoading(true);
    try {
      const { data } = await api.get('/lpr/hard-samples', { params: { limit: 20 } });
      setHardSamples(Array.isArray(data?.data) ? data.data : []);
    } catch (_err) {
      setHardSamples([]);
    } finally {
      setHardSamplesLoading(false);
    }
  };

  useEffect(() => {
    if (!canDebug) {
      setHardSamples([]);
      return;
    }
    loadHardSamples();
  }, [canDebug]);

  return (
    <div className="app-card rounded-xl p-4 border border-[var(--app-border)]">
      {/* Header + mode tabs */}
      <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
        <h2 className="text-lg font-semibold">LPR Capture</h2>
        <div className="flex rounded-lg overflow-hidden border border-[var(--app-border)] text-sm">
          <button
            onClick={() => { setCaptureMode('live'); setResultMsg(''); setOcrDone(false); }}
            className={`px-4 py-1.5 transition-colors ${captureMode === 'live' ? 'bg-indigo-600 text-white' : 'app-btn-secondary'}`}
          >
            Live Camera
          </button>
          <button
            onClick={() => { setCaptureMode('import'); stopStream(); setResultMsg(''); setOcrDone(false); }}
            className={`px-4 py-1.5 transition-colors ${captureMode === 'import' ? 'bg-indigo-600 text-white' : 'app-btn-secondary'}`}
          >
            Import Image
          </button>
        </div>
      </div>

      {/* ── Live Camera mode ── */}
      {captureMode === 'live' && (
        <>
          <div className="flex gap-2 flex-wrap mb-3">
            <select
              value={camId}
              onChange={(e) => { setCamId(e.target.value); stopStream(); }}
              className="app-input rounded-lg px-3 py-1.5 text-sm"
            >
              <option value="">Select camera</option>
              {activeCameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {!stream.url ? (
              <button onClick={startStream} disabled={!camId || stream.loading} className="app-btn-primary px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">
                {stream.loading ? 'Starting...' : 'Start Live'}
              </button>
            ) : (
              <button onClick={stopStream} className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm">Stop</button>
            )}
            <button onClick={captureFrame} disabled={!stream.url} className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">
              Capture Frame
            </button>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg overflow-hidden border border-[var(--app-border)] bg-black aspect-video">
              <canvas ref={canvasRef} className="w-full h-full" />
            </div>
            <div className="rounded-lg overflow-hidden border border-[var(--app-border)] bg-[var(--app-surface)] aspect-video flex items-center justify-center">
              {capturedImage ? (
                <div
                  ref={cropPreviewRef}
                  className="relative w-full h-full"
                  onPointerDown={onCropPointerDown}
                  onPointerMove={onCropPointerMove}
                  onPointerUp={onCropPointerUp}
                >
                  <img src={capturedImage} alt="captured vehicle" className="w-full h-full object-contain select-none" draggable={false} />
                  {cropRect?.w > 0.005 && cropRect?.h > 0.005 && (
                    <div
                      className="absolute border-2 border-yellow-300 bg-yellow-300/10 pointer-events-none"
                      style={{
                        left: `${cropRect.x * 100}%`,
                        top: `${cropRect.y * 100}%`,
                        width: `${cropRect.w * 100}%`,
                        height: `${cropRect.h * 100}%`,
                      }}
                    />
                  )}
                </div>
              ) : (
                <span className="text-sm app-muted">No captured image</span>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Import Image mode ── */}
      {captureMode === 'import' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-1">
          <div className="flex flex-col gap-3">
            <p className="text-sm app-muted">Import a car or plate photo to test OCR recognition:</p>
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-[var(--app-border)] rounded-xl p-8 flex flex-col items-center justify-center gap-2 cursor-pointer hover:border-indigo-500 transition-colors text-center select-none"
            >
              <svg className="w-10 h-10 opacity-30" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span className="text-sm app-muted">{importedImage ? 'Click to change image' : 'Click to import image'}</span>
              <span className="text-xs opacity-40">JPG · PNG · WEBP · BMP</span>
            </div>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileImport} className="hidden" />
            <div>
              <label className="text-xs app-muted block mb-1">Associate with camera (optional):</label>
              <select value={camId} onChange={(e) => setCamId(e.target.value)} className="app-input rounded-lg px-3 py-1.5 text-sm w-full">
                <option value="">No camera</option>
                {activeCameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          </div>
          <div className="rounded-lg overflow-hidden border border-[var(--app-border)] bg-[var(--app-surface)] aspect-video flex items-center justify-center">
            {importedImage ? (
              <div
                ref={cropPreviewRef}
                className="relative w-full h-full"
                onPointerDown={onCropPointerDown}
                onPointerMove={onCropPointerMove}
                onPointerUp={onCropPointerUp}
              >
                <img src={importedImage} alt="imported" className="w-full h-full object-contain select-none" draggable={false} />
                {cropRect?.w > 0.005 && cropRect?.h > 0.005 && (
                  <div
                    className="absolute border-2 border-yellow-300 bg-yellow-300/10 pointer-events-none"
                    style={{
                      left: `${cropRect.x * 100}%`,
                      top: `${cropRect.y * 100}%`,
                      width: `${cropRect.w * 100}%`,
                      height: `${cropRect.h * 100}%`,
                    }}
                  />
                )}
              </div>
            ) : (
              <span className="text-sm app-muted">Image preview</span>
            )}
          </div>
          {importedImage && (
            <div className="lg:col-span-2 flex items-center gap-2 text-xs app-muted -mt-1">
              <span>ลากกรอบบนภาพเพื่อ crop ป้ายก่อนส่ง OCR</span>
              {cropRect?.w > 0.005 && cropRect?.h > 0.005 && (
                <button
                  type="button"
                  onClick={() => setCropRect(null)}
                  className="app-btn-secondary px-2 py-1 rounded"
                >
                  ล้างกรอบ
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Controls row ── */}
      <div className="mt-3 grid grid-cols-1 md:grid-cols-[minmax(220px,1fr)_minmax(220px,1fr)_140px_auto_auto_auto] gap-2 items-end">
        <div>
          <label className="text-xs app-muted block mb-1">Plate Number</label>
          <input
            value={plateInput}
            onChange={(e) => {
              setPlateInput(e.target.value.toUpperCase());
              setPendingMediumConfirm(false);
            }}
            placeholder="เช่น 5กข 2662"
            className="app-input rounded-lg px-3 py-1.5 text-sm w-full"
          />
        </div>
        <div>
          <label className="text-xs app-muted block mb-1">Province</label>
          <input
            value={provinceInput}
            onChange={(e) => {
              setProvinceInput(e.target.value);
              setPendingMediumConfirm(false);
            }}
            placeholder="เช่น กรุงเทพมหานคร"
            className="app-input rounded-lg px-3 py-1.5 text-sm w-full"
          />
        </div>
        <select value={direction} onChange={(e) => setDirection(e.target.value)} className="app-input rounded-lg px-3 py-1.5 text-sm">
          <option value="unknown">unknown</option>
          <option value="entry">entry</option>
          <option value="exit">exit</option>
        </select>
        <button
          type="button"
          onClick={() => {
            if (ocrSuggestion.plate) setPlateInput(String(ocrSuggestion.plate).toUpperCase());
            if (ocrSuggestion.province) setProvinceInput(String(ocrSuggestion.province));
            setPendingMediumConfirm(false);
            setResultMsg('ใช้ค่าจาก OCR แล้ว กรุณาตรวจสอบก่อนบันทึก');
          }}
          disabled={!ocrSuggestion.plate && !ocrSuggestion.province}
          className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm disabled:opacity-40"
        >
          ใช้ค่าจาก OCR
        </button>
        <button
          type="button"
          onClick={previewWithEasyOcr}
          disabled={!activeImage || previewTesting || saving}
          className="app-btn-secondary px-4 py-1.5 rounded-lg text-sm disabled:opacity-40"
        >
          {previewTesting ? 'Testing EasyOCR...' : 'Test EasyOCR'}
        </button>
        <button
          onClick={submitCapture}
          disabled={!activeImage || saving}
          className="app-btn-primary px-4 py-1.5 rounded-lg text-sm disabled:opacity-40"
        >
          {saving ? 'Analyzing...' : pendingMediumConfirm ? 'Confirm Save' : 'OCR Capture'}
        </button>
      </div>

      {(ocrSuggestion.plate || ocrSuggestion.province || ocrSuggestion.rawText) && (
        <div className="mt-2 text-xs text-blue-300 space-y-1">
          <p>
            OCR Hint:
            {ocrSuggestion.plate ? ` plate ${ocrSuggestion.plate}` : ' plate -'}
            {ocrSuggestion.province ? ` | province ${ocrSuggestion.province}` : ' | province -'}
            {ocrSuggestion.confidence ? ` | conf ${ocrSuggestion.confidence}%` : ''}
            {ocrAssessment.tier ? ' | tier ' : ''}
            {ocrAssessment.tier && (
              <span className={`ml-1 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tierBadgeClass(ocrAssessment.tier)}`}>
                {ocrAssessment.tier}{Number.isFinite(Number(ocrAssessment.score)) && ocrAssessment.score ? ` ${ocrAssessment.score}` : ''}
              </span>
            )}
          </p>
          {ocrAssessment.reasons?.length > 0 && (
            <p className="app-muted truncate">reasons: {ocrAssessment.reasons.join(', ')}</p>
          )}
          {ocrSuggestion.rawText && (
            <p className="app-muted truncate">raw: {ocrSuggestion.rawText}</p>
          )}
        </div>
      )}

      {canDebug && ocrDebugCandidates.length > 0 && (
        <div className="mt-2 rounded-lg border border-[var(--app-border)] p-2 bg-black/20">
          <p className="text-xs app-muted mb-2">EasyOCR Debug Candidates (admin)</p>
          <div className="max-h-56 overflow-auto">
            <table className="w-full text-xs">
              <thead className="app-muted">
                <tr>
                  <th className="text-left py-1 pr-2">Stage</th>
                  <th className="text-left py-1 pr-2">Conf</th>
                  <th className="text-left py-1 pr-2">Province</th>
                  <th className="text-left py-1 pr-2">Top Plate</th>
                  <th className="text-left py-1">Reason</th>
                </tr>
              </thead>
              <tbody>
                {ocrDebugCandidates.slice(0, 20).map((item, idx) => {
                  const top = item?.plate_candidates?.[0] || null;
                  return (
                    <tr key={`${item?.stage || 'stage'}-${idx}`} className="border-t border-white/10">
                      <td className="py-1 pr-2">{item?.stage || '-'}</td>
                      <td className="py-1 pr-2">{Number(item?.confidence || 0).toFixed(2)}</td>
                      <td className="py-1 pr-2">{item?.province_candidate || '-'}</td>
                      <td className="py-1 pr-2">{top?.plate_number || '-'}</td>
                      <td className="py-1">{top?.reason || '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canDebug && (
        <div className="mt-2 rounded-lg border border-[var(--app-border)] p-2 bg-black/20">
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-xs app-muted">Hard Samples (latest for retrain)</p>
            <button
              type="button"
              onClick={loadHardSamples}
              disabled={hardSamplesLoading}
              className="app-btn-secondary px-2 py-1 rounded text-xs disabled:opacity-40"
            >
              {hardSamplesLoading ? 'Loading...' : 'Refresh'}
            </button>
          </div>
          <div className="max-h-44 overflow-auto">
            <table className="w-full text-xs">
              <thead className="app-muted">
                <tr>
                  <th className="text-left py-1 pr-2">Time</th>
                  <th className="text-left py-1 pr-2">Reason</th>
                  <th className="text-left py-1 pr-2">Tier</th>
                  <th className="text-left py-1 pr-2">Plate</th>
                  <th className="text-left py-1">Provider</th>
                </tr>
              </thead>
              <tbody>
                {hardSamples.length === 0 && !hardSamplesLoading && (
                  <tr className="border-t border-white/10">
                    <td colSpan={5} className="py-2 app-muted">No hard samples yet</td>
                  </tr>
                )}
                {hardSamples.map((item, idx) => (
                  <tr key={`${item?.ts || 'ts'}-${idx}`} className="border-t border-white/10">
                    <td className="py-1 pr-2">{item?.ts ? dayjs(item.ts).format('DD/MM HH:mm:ss') : '-'}</td>
                    <td className="py-1 pr-2">{item?.reason || '-'}</td>
                    <td className="py-1 pr-2">
                      {item?.assessment?.tier
                        ? <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${tierBadgeClass(item.assessment.tier)}`}>{item.assessment.tier}</span>
                        : '-'}
                    </td>
                    <td className="py-1 pr-2">{item?.plate_number || '-'}</td>
                    <td className="py-1">{item?.provider || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {stream.error && <p className="mt-2 text-xs text-red-400">{stream.error}</p>}
      {resultMsg && (
        <p className={`mt-2 text-xs ${resultMsg.startsWith('✓') ? 'text-emerald-300' : resultMsg.startsWith('Error') ? 'text-red-400' : 'text-blue-300'}`}>
          {resultMsg}
        </p>
      )}

      {/* ── Plate Registry save — shown after OCR ── */}
      {ocrDone && (
        <div className="mt-4 rounded-xl border border-indigo-500/40 bg-indigo-950/30 p-4 space-y-3">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-sm font-semibold text-indigo-300">Save to Plate Registry</span>
            <span className="text-xs app-muted">— register this plate after OCR</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs app-muted block mb-1">Plate Number *</label>
              <input
                value={regPlate}
                onChange={(e) => setRegPlate(e.target.value.toUpperCase())}
                className="app-input rounded-lg px-3 py-1.5 text-sm font-mono uppercase w-full"
                placeholder="กก 1234 XX"
              />
            </div>
            <div>
              <label className="text-xs app-muted block mb-1">Status</label>
              <select value={regForm.status} onChange={(e) => setRegForm(f => ({ ...f, status: e.target.value }))} className="app-input rounded-lg px-3 py-1.5 text-sm w-full">
                <option value="whitelist">Whitelist</option>
                <option value="blacklist">Blacklist</option>
                <option value="vip">VIP</option>
              </select>
            </div>
            <div>
              <label className="text-xs app-muted block mb-1">Owner Name</label>
              <input value={regForm.owner_name} onChange={(e) => setRegForm(f => ({ ...f, owner_name: e.target.value }))} className="app-input rounded-lg px-3 py-1.5 text-sm w-full" placeholder="(optional)" />
            </div>
            <div>
              <label className="text-xs app-muted block mb-1">Notes</label>
              <input value={regForm.notes} onChange={(e) => setRegForm(f => ({ ...f, notes: e.target.value }))} className="app-input rounded-lg px-3 py-1.5 text-sm w-full" placeholder="(optional)" />
            </div>
          </div>
          {regMsg && (
            <p className={`text-xs ${regMsg.startsWith('✓') ? 'text-emerald-300' : 'text-red-400'}`}>{regMsg}</p>
          )}
          <div className="flex gap-2">
            <button onClick={saveToRegistry} disabled={!regPlate.trim() || regSaving} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm disabled:opacity-40">
              {regSaving ? 'Saving...' : 'Add to Plate Registry'}
            </button>
            <button onClick={() => { setOcrDone(false); setRegMsg(''); }} className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm">
              Dismiss
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function LprHistoryPage() {
  const [rows, setRows]     = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage]     = useState(1);
  const [total, setTotal]   = useState(0);
  const [plate, setPlate]   = useState('');
  const [cameras, setCameras] = useState([]);
  const [userRole, setUserRole] = useState('');
  const limit = 20;
  const canDebug = userRole === 'super_admin' || userRole === 'admin';

  const load = async (p = 1) => {
    setLoading(true);
    try {
      const params = { page: p, limit };
      if (plate) params.plate = plate;
      const [{ data }, { data: cameraData }] = await Promise.all([
        api.get('/lpr', { params }),
        api.get('/cameras'),
      ]);
      const items = data.data ?? data.rows ?? data ?? [];
      setRows(Array.isArray(items) ? items : []);
      setTotal(data.total ?? (Array.isArray(items) ? items.length : 0));
      setCameras(Array.isArray(cameraData) ? cameraData : []);
      setPage(p);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(1); }, []);
  useEffect(() => {
    setUserRole(getRoleFromToken());
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <LiveLprCapturePanel cameras={cameras} onSaved={() => load(1)} canDebug={canDebug} />

      <div className="flex items-center gap-3">
        <h1 className="text-xl font-bold flex-1">LPR History</h1>
        <input
          type="text" placeholder="Search plate…" value={plate}
          onChange={e => setPlate(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && load(1)}
          className="app-input rounded-lg px-3 py-1.5 text-sm w-40"
        />
        <button onClick={() => load(1)} className="app-btn-primary px-4 py-1.5 rounded-lg text-sm transition-colors">Search</button>
        <button onClick={() => exportCSV(rows)} disabled={rows.length === 0}
          className="app-btn-secondary px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">↓ CSV</button>
      </div>
      <div className="app-card rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="app-card-soft app-muted uppercase text-xs">
            <tr>
              {['Plate','Registry','Province','Direction','Confidence','Camera','Scene','Plate Img','Time'].map(h => (
                <th key={h} className="px-4 py-3 text-left">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={9} className="text-center py-8 text-gray-600">Loading...</td></tr>}
            {!loading && rows.length === 0 && <tr><td colSpan={9} className="text-center py-8 text-gray-600">No records</td></tr>}
            {rows.map(r => (
              <tr key={r.id} className="border-t border-gray-800 hover:bg-gray-800/40 transition-colors">
                <td className="px-4 py-2 font-mono text-yellow-300">{r.plate_number}</td>
                <td className="px-4 py-2">
                  {r.plate_status
                    ? <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${PLATE_STATUS[r.plate_status] || 'bg-gray-600 text-white'}`}>{r.plate_status}</span>
                    : <span className="text-xs app-muted">—</span>}
                </td>
                <td className="px-4 py-2 text-gray-300">{r.province ?? '-'}</td>
                <td className="px-4 py-2">
                  <span className={`px-2 py-0.5 rounded text-xs ${r.direction==='entry'?'bg-green-800 text-green-300':r.direction==='exit'?'bg-red-800 text-red-300':'bg-gray-700 text-gray-400'}`}>
                    {r.direction || 'unknown'}
                  </span>
                </td>
                <td className="px-4 py-2">{r.confidence}%</td>
                <td className="px-4 py-2 text-gray-400">{r.camera?.name ?? r.camera_id}</td>
                <td className="px-4 py-2">
                  {r.image_scene ? (
                    <a href={toImageUrl(r.image_scene)} target="_blank" rel="noreferrer" className="block w-20 h-12 rounded overflow-hidden border border-gray-700">
                      <img src={toImageUrl(r.image_scene)} alt="scene" className="w-full h-full object-cover" />
                    </a>
                  ) : <span className="text-xs app-muted">-</span>}
                </td>
                <td className="px-4 py-2">
                  {r.image_plate ? (
                    <a href={toImageUrl(r.image_plate)} target="_blank" rel="noreferrer" className="block w-20 h-12 rounded overflow-hidden border border-gray-700">
                      <img src={toImageUrl(r.image_plate)} alt="plate" className="w-full h-full object-cover" />
                    </a>
                  ) : <span className="text-xs app-muted">-</span>}
                </td>
                <td className="px-4 py-2 text-gray-500">{dayjs(r.captured_at).format('DD/MM/YY HH:mm:ss')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-between items-center text-sm app-muted">
        <span>Total: {total}</span>
        <div className="flex gap-2">
          <button disabled={page<=1} onClick={() => load(page-1)} className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Prev</button>
          <button disabled={page*limit>=total} onClick={() => load(page+1)} className="app-btn-secondary px-3 py-1 rounded disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
