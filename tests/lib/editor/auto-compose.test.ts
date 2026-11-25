import { describe, expect, it } from 'vitest';
import { autoComposeTimeline, buildAutoComposeTimeline, planAutoCompose } from '@/lib/editor/auto-compose';
import type { Asset } from '@/types/project';

function asset(id: string, type: Asset['type'], duration?: number): Asset {
  return {
    id,
    name: `${id}.${type === 'image' ? 'png' : type}`,
    type,
    url: `file:///x/${id}`,
    duration,
    createdAt: '2026-01-01',
  };
}

describe('9W 智能一键成片', () => {
  it('planAutoCompose：图片按 3s、视频/音频按素材时长、时长未知的视频/音频跳过', () => {
    const entries = planAutoCompose([
      asset('v1', 'video', 4),
      asset('img', 'image'),
      asset('v2', 'video'), // 未知 → 跳过
      asset('a1', 'audio', 10),
    ]);
    expect(entries).toEqual([
      { assetId: 'v1', durationSec: 4, type: 'visual' },
      { assetId: 'img', durationSec: 3, type: 'visual' },
      { assetId: 'a1', durationSec: 10, type: 'audio' },
    ]);
  });

  it('autoComposeTimeline：视频+图片首尾相接铺主轨，总时长=各段之和', () => {
    const tl = autoComposeTimeline('T', [asset('v1', 'video', 4), asset('img', 'image'), asset('v2', 'video', 2)]);
    expect(tl).not.toBeNull();
    const mainTrackId = tl!.tracks.find((t) => t.kind === 'video')!.id;
    const visualClips = tl!.clips.filter((c) => c.trackId === mainTrackId).sort((a, b) => a.startTime - b.startTime);
    expect(visualClips.map((c) => c.assetId)).toEqual(['v1', 'img', 'v2']);
    expect(visualClips[0].startTime).toBe(0);
    expect(visualClips[1].startTime).toBeCloseTo(4, 5);
    expect(visualClips[2].startTime).toBeCloseTo(7, 5);
    expect(tl!.duration).toBeCloseTo(9, 5);
  });

  it('视频片段自动带联动音频，独立音频顺序铺 A 轨', () => {
    const tl = autoComposeTimeline('T', [asset('v1', 'video', 3), asset('bgm', 'audio', 8)]);
    const video = tl!.clips.find((c) => c.assetId === 'v1' && tl!.tracks.find((t) => t.id === c.trackId)?.kind === 'video')!;
    expect(video.linkedClipIds?.length).toBe(1);
    const audioTrackIds = new Set(tl!.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
    const bgm = tl!.clips.find((c) => c.assetId === 'bgm')!;
    expect(audioTrackIds.has(bgm.trackId)).toBe(true);
    expect(bgm.startTime).toBe(0);
  });

  it('交界自动溶解：N 个画面片段之间有 N-1 个转场，时长 ≤ 较短片段一半', () => {
    const tl = autoComposeTimeline('T', [asset('v1', 'video', 4), asset('v2', 'video', 1)]);
    expect(tl!.transitions.length).toBe(1);
    const t = tl!.transitions[0];
    expect(t.type).toBe('dissolve');
    expect(t.duration).toBeLessThanOrEqual(0.5 + 1e-9); // min(4,1)/2=0.5，请求 0.5 → 0.5
  });

  it('剪映钳制：极短片段交界转场被压到较短可见时长一半', () => {
    const tl = autoComposeTimeline('T', [asset('v1', 'video', 4), asset('v2', 'video', 0.6)]);
    const t = tl!.transitions[0];
    expect(t.duration).toBeCloseTo(0.3, 5);
  });

  it('buildAutoComposeTimeline：空输入返回 null；全音频不产生转场', () => {
    expect(buildAutoComposeTimeline('T', new Map(), [])).toBeNull();
    expect(autoComposeTimeline('T', [])).toBeNull();
    const tl = autoComposeTimeline('T', [asset('a1', 'audio', 5), asset('a2', 'audio', 3)]);
    expect(tl!.transitions.length).toBe(0);
    expect(tl!.duration).toBeCloseTo(8, 5);
  });

  it('转场不移动片段（剪映真模型）：加转场后主轨仍首尾相接、总时长不变', () => {
    const tl = autoComposeTimeline('T', [asset('v1', 'video', 4), asset('v2', 'video', 2), asset('v3', 'video', 3)]);
    expect(tl!.transitions.length).toBe(2);
    const mainTrackId = tl!.tracks.find((t) => t.kind === 'video')!.id;
    const starts = tl!.clips.filter((c) => c.trackId === mainTrackId).map((c) => c.startTime).sort((a, b) => a - b);
    expect(starts).toEqual([0, 4, 6]);
    expect(tl!.duration).toBeCloseTo(9, 5);
  });
});
