import { describe, it, expect } from 'vitest';
import {
  calculateTimelineDuration,
  addClipToTrack,
  addClipToTrackAutoStack,
  stackClipsAboveConflicts,
  removeClip,
  moveClip,
  trimClip,
  splitClip,
  addTrack,
  removeTrack,
  rippleTrim,
  rollTrim,
  slipClip,
  slideClip,
  trackSelectForward,
  duplicateClip,
  updateTrack,
  clipsOnTrack,
  clipAtTime,
  createDefaultTimeline,
  snapToHalfSecond,
  splitAllTracks,
  trimEdgeAtTime,
  interpolateProperty,
  addKeyframe,
  removeKeyframe,
  moveKeyframe,
  addTransition,
  removeTransition,
  applyDissolveBetween,
  setTransitionDuration,
  applyTransitionToAll,
  resolveTransitionJunction,
  updateTransition,
  updateClipProperties,
  fadeEnvelope,
  setClipFade,
} from '@/lib/editor/timeline-operations';
import type { Timeline, Track, Clip, Keyframe } from '@/types/timeline';

function makeTimeline(overrides?: Partial<Timeline>): Timeline {
  return {
    id: 'tl-1',
    name: 'Timeline 1',
    tracks: [
      { id: 'v1', name: 'V1', kind: 'video', color: '#e74c3c', muted: false, solo: false, locked: false, visible: true, volume: 1 },
      { id: 'a1', name: 'A1', kind: 'audio', color: '#2ecc71', muted: false, solo: false, locked: false, visible: true, volume: 1 },
    ],
    clips: [],
    duration: 0,
    transitions: [],
    ...overrides,
  };
}

function makeClip(overrides?: Partial<Clip>): Clip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    trackId: 'v1',
    name: 'Clip 1',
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
  };
}

describe('calculateTimelineDuration', () => {
  it('returns 0 for empty timeline', () => {
    expect(calculateTimelineDuration(makeTimeline())).toBe(0);
  });

  it('calculates from clip end times', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ startTime: 0, duration: 5 }),
        makeClip({ id: 'clip-2', startTime: 8, duration: 4, trimEnd: 1 }),
      ],
    });
    expect(calculateTimelineDuration(tl)).toBe(11);
  });
});

describe('addClipToTrack', () => {
  it('adds linked video and audio clips to the flat clips array', () => {
    const tl = makeTimeline();
    const result = addClipToTrack(tl, 'v1', { id: 'a1', name: 'test.mp4', type: 'video', url: '', duration: 5, createdAt: '' } as any, 2);
    expect(result.clips).toHaveLength(2);
    expect(result.clips.find((clip) => clip.trackId === 'v1')?.startTime).toBe(2);
    expect(result.clips.find((clip) => clip.trackId === 'a1')?.startTime).toBe(2);
    expect(result.duration).toBe(7);
  });

  it('uses the five-second still-image default when metadata duration is zero', () => {
    const tl = makeTimeline();
    const result = addClipToTrack(tl, 'v1', {
      id: 'still-1', name: 'still.png', type: 'image', url: '', duration: 0, createdAt: '',
    } as any, 1);
    expect(result.clips[0].duration).toBe(5);
    expect(result.duration).toBe(6);
  });
});

describe('addClipToTrackAutoStack', () => {
  const videoAsset = { id: 'as-1', name: 'test.mp4', type: 'video', url: '', duration: 5, createdAt: '' } as any;

  it('places the clip on the target track when there is no overlap', () => {
    const tl = makeTimeline();
    const { timeline: result, trackId } = addClipToTrackAutoStack(tl, 'v1', videoAsset, 2);
    expect(trackId).toBe('v1');
    expect(result.tracks.filter((t) => t.kind === 'video')).toHaveLength(1);
  });

  it('creates a new track above when the clip overlaps an existing one', () => {
    let tl = makeTimeline();
    const first = addClipToTrackAutoStack(tl, 'v1', videoAsset, 0);
    tl = first.timeline;
    const second = addClipToTrackAutoStack(tl, 'v1', { ...videoAsset, id: 'as-2' }, 2);
    expect(second.trackId).not.toBe('v1');
    const videoTracks = tl.tracks.filter((t) => t.kind === 'video');
    const newTracks = second.timeline.tracks.filter((t) => t.kind === 'video').length;
    // 新轨应紧邻 v1 之后（addTrackAbove 语义）且只多出一条
    expect(newTracks).toBe(videoTracks.length + 1);
    // 原 v1 片段不受影响
    expect(second.timeline.clips.filter((c) => c.trackId === 'v1' && c.assetId === 'as-1')).toHaveLength(1);
  });

  it('stacks a third overlapping clip one more track higher', () => {
    let tl = makeTimeline();
    const a = addClipToTrackAutoStack(tl, 'v1', videoAsset, 0);
    const b = addClipToTrackAutoStack(a.timeline, 'v1', { ...videoAsset, id: 'as-2' }, 2);
    const c = addClipToTrackAutoStack(b.timeline, 'v1', { ...videoAsset, id: 'as-3' }, 4);
    expect(new Set([b.trackId, c.trackId]).size).toBe(2);
    expect(c.trackId).not.toBe('v1');
  });

  it('reuses an existing free track of the same kind instead of creating a new one', () => {
    // v1 占用 0-5，v2 占用 10-15；放到 v2 的 12s 处只与 v2 重叠 → 应落到空闲的 v1，不新建轨道
    const mkTrack = (id: string, kind: 'video' | 'audio'): any => ({
      id, name: id.toUpperCase(), kind, color: '', muted: false, solo: false, locked: false, visible: true, volume: 1,
    });
    const mkClip = (id: string, trackId: string, startTime: number): any => ({
      id, assetId: `asset-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
    });
    const tl = makeTimeline({
      tracks: [mkTrack('v1', 'video'), mkTrack('v2', 'video'), mkTrack('a1', 'audio')],
      clips: [mkClip('v1a', 'v1', 0), mkClip('v2a', 'v2', 10), mkClip('a1a', 'a1', 0)],
    });
    const before = tl.tracks.length;
    const result = addClipToTrackAutoStack(tl, 'v2', videoAsset, 12);
    expect(result.trackId).toBe('v1');
    expect(result.timeline.tracks.length).toBe(before);
    // 放在 2s：视频 2-7 与 v1(0-5) 冲突、v2(10-15) 空闲 → 落 v2；
    // 但联动音频 2-7 与 a1(0-5) 冲突且无其他音频轨 → 新建一条音频轨（音视频同时退让）
    const result2 = addClipToTrackAutoStack(tl, 'v1', { ...videoAsset, id: 'as-9' }, 2);
    expect(result2.trackId).toBe('v2');
    expect(result2.timeline.tracks.filter((t) => t.kind === 'video').length).toBe(2);
    expect(result2.timeline.tracks.filter((t) => t.kind === 'audio').length).toBe(2);
  });

  it('returns the linked audio to the bottom audio track when the video fits back on v1', () => {
    // 视频在 V2、音频在 A2（此前被挤上去），A1 空着：把视频拖回 V1 空档 → 两者都该回到底轨
    const mkClip = (id: string, trackId: string, startTime: number, linkedIds?: string[]): Clip => ({
      id, assetId: `asset-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
      ...(linkedIds ? { linkedClipIds: linkedIds } : {}),
    });
    const twoVideoTwoAudio = makeTimeline({
      tracks: [
        { id: 'v1', name: 'V1', kind: 'video', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'v2', name: 'V2', kind: 'video', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'a1', name: 'A1', kind: 'audio', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'a2', name: 'A2', kind: 'audio', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
      ],
      clips: [
        mkClip('v-keep', 'v1', 0),                       // v1: 0-5
        mkClip('v-move', 'v2', 12, ['a-move']),          // 拖它
        mkClip('a-move', 'a2', 12, ['v-move']),          // 它的联动音频（A1 空闲）
      ],
    });
    // 模拟：视频已被移动到 v1 的 12s 处（无冲突），落定处理
    const dropped = moveClip(twoVideoTwoAudio, 'v-move', 'v1', 12);
    const result = stackClipsAboveConflicts(dropped, ['v-move', 'a-move'], 'v-move');
    expect(result.clips.find((c) => c.id === 'v-move')!.trackId).toBe('v1');
    expect(result.clips.find((c) => c.id === 'a-move')!.trackId).toBe('a1');
  });
});

describe('trimEdgeAtTime (剪映入点/出点删除)', () => {
  const mk = (): Timeline => {
    let tl = makeTimeline();
    tl = addClipToTrack(tl, 'v1', { id: 'as-1', name: 'A', type: 'video', url: '', duration: 10 } as any, 0);
    tl = addClipToTrack(tl, 'v1', { id: 'as-2', name: 'B', type: 'video', url: '', duration: 10 } as any, 10);
    return tl;
  };

  it('trim-in deletes clip head up to playhead and pulls following clips left', () => {
    const tl = mk();
    const vids = () => tl0.clips.filter((c) => c.trackId === 'v1').sort((a, b) => a.startTime - b.startTime);
    const tl0 = trimEdgeAtTime(tl, 4, 'in');
    const v = vids();
    // A 的 0-4 被删，剩余从 0 开始（涟漪闭合）；B 左移 4s
    expect(v[0].startTime).toBe(0);
    expect(v[0].trimStart).toBeCloseTo(4);
    expect(v[1].startTime).toBeCloseTo(6);
  });

  it('trim-out deletes from playhead to clip end and pulls right clips left', () => {
    const tl0b = mk();
    const after = trimEdgeAtTime(tl0b, 16, 'out');
    const v = after.clips.filter((c) => c.trackId === 'v1').sort((a, b) => a.startTime - b.startTime);
    // B(10-20) 的 16-20 删掉，A 不动
    expect(v[0].startTime).toBe(0);
    expect(v[1].startTime).toBeCloseTo(10);
    expect(v[1].trimEnd).toBeCloseTo(4);
  });

  it('respects explicit clipIds selection', () => {
    const base = mk();
    const only = base.clips.filter((c) => c.trackId === 'v1').sort((a, b) => a.startTime - b.startTime)[1];
    const after = trimEdgeAtTime(base, 12, 'in', [only.id]);
    const v = after.clips.filter((c) => c.trackId === 'v1').sort((a, b) => a.startTime - b.startTime);
    // 只删 B 的入点段（10-12），A 不受影响
    expect(v[0].startTime).toBe(0);
    expect(v[0].trimStart).toBe(0);
    expect(v[1].startTime).toBeCloseTo(8);
    expect(v[1].trimStart).toBeCloseTo(2);
  });
});

describe('stackClipsAboveConflicts', () => {
  it('multi-clip group drag: overlapping members split across free tracks, not stacked per-clip', () => {
    const mkTrack = (id: string, kind: 'video' | 'audio'): any => ({
      id, name: id.toUpperCase(), kind, color: '#fff', muted: false, solo: false, locked: false, visible: true, volume: 1,
    });
    const mkVid = (id: string, trackId: string, startTime: number): any => ({
      id, assetId: `as-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
    });
    // V1 上 10-15、V2 上 12-17 两个片段成组拖到 0s；固定障碍在 0-3
    let tl: Timeline = {
      id: 'tl', name: 't', duration: 30, transitions: [],
      tracks: [mkTrack('v1', 'video'), mkTrack('v2', 'video'), mkTrack('a1', 'audio')],
      clips: [mkVid('a', 'v1', 10), mkVid('b', 'v2', 12), mkVid('obs', 'v1', 0)],
    };
    // 模拟拖动后的位置：a、b 都落到 0-5，互相重叠、b 还与 obs(0-3) 冲突
    tl = moveClip(tl, 'a', 'v1', 0);
    tl = moveClip(tl, 'b', 'v2', 0);
    const out = stackClipsAboveConflicts(tl, ['a', 'b'], 'a');
    const ca = out.clips.find((c) => c.id === 'a')!;
    const cb = out.clips.find((c) => c.id === 'b')!;
    // a 优先落位：v1 被 obs 挡 → 落空闲 v2；b 随后：v1 与 obs 撞、v2 与已落位的 a 撞 → 新建轨
    expect(ca.trackId).toBe('v2');
    expect(cb.trackId).not.toBe('v1');
    expect(cb.trackId).not.toBe('v2');
  });

  it('multi-clip group without mutual overlap keeps everyone on one track (own ghosts do not block)', () => {
    const mkTrack = (id: string, kind: 'video' | 'audio'): any => ({
      id, name: id.toUpperCase(), kind, color: '#fff', muted: false, solo: false, locked: false, visible: true, volume: 1,
    });
    const mkVid = (id: string, trackId: string, startTime: number): any => ({
      id, assetId: `as-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
    });
    let tl: Timeline = {
      id: 'tl', name: 't', duration: 30, transitions: [],
      tracks: [mkTrack('v1', 'video'), mkTrack('v2', 'video')],
      clips: [mkVid('a', 'v1', 20), mkVid('b', 'v1', 25)],
    };
    // 两个片段成组拖到 v2 上相邻不重叠：应都留在 v2，不被彼此原位/新位的"幽灵"挤开
    tl = moveClip(tl, 'a', 'v2', 0);
    tl = moveClip(tl, 'b', 'v2', 5);
    const out = stackClipsAboveConflicts(tl, ['a', 'b'], 'a');
    expect(out.clips.find((c) => c.id === 'a')!.trackId).toBe('v2');
    expect(out.clips.find((c) => c.id === 'b')!.trackId).toBe('v2');
    // 组员全部离开 v1 → v1 空轨被清理，只剩 v2（没有为避让新建轨）
    expect(out.tracks.filter((t) => t.kind === 'video').map((t) => t.id)).toEqual(['v2']);
  });

  it('prefers the pre-avoidance track when supplied (drag back = return home)', () => {
    const mkTrack = (id: string, kind: 'video' | 'audio'): any => ({
      id, name: id.toUpperCase(), kind, color: '#fff', muted: false, solo: false, locked: false, visible: true, volume: 1,
    });
    const mkVid = (id: string, trackId: string, startTime: number): any => ({
      id, assetId: `as-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
    });
    // 片段 a 现在在 v2（上次被避让挤上来的），obs 在 v1 的 10-15 挡着它
    const tl: Timeline = {
      id: 'tl', name: 't', duration: 30, transitions: [],
      tracks: [mkTrack('v1', 'video'), mkTrack('v2', 'video'), mkTrack('a1', 'audio')],
      clips: [mkVid('a', 'v2', 0), mkVid('obs', 'v1', 10)],
    };
    // 无偏好：a(0-5) 在 v2 无冲突 → 保持 v2
    const plain = stackClipsAboveConflicts(tl, ['a'], 'a');
    expect(plain.clips.find((c) => c.id === 'a')!.trackId).toBe('v2');
    // 有偏好回 v1（0-5 空档）：a 应回位 v1，v2 空轨被清理
    const back = stackClipsAboveConflicts(tl, ['a'], 'a', new Map([['a', 'v1']]));
    expect(back.clips.find((c) => c.id === 'a')!.trackId).toBe('v1');
    // 偏好轨被占时不硬塞：a 在 10-15 与 obs 撞 → 回不去就留在别处
    const tl2: Timeline = {
      ...tl,
      clips: [mkVid('a', 'v2', 10), mkVid('obs', 'v1', 10)],
    };
    const blocked = stackClipsAboveConflicts(tl2, ['a'], 'a', new Map([['a', 'v1']]));
    expect(blocked.clips.find((c) => c.id === 'a')!.trackId).not.toBe('v1');
  });

  it('deletes tracks left empty after the clip moves away', () => {
    const mkTrack = (id: string, kind: 'video' | 'audio'): any => ({
      id, name: id.toUpperCase(), kind, color: '', muted: false, solo: false, locked: false, visible: true, volume: 1,
    });
    const mkClip = (id: string, trackId: string, startTime: number): any => ({
      id, assetId: `asset-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
    });
    // v1 上片段挪到 v2 后，v1 变空 → 应被删掉
    const tl = makeTimeline({
      tracks: [mkTrack('v1', 'video'), mkTrack('v2', 'video'), mkTrack('a1', 'audio')],
      clips: [mkClip('v-move', 'v1', 0)],
    });
    const dropped = moveClip(tl, 'v-move', 'v2', 10);
    const result = stackClipsAboveConflicts(dropped, ['v-move'], 'v-move');
    expect(result.tracks.map((t) => t.id)).not.toContain('v1');
    expect(result.clips.find((c) => c.id === 'v-move')!.trackId).toBe('v2');
    // 空但唯一的轨不删（保底主轨）：a1 没片段也应保留
    expect(result.tracks.some((t) => t.id === 'a1')).toBe(true);
  });

  it('moves an overlapping dragged clip onto a new track above, leaving others untouched', () => {
    const mkClip = (id: string, trackId: string, startTime: number, linkedIds?: string[]): Clip => ({
      id, assetId: `asset-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
      ...(linkedIds ? { linkedClipIds: linkedIds } : {}),
    });
    const tl = makeTimeline({
      clips: [mkClip('v-keep', 'v1', 0), mkClip('v-move', 'v1', 3, ['a-move']), mkClip('a-move', 'a1', 3, ['v-move'])],
    });
    const result = stackClipsAboveConflicts(tl, ['v-move', 'a-move']);
    const moved = result.clips.find((c) => c.id === 'v-move')!;
    expect(moved.trackId).not.toBe('v1');
    // 新建了一条视频轨
    expect(result.tracks.filter((t) => t.kind === 'video').length).toBe(2);
    // 原片段还在 v1
    expect(result.clips.find((c) => c.id === 'v-keep')!.trackId).toBe('v1');
    // 联动音频在 a1 上与移动组之外无冲突时保持原位（a1 只有它自己）
    expect(result.clips.find((c) => c.id === 'a-move')!.trackId).toBe('a1');
  });

  it('pushes a linked audio clip up when it conflicts with existing audio', () => {
    const mkClip = (id: string, trackId: string, startTime: number, linkedIds?: string[]): Clip => ({
      id, assetId: `asset-${id}`, trackId, name: id, startTime, duration: 5,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false, keyframes: [],
      ...(linkedIds ? { linkedClipIds: linkedIds } : {}),
    });
    const tl = makeTimeline({
      clips: [
        mkClip('v-move', 'v1', 10, ['a-move']),
        mkClip('a-move', 'a1', 10, ['v-move']),
        mkClip('a-keep', 'a1', 12),
      ],
    });
    const result = stackClipsAboveConflicts(tl, ['v-move', 'a-move']);
    // v1 上 10s 处无冲突（v1 只有 v-move），不动
    expect(result.clips.find((c) => c.id === 'v-move')!.trackId).toBe('v1');
    // a1 上 a-move 与 a-keep 重叠 → 挤到新的音频轨
    const aMove = result.clips.find((c) => c.id === 'a-move')!;
    expect(aMove.trackId).not.toBe('a1');
    expect(result.tracks.filter((t) => t.kind === 'audio').length).toBe(2);
    expect(result.clips.find((c) => c.id === 'a-keep')!.trackId).toBe('a1');
  });
});

describe('removeClip', () => {
  it('removes clip by id', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const result = removeClip(tl, 'clip-1');
    expect(result.clips).toHaveLength(0);
  });
});

describe('moveClip', () => {
  it('moves clip to new time and track', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const result = moveClip(tl, 'clip-1', 'a1', 5);
    expect(result.clips[0].trackId).toBe('a1');
    expect(result.clips[0].startTime).toBe(5);
  });

  it('linked audio follows video to a counterpart track (same rank shift)', () => {
    const tl = makeTimeline({
      tracks: [
        { id: 'v1', name: 'V1', kind: 'video', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'v2', name: 'V2', kind: 'video', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'a1', name: 'A1', kind: 'audio', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
        { id: 'a2', name: 'A2', kind: 'audio', color: '', muted: false, solo: false, locked: false, visible: true, volume: 1 },
      ],
      clips: [
        makeClip({ id: 'vid', trackId: 'v1', linkedClipIds: ['aud'] }),
        makeClip({ id: 'aud', trackId: 'a1', linkedClipIds: ['vid'] }),
      ],
    });
    // 拖视频从 V1 上移到 V2：联动音频应从 A1 平移一格到 A2（视觉远离视频区方向）
    const result = moveClip(tl, 'vid', 'v2', 3);
    const vid = result.clips.find((c) => c.id === 'vid')!;
    const aud = result.clips.find((c) => c.id === 'aud')!;
    expect(vid.trackId).toBe('v2');
    expect(vid.startTime).toBe(3);
    expect(aud.trackId).toBe('a2');
    expect(aud.startTime).toBe(3);
  });

  it('clamps startTime to 0', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const result = moveClip(tl, 'clip-1', 'v1', -3);
    expect(result.clips[0].startTime).toBe(0);
  });
});

describe('trimClip', () => {
  it('updates trimStart and trimEnd', () => {
    const tl = makeTimeline({ clips: [makeClip({ duration: 10 })] });
    const result = trimClip(tl, 'clip-1', 2, 3);
    expect(result.clips[0].trimStart).toBe(2);
    expect(result.clips[0].trimEnd).toBe(3);
  });

  it('clamps to 0', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const result = trimClip(tl, 'clip-1', -1, -2);
    expect(result.clips[0].trimStart).toBe(0);
    expect(result.clips[0].trimEnd).toBe(0);
  });
});

describe('splitClip', () => {
  it('splits clip at given time', () => {
    const tl = makeTimeline({ clips: [makeClip({ startTime: 0, duration: 10 })] });
    const result = splitClip(tl, 'clip-1', 4);
    expect(result.clips).toHaveLength(2);
    const first = result.clips.find(c => c.id === 'clip-1')!;
    expect(first.trimEnd).toBe(6);
    const second = result.clips.find(c => c.id !== 'clip-1')!;
    expect(second.startTime).toBe(4);
    expect(second.trimStart).toBe(4);
  });

  it('does nothing if split time is outside clip', () => {
    const tl = makeTimeline({ clips: [makeClip({ startTime: 2, duration: 5 })] });
    const result = splitClip(tl, 'clip-1', 0);
    expect(result.clips).toHaveLength(1);
  });
});

describe('addTrack', () => {
  it('adds a video track', () => {
    const tl = makeTimeline();
    const result = addTrack(tl, 'video');
    expect(result.tracks).toHaveLength(3);
    const newTrack = result.tracks.find(t => t.name === 'V2');
    expect(newTrack).toBeDefined();
    expect(newTrack!.kind).toBe('video');
  });

  it('adds an audio track', () => {
    const tl = makeTimeline();
    const result = addTrack(tl, 'audio');
    const newTrack = result.tracks.find(t => t.name === 'A2');
    expect(newTrack).toBeDefined();
    expect(newTrack!.kind).toBe('audio');
  });
});

describe('removeTrack', () => {
  it('removes track and its clips', () => {
    const tl = makeTimeline({ clips: [makeClip({ trackId: 'v1' })] });
    const result = removeTrack(tl, 'v1');
    expect(result.tracks).toHaveLength(1);
    expect(result.clips).toHaveLength(0);
  });

  it('does not remove last track of a kind', () => {
    const tl = makeTimeline();
    const result = removeTrack(tl, 'v1');
    expect(result.tracks.filter(t => t.kind === 'video')).toHaveLength(1);
  });
});

describe('rippleTrim', () => {
  it('trims clip and shifts subsequent clips', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', startTime: 0, duration: 5 }),
        makeClip({ id: 'c2', startTime: 5, duration: 5 }),
        makeClip({ id: 'c3', startTime: 10, duration: 5 }),
      ],
    });
    // Trim 2 seconds from right edge of c1 → subsequent clips shift left by 2
    const result = rippleTrim(tl, 'c1', 'right', -2);
    expect(result.clips.find(c => c.id === 'c1')!.trimEnd).toBe(2);
    expect(result.clips.find(c => c.id === 'c2')!.startTime).toBe(3);
    expect(result.clips.find(c => c.id === 'c3')!.startTime).toBe(8);
  });

  it('trims clip left edge and shifts subsequent clips', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', startTime: 0, duration: 5 }),
        makeClip({ id: 'c2', startTime: 5, duration: 5 }),
      ],
    });
    const result = rippleTrim(tl, 'c2', 'left', 1);
    const c2 = result.clips.find(c => c.id === 'c2')!;
    expect(c2.trimStart).toBe(1);
    expect(c2.startTime).toBe(5);
  });
});

describe('rollTrim', () => {
  it('adjusts cut point between adjacent clips', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', startTime: 0, duration: 10, trimEnd: 5 }),
        makeClip({ id: 'c2', startTime: 5, duration: 10, trimStart: 0 }),
      ],
    });
    const result = rollTrim(tl, 'c1', 'c2', 2);
    expect(result.clips.find(c => c.id === 'c1')!.trimEnd).toBe(3);
    expect(result.clips.find(c => c.id === 'c2')!.trimStart).toBe(2);
    expect(result.clips.find(c => c.id === 'c2')!.startTime).toBe(7);
  });
});

describe('slipClip', () => {
  it('shifts trim window without moving clip', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', startTime: 2, duration: 10, trimStart: 1, trimEnd: 1 })],
    });
    const result = slipClip(tl, 'c1', 2);
    const c = result.clips.find(c => c.id === 'c1')!;
    expect(c.trimStart).toBe(2); // 1 + clamped(1)
    expect(c.trimEnd).toBe(0);   // 1 - clamped(1)
  });

  it('clamps slip to available source', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', duration: 10, trimStart: 0, trimEnd: 0 })],
    });
    const result = slipClip(tl, 'c1', 5);
    const c = result.clips.find(c => c.id === 'c1')!;
    expect(c.trimStart).toBe(0);
    expect(c.trimEnd).toBe(0);
  });
});

describe('slideClip', () => {
  it('moves clip and adjusts neighbor trim points', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', startTime: 0, duration: 10, trimEnd: 5 }),
        makeClip({ id: 'c2', startTime: 5, duration: 10, trimStart: 0, trimEnd: 5 }),
        makeClip({ id: 'c3', startTime: 10, duration: 10, trimStart: 0 }),
      ],
    });
    const result = slideClip(tl, 'c2', 2);
    expect(result.clips.find(c => c.id === 'c1')!.trimEnd).toBe(3);
    expect(result.clips.find(c => c.id === 'c2')!.startTime).toBe(7);
    expect(result.clips.find(c => c.id === 'c3')!.trimStart).toBe(2);
    expect(result.clips.find(c => c.id === 'c3')!.startTime).toBe(12);
  });
});

describe('trackSelectForward', () => {
  it('selects clip and all clips after it on the same track', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 5 }),
        makeClip({ id: 'c3', trackId: 'v1', startTime: 10 }),
        makeClip({ id: 'c4', trackId: 'a1', startTime: 5 }),
      ],
    });
    const ids = trackSelectForward(tl, 'c2');
    expect(ids).toEqual(new Set(['c2', 'c3']));
    expect(ids.has('c1')).toBe(false);
    expect(ids.has('c4')).toBe(false);
  });
});

describe('duplicateClip', () => {
  it('returns a copy of the clip with a new id at the given startTime', () => {
    const tl = makeTimeline({ clips: [makeClip({ id: 'clip-1', startTime: 0, duration: 5 })] });
    const { timeline: result, newClipId } = duplicateClip(tl, 'clip-1', 10);
    expect(result.clips).toHaveLength(2);
    expect(newClipId).not.toBeNull();
    expect(newClipId).not.toBe('clip-1');
    const copy = result.clips.find(c => c.id === newClipId)!;
    expect(copy.startTime).toBe(10);
    expect(copy.assetId).toBe('asset-1');
    expect(copy.duration).toBe(5);
  });

  it('clamps duplicate startTime to 0', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const { timeline: result, newClipId } = duplicateClip(tl, 'clip-1', -5);
    const copy = result.clips.find(c => c.id === newClipId)!;
    expect(copy.startTime).toBe(0);
  });

  it('returns original timeline and null newClipId when clip is not found', () => {
    const tl = makeTimeline({ clips: [makeClip()] });
    const { timeline: result, newClipId } = duplicateClip(tl, 'nonexistent', 5);
    expect(result.clips).toHaveLength(1);
    expect(newClipId).toBeNull();
  });

  it('updates timeline duration to reflect the duplicated clip', () => {
    const tl = makeTimeline({ clips: [makeClip({ startTime: 0, duration: 5 })] });
    const { timeline: result } = duplicateClip(tl, 'clip-1', 20);
    expect(result.duration).toBe(25);
  });
});

describe('updateTrack', () => {
  it('toggles the muted flag on a track', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'v1', { muted: true });
    const track = result.tracks.find(t => t.id === 'v1')!;
    expect(track.muted).toBe(true);
  });

  it('toggles the solo flag on a track', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'a1', { solo: true });
    const track = result.tracks.find(t => t.id === 'a1')!;
    expect(track.solo).toBe(true);
  });

  it('locks a track', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'v1', { locked: true });
    const track = result.tracks.find(t => t.id === 'v1')!;
    expect(track.locked).toBe(true);
  });

  it('hides a track', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'v1', { visible: false });
    const track = result.tracks.find(t => t.id === 'v1')!;
    expect(track.visible).toBe(false);
  });

  it('renames a track', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'v1', { name: 'Main Video' });
    const track = result.tracks.find(t => t.id === 'v1')!;
    expect(track.name).toBe('Main Video');
  });

  it('does not mutate other tracks', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'v1', { muted: true });
    const other = result.tracks.find(t => t.id === 'a1')!;
    expect(other.muted).toBe(false);
  });

  it('is a no-op when trackId is not found', () => {
    const tl = makeTimeline();
    const result = updateTrack(tl, 'nonexistent', { muted: true });
    expect(result.tracks).toEqual(tl.tracks);
  });
});

describe('clipsOnTrack', () => {
  it('returns only clips belonging to the given track, sorted by startTime', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c3', trackId: 'v1', startTime: 10 }),
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0 }),
        makeClip({ id: 'c2', trackId: 'a1', startTime: 2 }),
      ],
    });
    const result = clipsOnTrack(tl, 'v1');
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('c1');
    expect(result[1].id).toBe('c3');
  });

  it('returns an empty array when no clips are on the track', () => {
    const tl = makeTimeline({ clips: [] });
    expect(clipsOnTrack(tl, 'v1')).toEqual([]);
  });

  it('excludes clips from other tracks', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'a1', startTime: 0 })],
    });
    expect(clipsOnTrack(tl, 'v1')).toHaveLength(0);
  });
});

describe('clipAtTime', () => {
  it('returns the clip whose range covers the given time', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'v1', startTime: 2, duration: 6 })],
    });
    const found = clipAtTime(tl, 'v1', 5);
    expect(found).toBeDefined();
    expect(found!.id).toBe('c1');
  });

  it('returns undefined when no clip covers the time', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'v1', startTime: 2, duration: 3 })],
    });
    expect(clipAtTime(tl, 'v1', 0)).toBeUndefined();
    expect(clipAtTime(tl, 'v1', 5)).toBeUndefined();
  });

  it('returns undefined when querying a different track', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 })],
    });
    expect(clipAtTime(tl, 'a1', 5)).toBeUndefined();
  });

  it('matches exactly at startTime but not at the end boundary', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'v1', startTime: 4, duration: 4 })],
    });
    expect(clipAtTime(tl, 'v1', 4)).toBeDefined();
    expect(clipAtTime(tl, 'v1', 8)).toBeUndefined();
  });
});

describe('createDefaultTimeline', () => {
  it('creates a timeline with the given name', () => {
    const tl = createDefaultTimeline('My Film');
    expect(tl.name).toBe('My Film');
  });

  it('has a non-empty generated id', () => {
    const tl = createDefaultTimeline('Test');
    expect(tl.id).toBeTruthy();
  });

  it('starts with 4 tracks: 2 video and 2 audio', () => {
    const tl = createDefaultTimeline('Test');
    expect(tl.tracks).toHaveLength(4);
    expect(tl.tracks.filter(t => t.kind === 'video')).toHaveLength(2);
    expect(tl.tracks.filter(t => t.kind === 'audio')).toHaveLength(2);
  });

  it('has track names V1, V2, A1, A2', () => {
    const tl = createDefaultTimeline('Test');
    const names = tl.tracks.map(t => t.name);
    expect(names).toContain('V1');
    expect(names).toContain('V2');
    expect(names).toContain('A1');
    expect(names).toContain('A2');
  });

  it('starts with no clips and duration 0', () => {
    const tl = createDefaultTimeline('Test');
    expect(tl.clips).toHaveLength(0);
    expect(tl.duration).toBe(0);
  });

  it('generates unique ids for each call', () => {
    const tl1 = createDefaultTimeline('A');
    const tl2 = createDefaultTimeline('B');
    expect(tl1.id).not.toBe(tl2.id);
  });
});

describe('snapToHalfSecond', () => {
  it('rounds 0.3 up to 0.5', () => {
    expect(snapToHalfSecond(0.3)).toBe(0.5);
  });

  it('rounds 0.4 up to 0.5', () => {
    expect(snapToHalfSecond(0.4)).toBe(0.5);
  });

  it('leaves an exact half-second value unchanged', () => {
    expect(snapToHalfSecond(2.5)).toBe(2.5);
  });

  it('leaves an exact whole-second value unchanged', () => {
    expect(snapToHalfSecond(3)).toBe(3);
  });

  it('rounds 1.7 down to 1.5', () => {
    expect(snapToHalfSecond(1.7)).toBe(1.5);
  });

  it('rounds 1.2 down to 1', () => {
    expect(snapToHalfSecond(1.2)).toBe(1);
  });

  it('handles 0', () => {
    expect(snapToHalfSecond(0)).toBe(0);
  });
});

describe('splitAllTracks', () => {
  it('splits clips on all unlocked tracks at the given time', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'c2', trackId: 'a1', startTime: 2, duration: 8 }),
      ],
    });
    const result = splitAllTracks(tl, 5);
    const v1Clips = result.clips.filter((c) => c.trackId === 'v1');
    expect(v1Clips).toHaveLength(2);
    expect(v1Clips[0].trimEnd).toBe(5);
    expect(v1Clips[1].startTime).toBe(5);
    const a1Clips = result.clips.filter((c) => c.trackId === 'a1');
    expect(a1Clips).toHaveLength(2);
  });

  it('skips locked tracks', () => {
    const tl = makeTimeline({
      tracks: [
        { id: 'v1', name: 'V1', kind: 'video', color: '#e74c3c', muted: false, solo: false, locked: true, visible: true, volume: 1 },
        { id: 'a1', name: 'A1', kind: 'audio', color: '#2ecc71', muted: false, solo: false, locked: false, visible: true, volume: 1 },
      ],
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'c2', trackId: 'a1', startTime: 0, duration: 10 }),
      ],
    });
    const result = splitAllTracks(tl, 5);
    expect(result.clips.filter((c) => c.trackId === 'v1')).toHaveLength(1);
    expect(result.clips.filter((c) => c.trackId === 'a1')).toHaveLength(2);
  });

  it('does nothing if no clips overlap the split time', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 3 })],
    });
    const result = splitAllTracks(tl, 5);
    expect(result.clips).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------
   Keyframe & Transition Operations (Task 2)
   ------------------------------------------------------------------ */

describe('interpolateProperty', () => {
  it('returns static clip value when no keyframes exist', () => {
    const clip = makeClip({ opacity: 0.5, keyframes: [] });
    expect(interpolateProperty(clip, 'opacity', 2)).toBe(0.5);
  });

  it('returns single keyframe value at any time', () => {
    const clip = makeClip({ opacity: 0.5, keyframes: [{ time: 1, property: 'opacity', value: 0.8 }] });
    expect(interpolateProperty(clip, 'opacity', 0)).toBe(0.8);
    expect(interpolateProperty(clip, 'opacity', 5)).toBe(0.8);
  });

  it('linearly interpolates between two keyframes', () => {
    const clip = makeClip({
      opacity: 1,
      keyframes: [
        { time: 0, property: 'opacity', value: 0 },
        { time: 4, property: 'opacity', value: 1 },
      ],
    });
    expect(interpolateProperty(clip, 'opacity', 2)).toBeCloseTo(0.5);
  });

  it('holds first keyframe value before it', () => {
    const clip = makeClip({
      opacity: 1,
      keyframes: [
        { time: 2, property: 'opacity', value: 0.3 },
        { time: 4, property: 'opacity', value: 0.7 },
      ],
    });
    expect(interpolateProperty(clip, 'opacity', 0)).toBeCloseTo(0.3);
  });

  it('holds last keyframe value after it', () => {
    const clip = makeClip({
      opacity: 1,
      keyframes: [
        { time: 0, property: 'opacity', value: 0.3 },
        { time: 2, property: 'opacity', value: 0.7 },
      ],
    });
    expect(interpolateProperty(clip, 'opacity', 5)).toBeCloseTo(0.7);
  });

  it('only considers keyframes for the requested property', () => {
    const clip = makeClip({
      opacity: 1,
      volume: 0.5,
      keyframes: [
        { time: 0, property: 'volume', value: 0 },
        { time: 4, property: 'volume', value: 1 },
      ],
    });
    expect(interpolateProperty(clip, 'opacity', 2)).toBe(1); // static, no opacity keyframes
    expect(interpolateProperty(clip, 'volume', 2)).toBeCloseTo(0.5);
  });
});

describe('addKeyframe', () => {
  it('adds a keyframe to the specified clip', () => {
    const tl = makeTimeline({ clips: [makeClip({ keyframes: [] })] });
    const kf: Keyframe = { time: 1, property: 'opacity', value: 0.5 };
    const result = addKeyframe(tl, 'clip-1', kf);
    expect(result.clips[0].keyframes).toHaveLength(1);
    expect(result.clips[0].keyframes[0]).toEqual(kf);
  });

  it('sorts keyframes by time after adding', () => {
    const tl = makeTimeline({
      clips: [makeClip({ keyframes: [{ time: 3, property: 'opacity', value: 1 }] })],
    });
    const result = addKeyframe(tl, 'clip-1', { time: 1, property: 'opacity', value: 0 });
    expect(result.clips[0].keyframes[0].time).toBe(1);
    expect(result.clips[0].keyframes[1].time).toBe(3);
  });
});

describe('removeKeyframe', () => {
  it('removes keyframe at given index', () => {
    const tl = makeTimeline({
      clips: [makeClip({ keyframes: [
        { time: 0, property: 'opacity', value: 0 },
        { time: 2, property: 'opacity', value: 1 },
      ] })],
    });
    const result = removeKeyframe(tl, 'clip-1', 0);
    expect(result.clips[0].keyframes).toHaveLength(1);
    expect(result.clips[0].keyframes[0].time).toBe(2);
  });
});

describe('moveKeyframe', () => {
  it('moves a keyframe to a new time and re-sorts', () => {
    const tl = makeTimeline({
      clips: [makeClip({ keyframes: [
        { time: 0, property: 'opacity', value: 0 },
        { time: 2, property: 'opacity', value: 1 },
      ] })],
    });
    const result = moveKeyframe(tl, 'clip-1', 0, 3);
    expect(result.clips[0].keyframes[0].time).toBe(2);
    expect(result.clips[0].keyframes[1].time).toBe(3);
  });
});

describe('addTransition', () => {
  it('adds a fade transition to a clip', () => {
    const tl = makeTimeline({
      clips: [makeClip({ id: 'c1', startTime: 0, duration: 10, trimEnd: 2 })],
      transitions: [],
    });
    const result = addTransition(tl, {
      id: 'tr1', type: 'fadeFromBlack', duration: 1, clipAId: 'c1',
    });
    expect(result.transitions).toHaveLength(1);
    expect(result.transitions[0].id).toBe('tr1');
  });

  it('clamps dissolve duration to available handle material and shifts clipB', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10, trimEnd: 1 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10, trimStart: 0.5 }),
      ],
      transitions: [],
    });
    // Dissolve needs handle from both clips. clipA has 1s trimEnd (outgoing handle).
    // clipB has 0.5s trimStart (incoming handle). Available = min(1, 0.5) = 0.5.
    // Request 2s dissolve -> clamped to 0.5.
    const result = addTransition(tl, {
      id: 'tr1', type: 'dissolve', duration: 2, clipAId: 'c1', clipBId: 'c2',
    });
    expect(result.transitions[0].duration).toBeCloseTo(0.5);
    // clipB should be shifted left by the clamped duration to create overlap
    expect(result.clips.find(c => c.id === 'c2')!.startTime).toBeCloseTo(9.5);
  });

  it('no-ops dissolve when no handle material exists', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10, trimEnd: 0 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10, trimStart: 0 }),
      ],
      transitions: [],
    });
    const result = addTransition(tl, {
      id: 'tr1', type: 'dissolve', duration: 1, clipAId: 'c1', clipBId: 'c2',
    });
    expect(result.transitions).toHaveLength(0);
  });
});

describe('removeTransition', () => {
  it('removes a transition by id', () => {
    const tl = makeTimeline({
      clips: [makeClip()],
      transitions: [{ id: 'tr1', type: 'fadeFromBlack', duration: 1, clipAId: 'clip-1' }],
    });
    const result = removeTransition(tl, 'tr1');
    expect(result.transitions).toHaveLength(0);
  });

  it('legacy ripple saves: overlapping clipB ripples back on removal', () => {
    // 旧"涟漪存档"：B 被左移过、A 尾越过 B 起点 → 删除时整体右移回原位
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 9.5, duration: 10 }),
      ],
      transitions: [{ id: 'tr1', type: 'dissolve', duration: 0.5, clipAId: 'c1', clipBId: 'c2' }],
    });
    const result = removeTransition(tl, 'tr1');
    expect(result.transitions).toHaveLength(0);
    expect(result.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(10);
  });

  it('new model: removal moves nothing', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10 }),
      ],
      transitions: [{ id: 'tr1', type: 'dissolve', duration: 0.5, clipAId: 'c1', clipBId: 'c2' }],
    });
    const result = removeTransition(tl, 'tr1');
    expect(result.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(10);
  });
});

describe('applyDissolveBetween', () => {
  const adjacent = () =>
    makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 12, trimEnd: 2 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10, trimStart: 2 }),
      ],
      transitions: [],
    });

  it('adds a dissolve between adjacent clips and overlaps them', () => {
    const res = applyDissolveBetween(adjacent(), 'c1', 'c2', 0.5, 'tr1');
    expect(res).not.toBeNull();
    expect(res!.timeline.transitions).toHaveLength(1);
    expect(res!.timeline.transitions[0].duration).toBeCloseTo(0.5);
    // 剪映真模型：添加转场不移动任何片段
    expect(res!.timeline.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(10);
  });

  it('adds a dissolve even without handle material (JianYing semantics)', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10 }),
      ],
      transitions: [],
    });
    const res = applyDissolveBetween(tl, 'c1', 'c2', 0.5, 'tr1');
    expect(res).not.toBeNull();
    expect(res!.timeline.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(10);
  });

  it('does not move linked partner clips either (no-ripple model)', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 12, trimEnd: 2 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10, linkedClipIds: ['a2'] }),
        makeClip({ id: 'a2', trackId: 'a1', startTime: 10, duration: 10, linkedClipIds: ['c2'] }),
      ],
      transitions: [],
    });
    const res = applyDissolveBetween(tl, 'c1', 'c2', 0.5, 'tr1');
    expect(res!.timeline.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(10);
    expect(res!.timeline.clips.find((c) => c.id === 'a2')!.startTime).toBeCloseTo(10);
  });

  it('clamps duration to half of the shorter clip (JianYing rule)', () => {
    const tl = adjacent();
    const res = applyDissolveBetween(tl, 'c1', 'c2', 5, 'tr1');
    // visA = 12-0-2 = 10, visB = 10-2-0 = 8 -> max = 8/2 = 4
    expect(res!.timeline.transitions[0].duration).toBeCloseTo(4);
  });

  it('returns null for non-adjacent clips', () => {
    const tl = adjacent();
    const shifted = { ...tl, clips: tl.clips.map((c) => (c.id === 'c2' ? { ...c, startTime: 11 } : c)) };
    expect(applyDissolveBetween(shifted, 'c1', 'c2', 0.5, 'tr1')).toBeNull();
  });

  it('returns null when clips are on different tracks', () => {
    const tl = adjacent();
    const other = { ...tl, clips: tl.clips.map((c) => (c.id === 'c2' ? { ...c, trackId: 'v2' } : c)) };
    expect(applyDissolveBetween(other, 'c1', 'c2', 0.5, 'tr1')).toBeNull();
  });
});

describe('setTransitionDuration', () => {
  it('ripples content after the junction when duration changes', () => {
    // 已有转场：A 0-10，重叠 0.5，B 从 9.5 开始，其后 c3 在 19.5
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 12, trimEnd: 2 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 9.5, duration: 10 }),
        makeClip({ id: 'c3', trackId: 'v1', startTime: 19.5, duration: 5 }),
      ],
      transitions: [{ id: 'tr1', type: 'dissolve', duration: 0.5, clipAId: 'c1', clipBId: 'c2' }],
    });
    const result = setTransitionDuration(tl, 'tr1', 1.5);
    expect(result.transitions[0].duration).toBeCloseTo(1.5);
    expect(result.clips.find((c) => c.id === 'c2')!.startTime).toBeCloseTo(8.5);
    expect(result.clips.find((c) => c.id === 'c3')!.startTime).toBeCloseTo(18.5);
  });
});

describe('applyTransitionToAll', () => {
  it('replicates source transition to all clean adjacent junctions', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 12, trimEnd: 2 }),
        makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 12, trimStart: 2, trimEnd: 2 }),
        makeClip({ id: 'c3', trackId: 'v1', startTime: 18, duration: 12, trimStart: 2 }),
      ],
      transitions: [],
    });
    const first = applyDissolveBetween(tl, 'c1', 'c2', 0.5, 'tr1', 'wipeRight')!;
    const result = applyTransitionToAll(first.timeline, 'tr1', () => 'tr2');
    expect(result.transitions).toHaveLength(2);
    const tr2 = result.transitions.find((t) => t.id === 'tr2')!;
    expect(tr2.type).toBe('wipeRight');
    expect(tr2.clipAId).toBe('c2');
    expect(tr2.clipBId).toBe('c3');
  });
});

describe('resolveTransitionJunction', () => {
  const tl = () => makeTimeline({
    clips: [
      makeClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 12, trimEnd: 2 }),
      makeClip({ id: 'c2', trackId: 'v1', startTime: 10, duration: 10 }),
    ],
  });
  it('two selected adjacent clips form the junction', () => {
    expect(resolveTransitionJunction(tl(), new Set(['c1', 'c2']), 0))
      .toEqual({ clipAId: 'c1', clipBId: 'c2' });
  });
  it('one selected clip pairs with its neighbor', () => {
    expect(resolveTransitionJunction(tl(), new Set(['c1']), 0))
      .toEqual({ clipAId: 'c1', clipBId: 'c2' });
  });
  it('no selection uses the junction nearest the playhead', () => {
    expect(resolveTransitionJunction(tl(), new Set(), 9))
      .toEqual({ clipAId: 'c1', clipBId: 'c2' });
  });
  it('returns null for non-adjacent selections', () => {
    const gapped = tl();
    gapped.clips[1].startTime = 20;
    expect(resolveTransitionJunction(gapped, new Set(['c1', 'c2']), 0)).toBeNull();
  });
});

describe('updateTransition', () => {
  it('updates transition properties', () => {
    const tl = makeTimeline({
      clips: [makeClip()],
      transitions: [{ id: 'tr1', type: 'fadeFromBlack', duration: 1, clipAId: 'clip-1' }],
    });
    const result = updateTransition(tl, 'tr1', { duration: 2 });
    expect(result.transitions[0].duration).toBe(2);
  });
});

describe('updateClipProperties', () => {
  it('updates speed on a clip', () => {
    const tl = makeTimeline({ clips: [makeClip({ speed: 1 })] });
    const result = updateClipProperties(tl, 'clip-1', { speed: 2 });
    expect(result.clips[0].speed).toBe(2);
  });

  it('clamps speed to 0.25-4 range', () => {
    const tl = makeTimeline({ clips: [makeClip({ speed: 1 })] });
    expect(updateClipProperties(tl, 'clip-1', { speed: 0.1 }).clips[0].speed).toBe(0.25);
    expect(updateClipProperties(tl, 'clip-1', { speed: 10 }).clips[0].speed).toBe(4);
  });

  it('clamps opacity to 0-1', () => {
    const tl = makeTimeline({ clips: [makeClip({ opacity: 1 })] });
    expect(updateClipProperties(tl, 'clip-1', { opacity: -0.5 }).clips[0].opacity).toBe(0);
    expect(updateClipProperties(tl, 'clip-1', { opacity: 1.5 }).clips[0].opacity).toBe(1);
  });

  it('toggles flipH', () => {
    const tl = makeTimeline({ clips: [makeClip({ flipH: false })] });
    const result = updateClipProperties(tl, 'clip-1', { flipH: true });
    expect(result.clips[0].flipH).toBe(true);
  });

  it('recalculates timeline duration when speed changes', () => {
    const tl = makeTimeline({ clips: [makeClip({ startTime: 0, duration: 10, speed: 1 })] });
    const result = updateClipProperties(tl, 'clip-1', { speed: 2 });
    // effectiveDuration = 10/2 = 5, so timeline duration = 5
    expect(result.duration).toBe(5);
  });
});

describe('fadeEnvelope / setClipFade (剪映式淡入淡出)', () => {
  const fadeClip = (over: Partial<Clip> = {}): Clip => ({
    id: 'c1', assetId: 'a1', trackId: 'v1', name: 'c1',
    startTime: 0, duration: 10, trimStart: 0, trimEnd: 0,
    speed: 1, opacity: 1, volume: 1, flipH: false, flipV: false,
    keyframes: [], ...over,
  });

  it('returns 1 with no fades', () => {
    expect(fadeEnvelope(fadeClip(), 5)).toBe(1);
  });

  it('ramps 0→1 over fadeIn window', () => {
    const c = fadeClip({ fadeIn: 2 });
    expect(fadeEnvelope(c, 0)).toBe(0);
    expect(fadeEnvelope(c, 1)).toBeCloseTo(0.5);
    expect(fadeEnvelope(c, 2)).toBe(1);
    expect(fadeEnvelope(c, 5)).toBe(1);
  });

  it('ramps 1→0 over fadeOut window', () => {
    const c = fadeClip({ fadeOut: 2 });
    expect(fadeEnvelope(c, 7.9)).toBeCloseTo(1, 1);
    expect(fadeEnvelope(c, 8)).toBe(1);
    expect(fadeEnvelope(c, 9)).toBeCloseTo(0.5);
    expect(fadeEnvelope(c, 10)).toBe(0);
  });

  it('honors speed (visible duration = effective / speed)', () => {
    const c = fadeClip({ duration: 20, speed: 2, fadeIn: 2 });
    // visible duration = 10s; fade envelope uses source-time clipTime
    expect(fadeEnvelope(c, 4)).toBeCloseTo(1, 5);
  });

  it('setClipFade clamps to visible duration', () => {
    const tl = makeTimeline({ clips: [fadeClip()] });
    const withFade = setClipFade(tl, 'c1', 'in', 999);
    expect(withFade.clips[0].fadeIn).toBe(10);
    const cleared = setClipFade(withFade, 'c1', 'in', -1);
    expect(cleared.clips[0].fadeIn).toBe(0);
    const out = setClipFade(tl, 'c1', 'out', 1.5);
    expect(out.clips[0].fadeOut).toBe(1.5);
  });
});

describe('剪映式片段属性（变换/动画/调色）', () => {
  const mk = () => makeTimeline({ clips: [makeClip()] });
  it('updateClipProperties clamps transform & color props', () => {
    const tl = mk();
    const updated = updateClipProperties(tl, 'clip-1', {
      posX: 5, posY: -5, scale: 50, rotation: 200, brightness: -3, animDuration: 10,
    });
    const clip = updated.clips.find((c) => c.id === 'clip-1')!;
    expect(clip.posX).toBe(1);
    expect(clip.posY).toBe(-1);
    expect(clip.scale).toBe(10);
    expect(clip.rotation).toBe(-160); // 200 → wrapped to [-180,180)
    expect(clip.brightness).toBe(-1);
    expect(clip.animDuration).toBe(5);
  });

  it('empty animIn/animOut deletes the field', () => {
    const tl = mk();
    let updated = updateClipProperties(tl, 'clip-1', { animIn: 'fade' });
    expect(updated.clips.find((c) => c.id === 'clip-1')!.animIn).toBe('fade');
    updated = updateClipProperties(updated, 'clip-1', { animIn: '' });
    expect(updated.clips.find((c) => c.id === 'clip-1')!.animIn).toBeUndefined();
  });
});

describe('转场涟漪不破坏跨交界长音频（BGM 错位回归）', () => {
  const tlWithBgm = () => makeTimeline({
    clips: [
      makeClip({ id: 'vA', trackId: 'v1', startTime: 0, duration: 10 }),
      makeClip({ id: 'vB', trackId: 'v1', startTime: 10, duration: 10 }),
      makeClip({ id: 'bgm', trackId: 'a1', startTime: 0, duration: 20 }),
    ],
  });

  it('add transition moves/splits nothing (BGM untouched)', () => {
    const { timeline: out } = applyDissolveBetween(tlWithBgm(), 'vA', 'vB', 1, 'tr1')!;
    const audios = out.clips.filter((c) => c.trackId === 'a1');
    expect(audios).toHaveLength(1); // 不切分
    expect(audios[0].startTime).toBeCloseTo(0, 5);
    expect(out.clips.find((c) => c.id === 'vB')!.startTime).toBeCloseTo(10, 5);
  });

  it('remove transition moves nothing, audio still aligned', () => {
    const { timeline: added } = applyDissolveBetween(tlWithBgm(), 'vA', 'vB', 1, 'tr1')!;
    const removed = removeTransition(added, 'tr1');
    expect(removed.clips.find((c) => c.id === 'vB')!.startTime).toBeCloseTo(10, 5);
    expect(removed.clips.find((c) => c.id === 'bgm')!.startTime).toBeCloseTo(0, 5);
  });

  it('remove works for non-dissolve overlap types too', () => {
    const { timeline: added } = applyDissolveBetween(tlWithBgm(), 'vA', 'vB', 1, 'tr1', 'wipeRight')!;
    const removed = removeTransition(added, 'tr1');
    const vB = removed.clips.find((c) => c.id === 'vB')!;
    expect(vB.startTime).toBeCloseTo(10, 5);
  });
});

describe('resolveTransitionJunction 剪映式焦点规则', () => {
  const tl3 = () => makeTimeline({
    clips: [
      makeClip({ id: 'vA', trackId: 'v1', startTime: 0, duration: 10 }),
      makeClip({ id: 'vB', trackId: 'v1', startTime: 10, duration: 10 }),
      makeClip({ id: 'vC', trackId: 'v1', startTime: 20, duration: 10 }),
    ],
  });

  it('single selection: playhead in first half targets the head junction', () => {
    const j = resolveTransitionJunction(tl3(), new Set(['vB']), 11)!;
    expect(j).toEqual({ clipAId: 'vA', clipBId: 'vB' });
  });

  it('single selection: playhead in second half targets the tail junction', () => {
    const j = resolveTransitionJunction(tl3(), new Set(['vB']), 18)!;
    expect(j).toEqual({ clipAId: 'vB', clipBId: 'vC' });
  });

  it('single selection falls back to the other side when preferred side has no adjacent clip', () => {
    // vA 前半段（头部无邻居）→ 回退尾部 (vA, vB)
    const j = resolveTransitionJunction(tl3(), new Set(['vA']), 1)!;
    expect(j).toEqual({ clipAId: 'vA', clipBId: 'vB' });
  });

  it('linked-audio companion selection is ignored (video + its audio = one clip)', () => {
    const tl = makeTimeline({
      clips: [
        makeClip({ id: 'vA', trackId: 'v1', startTime: 0, duration: 10 }),
        makeClip({ id: 'aA', trackId: 'a1', startTime: 0, duration: 10 }),
        makeClip({ id: 'vB', trackId: 'v1', startTime: 10, duration: 10 }),
        makeClip({ id: 'aB', trackId: 'a1', startTime: 10, duration: 10 }),
      ],
    });
    // 选中 vB（含联动 aB），播放头在 vB 后半 → 期望尾部交界 (vB, vC)？没有 vC → 回退 (vA, vB)
    const j = resolveTransitionJunction(tl, new Set(['vB', 'aB']), 18)!;
    expect(j).toEqual({ clipAId: 'vA', clipBId: 'vB' });
  });
});
