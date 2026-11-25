// 9I 色轮 + LUT：ffmpeg 滤镜生成 / CSS 近似 / 序列化 / LUT 路径转义
import { describe, expect, it } from 'vitest';
import {
  colorWheelsActive,
  colorWheelsToFFmpeg,
  colorWheelsToCss,
  parseColorWheels,
  serializeColorWheels,
  lutToFFmpeg,
} from '@/lib/editor/color-wheels';

describe('colorWheelsActive', () => {
  it('空/零偏移=不激活', () => {
    expect(colorWheelsActive(undefined)).toBe(false);
    expect(colorWheelsActive({})).toBe(false);
    expect(colorWheelsActive({ lift: [0, 0, 0], gamma: [0, 0.0005, 0] })).toBe(false);
  });
  it('任一通道明显偏移=激活', () => {
    expect(colorWheelsActive({ gain: [0.2, 0, 0] })).toBe(true);
  });
});

describe('colorWheelsToFFmpeg', () => {
  it('无偏移返回空数组', () => {
    expect(colorWheelsToFFmpeg({ lift: [0, 0, 0] })).toEqual([]);
  });
  it('lift 正值抬高输出黑点 romin/gomin/bomin', () => {
    const f = colorWheelsToFFmpeg({ lift: [0.5, 0.5, 0.5] });
    expect(f[0]).toContain('colorlevels=');
    expect(f[0]).toContain('romin=0.2');
    expect(f[0]).toContain('gomin=0.2');
    expect(f[0]).toContain('bomin=0.2');
  });
  it('lift 负值压入输入黑点 rimin', () => {
    const f = colorWheelsToFFmpeg({ lift: [-0.5, 0, 0] });
    expect(f[0]).toContain('rimin=0.25');
  });
  it('gain 负值收白点 romax<1；gain 正值截输入白点 rimax<1', () => {
    const neg = colorWheelsToFFmpeg({ gain: [-0.5, -0.5, -0.5] });
    expect(neg[0]).toContain('romax=0.8');
    const pos = colorWheelsToFFmpeg({ gain: [0.5, 0.5, 0.5] });
    expect(pos[0]).toContain('rimax=0.8');
  });
  it('gamma 生成 curves 中点提亮/压暗', () => {
    const up = colorWheelsToFFmpeg({ gamma: [0.5, 0.5, 0.5] });
    const curve = up.find((f) => f.startsWith('curves='))!;
    const mid = Number(/0\.5\/([\d.]+)/.exec(curve)![1]);
    expect(mid).toBeGreaterThan(0.5); // gamma↑ = 中点亮
    const down = colorWheelsToFFmpeg({ gamma: [-0.5, -0.5, -0.5] });
    const mid2 = Number(/0\.5\/([\d.]+)/.exec(down.find((f) => f.startsWith('curves='))!)![1]);
    expect(mid2).toBeLessThan(0.5);
  });
  it('全部滤镜串不含 undefined/NaN', () => {
    const f = colorWheelsToFFmpeg({ lift: [0.3, -0.2, 0], gamma: [0.1, 0, -0.4], gain: [0, 0, 0.9] });
    for (const s of f) {
      expect(s).not.toMatch(/undefined|NaN/);
    }
  });
});

describe('colorWheelsToCss（预览近似）', () => {
  it('gamma 正值提亮', () => {
    expect(colorWheelsToCss({ gamma: [0.6, 0.6, 0.6] }).brightness).toBeGreaterThan(1);
  });
  it('未激活=恒等', () => {
    expect(colorWheelsToCss({ lift: [0, 0, 0] })).toEqual({ brightness: 1, contrast: 1 });
  });
  it('限幅在 0.3..2 / 0.4..2', () => {
    const c = colorWheelsToCss({ lift: [1, 1, 1], gamma: [-1, -1, -1], gain: [-1, -1, -1] });
    expect(c.brightness).toBeGreaterThanOrEqual(0.3);
    expect(c.brightness).toBeLessThanOrEqual(2);
    expect(c.contrast).toBeGreaterThanOrEqual(0.4);
    expect(c.contrast).toBeLessThanOrEqual(2);
  });
});

describe('序列化往返', () => {
  it('serialize→parse 保持数值', () => {
    const w = { lift: [0.1, -0.2, 0.3] as [number, number, number], gain: [0.5, 0.5, 0.5] as [number, number, number] };
    const parsed = parseColorWheels(serializeColorWheels(w));
    expect(parsed).toEqual(w);
  });
  it('全零序列化=null（不占库）；坏 JSON=null', () => {
    expect(serializeColorWheels({ lift: [0, 0, 0] })).toBeNull();
    expect(parseColorWheels('not-json')).toBeNull();
  });
});

describe('lutToFFmpeg', () => {
  it('.cube 路径转义 Windows 冒号并包 lut3d', () => {
    const f = lutToFFmpeg('C:\\LUTs\\teal.cube');
    expect(f).toBe("lut3d=file='C\\:/LUTs/teal.cube'");
  });
  it('非 LUT 扩展名/空=null', () => {
    expect(lutToFFmpeg('a.png')).toBeNull();
    expect(lutToFFmpeg(undefined)).toBeNull();
    expect(lutToFFmpeg('')).toBeNull();
  });
  it('.3dl/.dat 也接受', () => {
    expect(lutToFFmpeg('/x/y.3dl')).toContain('lut3d=');
    expect(lutToFFmpeg('/x/y.DAT')).toContain('lut3d=');
  });
});
