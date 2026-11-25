/**
 * 剪映式音频效果链（9B）：降噪 / 3 段 EQ / 压缩 / 混响（人声分离并入同一链）。
 * 预览走 WebAudio 节点链，导出走 ffmpeg 滤镜，两侧语义对齐：
 *   顺序：降噪 → 人声分离滤波 → EQ → 压缩 → 混响 → （音量/声像/淡变在外层）
 */

export interface AudioFxSettings {
  /** 音频降噪（去低频 rumble 近似，与导出同源） */
  denoise?: boolean;
  /** EQ：低/中/高频增益 dB，-12..12，0=不动 */
  eqLow?: number;
  eqMid?: number;
  eqHigh?: number;
  /** 响度压缩 */
  compress?: boolean;
  /** 混响强度 0..1（剪映"回声/混响"近似；0/undefined=关） */
  reverb?: number;
}

/** 是否配置了任何效果（决定要不要建节点链 / 拼滤镜） */
export function audioFxActive(fx?: AudioFxSettings, voiceMode?: string): boolean {
  if (voiceMode && voiceMode !== 'none') return true;
  if (!fx) return false;
  return !!(fx.denoise || fx.compress || (fx.reverb ?? 0) > 0 || (fx.eqLow ?? 0) !== 0 || (fx.eqMid ?? 0) !== 0 || (fx.eqHigh ?? 0) !== 0);
}

/** ffmpeg 导出滤镜（顺序与预览一致）。返回 '' 表示无效果。 */
export function audioFxToFFmpeg(fx: AudioFxSettings | undefined, voiceMode?: string): string {
  const parts: string[] = [];
  if (fx?.denoise) parts.push('highpass=f=90');
  if (voiceMode === 'keepAmbient') parts.push('lowpass=f=500');
  else if (voiceMode === 'isolateVoice') parts.push('highpass=f=200', 'lowpass=f=3400');
  const lo = fx?.eqLow ?? 0;
  const mid = fx?.eqMid ?? 0;
  const hi = fx?.eqHigh ?? 0;
  if (lo !== 0) parts.push(`bass=g=${lo.toFixed(1)}`);
  if (mid !== 0) parts.push(`equalizer=f=1000:t=q:w=1:g=${mid.toFixed(1)}`);
  if (hi !== 0) parts.push(`treble=g=${hi.toFixed(1)}`);
  if (fx?.compress) parts.push('acompressor=threshold=-18dB:ratio=3:attack=20:release=250');
  const rev = fx?.reverb ?? 0;
  if (rev > 0) {
    // 多抽头回声近似混响：3 个抽头(40/80/160ms 级)，衰减数必须与抽头数一致
    const d = Math.round(40 + rev * 40);
    const dec = Math.min(0.65, 0.25 + rev * 0.4);
    parts.push(`aecho=1.0:0.9:${d}|${d * 2}|${d * 4}:${dec.toFixed(2)}|${(dec * 0.7).toFixed(2)}|${(dec * 0.5).toFixed(2)}`);
  }
  return parts.join(',');
}

/**
 * 预览节点链：entry 接 source 信号，exit 接 gain。
 * 混响为 dry/wet 并联（feedback delay 近似），藏在链尾：entry(前段末端)同时喂 dry 与 delay。
 */
export interface AudioFxChain {
  entry: AudioNode;
  exit: AudioNode;
  /** 把"效果前级输出"接进来（内部完成混响并联） */
  feed: (from: AudioNode) => void;
  dispose(): void;
}

export function buildAudioFxChain(ctx: AudioContext, fx: AudioFxSettings | undefined, voiceMode?: string): AudioFxChain | null {
  const filters: AudioNode[] = [];
  const mkFilter = (type: BiquadFilterType, freq: number, gain?: number) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (gain !== undefined) f.gain.value = gain;
    filters.push(f);
    return f;
  };
  if (fx?.denoise) mkFilter('highpass', 90);
  if (voiceMode === 'keepAmbient') mkFilter('lowpass', 500);
  else if (voiceMode === 'isolateVoice') { mkFilter('highpass', 200); mkFilter('lowpass', 3400); }
  if ((fx?.eqLow ?? 0) !== 0) mkFilter('lowshelf', 200, fx!.eqLow!);
  if ((fx?.eqMid ?? 0) !== 0) mkFilter('peaking', 1000, fx!.eqMid!);
  if ((fx?.eqHigh ?? 0) !== 0) mkFilter('highshelf', 4000, fx!.eqHigh!);
  let comp: DynamicsCompressorNode | null = null;
  if (fx?.compress) {
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
  }
  const rev = fx?.reverb ?? 0;
  let dry: GainNode | null = null;
  let wet: GainNode | null = null;
  let delay: DelayNode | null = null;
  let feedback: GainNode | null = null;
  let merge: GainNode | null = null;
  if (rev > 0) {
    dry = ctx.createGain();
    dry.gain.value = Math.max(0.05, 1 - rev);
    wet = ctx.createGain();
    wet.gain.value = Math.min(1, rev);
    delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.06 + rev * 0.09;
    feedback = ctx.createGain();
    feedback.gain.value = 0.45;
    merge = ctx.createGain();
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(merge);
    dry.connect(merge);
  }

  // 串联 filters → comp → (dry + delay) → merge
  const lastFx: AudioNode = comp ?? (filters.length ? filters[filters.length - 1] : (dry as AudioNode ?? merge as AudioNode));
  if (comp && filters.length) {
    for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
    filters[filters.length - 1].connect(comp);
  } else if (filters.length > 1) {
    for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
  }
  if (comp && rev > 0) { comp.connect(dry!); comp.connect(delay!); }
  if (!comp && filters.length && rev > 0) { lastFx.connect(dry!); lastFx.connect(delay!); }

  const entry = filters.length ? filters[0] : (comp ?? merge!) as AudioNode;
  const exit = (rev > 0 ? merge : lastFx) as AudioNode;

  const all = (): AudioNode[] => {
    const list = [...filters] as AudioNode[];
    if (comp) list.push(comp);
    if (dry) list.push(dry, wet!, delay!, feedback!, merge!);
    return list;
  };

  if (filters.length === 0 && !comp && rev <= 0) return null;

  return {
    entry,
    exit,
    feed: (from: AudioNode) => { from.connect(entry); },
    dispose: () => { for (const n of all()) { try { n.disconnect(); } catch {} } },
  };
}

export const EQ_RANGE = { min: -12, max: 12, step: 0.5 };

/** 从片段取效果设置（全默认则返回 undefined） */
export function clipAudioFx(clip: { denoise?: boolean; eqLow?: number; eqMid?: number; eqHigh?: number; compress?: boolean; reverb?: number }): AudioFxSettings | undefined {
  const fx: AudioFxSettings = {
    denoise: clip.denoise || undefined,
    eqLow: clip.eqLow || undefined,
    eqMid: clip.eqMid || undefined,
    eqHigh: clip.eqHigh || undefined,
    compress: clip.compress || undefined,
    reverb: clip.reverb || undefined,
  };
  return audioFxActive(fx) ? fx : undefined;
}
