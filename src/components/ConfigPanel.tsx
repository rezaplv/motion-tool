import { useEffect, useState } from "react";
import { Crown, FileCode2, FileText, Gauge, Palette, Repeat, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import type {
  AspectRatio,
  ColorGradeConfig,
  DownloadFormat,
  PlaybackDirection,
  RenderBackgroundMode,
  ResolutionPreset,
  VideoConfig,
} from "../types";
import { DEFAULT_COLOR_GRADE, RESOLUTION_PRESETS } from "../types";
import { getOutputDimensions } from "../lib/dimensions";
import { buildOutputFilename } from "../lib/renderEngine";
import { isColorGradeActive } from "../lib/frameSource";

interface ConfigPanelProps {
  config: VideoConfig;
  onChange: (next: VideoConfig) => void;
  disabled?: boolean;
}

const RESOLUTIONS: ResolutionPreset[] = ["720p", "1080p", "2K", "4K"];
const RATIOS: AspectRatio[] = ["16:9", "16:10", "9:16", "1:1"];
const CUSTOM_RES_QUICK = [
  { label: "DCI 2K", w: 2048, h: 1080 },
  { label: "IG Feed", w: 1080, h: 1350 },
  { label: "Banner", w: 1200, h: 628 },
  { label: "UltraWide", w: 2560, h: 1080 },
];
const FPS_OPTIONS = [24, 25, 30, 50, 60];
// Durasi umum microstock. "Custom" di UI membuka angka bebas 1–300 detik.
const DURATION_PRESETS = [1, 3, 5, 6, 8, 10, 12, 15, 20, 25, 30, 45, 60, 90, 120];
const BITRATES = [
  { label: "8M", value: 8_000_000 },
  { label: "25M", value: 25_000_000 },
  { label: "45M", value: 45_000_000 },
  { label: "80M", value: 80_000_000 },
  { label: "100M", value: 100_000_000 },
];
const BACKGROUND_MODES: { id: RenderBackgroundMode; label: string; swatch?: string; title: string }[] = [
  { id: "code", label: "Kode", title: "Ikuti warna latar dari kode animasi asli" },
  { id: "transparent", label: "Transparan", title: "Latar transparan (Alpha) — cocok untuk WebM Alpha & PNG Sequence" },
  { id: "green", label: "Green", swatch: "#00ff00", title: "Green Screen (#00FF00) untuk Chroma Key" },
  { id: "blue", label: "Blue", swatch: "#0000ff", title: "Blue Screen (#0000FF) untuk Chroma Key" },
  { id: "black", label: "Hitam", swatch: "#000000", title: "Hitam pekat (#000000)" },
  { id: "white", label: "Putih", swatch: "#ffffff", title: "Putih bersih (#FFFFFF)" },
  { id: "custom", label: "Custom", title: "Pilih warna kustom sendiri" },
];
const SPEED_PRESETS = [0.5, 0.75, 1, 1.5, 2];
const DIRECTION_OPTIONS: { id: PlaybackDirection; label: string; title: string }[] = [
  { id: "normal", label: "Normal", title: "Putar maju normal (0 → akhir)" },
  { id: "reverse", label: "Reverse", title: "Putar mundur (akhir → 0)" },
  { id: "ping-pong", label: "Ping-Pong", title: "Maju lalu mundur mulus — otomatis jadi 100% Seamless Loop!" },
];
const HUE_QUICK = [0, 60, 120, 180, 240, 300];
const FORMAT_OPTIONS: { id: DownloadFormat; label: string; sub: string; title: string }[] = [
  { id: "mp4", label: "MP4", sub: "H.264 Universal", title: "MP4 H.264 — kompatibel di semua platform & microstock" },
  { id: "mov", label: "MOV", sub: "H.264 .mov", title: "MOV H.264 — kontainer .mov untuk editor video" },
  { id: "webm-alpha", label: "WebM Alpha", sub: "Transparan VP9", title: "WebM VP9/VP8 dengan transparansi Alpha channel langsung" },
  { id: "png-sequence", label: "PNG Seq", sub: "ZIP Lossless", title: "Kumpulan frame PNG lossless (dukungan alpha penuh) dalam file ZIP" },
];
const SIZE_TEMPLATES = [
  { v: 0, label: "Nonaktif (Ukuran Asli Native)" },
  { v: 10, label: "10 MB Minimum (Rekomendasi HD 720p)" },
  { v: 20, label: "20 MB Minimum" },
  { v: 25, label: "25 MB Minimum (⭐ Rekomendasi FHD 1080p)" },
  { v: 50, label: "50 MB Minimum (⭐ Rekomendasi 2K 1440p)" },
  { v: 75, label: "75 MB Minimum (Stock High-Bitrate)" },
  { v: 100, label: "100 MB Minimum (⭐ Rekomendasi 4K UHD)" },
  { v: 150, label: "150 MB Minimum (Heavy Master)" },
];
const SIZE_QUICK = [20, 50, 100, 200, 300, 500];
const ZOOMS = [
  { v: 0.5, label: "0.50x (Jauh)" },
  { v: 0.75, label: "0.75x" },
  { v: 0.9, label: "0.90x (Safe Area)" },
  { v: 1, label: "1.00x (Normal)" },
  { v: 1.1, label: "1.10x" },
  { v: 1.25, label: "1.25x" },
  { v: 1.5, label: "1.50x" },
  { v: 2, label: "2.00x (Dekat)" },
];

const label = "text-[9px] font-black uppercase tracking-wider text-zinc-400 block";
const segBase = "py-1.5 rounded-lg text-[10px] font-bold transition-all";
const segOn = "bg-indigo-600 text-white shadow";
const segOff = "text-zinc-400 hover:text-white hover:bg-white/5";

/** Input angka yang boleh kosong sementara saat mengetik; dibatasi saat blur/Enter. */
function NumberField({
  value,
  min,
  max,
  step = 1,
  suffix,
  onCommit,
  ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onCommit: (v: number) => void;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    const v = draft.trim() === "" || !Number.isFinite(n) ? value : Math.min(max, Math.max(min, n));
    setDraft(String(v));
    if (v !== value) onCommit(v);
  };
  return (
    <div className="flex items-center rounded-xl bg-black/40 border border-white/10 focus-within:border-indigo-400/60 px-3">
      <input
        type="number"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= min && n <= max) onCommit(n);
        }}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className="w-full bg-transparent py-2 text-sm font-black text-amber-300 outline-none"
      />
      {suffix && <span className="text-[10px] font-bold text-amber-300/80 shrink-0">{suffix}</span>}
    </div>
  );
}

export function ConfigPanel({ config, onChange, disabled = false }: ConfigPanelProps) {
  const dims = getOutputDimensions(config);
  const [durationCustom, setDurationCustom] = useState(() => !DURATION_PRESETS.includes(config.duration));
  const [bitrateCustom, setBitrateCustom] = useState(() => !BITRATES.some((b) => b.value === config.bitrate));
  // Jika Config diubah dari Prompt AI atau localStorage dengan durasi non-preset, buka mode Custom otomatis.
  useEffect(() => {
    setDurationCustom(!DURATION_PRESETS.includes(config.duration));
  }, [config.duration]);
  useEffect(() => {
    if (!BITRATES.some((b) => b.value === config.bitrate)) setBitrateCustom(true);
  }, [config.bitrate]);

  const update = <K extends keyof VideoConfig>(key: K, value: VideoConfig[K]) => onChange({ ...config, [key]: value });

  const applyPreset = (res: ResolutionPreset) => {
    const p = RESOLUTION_PRESETS[res];
    setBitrateCustom(false);
    onChange({
      ...config,
      resolution: res,
      useCustomResolution: false,
      bitrate: p.recommendedBitrate,
      targetMinMb: p.targetMinMb,
      targetSizeMode: "template",
    });
  };

  const toggleCustomResolution = () => {
    if (!config.useCustomResolution) {
      onChange({
        ...config,
        useCustomResolution: true,
        customWidth: dims.width,
        customHeight: dims.height,
      });
    } else {
      update("useCustomResolution", false);
    }
  };

  const templateValue = SIZE_TEMPLATES.some((t) => t.v === config.targetMinMb) ? String(config.targetMinMb) : "custom";
  const isAlphaFormat = config.downloadFormat === "webm-alpha" || config.downloadFormat === "png-sequence";
  const totalFrames = Math.max(1, Math.round(config.fps * config.duration));
  const colorGradeActive = isColorGradeActive(config.colorGrade);
  const updateColorGrade = <K extends keyof ColorGradeConfig>(key: K, value: ColorGradeConfig[K]) =>
    update("colorGrade", { ...config.colorGrade, [key]: value });
  const previewExt =
    config.downloadFormat === "png-sequence"
      ? "zip"
      : config.downloadFormat === "webm-alpha"
      ? "webm"
      : config.downloadFormat;
  const previewFilename = buildOutputFilename({
    ext: previewExt,
    outputName: config.outputName,
    appendSpecsToName: config.appendSpecsToName,
    width: dims.width,
    height: dims.height,
    fps: config.fps,
    defaultPrefix:
      config.downloadFormat === "png-sequence"
        ? "motion_png_seq"
        : config.downloadFormat === "webm-alpha"
        ? "motion_alpha"
        : "motion_video",
  });

  return (
    <fieldset disabled={disabled} className={`space-y-4 min-w-0 ${disabled ? "opacity-60" : ""}`}>
      {disabled && <p className="text-[9px] text-amber-300 font-bold">Pengaturan dikunci selama render berjalan.</p>}

      <section className="p-3 rounded-2xl bg-amber-500/5 border border-amber-500/30 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-amber-300">
            <Crown className="w-3.5 h-3.5" />
            Preset Resolusi Microstock
          </span>
          <span className="text-[7.5px] font-mono text-zinc-400">Auto Bitrate &amp; Size</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {RESOLUTIONS.map((res) => {
            const p = RESOLUTION_PRESETS[res];
            const on = !config.useCustomResolution && config.resolution === res && config.bitrate === p.recommendedBitrate;
            return (
              <button
                key={res}
                type="button"
                onClick={() => applyPreset(res)}
                title={`${p.name}: bitrate ${p.recommendedBitrate / 1e6} Mbps, target ${p.targetMinMb} MB`}
                className={`p-2 rounded-xl border text-center transition-all ${
                  on ? "bg-amber-500/20 border-amber-400 text-amber-200" : "bg-black/30 border-white/10 text-zinc-300 hover:border-amber-500/40"
                }`}
              >
                <span className="block text-[10px] font-black">{p.shortLabel}</span>
                <span className="block text-[7px] font-mono text-zinc-400 mt-0.5">{p.description}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <section className="space-y-1.5">
          <span className={label}>Rasio Canvas</span>
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-black/30 border border-white/5">
            {RATIOS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onChange({ ...config, aspectRatio: r, useCustomResolution: false })}
                className={`${segBase} ${!config.useCustomResolution && config.aspectRatio === r ? segOn : segOff}`}
              >
                {r}
              </button>
            ))}
          </div>
        </section>
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className={label}>Resolusi Video</span>
            <button
              type="button"
              onClick={toggleCustomResolution}
              className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-all ${
                config.useCustomResolution
                  ? "bg-amber-500 text-black"
                  : "bg-white/5 text-zinc-400 hover:text-white"
              }`}
              title="Aktifkan ukuran piksel bebas (Width × Height)"
            >
              <SlidersHorizontal className="w-2.5 h-2.5" />
              Custom
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-black/30 border border-white/5">
            {RESOLUTIONS.map((r) => {
              const preset = RESOLUTION_PRESETS[r];
              return (
                <button
                  key={r}
                  type="button"
                  // Pilihan resolusi adalah preset kualitas lengkap. Ini menyetel resolusi,
                  // bitrate, dan target minimum sekaligus agar tidak ada 4K + target Nonaktif.
                  onClick={() => applyPreset(r)}
                  title={`Terapkan ${preset.shortLabel}: ${preset.recommendedBitrate / 1e6} Mbps • minimum ${preset.targetMinMb} MB`}
                  className={`${segBase} ${!config.useCustomResolution && config.resolution === r ? segOn : segOff}`}
                >
                  {r}
                </button>
              );
            })}
          </div>
        </section>
      </div>
      {config.useCustomResolution && (
        <section className="p-2.5 rounded-2xl bg-indigo-500/5 border border-indigo-400/30 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-black uppercase tracking-wider text-indigo-300">Resolusi Kustom (Genap)</span>
            <span className="text-[8px] font-mono text-zinc-400">128–7680 × 128–4320</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              ariaLabel="Lebar output kustom (px)"
              value={config.customWidth}
              min={128}
              max={7680}
              step={2}
              suffix="W"
              onCommit={(w) => update("customWidth", Math.round(w / 2) * 2)}
            />
            <NumberField
              ariaLabel="Tinggi output kustom (px)"
              value={config.customHeight}
              min={128}
              max={4320}
              step={2}
              suffix="H"
              onCommit={(h) => update("customHeight", Math.round(h / 2) * 2)}
            />
          </div>
          <div className="grid grid-cols-4 gap-1">
            {CUSTOM_RES_QUICK.map((q) => {
              const active = config.customWidth === q.w && config.customHeight === q.h;
              return (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => onChange({ ...config, useCustomResolution: true, customWidth: q.w, customHeight: q.h })}
                  className={`py-1 px-1 rounded-lg text-[8px] font-bold border transition-all ${
                    active ? "bg-indigo-600 border-indigo-400 text-white" : "bg-black/40 border-white/10 text-zinc-300 hover:border-indigo-400/40"
                  }`}
                  title={`${q.w}×${q.h}`}
                >
                  {q.label}
                </button>
              );
            })}
          </div>
        </section>
      )}
      <p className="text-[8.5px] font-mono text-zinc-500 -mt-2">
        Output: {dims.width}×{dims.height} {config.useCustomResolution ? "(Custom)" : `(${config.resolution} • ${config.aspectRatio})`}
      </p>

      <div className="grid grid-cols-2 gap-3">
        <section className="space-y-1.5">
          <span className={label}>Frame Rate (FPS)</span>
          <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-black/30 border border-white/5">
            {FPS_OPTIONS.map((f) => (
              <button key={f} type="button" onClick={() => update("fps", f)} className={`${segBase} ${config.fps === f ? segOn : segOff}`}>
                {f}
              </button>
            ))}
          </div>
        </section>
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className={label}>Durasi Video</span>
            <span className="text-[9px] font-mono text-amber-300">{config.duration} Detik</span>
          </div>
          <div className="relative">
            <select
              aria-label="Preset durasi video"
              value={durationCustom ? "custom" : String(config.duration)}
              onChange={(e) => {
                if (e.target.value === "custom") {
                  setDurationCustom(true);
                  return;
                }
                setDurationCustom(false);
                update("duration", Number(e.target.value));
              }}
              className="w-full appearance-none px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 focus:border-amber-400/60 text-sm font-black text-amber-300 outline-none"
            >
              {DURATION_PRESETS.map((seconds) => (
                <option key={seconds} value={seconds} className="bg-zinc-950">
                  {seconds} Detik
                </option>
              ))}
              <option value="custom" className="bg-zinc-950">Custom…</option>
            </select>
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-zinc-400">▼</span>
          </div>
          {durationCustom && (
            <div className="pt-1">
              <NumberField
                ariaLabel="Durasi custom video (detik)"
                value={config.duration}
                min={1}
                max={300}
                step={0.1}
                suffix="Detik"
                onCommit={(v) => update("duration", v)}
              />
              <p className="mt-1 text-[8px] text-zinc-500">Custom: 1–300 detik, dapat memakai desimal (contoh 7.5).</p>
            </div>
          )}
        </section>
      </div>

      {/* Kontrol Waktu & Auto-Seamless Loop */}
      <section className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-zinc-300">
            <Repeat className="w-3 h-3 text-cyan-300" />
            Kontrol Waktu &amp; Loop
          </span>
          {config.playbackDirection === "ping-pong" ? (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-[7.5px] font-black uppercase text-emerald-300">
              Auto Seamless Loop
            </span>
          ) : (
            <span className="text-[8.5px] font-mono text-indigo-300">{config.playbackSpeed.toFixed(2)}x</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/40 border border-white/5">
          {DIRECTION_OPTIONS.map((d) => (
            <button
              key={d.id}
              type="button"
              title={d.title}
              onClick={() => update("playbackDirection", d.id)}
              className={`${segBase} ${
                config.playbackDirection === d.id
                  ? d.id === "ping-pong"
                    ? "bg-emerald-600 text-white shadow"
                    : "bg-indigo-600 text-white shadow"
                  : segOff
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1 text-[8.5px] font-bold uppercase text-zinc-400">
              <Gauge className="w-2.5 h-2.5" />
              Kecepatan Animasi
            </span>
            <span className="text-[9px] font-mono text-amber-300">{config.playbackSpeed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            aria-label="Kecepatan animasi"
            min={0.25}
            max={3}
            step={0.05}
            value={config.playbackSpeed}
            onChange={(e) => update("playbackSpeed", Number(e.target.value))}
            className="w-full accent-cyan-400"
          />
          <div className="grid grid-cols-5 gap-1">
            {SPEED_PRESETS.map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => update("playbackSpeed", sp)}
                className={`py-1 rounded-lg text-[8.5px] font-bold border transition-all ${
                  config.playbackSpeed === sp
                    ? "bg-cyan-600/30 border-cyan-400 text-cyan-100"
                    : "bg-black/40 border-white/10 text-zinc-400 hover:text-white"
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>
        <p className="text-[8px] text-zinc-500 leading-snug">
          {config.playbackDirection === "ping-pong"
            ? "Ping-Pong memutar animasi maju lalu mundur mulus sehingga akhir video menyambung sempurna ke frame 0."
            : config.playbackDirection === "reverse"
            ? "Reverse memutar animasi mundur dari frame terakhir ke awal."
            : "Ubah kecepatan animasi (0.25x–3x) tanpa perlu mengedit angka di dalam kode JS."}
        </p>
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className={label}>Bitrate Target</span>
          <div className="flex items-center gap-2">
            <span className="text-[9px] font-mono text-indigo-300">{(config.bitrate / 1e6).toFixed(0)} Mbps</span>
            <button
              type="button"
              onClick={() => setBitrateCustom((v) => !v)}
              className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase transition-all ${
                bitrateCustom ? "bg-amber-500 text-black" : "bg-white/5 text-zinc-400 hover:text-white"
              }`}
            >
              Custom
            </button>
          </div>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {BITRATES.map((b) => (
            <button
              key={b.value}
              type="button"
              onClick={() => {
                setBitrateCustom(false);
                update("bitrate", b.value);
              }}
              className={`py-1.5 rounded-lg text-[8.5px] font-bold border transition-all ${
                !bitrateCustom && config.bitrate === b.value ? "bg-indigo-600 border-indigo-400 text-white" : "bg-black/30 border-white/5 text-zinc-400 hover:text-white"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        {bitrateCustom && (
          <div className="pt-1">
            <NumberField
              ariaLabel="Bitrate kustom (Mbps)"
              value={Math.round(config.bitrate / 1_000_000)}
              min={1}
              max={200}
              step={5}
              suffix="Mbps"
              onCommit={(mbps) => update("bitrate", Math.round(mbps) * 1_000_000)}
            />
            <p className="mt-1 text-[8px] text-zinc-500">Custom: 1–200 Mbps (contoh 100 atau 150 Mbps untuk 4K master).</p>
          </div>
        )}
      </section>

      <section className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-zinc-300">
            <Palette className="w-3 h-3 text-cyan-300" />
            Latar Belakang Render
          </span>
          <span className="text-[8.5px] font-mono text-cyan-300 uppercase">
            {config.backgroundMode === "custom" ? config.customBackgroundColor : config.backgroundMode}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {BACKGROUND_MODES.map((bg) => {
            const on = config.backgroundMode === bg.id;
            return (
              <button
                key={bg.id}
                type="button"
                title={bg.title}
                onClick={() => update("backgroundMode", bg.id)}
                className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-[8.5px] font-bold border transition-all ${
                  on ? "bg-cyan-600/30 border-cyan-400 text-cyan-100" : "bg-black/40 border-white/5 text-zinc-400 hover:text-white"
                }`}
              >
                {bg.swatch && (
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-white/30 shrink-0"
                    style={{ backgroundColor: bg.swatch }}
                  />
                )}
                {bg.id === "transparent" && (
                  <span className="w-2.5 h-2.5 rounded-sm border border-white/30 shrink-0 bg-checkerboard" />
                )}
                <span className="truncate">{bg.label}</span>
              </button>
            );
          })}
        </div>
        {config.backgroundMode === "custom" && (
          <div className="flex items-center gap-2 pt-1">
            <input
              type="color"
              aria-label="Pilih warna background kustom"
              value={config.customBackgroundColor}
              onChange={(e) => update("customBackgroundColor", e.target.value)}
              className="w-9 h-8 rounded-lg bg-transparent border border-white/20 cursor-pointer shrink-0"
            />
            <input
              type="text"
              aria-label="Kode hex warna background"
              value={config.customBackgroundColor}
              onChange={(e) => {
                const v = e.target.value;
                if (/^#[0-9a-fA-F]{6}$/.test(v)) update("customBackgroundColor", v);
              }}
              placeholder="#0a0d14"
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-[10px] font-mono text-cyan-200 outline-none focus:border-cyan-400/60"
            />
          </div>
        )}
        <p className="text-[8px] text-zinc-500 leading-snug">
          {config.backgroundMode === "transparent"
            ? "Mode Transparan aktif: latar penuh bawaan kode otomatis dihapus. Pilih format WebM Alpha atau PNG Seq (ZIP) saat export."
            : config.backgroundMode === "green" || config.backgroundMode === "blue"
            ? "Mode Chroma Key aktif: latar belakang penuh bawaan kode otomatis diganti warna kunci ini."
            : config.backgroundMode === "code"
            ? "Mengikuti latar belakang asli dari kode animasi."
            : "Latar belakang penuh bawaan kode otomatis diganti dengan warna yang dipilih."}
        </p>
      </section>

      <section className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2">
        <div className="flex items-center justify-between">
          <span className={label}>Target Minimal Size</span>
          <span className="text-[10px] font-black text-amber-300">{config.targetMinMb > 0 ? `${config.targetMinMb} MB` : "Nonaktif"}</span>
        </div>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/40">
          <button
            type="button"
            onClick={() => update("targetSizeMode", "template")}
            className={`${segBase} ${config.targetSizeMode === "template" ? "bg-amber-500 text-black" : segOff}`}
          >
            Template
          </button>
          <button
            type="button"
            onClick={() => update("targetSizeMode", "custom")}
            className={`${segBase} ${config.targetSizeMode === "custom" ? "bg-amber-500 text-black" : segOff}`}
          >
            Custom MB
          </button>
        </div>
        {config.targetSizeMode === "template" ? (
          <select
            aria-label="Template target ukuran minimal"
            value={templateValue}
            onChange={(e) => e.target.value !== "custom" && update("targetMinMb", Number(e.target.value))}
            className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-[10px] text-white font-bold outline-none"
          >
            {SIZE_TEMPLATES.map((t) => (
              <option key={t.v} value={t.v} className="bg-zinc-950">
                {t.label}
              </option>
            ))}
            {templateValue === "custom" && (
              <option value="custom" className="bg-zinc-950">
                Custom: {config.targetMinMb} MB
              </option>
            )}
          </select>
        ) : (
          <div className="space-y-1.5">
            <NumberField ariaLabel="Target ukuran minimal (MB)" value={config.targetMinMb} min={0} max={2000} step={5} suffix="MB" onCommit={(v) => update("targetMinMb", v)} />
            <div className="grid grid-cols-6 gap-1">
              {SIZE_QUICK.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => update("targetMinMb", v)}
                  className={`py-1 rounded-lg text-[8.5px] font-bold border ${
                    config.targetMinMb === v ? "bg-amber-500/20 border-amber-400 text-amber-200" : "bg-black/40 border-white/10 text-zinc-300"
                  }`}
                >
                  {v}MB
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-[8px] text-zinc-500 leading-snug">
          {config.targetMinMb > 0
            ? `Target aktif: file MP4/MOV yang didownload otomatis minimal ${config.targetMinMb} MB. Bila data video native lebih kecil, app menambah box "free" MP4 yang valid tanpa mengubah resolusi, FPS, atau kualitas video.`
            : "Nonaktif: ukuran download mengikuti data video native. Klik salah satu preset resolusi di atas atau pilih Template/Custom MB untuk menetapkan ukuran minimum."}
        </p>
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className={label}>Skala (Zoom)</span>
          <span className="text-[9px] font-mono text-indigo-300">{config.objectScale.toFixed(2)}x</span>
        </div>
        <select
          aria-label="Skala zoom konten"
          value={config.objectScale}
          onChange={(e) => update("objectScale", Number(e.target.value))}
          className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-[10px] text-white font-bold outline-none"
        >
          {!ZOOMS.some((z) => z.v === config.objectScale) && <option value={config.objectScale}>{config.objectScale.toFixed(2)}x</option>}
          {ZOOMS.map((z) => (
            <option key={z.v} value={z.v} className="bg-zinc-950">
              {z.label}
            </option>
          ))}
        </select>
      </section>

      {/* Quick Color Grading & Hue Shift */}
      <section className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-zinc-300">
            <Sparkles className="w-3 h-3 text-fuchsia-300" />
            Color Grading &amp; Hue Shift
          </span>
          {colorGradeActive ? (
            <button
              type="button"
              onClick={() => update("colorGrade", { ...DEFAULT_COLOR_GRADE })}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-fuchsia-500/20 border border-fuchsia-400/40 text-[8px] font-black uppercase text-fuchsia-200 hover:bg-fuchsia-500/30"
              title="Kembalikan semua slider warna ke normal"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              Reset
            </button>
          ) : (
            <span className="text-[8px] font-mono text-zinc-500">Normal</span>
          )}
        </div>

        {/* Hue Shift */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[8.5px] font-bold text-zinc-400">Hue Shift (Variasi Warna)</span>
            <span className="text-[9px] font-mono text-fuchsia-300">{config.colorGrade.hueRotate}°</span>
          </div>
          <input
            type="range"
            aria-label="Hue shift derajat"
            min={0}
            max={360}
            step={5}
            value={config.colorGrade.hueRotate}
            onChange={(e) => updateColorGrade("hueRotate", Number(e.target.value))}
            className="w-full h-2 rounded-full appearance-none cursor-pointer"
            style={{
              background: "linear-gradient(90deg, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff3b30)",
            }}
          />
          <div className="grid grid-cols-6 gap-1 pt-0.5">
            {HUE_QUICK.map((deg) => (
              <button
                key={deg}
                type="button"
                onClick={() => updateColorGrade("hueRotate", deg)}
                className={`py-0.5 rounded text-[8px] font-bold border transition-all ${
                  config.colorGrade.hueRotate === deg
                    ? "bg-fuchsia-600/30 border-fuchsia-400 text-fuchsia-100"
                    : "bg-black/40 border-white/10 text-zinc-400 hover:text-white"
                }`}
              >
                {deg}°
              </button>
            ))}
          </div>
        </div>

        {/* Brightness / Contrast / Saturate / Vignette */}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 pt-0.5">
          <label className="space-y-0.5">
            <div className="flex justify-between text-[8px] font-bold text-zinc-400">
              <span>Brightness</span>
              <span className="font-mono text-zinc-300">{config.colorGrade.brightness}%</span>
            </div>
            <input
              type="range"
              min={50}
              max={150}
              step={5}
              value={config.colorGrade.brightness}
              onChange={(e) => updateColorGrade("brightness", Number(e.target.value))}
              className="w-full accent-indigo-400"
            />
          </label>
          <label className="space-y-0.5">
            <div className="flex justify-between text-[8px] font-bold text-zinc-400">
              <span>Contrast</span>
              <span className="font-mono text-zinc-300">{config.colorGrade.contrast}%</span>
            </div>
            <input
              type="range"
              min={50}
              max={150}
              step={5}
              value={config.colorGrade.contrast}
              onChange={(e) => updateColorGrade("contrast", Number(e.target.value))}
              className="w-full accent-indigo-400"
            />
          </label>
          <label className="space-y-0.5">
            <div className="flex justify-between text-[8px] font-bold text-zinc-400">
              <span>Saturation</span>
              <span className="font-mono text-zinc-300">{config.colorGrade.saturate}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              step={5}
              value={config.colorGrade.saturate}
              onChange={(e) => updateColorGrade("saturate", Number(e.target.value))}
              className="w-full accent-indigo-400"
            />
          </label>
          <label className="space-y-0.5">
            <div className="flex justify-between text-[8px] font-bold text-zinc-400">
              <span>Vignette</span>
              <span className="font-mono text-zinc-300">{config.colorGrade.vignette}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={config.colorGrade.vignette}
              onChange={(e) => updateColorGrade("vignette", Number(e.target.value))}
              className="w-full accent-amber-400"
            />
          </label>
        </div>
        <p className="text-[8px] text-zinc-500 leading-snug">
          Filter hanya memengaruhi objek animasi — warna Green/Blue Screen di belakang tetap murni untuk chroma key.
        </p>
      </section>

      {/* Nama File Output Kustom */}
      <section className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-zinc-300">
            <FileText className="w-3 h-3 text-amber-300" />
            Nama File Output
          </span>
          <label className="flex items-center gap-1.5 cursor-pointer text-[8px] font-bold text-zinc-400">
            <input
              type="checkbox"
              checked={config.appendSpecsToName}
              onChange={(e) => update("appendSpecsToName", e.target.checked)}
              className="w-3 h-3 accent-amber-400 rounded cursor-pointer"
            />
            Auto-tag spek
          </label>
        </div>
        <input
          type="text"
          aria-label="Nama file output kustom"
          value={config.outputName}
          onChange={(e) => update("outputName", e.target.value.slice(0, 80))}
          placeholder="Kosong = otomatis (mis. gold_particles_loop)"
          className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 focus:border-amber-400/60 text-[11px] font-bold text-white placeholder:text-zinc-600 outline-none"
        />
        <p className="text-[8px] font-mono text-zinc-400 truncate" title={previewFilename}>
          Hasil: <span className="text-amber-300">{previewFilename}</span>
        </p>
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className={label}>Format Output</span>
          {isAlphaFormat && <span className="text-[8px] font-black uppercase text-emerald-400">Alpha Ready</span>}
        </div>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-black/30 border border-white/5">
          {FORMAT_OPTIONS.map((f) => {
            const on = config.downloadFormat === f.id;
            return (
              <button
                key={f.id}
                type="button"
                title={f.title}
                onClick={() => update("downloadFormat", f.id)}
                className={`py-1.5 px-2 rounded-lg text-left transition-all border ${
                  on
                    ? f.id === "webm-alpha" || f.id === "png-sequence"
                      ? "bg-emerald-600/30 border-emerald-400 text-emerald-100 shadow"
                      : "bg-indigo-600 border-indigo-400 text-white shadow"
                    : "border-transparent text-zinc-400 hover:text-white hover:bg-white/5"
                }`}
              >
                <span className="block text-[10px] font-black uppercase leading-tight">{f.label}</span>
                <span className="block text-[7.5px] font-mono opacity-80">{f.sub}</span>
              </button>
            );
          })}
        </div>
        {config.downloadFormat === "mov" && (
          <p className="text-[8px] text-amber-400/80">
            MOV memakai video H.264 yang sama dengan MP4 (ekstensi .mov), bukan encoding QuickTime ProRes.
          </p>
        )}
        {config.downloadFormat === "webm-alpha" && (
          <p className="text-[8px] text-emerald-300/80">
            WebM Alpha (VP9/VP8) mendukung transparansi langsung di CapCut/Premiere/AE. Durasi render = durasi video ({config.duration}s).
          </p>
        )}
        {config.downloadFormat === "png-sequence" && (
          <p className="text-[8px] text-emerald-300/80">
            PNG Sequence mengekspor {totalFrames} frame PNG lossless + alpha murni dalam 1 file ZIP.
            {totalFrames > 300 && dims.width >= 2560 && " (Resolusi tinggi + banyak frame dapat memakan RAM cukup besar)."}
          </p>
        )}
      </section>

      <section className="p-3 rounded-2xl bg-black/30 border border-white/10">
        <label className="flex items-start justify-between gap-3 cursor-pointer">
          <div className="space-y-0.5">
            <span className="flex items-center gap-1.5 text-[9.5px] font-black uppercase tracking-wider text-zinc-200">
              <FileCode2 className="w-3.5 h-3.5 text-amber-300" />
              Auto-Backup Kode Sumber
            </span>
            <p className="text-[8px] text-zinc-400 leading-snug">
              Ikut simpan file <code className="text-amber-300">.js</code> secara otomatis saat download video (dan masuk folder <code className="text-amber-300">sources/</code> pada Bulk ZIP) agar mudah di-render ulang kapan saja.
            </p>
          </div>
          <input
            type="checkbox"
            checked={config.autoBackupCode}
            onChange={(e) => update("autoBackupCode", e.target.checked)}
            className="mt-1 w-4 h-4 accent-amber-400 rounded cursor-pointer shrink-0"
          />
        </label>
      </section>
    </fieldset>
  );
}
