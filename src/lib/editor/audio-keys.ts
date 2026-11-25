/**
 * 9I：音量关键帧 → ffmpeg volume 表达式。
 * 预览用 WebAudio 包络，导出用 volume='expr':eval=frame（逐帧求值）。
 * 段间插值按线性近似（25 款 easing 在 ffmpeg 表达式里不划算，线性已是剪映默认手感）；
 * 关键帧时间相对片段可见窗口（0 = 窗口首帧），与预览同语义。
 */
import type { Keyframe } from '@/types/timeline';

export interface VolumeKey {
  time: number;
  value: number;
}

/** 从 clip.keyframes 提取 volume 轨（按时间升序、去重同刻取后写）。 */
export function volumeKeyframes(keyframes: Keyframe[] | undefined): VolumeKey[] {
  const vols = (keyframes ?? []).filter((k) => k.property === 'volume');
  const byTime = new Map<number, number>();
  for (const k of vols) {
    if (!Number.isFinite(k.time) || !Number.isFinite(k.value)) continue;
    byTime.set(Math.max(0, k.time), Math.min(4, Math.max(0, k.value)));
  }
  return [...byTime.entries()]
    .map(([time, value]) => ({ time, value }))
    .sort((a, b) => a.time - b.time);
}

/**
 * volume filter 的表达式（不含基线音量乘法之外的语义）：
 * - 0 个关键帧：null（调用方维持 volume=<基线>）
 * - 1 个关键帧：常数=该值×基线
 * - ≥2：分段线性 ramp；首帧前保持第一帧值，末帧后保持末帧值
 */
export function volumeExprFromKeys(keys: VolumeKey[], baseVolume: number): string | null {
  if (keys.length === 0) return null;
  const f = (n: number): string => n.toFixed(4);
  if (keys.length === 1) return f(keys[0]!.value * baseVolume);
  // if(lt(t,T2), V0+(V1-V0)*(t-T1)/(T2-T1), if(...))
  const seg = (i: number): string => {
    const a = keys[i]!, b = keys[i + 1]!;
    const dt = Math.max(1e-4, b.time - a.time);
    return `(${f(a.value)}+(${f(b.value)}-${f(a.value)})*(t-${f(a.time)})/${f(dt)})`;
  };
  const parts: string[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    parts.push(`if(lt(t,${f(keys[i + 1]!.time)}),${seg(i)}`);
  }
  // 嵌套：最内层是最后一段之后=末帧值
  let expr = f(keys[keys.length - 1]!.value);
  // 首帧之前保持第一帧值：再包一层 if(lt(t,T0), V0, …)
  for (let i = keys.length - 2; i >= 0; i--) {
    expr = `if(lt(t,${f(keys[i + 1]!.time)}),${seg(i)},${expr})`;
  }
  expr = `if(lt(t,${f(keys[0]!.time)}),${f(keys[0]!.value)},${expr})`;
  return `${expr}*${f(baseVolume)}`;
}
