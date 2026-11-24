/**
 * 剪映"音效"面板的预设子集（片段级触发：播放头越过片段起点时播一段短音效）。
 * 预览 = WebAudio 即时合成（wave/frequency/noise 参数）；
 * 导出 = ffmpeg lavfi 合成源（无外部音频资源，跨机器可复现）。
 */
export interface SoundEffectPreset {
  id: string;
  label: string;
  /** 预览合成波形：sine=正弦；noise=噪声（color 见下） */
  wave: 'sine' | 'noise';
  /** sine 频率（Hz） */
  frequency?: number;
  /** noise 颜色 */
  noiseColor?: 'white' | 'pink' | 'brown';
  /** 音效时长（秒） */
  duration: number;
  /** 预览音量（0-1） */
  gain: number;
  /** 快速衰减（爆炸/关门等尾音长的用长衰减） */
  attack?: number;
}

export const SOUND_EFFECT_PRESETS: SoundEffectPreset[] = [
  { id: 'kiss', label: '亲吻', wave: 'sine', frequency: 320, duration: 0.5, gain: 0.5 },
  { id: 'punch', label: '拳击', wave: 'noise', noiseColor: 'brown', duration: 0.18, gain: 0.8 },
  { id: 'click', label: '点击', wave: 'sine', frequency: 1400, duration: 0.06, gain: 0.45 },
  { id: 'mouse', label: '鼠标', wave: 'sine', frequency: 900, duration: 0.05, gain: 0.4 },
  { id: 'camera', label: '相机', wave: 'noise', noiseColor: 'white', duration: 0.07, gain: 0.5 },
  { id: 'door', label: '开门', wave: 'sine', frequency: 160, duration: 0.7, gain: 0.45 },
  { id: 'whoosh', label: '呼啸', wave: 'noise', noiseColor: 'pink', duration: 0.6, gain: 0.6 },
  { id: 'ding', label: '叮', wave: 'sine', frequency: 1046, duration: 0.9, gain: 0.4 },
  { id: 'boom', label: '爆炸', wave: 'noise', noiseColor: 'brown', duration: 1.2, gain: 0.9 },
  { id: 'glass', label: '玻璃', wave: 'sine', frequency: 2600, duration: 0.3, gain: 0.4 },
];

export function findSoundEffect(id?: string): SoundEffectPreset | null {
  if (!id) return null;
  return SOUND_EFFECT_PRESETS.find((p) => p.id === id) ?? null;
}

/** 导出用 lavfi 合成源表达式 */
export function soundEffectLavfi(preset: SoundEffectPreset): string {
  if (preset.wave === 'sine') {
    return `sine=frequency=${preset.frequency ?? 440}:duration=${preset.duration}`;
  }
  return `anoisesrc=color=${preset.noiseColor ?? 'white'}:amplitude=${preset.gain.toFixed(2)}:duration=${preset.duration}`;
}
