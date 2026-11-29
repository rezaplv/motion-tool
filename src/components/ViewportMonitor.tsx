import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Expand,
  Gauge,
  Grid2X2,
  Pause,
  Play,
  RotateCcw,
  Scan,
  SquareTerminal,
  Tv,
} from "lucide-react";
import type { AssetMap, ColorGradeConfig, EngineMode, PlaybackDirection, RenderBackgroundMode } from "../types";
import { compileForMode } from "../lib/compile";
import { createFrameSource, type FrameSource } from "../lib/frameSource";
import { fitDimensions } from "../lib/dimensions";
import { usePersistentState } from "../lib/usePersistentState";

type GuideOverlayMode = "off" | "thirds" | "safe" | "social916";

const GUIDE_ORDER: GuideOverlayMode[] = ["off", "thirds", "safe", "social916"];
const GUIDE_LABELS: Record<GuideOverlayMode, string> = {
  off: "Guide Off",
  thirds: "Rule of 3rds",
  safe: "Safe Area",
  social916: "Reels/TikTok",
};

interface ViewportMonitorProps {
  mode: EngineMode;
  code: string;
  width: number;
  height: number;
  fps: number;
  duration: number;
  objectScale: number;
  backgroundMode?: RenderBackgroundMode;
  customBackgroundColor?: string;
  playbackSpeed?: number;
  playbackDirection?: PlaybackDirection;
  colorGrade?: ColorGradeConfig;
  assets: AssetMap | null;
  adaptivePreview: boolean;
  onToggleAdaptive: () => void;
  showTerminal: boolean;
  onToggleTerminal: () => void;
  posterTime: number;
  onDownloadCover: () => void;
  /** Dipanggil saat error runtime terjadi di preview (sekali per kode). */
  onRuntimeError: (message: string) => void;
  /** Saat render berjalan, preview dijeda untuk menghemat GPU/CPU. */
  suspended: boolean;
  isRendering?: boolean;
  renderProgress?: number;
  renderEtaSeconds?: number | null;
  onCancelRender?: () => void;
}

function formatTime(t: number) {
  return `${t.toFixed(2)}s`;
}

export function ViewportMonitor(props: ViewportMonitorProps) {
  const {
    mode,
    code,
    width,
    height,
    fps,
    duration,
    objectScale,
    backgroundMode = "code",
    customBackgroundColor,
    playbackSpeed = 1,
    playbackDirection = "normal",
    colorGrade,
    assets,
    adaptivePreview,
    suspended,
    isRendering,
    renderProgress = 0,
    renderEtaSeconds = null,
    onCancelRender,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [showCheckerboard, setShowCheckerboard] = usePersistentState<boolean>("viewportCheckerboard", true, (v): v is boolean => typeof v === "boolean");
  const [screenFit, setScreenFit] = usePersistentState<"contain" | "cover">("viewportScreenFit", "contain", (v): v is "contain" | "cover" => v === "contain" || v === "cover");
  const [guideMode, setGuideMode] = usePersistentState<GuideOverlayMode>(
    "viewportGuideMode",
    "off",
    (v): v is GuideOverlayMode => v === "off" || v === "thirds" || v === "safe" || v === "social916"
  );

  const cycleGuideMode = () => {
    setGuideMode((cur) => GUIDE_ORDER[(GUIDE_ORDER.indexOf(cur) + 1) % GUIDE_ORDER.length]);
  };

  const timeRef = useRef(0); // detik
  const onErrorRef = useRef(props.onRuntimeError);
  onErrorRef.current = props.onRuntimeError;

  // Ukuran area tampil (piksel fisik layar). Dipakai agar preview setajam layar, termasuk di layar penuh.
  const [box, setBox] = useState({ w: 960, h: 540 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const dpr = window.devicePixelRatio || 1;
      const r = el.getBoundingClientRect();
      // Dibulatkan ke kelipatan 128 agar tidak kompilasi ulang setiap perubahan 1 piksel.
      const q = (n: number) => Math.max(256, Math.ceil((n * dpr) / 128) * 128);
      setBox((prev) => {
        const next = { w: q(r.width), h: q(r.height) };
        return prev.w === next.w && prev.h === next.h ? prev : next;
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const onFs = () => {
      setIsFullscreen(document.fullscreenElement === el);
      measure();
    };
    document.addEventListener("fullscreenchange", onFs);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Preview Optimal: resolusi preview = ukuran layar yang terlihat (tidak pernah melebihi output).
  // Preview 1:1: selalu resolusi output penuh (paling tajam, paling berat).
  const preview = adaptivePreview ? fitDimensions(width, height, box.w, box.h) : { width, height };

  // Instance kode baru tiap kali kode / ukuran preview berubah (state kode AI tidak bocor antar ukuran).
  const { compiled, error: compileError } = useMemo(
    () => compileForMode(mode, code),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, code, preview.width, preview.height]
  );

  useEffect(() => setRuntimeError(null), [mode, code]);

  const totalFrames = Math.max(1, Math.round(fps * duration));

  const updateTimeUi = useCallback(
    (t: number) => {
      const curFrame = Math.min(totalFrames - 1, Math.max(0, Math.floor(t * fps)));
      if (timeLabelRef.current) {
        timeLabelRef.current.textContent = `F ${curFrame + 1}/${totalFrames} • ${formatTime(t)} / ${duration}s`;
      }
      if (progressRef.current) progressRef.current.style.width = `${Math.min(100, (t / duration) * 100)}%`;
    },
    [duration, fps, totalFrames]
  );

  const sourceRef = useRef<FrameSource | null>(null);
  const busyRef = useRef(false);
  const pendingSeek = useRef<number | null>(null);

  // Frame source untuk preview, dibuat ulang saat kode/ukuran/asset berubah.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !compiled || !assets) return;
    let source: FrameSource;
    try {
      source = createFrameSource({
        compiled,
        width: preview.width,
        height: preview.height,
        fps,
        duration,
        objectScale,
        backgroundMode,
        customBackgroundColor,
        playbackSpeed,
        playbackDirection,
        colorGrade,
        assets,
        canvas,
      });
    } catch (err) {
      setRuntimeError(err instanceof Error ? err.message : String(err));
      return;
    }
    sourceRef.current = source;
    
    // Paksa render ulang (repaint) frame saat ini supaya efek zoom / warna / speed langsung terlihat meski video di-pause
    if (!busyRef.current) {
      source.paint(Math.min(Math.max(1, Math.round(fps * duration)) - 1, Math.floor(timeRef.current * fps))).catch(() => {});
    }

    return () => {
      source.dispose();
      if (sourceRef.current === source) sourceRef.current = null;
    };
  }, [compiled, preview.width, preview.height, fps, duration, objectScale, backgroundMode, customBackgroundColor, playbackSpeed, playbackDirection, colorGrade, assets]);

  const paintAt = useCallback(
    async (t: number) => {
      const source = sourceRef.current;
      if (!source || busyRef.current) return;
      busyRef.current = true;
      try {
        const totalFrames = Math.max(1, Math.round(fps * duration));
        await source.paint(Math.min(totalFrames - 1, Math.floor(t * fps)));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setRuntimeError(msg);
        setIsPlaying(false);
        onErrorRef.current(msg);
      } finally {
        busyRef.current = false;
      }
    },
    [fps, duration]
  );

  // Loop animasi preview.
  useEffect(() => {
    if (!compiled || !assets || runtimeError) return;
    let raf = 0;
    let last: number | null = null;
    let stopped = false;

    const tick = (now: number) => {
      if (stopped) return;
      const dt = last === null ? 0 : (now - last) / 1000;
      last = now;

      if (pendingSeek.current !== null) {
        timeRef.current = pendingSeek.current;
        pendingSeek.current = null;
        void paintAt(timeRef.current);
      } else if (isPlaying && !suspended && !document.hidden) {
        timeRef.current = (timeRef.current + Math.min(dt, 0.1)) % duration;
        void paintAt(timeRef.current);
      }
      updateTimeUi(timeRef.current);
      raf = requestAnimationFrame(tick);
    };

    // Gambar frame saat ini segera (juga saat dijeda).
    void paintAt(timeRef.current);
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [compiled, assets, isPlaying, suspended, duration, paintAt, updateTimeUi, runtimeError]);

  const stepFrame = useCallback(
    (delta: number) => {
      setIsPlaying(false);
      const curFrame = Math.min(totalFrames - 1, Math.max(0, Math.floor(timeRef.current * fps)));
      const nextFrame = (curFrame + delta + totalFrames) % totalFrames;
      const nextTime = (nextFrame + 0.01) / fps;
      timeRef.current = nextTime;
      pendingSeek.current = nextTime;
      updateTimeUi(nextTime);
    },
    [fps, totalFrames, updateTimeUi]
  );

  // Pintasan keyboard: panah kiri/kanan untuk step 1 frame saat tidak mengetik di input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (suspended || compileError || runtimeError) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepFrame(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepFrame, suspended, compileError, runtimeError]);

  function seekFromEvent(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    pendingSeek.current = ratio * duration * 0.9999;
  }

  function restart() {
    setRuntimeError(null);
    pendingSeek.current = 0;
    timeRef.current = 0;
    setIsPlaying(true);
  }

  function toggleFullscreen() {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }

  const error = compileError || runtimeError;

  return (
    <section className="rounded-2xl border border-white/10 bg-[#0b0f19] overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/5">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <h2 className="text-[11px] font-black uppercase tracking-wider text-cyan-300">Live Viewport Monitor</h2>
          <span className="text-[9px] font-mono text-zinc-500">
            {width}x{height} • {fps} FPS
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <ToolbarButton
            onClick={props.onToggleAdaptive}
            tone="emerald"
            active
            title={
              adaptivePreview
                ? "Preview mengikuti ukuran layar (tajam & ringan, export tetap resolusi penuh). Klik untuk preview 1:1 resolusi output."
                : "Preview memakai resolusi output penuh (paling berat). Klik untuk mode optimal."
            }
          >
            <Gauge className="w-3 h-3" />
            {adaptivePreview ? "Preview Optimal" : "Preview 1:1"}
          </ToolbarButton>
          <ToolbarButton onClick={props.onToggleTerminal} tone="amber" active={props.showTerminal} title="Tampilkan/sembunyikan Terminal untuk tempel kode AI">
            <SquareTerminal className="w-3 h-3" />
            Terminal
          </ToolbarButton>
          <ToolbarButton onClick={props.onDownloadCover} tone="amber" active title="Download cover di detik yang dipilih (atur di tab Cover)">
            <Camera className="w-3 h-3" />
            Cover ({props.posterTime.toFixed(1)}s)
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setScreenFit((v) => (v === "contain" ? "cover" : "contain"))}
            tone={screenFit === "cover" ? "cyan" : undefined}
            active={screenFit === "cover"}
            title={
              screenFit === "cover"
                ? "Mode Penuh Layar (Cover): Mengisi seluruh layar monitor tanpa bar atas-bawah. Klik untuk mode Fit proporsional."
                : "Mode Fit Proporsional: Menjaga rasio video asli. Klik untuk Penuh Layar (Cover)."
            }
          >
            <Tv className="w-3 h-3" />
            {screenFit === "cover" ? "Penuh Layar" : "Fit Layar"}
          </ToolbarButton>
          <ToolbarButton
            onClick={cycleGuideMode}
            tone={guideMode !== "off" ? "cyan" : undefined}
            active={guideMode !== "off"}
            title="Overlay garis bantu preview (tidak ikut ter-render ke video): Rule of Thirds, Safe Area 90%/80%, dan TikTok/Reels 9:16 Safe Zone"
          >
            <Scan className="w-3 h-3" />
            {GUIDE_LABELS[guideMode]}
          </ToolbarButton>
          <ToolbarButton
            onClick={() => setShowCheckerboard((v) => !v)}
            tone={showCheckerboard ? "amber" : undefined}
            active={showCheckerboard}
            title="Toggle latar belakang kotak-kotak catur (checkerboard) untuk mendeteksi transparansi"
          >
            <Grid2X2 className="w-3 h-3" />
            {showCheckerboard ? "Transparan On" : "Transparan"}
          </ToolbarButton>
          <ToolbarButton onClick={restart} title="Putar ulang dari awal">
            Reset
          </ToolbarButton>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5"
            aria-label="Layar penuh"
            title="Layar penuh"
          >
            <Expand className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      <div className="p-3">
        <div
          ref={containerRef}
          className={`relative w-full flex items-center justify-center overflow-hidden ${
            isFullscreen
              ? "h-full !bg-black"
              : showCheckerboard || backgroundMode === "transparent"
              ? "bg-checkerboard aspect-video rounded-xl border border-white/5"
              : "bg-black aspect-video rounded-xl border border-white/5"
          }`}
        >
          <canvas
            ref={canvasRef}
            width={preview.width}
            height={preview.height}
            className={`block w-full h-full ${screenFit === "cover" ? "object-cover" : "object-contain"}`}
            aria-label="Preview animasi"
          />
          {guideMode !== "off" && !isRendering && !error && (
            <ViewportGuidesOverlay mode={guideMode} />
          )}
          {isFullscreen && (
            <div className="absolute top-3 right-3 flex gap-2">
              <button
                type="button"
                onClick={() => setScreenFit((v) => (v === "contain" ? "cover" : "contain"))}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-bold uppercase transition-all ${
                  screenFit === "cover"
                    ? "bg-cyan-600/90 hover:bg-cyan-500 border-cyan-400 text-white shadow-lg shadow-cyan-900/50"
                    : "bg-black/60 hover:bg-black/80 border-white/20 text-white"
                }`}
                title="Ganti mode: Fit (Rasio Asli dengan bar) atau Cover (Penuh Layar tanpa bar atas/bawah)"
              >
                <Tv className="w-3.5 h-3.5" />
                {screenFit === "cover" ? "Penuh Layar (Cover)" : "Fit Rasio"}
              </button>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/60 hover:bg-black/80 border border-white/20 text-white text-[11px] font-bold uppercase"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {isPlaying ? "Pause" : "Play"}
              </button>
              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label="Keluar layar penuh"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/60 hover:bg-black/80 border border-white/20 text-white text-[11px] font-bold uppercase"
              >
                <Expand className="w-3.5 h-3.5" />
                Keluar (Esc)
              </button>
            </div>
          )}
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/60 text-[9px] font-mono text-zinc-300 pointer-events-none">
            Preview {preview.width}x{preview.height}
            {preview.width < width ? ` • export ${width}x${height}` : " • full res"}
          </span>
          {(error || !assets || isRendering) && (
            <div className={`absolute inset-0 flex items-center justify-center p-6 ${isRendering ? "bg-black/85 backdrop-blur-[2px]" : "bg-black/70"} z-10`}>
              {error && !isRendering ? (
                <div className="max-w-lg p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-left">
                  <p className="text-[9px] font-black uppercase tracking-wider text-red-300">
                    {compileError ? "Syntax Error" : "Runtime Error (preview dihentikan)"}
                  </p>
                  <p className="text-[11px] text-red-100 font-mono mt-1 break-words">{error}</p>
                  {!compileError && (
                    <button
                      type="button"
                      onClick={restart}
                      className="mt-2 text-[9px] px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-bold uppercase"
                    >
                      Coba Lagi
                    </button>
                  )}
                </div>
              ) : isRendering ? (
                <div className="flex flex-col items-center gap-6 text-center max-w-sm">
                  <div className="relative w-20 h-20 flex items-center justify-center">
                    {/* Ring background */}
                    <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 100 100">
                      <circle cx="50" cy="50" r="40" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="8" />
                      {/* Ring progress */}
                      <circle
                        cx="50"
                        cy="50"
                        r="40"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="8"
                        strokeDasharray={251.2}
                        strokeDashoffset={251.2 - (251.2 * renderProgress) / 100}
                        strokeLinecap="round"
                        className="transition-all duration-300 ease-out"
                      />
                    </svg>
                    <span className="text-white text-sm font-black font-mono relative z-10">{renderProgress}%</span>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-center gap-2">
                      <h3 className="text-[#ef4444] text-xs font-black uppercase tracking-widest">
                        Turbo Render Aktif • {renderProgress}%
                      </h3>
                      {renderEtaSeconds !== null && (
                        <span className="px-2 py-0.5 rounded text-[8px] font-black tracking-widest bg-amber-500/20 text-amber-300 uppercase">
                          Estimasi Tersisa: {Math.ceil(renderEtaSeconds)} Detik
                        </span>
                      )}
                    </div>
                    
                    <p className="text-[9px] font-mono text-zinc-500 uppercase tracking-widest">
                      Merender {fps} FPS • {duration} Detik • {width}x{height}
                    </p>

                    {onCancelRender && (
                      <button
                        type="button"
                        onClick={onCancelRender}
                        className="mt-4 px-6 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 text-[10px] font-black uppercase tracking-widest transition-all"
                      >
                        Batal Render
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-[10px] text-zinc-400">Memuat asset...</p>
              )}
            </div>
          )}
          {suspended && !error && !isRendering && (
            <div className="absolute top-2 left-2 text-[9px] font-bold uppercase px-2 py-1 rounded bg-indigo-600/80 text-white">
              Preview dijeda selama render
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            disabled={!!error}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/30 border border-indigo-400/30 text-indigo-100 text-[10px] font-black uppercase disabled:opacity-40"
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {isPlaying ? "Pause" : "Play"}
          </button>
          <div className="flex items-center gap-0.5 bg-black/40 border border-white/10 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              disabled={!!error}
              title="Mundur 1 frame (Panah Kiri ←)"
              aria-label="Mundur 1 frame"
              className="flex items-center gap-0.5 px-1.5 py-1 rounded text-[9px] font-bold text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-40"
            >
              <ChevronLeft className="w-3 h-3" />
              -1f
            </button>
            <button
              type="button"
              onClick={() => stepFrame(1)}
              disabled={!!error}
              title="Maju 1 frame (Panah Kanan →)"
              aria-label="Maju 1 frame"
              className="flex items-center gap-0.5 px-1.5 py-1 rounded text-[9px] font-bold text-zinc-300 hover:text-white hover:bg-white/10 disabled:opacity-40"
            >
              +1f
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={restart}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5"
            aria-label="Putar dari awal"
            title="Putar ulang dari awal"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          {(playbackDirection !== "normal" || playbackSpeed !== 1) && (
            <span className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-400/30 text-[8.5px] font-black uppercase text-cyan-200">
              {playbackDirection === "ping-pong" ? "Ping-Pong" : playbackDirection === "reverse" ? "Reverse" : "Normal"} • {playbackSpeed}x
            </span>
          )}
          <span className="ml-auto text-[10px] font-mono text-zinc-400" ref={timeLabelRef}>
            F 1/{totalFrames} • 0.00s / {duration}s
          </span>
        </div>
        <div
          className="mt-2 h-2 w-full bg-white/5 rounded-full overflow-hidden cursor-pointer"
          onClick={seekFromEvent}
          role="slider"
          aria-label="Posisi waktu preview"
          aria-valuemin={0}
          aria-valuemax={duration}
          tabIndex={0}
        >
          <div ref={progressRef} className="h-full bg-gradient-to-r from-cyan-400 to-indigo-500" style={{ width: "0%" }} />
        </div>
      </div>
    </section>
  );
}

function ViewportGuidesOverlay({ mode }: { mode: Exclude<GuideOverlayMode, "off"> }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-[5] select-none">
      {mode === "thirds" && (
        <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(56,189,248,0.55)" strokeWidth="0.25" />
          <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(56,189,248,0.55)" strokeWidth="0.25" />
          <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(56,189,248,0.55)" strokeWidth="0.25" />
          <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(56,189,248,0.55)" strokeWidth="0.25" />
          {/* Center crosshair */}
          <line x1="48" y1="50" x2="52" y2="50" stroke="rgba(251,191,36,0.85)" strokeWidth="0.35" />
          <line x1="50" y1="47" x2="50" y2="53" stroke="rgba(251,191,36,0.85)" strokeWidth="0.35" />
        </svg>
      )}
      {mode === "safe" && (
        <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          {/* Action Safe 90% */}
          <rect x="5" y="5" width="90" height="90" fill="none" stroke="rgba(56,189,248,0.75)" strokeWidth="0.3" strokeDasharray="1.5 1" />
          {/* Title Safe 80% */}
          <rect x="10" y="10" width="80" height="80" fill="none" stroke="rgba(251,191,36,0.8)" strokeWidth="0.3" strokeDasharray="1 1" />
          {/* Center crosshair */}
          <line x1="48.5" y1="50" x2="51.5" y2="50" stroke="rgba(255,255,255,0.75)" strokeWidth="0.3" />
          <line x1="50" y1="48" x2="50" y2="52" stroke="rgba(255,255,255,0.75)" strokeWidth="0.3" />
        </svg>
      )}
      {mode === "social916" && (
        <div className="w-full h-full relative">
          {/* Top header UI zone (12%) */}
          <div className="absolute top-0 inset-x-0 h-[12%] bg-red-500/20 border-b border-dashed border-red-400/70 flex items-end justify-center pb-1">
            <span className="text-[8px] font-black uppercase tracking-wider text-red-200 bg-black/60 px-1.5 rounded">
              Top UI Zone (12%)
            </span>
          </div>
          {/* Right social buttons zone (15% width, middle-bottom) */}
          <div className="absolute right-0 top-[42%] bottom-[22%] w-[15%] bg-amber-500/20 border-l border-y border-dashed border-amber-400/70 flex items-center justify-center">
            <span className="text-[7.5px] font-black uppercase text-amber-200 bg-black/60 px-1 rounded -rotate-90 whitespace-nowrap">
              Like / Share
            </span>
          </div>
          {/* Bottom caption & audio zone (22%) */}
          <div className="absolute bottom-0 inset-x-0 h-[22%] bg-red-500/20 border-t border-dashed border-red-400/70 flex items-start justify-center pt-1">
            <span className="text-[8px] font-black uppercase tracking-wider text-red-200 bg-black/60 px-1.5 rounded">
              Caption &amp; Audio Zone (22%)
            </span>
          </div>
        </div>
      )}
      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/65 border border-cyan-400/30 text-[8px] font-black uppercase text-cyan-200">
        {GUIDE_LABELS[mode]} (Preview Only)
      </span>
    </div>
  );
}

function ToolbarButton({
  children,
  onClick,
  title,
  tone,
  active,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
  tone?: "emerald" | "amber" | "cyan";
  active?: boolean;
}) {
  const tones = {
    emerald: "bg-emerald-500/10 border-emerald-500/30 text-emerald-300",
    amber: "bg-amber-500/10 border-amber-500/30 text-amber-300",
    cyan: "bg-cyan-500/10 border-cyan-500/30 text-cyan-300",
  };
  const cls = tone && active ? tones[tone] : "bg-white/5 border-white/10 text-zinc-300";
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex items-center gap-1 px-2 py-1 border rounded-lg text-[8.5px] font-bold uppercase transition-all hover:brightness-125 ${cls}`}
    >
      {children}
    </button>
  );
}
