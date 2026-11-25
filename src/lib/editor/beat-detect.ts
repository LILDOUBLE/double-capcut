/**
 * 9E 智能踩点：从音频峰值包络检测节拍点（剪映"自动踩点-踩点I"近似）。
 * 输入 = 波形峰值序列（等间隔归一化振幅）+ 采样率(Hz)；输出 = 节拍时刻(秒)。
 * 步骤：包络差分(onset flux) → 半波整流 → 自适应峰值挑选（最小间隔=由自相关估出的拍间隔）。
 * 纯函数，无 DOM，可在测试与渲染进程直接跑。
 */

export interface BeatOptions {
  /** 最小节拍间隔（秒），默认由 BPM 自相关估计，兜底 0.25s（=240BPM 上限） */
  minInterval?: number;
  /** 最多输出多少个节拍点，防止爆点 */
  maxBeats?: number;
}

/** 峰值序列重采样到固定 100Hz 包络，便于统一处理 */
function resampleEnvelope(peaks: number[], rateHz: number, targetHz = 100): number[] {
  if (peaks.length === 0 || rateHz <= 0) return [];
  const out: number[] = [];
  for (let t = 0; t < peaks.length / rateHz; t += 1 / targetHz) {
    const idx = Math.min(peaks.length - 1, Math.floor(t * rateHz));
    out.push(peaks[idx]);
  }
  return out;
}

/** onset flux：包络正向差分（音量上升沿） */
function onsetFlux(env: number[]): number[] {
  const flux: number[] = [0];
  for (let i = 1; i < env.length; i += 1) {
    flux.push(Math.max(0, env[i] - env[i - 1]));
  }
  return flux;
}

/** 自相关估计主周期（帧数），限定在 100BPM..180BPM（对应帧率 100Hz 下 33..60 帧） */
function estimatePeriodFrames(flux: number[]): number | null {
  const lo = 33;
  const hi = 60;
  if (flux.length < hi * 2) return null;
  // 去均值
  const mean = flux.reduce((a, b) => a + b, 0) / flux.length;
  const x = flux.map((v) => v - mean);
  let bestLag = -1;
  let bestCorr = -Infinity;
  for (let lag = lo; lag <= hi; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < x.length; i += 1) sum += x[i] * x[i + lag];
    if (sum > bestCorr) {
      bestCorr = sum;
      bestLag = lag;
    }
  }
  return bestCorr > 0 ? bestLag : null;
}

/**
 * 检测节拍点。
 * @param peaks 归一化 0..1 峰值（等间隔）
 * @param rateHz 峰值序列的采样率（如 500 = 每峰 2ms）
 * @returns 节拍时刻数组（秒，升序）
 */
export function detectBeatsFromPeaks(peaks: number[], rateHz: number, opts: BeatOptions = {}): number[] {
  const env = resampleEnvelope(peaks, rateHz);
  if (env.length < 40) return []; // <0.4s 素材不踩
  const flux = onsetFlux(env);

  const periodFrames = estimatePeriodFrames(flux);
  const minInterval = opts.minInterval
    ?? (periodFrames ? Math.max(0.2, periodFrames / 100) : 0.5);

  // 自适应阈值 = 局部均值 + k*局部标准差（窗 ~2s）
  const win = 200;
  const beats: number[] = [];
  const maxBeats = opts.maxBeats ?? 512;
  for (let i = 2; i < flux.length - 2; i += 1) {
    if (flux[i] <= 0) continue;
    // 局部峰
    if (flux[i] < flux[i - 1] || flux[i] < flux[i + 1]) continue;
    const a = Math.max(0, i - win / 2);
    const b = Math.min(flux.length, i + win / 2);
    let mean = 0;
    for (let j = a; j < b; j += 1) mean += flux[j];
    mean /= b - a;
    let varr = 0;
    for (let j = a; j < b; j += 1) varr += (flux[j] - mean) * (flux[j] - mean);
    const sd = Math.sqrt(varr / (b - a));
    if (flux[i] <= mean + 1.2 * sd) continue;
    const t = i / 100;
    if (beats.length > 0 && t - beats[beats.length - 1] < minInterval) {
      // 间隔过近：保留更强的峰
      const prevIdx = Math.round(beats[beats.length - 1] * 100);
      if (flux[i] > flux[prevIdx]) beats[beats.length - 1] = t;
      continue;
    }
    beats.push(t);
    if (beats.length >= maxBeats) break;
  }
  return beats;
}
