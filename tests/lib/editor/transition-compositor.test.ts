// @vitest-environment node
/**
 * 9H 转场 canvas 合成器：纯函数单测（解析 / 布局 / 场景构建）。
 * drawComposite 需要真实 canvas，由 dev 实机验证覆盖。
 */
import { describe, expect, it } from 'vitest';
import {
  drawComposite,
  parseInsetClip,
  parseCircleClip,
  parsePolygonClip,
  parseClipPath,
  parseTransformParts,
  parseOrigin,
  containRect,
  clipPathPoints,
  insetRect,
  circleRadiusPx,
  buildTransitionSceneForType,
  type TransitionSceneInput,
} from '@/lib/editor/transition-compositor';

const baseInput: TransitionSceneInput = {
  clipAId: 'a',
  clipBId: 'b',
  aMediaW: 1920,
  aMediaH: 1080,
  bMediaW: 1920,
  bMediaH: 1080,
  canvasW: 800,
  canvasH: 450,
  aOpacity: 1,
  bOpacity: 1,
};

describe('parseClipPath', () => {
  it('inset 四值/单值', () => {
    expect(parseInsetClip('inset(0% 25% 0% 0%)')).toEqual({ kind: 'inset', top: 0, right: 0.25, bottom: 0, left: 0 });
    expect(parseInsetClip('inset(10%)')).toEqual({ kind: 'inset', top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 });
    expect(parseInsetClip('circle(50% at 50% 50%)')).toBeNull();
  });
  it('circle（带/不带 at）', () => {
    expect(parseCircleClip('circle(35.5% at 50% 50%)')).toEqual({ kind: 'circle', radiusFrac: 0.355 });
    expect(parseCircleClip('circle(71%)')).toEqual({ kind: 'circle', radiusFrac: 0.71 });
    expect(parseCircleClip('inset(0%)')).toBeNull();
  });
  it('polygon', () => {
    const p = parsePolygonClip('polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)');
    expect(p?.kind).toBe('polygon');
    if (p?.kind === 'polygon') expect(p.points).toEqual([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
    expect(parsePolygonClip('polygon(50% 0%, 100% 50%)')).toBeNull();
  });
  it('parseClipPath 分派 + 空/未知', () => {
    expect(parseClipPath(undefined)).toBeNull();
    expect(parseClipPath('')).toBeNull();
    expect(parseClipPath('url(#mask)')).toBeNull();
    expect(parseClipPath('inset(0%)')?.kind).toBe('inset');
  });
});

describe('parseTransformParts', () => {
  it('translate 双参百分比', () => {
    const t = parseTransformParts('translate(-100.00%, 0.00%)scale(1, 1)');
    expect(t.tx).toBeCloseTo(-100);
    expect(t.ty).toBeCloseTo(0);
    expect(t.unsupported).toBe(false);
  });
  it('translateX/Y 单轴', () => {
    const t = parseTransformParts('translateX(50%) translateY(-25%)');
    expect(t.tx).toBeCloseTo(50);
    expect(t.ty).toBeCloseTo(-25);
  });
  it('scale 双参与 scaleX/scaleY（compress 类）', () => {
    const a = parseTransformParts('scale(1, 0.4)');
    expect(a.scale).toBeCloseTo(1);
    expect(a.scaleY).toBeCloseTo(0.4);
    const b = parseTransformParts('scaleX(0.2) scaleY(1)');
    expect(b.scaleX).toBeCloseTo(0.2);
    expect(b.scaleY).toBeCloseTo(1);
  });
  it('rotate 度', () => {
    expect(parseTransformParts('rotate(90deg)').rotDeg).toBeCloseTo(90);
  });
  it('perspective/3d → unsupported（调用方回退 DOM）', () => {
    expect(parseTransformParts('perspective(800px) rotateY(90deg)').unsupported).toBe(true);
  });
  it('flip 负 scale（引擎拼接的基础变换）', () => {
    const t = parseTransformParts('scale(-1, 1) rotate(12.5deg)');
    expect(t.scaleX).toBeCloseTo(-1);
    expect(t.scaleY).toBeCloseTo(1);
    expect(t.rotDeg).toBeCloseTo(12.5);
  });
  it('空串 = 恒等', () => {
    const t = parseTransformParts('');
    expect(t).toMatchObject({ tx: 0, ty: 0, scale: 1, scaleX: 1, scaleY: 1, rotDeg: 0, unsupported: false });
  });
});

describe('parseOrigin', () => {
  it('默认中心', () => {
    expect(parseOrigin(undefined)).toEqual({ x: 0.5, y: 0.5 });
    expect(parseOrigin('')).toEqual({ x: 0.5, y: 0.5 });
  });
  it('关键字', () => {
    expect(parseOrigin('left')).toEqual({ x: 0, y: 0.5 });
    expect(parseOrigin('right')).toEqual({ x: 1, y: 0.5 });
    expect(parseOrigin('top')).toEqual({ x: 0.5, y: 0 });
    expect(parseOrigin('left top')).toEqual({ x: 0, y: 0 });
    expect(parseOrigin('right bottom')).toEqual({ x: 1, y: 1 });
  });
});

describe('containRect', () => {
  it('16:9 素材进 16:9 画布 = 满幅', () => {
    expect(containRect(800, 450, 1920, 1080)).toEqual({ x: 0, y: 0, w: 800, h: 450 });
  });
  it('竖屏素材居中', () => {
    const r = containRect(800, 450, 1080, 1920);
    expect(r.h).toBeCloseTo(450);
    expect(r.x).toBeCloseTo((800 - r.w) / 2);
    expect(r.x).toBeGreaterThan(0);
  });
  it('未知尺寸 = 满幅兜底', () => {
    expect(containRect(800, 450, 0, 0)).toEqual({ x: 0, y: 0, w: 800, h: 450 });
  });
});

describe('clip 几何', () => {
  const box = { x: 0, y: 0, w: 800, h: 450 };
  it('inset 矩形', () => {
    const clip = parseInsetClip('inset(0% 50% 0% 0%)')!;
    expect(insetRect(clip as never, box)).toEqual({ x: 0, y: 0, w: 400, h: 450 });
  });
  it('polygon 点列映射到画布坐标', () => {
    const clip = parsePolygonClip('polygon(0% 0%, 100% 0%, 100% 100%)')!;
    expect(clipPathPoints(clip, box)).toEqual([[0, 0], [800, 0], [800, 450]]);
  });
  it('circle 半径 = r% * hypot(w,h)/√2（71% ≈ 覆盖对角）', () => {
    const clip = parseCircleClip('circle(71% at 50% 50%)')!;
    const r = circleRadiusPx(clip as never, box);
    expect(r).toBeGreaterThanOrEqual(Math.hypot(800, 450) / 2);
    expect(circleRadiusPx(parseCircleClip('circle(0%)')! as never, box)).toBe(0);
  });
});

describe('buildTransitionSceneForType', () => {
  it('擦除类：B 层带裁剪、A 层无裁剪、顺序 A 前 B 后', () => {
    const scene = buildTransitionSceneForType('wipeLeft', 0.5, baseInput);
    expect(scene.layers.map((l) => l.clipId)).toEqual(['a', 'b']);
    const [la, lb] = scene.layers;
    expect(la.clip).toBeNull();
    expect(lb.clip).not.toBeNull();
    expect(la.opacity).toBe(1);
  });
  it('缩放类：B 层 translate/scale 数值化', () => {
    const scene = buildTransitionSceneForType('zoomIn', 0.5, baseInput);
    const lb = scene.layers[1];
    expect(lb.scaleX).not.toBe(1);
    expect(Number.isFinite(lb.translateX)).toBe(true);
  });
  it('平移类：translate % 换算成画布像素', () => {
    const scene = buildTransitionSceneForType('pushLeft', 0.5, baseInput);
    const lb = scene.layers[1];
    expect(Number.isFinite(lb.translateX)).toBe(true);
  });
  it('flash 遮罩输出黑/白与 alpha', () => {
    const black = buildTransitionSceneForType('fadeThroughBlack', 0.5, baseInput);
    expect(black.flash?.color).toBe('#000000');
    expect(black.flash!.alpha).toBeGreaterThan(0);
    const white = buildTransitionSceneForType('fadeThroughWhite', 0.5, baseInput);
    expect(white.flash?.color).toBe('#ffffff');
  });
  it('dissolve：纯透明度混合，无裁剪无变换', () => {
    const scene = buildTransitionSceneForType('dissolve', 0.5, baseInput);
    for (const l of scene.layers) {
      expect(l.clip).toBeNull();
      expect(l.translateX).toBe(0);
      expect(l.scaleX).toBe(1);
    }
  });
  it('输入 transform/opacity/filter 透传合成层', () => {
    const scene = buildTransitionSceneForType('dissolve', 0.5, {
      ...baseInput,
      aTransform: 'translate(20%, -10%) scale(-1, 1)',
      aOpacity: 0.6,
      bOpacity: 0.25,
      aFilter: 'brightness(1.2) blur(3px)',
    });
    const la = scene.layers[0];
    expect(la.translateX).toBeCloseTo(0.2 * 800);
    expect(la.translateY).toBeCloseTo(-0.1 * 450);
    expect(la.scaleX).toBeCloseTo(-1);
    expect(la.opacity).toBeCloseTo(0.6);
    expect(la.filter).toBe('brightness(1.2) blur(3px)');
    expect(scene.layers[1].opacity).toBeCloseTo(0.25);
  });
  it('最终 clipPath 覆盖 frame 裁剪（并入用户裁剪的场景）', () => {
    const scene = buildTransitionSceneForType('wipeLeft', 0.5, {
      ...baseInput,
      bClipPath: 'inset(5% 5% 5% 5%)',
    });
    expect(scene.layers[1].clip).toEqual({ kind: 'inset', top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 });
  });
  it('pageTurn：perspective 变换被标记 unsupported（引擎据此回退 DOM）', () => {
    const scene = buildTransitionSceneForType('pageTurn', 0.5, baseInput);
    // 便捷入口不解析最终 style；引擎侧由 parseTransformParts(st.transform).unsupported 拦截
    expect(scene.layers.length).toBe(2);
  });
  it('opacity 越界钳到 0..1', () => {
    const scene = buildTransitionSceneForType('dissolve', 0.5, { ...baseInput, aOpacity: 1.7, bOpacity: -0.3 });
    expect(scene.layers[0].opacity).toBe(1);
    expect(scene.layers[1].opacity).toBe(0);
  });
});

/* ---------------- drawComposite 绘制路径（记录型桩 canvas） ---------------- */

function makeRecordingCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const state = { globalAlpha: 1, filter: 'none' };
  const ctx = {
    calls,
    state,
    setTransform: (...a: unknown[]) => calls.push({ op: 'setTransform', args: a }),
    clearRect: (...a: unknown[]) => calls.push({ op: 'clearRect', args: a }),
    save: () => calls.push({ op: 'save', args: [] }),
    restore: () => calls.push({ op: 'restore', args: [] }),
    beginPath: () => calls.push({ op: 'beginPath', args: [] }),
    rect: (...a: unknown[]) => calls.push({ op: 'rect', args: a }),
    arc: (...a: unknown[]) => calls.push({ op: 'arc', args: a }),
    moveTo: (...a: unknown[]) => calls.push({ op: 'moveTo', args: a }),
    lineTo: (...a: unknown[]) => calls.push({ op: 'lineTo', args: a }),
    closePath: () => calls.push({ op: 'closePath', args: [] }),
    clip: () => calls.push({ op: 'clip', args: [] }),
    translate: (...a: unknown[]) => calls.push({ op: 'translate', args: a }),
    rotate: (...a: unknown[]) => calls.push({ op: 'rotate', args: a }),
    scale: (...a: unknown[]) => calls.push({ op: 'scale', args: a }),
    drawImage: (...a: unknown[]) => calls.push({ op: 'drawImage', args: a }),
    fillRect: (...a: unknown[]) => calls.push({ op: 'fillRect', args: a }),
    set globalAlpha(v: number) {
      state.globalAlpha = v;
      calls.push({ op: 'globalAlpha', args: [v] });
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set filter(v: string) {
      state.filter = v;
      calls.push({ op: 'filter', args: [v] });
    },
    get filter() {
      return state.filter;
    },
    fillStyle: '' as string,
  };
  return ctx;
}

function makeStubCanvas(ctx: ReturnType<typeof makeRecordingCtx>, w = 1600, h = 900) {
  return { width: w, height: h, getContext: () => ctx } as unknown as HTMLCanvasElement;
}

describe('drawComposite（桩 canvas）', () => {
  it('源缺失返回 false（回退 DOM）', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx);
    const scene = buildTransitionSceneForType('dissolve', 0.5, baseInput);
    expect(drawComposite(canvas, scene, { a: {}, b: undefined })).toBe(false);
    expect(ctx.calls.length).toBe(0);
  });

  it('dissolve：两层按序 drawImage，dpr setTransform，globalAlpha 透传', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx, 1600, 900);
    const scene = buildTransitionSceneForType('dissolve', 0.5, { ...baseInput, aOpacity: 0.5, bOpacity: 0.5 });
    scene.dpr = 2;
    const srcA = { tag: 'A' };
    const srcB = { tag: 'B' };
    expect(drawComposite(canvas, scene, { a: srcA as never, b: srcB as never })).toBe(true);
    expect(ctx.calls[0]).toEqual({ op: 'setTransform', args: [2, 0, 0, 2, 0, 0] });
    expect(ctx.calls[1]).toEqual({ op: 'clearRect', args: [0, 0, 800, 450] });
    const draws = ctx.calls.filter((c) => c.op === 'drawImage');
    expect(draws.length).toBe(2);
    expect(draws[0].args[0]).toBe(srcA);
    expect(draws[1].args[0]).toBe(srcB);
    // contain 满幅：drawImage 目标矩形 = 画布
    expect(draws[0].args.slice(1)).toEqual([0, 0, 800, 450]);
    const alphas = ctx.calls.filter((c) => c.op === 'globalAlpha').map((c) => c.args[0]);
    expect(alphas).toContain(0.5);
  });

  it('wipeLeft：B 层带 clip，A 层无 clip', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx);
    const scene = buildTransitionSceneForType('wipeLeft', 0.5, baseInput);
    drawComposite(canvas, scene, { a: {}, b: {} });
    const clipCount = ctx.calls.filter((c) => c.op === 'clip').length;
    expect(clipCount).toBe(1);
    const rect = ctx.calls.find((c) => c.op === 'rect');
    expect(rect).toBeTruthy();
    // inset(0 50% 0 0) at p=0.5 → 左半幅
    expect(rect!.args).toEqual([0, 0, 400, 450]);
  });

  it('slideFromLeft：B 层 translate 负 X（画布像素）', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx);
    const scene = buildTransitionSceneForType('slideFromLeft', 0.5, baseInput);
    drawComposite(canvas, scene, { a: {}, b: {} });
    const translates = ctx.calls.filter((c) => c.op === 'translate');
    // 每层两次 translate（锚点往返）；B 层第一次带位移
    const bAnchor = translates[2];
    const cx = 800 / 2;
    const cy = 450 / 2;
    const expectedX = cx + (-(1 - 0.5) * 100 / 100) * 800;
    expect(bAnchor!.args[0]).toBeCloseTo(expectedX);
    expect(bAnchor!.args[1]).toBeCloseTo(cy);
  });

  it('flash：fillRect 全屏 + alpha；alpha≈0 跳过', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx);
    const scene = buildTransitionSceneForType('fadeThroughBlack', 0.5, baseInput);
    scene.dpr = 1;
    drawComposite(canvas, scene, { a: {}, b: {} });
    const fr = ctx.calls.filter((c) => c.op === 'fillRect');
    expect(fr.length).toBe(1);
    expect(fr[0].args).toEqual([0, 0, 1600, 900]);
    expect(scene.flash!.alpha).toBeGreaterThan(0.9);
  });

  it('filter 透传到 ctx.filter', () => {
    const ctx = makeRecordingCtx();
    const canvas = makeStubCanvas(ctx);
    const scene = buildTransitionSceneForType('dissolve', 0.5, { ...baseInput, aFilter: 'blur(6px) brightness(1.1)' });
    drawComposite(canvas, scene, { a: {}, b: {} });
    const filters = ctx.calls.filter((c) => c.op === 'filter');
    expect(filters.length).toBe(1);
    expect(filters[0].args[0]).toBe('blur(6px) brightness(1.1)');
  });
});
