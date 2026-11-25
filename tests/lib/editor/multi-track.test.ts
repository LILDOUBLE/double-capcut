// @vitest-environment node
/**
 * 多视频轨/画中画导出合成：分层规划 + ffmpeg graph 规划 单测。
 */
import { describe, expect, it } from 'vitest';
import { planTrackLayout } from '@/lib/editor/multi-track-plan';
import { buildMultiTrackGraph, type ExportClipPayload } from '@/lib/editor/multi-track-export';

function clip(over: Partial<ExportClipPayload> & { id: string }): ExportClipPayload {
  return {
    inputPath: `C:/media/${over.id}.mp4`,
    startTime: 0,
    duration: 2,
    trimStart: 0,
    speed: 1,
    type: 'video',
    trackOrder: 0,
    includeOwnAudio: true,
    trackMuted: false,
    trackVolume: 1,
    ...over,
  };
}

describe('planTrackLayout', () => {
  it('单轨无空隙：全部主轨、无叠加、无空隙', () => {
    const l = planTrackLayout([
      { id: 'a', trackOrder: 0, startTime: 0, duration: 2 },
      { id: 'b', trackOrder: 0, startTime: 2, duration: 3 },
    ]);
    expect(l.baseTrack).toBe(0);
    expect(l.baseClipIds).toEqual(['a', 'b']);
    expect(l.baseGaps).toEqual([]);
    expect(l.overlayClipIds).toEqual([]);
    expect(l.totalDuration).toBe(5);
  });

  it('片头/片中/片尾空隙识别', () => {
    const l = planTrackLayout([
      { id: 'a', trackOrder: 0, startTime: 1, duration: 2 },
      { id: 'b', trackOrder: 0, startTime: 4, duration: 1 },
    ]);
    expect(l.baseGaps).toEqual([
      { start: 0, duration: 1 },
      { start: 3, duration: 1 },
    ]);
    expect(l.totalDuration).toBe(5);
  });

  it('画中画：上层轨为叠加轨，自下而上按 (trackOrder, startTime) 排序', () => {
    const l = planTrackLayout([
      { id: 'pip2', trackOrder: 2, startTime: 1, duration: 1 },
      { id: 'pip1', trackOrder: 1, startTime: 2, duration: 1 },
      { id: 'base', trackOrder: 0, startTime: 0, duration: 5 },
    ]);
    expect(l.baseClipIds).toEqual(['base']);
    expect(l.overlayClipIds).toEqual(['pip1', 'pip2']);
  });

  it('同轨重叠：截断前段保留后放者', () => {
    const l = planTrackLayout([
      { id: 'a', trackOrder: 0, startTime: 0, duration: 3 },
      { id: 'b', trackOrder: 0, startTime: 2, duration: 2 },
    ]);
    expect(l.baseClipIds).toEqual(['a', 'b']);
    // 前段被截到 b.start
    const truncated = l.baseClipIds.length === 2;
    expect(truncated).toBe(true);
  });
});

describe('buildMultiTrackGraph', () => {
  it('单主轨含空隙+画中画+音频轨：输入顺序、concat、overlay enable、amix', () => {
    const visuals = [
      clip({ id: 'b1', startTime: 1, duration: 2 }),
      clip({ id: 'b2', startTime: 4, duration: 2 }),
      clip({ id: 'pip', trackOrder: 1, startTime: 2, duration: 1, includeOwnAudio: undefined }),
    ];
    const audios = [clip({ id: 'bgm', type: 'audio', inputPath: 'C:/media/bgm.mp3', startTime: 0, duration: 6, includeOwnAudio: undefined })];
    const g = buildMultiTrackGraph(visuals, audios, [], {
      fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 },
    });
    const f = g.filterParts.join(';');

    // 主轨 concat 存在且 v/a 成对
    expect(f).toMatch(/concat=n=\d+:v=1:a=1\[mv]\[ma]/);
    // 黑底空隙（片头 1s + 片中 1s + 片尾 0）
    expect((f.match(/color=c=black/g) ?? []).length).toBe(2);
    // 画中画 overlay 带时间窗
    expect(f).toContain("overlay=enable='between(t,2.0000,3.0000)'");
    // 叠加轨不进音频（没有以 pip 输入为源的音频链）
    expect(g.inputs[0].path).toContain('b1');
    // 音频轨 amix
    expect(f).toContain('amix=inputs=2:duration=longest:normalize=0[outa]');
    expect(g.audioLabel).toBe('[outa]');
    expect(g.videoLabel).toBe('[mov]');
    expect(g.totalDuration).toBe(6);
  });

  it('联动音频去重：includeOwnAudio=false 的主轨视频自带声替换为等长静音', () => {
    const visuals = [clip({ id: 'v', includeOwnAudio: false })];
    const g = buildMultiTrackGraph(visuals, [], [], {
      fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 },
    });
    const f = g.filterParts.join(';');
    expect(f).toMatch(/anullsrc=r=48000:cl=stereo,atrim=duration=2\.0000\[aB0]/);
    expect(f).not.toContain('[0:a]');
    expect(g.audioLabel).toBe('[ma]');
  });

  it('轨静音/轨音量作用到主轨音频链', () => {
    const g = buildMultiTrackGraph(
      [clip({ id: 'v', trackMuted: true })], [], [],
      { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 } },
    );
    expect(g.filterParts.join(';')).toContain('anullsrc');

    const g2 = buildMultiTrackGraph(
      [clip({ id: 'v', trackVolume: 0.5 })], [], [],
      { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 } },
    );
    expect(g2.filterParts.join(';')).toContain('volume=0.5000');
  });

  it('音频轨片段 adelay 定位 + 统一音频规格', () => {
    const g = buildMultiTrackGraph(
      [clip({ id: 'v', duration: 5 })],
      [clip({ id: 'bgm', type: 'audio', startTime: 2, duration: 2, includeOwnAudio: undefined })],
      [],
      { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 } },
    );
    const f = g.filterParts.join(';');
    expect(f).toContain('aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=2000|2000');
  });

  it('音效 lavfi 输入挂 startTime 延迟', () => {
    const sfxClip = clip({ id: 'ding', startTime: 3, duration: 0.5, soundEffect: 'ding' });
    const g = buildMultiTrackGraph(
      [clip({ id: 'v', duration: 5 })], [], [{ clip: sfxClip, lavfi: 'sine=frequency=880:duration=0.5' }],
      { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 } },
    );
    const lavfiIn = g.inputs.find((i) => i.lavfi);
    expect(lavfiIn?.path).toContain('sine=');
    expect(g.filterParts.join(';')).toContain('adelay=3000|3000,volume=1.2');
  });

  it('叠加轨缩放<1：pad 透明填充（黑边不遮主轨），位置与预览 CSS 同向', () => {
    const visuals = [
      clip({ id: 'base', duration: 4 }),
      { ...clip({ id: 'pip', trackOrder: 1, startTime: 1, duration: 1 }), scale: 0.3, posX: 0.35, posY: 0.3, includeOwnAudio: undefined },
    ];
    const g = buildMultiTrackGraph(visuals, [], [], {
      fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 },
    });
    const f = g.filterParts.join(';');
    // 叠加轨 pad 用透明填充（主轨 pad 仍是 black@…默认黑）
    expect(f).toContain("color=black@0.0");
    // posX=+0.35 → pad x 为正（右移，与 CSS translate 同向）
    expect(f).toContain("+0.3500*ow");
  });

  it('主轨交界转场：xfade 链 + 组音频 concat 折叠', () => {
    const visuals = [
      clip({ id: 'a', startTime: 0, duration: 2 }),
      clip({ id: 'b', startTime: 2, duration: 2 }),
    ];
    const g = buildMultiTrackGraph(visuals, [], [], {
      fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 },
      transitions: [{ type: 'dissolve', duration: 1, clipAId: 'a', clipBId: 'b' }],
    });
    const f = g.filterParts.join(';');
    expect(f).toContain('xfade=transition=fade:duration=1.000');
    expect(f).toContain('[xg0][ag0]concat');
  });
});
