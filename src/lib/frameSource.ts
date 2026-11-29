import type { AssetMap, ColorGradeConfig, CompiledDraw, PlaybackDirection, RenderBackgroundMode } from "../types";
import { DEFAULT_COLOR_GRADE } from "../types";

/** Error yang berasal dari kode draw() user (bukan dari encoder). Tidak perlu fallback. */
export class DrawError extends Error {
  constructor(frame: number, cause: unknown) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    super(frame >= 0 ? `Error di kode draw() pada frame ${frame}: ${msg}` : msg);
    this.name = "DrawError";
  }
}

export interface FrameSource {
  canvas: HTMLCanvasElement;
  /** Gambar frame ke-n ke canvas. */
  paint(frame: number): Promise<void>;
  dispose(): void;
}

export interface FrameSourceOptions {
  compiled: CompiledDraw;
  width: number;
  height: number;
  fps: number;
  duration: number;
  objectScale: number;
  assets: AssetMap;
  /** Mode latar belakang override (default mengikuti kode sumber). */
  backgroundMode?: RenderBackgroundMode;
  customBackgroundColor?: string;
  /** Kontrol kecepatan & arah playback (Normal / Reverse / Ping-Pong Seamless). */
  playbackSpeed?: number;
  playbackDirection?: PlaybackDirection;
  /** Filter warna & vignette cepat. */
  colorGrade?: ColorGradeConfig;
  /** Canvas tujuan; default membuat canvas baru (offscreen). */
  canvas?: HTMLCanvasElement;
}

/** Hitung waktu efektif (detik), nomor frame, dan progress (0..1) berdasarkan speed & direction. */
export function remapPlaybackFrame(
  frame: number,
  fps: number,
  totalFrames: number,
  duration: number,
  speed = 1,
  direction: PlaybackDirection = "normal"
): { time: number; effFrame: number; progress: number } {
  const s = Number.isFinite(speed) && speed > 0 ? speed : 1;
  if (direction === "normal" && s === 1) {
    return {
      time: frame / fps,
      effFrame: frame,
      progress: totalFrames > 0 ? frame / totalFrames : 0,
    };
  }

  if (direction === "reverse") {
    const revFrame = Math.max(0, totalFrames - 1 - frame);
    const effFrame = revFrame * s;
    return {
      time: (revFrame / fps) * s,
      effFrame,
      progress: totalFrames > 0 ? ((revFrame / totalFrames) * s) % 1 : 0,
    };
  }

  if (direction === "ping-pong") {
    const u = totalFrames > 1 ? frame / totalFrames : 0;
    const tri = u <= 0.5 ? u * 2 : (1 - u) * 2;
    const scaled = tri * s;
    return {
      time: scaled * duration,
      effFrame: scaled * Math.max(1, totalFrames - 1),
      progress: Math.min(0.9999, scaled),
    };
  }

  // Normal dengan speed != 1
  return {
    time: (frame / fps) * s,
    effFrame: frame * s,
    progress: totalFrames > 0 ? ((frame / totalFrames) * s) % 1 : 0,
  };
}

export function isColorGradeActive(cg?: ColorGradeConfig): boolean {
  if (!cg) return false;
  return (
    cg.brightness !== 100 ||
    cg.contrast !== 100 ||
    cg.saturate !== 100 ||
    cg.hueRotate % 360 !== 0 ||
    cg.vignette > 0
  );
}

function buildCssFilter(cg: ColorGradeConfig): string {
  const parts: string[] = [];
  if (cg.brightness !== 100) parts.push(`brightness(${cg.brightness}%)`);
  if (cg.contrast !== 100) parts.push(`contrast(${cg.contrast}%)`);
  if (cg.saturate !== 100) parts.push(`saturate(${cg.saturate}%)`);
  if (cg.hueRotate % 360 !== 0) parts.push(`hue-rotate(${cg.hueRotate}deg)`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

/**
 * Terapkan color grading (brightness/contrast/saturate/hue-rotate) dan vignette.
 * Dijalankan SEBELUM background destination-over agar Green/Blue Screen tetap murni.
 */
function applyColorGradePass(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cg: ColorGradeConfig | undefined,
  scratchCanvas: HTMLCanvasElement,
  origResetTransform: () => void,
  origClearRect: CanvasRenderingContext2D["clearRect"],
  origFillRect: CanvasRenderingContext2D["fillRect"],
  origDrawImage: (...args: unknown[]) => void
) {
  if (!cg || !isColorGradeActive(cg)) return;

  const filterStr = buildCssFilter(cg);
  if (filterStr !== "none") {
    if (scratchCanvas.width !== width || scratchCanvas.height !== height) {
      scratchCanvas.width = width;
      scratchCanvas.height = height;
    }
    const sctx = scratchCanvas.getContext("2d");
    if (sctx) {
      sctx.clearRect(0, 0, width, height);
      sctx.drawImage(ctx.canvas, 0, 0);

      origResetTransform();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
      origClearRect(0, 0, width, height);
      ctx.filter = filterStr;
      origDrawImage(scratchCanvas, 0, 0);
      ctx.filter = "none";
    }
  }

  if (cg.vignette > 0) {
    origResetTransform();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = "source-over";
    const cx = width / 2;
    const cy = height / 2;
    const maxR = Math.hypot(cx, cy);
    const innerR = maxR * (0.55 - (cg.vignette / 100) * 0.25);
    const alpha = Math.min(0.92, (cg.vignette / 100) * 0.88);
    const grad = ctx.createRadialGradient(cx, cy, Math.max(1, innerR), cx, cy, maxR);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.65, `rgba(0,0,0,${(alpha * 0.35).toFixed(3)})`);
    grad.addColorStop(1, `rgba(0,0,0,${alpha.toFixed(3)})`);
    ctx.fillStyle = grad;
    origFillRect(0, 0, width, height);
  }
}

export const BACKGROUND_FILL = "#0a0d14";

/** Ubah mode background menjadi warna fill CSS, atau null bila transparan/ikuti kode. */
export function resolveRenderBackground(
  mode: RenderBackgroundMode = "code",
  customColor = BACKGROUND_FILL
): string | null {
  switch (mode) {
    case "black":
      return "#000000";
    case "white":
      return "#ffffff";
    case "green":
      return "#00ff00";
    case "blue":
      return "#0000ff";
    case "custom":
      return customColor || BACKGROUND_FILL;
    case "transparent":
    case "code":
    default:
      return null;
  }
}

interface BgOverrideState {
  override: boolean;
  bgFill: string | null;
  width: number;
  height: number;
  foregroundDrawn: boolean;
  skippedCount: number;
  lastFullRect: { x: number; y: number; w: number; h: number } | null;
}

interface GradientTrack {
  hasOpaqueDark: boolean;
  hasNonDark: boolean;
}

/** Analisis warna CSS untuk mendeteksi warna hitam/gelap murni (vignette/letterbox). */
function parseDarkness(raw: string): { transparent: boolean; dark: boolean } {
  const s = raw.trim().toLowerCase();
  if (s === "transparent") return { transparent: true, dark: true };
  if (s === "black") return { transparent: false, dark: true };

  let r = -1;
  let g = -1;
  let b = -1;
  let a = 1;

  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
      if (hex.length === 4) a = parseInt(hex[3] + hex[3], 16) / 255;
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
      if (hex.length === 8) a = parseInt(hex.slice(6, 8), 16) / 255;
    }
  } else if (s.startsWith("rgb")) {
    const nums = s.match(/[\d.]+%?/g);
    if (nums && nums.length >= 3) {
      const ch = (v: string) => (v.endsWith("%") ? (parseFloat(v) / 100) * 255 : parseFloat(v));
      r = ch(nums[0]);
      g = ch(nums[1]);
      b = ch(nums[2]);
      if (nums.length >= 4) {
        a = nums[3].endsWith("%") ? parseFloat(nums[3]) / 100 : parseFloat(nums[3]);
      }
    }
  } else if (s.startsWith("hsl")) {
    const nums = s.match(/[\d.]+%?/g);
    if (nums && nums.length >= 3) {
      const l = parseFloat(nums[2]);
      if (nums.length >= 4) {
        a = nums[3].endsWith("%") ? parseFloat(nums[3]) / 100 : parseFloat(nums[3]);
      }
      if (a <= 0.02) return { transparent: true, dark: true };
      return { transparent: false, dark: l <= 16 };
    }
  }

  if (r < 0 || Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return { transparent: false, dark: false };
  }
  if (a <= 0.02) return { transparent: true, dark: true };
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  return { transparent: false, dark: lum <= 55 && chroma <= 50 };
}

const gradientMeta = new WeakMap<CanvasGradient, GradientTrack>();

function trackGradient(grad: CanvasGradient): CanvasGradient {
  const track: GradientTrack = { hasOpaqueDark: false, hasNonDark: false };
  gradientMeta.set(grad, track);
  const origAdd = grad.addColorStop.bind(grad);
  grad.addColorStop = (offset: number, color: string) => {
    const info = parseDarkness(color);
    if (!info.transparent) {
      if (info.dark) track.hasOpaqueDark = true;
      else track.hasNonDark = true;
    }
    return origAdd(offset, color);
  };
  return grad;
}

function isDarkOverlayStyle(style: CanvasRenderingContext2D["fillStyle"]): boolean {
  if (typeof style === "string") {
    const info = parseDarkness(style);
    return !info.transparent && info.dark;
  }
  if (typeof CanvasGradient !== "undefined" && style instanceof CanvasGradient) {
    const t = gradientMeta.get(style);
    return Boolean(t && t.hasOpaqueDark && !t.hasNonDark);
  }
  return false;
}

/**
 * Pasang pengaman di context: radius negatif pada arc/ellipse (sering muncul di kode AI
 * saat animasi menyusut), drawImage dengan gambar rusak tidak lagi melempar error,
 * dan smart background override agar mode Green Screen / Transparan / Custom
 * otomatis mengganti fillRect latar belakang penuh & vignette gelap bawaan kode AI.
 */
function hardenContext(ctx: CanvasRenderingContext2D) {
  const anyCtx = ctx as unknown as Record<string, unknown>;
  if (anyCtx.__hardened) return;
  anyCtx.__hardened = true;

  const markForeground = () => {
    const st = anyCtx.__bgState as BgOverrideState | undefined;
    if (st) st.foregroundDrawn = true;
  };

  /** Konversi persegi lokal (x, y, w, h) ke koordinat piksel kanvas memakai matrix transform aktif. */
  const toCanvasBounds = (x: number, y: number, w: number, h: number) => {
    const m = ctx.getTransform();
    const pts = [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of pts) {
      const tx = m.a * px + m.c * py + m.e;
      const ty = m.b * px + m.d * py + m.f;
      if (tx < minX) minX = tx;
      if (ty < minY) minY = ty;
      if (tx > maxX) maxX = tx;
      if (ty > maxY) maxY = ty;
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  const isFullCanvasRect = (st: BgOverrideState, x: number, y: number, w: number, h: number) => {
    const b = toCanvasBounds(x, y, w, h);
    return (
      b.x <= st.width * 0.06 &&
      b.y <= st.height * 0.06 &&
      b.x + b.w >= st.width * 0.94 &&
      b.y + b.h >= st.height * 0.94
    );
  };

  const isEdgeVignetteOrBar = (st: BgOverrideState, x: number, y: number, w: number, h: number) => {
    const b = toCanvasBounds(x, y, w, h);
    const fullW = b.x <= st.width * 0.06 && b.x + b.w >= st.width * 0.94;
    const fullH = b.y <= st.height * 0.06 && b.y + b.h >= st.height * 0.94;
    const topBand = b.y <= st.height * 0.06 && b.h <= st.height * 0.55;
    const bottomBand = b.y + b.h >= st.height * 0.94 && b.h <= st.height * 0.55;
    const leftBand = b.x <= st.width * 0.06 && b.w <= st.width * 0.45;
    const rightBand = b.x + b.w >= st.width * 0.94 && b.w <= st.width * 0.45;
    return (fullW && (fullH || topBand || bottomBand)) || (fullH && (leftBand || rightBand));
  };

  const origSave = ctx.save.bind(ctx);
  const origRestore = ctx.restore.bind(ctx);
  anyCtx.__origSave = origSave;
  anyCtx.__origRestore = origRestore;
  anyCtx.__userSaveDepth = 0;

  ctx.save = () => {
    if (anyCtx.__trackingSaves) {
      anyCtx.__userSaveDepth = ((anyCtx.__userSaveDepth as number) || 0) + 1;
    }
    origSave();
  };

  ctx.restore = () => {
    if (anyCtx.__trackingSaves) {
      const d = (anyCtx.__userSaveDepth as number) || 0;
      if (d <= 0) return; // Cegah kode AI merusak save() milik engine kita
      anyCtx.__userSaveDepth = d - 1;
    }
    origRestore();
  };

  const origCreateLin = ctx.createLinearGradient.bind(ctx);
  ctx.createLinearGradient = (x0, y0, x1, y1) => trackGradient(origCreateLin(x0, y0, x1, y1));

  const origCreateRad = ctx.createRadialGradient.bind(ctx);
  ctx.createRadialGradient = (x0, y0, r0, x1, y1, r1) => trackGradient(origCreateRad(x0, y0, r0, x1, y1, r1));

  const origBeginPath = ctx.beginPath.bind(ctx);
  ctx.beginPath = () => {
    const st = anyCtx.__bgState as BgOverrideState | undefined;
    if (st) st.lastFullRect = null;
    origBeginPath();
  };

  const origRect = ctx.rect.bind(ctx);
  ctx.rect = (x: number, y: number, w: number, h: number) => {
    const st = anyCtx.__bgState as BgOverrideState | undefined;
    if (st && st.override && isEdgeVignetteOrBar(st, x, y, w, h)) {
      st.lastFullRect = { x, y, w, h };
    } else if (st) {
      st.lastFullRect = null;
    }
    origRect(x, y, w, h);
  };

  const origFillRect = ctx.fillRect.bind(ctx);
  const origClearRect = ctx.clearRect.bind(ctx);
  anyCtx.__origFillRect = origFillRect;
  anyCtx.__origClearRect = origClearRect;

  ctx.fillRect = (x: number, y: number, w: number, h: number) => {
    const st = anyCtx.__bgState as BgOverrideState | undefined;
    if (st && st.override) {
      const comp = ctx.globalCompositeOperation;
      // 1) Latar belakang penuh di awal frame sebelum objek utama digambar
      if (!st.foregroundDrawn && st.skippedCount < 2 && comp === "source-over" && isFullCanvasRect(st, x, y, w, h)) {
        st.skippedCount += 1;
        return;
      }
      // 2) Vignette gelap / bar letterbox hitam di tepi atau penuh layar setelah objek digambar
      if (
        (comp === "source-over" || comp === "multiply" || comp === "darken") &&
        isEdgeVignetteOrBar(st, x, y, w, h) &&
        isDarkOverlayStyle(ctx.fillStyle)
      ) {
        return;
      }
    }
    markForeground();
    origFillRect(x, y, w, h);
  };

  ctx.clearRect = (x: number, y: number, w: number, h: number) => {
    origClearRect(x, y, w, h);
  };

  const origFill = ctx.fill.bind(ctx) as (...args: unknown[]) => void;
  (ctx as unknown as { fill: (...args: unknown[]) => void }).fill = (...args: unknown[]) => {
    const st = anyCtx.__bgState as BgOverrideState | undefined;
    if (st && st.override && st.lastFullRect && ctx.globalCompositeOperation === "source-over") {
      const r = st.lastFullRect;
      st.lastFullRect = null;
      if ((!st.foregroundDrawn && isFullCanvasRect(st, r.x, r.y, r.w, r.h)) || isDarkOverlayStyle(ctx.fillStyle)) {
        return;
      }
    }
    markForeground();
    origFill(...args);
  };

  const origStroke = ctx.stroke.bind(ctx) as (...args: unknown[]) => void;
  (ctx as unknown as { stroke: (...args: unknown[]) => void }).stroke = (...args: unknown[]) => {
    markForeground();
    origStroke(...args);
  };

  const origStrokeRect = ctx.strokeRect.bind(ctx);
  ctx.strokeRect = (x: number, y: number, w: number, h: number) => {
    markForeground();
    origStrokeRect(x, y, w, h);
  };

  const origFillText = ctx.fillText.bind(ctx);
  ctx.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
    markForeground();
    if (maxWidth !== undefined) origFillText(text, x, y, maxWidth);
    else origFillText(text, x, y);
  };

  const origStrokeText = ctx.strokeText.bind(ctx);
  ctx.strokeText = (text: string, x: number, y: number, maxWidth?: number) => {
    markForeground();
    if (maxWidth !== undefined) origStrokeText(text, x, y, maxWidth);
    else origStrokeText(text, x, y);
  };

  const arc = ctx.arc.bind(ctx);
  ctx.arc = (x, y, r, s, e, ccw) => arc(x, y, Math.max(0, r || 0), s, e, ccw);

  const ellipse = ctx.ellipse.bind(ctx);
  ctx.ellipse = (x, y, rx, ry, rot, s, e, ccw) =>
    ellipse(x, y, Math.max(0, rx || 0), Math.max(0, ry || 0), rot, s, e, ccw);

  const drawImage = ctx.drawImage.bind(ctx) as (...args: unknown[]) => void;
  anyCtx.__origDrawImage = drawImage;
  (ctx as unknown as { drawImage: (...args: unknown[]) => void }).drawImage = (...args: unknown[]) => {
    const img = args[0] as HTMLImageElement | undefined;
    if (!img) return;
    if (img instanceof HTMLImageElement && (!img.complete || img.naturalWidth === 0)) return;
    markForeground();
    try {
      drawImage(...args);
    } catch {
      // Abaikan gambar yang tidak bisa digambar.
    }
  };

  // Lindungi efek Zoom (Global Transform) dari kode AI yang nakal (setTransform / resetTransform)
  const origResetTransform = ctx.resetTransform.bind(ctx);
  const origSetTransform = ctx.setTransform.bind(ctx);
  anyCtx.__origResetTransform = origResetTransform;

  ctx.resetTransform = () => {
    origResetTransform();
    if (anyCtx.__baseTransform) origSetTransform(anyCtx.__baseTransform as DOMMatrix2DInit);
  };

  anyCtx.setTransform = (...args: any[]) => {
    origResetTransform();
    if (anyCtx.__baseTransform) origSetTransform(anyCtx.__baseTransform as DOMMatrix2DInit);
    
    if (args.length === 6) {
      ctx.transform(args[0], args[1], args[2], args[3], args[4], args[5]);
    } else if (args.length === 1 && args[0]) {
      const m = args[0] as DOMMatrix2DInit;
      ctx.transform(m.a ?? 1, m.b ?? 0, m.c ?? 0, m.d ?? 1, m.e ?? 0, m.f ?? 0);
    }
  };

  if (typeof anyCtx.reset === "function") {
    const origReset = anyCtx.reset.bind(ctx);
    anyCtx.reset = () => {
      origReset();
      if (anyCtx.__baseTransform) origSetTransform(anyCtx.__baseTransform as DOMMatrix2DInit);
    };
  }
}

/**
 * Kembalikan state context ke default sebelum tiap frame (kode AI sering lupa restore()).
 * Hanya dipanggil SEBELUM menggambar: ctx.reset() ikut menghapus isi canvas.
 */
export function resetContext(ctx: CanvasRenderingContext2D) {
  const resettable = ctx as CanvasRenderingContext2D & { reset?: () => void };
  if (typeof resettable.reset === "function") {
    resettable.reset();
    return;
  }
  // Browser lama: buang save() yang tidak di-restore lalu set ulang state penting.
  for (let i = 0; i < 64; i++) ctx.restore();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 1;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.setLineDash([]);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
  ctx.font = "10px sans-serif";
  ctx.beginPath();
}

function applyZoom(ctx: CanvasRenderingContext2D, width: number, height: number, scale: number) {
  if (scale === 1) return;
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  ctx.translate(-width / 2, -height / 2);
}

/** Gambar satu frame mode Canvas ke ctx (dipakai juga oleh preview). */
export function paintCanvasFrame(
  ctx: CanvasRenderingContext2D,
  fn: (ctx: CanvasRenderingContext2D, time: number, w: number, h: number, assets: AssetMap) => void,
  frame: number,
  fps: number,
  width: number,
  height: number,
  objectScale: number,
  assets: AssetMap,
  backgroundFill: string | null = null,
  overrideBackground = false,
  timeOverride?: number,
  colorGrade?: ColorGradeConfig,
  scratchCanvas?: HTMLCanvasElement
) {
  hardenContext(ctx);
  const anyCtx = ctx as unknown as Record<string, unknown>;
  const origFillRect = (anyCtx.__origFillRect as CanvasRenderingContext2D["fillRect"]) ?? ctx.fillRect.bind(ctx);
  const origClearRect = (anyCtx.__origClearRect as CanvasRenderingContext2D["clearRect"]) ?? ctx.clearRect.bind(ctx);
  const origSave = (anyCtx.__origSave as CanvasRenderingContext2D["save"]) ?? ctx.save.bind(ctx);
  const origRestore = (anyCtx.__origRestore as CanvasRenderingContext2D["restore"]) ?? ctx.restore.bind(ctx);
  const origResetTransform =
    (anyCtx.__origResetTransform as CanvasRenderingContext2D["resetTransform"]) ?? ctx.resetTransform.bind(ctx);
  const origDrawImage =
    (anyCtx.__origDrawImage as (...args: unknown[]) => void) ??
    (ctx.drawImage.bind(ctx) as (...args: unknown[]) => void);

  anyCtx.__bgState = null;
  anyCtx.__trackingSaves = false;
  anyCtx.__userSaveDepth = 0;
  anyCtx.__baseTransform = null; // Lepas kuncian sebelum reset
  resetContext(ctx);
  origClearRect(0, 0, width, height);

  // Simpan state bersih (tanpa clip / transform) agar background destination-over selalu penuh 100%
  origSave();
  applyZoom(ctx, width, height, objectScale);
  anyCtx.__baseTransform = ctx.getTransform(); // Kunci transform zoom agar kebal reset AI

  anyCtx.__bgState = {
    override: overrideBackground,
    bgFill: backgroundFill,
    width,
    height,
    foregroundDrawn: false,
    skippedCount: 0,
    lastFullRect: null,
  } satisfies BgOverrideState;
  anyCtx.__trackingSaves = true;

  try {
    fn(ctx, timeOverride !== undefined ? timeOverride : frame / fps, width, height, assets);
  } catch (err) {
    throw new DrawError(frame, err);
  } finally {
    anyCtx.__trackingSaves = false;
    anyCtx.__bgState = null;
    // Tutup semua save() yang lupa di-restore oleh kode AI agar clip() tidak menghalangi background
    let depth = (anyCtx.__userSaveDepth as number) || 0;
    while (depth > 0) {
      origRestore();
      depth -= 1;
    }
    anyCtx.__userSaveDepth = 0;
    origRestore(); // Kembali ke state bersih sebelum zoom/clip
  }

  // Terapkan Color Grading & Vignette SEBELUM background destination-over agar Green/Blue Screen tetap murni
  if (colorGrade && isColorGradeActive(colorGrade) && scratchCanvas) {
    anyCtx.__baseTransform = null;
    applyColorGradePass(
      ctx,
      width,
      height,
      colorGrade,
      scratchCanvas,
      origResetTransform,
      origClearRect,
      origFillRect,
      origDrawImage
    );
  }

  // Gambar warna background DI BELAKANG hasil animasi (destination-over) agar efek
  // destination-in / destination-out / alpha fade di tepi layar tetap memudar mulus ke warna pilihan.
  if (backgroundFill) {
    anyCtx.__baseTransform = null;
    origResetTransform();
    ctx.globalAlpha = 1;
    ctx.filter = "none";
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = backgroundFill;
    origFillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
  }
}

/** Hapus elemen <rect> latar belakang penuh di awal SVG saat background override aktif. */
function stripSvgFullBackground(svg: SVGSVGElement, width: number, height: number) {
  svg.style.background = "";
  svg.style.backgroundColor = "";

  const metaTags = new Set(["defs", "style", "title", "desc", "metadata"]);
  let checked = 0;
  for (const child of Array.from(svg.children)) {
    const tag = child.tagName.toLowerCase();
    if (metaTags.has(tag)) continue;
    checked += 1;
    if (tag === "rect") {
      const wAttr = (child.getAttribute("width") || "").trim();
      const hAttr = (child.getAttribute("height") || "").trim();
      const xNum = Number.parseFloat(child.getAttribute("x") || "0") || 0;
      const yNum = Number.parseFloat(child.getAttribute("y") || "0") || 0;
      const fullW = wAttr === "100%" || (Number.parseFloat(wAttr) || 0) >= width * 0.94;
      const fullH = hAttr === "100%" || (Number.parseFloat(hAttr) || 0) >= height * 0.94;
      if (fullW && fullH && xNum <= width * 0.06 && yNum <= height * 0.06) {
        child.remove();
        if (checked < 2) continue;
      }
    }
    break;
  }
}

function createHiddenSvg(width: number, height: number) {
  const holder = document.createElement("div");
  holder.setAttribute("aria-hidden", "true");
  holder.style.cssText =
    "position:fixed;left:-200000px;top:0;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none;";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as SVGSVGElement;
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  holder.appendChild(svg);
  document.body.appendChild(holder);
  return { svg, dispose: () => holder.remove() };
}

function svgToImage(svg: SVGSVGElement): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const svgString = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([svgString], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(
        new DrawError(
          -1,
          "SVG hasil draw() tidak valid sehingga tidak bisa dijadikan frame (cek tag yang tidak ditutup atau karakter & / < di teks)."
        )
      );
    };
    img.src = url;
  });
}

export function createFrameSource(opts: FrameSourceOptions): FrameSource {
  const {
    compiled,
    width,
    height,
    fps,
    duration,
    objectScale,
    assets,
    backgroundMode = "code",
    customBackgroundColor,
    playbackSpeed = 1,
    playbackDirection = "normal",
    colorGrade = DEFAULT_COLOR_GRADE,
  } = opts;
  const bgFill = resolveRenderBackground(backgroundMode, customBackgroundColor);
  const overrideBackground = backgroundMode !== "code";
  const canvas = opts.canvas ?? document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context tidak tersedia di browser ini.");
  const totalFrames = Math.max(1, Math.round(fps * duration));
  const scratchCanvas = document.createElement("canvas");

  if (compiled.mode === "canvas") {
    const fn = compiled.fn;
    return {
      canvas,
      async paint(frame) {
        const mapped = remapPlaybackFrame(frame, fps, totalFrames, duration, playbackSpeed, playbackDirection);
        paintCanvasFrame(
          ctx,
          fn,
          frame,
          fps,
          width,
          height,
          objectScale,
          assets,
          bgFill,
          overrideBackground,
          mapped.time,
          colorGrade,
          scratchCanvas
        );
      },
      dispose() {
        scratchCanvas.width = 0;
        scratchCanvas.height = 0;
      },
    };
  }

  const fn = compiled.fn;
  const { svg, dispose } = createHiddenSvg(width, height);
  return {
    canvas,
    async paint(frame) {
      const mapped = remapPlaybackFrame(frame, fps, totalFrames, duration, playbackSpeed, playbackDirection);
      try {
        fn(svg, width, height, Math.round(mapped.effFrame), mapped.progress);
      } catch (err) {
        throw new DrawError(frame, err);
      }
      if (overrideBackground) {
        stripSvgFullBackground(svg, width, height);
      }
      const img = await svgToImage(svg);
      const anyCtx = ctx as unknown as Record<string, unknown>;
      anyCtx.__baseTransform = null;
      resetContext(ctx);
      ctx.clearRect(0, 0, width, height);
      applyZoom(ctx, width, height, objectScale);
      anyCtx.__baseTransform = ctx.getTransform();
      ctx.drawImage(img, 0, 0, width, height);

      if (isColorGradeActive(colorGrade)) {
        anyCtx.__baseTransform = null;
        applyColorGradePass(
          ctx,
          width,
          height,
          colorGrade,
          scratchCanvas,
          ctx.resetTransform.bind(ctx),
          ctx.clearRect.bind(ctx),
          ctx.fillRect.bind(ctx),
          ctx.drawImage.bind(ctx) as (...args: unknown[]) => void
        );
      }

      if (bgFill) {
        anyCtx.__baseTransform = null;
        ctx.resetTransform();
        ctx.globalAlpha = 1;
        ctx.filter = "none";
        ctx.shadowBlur = 0;
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = bgFill;
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = "source-over";
      }
    },
    dispose() {
      dispose();
      scratchCanvas.width = 0;
      scratchCanvas.height = 0;
    },
  };
}
