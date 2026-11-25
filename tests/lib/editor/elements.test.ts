// 9J 元素生成器：Canvas 绘图逻辑（fake ctx 记录调用）+ 预设完整性
import { describe, expect, it } from 'vitest';
import {
  drawShapeToCanvas,
  drawStickerToCanvas,
  drawSolidBgToCanvas,
  drawGradientBgToCanvas,
  SHAPE_LABELS,
  STICKER_GLYPHS,
  BG_SOLID_PRESETS,
  BG_GRADIENT_PRESETS,
  CANVAS_W,
  CANVAS_H,
} from '@/lib/editor/elements';

function makeFakeCanvas() {
  const ops: Array<{ op: string; args: number[] | string }> = [];
  const ctx = {
    clearRect: (...a: number[]) => ops.push({ op: 'clearRect', args: a }),
    fillRect: (...a: number[]) => ops.push({ op: 'fillRect', args: a }),
    stroke: () => ops.push({ op: 'stroke', args: [] }),
    fill: () => ops.push({ op: 'fill', args: [] }),
    beginPath: () => {},
    closePath: () => {},
    moveTo: (...a: number[]) => ops.push({ op: 'moveTo', args: a }),
    lineTo: (...a: number[]) => ops.push({ op: 'lineTo', args: a }),
    arc: (...a: number[]) => ops.push({ op: 'arc', args: a }),
    arcTo: (...a: number[]) => ops.push({ op: 'arcTo', args: a }),
    rect: (...a: number[]) => ops.push({ op: 'rect', args: a }),
    fillText: (t: string) => ops.push({ op: 'fillText', args: t }),
    createLinearGradient: (...a: number[]) => {
      ops.push({ op: 'grad', args: a });
      return { addColorStop: () => {} };
    },
    set fillStyle(_v: string) {},
    set strokeStyle(_v: string) {},
    set lineWidth(_v: number) {},
    set lineJoin(_v: string) {},
    set lineCap(_v: string) {},
    set font(_v: string) {},
    set textAlign(_v: string) {},
    set textBaseline(_v: string) {},
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, ops };
}

const count = (ops: Array<{ op: string }>, op: string) => ops.filter((o) => o.op === op).length;

describe('drawShapeToCanvas', () => {
  it('设置 1080p 画布尺寸并清屏', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'rect');
    expect(canvas.width).toBe(CANVAS_W);
    expect(canvas.height).toBe(CANVAS_H);
    expect(count(ops, 'clearRect')).toBe(1);
  });
  it('矩形走 rect + fill', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'rect');
    expect(count(ops, 'rect')).toBe(1);
    expect(count(ops, 'fill')).toBe(1);
  });
  it('圆形走 arc 整圆', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'circle');
    const arc = ops.find((o) => o.op === 'arc')!;
    expect((arc.args as number[])[3]).toBe(0);
    expect((arc.args as number[])[4]).toBeCloseTo(Math.PI * 2, 5);
  });
  it('星形 = 5 角 10 点闭合路径', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'star');
    expect(count(ops, 'moveTo')).toBe(1);
    expect(count(ops, 'lineTo')).toBe(9);
    expect(count(ops, 'fill')).toBe(1);
  });
  it('横线只 stroke 不 fill', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'line');
    expect(count(ops, 'stroke')).toBe(1);
    expect(count(ops, 'fill')).toBe(0);
  });
  it('箭头 7 顶点闭合', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'arrow');
    expect(count(ops, 'moveTo')).toBe(1);
    expect(count(ops, 'lineTo')).toBe(6);
  });
  it('size 越界钳制在 0.05-1（不抛错且仍绘制）', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawShapeToCanvas(canvas, 'circle', { size: 5 });
    const r = (ops.find((o) => o.op === 'arc')!.args as number[])[2];
    expect(r).toBe(CANVAS_W / 2); // size=1 → 半径=半画布宽
  });
});

describe('贴纸与背景', () => {
  it('贴纸 fillText 绘制 emoji', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawStickerToCanvas(canvas, '🔥');
    const t = ops.find((o) => o.op === 'fillText')!;
    expect(t.args).toBe('🔥');
  });
  it('纯色背景 fillRect 全屏', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawSolidBgToCanvas(canvas, '#123456');
    const r = ops.find((o) => o.op === 'fillRect')!.args as number[];
    expect(r).toEqual([0, 0, CANVAS_W, CANVAS_H]);
  });
  it('渐变 0°=上到下（纵向渐变线）', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawGradientBgToCanvas(canvas, { from: '#000', to: '#fff', angleDeg: 0 });
    const g = ops.find((o) => o.op === 'grad')!.args as number[];
    expect(g[0]).toBeCloseTo(CANVAS_W / 2, 5); // x1=x2 居中
    expect(g[2]).toBeCloseTo(CANVAS_W / 2, 5);
    expect(g[3] - g[1]).toBeGreaterThan(0); // y 方向有跨度
  });
  it('渐变 90°=左到右（横向渐变线）', () => {
    const { canvas, ops } = makeFakeCanvas();
    drawGradientBgToCanvas(canvas, { from: '#000', to: '#fff', angleDeg: 90 });
    const g = ops.find((o) => o.op === 'grad')!.args as number[];
    expect(g[1]).toBeCloseTo(CANVAS_H / 2, 5);
    expect(g[2] - g[0]).toBeGreaterThan(0);
  });
});

describe('预设完整性（不留占位）', () => {
  it('形状/贴纸/背景预设数量与非空', () => {
    expect(SHAPE_LABELS).toHaveLength(7);
    expect(STICKER_GLYPHS.length).toBeGreaterThanOrEqual(12);
    expect(BG_SOLID_PRESETS).toHaveLength(6);
    expect(BG_GRADIENT_PRESETS).toHaveLength(6);
    for (const s of SHAPE_LABELS) expect(s.label.length).toBeGreaterThan(0);
    for (const p of BG_GRADIENT_PRESETS) {
      expect(p.from).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(p.to).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
