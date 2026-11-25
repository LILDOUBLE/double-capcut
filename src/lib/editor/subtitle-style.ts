import type { CSSProperties } from 'react';

/**
 * 9G 文字轨：字幕/文字片段的样式模型与 ASS 生成。
 * 每条字幕可带独立样式；预览 CSS 与导出 ASS 共用同一份参数，保证所见即所得。
 */
import type { SubtitleStyle } from '@/types/timeline';
import { cueAssAnim, cueAssAnimMove, cueAssAnimOut } from './subtitle-anim';

/** ASS 生成输入 cue（时间线绝对秒；导出端与字幕 startTime/endTime 结构均可映射到此）。 */
export interface AssCue {
  start: number;
  end: number;
  text: string;
  karaoke?: boolean;
  words?: Array<{ word: string; start: number; end: number }>;
  style?: SubtitleStyle;
}

/** 字体族：key 为内部标识，css 为预览字体栈，ass 为 libass 字体名。 */
export const SUBTITLE_FONTS: Array<{ id: string; label: string; css: string; ass: string }> = [
  { id: 'yahei', label: '微软雅黑', css: "'Microsoft YaHei', sans-serif", ass: 'Microsoft YaHei' },
  { id: 'songti', label: '宋体', css: "'SimSun', serif", ass: 'SimSun' },
  { id: 'heiti', label: '黑体', css: "'SimHei', sans-serif", ass: 'SimHei' },
  { id: 'kaiti', label: '楷体', css: "'KaiTi', serif", ass: 'KaiTi' },
  { id: 'mono', label: '等线', css: 'Consolas, monospace', ass: 'Consolas' },
];

export function fontCss(fontId?: string): string {
  return SUBTITLE_FONTS.find((f) => f.id === fontId)?.css ?? SUBTITLE_FONTS[0].css;
}
function fontAss(fontId?: string): string {
  return SUBTITLE_FONTS.find((f) => f.id === fontId)?.ass ?? SUBTITLE_FONTS[0].ass;
}

/** #RRGGBB → ASS &HAABBGGRR（alpha 00=不透明）。非法输入回退白色。 */
export function hexToAssColor(hex?: string): string {
  if (typeof hex !== 'string') return '&H00FFFFFF';
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return '&H00FFFFFF';
  const r = m[1]!.slice(0, 2);
  const g = m[1]!.slice(2, 4);
  const b = m[1]!.slice(4, 6);
  return `&H00${b.toUpperCase()}${g.toUpperCase()}${r.toUpperCase()}`;
}
/** #RRGGBB + alpha(0-1) → ASS 带透明度颜色。 */
export function hexToAssColorA(hex: string | undefined, alpha: number): string {
  const base = hexToAssColor(hex);
  if (base === '&H00FFFFFF' && (!hex || !/^#?[0-9a-fA-F]{6}$/.test(hex))) return base;
  const a = Math.max(0, Math.min(255, Math.round((1 - alpha) * 255)));
  return `&H${a.toString(16).padStart(2, '0').toUpperCase()}${base.slice(4)}`;
}

/** 预览：样式 → CSS（1080p 画布像素；viewer 缩放由外层 transform 处理）。 */
export function subtitleStyleToCss(st: SubtitleStyle | undefined): CSSProperties {
  const s = st ?? {};
  const size = s.fontSizePx ?? 58;
  const outline = s.outlinePx ?? 3;
  const shadow = s.shadowPx ?? 1;
  // 预览窗不是 1080p：所有像素值按容器高度等比缩放（cqh 容器查询单位，overlay 挂在 video 容器上）
  const u = (px: number): string => `${((px / 1080) * 100).toFixed(3)}cqh`;
  return {
    fontFamily: fontCss(s.fontId),
    fontSize: u(size),
    fontWeight: s.bold ? 700 : 400,
    fontStyle: s.italic ? 'italic' : 'normal',
    color: s.colorHex ?? '#FFFFFF',
    textShadow:
      s.bgStyle === 'box'
        ? undefined
        : `${u(shadow)} ${u(shadow)} ${u(shadow * 2)} rgba(0,0,0,.8), 0 0 ${u(outline * 2)} rgba(0,0,0,.35)`,
    WebkitTextStroke: outline > 0 && s.bgStyle !== 'box' ? `${u(outline)} ${s.outlineHex ?? '#000000'}` : undefined,
    background: s.bgStyle === 'box' ? (s.bgColorHex ?? 'rgba(0,0,0,0.5)') : 'transparent',
    padding: s.bgStyle === 'box' ? `${u(size * 0.2)} ${u(size * 0.4)}` : undefined,
    borderRadius: s.bgStyle === 'box' ? u(size * 0.15) : undefined,
    letterSpacing: s.letterSpacingPx ? u(s.letterSpacingPx) : undefined,
    opacity: s.opacity ?? 1,
  };
}

/** 9M：位移动画关键帧在 cueTime（相对 cue 起点秒）处的插值（画布像素）。 */
export function cueMotionOffset(
  motion: SubtitleStyle['motion'],
  cueTime: number,
): { x: number; y: number } {
  const pts = (motion ?? []).filter((k) => Number.isFinite(k.t) && Number.isFinite(k.x) && Number.isFinite(k.y)).sort((a, b) => a.t - b.t);
  if (pts.length === 0) return { x: 0, y: 0 };
  if (cueTime <= pts[0]!.t) return { x: pts[0]!.x, y: pts[0]!.y };
  const last = pts[pts.length - 1]!;
  if (cueTime >= last.t) return { x: last.x, y: last.y };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    if (cueTime >= a.t && cueTime <= b.t) {
      const p = (cueTime - a.t) / Math.max(1e-4, b.t - a.t);
      return { x: a.x + p * (b.x - a.x), y: a.y + p * (b.y - a.y) };
    }
  }
  return { x: last.x, y: last.y };
}

/** 9M：预览位置（含位移动画，translate 按容器高度等比）。 */
export function subtitlePosToCss(st: SubtitleStyle | undefined, cueTime = 0): CSSProperties {
  const base = subtitlePosToCss0(st);
  const off = cueMotionOffset(st?.motion, cueTime);
  if (off.x === 0 && off.y === 0) return base;
  const u = (px: number): string => `${((px / 1080) * 100).toFixed(3)}cqh`;
  const prev = (base.transform ?? '').trim();
  return { ...base, transform: `${prev} translate(${u(off.x)}, ${u(off.y)})`.trim() };
}

/** 预览：位置 → overlay 定位样式（对齐 + 边距/偏移，1080p 像素）。 */
function subtitlePosToCss0(st: SubtitleStyle | undefined): CSSProperties {
  const s = st ?? {};
  const margin = s.marginV ?? 134;
  const offset = s.posOffsetX ?? 0;
  const hAlign = s.hAlign ?? 'center';
  const vPos = s.vPos ?? 'bottom';
  const pos: CSSProperties = { position: 'absolute', left: 0, right: 0, textAlign: hAlign };
  const u = (px: number): string => `${((px / 1080) * 100).toFixed(3)}cqh`;
  if (vPos === 'top') pos.top = u(margin);
  else if (vPos === 'middle') {
    pos.top = '50%';
    pos.transform = 'translateY(-50%)';
  } else pos.bottom = u(margin);
  if (offset) pos.paddingLeft = hAlign === 'left' ? u(60 + offset) : undefined;
  return pos;
}

/** ASS 9 宫格对齐（1-3 底行、4-6 中行、7-9 顶行；hAlign 1/4/7 左，2/5/8 中，3/6/9 右）。 */
function assAlignment(st: SubtitleStyle | undefined): number {
  const col = st?.hAlign === 'left' ? 1 : st?.hAlign === 'right' ? 3 : 2;
  const row = st?.vPos === 'top' ? 6 : st?.vPos === 'middle' ? 3 : 0;
  return row + col;
}

/** #RRGGBB → CSS 带 alpha。 */
function cssAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${parseInt(m[1]!.slice(0, 2), 16)},${parseInt(m[1]!.slice(2, 4), 16)},${parseInt(m[1]!.slice(4, 6), 16)},${a.toFixed(2)})`;
}

/** 预览（卡拉OK逐词）：样式 → 已读词颜色 CSS。 */
export function karaokeActiveColorCss(st: SubtitleStyle | undefined): string {
  return st?.karaokeColorHex ?? '#FFD700';
}

/** 9M：渐变字色 → CSS（自上而下两色，background-clip:text；无渐变时返回空）。 */
export function subtitleGradientCss(st: SubtitleStyle | undefined): CSSProperties {
  if (!st?.gradientColorHex) return {};
  return {
    backgroundImage: `linear-gradient(180deg, ${st.colorHex ?? '#FFFFFF'} 0%, ${st.gradientColorHex} 100%)`,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    // 渐变字与描边不可兼得（-webkit-text-stroke 会盖住渐变），保留描边语义时忽略
    WebkitTextStroke: undefined,
  };
}

/** 预览：淡入淡出时长 → CSS 动画（播放进入 cue 时近似触发）。 */
export function cueFadeStyle(st: SubtitleStyle | undefined): CSSProperties | undefined {
  const fadeIn = st?.fadeInSec ?? 0;
  const fadeOut = st?.fadeOutSec ?? 0;
  if (fadeIn <= 0 && fadeOut <= 0) return undefined;
  return { animation: `df-cue-fade ${(fadeIn + fadeOut) / 2 || 0.3}s ease both` };
}

export { cssAlpha };

/** ASS 时间 H:MM:SS.cc */
export function assTime(t: number): string {
  const cs = Math.round((t % 1) * 100);
  const s = Math.floor(t) % 60;
  const m = Math.floor(t / 60) % 60;
  const h = Math.floor(t / 3600);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

interface AssStyleRow {
  name: string;
  st: SubtitleStyle | undefined;
  /** 9S 打字机：SecondaryColour 强制全透明（libass 未读字=Secondary；内联 \2c 的 alpha 会被忽略，必须 style 级） */
  twMode?: boolean;
}
function toAssStyleLine({ name, st, twMode }: AssStyleRow): string {
  const s = st ?? {};
  const font = fontAss(s.fontId);
  const size = Math.round(s.fontSizePx ?? 58);
  const primary = hexToAssColor(s.colorHex);
  const secondary = twMode ? '&HFF000000' : hexToAssColor(s.karaokeColorHex ?? '#FFD700');
  const outlineC = hexToAssColor(s.outlineHex ?? '#000000');
  const backC = s.bgStyle === 'box' ? hexToAssColorA(s.bgColorHex ?? '#000000', 0.5) : '&H80000000';
  const outline = Math.max(0, Math.round(s.outlinePx ?? 3));
  const shadow = Math.max(0, Math.round(s.shadowPx ?? 1));
  const borderStyle = s.bgStyle === 'box' ? 3 : 1;
  const spacing = Math.round(s.letterSpacingPx ?? 0);
  const alpha = s.opacity != null && s.opacity < 1 ? Math.round((1 - s.opacity) * 255) : 0;
  const withAlpha = (c: string): string =>
    alpha === 0 ? c : `&H${(alpha + Number.parseInt(c.slice(2, 4), 16)).toString(16).padStart(2, '0').toUpperCase()}${c.slice(4)}`;
  return `Style: ${name},${font},${size},${withAlpha(primary)},${secondary},${outlineC},${backC},${s.bold ? -1 : 0},${s.italic ? -1 : 0},0,0,100,100,${spacing},0,${borderStyle},${outline},${shadow},${assAlignment(s)},60,60,${Math.round(s.marginV ?? 134)},1`;
}

/** 9M：按样式算 ASS 9 宫格锚点（PlayRes 1920x1080），\move 基准。 */
export function assAnchor(st: SubtitleStyle | undefined): { x: number; y: number } {
  const col = st?.hAlign === 'left' ? 60 + (st?.posOffsetX ?? 0) : st?.hAlign === 'right' ? 1920 - 60 + (st?.posOffsetX ?? 0) : 960 + (st?.posOffsetX ?? 0);
  const mv = st?.marginV ?? 134;
  const row = st?.vPos === 'top' ? mv : st?.vPos === 'middle' ? 540 : 1080 - mv;
  return { x: Math.round(col), y: Math.round(row) };
}

/** 9M：motion 关键帧 → ASS \move 标签（取首末两点，线性；不足 2 点返回空串）。 */
export function cueAssMoveTag(st: SubtitleStyle | undefined, cueStart: number, cueEnd: number): string {
  const pts = (st?.motion ?? []).filter((k) => Number.isFinite(k.t) && Number.isFinite(k.x) && Number.isFinite(k.y)).sort((a, b) => a.t - b.t);
  if (pts.length < 2) return '';
  const a = assAnchor(st);
  const p0 = pts[0]!;
  const p1 = pts[pts.length - 1]!;
  const dur = Math.max(0, cueEnd - cueStart);
  // libass \move 的 t1/t2 = 相对本行起始的毫秒数（实测确认；写厘秒/小数会被按 ms 截断导致瞬移）
  const clamp = (t: number): number => Math.min(dur, Math.max(0, t));
  const ms = (t: number): string => String(Math.round(clamp(t) * 1000));
  return `{\\move(${a.x + Math.round(p0.x)},${a.y + Math.round(p0.y)},${a.x + Math.round(p1.x)},${a.y + Math.round(p1.y)},${ms(p0.t)},${ms(p1.t)})}`;
}

function escAss(s: string): string {
  return s.replace(/\{/g, '(').replace(/\}/g, ')').replace(/[\r\n]+/g, ' ');
}

/**
 * 字幕 cues → 完整 ASS 文本（多样式：按 cue.style 去重分组；空文本样式块用零宽点占位；
 * 单边淡变转 \fad）。卡拉OK cue 用 \k 逐词。
 */
export function buildAssDocument(subs: AssCue[]): string {
  const sorted = [...subs].sort((a, b) => a.start - b.start);
  // 样式表：默认 + 每个不同 style 的 cue 一个（按 JSON 去重）
  const styleNames = new Map<string, string>();
  const styles: AssStyleRow[] = [{ name: 'Default', st: undefined }];
  let next = 1;
  const twKey = (c: AssCue): string | null =>
    c.style && c.style.animPreset === 'typewriter' && !c.karaoke ? JSON.stringify(c.style) + ':tw' : null;
  for (const c of sorted) {
    if (!c.style) continue;
    const key = JSON.stringify(c.style);
    if (!styleNames.has(key)) {
      const name = `S${next++}`;
      styleNames.set(key, name);
      styles.push({ name, st: c.style });
    }
    const tk = twKey(c);
    if (tk && !styleNames.has(tk)) {
      const name = `S${next++}`;
      styleNames.set(tk, name);
      styles.push({ name, st: c.style, twMode: true });
    }
  }
  const styleFor = (c: AssCue): string => {
    if (!c.style) return 'Default';
    const tk = twKey(c);
    if (tk) return styleNames.get(tk) ?? 'Default';
    return styleNames.get(JSON.stringify(c.style)) ?? 'Default';
  };

  const lines: string[] = [];
  for (const c of sorted) {
    const ws = c.karaoke ? (c.words ?? []).filter((w) => w.end > w.start) : [];
    const karaokeLine = ws.length > 0;
    let body: string;
    if (ws.length > 0) {
      // libass 卡拉OK语义：\k 已读部分用 PrimaryColour、未读用 SecondaryColour，
      // 用内联 \1c/\2c 覆盖，避免与正文（非卡拉OK用 Primary=正文色）样式冲突。
      let prevEnd = c.start;
      const colors = `{\\1c${hexToAssColor(c.style?.karaokeColorHex ?? '#FFD700')}}{\\2c${hexToAssColor(c.style?.colorHex ?? '#FFFFFF')}}`;
      body = colors + ws
        .map((w) => {
          const cs = Math.max(1, Math.round((w.end - Math.max(prevEnd, w.start)) * 100));
          prevEnd = Math.max(prevEnd, w.end);
          return `{\\k${cs}}${escAss(w.word)}`;
        })
        .join('');
    } else {
      const t = escAss(c.text.trim());
      body = t || '\\h·';
    }
    // 9S：入场动画（卡拉OK cue 优先卡拉OK \k，不叠加动画）
    let animTag = '';
    if (!karaokeLine && c.style?.animPreset) {
      const anim = cueAssAnim(c.style, c.text, c.start, c.end, karaokeLine);
      if (anim) {
        if (anim.body !== null) body = anim.body;
        else animTag = anim.tag;
      }
      const mv = cueAssAnimMove(c.style, assAnchor(c.style).x, assAnchor(c.style).y);
      if (mv && !(c.style.motion?.length)) {
        // 位移类动画走 \move（与 9M motion 同锚点；motion 已存在时 motion 优先）
        animTag = mv + animTag;
      }
    }
    const fade: string[] = [];
    if ((c.style?.fadeInSec ?? 0) > 0 || (c.style?.fadeOutSec ?? 0) > 0) {
      fade.push(`{\\fad(${Math.round((c.style?.fadeInSec ?? 0) * 1000)},${Math.round((c.style?.fadeOutSec ?? 0) * 1000)})}`);
    }
    // 9U：出场动画（放最后——libass 同类标签后者生效，出场动画优先于 fadeOutSec；位移类亦覆盖 motion 尾态）
    const animOutTag = (!karaokeLine && c.style?.animPresetOut)
      ? (cueAssAnimOut(c.style, c.start, c.end, assAnchor(c.style).x, assAnchor(c.style).y) ?? '')
      : '';
    const move = cueAssMoveTag(c.style, c.start, c.end);
    lines.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},${styleFor(c)},,0,0,0,,${fade.join('')}${move}${animTag}${animOutTag}${body}`);
  }

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    'WrapStyle: 2',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles.map(toAssStyleLine),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...lines,
    '',
  ].join('\n');
}
