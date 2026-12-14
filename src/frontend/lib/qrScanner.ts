import jsQR from 'jsqr';

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

export function isInternalPreviewHost(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname || '';
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(host) || /^ais-(?:dev|pre)/i.test(host);
}

export function extractUniversalQrToken(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, 'https://visioncampus.app');
      const gp = parsed.searchParams.get('gatepass');
      if (gp && gp.trim()) return gp.trim();
      const er = parsed.searchParams.get('event_reg');
      if (er && er.trim()) return er.trim();
      const ec = parsed.searchParams.get('event_checkin');
      if (ec && ec.trim()) return ec.trim();
    } catch {
      // fall through
    }
  }
  const paramMatch = trimmed.match(/[?&](?:gatepass|event_reg|event_checkin)=([^&#\s]+)/i);
  if (paramMatch?.[1]) {
    try {
      return decodeURIComponent(paramMatch[1]).trim();
    } catch {
      return paramMatch[1].trim();
    }
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        token?: string;
        idCard?: string;
        regCode?: string;
        secret?: string;
      };
      if (parsed.token) return String(parsed.token).trim();
      if (parsed.idCard) return String(parsed.idCard).trim();
      if (parsed.regCode) return String(parsed.regCode).trim();
      if (parsed.secret) return String(parsed.secret).trim();
    } catch {
      // keep raw
    }
  }
  const lineTokenMatch = trimmed.match(/(?:^|\n)\s*(?:Token|Code|Reg):\s*([^\s\r\n]+)/i);
  if (lineTokenMatch?.[1]) return lineTokenMatch[1].trim();
  const vcTokenMatch = trimmed.match(/\b(VC-(?:GP|EXT|REG|EVT)-[A-Z0-9-]+)\b/i);
  if (vcTokenMatch?.[1]) return vcTokenMatch[1].trim();
  return trimmed;
}

function getNativeBarcodeDetector(): BarcodeDetectorLike | null {
  if (typeof window === 'undefined') return null;
  const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike }).BarcodeDetector;
  if (!Detector) return null;
  try {
    return new Detector({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

export async function decodeQrFromVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): Promise<string | null> {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }

  const maxDim = 800;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const targetW = Math.max(1, Math.round(video.videoWidth * scale));
  const targetH = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(video, 0, 0, targetW, targetH);

  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (decoded?.data) return decoded.data;

  const detector = getNativeBarcodeDetector();
  if (detector) {
    try {
      const matches = await detector.detect(canvas);
      const raw = matches.find((m) => m.rawValue)?.rawValue;
      if (raw) return raw;
    } catch {
      // ignore detector fallback errors
    }
  }

  return null;
}

export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unable to load image'));
    el.src = dataUrl;
  });

  const maxSourceDim = Math.max(img.width, img.height);
  const candidateMaxDims = Array.from(
    new Set([maxSourceDim <= 1400 ? maxSourceDim : 1400, 960, 600])
  ).filter((d) => d > 0);

  const detector = getNativeBarcodeDetector();
  const canvas = document.createElement('canvas');

  for (const maxDim of candidateMaxDims) {
    const scale = Math.min(1, maxDim / Math.max(1, maxSourceDim));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (decoded?.data) return decoded.data;

    if (detector) {
      try {
        const matches = await detector.detect(canvas);
        const raw = matches.find((m) => m.rawValue)?.rawValue;
        if (raw) return raw;
      } catch {
        // continue to next scale
      }
    }
  }

  return null;
}
