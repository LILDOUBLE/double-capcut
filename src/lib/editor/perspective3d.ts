/**
 * 9N 3D 透视（剪映「旋转」X/Y 轴）：
 * - 预览：CSS `perspective(900px) rotateX() rotateY()`（transform 串尾部追加）。
 * - 导出：ffmpeg `perspective=sense=destination`，用同一针孔投影模型把画面
 *   四角投到目的四边形上，与 CSS 视觉尽量一致。
 *
 * 投影模型（与 CSS perspective 同构；屏幕坐标 y 向下、z 朝相机）：
 * rotateX 后 rotateY，相机在 z=+f 看向 -z，透视除法 x' = f*x/(f - z)。
 * CSS rotateX(+)=上边远离、rotateY(+)=右边远离（右手系，y 向下推导一致）。
 * 导出滤镜表达式里 f 取 1.78*H（≈ CSS 900px / 预览窗高 ~506px，随幅面等比）。
 */

export const PERSPECTIVE_DISTANCE_PX = 900;
/** 导出表达式焦距 = FOV_K * H（与预览元素比例等比，见文件头）。 */
export const PERSPECTIVE_FOV_K = 1.78;

/** 任一角度超阈值即视为"有 3D 旋转"。 */
export function hasPerspective3d(rotateX: number | undefined, rotateY: number | undefined): boolean {
  return Math.abs(rotateX ?? 0) > 0.01 || Math.abs(rotateY ?? 0) > 0.01;
}

/** 剪映 UI 范围 ±45°，容许到 ±80 钳制避免投影退化（f - z → 0）。 */
function clampDeg(v: number): number {
  return Math.max(-80, Math.min(80, v));
}

/** 预览 transform 尾部片段；无旋转时 null。 */
export function perspective3dCss(rotateX: number | undefined, rotateY: number | undefined): string | null {
  if (!hasPerspective3d(rotateX, rotateY)) return null;
  const rx = clampDeg(rotateX ?? 0);
  const ry = clampDeg(rotateY ?? 0);
  return `perspective(${PERSPECTIVE_DISTANCE_PX}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
}

interface Trig {
  cosX: number; sinX: number; cosY: number; sinY: number;
}

function trigOf(rotateX: number | undefined, rotateY: number | undefined): Trig {
  const rx = (clampDeg(rotateX ?? 0) * Math.PI) / 180;
  const ry = (clampDeg(rotateY ?? 0) * Math.PI) / 180;
  return { cosX: Math.cos(rx), sinX: Math.sin(rx), cosY: Math.cos(ry), sinY: Math.sin(ry) };
}

export interface DestQuad {
  x0: number; y0: number; // 左上
  x1: number; y1: number; // 右上
  x2: number; y2: number; // 左下
  x3: number; y3: number; // 右下
}

/** 单角投影（画面中心为原点），返回像素坐标（左上为画面原点）。 */
function projectCorner(w: number, h: number, px: number, py: number, t: Trig, f: number): [number, number] {
  const y1 = py * t.cosX;
  const z1 = py * t.sinX;
  const x2 = px * t.cosY + z1 * t.sinY;
  const z2 = -px * t.sinY + z1 * t.cosY;
  const s = f / Math.max(1e-6, f - z2);
  return [w / 2 + x2 * s, h / 2 + y1 * s];
}

/**
 * 3D 旋转后的目的四边形（像素坐标，画面原点=左上），w/h 为帧尺寸数值。
 */
export function perspective3dQuad(
  w: number,
  h: number,
  rotateX: number | undefined,
  rotateY: number | undefined,
  distance: number = PERSPECTIVE_DISTANCE_PX,
): DestQuad {
  const t = trigOf(rotateX, rotateY);
  const [x0, y0] = projectCorner(w, h, -w / 2, -h / 2, t, distance);
  const [x1, y1] = projectCorner(w, h, w / 2, -h / 2, t, distance);
  const [x2, y2] = projectCorner(w, h, -w / 2, h / 2, t, distance);
  const [x3, y3] = projectCorner(w, h, w / 2, h / 2, t, distance);
  return { x0, y0, x1, y1, x2, y2, x3, y3 };
}

/** ffmpeg 滤镜参数数值（destination 四边形坐标，帧尺寸已知时用）。 */
export function perspective3dQuadFilterArgs(q: DestQuad): string {
  const f = (v: number): string => v.toFixed(2);
  return `x0=${f(q.x0)}:y0=${f(q.y0)}:x1=${f(q.x1)}:y1=${f(q.y1)}:x2=${f(q.x2)}:y2=${f(q.y2)}:x3=${f(q.x3)}:y3=${f(q.y3)}`;
}

/**
 * 导出滤镜串（帧尺寸链上未知 → W/H 表达式版）。无旋转返回 null。
 * 单角坐标：x' = W/2 + (cx*W + cy*H) * f/(f - (dz_w*W + dz_h*H))，f = K*H。
 */
export function perspective3dFilterExpr(
  rotateX: number | undefined,
  rotateY: number | undefined,
): string | null {
  if (!hasPerspective3d(rotateX, rotateY)) return null;
  const t = trigOf(rotateX, rotateY);
  const K = PERSPECTIVE_FOV_K;
  const n = (v: number): string => (v >= 0 ? `${v.toFixed(5)}` : `(${v.toFixed(5)})`);
  const corner = (sx: number, sy: number): { x: string; y: string } => {
    const y1c = (sy / 2) * t.cosX; // y1 = y1c*H
    const z1c = (sy / 2) * t.sinX; // z1 = z1c*H
    const x2c = (sx / 2) * t.cosY; // x2 = x2c*W + z1c*H
    const z2w = (-sx / 2) * t.sinY; // z2 = z2w*W + z1c*H
    const z2h = z1c * t.cosY;
    const denom = `((${(K - z2h).toFixed(5)}*H)-${n(z2w)}*W)`;
    const s = `(${K.toFixed(5)}*H)/${denom}`;
    const x = `W/2+(${n(x2c)}*W+${n(z1c * t.sinY)}*H)*${s}`;
    const y = `H/2+(${y1c.toFixed(5)}*H)*${s}`;
    return { x, y };
  };
  const c0 = corner(-1, -1);
  const c1 = corner(1, -1);
  const c2 = corner(-1, 1);
  const c3 = corner(1, 1);
  const q = `x0='${c0.x}':y0='${c0.y}':x1='${c1.x}':y1='${c1.y}':x2='${c2.x}':y2='${c2.y}':x3='${c3.x}':y3='${c3.y}'`;
  return `perspective=${q}:sense=destination`;
}

/**
 * 导出滤镜串（数值版）：帧尺寸（输出宽高等）已知时用，滤镜串更短更稳。
 */
export function perspective3dFilter(
  w: number,
  h: number,
  rotateX: number | undefined,
  rotateY: number | undefined,
): string | null {
  if (!hasPerspective3d(rotateX, rotateY)) return null;
  // 焦距与帧高等比（K*H），与 CSS perspective(900px)/窗高 ~506px 的同形投影
  const dist = PERSPECTIVE_FOV_K * h;
  const q = perspective3dQuad(w, h, rotateX, rotateY, dist);
  return `perspective=${perspective3dQuadFilterArgs(q)}:sense=destination`;
}

/**
 * 数值代入检查用：把表达式版滤镜与数值版四边形对照（W/H 已知时）。
 */
export function evalFilterExprQuad(exprFilter: string, W: number, H: number): DestQuad | null {
  const m = exprFilter.match(/^perspective=(.*):sense=destination$/);
  if (!m) return null;
  const out: Record<string, number> = {};
  for (const pm of m[1].matchAll(/([xyz][0-3])='([^']*)'/g)) {
    const raw = pm[2];
    out[pm[1]] = /^[-\d.]+$/.test(raw) ? Number(raw) : evalExprWithWH(raw, W, H);
  }
  if (Object.keys(out).length !== 8) return null;
  return { x0: out.x0, y0: out.y0, x1: out.x1, y1: out.y1, x2: out.x2, y2: out.y2, x3: out.x3, y3: out.y3 };
}

/** 只支持本项目生成的表达式（W H + - * / 括号 数字）。 */
function evalExprWithWH(expr: string, W: number, H: number): number {
  const js = expr.replace(/W/g, String(W)).replace(/H/g, String(H));
  if (!/^[\d\s+\-*/().eE]+$/.test(js)) throw new Error(`unsupported expr: ${expr}`);
  // eslint-disable-next-line no-new-func
  return Function(`"use strict"; return (${js});`)() as number;
}
