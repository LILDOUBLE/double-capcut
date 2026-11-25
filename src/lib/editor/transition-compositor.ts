/**
 * 9H 转场预览合成器：把骑缝转场的 A/B 两层从 DOM 近似升级为 canvas 逐帧真合成。
 *
 * 模型：本帧有且仅有一个活跃重叠转场、且其 A/B 两层素材都可用时，隐藏这两个 DOM
 * 元素，将它们的当前帧 drawImage 到一个盖在原 B 层位置的 canvas，按
 * transitionFrameVisual() 的同一份数学（CSS 字符串解析为数值）逐像素绘制：
 * 透明度 / clip-path(inset|circle|polygon) / translate|scale|rotate / blur / flash。
 * 其余层保持 DOM 叠加（canvas 的 zIndex 钉在原 B 层位置，上层不受影响）。
 *
 * 几何语义与 DOM 完全一致：池内元素是 `position:absolute;inset:0;object-fit:contain`，
 * 即元素盒 = 画布盒，clip-path/transform/transform-origin 的百分比全部相对画布盒；
 * 画面内容本身落在 contain 子矩形内。因此每层有两个矩形：box（盒）与 content（内容）。
 *
 * 纯计算部分（解析 + 布局 + 场景构建）可单测；drawComposite 才碰 DOM。
 */

import { transitionFrameVisual, type TransitionFrameVisual } from './transition-render';
import type { TransitionType } from '@/types/timeline';

/** 单层绘制指令（画布 CSS 像素坐标） */
export interface CompositeLayer {
  clipId: string;
  /** 元素盒（= 画布盒，与 DOM inset:0 一致）：clip/transform/origin 的参考系 */
  box: { x: number; y: number; w: number; h: number };
  /** 内容矩形（素材 contain 适配后）：drawImage 目标 */
  content: { x: number; y: number; w: number; h: number };
  opacity: number;
  /** 裁剪（相对 box）；null=不裁剪 */
  clip: CompositeClip | null;
  /** 画布 CSS 像素 */
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
  /** 弧度 */
  rotate: number;
  /** origin 锚点（相对 box，0..1） */
  originX: number;
  originY: number;
  /** 完整 CSS filter 串（ctx.filter 直接支持 brightness/contrast/blur 等），''=无 */
  filter: string;
}

export type CompositeClip =
  | { kind: 'inset'; top: number; right: number; bottom: number; left: number }
  | { kind: 'circle'; radiusFrac: number }
  | { kind: 'polygon'; points: Array<[number, number]> };

export interface CompositeScene {
  layers: CompositeLayer[];
  flash: { color: string; alpha: number } | null;
  /** devicePixelRatio（drawComposite 用于 setTransform） */
  dpr: number;
}

/* ---------------- CSS 字符串 → 数值解析 ---------------- */

/** "inset(a% b% c% d%)" / "inset(a%)" → 0..1（相对盒宽/高） */
export function parseInsetClip(clipPath: string | undefined): CompositeClip | null {
  if (!clipPath) return null;
  const m = /^inset\(([-\d.%\s]+)\)$/.exec(clipPath.trim());
  if (!m) return null;
  const nums = m[1].trim().split(/\s+/).map((v) => parseFloat(v) / 100);
  if (nums.some((n) => Number.isNaN(n))) return null;
  const [t = 0, r = t, b = t, l = r] = nums;
  return { kind: 'inset', top: t, right: r, bottom: b, left: l };
}

export function parseCircleClip(clipPath: string | undefined): CompositeClip | null {
  if (!clipPath) return null;
  const m = /^circle\(([-\d.]+)%\s*(?:at\s+[-\d.%]+\s+[-\d.%]+)?\)$/.exec(clipPath.trim());
  if (!m) return null;
  const r = parseFloat(m[1]) / 100;
  if (Number.isNaN(r)) return null;
  return { kind: 'circle', radiusFrac: r };
}

export function parsePolygonClip(clipPath: string | undefined): CompositeClip | null {
  if (!clipPath) return null;
  const m = /^polygon\((.+)\)$/.exec(clipPath.trim());
  if (!m) return null;
  const points: Array<[number, number]> = [];
  for (const part of m[1].split(',')) {
    const t = part.trim().split(/\s+/);
    if (t.length < 2) return null;
    const x = parseFloat(t[0]);
    const y = parseFloat(t[1]);
    if (Number.isNaN(x) || Number.isNaN(y)) return null;
    points.push([x / 100, y / 100]);
  }
  return points.length >= 3 ? { kind: 'polygon', points } : null;
}

export function parseClipPath(clipPath: string | undefined): CompositeClip | null {
  const p = clipPath?.trim();
  if (!p) return null;
  return parseInsetClip(p) ?? parseCircleClip(p) ?? parsePolygonClip(p) ?? null;
}

/**
 * 解析 CSS transform 串（元素最终 style.transform 的子集）为数值。
 * translate 双参 = 百分比相对盒宽/高 → tx/ty 单位 %；检测到不支持的函数置 unsupported。
 */
export function parseTransformParts(transform: string | undefined): {
  tx: number; ty: number; scale: number; scaleX: number; scaleY: number; rotDeg: number; unsupported: boolean;
} {
  const out = { tx: 0, ty: 0, scale: 1, scaleX: 1, scaleY: 1, rotDeg: 0, unsupported: false };
  if (!transform) return out;
  const re = /(translate|translateX|translateY|scale|scaleX|scaleY|rotate)\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  let uniformScale = 1;
  let sx = 1;
  let sy = 1;
  while ((m = re.exec(transform))) {
    switch (m[1]) {
      case 'translate': {
        const parts = m[2].trim().split(/[,\s]+/);
        const x = parseFloat(parts[0]);
        const y = parts.length > 1 ? parseFloat(parts[1]) : 0;
        if (!Number.isNaN(x)) out.tx = x;
        if (!Number.isNaN(y)) out.ty = y;
        break;
      }
      case 'translateX': {
        const v = parseFloat(m[2]);
        if (!Number.isNaN(v)) out.tx = v;
        break;
      }
      case 'translateY': {
        const v = parseFloat(m[2]);
        if (!Number.isNaN(v)) out.ty = v;
        break;
      }
      case 'scale': {
        const parts = m[2].trim().split(/[,\s]+/);
        const a = parseFloat(parts[0]);
        if (parts.length > 1) {
          // scale(a, b) = 轴独立的 scaleX/scaleY
          if (!Number.isNaN(a)) sx = a;
          const b = parseFloat(parts[1]);
          if (!Number.isNaN(b)) sy = b;
        } else if (!Number.isNaN(a)) {
          uniformScale = a;
        }
        break;
      }
      case 'scaleX': {
        const v = parseFloat(m[2]);
        if (!Number.isNaN(v)) sx = v;
        break;
      }
      case 'scaleY': {
        const v = parseFloat(m[2]);
        if (!Number.isNaN(v)) sy = v;
        break;
      }
      case 'rotate': {
        const v = parseFloat(m[2]);
        if (!Number.isNaN(v)) out.rotDeg = v;
        break;
      }
    }
  }
  out.scale = uniformScale;
  out.scaleX = sx;
  out.scaleY = sy;
  out.unsupported = /(perspective|skew|matrix|rotate3d|rotateX|rotateY)/.test(transform);
  return out;
}

/** transform-origin 关键字 → 盒内锚点比例（0..1） */
export function parseOrigin(origin: string | undefined): { x: number; y: number } {
  if (!origin) return { x: 0.5, y: 0.5 };
  const map: Record<string, number> = { left: 0, right: 1, center: 0.5, top: 0, bottom: 1 };
  const toks = origin.trim().split(/\s+/);
  let x = 0.5;
  let y = 0.5;
  if (toks.length === 1) {
    if (toks[0] === 'left' || toks[0] === 'right') x = map[toks[0]];
    else if (toks[0] === 'top' || toks[0] === 'bottom') y = map[toks[0]];
  } else if (toks.length >= 2) {
    if (toks[0] in map) x = map[toks[0]];
    if (toks[1] in map) y = map[toks[1]];
  }
  return { x, y };
}

/* ---------------- 场景构建 ---------------- */

/** 素材 contain 适配后的画布矩形（= 池内 object-fit:contain 的可见内容盒） */
export function containRect(
  canvasW: number,
  canvasH: number,
  mediaW: number,
  mediaH: number,
): { x: number; y: number; w: number; h: number } {
  if (mediaW <= 0 || mediaH <= 0) return { x: 0, y: 0, w: canvasW, h: canvasH };
  const s = Math.min(canvasW / mediaW, canvasH / mediaH);
  const w = mediaW * s;
  const h = mediaH * s;
  return { x: (canvasW - w) / 2, y: (canvasH - h) / 2, w, h };
}

export interface TransitionSceneInput {
  clipAId: string;
  clipBId: string;
  aMediaW: number;
  aMediaH: number;
  bMediaW: number;
  bMediaH: number;
  /** 元素盒尺寸（画布 CSS 像素） */
  canvasW: number;
  canvasH: number;
  /** 两层的完整 style.transform 串（基础变换 + 转场附加变换拼接后的最终值） */
  aTransform?: string;
  bTransform?: string;
  /** 最终不透明度（已含关键帧/淡入/动画/转场乘子） */
  aOpacity: number;
  bOpacity: number;
  /** 最终 clipPath（已并入用户裁剪/蒙版），缺省用 frame 的转场裁剪 */
  aClipPath?: string;
  bClipPath?: string;
  /** 最终 CSS filter 串（调色+模糊等，ctx.filter 直接可用） */
  aFilter?: string;
  bFilter?: string;
}

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/**
 * 由转场帧视觉 + 两层最终 style.transform/opacity 构建 canvas 合成场景。
 * frame 里的 aClipPath/bClipPath 相对元素盒（画布盒），与 DOM clip-path 语义一致。
 */
export function buildTransitionScene(
  frame: TransitionFrameVisual,
  input: TransitionSceneInput,
): CompositeScene {
  const box = { x: 0, y: 0, w: input.canvasW, h: input.canvasH };
  const mk = (
    clipId: string,
    mediaW: number,
    mediaH: number,
    transform: string | undefined,
    opacity: number,
    clipPath: string | undefined,
    origin: string | undefined,
    filter: string,
  ): CompositeLayer => {
    const t = parseTransformParts(transform);
    const o = parseOrigin(origin);
    return {
      clipId,
      box,
      content: containRect(input.canvasW, input.canvasH, mediaW, mediaH),
      opacity: clamp01(opacity),
      clip: parseClipPath(clipPath),
      translateX: (t.tx / 100) * input.canvasW,
      translateY: (t.ty / 100) * input.canvasH,
      scaleX: t.scale * t.scaleX,
      scaleY: t.scale * t.scaleY,
      rotate: (t.rotDeg * Math.PI) / 180,
      originX: o.x,
      originY: o.y,
      filter,
    };
  };

  const a = mk(input.clipAId, input.aMediaW, input.aMediaH, input.aTransform ?? frame.aExtraTransform, input.aOpacity, input.aClipPath ?? frame.aClipPath, frame.aOrigin, input.aFilter ?? frame.aFilter ?? '');
  const b = mk(input.clipBId, input.bMediaW, input.bMediaH, input.bTransform ?? frame.bExtraTransform, input.bOpacity, input.bClipPath ?? frame.bClipPath, frame.bOrigin, input.bFilter ?? frame.bFilter ?? '');

  const flash = frame.flash
    ? { color: frame.flash.color === 'white' ? '#ffffff' : '#000000', alpha: clamp01(frame.flash.opacity) }
    : null;
  return { layers: [a, b], flash, dpr: 1 };
}

/** 便捷入口：直接由 type/p 取帧视觉 */
export function buildTransitionSceneForType(
  type: TransitionType,
  p: number,
  input: TransitionSceneInput,
): CompositeScene {
  return buildTransitionScene(transitionFrameVisual(type, p), input);
}

/* ---------------- 几何（node 可测） ---------------- */

/** 裁剪路径点列（画布坐标，相对 box），用于测试与绘制共用 */
export function clipPathPoints(clip: CompositeClip, box: CompositeLayer['box']): Array<[number, number]> {
  switch (clip.kind) {
    case 'inset':
      return [
        [box.x + box.w * clip.left, box.y + box.h * clip.top],
        [box.x + box.w * (1 - clip.right), box.y + box.h * clip.top],
        [box.x + box.w * (1 - clip.right), box.y + box.h * (1 - clip.bottom)],
        [box.x + box.w * clip.left, box.y + box.h * (1 - clip.bottom)],
      ];
    case 'polygon':
      return clip.points.map(([px, py]) => [box.x + box.w * px, box.y + box.h * py] as [number, number]);
    case 'circle':
      return [];
  }
}

/** clip 为 inset 时的裁剪矩形（绘制/测试共用） */
export function insetRect(
  clip: Extract<CompositeClip, { kind: 'inset' }>,
  box: CompositeLayer['box'],
): { x: number; y: number; w: number; h: number } {
  return {
    x: box.x + box.w * clip.left,
    y: box.y + box.h * clip.top,
    w: Math.max(0, box.w * (1 - clip.left - clip.right)),
    h: Math.max(0, box.h * (1 - clip.top - clip.bottom)),
  };
}

/** CSS circle(r%)：r 相对 sqrt(w²+h²)/sqrt(2)（transition-render 满幅 71% ≈ 覆盖对角） */
export function circleRadiusPx(clip: Extract<CompositeClip, { kind: 'circle' }>, box: CompositeLayer['box']): number {
  return clip.radiusFrac * (Math.hypot(box.w, box.h) / Math.SQRT2);
}

/* ---------------- DOM 绘制 ---------------- */

type Drawable = CanvasImageSource;

function layerDraw(ctx: CanvasRenderingContext2D, layer: CompositeLayer, source: Drawable): void {
  const { box, content } = layer;
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  if (layer.filter) ctx.filter = layer.filter;

  // clip 先于变换应用（CSS 语义：clip-path 在元素局部坐标裁剪，transform 再映射）
  const clip = layer.clip;
  if (clip) {
    ctx.beginPath();
    if (clip.kind === 'inset') {
      const r = insetRect(clip, box);
      ctx.rect(r.x, r.y, r.w, r.h);
    } else if (clip.kind === 'circle') {
      ctx.arc(box.x + box.w / 2, box.y + box.h / 2, Math.max(0, circleRadiusPx(clip, box)), 0, Math.PI * 2);
    } else {
      const pts = clipPathPoints(clip, box);
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
    }
    ctx.clip();
  }

  // 变换：围绕 box 上的 origin 锚点
  const ox = box.x + box.w * layer.originX;
  const oy = box.y + box.h * layer.originY;
  ctx.translate(ox + layer.translateX, oy + layer.translateY);
  if (layer.rotate) ctx.rotate(layer.rotate);
  if (layer.scaleX !== 1 || layer.scaleY !== 1) ctx.scale(layer.scaleX, layer.scaleY);
  ctx.translate(-ox, -oy);

  ctx.drawImage(source, content.x, content.y, content.w, content.h);
  ctx.restore();
}

/**
 * 渲染一帧合成场景到 canvas。返回 false = 未绘制（上下文/源不可用），调用方应回退 DOM。
 */
export function drawComposite(
  canvas: HTMLCanvasElement,
  scene: CompositeScene,
  sources: Record<string, Drawable | null | undefined>,
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const resolved = scene.layers.map((l) => ({ layer: l, src: sources[l.clipId] }));
  if (resolved.some((r) => !r.src)) return false;
  const dpr = scene.dpr > 0 ? scene.dpr : 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
  for (const { layer, src } of resolved) layerDraw(ctx, layer, src as Drawable);
  if (scene.flash && scene.flash.alpha > 0.003) {
    ctx.save();
    ctx.globalAlpha = scene.flash.alpha;
    ctx.fillStyle = scene.flash.color;
    ctx.fillRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    ctx.restore();
  }
  return true;
}
