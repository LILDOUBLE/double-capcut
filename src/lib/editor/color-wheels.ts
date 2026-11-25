/**
 * 9I 色轮 Lift/Gamma/Gain + LUT 导入（对照剪映「调色」色轮）。
 * - 每轮 RGB 偏移 -1..1，存 Clip.colorWheels JSON（一列 TEXT，不加 9 列）。
 * - 导出：lift→colorlevels 输出黑点、gain→输出白点（1-x）、gamma→curves master 中点提降。
 * - 预览：CSS filter 近似（亮度/对比乘子），LUT 预览不真渲染（标注近似）。
 */

export type RgbOffset = [number, number, number]; // r,g,b 各 -1..1

export interface ColorWheels {
  lift?: RgbOffset;
  gamma?: RgbOffset;
  gain?: RgbOffset;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function colorWheelsActive(w: ColorWheels | undefined | null): boolean {
  if (!w) return false;
  for (const key of ['lift', 'gamma', 'gain'] as const) {
    const off = w[key];
    if (off && off.some((v) => Math.abs(v) > 1e-3)) return true;
  }
  return false;
}

/**
 * 色轮 → ffmpeg 滤镜数组。
 * lift>0 抬高黑点(romin=lift*0.4)；lift<0 压黑暗点(romin=0 且提 aimin 近似为压 romax 反向)→ 统一用 romin 正区间 + 负值提 aimin。
 * gain>0 抬白点(romax=1)、gain<0 收白点(romax=1+gain*0.4)。
 * gamma 用 curves master 中点 pow(0.5, 1/g) 近似（g=1+gamma 限 0.25..3）。
 */
export function colorWheelsToFFmpeg(w: ColorWheels | undefined | null): string[] {
  if (!colorWheelsActive(w)) return [];
  const filters: string[] = [];
  const lift = w!.lift ?? [0, 0, 0];
  const gain = w!.gain ?? [0, 0, 0];
  const gamma = w!.gamma ?? [0, 0, 0];

  const opts: string[] = [];
  const chMap = [['r', 0], ['g', 1], ['b', 2]] as const;
  for (const [ch, i] of chMap) {
    const l = clamp(lift[i] ?? 0, -1, 1);
    if (l > 0.001) opts.push(`${ch}omin=${round3(clamp(l * 0.4, 0, 0.8))}`);
    else if (l < -0.001) opts.push(`${ch}imin=${round3(clamp(-l * 0.5, 0, 0.9))}`);
    const g = clamp(gain[i] ?? 0, -1, 1);
    if (g < -0.001) opts.push(`${ch}omax=${round3(clamp(1 + g * 0.4, 0.2, 0.999))}`);
  }
  // gain>0：把白点顶满意义不大，改为提 aimax（截输入白点 → 整体提亮）
  for (const [ch, i] of chMap) {
    const g = clamp(gain[i] ?? 0, -1, 1);
    if (g > 0.001) opts.push(`${ch}imax=${round3(clamp(1 - g * 0.4, 0.2, 0.999))}`);
  }
  if (opts.length > 0) filters.push(`colorlevels=${opts.join(':')}`);

  const gmAvg = clamp(1 + (clamp(gamma[0] ?? 0, -1, 1) + clamp(gamma[1] ?? 0, -1, 1) + clamp(gamma[2] ?? 0, -1, 1)) / 3, 0.25, 3);
  if (Math.abs(gmAvg - 1) > 0.01) {
    const mid = Math.pow(0.5, 1 / gmAvg);
    filters.push(`curves=master='0/0 0.5/${round3(mid)} 1/1'`);
  }
  return filters;
}

/** 色轮 → CSS filter 近似乘子（预览用）。 */
export function colorWheelsToCss(w: ColorWheels | undefined | null): { brightness: number; contrast: number } {
  if (!colorWheelsActive(w)) return { brightness: 1, contrast: 1 };
  const sum = (off: RgbOffset | undefined) => (off ? (off[0] + off[1] + off[2]) / 3 : 0);
  const lift = sum(w!.lift);
  const gamma = sum(w!.gamma);
  const gain = sum(w!.gain);
  const brightness = clamp(1 + gamma * 0.25 + gain * 0.15 - lift * 0.1, 0.3, 2);
  const contrast = clamp(1 - gamma * 0.15 + lift * 0.2, 0.4, 2);
  return { brightness, contrast };
}

export function parseColorWheels(raw: string | null | undefined): ColorWheels | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as ColorWheels;
    return colorWheelsActive(obj) ? obj : null;
  } catch {
    return null;
  }
}

export function serializeColorWheels(w: ColorWheels | undefined | null): string | null {
  return colorWheelsActive(w) ? JSON.stringify(w) : null;
}

/** LUT 文件路径 → ffmpeg lut3d 滤镜（Windows 路径需转义单引号与冒号）。 */
export function lutToFFmpeg(lutPath: string | undefined | null): string | null {
  if (!lutPath || !/\.(cube|dat|3dl)$/i.test(lutPath)) return null;
  const esc = lutPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `lut3d=file='${esc}'`;
}
