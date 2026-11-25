/**
 * 多视频轨导出分层规划（纯函数）。
 *
 * 模型（与剪映/预览 playback-engine 一致）：
 * - 轨道数组顺序 = 图层序：trackOrder 小 = 底层。主轨 = 最底层有片段的视频轨，
 *   其片段按时间顺序 concat（空隙插黑底+静音）；其上的视频轨为叠加轨（画中画），
 *   用 overlay 按时间窗贴到主轨输出上。
 * - 视频轨上的视频/图片片段默认只出画面不出声（剪映画中画默认静音，与预览一致：
 *   预览只给音频轨片段出声）。
 * - 同一轨道内片段不重叠（时间轴编辑保证），规划器遇到重叠按后放者截断前者。
 */

export interface TrackClipInfo {
  id: string;
  /** 所属视频轨在轨道数组中的下标（小=底层） */
  trackOrder: number;
  startTime: number;
  duration: number;
}

export interface TrackGap {
  start: number;
  duration: number;
}

export interface TrackLayout {
  /** 主轨 trackOrder（无视频片段时 null） */
  baseTrack: number | null;
  /** 主轨片段 id 序列（按时间，重叠已截断） */
  baseClipIds: string[];
  /** 主轨空隙（按时间，含片头空隙） */
  baseGaps: TrackGap[];
  /** 叠加轨片段 id，自下而上（ffmpeg overlay 链顺序） */
  overlayClipIds: string[];
  /** 全片总时长（所有轨道末端最大值） */
  totalDuration: number;
}

const EPS = 0.01;

export function planTrackLayout(clips: TrackClipInfo[]): TrackLayout {
  const empty: TrackLayout = {
    baseTrack: null, baseClipIds: [], baseGaps: [], overlayClipIds: [], totalDuration: 0,
  };
  if (clips.length === 0) return empty;

  const endOf = (c: TrackClipInfo) => c.startTime + c.duration;
  const totalDuration = Math.max(...clips.map(endOf));

  const orders = [...new Set(clips.map((c) => c.trackOrder))].sort((a, b) => a - b);
  const baseTrack = orders[0]!;

  const base = clips
    .filter((c) => c.trackOrder === baseTrack)
    .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));

  // 同轨重叠（硬拖出来）：截断前段，截完不足 EPS 则丢弃
  const kept: TrackClipInfo[] = [];
  for (const c of base) {
    const prev = kept[kept.length - 1];
    if (prev && c.startTime < endOf(prev) - EPS) {
      prev.duration = Math.max(0, c.startTime - prev.startTime);
      if (prev.duration <= EPS) kept.pop();
    }
    kept.push({ ...c });
  }

  const baseGaps: TrackGap[] = [];
  let cursor = 0;
  for (const c of kept) {
    if (c.startTime - cursor > EPS) baseGaps.push({ start: cursor, duration: c.startTime - cursor });
    cursor = Math.max(cursor, endOf(c));
  }

  const overlayClipIds = clips
    .filter((c) => c.trackOrder !== baseTrack)
    .sort((a, b) => a.trackOrder - b.trackOrder || a.startTime - b.startTime)
    .map((c) => c.id);

  return {
    baseTrack,
    baseClipIds: kept.map((c) => c.id),
    baseGaps,
    overlayClipIds,
    totalDuration,
  };
}
