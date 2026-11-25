// @vitest-environment node
/**
 * 9K 高光/阴影/褪色：ffmpeg curves 点串 + 预览折算 单测。
 */
import { describe, expect, it } from 'vitest';
import {
  highlightsShadowsFadeToFFmpeg,
  highlightsShadowsFadePreviewFilters,
} from '@/lib/editor/color-grades';

const points = (filter: string) =>
  filter
    .replace(/^curves=master='/, '')
    .replace(/'$/, '')
    .split(' ')
    .map((pair) => pair.split('/').map(Number) as [number, number]);

describe('highlightsShadowsFadeToFFmpeg', () => {
  it('全 0 / undefined → null', () => {
    expect(highlightsShadowsFadeToFFmpeg(0, 0, 0)).toBeNull();
    expect(highlightsShadowsFadeToFFmpeg(undefined, undefined, undefined)).toBeNull();
  });

  it('默认中点：0→0 0.25→0.25 0.5→0.5 0.75→0.75 1→1', () => {
    const f = highlightsShadowsFadeToFFmpeg(0, 0, 0.0001);
    expect(f).not.toBeNull();
    const pts = points(f!);
    expect(pts[0][0]).toBe(0);
    expect(pts[1]).toEqual([0.25, 0.25]);
    expect(pts[3]).toEqual([0.75, 0.75]);
    expect(pts[4]).toEqual([1, 1]);
  });

  it('高光 +1 抬 0.75 点，阴影 +1 抬 0.25 点，方向正确', () => {
    const up = points(highlightsShadowsFadeToFFmpeg(1, 1, 0)!);
    expect(up[3][1]).toBeGreaterThan(0.75); // 0.75 点被抬高
    expect(up[1][1]).toBeGreaterThan(0.25); // 0.25 点被抬高
    const down = points(highlightsShadowsFadeToFFmpeg(-1, -1, 0)!);
    expect(down[3][1]).toBeLessThan(0.75);
    expect(down[1][1]).toBeLessThan(0.25);
  });

  it('褪色抬黑点（0 点输出 > 0）且限幅 ≤0.18', () => {
    const f = points(highlightsShadowsFadeToFFmpeg(0, 0, 0.5)!);
    expect(f[0][1]).toBeCloseTo(0.09, 3);
    const max = points(highlightsShadowsFadeToFFmpeg(0, 0, 5)!);
    expect(max[0][1]).toBeCloseTo(0.18, 3); // clamp
  });

  it('单调递增（防曲线交叉）：极端组合也不交叉', () => {
    for (const [h, sh, fd] of [[-1, 1, 1], [1, -1, 1], [-1, -1, 1], [1, 1, 0]] as const) {
      const pts = points(highlightsShadowsFadeToFFmpeg(h, sh, fd)!);
      for (let i = 1; i < pts.length; i++) {
        expect(pts[i][1]).toBeGreaterThan(pts[i - 1][1]);
      }
    }
  });

  it('输出是合法 curves 滤镜串', () => {
    const f = highlightsShadowsFadeToFFmpeg(0.3, -0.2, 0.4)!;
    expect(f.startsWith("curves=master='0/")).toBe(true);
    expect(f.endsWith("'")).toBe(true);
    expect(f.split(' ').length).toBe(5);
  });
});

describe('highlightsShadowsFadePreviewFilters', () => {
  it('全 0 → 恒等乘子', () => {
    expect(highlightsShadowsFadePreviewFilters(0, 0, 0)).toEqual({ brightness: 1, contrast: 1 });
    expect(highlightsShadowsFadePreviewFilters(undefined, undefined, undefined)).toEqual({ brightness: 1, contrast: 1 });
  });

  it('高光提对比、阴影提亮、褪色提亮压对比', () => {
    expect(highlightsShadowsFadePreviewFilters(1, 0, 0).contrast).toBeGreaterThan(1);
    expect(highlightsShadowsFadePreviewFilters(0, 1, 0).brightness).toBeGreaterThan(1);
    const fade = highlightsShadowsFadePreviewFilters(0, 0, 1);
    expect(fade.brightness).toBeGreaterThan(1);
    expect(fade.contrast).toBeLessThan(1);
  });

  it('极端值限幅在合理区间', () => {
    for (const [h, sh, fd] of [[-9, 9, 9], [9, -9, -9]] as const) {
      const r = highlightsShadowsFadePreviewFilters(h, sh, fd);
      expect(r.brightness).toBeGreaterThanOrEqual(0.5);
      expect(r.brightness).toBeLessThanOrEqual(1.6);
      expect(r.contrast).toBeGreaterThanOrEqual(0.5);
      expect(r.contrast).toBeLessThanOrEqual(1.8);
    }
  });
});
