/**
 * 9S 文字动画预设（剪映「动画-入场」近似）：
 * - 预览：按 cueTime 确定性计算 opacity/transform（拖动播放头也正确，不依赖 CSS 动画重放）
 * - 导出：ASS 标签——打字机=逐字 \k + Secondary 透明（libass 未读语义）；其余=\move/\frz/\fscx+\fad
 * 动画只作用入场段（固定 0.4s；打字机时长按字数），淡入淡出 fadeIn/fadeOut 独立可叠加。
 */
import type { CSSProperties } from 'react';
import type { SubtitleStyle } from '@/types/timeline';

export interface AnimPreset {
  id: string;
  label: string;
}

export const TEXT_ANIM_PRESETS: AnimPreset[] = [
  { id: 'typewriter', label: '打字机' },
  { id: 'pop', label: '弹出' },
  { id: 'bounce', label: '弹跳' },
  { id: 'rise', label: '上浮' },
  { id: 'fall', label: '下落' },
  { id: 'slideLeft', label: '左滑入' },
  { id: 'slideRight', label: '右滑入' },
  { id: 'spin', label: '旋转' },
  { id: 'zoomIn', label: '放大' },
  { id: 'shrinkIn', label: '缩小' },
];

const ANIM_IDS = new Set(TEXT_ANIM_PRESETS.map((p) => p.id));
const DEFAULT_DUR = 0.4;

export function isAnimPreset(id: string | undefined): boolean {
  return !!id && ANIM_IDS.has(id);
}

/** 打字机逐字时长（秒）：每字 0.08s，最少 0.5s，不超 cue 时长。 */
export function typewriterDuration(charCount: number, cueDur: number): number {
  return Math.min(Math.max(cueDur, 0), Math.max(0.5, charCount * 0.08));
}

// ---- 缓动 ----
const clamp01 = (p: number): number => Math.max(0, Math.min(1, p));
const easeOutCubic = (p: number): number => 1 - Math.pow(1 - p, 3);
const backOut = (p: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const q = p - 1;
  return 1 + c3 * q * q * q + c1 * q * q;
};
const easeOutBounce = (p: number): number => {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (p < 1 / d1) return n1 * p * p;
  if (p < 2 / d1) { const q = p - 1.5 / d1; return n1 * q * q + 0.75; }
  if (p < 2.5 / d1) { const q = p - 2.25 / d1; return n1 * q * q + 0.9375; }
  const q = p - 2.625 / d1;
  return n1 * q * q + 0.984375;
};

export interface CueAnimState {
  opacity?: number;
  /** CSS transform 片段（px 按 1080p 画布，调用方换算 cqh） */
  scale?: number;
  rotateDeg?: number;
  txPx?: number;
  tyPx?: number;
}

/** 入场动画在 cueTime（相对 cue 起点秒）处的状态；无动画返回 null。 */
export function cueAnimState(st: SubtitleStyle | undefined, cueTime: number): CueAnimState | null {
  const id = st?.animPreset;
  if (!isAnimPreset(id)) return null;
  if (id === 'typewriter') return null; // 打字机走文字切片，不改 transform
  const p = clamp01(cueTime / DEFAULT_DUR);
  const e = easeOutCubic(p);
  const fade = Math.min(1, p * 2);
  switch (id) {
    case 'pop': {
      const s = 0.3 + 0.7 * backOut(p);
      return { scale: s, opacity: fade };
    }
    case 'bounce':
      // 从下方 140px 落到锚点，带弹跳
      return { tyPx: (1 - easeOutBounce(p)) * 140, opacity: fade };
    case 'rise':
      return { tyPx: (1 - e) * 60, opacity: fade };
    case 'fall':
      return { tyPx: -(1 - e) * 60, opacity: fade };
    case 'slideLeft':
      return { txPx: -(1 - e) * 300, opacity: fade };
    case 'slideRight':
      return { txPx: (1 - e) * 300, opacity: fade };
    case 'spin':
      return { rotateDeg: (1 - e) * -180, opacity: fade };
    case 'zoomIn':
      return { scale: 1.6 - 0.6 * e, opacity: fade };
    case 'shrinkIn':
      return { scale: 0.4 + 0.6 * e, opacity: fade };
    default:
      return null;
  }
}

/** 打字机在 cueTime 处应显示的前缀字符数（其他动画=全量）。 */
export function cueAnimCharCount(st: SubtitleStyle | undefined, cueTime: number, textLen: number, cueDur: number): number {
  if (st?.animPreset !== 'typewriter') return textLen;
  const d = typewriterDuration(textLen, cueDur);
  if (d <= 0) return textLen;
  const p = clamp01(cueTime / d);
  return Math.min(textLen, Math.ceil(p * textLen));
}

/** 预览：动画状态 → CSS（transform 单位 cqh，与 subtitlePosToCss 等比体系一致）。 */
export function cueAnimCss(st: SubtitleStyle | undefined, cueTime: number): CSSProperties {
  const css: CSSProperties = {};
  const s = cueAnimState(st, cueTime);
  if (s) {
    const parts: string[] = [];
    const u = (px: number): string => `${((px / 1080) * 100).toFixed(3)}cqh`;
    if (s.txPx || s.tyPx) parts.push(`translate(${u(s.txPx ?? 0)}, ${u(s.tyPx ?? 0)})`);
    if (s.rotateDeg) parts.push(`rotate(${s.rotateDeg.toFixed(2)}deg)`);
    if (s.scale !== undefined) parts.push(`scale(${s.scale.toFixed(3)})`);
    if (parts.length) css.transform = parts.join(' ');
    if (s.opacity !== undefined) css.opacity = s.opacity;
  }
  return css;
}

// ---- 9U 出场动画 ----
// 与入场镜像：入场是"偏移→0"，出场是"0→偏移"（在 cue 结束前 0.4s 内推进，easeIn 加速离场）。
export const TEXT_ANIM_OUT_PRESETS: AnimPreset[] = [
  { id: 'fadeOut', label: '渐出' },
  { id: 'slideOutLeft', label: '左滑出' },
  { id: 'slideOutRight', label: '右滑出' },
  { id: 'riseOut', label: '上飘出' },
  { id: 'fallOut', label: '下坠出' },
  { id: 'zoomOut', label: '放大出' },
  { id: 'shrinkOut', label: '缩小出' },
  { id: 'spinOut', label: '旋转出' },
];

const ANIM_OUT_IDS = new Set(TEXT_ANIM_OUT_PRESETS.map((p) => p.id));
const DEFAULT_DUR_OUT = 0.4;

export function isAnimOutPreset(id: string | undefined): boolean {
  return !!id && ANIM_OUT_IDS.has(id);
}

const easeInCubic = (p: number): number => p * p * p;

/** 出场动画在 timeLeft（距 cue 结束秒）处的状态；未进入出场段/无动画返回 null。 */
export function cueAnimStateOut(st: SubtitleStyle | undefined, timeLeft: number): CueAnimState | null {
  const id = st?.animPresetOut;
  if (!isAnimOutPreset(id)) return null;
  if (timeLeft >= DEFAULT_DUR_OUT) return null;
  const p = clamp01(1 - timeLeft / DEFAULT_DUR_OUT); // 0=稳定 1=完全离场
  const e = easeInCubic(p);
  const opacity = 1 - e;
  switch (id) {
    case 'fadeOut': return { opacity };
    case 'slideOutLeft': return { txPx: -e * 300, opacity };
    case 'slideOutRight': return { txPx: e * 300, opacity };
    case 'riseOut': return { tyPx: -e * 80, opacity };
    case 'fallOut': return { tyPx: e * 80, opacity };
    case 'zoomOut': return { scale: 1 + 0.6 * e, opacity };
    case 'shrinkOut': return { scale: Math.max(0.01, 1 - 0.6 * e), opacity };
    case 'spinOut': return { rotateDeg: e * 180, opacity };
    default: return null;
  }
}

/** 预览：入场态 + 出场态合并（opacity 相乘，transform 各自独立——长 cue 两者不重叠；极短 cue 同时作用）。 */
export function cueAnimCssCombined(st: SubtitleStyle | undefined, cueTime: number, cueDur: number): CSSProperties {
  const css: CSSProperties = {};
  const sin = cueAnimState(st, cueTime);
  const sout = cueAnimStateOut(st, cueDur - cueTime);
  const parts: string[] = [];
  const u = (px: number): string => `${((px / 1080) * 100).toFixed(3)}cqh`;
  const tx = (sin?.txPx ?? 0) + (sout?.txPx ?? 0);
  const ty = (sin?.tyPx ?? 0) + (sout?.tyPx ?? 0);
  const rot = (sin?.rotateDeg ?? 0) + (sout?.rotateDeg ?? 0);
  const sc = (sin?.scale ?? 1) * (sout?.scale ?? 1);
  if (tx || ty) parts.push(`translate(${u(tx)}, ${u(ty)})`);
  if (rot) parts.push(`rotate(${rot.toFixed(2)}deg)`);
  if (sc !== 1) parts.push(`scale(${sc.toFixed(3)})`);
  if (parts.length) css.transform = parts.join(' ');
  const op = (sin?.opacity ?? 1) * (sout?.opacity ?? 1);
  if (op < 1) css.opacity = op;
  return css;
}

// ---- ASS 导出 ----
function escAss(s: string): string {
  return s.replace(/\{/g, '(').replace(/\}/g, ')').replace(/[\r\n]+/g, ' ');
}

export interface AssAnimResult {
  /** 加在行内容前的内联标签 */
  tag: string;
  /** 有值=替换正文（打字机逐字 \k）；null=正文不变 */
  body: string | null;
}

/** cue 动画 → ASS 行内标签/正文。卡拉OK cue 优先卡拉OK（返回 null 不改写）。 */
export function cueAssAnim(st: SubtitleStyle | undefined, text: string, cueStart: number, cueEnd: number, karaoke: boolean): AssAnimResult | null {
  const id = st?.animPreset;
  if (!isAnimPreset(id) || karaoke) return null;
  const dur = Math.max(0, cueEnd - cueStart);
  const ms = (t: number): number => Math.round(t * 1000);
  const D = ms(DEFAULT_DUR);
  if (id === 'typewriter') {
    const chars = [...text.trim()];
    if (chars.length === 0) return null;
    const typeDur = typewriterDuration(chars.length, dur);
    const perCs = Math.max(1, Math.round((typeDur * 100) / chars.length));
    // libass 卡拉OK未读语义：\k 未读部分用 SecondaryColour → 行内把 Secondary 设全透明 = 打字机显字
    const body = '{\\2c&HFF000000}' + chars.map((ch) => `{\\k${perCs}}${escAss(ch)}`).join('');
    return { tag: '', body };
  }
  if (id === 'pop') {
    return { tag: `{\\fscx30\\fscy30\\t(0,${ms(0.18)},\\fscx115\\fscy115)\\t(${ms(0.18)},${D},\\fscx100\\fscy100)\\fad(0,0)}`, body: null };
  }
  if (id === 'spin') return { tag: `{\\frz-180\\t(0,${D},\\frz0)\\fad(${D},0)}`, body: null };
  if (id === 'zoomIn') return { tag: `{\\fscx160\\fscy160\\t(0,${D},\\fscx100\\fscy100)\\fad(${D},0)}`, body: null };
  if (id === 'shrinkIn') return { tag: `{\\fscx40\\fscy40\\t(0,${D},\\fscx100\\fscy100)\\fad(${D},0)}`, body: null };
  return null;
}

/**
 * 位移类（bounce/rise/fall/slide*）动画 → ASS \move 标签（锚点由 assAnchor 提供，
 * 与 9M motion \move 复用同一锚点体系）。其余返回 null。
 */
export function cueAssAnimMove(st: SubtitleStyle | undefined, ax: number, ay: number): string | null {
  const id = st?.animPreset;
  const ms = (t: number): string => String(Math.round(t * 1000));
  switch (id) {
    case 'bounce': return `{\\move(${ax},${ay + 140},${ax},${ay},0,${ms(0.5)})}`;
    case 'rise': return `{\\move(${ax},${ay + 60},${ax},${ay},0,${ms(DEFAULT_DUR)})\\fad(${ms(DEFAULT_DUR)},0)}`;
    case 'fall': return `{\\move(${ax},${ay - 60},${ax},${ay},0,${ms(DEFAULT_DUR)})\\fad(${ms(DEFAULT_DUR)},0)}`;
    case 'slideLeft': return `{\\move(${ax - 300},${ay},${ax},${ay},0,${ms(DEFAULT_DUR)})\\fad(${ms(DEFAULT_DUR)},0)}`;
    case 'slideRight': return `{\\move(${ax + 300},${ay},${ax},${ay},0,${ms(DEFAULT_DUR)})\\fad(${ms(DEFAULT_DUR)},0)}`;
    default: return null;
  }
}

/**
 * 9U 出场动画 → ASS 行内标签（t1/t2 用行内绝对毫秒，避开负数 t2 兼容性）。
 * 卡拉OK cue 返回 null（与入场同规则）。与用户 fadeOutSec 同设时出场动画优先
 * （本标签 \\fad 在行内更靠后，libass 后者生效）。
 */
export function cueAssAnimOut(st: SubtitleStyle | undefined, cueStart: number, cueEnd: number, ax: number, ay: number): string | null {
  const id = st?.animPresetOut;
  if (!isAnimOutPreset(id)) return null;
  const durMs = Math.max(0, Math.round((cueEnd - cueStart) * 1000));
  const D = Math.round(DEFAULT_DUR_OUT * 1000);
  const t1 = Math.max(0, durMs - D);
  const t2 = durMs;
  const fadeOut = `{\\fad(0,${t2 - t1})}`;
  switch (id) {
    case 'fadeOut': return `{\\fad(0,${D > durMs ? durMs : D})}`;
    case 'slideOutLeft': return `{\\move(${ax},${ay},${ax - 300},${ay},${t1},${t2})}${fadeOut}`;
    case 'slideOutRight': return `{\\move(${ax},${ay},${ax + 300},${ay},${t1},${t2})}${fadeOut}`;
    case 'riseOut': return `{\\move(${ax},${ay},${ax},${ay - 80},${t1},${t2})}${fadeOut}`;
    case 'fallOut': return `{\\move(${ax},${ay},${ax},${ay + 80},${t1},${t2})}${fadeOut}`;
    case 'zoomOut': return `{\\t(${t1},${t2},\\fscx160\\fscy160)}${fadeOut}`;
    case 'shrinkOut': return `{\\t(${t1},${t2},\\fscx40\\fscy40)}${fadeOut}`;
    case 'spinOut': return `{\\t(${t1},${t2},\\frz180)}${fadeOut}`;
    default: return null;
  }
}
