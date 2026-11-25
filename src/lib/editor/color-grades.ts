/**
 * 9E 调色预设 + RGB 曲线（对照剪映"调节"面板）。
 * - 曲线数据 = 每通道 0..4 个控制点（x/y 均 0..1），存 Clip.curves JSON。
 * - 导出走 ffmpeg curves= 的点串（真渲染）；预览用曲线斜率推导亮度/对比度近似 + 可选 LUT 滤镜。
 */

export type CurveChannel = 'rgb' | 'r' | 'g' | 'b';
export type CurvePoints = Partial<Record<CurveChannel, Array<[number, number]>>>;

export interface ColorPreset {
  id: string;
  name: string;
  /** 相对当前值的增量（与滑杆同量程：-1..1） */
  brightness: number;
  contrast: number;
  saturate: number;
  temperature: number;
  curves?: CurvePoints;
}

/** 剪映"调节-滤镜/一键调节"代表预设（增量语义，可叠加再手动微调） */
export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'clear', name: '清透', brightness: 0.06, contrast: 0.08, saturate: 0.12, temperature: 0.04 },
  { id: 'food', name: '美食', brightness: 0.05, contrast: 0.12, saturate: 0.25, temperature: 0.12 },
  { id: 'landscape', name: '风景', brightness: 0.02, contrast: 0.15, saturate: 0.2, temperature: -0.06 },
  { id: 'skin', name: '人像', brightness: 0.07, contrast: 0.04, saturate: -0.05, temperature: 0.08,
    curves: { rgb: [[0, 0.04], [0.5, 0.56], [1, 1]] } },
  { id: 'film', name: '胶片', brightness: -0.02, contrast: 0.2, saturate: -0.1, temperature: 0.06,
    curves: { rgb: [[0, 0.06], [0.25, 0.22], [0.75, 0.8], [1, 0.96]] } },
  { id: 'bw', name: '黑白', brightness: 0.02, contrast: 0.25, saturate: -1, temperature: 0 },
  { id: 'cool', name: '冷调', brightness: 0, contrast: 0.08, saturate: 0.05, temperature: -0.2 },
  { id: 'sunset', name: '夕阳', brightness: 0.04, contrast: 0.1, saturate: 0.22, temperature: 0.25 },
];

export function colorPresetById(id: string | undefined): ColorPreset | undefined {
  return COLOR_PRESETS.find((p) => p.id === id);
}

export function curvesActive(curves: CurvePoints | undefined): boolean {
  if (!curves) return false;
  return (Object.keys(curves) as CurveChannel[]).some((ch) => (curves[ch]?.length ?? 0) >= 2);
}

/** 通道曲线 → ffmpeg curves 点串："0/0 0.5/0.6 1/1"（保留两位） */
export function curvesToFFmpegPoints(points: Array<[number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(2)}/${y.toFixed(2)}`).join(' ');
}

/** Clip.curves → ffmpeg `curves=...` 滤镜串（rgb→master）；无有效曲线返回 null */
export function curvesToFFmpeg(curves: CurvePoints | undefined): string | null {
  if (!curvesActive(curves)) return null;
  const parts: string[] = [];
  const rgb = curves?.rgb;
  if (rgb && rgb.length >= 2) parts.push(`master='${curvesToFFmpegPoints(rgb)}'`);
  for (const ch of ['r', 'g', 'b'] as const) {
    const pts = curves?.[ch];
    if (pts && pts.length >= 2) parts.push(`${ch}='${curvesToFFmpegPoints(pts)}'`);
  }
  return parts.length > 0 ? `curves=${parts.join(':')}` : null;
}

/**
 * 曲线按段线性插值求值（与预览一致；用于进度/近似）。
 * 输入输出均 0..1；空曲线=恒等。
 */
export function evalCurve(points: Array<[number, number]> | undefined, x: number): number {
  if (!points || points.length === 0) return x;
  const pts = [...points].sort((a, b) => a[0] - b[0]);
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    if (x >= x0 && x <= x1) {
      const t = x1 - x0 <= 1e-6 ? 0 : (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return x;
}

/**
 * 预览近似：把 rgb 曲线折算成 CSS filter 的 brightness/contrast
 * （中点抬升≈亮度；两端压缩≈对比度）。返回乘子，1=不变。
 */
export function curvePreviewFilters(curves: CurvePoints | undefined): { brightness: number; contrast: number } {
  const rgb = curves?.rgb;
  if (!rgb || rgb.length < 2) return { brightness: 1, contrast: 1 };
  const mid = evalCurve(rgb, 0.5);
  const lo = evalCurve(rgb, 0.25);
  const hi = evalCurve(rgb, 0.75);
  // 亮度乘子：中点输出/输入，限幅
  const brightness = Math.max(0.4, Math.min(1.8, mid / 0.5));
  // 对比度乘子：(hi-lo) 相对线性区间 0.5 的比
  const contrast = Math.max(0.5, Math.min(2, (hi - lo) / 0.5));
  return { brightness, contrast };
}

/** 序列化/反序列化（DB 存 JSON 字符串；空/无效 → null） */
export function parseCurves(raw: string | null | undefined): CurvePoints | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as CurvePoints;
    return curvesActive(obj) ? obj : null;
  } catch {
    return null;
  }
}

export function serializeCurves(curves: CurvePoints | undefined | null): string | null {
  return curvesActive(curves ?? undefined) ? JSON.stringify(curves) : null;
}

/**
 * 9K 高光/阴影/褪色 → ffmpeg curves master 点串。
 * 阴影调 0.25 点、高光调 0.75 点、褪色抬黑点（0 点），单调化防交叉。
 * 全 0/无效 → null。
 */
export function highlightsShadowsFadeToFFmpeg(
  highlights: number | undefined,
  shadows: number | undefined,
  fade: number | undefined,
): string | null {
  const h = Math.max(-1, Math.min(1, highlights ?? 0));
  const sh = Math.max(-1, Math.min(1, shadows ?? 0));
  const f = Math.max(0, Math.min(1, fade ?? 0));
  if (h === 0 && sh === 0 && f === 0) return null;
  // 按序单调化，任何极端组合下曲线不交叉
  const p0 = f * 0.18;
  let p25 = Math.min(0.62, Math.max(0.04, 0.25 + sh * 0.2));
  p25 = Math.max(p25, p0 + 0.02);
  let p5 = 0.5;
  p5 = Math.max(p5, p25 + 0.02);
  let p75 = Math.min(0.96, 0.75 + h * 0.18);
  p75 = Math.max(p75, p5 + 0.02);
  return `curves=master='0/${p0.toFixed(3)} 0.25/${p25.toFixed(3)} 0.5/${p5.toFixed(3)} 0.75/${p75.toFixed(3)} 1/1'`;
}

/**
 * 9K 高光/阴影/褪色 → CSS filter 预览近似：亮度+对比度乘子。
 * 阴影≈亮度，高光≈对比度，褪色≈提亮压对比（黑灰感）。
 */
export function highlightsShadowsFadePreviewFilters(
  highlights: number | undefined,
  shadows: number | undefined,
  fade: number | undefined,
): { brightness: number; contrast: number } {
  const h = Math.max(-1, Math.min(1, highlights ?? 0));
  const sh = Math.max(-1, Math.min(1, shadows ?? 0));
  const f = Math.max(0, Math.min(1, fade ?? 0));
  const brightness = Math.max(0.5, Math.min(1.6, 1 + sh * 0.22 + h * 0.06 + f * 0.1));
  const contrast = Math.max(0.5, Math.min(1.8, 1 + h * 0.22 - sh * 0.12 - f * 0.25));
  return { brightness, contrast };
}
