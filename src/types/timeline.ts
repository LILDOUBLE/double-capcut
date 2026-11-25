import type { CurvePoints } from '../lib/editor/color-grades';
import type { ColorWheels } from '../lib/editor/color-wheels';
export type TrackKind = 'video' | 'audio';

export type ToolType =
  | 'select'
  | 'trackForward'
  | 'blade'
  | 'ripple'
  | 'roll'
  | 'slip'
  | 'slide'
  | 'music'
  | 'fillGap'
  | 'extend'
  | 'mask';

export const DEFAULT_VIDEO_COLOR = '#4a9fd6';
export const DEFAULT_AUDIO_COLOR = '#5bbf5b';

export const TRACK_COLORS = [
  '#4a9fd6', '#5bbf5b', '#e74c3c', '#9b59b6', '#e67e22',
  '#1abc9c', '#f39c12', '#d466a8', '#e91e63', '#5bc5c5',
] as const;

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  color: string;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
  volume: number;
  /** 自动闪避（剪映式）：本轨作为避让目标（如对话轨）时，压低开启闪避的音乐轨 */
  isDuckTarget?: boolean;
  /** 自动闪避：本轨（音乐/背景）在对话轨有声时自动压低 */
  ducking?: boolean;
}

export interface Clip {
  id: string;
  assetId: string;
  trackId: string;
  name: string;
  startTime: number;
  duration: number;
  trimStart: number;
  trimEnd: number;
  speed: number;          // 0.25–4, default 1
  opacity: number;        // 0–1, default 1
  volume: number;         // 0–2, default 1 (1 = unity, >1 = boost)
  /** 声像 -1(左)..1(右)，0 居中（预览 StereoPanner，导出 pan 滤镜） */
  pan?: number;
  /** 画面裁剪（9C，剪映式）：四边裁掉比例 0..0.9，裁后放大回原幅 */
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
  /** 画面模糊 0..20px（预览 blur(px)，导出 gblur） */
  blur?: number;
  /** 画面锐化 0..1（导出 unsharp，预览 contrast 近似） */
  sharpen?: number;
  /** 调色预设 id（9E，color-grades.ts COLOR_PRESETS；仅记录来源标记） */
  colorPreset?: string;
  /** RGB 曲线控制点（9E）：0..4 点/通道，导出 ffmpeg curves，预览近似 */
  curves?: CurvePoints;
  /** 色轮 Lift/Gamma/Gain（9I）：每轮 RGB -1..1，导出 colorlevels+curves，预览 CSS 近似 */
  colorWheels?: ColorWheels;
  /** LUT 文件绝对路径（9I .cube/.dat/.3dl，导出 lut3d 真渲染；预览近似不渲染） */
  lutPath?: string;
  /** 高光（9K，-1..1）：调亮部电平，导出 curves 0.75 点 */
  highlights?: number;
  /** 阴影（9K，-1..1）：调暗部电平，导出 curves 0.25 点 */
  shadows?: number;
  /** 褪色（9K，0..1）：抬黑点做胶片褪色感，导出 curves 0 点 */
  fadeAmount?: number;
  /** 音频效果链（9B，剪映式）：降噪 / EQ 低中高(dB) / 压缩 / 混响 0..1 */
  denoise?: boolean;
  eqLow?: number;
  eqMid?: number;
  eqHigh?: number;
  compress?: boolean;
  reverb?: number;
  flipH: boolean;
  flipV: boolean;
  /** 变换：位置为画面宽高千分比偏移（剪映式位置 X/Y），缩放 0.1–10，旋转度数 */
  posX?: number;
  posY?: number;
  scale?: number;
  rotation?: number;
  /** 9N 3D 透视：绕 X 轴俯仰角（度，-60..60，预览 CSS perspective，导出 ffmpeg perspective） */
  rotateX?: number;
  /** 9O 视频防抖强度：0/undefined=关，1=推荐，2=最稳（导出 vidstab 双遍真渲染；预览不模拟） */
  stabilize?: 0 | 1 | 2;
  /** 9P 智能补帧：0/undefined 关闭，1 标准（混合插值），2 丝滑（光流 MCI）；仅慢放导出时生效 */
  frameInterpolation?: 0 | 1 | 2;
  /** 9N 3D 透视：绕 Y 轴偏航角（度，-60..60） */
  rotateY?: number;
  /** 剪映式入场/出场动画（预设 id，见 clip-animation.ts） */
  animIn?: string;
  animOut?: string;
  /** 动画时长（秒，入场出场共用，默认 0.5） */
  animDuration?: number;
  /** 调色 */
  brightness?: number;  // -1..1, 0
  contrast?: number;    // -1..1, 0
  saturate?: number;    // -1..1, 0
  /** 暖冷色温（-1..1，预览 sepia+hue-rotate 近似，导出 colorbalance） */
  temperature?: number;
  /** 剪映混合模式（见 transition-render.ts MIX_MODES；预览=CSS mix-blend-mode） */
  mixMode?: string;
  /** 剪映蒙版（见 transition-render.ts MASK_TYPES；预览=CSS clip-path/mask 近似） */
  maskType?: string;
  /** 蒙版内缩/羽化（0–50%，默认 0） */
  maskFeather?: number;
  /** 蒙版反选 */
  maskInvert?: boolean;
  /** 变速模式：normal=常规(画面+声音同速)；curve=曲线变速(画面变速、声音保持原调) */
  speedMode?: 'normal' | 'curve';
  /** 音频分离：none=关；keepAmbient=保留环境音(去人声)；isolateVoice=仅保留人声 */
  voiceMode?: 'none' | 'keepAmbient' | 'isolateVoice';
  /** 抠像：none=关；auto=智能抠像(主体)；bg=自定义背景 */
  cutoutMode?: 'none' | 'auto' | 'bg';
  /** 抠像背景色（cutoutMode='bg' 时填充，#rrggbb） */
  cutoutBgColor?: string;
  /** 音效（剪映"音效"面板）：预设 id，空=无 */
  soundEffect?: string;
  /** 音频播放速度/音调（0.5–2，1=原调；preview=playbackRate，export=asetrate） */
  pitch?: number;
  keyframes: Keyframe[];
  linkedClipIds?: string[];  // linked video↔audio pairs (supports multiple linked clips)
  fadeIn?: number;   // 剪映式淡入时长（秒，作用于片段开头；视频=透明度、音频=音量）
  fadeOut?: number;  // 剪映式淡出时长（秒，作用于片段结尾）
}

export interface Keyframe {
  time: number;       // relative to clip's visible window (0 = 可见窗口首帧)
  property: 'opacity' | 'volume' | 'posX' | 'posY' | 'scale' | 'rotation' | 'rotateX' | 'rotateY' | 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'maskFeather';
  value: number;
  /** 到达本关键帧这一段的缓动曲线（见 easing.ts；缺省=线性，旧数据兼容） */
  easing?: string;
}

/** 转场效果类型：dissolve=叠化；fadeThrough*=闪黑/闪白；wipe*=擦除；circle=圆形；slideFrom*=平移；zoomIn=放大。
 *  fadeToBlack/fadeFromBlack 是旧版单边淡入淡出（保留兼容，无 UI 入口）。 */
export type TransitionType =
  | 'dissolve'
  | 'blurDissolve'
  | 'colorDissolve'
  | 'fadeThroughBlack'
  | 'fadeThroughWhite'
  | 'curtainHorizontal'
  | 'curtainVertical'
  | 'wipeRight'
  | 'wipeLeft'
  | 'wipeDown'
  | 'wipeUp'
  | 'slideFromLeft'
  | 'slideFromRight'
  | 'slideFromUp'
  | 'slideFromDown'
  | 'pushIn'
  | 'pullOut'
  | 'swirl'
  | 'pageTurn'
  | 'cube'
  | 'compress'
  | 'bounce'
  | 'split'
  | 'circle'
  | 'star'
  | 'heart'
  | 'paperTear'
  | 'glitch'
  | 'shutter'
  | 'motionBlur'
  | 'lightSweep'
  | 'zoomIn'
  | 'fadeToBlack'
  | 'fadeFromBlack';

export interface Transition {
  id: string;
  type: TransitionType;
  duration: number;
  clipAId: string;
  clipBId?: string;   // undefined for fades (single-clip)
}

export interface TimelineMarker {
  id: string;
  time: number;
  color: string;
  label: string;
}

/** 剪映式字幕：一条字幕 = 一句带起止时间的文本 */
/** 9G 文字轨：单条字幕/文字片段的样式（预览 CSS 与导出 ASS 同源）。 */
export interface SubtitleStyle {
  /** 字体族 id（SUBTITLE_FONTS） */
  fontId?: string;
  /** 字号（1080p 画布像素） */
  fontSizePx?: number;
  /** 颜色 #RRGGBB */
  colorHex?: string;
  /** 描边宽（px） */
  outlinePx?: number;
  /** 描边色 #RRGGBB */
  outlineHex?: string;
  /** 阴影偏移（px） */
  shadowPx?: number;
  /** 底盒样式：none 描边字 / box 半透明底盒 */
  bgStyle?: 'none' | 'box';
  /** 底盒色 #RRGGBB */
  bgColorHex?: string;
  bold?: boolean;
  italic?: boolean;
  /** 字距（px） */
  letterSpacingPx?: number;
  /** 整条透明度 0-1 */
  opacity?: number;
  /** 水平对齐 */
  hAlign?: 'left' | 'center' | 'right';
  /** 垂直位置 */
  vPos?: 'top' | 'middle' | 'bottom';
  /** 底部/顶部边距（px） */
  marginV?: number;
  /** 水平偏移（px，配合左/右对齐微调） */
  posOffsetX?: number;
  /** 9M：位移动画关键帧（相对 cue 起点的秒数 + 画布像素偏移；时间线性插值） */
  motion?: Array<{ t: number; x: number; y: number }>;
  /** 9M：渐变字色（自上而下双色；缺省=纯色 colorHex） */
  gradientColorHex?: string;
  /** 卡拉OK已读色 #RRGGBB */
  karaokeColorHex?: string;
  /** 淡入（秒） */
  fadeInSec?: number;
  /** 淡出（秒） */
  fadeOutSec?: number;
  /** 9S：入场动画预设 id（见 subtitle-anim.TEXT_ANIM_PRESETS） */
  animPreset?: string;
  /** 9U：出场动画预设 id（见 subtitle-anim.TEXT_ANIM_OUT_PRESETS） */
  animPresetOut?: string;
  /** 9T：花字样式 id（见 subtitle-huazi.HUAZI_PRESETS；记录来源便于 UI 高亮） */
  huaziId?: string;
}

export interface SubtitleCue {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  clipId?: string;   // 来源片段（重新生成时可对齐）
  trackId?: string;  // 来源轨道
  /** 词级时间戳（卡拉OK逐字高亮；时间为时间线秒） */
  words?: Array<{ word: string; start: number; end: number }>;
  /** 卡拉OK模式：播放时逐字点亮 */
  karaoke?: boolean;
  /** 9G：单条文字样式（不填=默认样式） */
  style?: SubtitleStyle;
}

export interface Timeline {
  id: string;
  name: string;
  tracks: Track[];
  clips: Clip[];
  duration: number;
  transitions: Transition[];
  markers: TimelineMarker[];
  subtitles?: SubtitleCue[];
}

/** Effective duration of a clip (what plays on the timeline). */
export function clipEffectiveDuration(clip: Clip): number {
  return (clip.duration - clip.trimStart - clip.trimEnd) / clip.speed;
}

/** End time of a clip on the timeline. */
export function clipEndTime(clip: Clip): number {
  return clip.startTime + clipEffectiveDuration(clip);
}

export interface EditorLayout {
  leftPanelWidth: number;
  leftPanelMode: 'full' | 'compact';
  viewerTimelineSplit: number;
  sourceTimelineSplit: number;
  sourceViewerVisible: boolean;
  rightPanelWidth: number;
  inspectorVisible: boolean;
}

// 剪映齐齐：默认比例参照剪映专业版 1920×1080 默认布局——左上素材栏约 300px，右上属性面板约 330px，
// 预览/时间轴上下分割约 0.52；拖动范围同步放宽（左 260–420 / 右 260–420 / 上下 0.35–0.75）。
export const DEFAULT_EDITOR_LAYOUT: EditorLayout = {
  leftPanelWidth: 300,
  leftPanelMode: 'compact',
  viewerTimelineSplit: 0.52,
  sourceTimelineSplit: 0.5,
  sourceViewerVisible: false,
  rightPanelWidth: 330,
  inspectorVisible: false,
};

/** 面板拖拽范围（与剪映可拖拽比例对齐） */
export const EDITOR_LAYOUT_LIMITS = {
  leftPanelWidth: [260, 420] as const,
  rightPanelWidth: [260, 420] as const,
  viewerTimelineSplit: [0.35, 0.75] as const,
  sourceTimelineSplit: [0.2, 0.8] as const,
};
