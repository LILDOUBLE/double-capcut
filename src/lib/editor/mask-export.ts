/**
 * 9R 蒙版导出真渲染 — 与 transition-render.maskVisual 的 CSS 语义对齐：
 * 用 ffmpeg geq 按遮罩函数乘 RGB（叠加轨同时乘 alpha → 真透明；主轨外区乘成黑 = 预览黑底观感）。
 *
 * CSS→ffmpeg 对照（W/H=当前帧尺寸，X/Y=像素坐标，f=羽化/内缩 %）：
 * - circle/heart/star：CSS radial circle 半径 % 相对 hypot(W,H)/√2；heart/star 导出为圆形近似。
 * - linear：左半不透明（反选=右半），羽化带在分界处。
 * - mirror：上半（反选=下半）硬边。
 * - rectangle 正选：clip-path inset(f%) 硬边内缩；反选：四边渐变羽化的中心矩形。
 */
export interface MaskFFmpegOptions {
  alpha?: boolean; // 叠加轨：alpha 一并乘（真透明）；否则只乘 RGB（外区变黑，同预览黑底）
}

const SQRT_HALF = '1.414214';
const f2 = (x: number) => String(Math.round(x * 100000) / 100000);

/** 遮罩亮度函数 m(X,Y)∈[0,1]（逗号已转义，可直接嵌进 geq 参数） */
export function maskExpr(type: string, featherIn = 0, invert = false): string | null {
  if (!type) return null;
  const f = Math.max(0, Math.min(50, featherIn)) / 100;
  const soft = f >= 0.005;
  switch (type) {
    case 'circle':
    case 'heart':
    case 'star': {
      const d = `hypot(X-0.5*W\\,Y-0.5*H)`;
      const u = `hypot(W\\,H)/${SQRT_HALF}`;
      if (!soft) return invert ? `gte(${d}\\,${u}*0.5)` : `lte(${d}\\,${u}*0.5)`;
      return invert
        ? `clip((${d}-${u}*(${f2(0.5 - f)}))/(${u}*${f2(f)})\\,0\\,1)`
        : `clip((${u}*0.5-${d})/(${u}*${f2(f)})\\,0\\,1)`;
    }
    case 'linear': {
      const ramp = `W*${f2(f)}`;
      if (!soft) return invert ? `gte(X\\,0.5*W)` : `lte(X\\,0.5*W)`;
      return invert
        ? `clip((X-(0.5-${f2(f)})*W)/${ramp}\\,0\\,1)`
        : `clip((0.5*W-X)/${ramp}\\,0\\,1)`;
    }
    case 'mirror':
      return invert ? `gte(Y\\,0.5*H)` : `lte(Y\\,0.5*H)`;
    case 'rectangle': {
      if (invert) {
        if (!soft) return '1'; // 反选+无羽化=全不透明（CSS 渐变带宽为 0 的退化情形）
        // 中心矩形 [f,1-f] 不透明，四边 f 带宽线性羽化
        return [
          `clip((X-${f2(f)}*W)/(W*${f2(f)})\\,0\\,1)`,
          `clip(((1-${f2(f)})*W-X)/(W*${f2(f)})\\,0\\,1)`,
          `clip((Y-${f2(f)}*H)/(H*${f2(f)})\\,0\\,1)`,
          `clip(((1-${f2(f)})*H-Y)/(H*${f2(f)})\\,0\\,1)`,
        ].join('*');
      }
      // 正选 = clip-path inset(f%)：硬边内缩（f 是内缩量，不是羽化）
      return `between(X\\,${f2(f)}*W\\,(1-${f2(f)})*W)*between(Y\\,${f2(f)}*H\\,(1-${f2(f)})*H)`;
    }
    default:
      return null;
  }
}

/**
 * 生成插入视频滤镜链的蒙版滤镜（放在 setpts/防抖之后、其余几何之前：
 * 与 CSS 一致——mask 作用于元素盒，随后 transform 连遮罩一起变换）。无蒙版返回 []。
 */
export function maskToFFmpeg(
  type: string | undefined,
  featherIn: number | undefined,
  invert: boolean | undefined,
  opts: MaskFFmpegOptions = {},
): string[] {
  const m = maskExpr(type ?? '', featherIn ?? 0, invert ?? false);
  if (!m || m === '1') return [];
  const mult = (ch: string) => `${ch}='${ch}(X\\,Y)*(${m})'`;
  if (opts.alpha) {
    return [
      'format=gbrap',
      // geq 里当前平面的采样函数叫 p()，不存在 a(X,Y)（ffmpeg 实测 Unknown function）
      `geq=${mult('r')}:${mult('g')}:${mult('b')}:a='p(X\\,Y)*(${m})'`,
      'format=yuva420p',
    ];
  }
  return ['format=gbrp', `geq=${mult('r')}:${mult('g')}:${mult('b')}`, 'format=yuv420p'];
}
