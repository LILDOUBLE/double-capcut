import { describe, expect, it } from 'vitest';
import {
  COLOR_PRESETS,
  colorPresetById,
  curvesActive,
  curvesToFFmpeg,
  evalCurve,
  curvePreviewFilters,
  parseCurves,
  serializeCurves,
} from '@/lib/editor/color-grades';
import { detectBeatsFromPeaks } from '@/lib/editor/beat-detect';
import { closeTrackGapAfter, compactTracks } from '@/lib/editor/timeline-operations';
import type { Timeline } from '@/types/timeline';

describe('9E 调色曲线 color-grades', () => {
  it('预设库非空且 id 唯一', () => {
    expect(COLOR_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(COLOR_PRESETS.map((p) => p.id)).size).toBe(COLOR_PRESETS.length);
    expect(colorPresetById('film')?.name).toBe('胶片');
  });

  it('curvesToFFmpeg：rgb 转 master、r/g/b 通道、无曲线返回 null', () => {
    expect(curvesToFFmpeg(undefined)).toBeNull();
    expect(curvesToFFmpeg({ rgb: [[0, 0]] })).toBeNull(); // <2 点无效
    const f = curvesToFFmpeg({
      rgb: [[0, 0.06], [0.5, 0.6], [1, 0.95]],
      b: [[0, 0], [1, 0.8]],
    });
    expect(f).toContain("master='0.00/0.06 0.50/0.60 1.00/0.95'");
    expect(f).toContain("b='0.00/0.00 1.00/0.80'");
  });

  it('evalCurve：段线性插值、端点外夹取、空曲线恒等', () => {
    expect(evalCurve(undefined, 0.42)).toBe(0.42);
    const pts: Array<[number, number]> = [[0, 0], [0.5, 1], [1, 1]];
    expect(evalCurve(pts, 0.25)).toBeCloseTo(0.5, 5);
    expect(evalCurve(pts, 0.75)).toBeCloseTo(1, 5);
    expect(evalCurve(pts, -1)).toBe(0);
    expect(evalCurve(pts, 2)).toBe(1);
  });

  it('curvePreviewFilters：提升曲线→亮度乘子>1，压扁→对比<1，恒等→1', () => {
    const up = curvePreviewFilters({ rgb: [[0, 0.1], [0.5, 0.7], [1, 1]] });
    expect(up.brightness).toBeGreaterThan(1);
    const flat = curvePreviewFilters({ rgb: [[0, 0.4], [0.5, 0.5], [1, 0.6]] });
    expect(flat.contrast).toBeLessThan(1);
    expect(curvePreviewFilters(undefined)).toEqual({ brightness: 1, contrast: 1 });
  });

  it('序列化往返 + 无效 JSON 容错', () => {
    const c = { rgb: [[0, 0.1], [1, 0.9]] as Array<[number, number]> };
    const round = parseCurves(serializeCurves(c));
    expect(round?.rgb).toEqual(c.rgb);
    expect(parseCurves('not-json')).toBeNull();
    expect(parseCurves(null)).toBeNull();
    expect(serializeCurves({ rgb: [[0, 0]] })).toBeNull();
    expect(curvesActive({ r: [[0, 1], [1, 0]] })).toBe(true);
  });
});

describe('9E 智能踩点 beat-detect', () => {
  it('合成 0.5s 间隔脉冲 → 检出节拍且间隔≥约束', () => {
    // 500 peaks/s，10s：每 250 峰（0.5s）一个能量块（模拟鼓点，宽 30 峰）
    const rate = 500;
    const peaks: number[] = [];
    for (let t = 0; t < 10 * rate; t += 1) {
      const inPulse = t % 250 < 30;
      peaks.push(inPulse ? 0.9 : 0.05);
    }
    const beats = detectBeatsFromPeaks(peaks, rate);
    expect(beats.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < beats.length; i += 1) {
      expect(beats[i] - beats[i - 1]).toBeGreaterThanOrEqual(0.19);
    }
    // 检出时刻应贴近真实脉冲起点（0.5s 网格，允许 ±0.15s）
    for (const b of beats) {
      expect(Math.abs(b - Math.round(b * 2) / 2)).toBeLessThan(0.15);
    }
  });

  it('全静音 / 过短素材返回空', () => {
    expect(detectBeatsFromPeaks(new Array(5000).fill(0), 500)).toEqual([]);
    expect(detectBeatsFromPeaks([0.5, 0.5], 500)).toEqual([]);
  });
});

function makeTimeline(): Timeline {
  const mk = (id: string, startTime: number, dur: number) => ({
    id, assetId: 'a', trackId: 'v1', name: id, startTime, duration: dur,
    trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1,
    flipH: false, flipV: false, fadeIn: 0, fadeOut: 0,
  });
  return {
    id: 't', name: 't', duration: 10,
    tracks: [{ id: 'v1', kind: 'video', name: 'V1', color: '#fff', visible: true, muted: false, locked: false }],
    clips: [mk('c1', 0, 2), mk('gapAfter', 5, 2), mk('c3', 8, 2)] as never,
    transitions: [],
    keyframes: [],
    markers: [],
  } as unknown as Timeline;
}

describe('9E 磁性轨道', () => {
  it('closeTrackGapAfter：空洞右侧片段整体左移（含联动）', () => {
    let tl = makeTimeline();
    // c2 有联动音频 c2a 在其后
    (tl.clips as never[]).push({ ...((tl.clips as never[])[1] as object), id: 'c2a', trackId: 'a1', startTime: 5.2, linkedClipIds: ['gapAfter'] });
    (tl.clips as Array<{ id: string; linkedClipIds?: string[] }>)[1].linkedClipIds = ['c2a'];
    tl = closeTrackGapAfter(tl, 'v1', 5, 3);
    const g = tl.clips.find((c) => c.id === 'gapAfter')!;
    const c3 = tl.clips.find((c) => c.id === 'c3')!;
    const c2a = tl.clips.find((c) => c.id === 'c2a')!;
    expect(g.startTime).toBeCloseTo(2, 5);
    expect(c3.startTime).toBeCloseTo(5, 5);
    expect(c2a.startTime).toBeCloseTo(2.2, 5);
    // 左侧片段不动
    expect(tl.clips.find((c) => c.id === 'c1')!.startTime).toBe(0);
  });

  it('compactTracks：整轨收紧，首片段贴 0，联动跟移', () => {
    const tl = makeTimeline();
    const out = compactTracks(tl, ['v1']);
    const [c1, g, c3] = ['c1', 'gapAfter', 'c3'].map((id) => out.clips.find((c) => c.id === id)!);
    expect(c1.startTime).toBe(0);
    expect(g.startTime).toBeCloseTo(2, 5);
    expect(c3.startTime).toBeCloseTo(4, 5);
    expect(out.duration).toBeCloseTo(6, 5); // 收紧后总时长 = 0..2 + 2..4
  });
});
