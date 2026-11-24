/**
 * 第八批"剪映功能查漏"回归测试：
 * 变换关键帧插值、新属性 clamp/清理、音效库、DB 往返持久化。
 */
import { describe, it, expect } from 'vitest';
import {
  interpolateProperty,
  updateClipProperties,
} from '@/lib/editor/timeline-operations';
import { clipToRow, clipFromRow } from '@/lib/db-converters';
import {
  SOUND_EFFECT_PRESETS,
  findSoundEffect,
  soundEffectLavfi,
} from '@/lib/editor/sound-effects';
import { clipAnimVisual, ANIM_IN_PRESETS, ANIM_OUT_PRESETS } from '@/lib/editor/clip-animation';
import type { Timeline, Clip } from '@/types/timeline';

function makeClip(overrides?: Partial<Clip>): Clip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    trackId: 'v1',
    name: 'C1',
    startTime: 0,
    duration: 10,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    opacity: 1,
    volume: 1,
    keyframes: [],
    ...overrides,
  };
}

function makeTimeline(clips: Clip[]): Timeline {
  return {
    id: 'tl-1',
    name: 'T',
    tracks: [
      { id: 'v1', name: 'V1', kind: 'video', color: '#f00', muted: false, solo: false, locked: false, visible: true, volume: 1 },
      { id: 'a1', name: 'A1', kind: 'audio', color: '#0f0', muted: false, solo: false, locked: false, visible: true, volume: 1 },
    ],
    clips,
    duration: 10,
    transitions: [],
  };
}

describe('变换关键帧插值', () => {
  it('posX 无关键帧时返回 base 默认值', () => {
    const clip = makeClip();
    expect(interpolateProperty(clip, 'posX', 5, 0.3)).toBe(0.3);
  });

  it('posX 两个关键帧之间线性插值', () => {
    const clip = makeClip({
      keyframes: [
        { time: 0, property: 'posX', value: -0.5 },
        { time: 2, property: 'posX', value: 0.5 },
      ],
    });
    expect(interpolateProperty(clip, 'posX', 1, 0)).toBeCloseTo(0);
    expect(interpolateProperty(clip, 'posX', 0.5, 0)).toBeCloseTo(-0.25);
  });

  it('关键帧窗口外钳制到端点值', () => {
    const clip = makeClip({
      keyframes: [
        { time: 1, property: 'scale', value: 0.5 },
        { time: 3, property: 'scale', value: 2 },
      ],
    });
    expect(interpolateProperty(clip, 'scale', 0, 1)).toBe(0.5);
    expect(interpolateProperty(clip, 'scale', 9, 1)).toBe(2);
  });

  it('rotation 关键帧独立于 opacity 关键帧', () => {
    const clip = makeClip({
      keyframes: [
        { time: 0, property: 'opacity', value: 0 },
        { time: 0, property: 'rotation', value: 45 },
        { time: 4, property: 'rotation', value: 90 },
      ],
    });
    expect(interpolateProperty(clip, 'rotation', 2, 0)).toBeCloseTo(67.5);
    expect(interpolateProperty(clip, 'opacity', 2, 1)).toBe(0);
  });
});

describe('updateClipProperties 新字段', () => {
  it('pitch clamp 到 [0.5, 2]', () => {
    const tl = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { pitch: 5 });
    expect(tl.clips[0].pitch).toBe(2);
    const tl2 = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { pitch: 0.1 });
    expect(tl2.clips[0].pitch).toBe(0.5);
  });

  it('rotation 归一化到 (-180, 180]', () => {
    const tl = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { rotation: 370 });
    expect(tl.clips[0].rotation).toBeCloseTo(10);
    const tl2 = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { rotation: -190 });
    expect(tl2.clips[0].rotation).toBeCloseTo(170);
  });

  it('scale clamp 到 [0.1, 10]', () => {
    const tl = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { scale: 50 });
    expect(tl.clips[0].scale).toBe(10);
  });

  it('清空音效 = 删除字段', () => {
    const withFx = makeClip({ soundEffect: 'ding' });
    const tl = updateClipProperties(makeTimeline([withFx]), 'clip-1', { soundEffect: '' });
    expect(tl.clips[0].soundEffect).toBeUndefined();
  });

  it('voiceMode=none 归一为删除', () => {
    const tl = updateClipProperties(makeTimeline([makeClip()]), 'clip-1', { voiceMode: 'none' });
    expect(tl.clips[0].voiceMode).toBeUndefined();
  });

  it('cutoutMode=none 时清掉背景色', () => {
    const clip = makeClip({ cutoutMode: 'bg', cutoutBgColor: '#00ff00' });
    const tl = updateClipProperties(makeTimeline([clip]), 'clip-1', { cutoutMode: 'none' });
    expect(tl.clips[0].cutoutBgColor).toBeUndefined();
  });

  it('无蒙版类型时清掉羽化/反选', () => {
    const clip = makeClip({ maskType: 'circle', maskFeather: 12, maskInvert: true });
    const tl = updateClipProperties(makeTimeline([clip]), 'clip-1', { maskType: undefined });
    expect(tl.clips[0].maskFeather).toBeUndefined();
    expect(tl.clips[0].maskInvert).toBeUndefined();
  });

  it('speedMode/pitch 不传播给联动片段，speed/volume 传播', () => {
    const video = makeClip({ id: 'v', linkedClipIds: ['a'] });
    const audio = makeClip({ id: 'a', trackId: 'a1' });
    const tl = updateClipProperties(makeTimeline([video, audio]), 'v', {
      speed: 2,
      volume: 0.5,
      speedMode: 'curve',
      pitch: 1.5,
    });
    const v = tl.clips.find((c) => c.id === 'v')!;
    const a = tl.clips.find((c) => c.id === 'a')!;
    expect(v.speed).toBe(2);
    expect(v.speedMode).toBe('curve');
    expect(v.pitch).toBe(1.5);
    expect(a.speed).toBe(2);
    expect(a.volume).toBe(0.5);
    // 联动音频不应继承视频专属字段（否则声音模式错乱）
    expect(a.speedMode).toBeUndefined();
    expect(a.pitch).toBeUndefined();
  });
});

describe('音效库', () => {
  it('id 唯一且非空', () => {
    const ids = SOUND_EFFECT_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(10);
  });

  it('findSoundEffect 命中与未命中', () => {
    expect(findSoundEffect('ding')?.label).toBe('叮');
    expect(findSoundEffect('nope')).toBeNull();
    expect(findSoundEffect(undefined)).toBeNull();
  });

  it('lavfi 表达式合法（sine/noise 两类）', () => {
    const sine = soundEffectLavfi(findSoundEffect('ding')!);
    expect(sine).toMatch(/^sine=frequency=\d+(\.\d+)?:duration=\d+(\.\d+)?$/);
    const noise = soundEffectLavfi(findSoundEffect('boom')!);
    expect(noise).toMatch(/^anoisesrc=color=(white|pink|brown):amplitude=0?\.\d+:duration=\d+(\.\d+)?$/);
  });
});

describe('动画预设库', () => {
  it('入场/出场预设 id 唯一', () => {
    const inIds = ANIM_IN_PRESETS.map((p) => p.id);
    const outIds = ANIM_OUT_PRESETS.map((p) => p.id);
    expect(new Set(inIds).size).toBe(inIds.length);
    expect(new Set(outIds).size).toBe(outIds.length);
  });

  it('clipAnimVisual 对无动画片段返回中性视觉（不闪黑）', () => {
    const v = clipAnimVisual({}, 0, 5);
    expect(v.opacityMul).toBeCloseTo(1);
    expect(v.scaleMul).toBeCloseTo(1);
    expect(v.blurPx).toBe(0);
  });

  it('入场动画起始帧透明度低于 1，动画结束后恢复 1', () => {
    const clip = { animIn: 'fade', animDuration: 1 };
    const start = clipAnimVisual(clip, 0.05, 5);
    const after = clipAnimVisual(clip, 2, 5);
    expect(start.opacityMul).toBeLessThan(1);
    expect(after.opacityMul).toBeCloseTo(1);
  });
});

describe('Clip 新功能字段 DB 往返', () => {
  it('clipToRow → clipFromRow 保留全部新功能字段', () => {
    const original = makeClip({
      posX: 0.2,
      posY: -0.4,
      scale: 1.5,
      rotation: -30,
      animIn: 'fade_in',
      animOut: 'slide_out',
      animDuration: 1.2,
      brightness: 0.1,
      contrast: -0.2,
      saturate: 0.3,
      temperature: 0.5,
      mixMode: 'multiply',
      maskType: 'circle',
      maskFeather: 8,
      maskInvert: true,
      speedMode: 'curve',
      voiceMode: 'isolateVoice',
      cutoutMode: 'bg',
      cutoutBgColor: '#00ff00',
      soundEffect: 'boom',
      pitch: 1.3,
    });
    const row = clipToRow(original, 'tl-1');
    const restored = clipFromRow(row as never);
    for (const key of [
      'posX', 'posY', 'scale', 'rotation', 'animIn', 'animOut', 'animDuration',
      'brightness', 'contrast', 'saturate', 'temperature', 'mixMode', 'maskType',
      'maskFeather', 'maskInvert', 'speedMode', 'voiceMode', 'cutoutMode',
      'cutoutBgColor', 'soundEffect', 'pitch',
    ] as const) {
      expect(restored[key], `字段 ${key} 往返丢失`).toEqual(original[key]);
    }
  });

  it('默认值往返不产生冗余字段（noise 不落库）', () => {
    const plain = makeClip();
    const restored = clipFromRow(clipToRow(plain, 'tl-1') as never);
    expect(restored.posX).toBeUndefined();
    expect(restored.scale).toBeUndefined();
    expect(restored.pitch).toBeUndefined();
    expect(restored.speedMode).toBeUndefined();
    expect(restored.temperature).toBeUndefined();
  });
});
