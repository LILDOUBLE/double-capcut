/**
 * 9T 花字样式库（剪映「花字」代表集）：
 * 一键套用完整 SubtitleStyle（字色/渐变/描边/底盒/字号/粗体），保留 animPreset 与 motion。
 * 渐变字导出为纯色近似（9M 语义：ASS 取主色），其余导出 ASS 真渲染。
 */
import type { SubtitleStyle } from '@/types/timeline';

export interface HuaziPreset {
  id: string;
  label: string;
  style: SubtitleStyle;
}

export const HUAZI_PRESETS: HuaziPreset[] = [
  { id: 'classic', label: '经典白', style: { colorHex: '#FFFFFF', outlineHex: '#000000', outlinePx: 3, fontSizePx: 58 } },
  { id: 'gold', label: '金标题', style: { colorHex: '#FFD700', outlineHex: '#3A2600', outlinePx: 4, bold: true, fontSizePx: 66 } },
  { id: 'redpop', label: '红爆', style: { colorHex: '#FF3B30', outlineHex: '#FFFFFF', outlinePx: 5, bold: true, fontSizePx: 66 } },
  { id: 'techblue', label: '蓝科技', style: { colorHex: '#40A9FF', outlineHex: '#062B4E', outlinePx: 3, fontSizePx: 58 } },
  { id: 'neon', label: '荧光绿', style: { colorHex: '#7CFC00', outlineHex: '#0A3D0A', outlinePx: 4, bold: true, fontSizePx: 60 } },
  { id: 'yellowbox', label: '黄底盒', style: { colorHex: '#1F1F1F', outlinePx: 0, bgStyle: 'box', bgColorHex: '#FFE449', bold: true, fontSizePx: 60 } },
  { id: 'whitebox', label: '半透盒', style: { colorHex: '#FFFFFF', outlinePx: 0, bgStyle: 'box', bgColorHex: '#000000', fontSizePx: 58 } },
  { id: 'purpleGrad', label: '紫渐变', style: { colorHex: '#C084FC', gradientColorHex: '#7C3AED', outlineHex: '#2E1065', outlinePx: 3, bold: true, fontSizePx: 66 } },
  { id: 'sunset', label: '日落渐变', style: { colorHex: '#FBBF24', gradientColorHex: '#F87171', outlineHex: '#451A03', outlinePx: 3, bold: true, fontSizePx: 66 } },
  { id: 'ink', label: '水墨', style: { colorHex: '#111111', outlineHex: '#F5F5F5', outlinePx: 5, fontSizePx: 62 } },
];

const HUAZI_IDS = new Set(HUAZI_PRESETS.map((p) => p.id));

export function isHuaziPreset(id: string | undefined): boolean {
  return !!id && HUAZI_IDS.has(id);
}

export function getHuaziPreset(id: string | undefined): HuaziPreset | undefined {
  return id ? HUAZI_PRESETS.find((p) => p.id === id) : undefined;
}

/**
 * 套用花字：外观字段整套替换（含显式清除，如旧底盒/旧渐变——onPatch 为合并语义），
 * 但保留动画（animPreset）与位移关键帧（motion）——花字管"长相"，动画管"动法"。
 */
export function applyHuaziPreset(current: SubtitleStyle | undefined, presetId: string): SubtitleStyle {
  const preset = getHuaziPreset(presetId);
  if (!preset) return current ?? {};
  const p = preset.style;
  return {
    // 外观字段：全量显式给出（undefined 键在合并时会清除旧值）
    colorHex: p.colorHex,
    gradientColorHex: p.gradientColorHex,
    outlineHex: p.outlineHex,
    outlinePx: p.outlinePx,
    bgStyle: p.bgStyle ?? 'none',
    bgColorHex: p.bgColorHex,
    bold: p.bold,
    italic: current?.italic,
    fontSizePx: p.fontSizePx,
    huaziId: preset.id,
    // 保留项
    fontId: current?.fontId,
    letterSpacingPx: current?.letterSpacingPx,
    hAlign: current?.hAlign,
    vPos: current?.vPos,
    marginV: current?.marginV,
    opacity: current?.opacity,
    fadeInSec: current?.fadeInSec,
    fadeOutSec: current?.fadeOutSec,
    karaokeColorHex: current?.karaokeColorHex,
    animPreset: current?.animPreset,
    animPresetOut: current?.animPresetOut,
    motion: current?.motion,
  };
}
