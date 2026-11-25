// @vitest-environment node
/**
 * 9L 调色关键帧：eq 表达式 / 中点插值 单测。
 */
import { describe, expect, it } from 'vitest';
import {
  colorEqFilterForClip,
  colorKeyframeMidpoint,
  colorKeyframes,
} from '@/lib/editor/color-keys';

describe('colorKeyframes', () => {
  it('按属性过滤、升序、同刻去重取后写', () => {
    const keys = colorKeyframes(
      [
        { time: 2, property: 'brightness', value: 0.5 },
        { time: 0.5, property: 'brightness', value: -0.2 },
        { time: 2, property: 'brightness', value: 0.6 },
        { time: 1, property: 'contrast', value: 0.3 },
      ],
      'brightness',
    );
    expect(keys).toEqual([
      { time: 0.5, value: -0.2 },
      { time: 2, value: 0.6 },
    ]);
  });
  it('剔除非有限值', () => {
    const keys = colorKeyframes(
      [
        { time: NaN, property: 'saturate', value: 1 },
        { time: 1, property: 'saturate', value: NaN },
        { time: 2, property: 'saturate', value: 0.5 },
      ],
      'saturate',
    );
    expect(keys).toEqual([{ time: 2, value: 0.5 }]);
  });
});

describe('colorEqFilterForClip', () => {
  it('无关键帧无偏移 → null', () => {
    expect(colorEqFilterForClip({ keyframes: [] })).toEqual({ eq: null, evalFrame: false });
  });
  it('无关键帧有常量 → 常量 eq（contrast/saturation 加 1 基线）', () => {
    const r = colorEqFilterForClip({ keyframes: [], brightness: 0.1, contrast: 0.2, saturate: -0.5 });
    expect(r.eq).toBe('eq=brightness=0.1000:contrast=1.2000:saturation=0.5000');
    expect(r.evalFrame).toBe(false);
  });
  it('≥2 关键帧 → 表达式 + evalFrame', () => {
    const r = colorEqFilterForClip({
      keyframes: [
        { time: 0, property: 'brightness', value: -0.3 },
        { time: 2, property: 'brightness', value: 0.3 },
      ],
    });
    expect(r.evalFrame).toBe(true);
    expect(r.eq).toContain("brightness='if(lt(t,0.0000),-0.3000,if(lt(t,2.0000),(-0.3000+(0.3000--0.3000)*(t-0.0000)/2.0000),0.3000))'");
  });
  it('1 关键帧 → 常量覆盖（忽略 clip 常量）', () => {
    const r = colorEqFilterForClip({
      keyframes: [{ time: 1, property: 'contrast', value: 0.5 }],
      contrast: 0,
    });
    expect(r.eq).toBe('eq=contrast=1.5000');
    expect(r.evalFrame).toBe(false);
  });
  it('三属性混合：表达式与常量并存', () => {
    const r = colorEqFilterForClip({
      keyframes: [
        { time: 0, property: 'brightness', value: 0 },
        { time: 4, property: 'brightness', value: 0.4 },
        { time: 1, property: 'saturate', value: 0.25 },
      ],
      contrast: 0.1,
    });
    expect(r.evalFrame).toBe(true);
    const eq = r.eq!;
    expect(eq).toContain('brightness=');
    expect(eq).toContain('contrast=1.1000');
    expect(eq).toContain('saturation=1.2500');
  });
});

describe('colorKeyframeMidpoint', () => {
  const keys = [
    { time: 0, value: -1 },
    { time: 4, value: 1 },
  ];
  it('无关键帧回退 fallback', () => {
    expect(colorKeyframeMidpoint([], 0.3, 2)).toBeCloseTo(0.3);
  });
  it('中点线性插值', () => {
    expect(colorKeyframeMidpoint(keys, 0, 2)).toBeCloseTo(0);
    expect(colorKeyframeMidpoint(keys, 0, 1)).toBeCloseTo(-0.5);
  });
  it('越界钳制到端点', () => {
    expect(colorKeyframeMidpoint(keys, 0, 10)).toBeCloseTo(1);
    expect(colorKeyframeMidpoint(keys, 0, -1)).toBeCloseTo(-1);
  });
});
