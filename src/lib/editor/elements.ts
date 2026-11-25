/**
 * 9J 元素生成器：形状 / 贴纸 / 背景 → 1920x1080 PNG（Canvas 同源，无外部资源）。
 * 生成的图作为普通 image 素材进素材池，可拖到时间轴当画中画/背景。
 */

export type ShapeKind = 'rect' | 'roundRect' | 'circle' | 'triangle' | 'arrow' | 'star' | 'line';
export type StickerGlyph = '😀' | '👍' | '❤️' | '🔥' | '✨' | '🎉' | '💬' | '❗' | '❓' | '✅' | '⭐' | '🎬';

export interface ShapeOptions {
  fill?: string;        // CSS 颜色，默认白
  stroke?: string;      // 描边色（不填=无描边）
  strokeWidth?: number; // 默认 0
  /** 形状占画布宽度比例（0.05-1），默认 0.3 */
  size?: number;
  /** 位置（画布相对坐标 0-1），默认居中 */
  cx?: number;
  cy?: number;
}

export interface GradientOptions {
  from: string;
  to: string;
  angleDeg?: number; // 0=从上到下
}

export const SHAPE_LABELS: Array<{ kind: ShapeKind; label: string }> = [
  { kind: 'rect', label: '矩形' },
  { kind: 'roundRect', label: '圆角矩形' },
  { kind: 'circle', label: '圆形' },
  { kind: 'triangle', label: '三角形' },
  { kind: 'arrow', label: '箭头' },
  { kind: 'star', label: '星形' },
  { kind: 'line', label: '横线' },
];

export const STICKER_GLYPHS: StickerGlyph[] = ['😀', '👍', '❤️', '🔥', '✨', '🎉', '💬', '❗', '❓', '✅', '⭐', '🎬'];

/** 纯色背景预设（剪映背景色近似） */
export const BG_SOLID_PRESETS: Array<{ label: string; color: string }> = [
  { label: '黑', color: '#000000' },
  { label: '白', color: '#FFFFFF' },
  { label: '深灰', color: '#1F2328' },
  { label: '奶油', color: '#FFF6E5' },
  { label: '复古绿', color: '#2E4E3F' },
  { label: '藏蓝', color: '#1C2B4A' },
];

/** 渐变背景预设（剪映背景渐变近似） */
export const BG_GRADIENT_PRESETS: Array<{ label: string; from: string; to: string; angleDeg: number }> = [
  { label: '日落', from: '#FF9A62', to: '#7A2F55', angleDeg: 0 },
  { label: '海洋', from: '#2E86DE', to: '#0B3C5D', angleDeg: 0 },
  { label: '极光', from: '#43E97B', to: '#38F9D7', angleDeg: 45 },
  { label: '紫罗兰', from: '#8E2DE2', to: '#4A00E0', angleDeg: 0 },
  { label: '暖阳', from: '#FDCB6E', to: '#FF7675', angleDeg: 90 },
  { label: '石墨', from: '#3A3A3C', to: '#0D0D0F', angleDeg: 0 },
];

export const CANVAS_W = 1920;
export const CANVAS_H = 1080;

function drawStarPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rOuter: number, rInner: number, points: number, rot: number): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = rot + (Math.PI * i) / points - Math.PI / 2;
    const x = cx + r * Math.cos(a);
    const y = cy + r * Math.sin(a);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** 在 1920x1080 画布中心区域绘制形状（透明背景）。 */
export function drawShapeToCanvas(canvas: HTMLCanvasElement, kind: ShapeKind, opts?: ShapeOptions): void {
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  const size = Math.max(0.05, Math.min(1, opts?.size ?? 0.3)) * CANVAS_W;
  const cx = (opts?.cx ?? 0.5) * CANVAS_W;
  const cy = (opts?.cy ?? 0.5) * CANVAS_H;
  const half = size / 2;
  ctx.fillStyle = opts?.fill ?? '#FFFFFF';
  ctx.strokeStyle = opts?.stroke ?? 'transparent';
  ctx.lineWidth = opts?.strokeWidth ?? 0;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (kind) {
    case 'rect':
      ctx.beginPath();
      ctx.rect(cx - half, cy - half * 0.66, size, size * 0.66);
      break;
    case 'roundRect': {
      const r = size * 0.12;
      const x = cx - half, y = cy - half * 0.66, w = size, h = size * 0.66;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
      break;
    }
    case 'circle':
      ctx.beginPath();
      ctx.arc(cx, cy, half, 0, Math.PI * 2);
      break;
    case 'triangle':
      ctx.beginPath();
      ctx.moveTo(cx, cy - half);
      ctx.lineTo(cx + half, cy + half * 0.75);
      ctx.lineTo(cx - half, cy + half * 0.75);
      ctx.closePath();
      break;
    case 'arrow': {
      // 指向右的粗箭头（剪映箭头贴纸近似）
      const bodyH = size * 0.22;
      const headW = size * 0.35;
      ctx.beginPath();
      ctx.moveTo(cx - half, cy - bodyH / 2);
      ctx.lineTo(cx + half - headW, cy - bodyH / 2);
      ctx.lineTo(cx + half - headW, cy - half * 0.6);
      ctx.lineTo(cx + half, cy);
      ctx.lineTo(cx + half - headW, cy + half * 0.6);
      ctx.lineTo(cx + half - headW, cy + bodyH / 2);
      ctx.lineTo(cx - half, cy + bodyH / 2);
      ctx.closePath();
      break;
    }
    case 'star':
      drawStarPath(ctx, cx, cy, half, half * 0.45, 5, 0);
      break;
    case 'line':
      ctx.beginPath();
      ctx.moveTo(cx - half, cy);
      ctx.lineTo(cx + half, cy);
      ctx.lineWidth = Math.max(6, size * 0.05);
      ctx.strokeStyle = opts?.fill ?? '#FFFFFF';
      ctx.stroke();
      return;
  }
  if (ctx.lineWidth > 0 && opts?.stroke) ctx.stroke();
  ctx.fill();
}

/** 贴纸：emoji 居中绘制（透明背景）。 */
export function drawStickerToCanvas(canvas: HTMLCanvasElement, glyph: string, sizePx: number = 480): void {
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.font = `${sizePx}px "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph, CANVAS_W / 2, CANVAS_H / 2 + sizePx * 0.05);
}

/** 纯色背景。 */
export function drawSolidBgToCanvas(canvas: HTMLCanvasElement, color: string): void {
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
}

/** 线性渐变背景（angleDeg：0=上到下，90=左到右）。 */
export function drawGradientBgToCanvas(canvas: HTMLCanvasElement, opts: GradientOptions): void {
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const ang = ((opts.angleDeg ?? 0) * Math.PI) / 180;
  const len = Math.abs(CANVAS_W * Math.sin(ang)) + Math.abs(CANVAS_H * Math.cos(ang));
  const cx = CANVAS_W / 2, cy = CANVAS_H / 2;
  const dx = (Math.sin(ang) * len) / 2, dy = (Math.cos(ang) * len) / 2;
  const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  grad.addColorStop(0, opts.from);
  grad.addColorStop(1, opts.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
}
