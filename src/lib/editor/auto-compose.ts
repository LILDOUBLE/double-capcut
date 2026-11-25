// 9W 智能一键成片：素材池多选 → 自动排成一个新时间线。
// 剪映「一键成片」的本地近似（无需云）：视频/图片按顺序串到主轨（首尾相接），
// 音频按顺序铺到 A1；图片无时长信息时按 3s；交界处自动加溶解转场
// （时长=min(相邻可见时长)/2 剪映规则，applyDissolveBetween 内置钳制）。

import type { Asset } from '../../types/project';
import type { Timeline, Track } from '../../types/timeline';
import { addClipToTrackAutoStack, applyDissolveBetween, createDefaultTimeline } from './timeline-operations';
import { generateId } from '@/lib/utils/ids';

/** 图片默认可见时长（秒），对齐 addClipToTrack 对未知视频时长的兜底习惯 */
export const DEFAULT_IMAGE_DURATION = 3;

/** 排布计划中的一条：素材 id + 有效时长（秒） */
export interface AutoComposeEntry {
  assetId: string;
  durationSec: number;
  type: 'visual' | 'audio';
}

/** 素材是否可入一键成片（时长未知的视频/音频会被调用方先探测补齐） */
export function planAutoCompose(assets: Asset[]): AutoComposeEntry[] {
  const entries: AutoComposeEntry[] = [];
  for (const a of assets) {
    if (a.type === 'image') {
      entries.push({ assetId: a.id, durationSec: DEFAULT_IMAGE_DURATION, type: 'visual' });
    } else if (a.type === 'video' || a.type === 'audio') {
      const d = typeof a.duration === 'number' && a.duration > 0 ? a.duration : 0;
      if (d <= 0) continue; // 调用方应先探测；探测失败则跳过并提示
      entries.push({ assetId: a.id, durationSec: d, type: a.type === 'video' ? 'visual' : 'audio' });
    }
  }
  return entries;
}

/**
 * 按池内给定顺序生成成片时间线：visuals 顺序铺主轨（首尾相接+自动溶解转场），
 * audios 顺序铺 A1（可重叠时由调用方保证顺序放置即可，A 轨冲突自动上叠）。
 * 空输入返回 null。
 */
export function buildAutoComposeTimeline(
  name: string,
  assetsById: Map<string, Asset>,
  entries: AutoComposeEntry[],
): Timeline | null {
  if (entries.length === 0) return null;
  let tl = createDefaultTimeline(name);
  const mainTrack = tl.tracks.find((t) => t.kind === 'video') as Track;

  const visualEntries = entries.filter((e) => e.type === 'visual');
  const audioEntries = entries.filter((e) => e.type === 'audio');

  // ① 画面：主轨 V1 首尾相接（addClipToTrackAutoStack 会避让冲突，顺序放置天然不冲突）
  let cursor = 0;
  const visualClipIds: string[] = [];
  for (const e of visualEntries) {
    const asset0 = assetsById.get(e.assetId);
    if (!asset0) continue;
    // 按计划时长覆写（图片等无时长素材走 addClipToTrack 的 5s 兜底会与计划不一致）
    const asset = { ...asset0, duration: e.durationSec };
    const res = addClipToTrackAutoStack(tl, mainTrack.id, asset, cursor);
    tl = res.timeline;
    // 新片段 = 该轨上最后一个（按 startTime 取，防联动音频干扰）
    const trackClips = tl.clips
      .filter((c) => c.trackId === res.trackId && c.assetId === asset.id)
      .sort((a, b) => a.startTime - b.startTime);
    const placed = trackClips[trackClips.length - 1];
    if (!placed) continue;
    visualClipIds.push(placed.id);
    cursor = placed.startTime + (placed.duration - placed.trimStart - placed.trimEnd) / placed.speed;
  }

  // ② 音频：A1 顺序铺（联动音频在 addClipToTrack 里已自动跟随视频，这里只处理独立音频素材）
  const audioTrack = tl.tracks.find((t) => t.kind === 'audio');
  if (audioTrack) {
    let audioCursor = 0;
    for (const e of audioEntries) {
      const asset0 = assetsById.get(e.assetId);
      if (!asset0) continue;
      const asset = { ...asset0, duration: e.durationSec };
      const res = addClipToTrackAutoStack(tl, audioTrack.id, asset, audioCursor);
      tl = res.timeline;
      const placed = res.timeline.clips
        .filter((c) => c.trackId === res.trackId && c.assetId === asset.id)
        .sort((a, b) => b.startTime - a.startTime)[0];
      if (!placed) continue;
      audioCursor = placed.startTime + (placed.duration - placed.trimStart - placed.trimEnd) / placed.speed;
    }
  }

  // ③ 交界处自动溶解（剪映规则时长由 applyDissolveBetween 钳制）
  for (let i = 0; i + 1 < visualClipIds.length; i++) {
    const res = applyDissolveBetween(tl, visualClipIds[i], visualClipIds[i + 1], 0.5, generateId());
    if (res) tl = res.timeline;
  }

  return tl;
}

/** 一键 = plan + build 的便捷封装；返回 null 表示没有可用素材 */
export function autoComposeTimeline(
  name: string,
  poolOrder: Asset[],
): Timeline | null {
  const entries = planAutoCompose(poolOrder);
  if (entries.length === 0) return null;
  const byId = new Map(poolOrder.map((a) => [a.id, a]));
  return buildAutoComposeTimeline(name, byId, entries);
}
