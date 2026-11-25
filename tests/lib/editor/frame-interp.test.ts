import { describe, it, expect } from 'vitest';
import { frameInterpolationActive, minterpolateFilter } from '@/lib/editor/frame-interp';
import { buildMultiTrackGraph, type ExportClipPayload } from '@/lib/editor/multi-track-export';

function baseClip(over: Partial<ExportClipPayload>): ExportClipPayload {
  return {
    id: 'c1', inputIndex: 0, startTime: 0, duration: 4, trimStart: 0, trimEnd: 4,
    speed: 0.5, opacity: 1, volume: 0, posX: 0, posY: 0, scale: 1, rotation: 0,
    animIn: '', animOut: '', animDuration: 0.5, fadeIn: 0, fadeOut: 0,
    ...over,
  } as ExportClipPayload;
}

describe('9P frameInterpolationActive', () => {
  it('关闭/未设 → 不启用', () => {
    expect(frameInterpolationActive(undefined, 0.5)).toBe(false);
    expect(frameInterpolationActive(0, 0.5)).toBe(false);
  });
  it('仅慢放启用（speed<1）；匀速/加速不启用', () => {
    expect(frameInterpolationActive(1, 0.5)).toBe(true);
    expect(frameInterpolationActive(2, 0.25)).toBe(true);
    expect(frameInterpolationActive(1, 1)).toBe(false);
    expect(frameInterpolationActive(2, 2)).toBe(false);
  });
});

describe('9P minterpolateFilter', () => {
  it('标准 = blend，目标帧率为输出帧率', () => {
    const f = minterpolateFilter(1, 30);
    expect(f).toBe('minterpolate=fps=30:mi_mode=blend');
  });
  it('丝滑 = mci + aobmc/bidir/vsbmc', () => {
    const f = minterpolateFilter(2, 60);
    expect(f).toContain('mi_mode=mci');
    expect(f).toContain('mc_mode=aobmc');
    expect(f).toContain('me_mode=bidir');
    expect(f).toContain('vsbmc=1');
    expect(f).toContain('fps=60');
  });
});

describe('9P buildMultiTrackGraph 补帧接线', () => {
  const opts = { fps: 30, presetScale: 1, canvas: { w: 1280, h: 720 }, jobId: 'jp' };
  it('慢放+丝滑片段：链中含 minterpolate 替代 fps', () => {
    const g = buildMultiTrackGraph(
      [baseClip({ frameInterpolation: 2 })],
      [{ id: 'a1', trackOrder: 0, inputIndex: 0, startTime: 0, duration: 8, trimStart: 0, speed: 1, volume: 1, includeOwnAudio: true }],
      [],
      opts,
    );
    const joined = g.filterParts.join(' ;; ');
    expect(joined).toContain('minterpolate=fps=30:mi_mode=mci');
  });
  it('未开档片段：链走普通 fps 重采样（不含 minterpolate）', () => {
    const g = buildMultiTrackGraph(
      [baseClip({})],
      [{ id: 'a1', trackOrder: 0, inputIndex: 0, startTime: 0, duration: 8, trimStart: 0, speed: 1, volume: 1, includeOwnAudio: true }],
      [],
      opts,
    );
    const joined = g.filterParts.join(' ;; ');
    expect(joined).not.toContain('minterpolate');
    expect(joined).toContain('fps=30');
  });
  it('开了档但非慢放（speed=1）：仍走普通 fps', () => {
    const g = buildMultiTrackGraph(
      [baseClip({ frameInterpolation: 1, speed: 1 })],
      [{ id: 'a1', trackOrder: 0, inputIndex: 0, startTime: 0, duration: 8, trimStart: 0, speed: 1, volume: 1, includeOwnAudio: true }],
      [],
      opts,
    );
    expect(g.filterParts.join(' ;; ')).not.toContain('minterpolate');
  });
});
