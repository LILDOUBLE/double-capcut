import type { CSSProperties } from 'react';

/**
 * 9G 文字轨：字幕/文字片段的样式模型与 ASS 生成。
 * 每条字幕可带独立样式；预览 CSS 与导出 ASS 共用同一份参数，保证所见即所得。
 */
import type { SubtitleStyle } from '@/types/timeline';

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

/** 预览：位置 → overlay 定位样式（对齐 + 边距/偏移，1080p 像素）。 */
export function subtitlePosToCss(st: SubtitleStyle | undefined): CSSProperties {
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
}
function toAssStyleLine({ name, st }: AssStyleRow): string {
  const s = st ?? {};
  const font = fontAss(s.fontId);
  const size = Math.round(s.fontSizePx ?? 58);
  const primary = hexToAssColor(s.colorHex);
  const secondary = hexToAssColor(s.karaokeColorHex ?? '#FFD700');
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
  for (const c of sorted) {
    if (!c.style) continue;
    const key = JSON.stringify(c.style);
    if (styleNames.has(key)) continue;
    const name = `S${next++}`;
    styleNames.set(key, name);
    styles.push({ name, st: c.style });
  }
  const styleFor = (c: AssCue): string => (c.style ? styleNames.get(JSON.stringify(c.style)) ?? 'Default' : 'Default');

  const lines: string[] = [];
  for (const c of sorted) {
    const ws = c.karaoke ? (c.words ?? []).filter((w) => w.end > w.start) : [];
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
    const fade: string[] = [];
    if ((c.style?.fadeInSec ?? 0) > 0 || (c.style?.fadeOutSec ?? 0) > 0) {
      fade.push(`{\\fad(${Math.round((c.style?.fadeInSec ?? 0) * 1000)},${Math.round((c.style?.fadeOutSec ?? 0) * 1000)})}`);
    }
    lines.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},${styleFor(c)},,0,0,0,,${fade.join('')}${body}`);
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
