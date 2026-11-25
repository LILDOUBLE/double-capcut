import { describe, it, expect } from 'vitest';
import { audioFxActive, audioFxToFFmpeg, clipAudioFx } from '@/lib/editor/audio-fx';

describe('audioFxActive', () => {
  it('空设置为不激活', () => {
    expect(audioFxActive(undefined, undefined)).toBe(false);
    expect(audioFxActive({}, 'none')).toBe(false);
  });
  it('任一效果开启即激活', () => {
    expect(audioFxActive({ denoise: true })).toBe(true);
    expect(audioFxActive({ eqMid: 3 })).toBe(true);
    expect(audioFxActive({ reverb: 0.2 })).toBe(true);
    expect(audioFxActive(undefined, 'isolateVoice')).toBe(true);
  });
});

describe('clipAudioFx', () => {
  it('全默认返回 undefined', () => {
    expect(clipAudioFx({})).toBeUndefined();
    expect(clipAudioFx({ eqLow: 0, reverb: 0 })).toBeUndefined();
  });
  it('有设置时返回完整 fx 对象', () => {
    const fx = clipAudioFx({ denoise: true, eqHigh: 4 });
    expect(fx?.denoise).toBe(true);
    expect(fx?.eqHigh).toBe(4);
  });
});

describe('audioFxToFFmpeg', () => {
  it('无效果返回空串', () => {
    expect(audioFxToFFmpeg(undefined)).toBe('');
    expect(audioFxToFFmpeg({})).toBe('');
  });
  it('降噪+EQ+压缩顺序与预览一致', () => {
    const chain = audioFxToFFmpeg({ denoise: true, eqLow: 6, eqMid: -3, eqHigh: 4, compress: true });
    const parts = chain.split(',');
    expect(parts[0]).toBe('highpass=f=90');
    expect(chain).toContain('bass=g=6.0');
    expect(chain).toContain('equalizer=f=1000:t=q:w=1:g=-3.0');
    expect(chain).toContain('treble=g=4.0');
    expect(chain).toContain('acompressor');
  });
  it('人声分离并入链首（与既有导出行为对齐）', () => {
    expect(audioFxToFFmpeg(undefined, 'keepAmbient')).toBe('lowpass=f=500');
    expect(audioFxToFFmpeg(undefined, 'isolateVoice')).toBe('highpass=f=200,lowpass=f=3400');
    expect(audioFxToFFmpeg({ denoise: true }, 'isolateVoice')).toBe('highpass=f=90,highpass=f=200,lowpass=f=3400');
  });
  it('混响 aecho 抽头数与衰减数一致（ffmpeg 硬约束）', () => {
    for (const rev of [0.1, 0.5, 1]) {
      const chain = audioFxToFFmpeg({ reverb: rev });
      const m = chain.match(/aecho=[\d.]+:[\d.]+:([^:]+):(.+)$/);
      expect(m, chain).not.toBeNull();
      const taps = m![1].split('|').length;
      const decays = m![2].split('|').length;
      expect(decays).toBe(taps);
    }
  });
  it('rev=1.0 生成实测过的滤镜串', () => {
    expect(audioFxToFFmpeg({ reverb: 1 })).toBe('aecho=1.0:0.9:80|160|320:0.65|0.45|0.33');
  });
});
