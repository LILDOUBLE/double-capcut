/**
 * 9L：调色属性关键帧（亮度/对比度/饱和度/色温/蒙版羽化）→ 预览插值 + ffmpeg eq 表达式。
 * - 预览：playback-engine 用 interpolateProperty 逐帧取值（与变换关键帧同机制）。
 * - 导出：eq 的 brightness/contrast/saturation 支持表达式（eval=frame，实测通过），
 *   分段线性 ramp 与音量包络同语义；色温（colorbalance）不支持表达式，导出取中点插值常量。
 * - 关键帧时间相对片段可见窗口（0 = 窗口首帧），与预览同语义。
 */
export interface KfLike {
  time: number;
  property: string;
  value: number;
}

export type ColorKfProperty = 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'maskFeather';

export interface ColorKfPoint {
  time: number;
  value: number;
}

/** 从 clip.keyframes 提取指定调色轨（升序、去重同刻取后写、剔非有限值）。 */
export function colorKeyframes(keyframes: KfLike[] | undefined, property: ColorKfProperty): ColorKfPoint[] {
  const byTime = new Map<number, number>();
  for (const k of keyframes ?? []) {
    if (k.property !== property) continue;
    if (!Number.isFinite(k.time) || !Number.isFinite(k.value)) continue;
    byTime.set(Math.max(0, k.time), k.value);
  }
  return [...byTime.entries()]
    .map(([time, value]) => ({ time, value }))
    .sort((a, b) => a.time - b.time);
}

/**
 * 分段线性表达式（与 audio-keys.volumeExprFromKeys 同结构，但不乘基线）：
 * - 0 帧：null（调用方维持常量）
 * - 1 帧：常数
 * - ≥2：if(lt(t,T)) 嵌套 ramp；首帧前=首帧值，末帧后=末帧值
 */
export function colorKfExprFromKeys(keys: ColorKfPoint[], toFilter: (v: number) => number): string | null {
  if (keys.length === 0) return null;
  const f = (n: number): string => n.toFixed(4);
  if (keys.length === 1) return f(toFilter(keys[0]!.value));
  const seg = (i: number): string => {
    const a = keys[i]!, b = keys[i + 1]!;
    const dt = Math.max(1e-4, b.time - a.time);
    return `(${f(toFilter(a.value))}+(${f(toFilter(b.value))}-${f(toFilter(a.value))})*(t-${f(a.time)})/${f(dt)})`;
  };
  let expr = f(toFilter(keys[keys.length - 1]!.value));
  for (let i = keys.length - 2; i >= 0; i--) {
    expr = `if(lt(t,${f(keys[i + 1]!.time)}),${seg(i)},${expr})`;
  }
  expr = `if(lt(t,${f(keys[0]!.time)}),${f(toFilter(keys[0]!.value))},${expr})`;
  return expr;
}

export interface ColorEqFilter {
  /** 完整 eq= 滤镜串（无调色需求时 null） */
  eq: string | null;
  /** eq 是否按帧求值（含表达式时 true） */
  evalFrame: boolean;
}

export interface ColorEqSource {
  keyframes?: KfLike[];
  brightness?: number;
  contrast?: number;
  saturate?: number;
}

/**
 * 由 clip 常量值 + 关键帧生成调色 eq 滤镜（单轨/多轨导出共用）。
 * ffmpeg eq 语义：contrast 是乘子（1 基线），brightness/saturation 是偏移/乘子混合
 * ——沿用现有导出映射：contrast=1+ct、saturation=1+sa、brightness=br。
 */
export function colorEqFilterForClip(clip: ColorEqSource): ColorEqFilter {
  const parts: string[] = [];
  let evalFrame = false;
  const push = (name: string, keys: ColorKfPoint[], toFilter: (v: number) => number, constant: number): void => {
    if (keys.length >= 2) {
      const expr = colorKfExprFromKeys(keys, toFilter);
      if (expr) { parts.push(`${name}='${expr}'`); evalFrame = true; }
    } else if (keys.length === 1) {
      parts.push(`${name}=${toFilter(keys[0]!.value).toFixed(4)}`);
    } else if (constant !== 0) {
      parts.push(`${name}=${toFilter(constant).toFixed(4)}`);
    }
  };
  const bKeys = colorKeyframes(clip.keyframes, 'brightness');
  const cKeys = colorKeyframes(clip.keyframes, 'contrast');
  const sKeys = colorKeyframes(clip.keyframes, 'saturate');
  push('brightness', bKeys, (v) => v, clip.brightness ?? 0);
  push('contrast', cKeys, (v) => 1 + v, (clip.contrast ?? 0));
  push('saturation', sKeys, (v) => 1 + v, (clip.saturate ?? 0));
  if (parts.length === 0) return { eq: null, evalFrame: false };
  return { eq: `eq=${parts.join(':')}`, evalFrame };
}

/** 色温插值中点值（导出 colorbalance 不支持表达式，取片段中点插值作常量近似）。 */
export function colorKeyframeMidpoint(keys: ColorKfPoint[], fallback: number, halfDur: number): number {
  if (keys.length === 0) return fallback;
  if (keys.length === 1) return keys[0]!.value;
  if (halfDur <= keys[0]!.time) return keys[0]!.value;
  const last = keys[keys.length - 1]!;
  if (halfDur >= last.time) return last.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!, b = keys[i + 1]!;
    if (halfDur >= a.time && halfDur <= b.time) {
      const t = (halfDur - a.time) / Math.max(1e-4, b.time - a.time);
      return a.value + t * (b.value - a.value);
    }
  }
  return last.value;
}
