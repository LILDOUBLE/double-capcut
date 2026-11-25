import { describe, expect, it } from 'vitest';
import { planSilenceRemoval, removeSilenceOnTimeline, shiftCuesPastRemovals } from '@/lib/editor/remove-silence';
import type { Clip, Timeline, Track } from '@/types/timeline';
import { clipEffectiveDuration } from '@/types/timeline';

function makeClip(overrides: Partial<Clip>): Clip {
  return {
    id: 'c1',
    trackId: 'v1',
    assetId: 'a1',
    name: 'clip',
    startTime: 0,
    duration: 10,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    opacity: 1,
    volume: 1,
    flipH: false,
    flipV: false,
    keyframes: [],
    ...overrides,
  } as Clip;
}

function makeTimeline(clips: Clip[]): Timeline {
  const tracks: Track[] = [
    { id: 'v1', kind: 'video', name: 'V1', color: '#f00', muted: false, volume: 1 } as Track,
    { id: 'a1', kind: 'audio', name: 'A1', color: '#0f0', muted: false, volume: 1 } as Track,
    { id: 's1', kind: 'subtitle', name: 'S1', color: '#00f', muted: false, volume: 1 } as Track,
  ];
  return { id: 'tl', name: 'tl', tracks, clips, transitions: [], markers: [], subtitles: [], totalDuration: 0 } as Timeline;
}

describe('9V 智能去气口', () => {
  it('计划：源时间→timeline 映射 + pad + minRemove', () => {
    const clip = makeClip({ startTime: 2, trimStart: 1, speed: 1 });
    const tl = makeTimeline([clip]);
    // 静音窗 src [3,4] → 相对 (3-1)=2 → timeline [4,5]，pad 0.12 → [4.12, 4.88] 长度 0.76 ≥ 0.25 ✓
    const plan = planSilenceRemoval(tl, { windowsByClip: { c1: [{ start: 3, end: 4 }] } });
    expect(plan.c1).toHaveLength(1);
    expect(plan.c1[0].start).toBeCloseTo(4.12, 5);
    expect(plan.c1[0].end).toBeCloseTo(4.88, 5);
  });

  it('计划：speed=2 时源时间除以速度；trimStart 偏移生效', () => {
    const clip = makeClip({ startTime: 0, trimStart: 2, speed: 2, duration: 20 });
    const tl = makeTimeline([clip]);
    // src [6,8] → rel [(6-2)/2, (8-2)/2] = [2,3] → pad → [2.12, 2.88]
    const plan = planSilenceRemoval(tl, { windowsByClip: { c1: [{ start: 6, end: 8 }] } });
    expect(plan.c1[0].start).toBeCloseTo(2.12, 5);
    expect(plan.c1[0].end).toBeCloseTo(2.88, 5);
  });

  it('计划：太短的窗被 minRemove 过滤；字幕轨片段被 kinds 排除', () => {
    const clip = makeClip({});
    const subClip = makeClip({ id: 'cs', trackId: 's1' });
    const tl = makeTimeline([clip, subClip]);
    // 0.3s 窗 pad 后 0.06 < 0.25 → 过滤
    const plan = planSilenceRemoval(tl, {
      windowsByClip: { c1: [{ start: 1, end: 1.3 }], cs: [{ start: 1, end: 2 }] },
    });
    expect(plan.c1).toBeUndefined();
    expect(plan.cs).toBeUndefined();
  });

  it('执行：单窗切删 + 同轨涟漪闭合', () => {
    const c1 = makeClip({ id: 'c1', startTime: 0, duration: 10 });
    const c2 = makeClip({ id: 'c2', startTime: 10, duration: 5 });
    const tl = makeTimeline([c1, c2]);
    // 删 [2,4]
    const r = removeSilenceOnTimeline(tl, { windowsByClip: { c1: [{ start: 2, end: 4 }] }, padSec: 0, minRemoveSec: 0.25 });
    expect(r.removed).toBe(1);
    expect(r.trimmedSec).toBeCloseTo(2, 5);
    // c1 左段仍在 0，右段现在应该紧跟：0+2=2 起
    const right = r.timeline.clips.filter((c) => c.trackId === 'v1').sort((a, b) => a.startTime - b.startTime);
    expect(right).toHaveLength(3);
    expect(right[0].startTime).toBeCloseTo(0, 5);
    expect(right[1].startTime).toBeCloseTo(2, 5);
    expect(right[1].startTime + clipEffectiveDuration(right[1])).toBeCloseTo(8, 5);
    expect(right[2].startTime).toBeCloseTo(8, 5); // c2 左移 2s 闭合
  });

  it('执行：同一片段多个窗（右→左处理，坐标稳定）', () => {
    const c1 = makeClip({ id: 'c1', startTime: 0, duration: 12 });
    const tl = makeTimeline([c1]);
    const r = removeSilenceOnTimeline(tl, {
      padSec: 0,
      minRemoveSec: 0.25,
      windowsByClip: { c1: [{ start: 1, end: 2 }, { start: 5, end: 7 }, { start: 10, end: 11 }] },
    });
    expect(r.removed).toBe(3);
    expect(r.trimmedSec).toBeCloseTo(4, 5);
    // 剩余总时长 = 12 - 4 = 8
    const total = r.timeline.clips
      .filter((c) => c.trackId === 'v1')
      .reduce((acc, c) => acc + (c.duration - c.trimStart - c.trimEnd) / c.speed, 0);
    expect(total).toBeCloseTo(8, 5);
    const starts = r.timeline.clips.filter((c) => c.trackId === 'v1').map((c) => c.startTime).sort((a, b) => a - b);
    expect(starts).toEqual([0, 1, 4, 7]);
  });

  it('执行：直通片段尾的窗（无第二刀）', () => {
    const c1 = makeClip({ id: 'c1', startTime: 0, duration: 10 });
    const c2 = makeClip({ id: 'c2', startTime: 10, duration: 4 });
    const tl = makeTimeline([c1, c2]);
    const r = removeSilenceOnTimeline(tl, { padSec: 0, windowsByClip: { c1: [{ start: 8, end: 10 }] } });
    expect(r.removed).toBe(1);
    const vclips = r.timeline.clips.filter((c) => c.trackId === 'v1');
    expect(vclips).toHaveLength(2); // c1 前段 + c2
    const c2n = vclips.find((c) => c.id === 'c2')!;
    expect(c2n.startTime).toBeCloseTo(8, 5);
  });

  it('执行：删掉带转场的中段后悬空转场被清理', () => {
    const c1 = makeClip({ id: 'c1', startTime: 0, duration: 10 });
    const c2 = makeClip({ id: 'c2', trackId: 'a1', startTime: 0, duration: 10 });
    const tl = { ...makeTimeline([c1, c2]), transitions: [{ id: 't1', type: 'dissolve', duration: 0.5, clipAId: 'c1', clipBId: 'gone' }] };
    const r = removeSilenceOnTimeline(tl as Timeline, { padSec: 0, windowsByClip: { c1: [{ start: 2, end: 4 }] } });
    expect(r.timeline.transitions?.some((t) => t.id === 't1')).toBe(false);
  });

  it('字幕平移：删除区间之前的 cue 左移、区间内 cue 删除、跨切点 cue 吸附', () => {
    const cues = [
      { start: 0, end: 1 },     // 全部在删除区间 [2,4] 之前 → 不变
      { start: 5, end: 6 },     // 之后 → 左移 2
      { start: 2.2, end: 3.8 }, // 全部在区间内 → 删除
      { start: 3, end: 5 },     // 起点在区间内 → 吸附 4 起
    ];
    const out = shiftCuesPastRemovals(cues, [{ start: 2, end: 4 }]);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ start: 0, end: 1 });
    expect(out[1].start).toBeCloseTo(3, 5);
    expect(out[1].end).toBeCloseTo(4, 5);
    expect(out[2].start).toBeCloseTo(2, 5);
    expect(out[2].end).toBeCloseTo(3, 5);
  });

  it('字幕平移：多删除区间按序累计位移', () => {
    const cues = [{ start: 10, end: 12 }];
    const out = shiftCuesPastRemovals(cues, [{ start: 2, end: 4 }, { start: 6, end: 7 }]);
    expect(out[0].start).toBeCloseTo(7, 5);
    expect(out[0].end).toBeCloseTo(9, 5);
  });
});
