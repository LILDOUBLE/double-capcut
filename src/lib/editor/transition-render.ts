import type { TransitionType } from '@/types/timeline';

/**
 * 剪映式转场效果的单帧视觉计算：预览播放引擎与转场面板缩略图共用。
 * p = 转场进度 0..1（0=A 完整显示，1=B 完整显示）。
 * 效果目录按剪映转场面板的分组（基础/擦除/滑动/运镜/幻灯片/遮罩/特效），
 * 中文名为剪映真名；全部为 CSS transform/clip-path/filter 可实现的子集
 * （剪映完整库 1000+ 款需要 shader，见 pycapcut transition_meta）。
 */
export interface TransitionFrameVisual {
  aOpacity: number;
  bOpacity: number;
  /** B 层 CSS clip-path */
  bClipPath?: string;
  /** A 层 CSS clip-path（帷幕/分割类吃 A） */
  aClipPath?: string;
  /** 附加到 B 元素 flip 变换之后的 CSS transform 片段 */
  bExtraTransform?: string;
  /** 附加到 A 元素的 CSS transform 片段（立方体/故障的 A 层运动） */
  aExtraTransform?: string;
  /** B 层 transform-origin（压缩底边/立方体左边等） */
  bOrigin?: string;
  /** A 层 transform-origin */
  aOrigin?: string;
  /** B 层附加 CSS filter（模糊/饱和度/色相抖动），与调色 filter 串联 */
  bFilter?: string;
  /** A 层附加 CSS filter */
  aFilter?: string;
  /** 全屏闪光遮罩（闪黑/闪白/扫光）：盖在两层画面之上 */
  flash?: { color: 'black' | 'white'; opacity: number };
}

/** 参与重叠渲染（B 盖在 A 上）的转场类型；其余为旧版单边淡入淡出。 */
export const OVERLAP_TRANSITION_TYPES: ReadonlySet<TransitionType> = new Set<TransitionType>([
  'dissolve', 'blurDissolve', 'colorDissolve', 'fadeThroughBlack', 'fadeThroughWhite',
  'curtainHorizontal', 'curtainVertical',
  'wipeRight', 'wipeLeft', 'wipeDown', 'wipeUp',
  'slideFromLeft', 'slideFromRight', 'slideFromUp', 'slideFromDown',
  'pushIn', 'pullOut', 'swirl', 'zoomIn',
  'pageTurn', 'cube', 'compress', 'bounce', 'split',
  'circle', 'star', 'heart', 'paperTear',
  'glitch', 'shutter', 'motionBlur', 'lightSweep',
]);

export function isOverlapTransition(type: TransitionType): boolean {
  return OVERLAP_TRANSITION_TYPES.has(type);
}

export type TransitionCategory = '基础' | '擦除' | '滑动' | '运镜' | '幻灯片' | '遮罩' | '特效';

export const TRANSITION_CATEGORIES: TransitionCategory[] = [
  '基础', '擦除', '滑动', '运镜', '幻灯片', '遮罩', '特效',
];

/** 转场面板展示的效果目录（剪映真名 + 剪映分组） */
export const TRANSITION_LIBRARY: Array<{ type: TransitionType; label: string; category: TransitionCategory }> = [
  // 基础
  { type: 'dissolve', label: '叠化', category: '基础' },
  { type: 'blurDissolve', label: '模糊叠化', category: '基础' },
  { type: 'colorDissolve', label: '色彩溶解', category: '基础' },
  { type: 'fadeThroughBlack', label: '闪黑', category: '基础' },
  { type: 'fadeThroughWhite', label: '闪白', category: '基础' },
  { type: 'curtainHorizontal', label: '横向拉幕', category: '基础' },
  { type: 'curtainVertical', label: '竖向拉幕', category: '基础' },
  // 擦除
  { type: 'wipeRight', label: '向右擦除', category: '擦除' },
  { type: 'wipeLeft', label: '向左擦除', category: '擦除' },
  { type: 'wipeUp', label: '向上擦除', category: '擦除' },
  { type: 'wipeDown', label: '向下擦除', category: '擦除' },
  // 滑动
  { type: 'slideFromLeft', label: '向左', category: '滑动' },
  { type: 'slideFromRight', label: '向右', category: '滑动' },
  { type: 'slideFromUp', label: '向上', category: '滑动' },
  { type: 'slideFromDown', label: '向下', category: '滑动' },
  // 运镜
  { type: 'pushIn', label: '推近', category: '运镜' },
  { type: 'pullOut', label: '拉远', category: '运镜' },
  { type: 'swirl', label: '旋焦', category: '运镜' },
  // 幻灯片
  { type: 'pageTurn', label: '翻页', category: '幻灯片' },
  { type: 'cube', label: '立方体', category: '幻灯片' },
  { type: 'compress', label: '压缩', category: '幻灯片' },
  { type: 'bounce', label: '弹跳', category: '幻灯片' },
  { type: 'split', label: '分割', category: '幻灯片' },
  // 遮罩
  { type: 'circle', label: '圆形遮罩', category: '遮罩' },
  { type: 'star', label: '星星', category: '遮罩' },
  { type: 'heart', label: '爱心', category: '遮罩' },
  { type: 'paperTear', label: '撕纸', category: '遮罩' },
  // 特效
  { type: 'glitch', label: '故障', category: '特效' },
  { type: 'shutter', label: '快门', category: '特效' },
  { type: 'motionBlur', label: '动感模糊', category: '特效' },
  { type: 'lightSweep', label: '扫光', category: '特效' },
];

export const TRANSITION_LABELS: Record<TransitionType, string> = {
  ...Object.fromEntries(TRANSITION_LIBRARY.map((t) => [t.type, t.label])),
  zoomIn: '推近',
  fadeToBlack: '淡出',
  fadeFromBlack: '淡入',
} as Record<TransitionType, string>;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const easeOutBack = (p: number): number => {
  const c1 = 1.206;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};

/** 五角星（中心 50% 50%），s 为放大系数 */
function starClip(s: number): string {
  const pts: Array<[number, number]> = [
    [50, 0], [62.9, 32.2], [97.6, 34.5], [70.9, 56.8], [79.4, 90.5],
    [50, 72], [20.6, 90.5], [29.1, 56.8], [2.4, 34.5], [37.1, 32.2],
  ];
  return `polygon(${pts.map(([x, y]) => `${(50 + (x - 50) * s * 1.45).toFixed(1)}% ${(50 + (y - 50) * s * 1.45).toFixed(1)}%`).join(', ')})`;
}

/** 心形（近似多边形），s 为放大系数 */
function heartClip(s: number): string {
  const pts: Array<[number, number]> = [
    [50, 92], [8, 48], [6, 26], [22, 10], [38, 15], [50, 32],
    [62, 15], [78, 10], [94, 26], [92, 48],
  ];
  return `polygon(${pts.map(([x, y]) => `${(50 + (x - 50) * s * 1.6).toFixed(1)}% ${(50 + (y - 50) * s * 1.6).toFixed(1)}%`).join(', ')})`;
}

/** 撕纸：竖直锯齿边界随 p 从左向右推进 */
function paperTearClip(p: number): string {
  const zig: string[] = [];
  for (let i = 0; i <= 10; i++) {
    const y = i * 10;
    const x = Math.max(0, Math.min(100, p * 120 - 10 + Math.sin(i * 2.4) * 5));
    zig.push(`${x.toFixed(1)}% ${y}%`);
  }
  return `polygon(${zig.join(', ')}, 100% 100%, 100% 0%)`;
}

/** 计算进度 p 处 A/B 两层的视觉状态 */
export function transitionFrameVisual(type: TransitionType, pIn: number): TransitionFrameVisual {
  const p = clamp01(pIn);
  const sin = Math.sin;
  switch (type) {
    case 'dissolve':
      return { aOpacity: 1 - p, bOpacity: p };
    case 'blurDissolve': {
      const k = (1 - Math.abs(2 * p - 1)).toFixed(3);
      return { aOpacity: 1 - p, bOpacity: p, aFilter: `blur(${(12 * +k).toFixed(1)}px)`, bFilter: `blur(${(12 * +k).toFixed(1)}px)` };
    }
    case 'colorDissolve':
      return { aOpacity: 1 - p, bOpacity: p, bFilter: `saturate(${(1 + 2 * sin(Math.PI * p)).toFixed(3)})` };
    case 'fadeThroughBlack':
      return { aOpacity: 1 - p, bOpacity: p, flash: { color: 'black', opacity: sin(Math.PI * p) } };
    case 'fadeThroughWhite':
      return { aOpacity: 1 - p, bOpacity: p, flash: { color: 'white', opacity: sin(Math.PI * p) } };
    case 'curtainHorizontal':
      return { aOpacity: 1, bOpacity: 1, aClipPath: `inset(0 ${((1 - p) * 50).toFixed(2)}% 0 ${((1 - p) * 50).toFixed(2)}%)` };
    case 'curtainVertical':
      return { aOpacity: 1, bOpacity: 1, aClipPath: `inset(${((1 - p) * 50).toFixed(2)}% 0 ${((1 - p) * 50).toFixed(2)}% 0)` };
    case 'wipeRight':
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(0 0 0 ${((1 - p) * 100).toFixed(2)}%)` };
    case 'wipeLeft':
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)` };
    case 'wipeDown':
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(0 0 ${((1 - p) * 100).toFixed(2)}% 0)` };
    case 'wipeUp':
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(${((1 - p) * 100).toFixed(2)}% 0 0 0)` };
    case 'slideFromLeft':
      return { aOpacity: 1, bOpacity: 1, bExtraTransform: `translateX(${(-(1 - p) * 100).toFixed(2)}%)` };
    case 'slideFromRight':
      return { aOpacity: 1, bOpacity: 1, bExtraTransform: `translateX(${((1 - p) * 100).toFixed(2)}%)` };
    case 'slideFromUp':
      return { aOpacity: 1, bOpacity: 1, bExtraTransform: `translateY(${(-(1 - p) * 100).toFixed(2)}%)` };
    case 'slideFromDown':
      return { aOpacity: 1, bOpacity: 1, bExtraTransform: `translateY(${((1 - p) * 100).toFixed(2)}%)` };
    case 'pushIn':
    case 'zoomIn': // 旧存档别名
      return { aOpacity: 1, bOpacity: Math.min(1, p * 2), bExtraTransform: `scale(${(1.8 - 0.8 * p).toFixed(4)})` };
    case 'pullOut':
      return { aOpacity: 1, bOpacity: Math.min(1, p * 2), bExtraTransform: `scale(${(0.3 + 0.7 * p).toFixed(4)})` };
    case 'swirl':
      return { aOpacity: 1, bOpacity: Math.min(1, p * 2), bExtraTransform: `rotate(${(-(1 - p) * 70).toFixed(2)}deg) scale(${(1.6 - 0.6 * p).toFixed(4)})` };
    case 'pageTurn':
      return { aOpacity: 1 - p * 0.6, bOpacity: Math.min(1, p * 2 + 0.2), bOrigin: 'left center', bExtraTransform: `perspective(1200px) rotateY(${(-(1 - p) * 85).toFixed(2)}deg)` };
    case 'cube':
      return {
        aOpacity: 1, bOpacity: Math.min(1, p * 2 + 0.2),
        aOrigin: 'right center', aExtraTransform: `perspective(1200px) rotateY(${(p * 85).toFixed(2)}deg)`,
        bOrigin: 'left center', bExtraTransform: `perspective(1200px) rotateY(${(-(1 - p) * 85).toFixed(2)}deg)`,
      };
    case 'compress':
      return { aOpacity: 1, bOpacity: Math.min(1, p * 3), bOrigin: 'center bottom', bExtraTransform: `scaleY(${(0.05 + 0.95 * p).toFixed(4)})` };
    case 'bounce':
      return { aOpacity: 1, bOpacity: Math.min(1, p * 3), bExtraTransform: `scale(${(0.4 + 0.6 * easeOutBack(p)).toFixed(4)})` };
    case 'split':
      // 中部横带向上下展开
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(${((1 - p) * 50).toFixed(2)}% 0 ${((1 - p) * 50).toFixed(2)}% 0)` };
    case 'circle':
      // √2/2≈0.708 时圆恰好覆盖矩形对角
      return { aOpacity: 1, bOpacity: 1, bClipPath: `circle(${(p * 71).toFixed(2)}% at 50% 50%)` };
    case 'star':
      return { aOpacity: 1, bOpacity: 1, bClipPath: p >= 0.94 ? undefined : starClip(p / 0.94) };
    case 'heart':
      return { aOpacity: 1, bOpacity: 1, bClipPath: p >= 0.94 ? undefined : heartClip(p / 0.94) };
    case 'paperTear':
      return { aOpacity: 1, bOpacity: 1, bClipPath: paperTearClip(p) };
    case 'glitch': {
      const j1 = Math.max(0, sin(p * 40) * 28);
      const j2 = Math.max(0, sin(p * 40 + 2.1) * 28);
      return {
        aOpacity: 1, bOpacity: Math.min(1, p * 3),
        bClipPath: `inset(${j1.toFixed(1)}% 0 ${j2.toFixed(1)}% 0)`,
        bExtraTransform: `translateX(${(sin(p * 47) * 2.5).toFixed(2)}%)`,
        aExtraTransform: `translateX(${(-sin(p * 40) * 2.5).toFixed(2)}%)`,
        bFilter: `hue-rotate(${(sin(p * 40) * 90).toFixed(1)}deg)`,
      };
    }
    case 'shutter':
      // 中部竖带向左右展开（快门叶片）
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(0 ${((1 - p) * 50).toFixed(2)}% 0 ${((1 - p) * 50).toFixed(2)}%)` };
    case 'motionBlur': {
      const blur = ((1 - Math.abs(2 * p - 1)) * 10).toFixed(1);
      return {
        aOpacity: 1 - p, bOpacity: p,
        aExtraTransform: `translateX(${(-p * 25).toFixed(2)}%)`,
        bExtraTransform: `translateX(${((1 - p) * 25).toFixed(2)}%)`,
        aFilter: `blur(${blur}px)`, bFilter: `blur(${blur}px)`,
      };
    }
    case 'lightSweep':
      return { aOpacity: 1, bOpacity: 1, bClipPath: `inset(0 0 0 ${((1 - p) * 100).toFixed(2)}%)`, flash: { color: 'white', opacity: 0.35 * sin(Math.PI * p) } };
    default:
      return { aOpacity: 1, bOpacity: p };
  }
}

/* ---- 剪映混合模式（pycapcut mix_mode_meta 同款 10 款；预览=CSS mix-blend-mode） ---- */

export const MIX_MODES = [
  'multiply', 'color-burn', 'linear-burn', 'soft-light', 'hard-light',
  'screen', 'overlay', 'lighten', 'darken', 'color-dodge',
] as const;
export type MixMode = (typeof MIX_MODES)[number];

export const MIX_MODE_LABELS: Record<string, string> = {
  multiply: '正片叠底',
  'color-burn': '颜色加深',
  'linear-burn': '线性加深',
  'soft-light': '柔光',
  'hard-light': '强光',
  screen: '滤色',
  overlay: '叠加',
  lighten: '变亮',
  darken: '变暗',
  'color-dodge': '颜色减淡',
};

/* ---- 剪映蒙版（pycapcut mask_meta 同款 6 款；预览=CSS clip-path/mask-image 近似） ---- */

export const MASK_TYPES = ['linear', 'mirror', 'circle', 'rectangle', 'heart', 'star'] as const;
export type MaskType = (typeof MASK_TYPES)[number];

export const MASK_TYPE_LABELS: Record<string, string> = {
  linear: '线性',
  mirror: '镜面',
  circle: '圆形',
  rectangle: '矩形',
  heart: '爱心',
  star: '星形',
};

export interface MaskVisual {
  clipPath?: string;
  maskImage?: string;
  maskComposite?: string;
}

/** 片段蒙版的 CSS 近似（feather=内缩/羽化 %；invert=反选） */
export function maskVisual(
  type: string | undefined,
  featherIn = 0,
  invert = false,
): MaskVisual {
  if (!type) return {};
  const f = Math.max(0, Math.min(50, featherIn));
  switch (type) {
    case 'linear':
      return {
        maskImage: invert
          ? `linear-gradient(90deg, transparent ${50 - f}%, #000 50%)`
          : `linear-gradient(90deg, #000 50%, transparent ${50 + f}%)`,
      };
    case 'mirror':
      // 剪映镜面=半屏镜像；近似为只保留半屏（反选=下半）
      return { clipPath: invert ? 'inset(50% 0 0 0)' : 'inset(0 0 50% 0)' };
    case 'circle':
      return {
        maskImage: invert
          ? `radial-gradient(circle at 50% 50%, transparent ${Math.max(0, 50 - f)}%, #000 50%)`
          : `radial-gradient(circle at 50% 50%, #000 ${Math.max(0, 50 - f)}%, transparent 50%)`,
      };
    case 'rectangle':
      if (invert) {
        const a = `${f}%`;
        const b = `${100 - f}%`;
        return {
          maskImage:
            `linear-gradient(to right, transparent ${a}, #000 ${a}, #000 ${b}, transparent ${b}), ` +
            `linear-gradient(to bottom, transparent ${a}, #000 ${a}, #000 ${b}, transparent ${b})`,
          maskComposite: 'intersect',
        };
      }
      return { clipPath: `inset(${f}% ${f}% ${f}% ${f}%)` };
    case 'heart':
      return { clipPath: heartClip(1) };
    case 'star':
      return { clipPath: starClip(1 / 1.45) };
    default:
      return {};
  }
}
