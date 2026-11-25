import { describe, expect, it } from 'vitest';
import {
  hasPerspective3d,
  perspective3dCss,
  perspective3dQuad,
  perspective3dFilterExpr,
  perspective3dFilter,
  evalFilterExprQuad,
} from '@/lib/editor/perspective3d';

describe('hasPerspective3d', () => {
  it('无旋转/微小旋转 → false', () => {
    expect(hasPerspective3d(undefined, undefined)).toBe(false);
    expect(hasPerspective3d(0, 0)).toBe(false);
    expect(hasPerspective3d(0.005, -0.005)).toBe(false);
  });
  it('任一轴有角度 → true', () => {
    expect(hasPerspective3d(10, 0)).toBe(true);
    expect(hasPerspective3d(0, -10)).toBe(true);
  });
});

describe('perspective3dCss', () => {
  it('无旋转返回 null', () => {
    expect(perspective3dCss(undefined, undefined)).toBeNull();
    expect(perspective3dCss(0, 0)).toBeNull();
  });
  it('生成 perspective + rotateX/rotateY 串', () => {
    const css = perspective3dCss(15, -25);
    expect(css).toContain('perspective(900px)');
    expect(css).toContain('rotateX(15.00deg)');
    expect(css).toContain('rotateY(-25.00deg)');
  });
  it('超界角度钳制到 ±80', () => {
    expect(perspective3dCss(120, -200)).toContain('rotateX(80.00deg)');
    expect(perspective3dCss(120, -200)).toContain('rotateY(-80.00deg)');
  });
});

describe('perspective3dQuad（针孔投影几何）', () => {
  const W = 640, H = 360;
  it('零旋转 → 恒等四边形', () => {
    const q = perspective3dQuad(W, H, 0, 0);
    expect(q.x0).toBeCloseTo(0, 6); expect(q.y0).toBeCloseTo(0, 6);
    expect(q.x1).toBeCloseTo(W, 6); expect(q.y1).toBeCloseTo(0, 6);
    expect(q.x2).toBeCloseTo(0, 6); expect(q.y2).toBeCloseTo(H, 6);
    expect(q.x3).toBeCloseTo(W, 6); expect(q.y3).toBeCloseTo(H, 6);
  });
  it('rotateY(+) → 右边远离：右缘内缩、左缘（近端）外扩', () => {
    const q = perspective3dQuad(W, H, 0, 25);
    expect(q.x1).toBeLessThan(W); // 远端内缩
    expect(q.x3).toBeLessThan(W);
    expect(q.x0).toBeLessThan(0); // 近端外扩（超出画面，导出裁掉=剪映行为）
    expect(q.x2).toBeLessThan(0);
    // 近端（左）纵向放大，远端（右）纵向收缩：|y-中| 左 > 右
    expect(Math.abs(q.y0 - H / 2)).toBeGreaterThan(Math.abs(q.y1 - H / 2));
    expect(Math.abs(q.y2 - H / 2)).toBeGreaterThan(Math.abs(q.y3 - H / 2));
  });
  it('rotateX(+) → 上边远离：顶边内收、底边外扩', () => {
    const q = perspective3dQuad(W, H, 15, 0);
    expect(q.y0).toBeGreaterThan(0);
    expect(q.y1).toBeGreaterThan(0);
    expect(q.y2).toBeGreaterThan(H); // 近端外扩
    // 顶边远 → 顶边宽度对称收缩；底边（近端）两角 y 相同且对称外扩
    expect(q.x1 - q.x0).toBeLessThan(W);
    expect(q.x0).toBeCloseTo(W - q.x1, 9);
    expect(q.y2).toBeCloseTo(q.y3, 9);
    expect(q.x3 - q.x2).toBeGreaterThan(W);
  });
  it('旋转角度越大透视越强（单调性）', () => {
    const s10 = perspective3dQuad(W, H, 0, 10);
    const s30 = perspective3dQuad(W, H, 0, 30);
    expect(W - s30.x1).toBeGreaterThan(W - s10.x1);
    expect(-s30.x0).toBeGreaterThan(-s10.x0);
  });
});

describe('perspective3dFilterExpr / perspective3dFilter', () => {
  it('无旋转 → null', () => {
    expect(perspective3dFilterExpr(0, 0)).toBeNull();
    expect(perspective3dFilter(640, 360, undefined, undefined)).toBeNull();
  });
  it('表达式滤镜含 sense=destination', () => {
    const f = perspective3dFilterExpr(15, 25);
    expect(f).toContain('perspective=');
    expect(f).toContain('sense=destination');
  });
  it('表达式代入 W/H 与数值版四边形一致（焦距同为 K*H）', () => {
    const W = 1920, H = 1080;
    const expr = perspective3dFilterExpr(20, -30)!;
    const qExpr = evalFilterExprQuad(expr, W, H)!;
    const qNum = perspective3dFilter(W, H, 20, -30);
    expect(qNum).toContain('sense=destination');
    // 数值版内部走 perspective3dQuad(K*H)
    const qRef = perspective3dQuad(W, H, 20, -30, 1.78 * H);
    expect(qExpr.x0).toBeCloseTo(qRef.x0, 1);
    expect(qExpr.y0).toBeCloseTo(qRef.y0, 1);
    expect(qExpr.x1).toBeCloseTo(qRef.x1, 1);
    expect(qExpr.y3).toBeCloseTo(qRef.y3, 1);
  });
});
