// 9V 智能去气口：按 ffmpeg silencedetect 的静音窗对目标轨做「切开 → 删除 → 涟漪闭合」。
// 剪映「智能剪口播」的本地近似：silencedetect 阈值由调用方给出（默认 -40dB/0.2s），
// 每个切点保留 padSec 秒保护（默认 0.12s）避免切字；只处理目标 kind 轨道上的片段。

import type { Clip, Timeline } from '@/types/timeline';
import { clipEffectiveDuration } from '@/types/timeline';
import { splitClip, removeClip, closeTrackGapAfter } from './timeline-operations';

export interface SilenceWindow {
  /** 素材源时间轴上的静音起点（秒，ffmpeg silencedetect 原始坐标） */
  start: number;
  end: number;
}

export interface RemoveSilenceOptions {
  /** 最短需删除的静音长度（秒，加完保护 pad 后剩余不足则跳过该窗），默认 0.25 */
  minRemoveSec?: number;
  /** 每个切点保留的保护时长（秒），默认 0.12 */
  padSec?: number;
  /** 仅处理这些轨道 kind 的片段（默认 ['video','audio']） */
  kinds?: Array<'video' | 'audio'>;
  /**
   * 每个片段对应的静音窗（按片段 id 索引，素材源时间坐标）。
   * 多片段共享同一素材时，各片段按自己的 trimStart/speed 映射，互不干扰。
   */
  windowsByClip: Record<string, SilenceWindow[]>;
}

export interface RemoveSilenceResult {
  timeline: Timeline;
  /** 实际删除的段数 */
  removed: number;
  /** 累计缩短的时长（时间线秒） */
  trimmedSec: number;
  /** 片段 id → 删除窗口（timeline 绝对坐标，未平移前） */
  removedRangesByClip: Record<string, Array<{ start: number; end: number }>>;
}

function planForClip(
  clip: Clip,
  windows: SilenceWindow[],
  pad: number,
  minRemove: number,
): Array<{ start: number; end: number }> {
  const speed = clip.speed || 1;
  const effDur = clipEffectiveDuration(clip);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const w of windows) {
    // 素材源时间 → timeline 相对时间（silencedetect 坐标是素材源时间）
    const relStart = (w.start - clip.trimStart) / speed;
    const relEnd = (w.end - clip.trimStart) / speed;
    const s = Math.max(0, relStart) + pad;
    const e = Math.min(effDur, relEnd) - pad;
    if (e - s >= minRemove) {
      ranges.push({ start: clip.startTime + s, end: clip.startTime + e });
    }
  }
  return ranges;
}

/**
 * 核心计划函数：给定片段与静音窗，算出每个片段要删的 timeline 区间（不动 timeline）。
 * 供 removeSilenceOnTimeline 与字幕平移共用。
 */
export function planSilenceRemoval(
  timeline: Timeline,
  opts: RemoveSilenceOptions,
): Record<string, Array<{ start: number; end: number }>> {
  const pad = opts.padSec ?? 0.12;
  const minRemove = opts.minRemoveSec ?? 0.25;
  const kinds = opts.kinds ?? ['video', 'audio'];
  const kindOf = new Map(timeline.tracks.map((t) => [t.id, t.kind] as const));

  const out: Record<string, Array<{ start: number; end: number }>> = {};
  for (const clip of timeline.clips) {
    const windows = opts.windowsByClip[clip.id];
    if (!windows || windows.length === 0) continue;
    const kind = kindOf.get(clip.trackId);
    if (!kinds.includes(kind as 'video' | 'audio')) continue;
    const ranges = planForClip(clip, windows, pad, minRemove);
    if (ranges.length > 0) out[clip.id] = ranges;
  }
  return out;
}

/** splitClip(tl, id, t) 后找右半段 id：同轨、startTime≈t、trimStart 符合切分推算。 */
function rightHalfId(
  tl: Timeline,
  leftId: string,
  atTime: number,
  expectedTrimStart: number,
): string | null {
  const left = tl.clips.find((c) => c.id === leftId);
  if (!left) return null;
  const candidates = tl.clips.filter(
    (c) =>
      c.id !== leftId &&
      c.trackId === left.trackId &&
      Math.abs(c.startTime - atTime) < 0.001 &&
      Math.abs(c.trimStart - expectedTrimStart) < 0.001,
  );
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => a.startTime - b.startTime)[0].id;
}

/**
 * 在时间线上执行去气口：每个片段的窗口**从右往左**处理（左段坐标不受右侧删除影响，
 * 无需重映射）。每窗两刀切开→删中段→同轨涟漪左移。返回新 timeline 与统计。
 * 字幕（subtitles）不在此函数处理，由调用方用 removedRangesByClip + shiftCuesPastRemovals 平移。
 */
export function removeSilenceOnTimeline(
  timeline: Timeline,
  opts: RemoveSilenceOptions,
): RemoveSilenceResult {
  const plan = planSilenceRemoval(timeline, opts);
  const clipIds = Object.keys(plan);
  if (clipIds.length === 0) {
    return { timeline, removed: 0, trimmedSec: 0, removedRangesByClip: {} };
  }

  let tl = timeline;
  let removed = 0;
  let trimmedSec = 0;

  for (const clipId of clipIds) {
    const original = timeline.clips.find((c) => c.id === clipId);
    if (!original) continue;
    const trackId = original.trackId;
    const ranges = [...plan[clipId]].sort((a, b) => b.start - a.start); // 右→左
    for (const range of ranges) {
      const clip = tl.clips.find((c) => c.id === clipId);
      if (!clip) break;
      const speed = clip.speed || 1;
      const effDur = clipEffectiveDuration(clip);
      const clipEnd = clip.startTime + effDur;
      // range 是原始坐标；clip 左缘全程未动（右侧删除不影响左段），直接校验
      if (range.start <= clip.startTime + 0.001 || range.end > clipEnd + 0.001) continue;
      // 第一刀：clip 在 range.start 处切开，中段 = 右半段
      tl = splitClip(tl, clipId, range.start);
      const midTrim = clip.trimStart + (range.start - clip.startTime) * speed;
      const midId = rightHalfId(tl, clipId, range.start, midTrim);
      if (!midId) continue;
      const gap = range.end - range.start;
      if (range.end < clipEnd - 0.001) {
        // 第二刀：中段在 range.end 处切开，保留右段
        tl = splitClip(tl, midId, range.end);
        tl = removeClip(tl, midId);
        tl = closeTrackGapAfter(tl, trackId, range.end, gap);
      } else {
        // 中段直通片段尾：整体删掉再闭合
        tl = removeClip(tl, midId);
        tl = closeTrackGapAfter(tl, trackId, range.end, gap);
      }
      removed += 1;
      trimmedSec += gap;
    }
  }

  // 清理悬空转场（引用被删片段 id 的转场）
  const ids = new Set(tl.clips.map((c) => c.id));
  const srcTransitions = tl.transitions ?? [];
  const keptTransitions = srcTransitions.filter(
    (tr) => ids.has(tr.clipAId) && (!tr.clipBId || ids.has(tr.clipBId)),
  );
  if (keptTransitions.length !== srcTransitions.length) {
    tl = { ...tl, transitions: keptTransitions };
  }

  return { timeline: tl, removed, trimmedSec, removedRangesByClip: plan };
}

/**
 * 字幕平移（9V）：按删除区间把字幕 cue 左移。
 * - 整段落在被删区间内（留边）→ 该 cue 随气口一起剪掉
 * - 删除区间整体在 cue 之前 → cue 平移
 * - 删除区间起点落在 cue 中间 → cue 起点吸附切点、尾相应缩短（后半句提前）
 */
export function shiftCuesPastRemovals<T extends { start: number; end: number }>(
  cues: T[],
  removedRanges: Array<{ start: number; end: number }>,
  tolerance = 0.05,
): T[] {
  if (removedRanges.length === 0) return cues;
  const sorted = [...removedRanges].sort((a, b) => a.start - b.start);
  const out: T[] = [];
  for (const cue of cues) {
    let { start, end } = cue;
    let dropped = false;
    for (const r of sorted) {
      const d = r.end - r.start;
      if (end <= r.start + 1e-9) continue; // 删除区间在 cue 之后：无影响
      if (r.end <= start + 1e-9) {         // 删除区间在 cue 之前：整体左移
        start -= d;
        end -= d;
        continue;
      }
      if (start >= r.start - tolerance && end <= r.end + tolerance) { dropped = true; break; }
      if (start > r.start && start < r.end) {
        // cue 起点落在删除区间内：前半被剪，起点吸附切点后再随闭合左移
        start = r.end - d;
        end = Math.max(start + 0.05, end - d);
      } else if (r.start >= start && r.start < end) {
        // 切点落在 cue 中间：起点保留、尾缩短
        end = Math.max(start + 0.05, end - d);
      }
    }
    if (!dropped && end > start) out.push({ ...cue, start, end });
  }
  return out;
}
