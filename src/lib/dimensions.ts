import type { VideoConfig } from "../types";
import { RESOLUTION_PRESETS } from "../types";

/**
 * Dimensi output dari preset resolusi + rasio, atau resolusi kustom jika diaktifkan.
 * Sisi pendek mengikuti tinggi preset (mis. 1080p => sisi pendek 1080). Selalu genap untuk H.264.
 */
export function getOutputDimensions(
  config: Pick<VideoConfig, "resolution" | "aspectRatio"> &
    Partial<Pick<VideoConfig, "useCustomResolution" | "customWidth" | "customHeight">>
) {
  if (config.useCustomResolution && config.customWidth && config.customHeight) {
    const even = (n: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Math.round(n / 2) * 2));
    return {
      width: even(config.customWidth, 128, 7680),
      height: even(config.customHeight, 128, 4320),
    };
  }

  const preset = RESOLUTION_PRESETS[config.resolution] ?? RESOLUTION_PRESETS["1080p"];
  switch (config.aspectRatio) {
    case "9:16":
      return { width: preset.height, height: preset.width };
    case "1:1":
      return { width: preset.height, height: preset.height };
    case "16:10":
      return { width: preset.width, height: Math.round((preset.width * 10) / 16 / 2) * 2 };
    default:
      return { width: preset.width, height: preset.height };
  }
}

/** Ukuran preview ringan: muat dalam kotak maxW x maxH, rasio tetap, genap. */
export function fitDimensions(width: number, height: number, maxW: number, maxH: number) {
  const s = Math.min(1, maxW / width, maxH / height);
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * s), height: even(height * s) };
}
