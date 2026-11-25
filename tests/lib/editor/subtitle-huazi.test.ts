import { describe, expect, it } from 'vitest';
import { HUAZI_PRESETS, isHuaziPreset, getHuaziPreset, applyHuaziPreset } from '@/lib/editor/subtitle-huazi';
import { updateSubtitleStyle } from '@/lib/editor/subtitle-operations';
import type { Timeline } from '@/types/timeline';

describe('9T 花字样式库', () => {
  it('预设清单与查找', () => {
    expect(HUAZI_PRESETS.length).toBe(10);
    expect(new Set(HUAZI_PRESETS.map((p) => p.id)).size).toBe(10);
    expect(isHuaziPreset('gold')).toBe(true);
    expect(isHuaziPreset('nope')).toBe(false);
    expect(getHuaziPreset('neon')?.label).toBe('荧光绿');
  });
  it('套用花字：替换外观字段并记录 huaziId', () => {
    const r = applyHuaziPreset({ colorHex: '#FFFFFF', outlinePx: 3 }, 'gold');
    expect(r.colorHex).toBe('#FFD700');
    expect(r.outlineHex).toBe('#3A2600');
    expect(r.bold).toBe(true);
    expect(r.huaziId).toBe('gold');
  });
  it('套用花字：显式清除旧底盒/旧渐变（合并语义下）', () => {
    const r = applyHuaziPreset({ bgStyle: 'box', bgColorHex: '#123456', gradientColorHex: '#40A9FF' }, 'classic');
    // classic 无底盒无渐变：bgStyle 显式 'none'，渐变键存在且为 undefined（合并时清除）
    expect(r.bgStyle).toBe('none');
    expect('gradientColorHex' in r).toBe(true);
    expect(r.gradientColorHex).toBeUndefined();
    const merged = { bgStyle: 'box', bgColorHex: '#123456', gradientColorHex: '#40A9FF', ...r };
    expect(merged.gradientColorHex).toBeUndefined();
    expect(merged.bgStyle).toBe('none');
  });
  it('套用花字：保留动画、位移关键帧、对齐、字体、淡入出', () => {
    const cur = { animPreset: 'pop', motion: [{ t: 0, x: 0, y: 0 }, { t: 1, x: 10, y: 20 }], hAlign: 'left', vPos: 'top', fontId: 'serif', fadeInSec: 0.5 } as const;
    const r = applyHuaziPreset({ ...cur }, 'yellowbox');
    expect(r.animPreset).toBe('pop');
    expect(r.motion).toHaveLength(2);
    expect(r.hAlign).toBe('left');
    expect(r.vPos).toBe('top');
    expect(r.fontId).toBe('serif');
    expect(r.fadeInSec).toBe(0.5);
    expect(r.huaziId).toBe('yellowbox');
  });
  it('未知 id 原样返回；updateSubtitleStyle 集成', () => {
    const cur = { colorHex: '#FFF' };
    expect(applyHuaziPreset(cur, 'unknown')).toBe(cur);
    const tl = {
      id: 't', name: 'n', tracks: [], clips: [], transitions: [],
      subtitles: [{ id: 'c1', text: 'hi', startTime: 0, endTime: 2, style: { colorHex: '#FFFFFF' } }],
    } as unknown as Timeline;
    const next = updateSubtitleStyle(tl, 'c1', applyHuaziPreset(tl.subtitles![0].style, 'redpop'));
    expect(next.subtitles![0].style?.colorHex).toBe('#FF3B30');
    expect(next.subtitles![0].style?.huaziId).toBe('redpop');
  });
});
