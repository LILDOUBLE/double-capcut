import type { Timeline, Track, Clip, TrackKind, Keyframe, Transition, TransitionType } from '@/types/timeline';
import { clipEffectiveDuration, clipEndTime, TRACK_COLORS, DEFAULT_VIDEO_COLOR, DEFAULT_AUDIO_COLOR } from '@/types/timeline';
import { generateId } from '@/lib/utils/ids';
import { easingFn } from '@/lib/editor/easing';
import type { Asset } from '@/types/project';

/* Linked clip helpers */

/** Get all linked clip IDs for a clip (empty array if none). */
export function getLinkedIds(clip: Clip | undefined): string[] {
  return clip?.linkedClipIds ?? [];
}

/** Check if a clip is linked to another clip. */
function isLinkedTo(clip: Clip, targetId: string): boolean {
  return clip.linkedClipIds?.includes(targetId) ?? false;
}

/** Add a link between two clips (bidirectional). Returns updated clips array. */
function addLink(clips: Clip[], clipIdA: string, clipIdB: string): Clip[] {
  return clips.map((c) => {
    if (c.id === clipIdA && !isLinkedTo(c, clipIdB)) {
      return { ...c, linkedClipIds: [...(c.linkedClipIds ?? []), clipIdB] };
    }
    if (c.id === clipIdB && !isLinkedTo(c, clipIdA)) {
      return { ...c, linkedClipIds: [...(c.linkedClipIds ?? []), clipIdA] };
    }
    return c;
  });
}

/** Remove a link between two clips (bidirectional). Returns updated clips array. */
function removeLink(clips: Clip[], clipIdA: string, clipIdB: string): Clip[] {
  return clips.map((c) => {
    if (c.id === clipIdA) {
      const filtered = (c.linkedClipIds ?? []).filter((id) => id !== clipIdB);
      return { ...c, linkedClipIds: filtered.length ? filtered : undefined };
    }
    if (c.id === clipIdB) {
      const filtered = (c.linkedClipIds ?? []).filter((id) => id !== clipIdA);
      return { ...c, linkedClipIds: filtered.length ? filtered : undefined };
    }
    return c;
  });
}

/* Duration */

export function calculateTimelineDuration(timeline: Timeline): number {
  let max = 0;
  for (const clip of timeline.clips) {
    const end = clipEndTime(clip);
    if (end > max) max = end;
  }
  return max;
}

function withDuration(timeline: Timeline): Timeline {
  return { ...timeline, duration: calculateTimelineDuration(timeline) };
}

/* Snapping */

export function snapToHalfSecond(time: number): number {
  return Math.round(time * 2) / 2;
}

/* Clip CRUD */

export function addClipToTrack(
  timeline: Timeline,
  trackId: string,
  asset: Asset,
  startTime: number,
): Timeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  const isVideoOnVideoTrack = asset.type === 'video' && track?.kind === 'video';

  const videoClipId = generateId();
  const audioClipId = generateId();

  const clip: Clip = {
    id: videoClipId,
    assetId: asset.id,
    trackId,
    name: asset.name,
    startTime: Math.max(0, startTime),
    duration: typeof asset.duration === 'number' && asset.duration > 0 ? asset.duration : 5,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    opacity: 1,
    volume: 1,
    flipH: false,
    flipV: false,
    keyframes: [],
    ...(isVideoOnVideoTrack ? { linkedClipIds: [audioClipId] } : {}),
  };

  if (!isVideoOnVideoTrack) {
    return withDuration({ ...timeline, clips: [...timeline.clips, clip] });
  }

  // Find first audio track or create one
  let tl = timeline;
  let audioTrack = tl.tracks.find((t) => t.kind === 'audio');
  if (!audioTrack) {
    tl = addTrack(tl, 'audio');
    audioTrack = tl.tracks.find((t) => t.kind === 'audio')!;
  }

  const audioClip: Clip = {
    id: audioClipId,
    assetId: asset.id,
    trackId: audioTrack.id,
    name: `${asset.name} (audio)`,
    startTime: Math.max(0, startTime),
    duration: asset.duration ?? 5,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    opacity: 1,
    volume: 1,
    flipH: false,
    flipV: false,
    keyframes: [],
    linkedClipIds: [videoClipId],
  };

  return withDuration({ ...tl, clips: [...tl.clips, clip, audioClip] });
}

/**
 * 剪映式落轨：把素材放到目标轨道；若与同轨已有片段重叠，先找其他
 * 无冲突的同类型已有轨道（自下而上），全都冲突才新建轨道避让。
 * 返回最终时间线与片段实际所在轨道 id。
 */
export function addClipToTrackAutoStack(
  timeline: Timeline,
  trackId: string,
  asset: Asset,
  startTime: number,
): { timeline: Timeline; trackId: string } {
  const placed = addClipToTrack(timeline, trackId, asset, Math.max(0, startTime));
  const before = new Set(timeline.clips.map((c) => c.id));
  const newIds = placed.clips.filter((c) => !before.has(c.id)).map((c) => c.id);
  // newIds[0] = 视频/主片段（addClipToTrack 先 append 它），联动音频自动跟随
  const resolved = stackClipsAboveConflicts(placed, newIds, newIds[0]);
  const finalTrackId = resolved.clips.find((c) => c.id === newIds[0])?.trackId ?? trackId;
  return { timeline: resolved, trackId: finalTrackId };
}

/**
 * 剪映式落位（拖入素材与移动已有片段共用）：对 movingClipIds 中每个片段：
 * ①若与所在轨道的非移动片段重叠 → 优先改放到其他无冲突的同类型轨道
 *   （自下而上），全都重叠才在当前轨上方逐层新建轨道避让；
 * ②锚点（anchorClipId）以当前落轨为第一候选；锚点的联动搭档（如配对音频）
 *   自下而上重新选轨——这样视频拖回 V1 时，音频也会跟着回到 A1（只要不冲突）。
 */
export function stackClipsAboveConflicts(
  timeline: Timeline,
  movingClipIds: string[],
  anchorClipId?: string,
  preferredTracks?: Map<string, string>,
): Timeline {
  const EPS = 0.001;
  const moving = new Set(movingClipIds);
  let tl = timeline;

  const anchor = anchorClipId && moving.has(anchorClipId) ? anchorClipId : movingClipIds[0];
  const anchorClip = tl.clips.find((c) => c.id === anchor);
  const partners = new Set(
    anchorClip?.linkedClipIds?.filter((lid) => moving.has(lid)) ?? [],
  );

  // 已落位（处理完）的移动片段视为障碍：多片段成组拖动时，
  // 后面的片段不能再和前面已安排的片段挤在同轨重叠；
  // 尚未处理的移动片段不算障碍（它们最终会离开原位）。
  const settled = new Set<string>();
  const conflictOn = (trackId: string, start: number, end: number): boolean =>
    tl.clips.some((c) => {
      if (c.trackId !== trackId) return false;
      if (moving.has(c.id) && !settled.has(c.id)) return false;
      const cEnd = c.startTime + (clipEffectiveDuration(c) || 0);
      return c.startTime < end - EPS && cEnd > start + EPS;
    });

  // 锚点先处理，搭档后处理（搭档的选轨要看锚点最终位置）
  const order = anchor ? [anchor, ...movingClipIds.filter((i) => i !== anchor)] : movingClipIds;

  for (const id of order) {
    const clip = tl.clips.find((c) => c.id === id);
    if (!clip) continue;
    const track = tl.tracks.find((t) => t.id === clip.trackId);
    if (!track) continue;
    const start = clip.startTime;
    const end = start + (clipEffectiveDuration(clip) || 0);
    const sameKindIds = tl.tracks.filter((t) => t.kind === track.kind).map((t) => t.id);

    // 候选顺序：撤销避让=避让前原轨优先；锚点=当前落轨优先→其余自下而上；
    // 联动搭档=自下而上（跟着回位）；其他移动片段=当前轨优先→其余
    const preferred = preferredTracks?.get(id);
    const candidates = preferred
      ? [preferred, ...sameKindIds.filter((tid) => tid !== preferred)]
      : partners.has(id)
        ? sameKindIds
        : [clip.trackId, ...sameKindIds.filter((tid) => tid !== clip.trackId)];

    let picked = candidates.find((tid) => !conflictOn(tid, start, end));
    if (!picked) {
      // 已有轨道全被占：从当前轨向上逐层新建，直到放得下
      let currentId = clip.trackId;
      for (let guard = 0; guard < 32; guard++) {
        const above = addTrackAbove(tl, currentId, track.kind);
        tl = above.timeline;
        currentId = above.trackId;
        if (!conflictOn(currentId, start, end)) break;
      }
      picked = currentId;
    }
    if (picked !== clip.trackId) {
      // 避让内核自己逐个安置移动组（含联动搭档），不需要 moveClip 的跟轨副作用
      tl = moveClip(tl, id, picked, clip.startTime, false);
    }
    settled.add(id);
  }

  // 落定后清理：片段挪走后遗留的空轨道自动删除（每类至少保留一条主轨）
  return pruneEmptyTracks(tl);
}

/**
 * 删除没有任何片段的轨道；视频/音频各自保留最后一条作为主轨
 * （与 removeTrack 的保底规则一致），锁定轨道不删。
 */
export function pruneEmptyTracks(timeline: Timeline): Timeline {
  let tl = timeline;
  for (const kind of ['video', 'audio'] as TrackKind[]) {
    let guard = 0;
    while (guard++ < 64) {
      const candidates = tl.tracks.filter(
        (t) =>
          t.kind === kind &&
          !t.locked &&
          tl.tracks.filter((x) => x.kind === kind).length > 1 &&
          !tl.clips.some((c) => c.trackId === t.id),
      );
      if (candidates.length === 0) break;
      tl = removeTrack(tl, candidates[candidates.length - 1].id);
    }
  }
  return tl;
}

/**
 * 9E 磁性轨道：把指定轨道上的片段整体向左收紧（消除空洞，首片段贴 0）。
 * 每条轨道独立按 startTime 排序后顺次紧贴。返回新 Timeline。
 */
export function compactTracks(timeline: Timeline, trackIds: string[]): Timeline {
  if (trackIds.length === 0) return timeline;
  const ids = new Set(trackIds);
  const clips = [...timeline.clips];
  for (const trackId of ids) {
    const onTrack = clips.filter((c) => c.trackId === trackId).sort((a, b) => a.startTime - b.startTime);
    let cursor = 0;
    for (const c of onTrack) {
      const eff = clipEffectiveDuration(c);
      if (c.startTime > cursor + 1e-6) c.startTime = cursor;
      cursor = Math.max(cursor, c.startTime + eff);
    }
  }
  return withDuration({ ...timeline, clips });
}
/**
 * 9E 磁性轨道：把 fromTime 之后指定轨道上的所有片段（含联动片段）整体左移 gap 秒，
 * 用于闭合一个空洞。不动空洞左侧/前段的片段。返回新 Timeline。
 */
export function closeTrackGapAfter(
  timeline: Timeline,
  trackId: string,
  fromTime: number,
  gap: number,
): Timeline {
  if (gap <= 1e-6) return timeline;
  const moved = new Map<string, number>(); // clipId -> delta
  for (const c of timeline.clips) {
    if (c.trackId !== trackId) continue;
    if (c.startTime < fromTime - 1e-6) continue;
    moved.set(c.id, gap);
  }
  if (moved.size === 0) return timeline;
  // 联动片段同步移动
  for (const c of timeline.clips) {
    for (const lid of c.linkedClipIds ?? []) {
      if (moved.has(c.id) && !moved.has(lid)) moved.set(lid, moved.get(c.id)!);
    }
  }
  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) =>
      moved.has(c.id)
        ? { ...c, startTime: Math.max(0, c.startTime - moved.get(c.id)!) }
        : c,
    ),
  });
}
export function removeClip(timeline: Timeline, clipId: string): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  const linkedIds = new Set(getLinkedIds(clip));
  linkedIds.add(clipId);
  return withDuration({
    ...timeline,
    clips: timeline.clips
      .filter((c) => !linkedIds.has(c.id))
      // Clean up dangling references in other clips that pointed to removed clips
      .map((c) => {
        if (!c.linkedClipIds) return c;
        const filtered = c.linkedClipIds.filter((id) => !linkedIds.has(id));
        return { ...c, linkedClipIds: filtered.length ? filtered : undefined };
      }),
  });
}

export function moveClip(
  timeline: Timeline,
  clipId: string,
  newTrackId: string,
  newStartTime: number,
  followLinkedTrackShift = true,
): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  const timeDelta = clip ? newStartTime - clip.startTime : 0;
  const linkedIds = new Set(getLinkedIds(clip));

  // 剪映式联动换轨：拖视频上下换轨时，联动音频跟随相同的轨道位移（不只是时间位移）
  const fromTrack = clip ? timeline.tracks.find((t) => t.id === clip.trackId) : undefined;
  const toTrack = timeline.tracks.find((t) => t.id === newTrackId);
  let rankDelta = 0;
  if (clip && fromTrack && toTrack && fromTrack.id !== toTrack.id && fromTrack.kind === toTrack.kind) {
    const group = timeline.tracks.filter((t) => t.kind === fromTrack.kind);
    rankDelta =
      group.findIndex((t) => t.id === toTrack.id) - group.findIndex((t) => t.id === fromTrack.id);
  }

  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === clipId) {
        return { ...c, trackId: newTrackId, startTime: Math.max(0, newStartTime) };
      }
      // Linked clips follow the move: time delta + rank-matched track shift
      if (linkedIds.has(c.id)) {
        let trackId = c.trackId;
        if (followLinkedTrackShift && rankDelta !== 0 && fromTrack) {
          const counterpartKind = fromTrack.kind === 'video' ? 'audio' : 'video';
          const group = timeline.tracks.filter((t) => t.kind === counterpartKind);
          const idx = group.findIndex((t) => t.id === c.trackId);
          if (idx >= 0) {
            // 视频组数组 index+1 = 视觉上移（V1 在数组首位=屏幕最下）；
            // 音频组数组 index+1 = 视觉下移（A1 在数组首位=屏幕最上，紧贴视频区）。
            // 视频向上离开主轨时，音频应向下远离视频区 —— 用同号位移即得视觉同向。
            const next = group[Math.max(0, Math.min(group.length - 1, idx + rankDelta))];
            if (next) trackId = next.id;
          }
        }
        return {
          ...c,
          trackId,
          startTime: Math.max(0, c.startTime + timeDelta),
        };
      }
      return c;
    }),
  });
}

export function trimClip(
  timeline: Timeline,
  clipId: string,
  trimStart: number,
  trimEnd: number,
  startTime?: number,
): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  const linkedIds = new Set(getLinkedIds(clip));
  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === clipId || linkedIds.has(c.id)) {
        return {
          ...c,
          trimStart: Math.max(0, trimStart),
          trimEnd: Math.max(0, trimEnd),
          ...(startTime !== undefined ? { startTime: Math.max(0, startTime) } : {}),
        };
      }
      return c;
    }),
  });
}

export function splitClip(
  timeline: Timeline,
  clipId: string,
  splitTime: number,
): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;

  const effDur = clipEffectiveDuration(clip);
  const rel = splitTime - clip.startTime;
  if (rel <= 0 || rel >= effDur) return timeline;

  const sourceSplitOffset = rel * clip.speed;
  const firstId = clip.id;
  const secondId = generateId();

  // Build ID map: old linked clip ID → new second-half ID
  const linkedClips = getLinkedIds(clip)
    .map((id) => timeline.clips.find((c) => c.id === id))
    .filter((c): c is Clip => !!c);
  const linkedIdMap = new Map<string, string>(); // oldId → newSecondId
  for (const lc of linkedClips) {
    linkedIdMap.set(lc.id, generateId());
  }

  // Build new linkedClipIds for the first and second halves of the main clip
  const firstLinkedIds = linkedClips.map((lc) => lc.id);
  const secondLinkedIds = linkedClips.map((lc) => linkedIdMap.get(lc.id)!);

  const first: Clip = {
    ...clip,
    trimEnd: clip.trimEnd + (clip.duration - clip.trimStart - clip.trimEnd - sourceSplitOffset),
    keyframes: clip.keyframes.filter((kf) => kf.time < sourceSplitOffset),
    linkedClipIds: firstLinkedIds.length ? firstLinkedIds : undefined,
  };

  const second: Clip = {
    ...clip,
    id: secondId,
    startTime: splitTime,
    trimStart: clip.trimStart + sourceSplitOffset,
    keyframes: clip.keyframes
      .filter((kf) => kf.time >= sourceSplitOffset)
      .map((kf) => ({ ...kf, time: kf.time - sourceSplitOffset })),
    linkedClipIds: secondLinkedIds.length ? secondLinkedIds : undefined,
  };

  let result: Timeline = {
    ...timeline,
    clips: timeline.clips.flatMap((c) => (c.id === clipId ? [first, second] : [c])),
  };

  // Split each linked clip too
  for (const linked of linkedClips) {
    const newSecondId = linkedIdMap.get(linked.id)!;
    const linkedSourceSplitOffset = rel * linked.speed;

    // Rebuild this linked clip's linkedClipIds: replace main clip's old ID with first/second
    const otherLinks = (linked.linkedClipIds ?? []).filter((id) => id !== clipId);
    const linkedFirstLinks = [firstId, ...otherLinks.map((id) => linkedIdMap.has(id) ? id : id)];
    const linkedSecondLinks = [secondId, ...otherLinks.map((id) => linkedIdMap.get(id) ?? id)];

    const linkedFirst: Clip = {
      ...linked,
      trimEnd: linked.trimEnd + (linked.duration - linked.trimStart - linked.trimEnd - linkedSourceSplitOffset),
      keyframes: linked.keyframes.filter((kf) => kf.time < linkedSourceSplitOffset),
      linkedClipIds: linkedFirstLinks,
    };
    const linkedSecond: Clip = {
      ...linked,
      id: newSecondId,
      startTime: splitTime,
      trimStart: linked.trimStart + linkedSourceSplitOffset,
      keyframes: linked.keyframes
        .filter((kf) => kf.time >= linkedSourceSplitOffset)
        .map((kf) => ({ ...kf, time: kf.time - linkedSourceSplitOffset })),
      linkedClipIds: linkedSecondLinks,
    };
    result = {
      ...result,
      clips: result.clips.flatMap((c) => (c.id === linked.id ? [linkedFirst, linkedSecond] : [c])),
    };
  }

  return withDuration(result);
}

export function splitAllTracks(timeline: Timeline, splitTime: number): Timeline {
  const lockedTrackIds = new Set(
    timeline.tracks.filter((t) => t.locked).map((t) => t.id),
  );
  let result = timeline;
  for (const clip of timeline.clips) {
    if (lockedTrackIds.has(clip.trackId)) continue;
    const effDur = clipEffectiveDuration(clip);
    const rel = splitTime - clip.startTime;
    if (rel > 0 && rel < effDur) {
      result = splitClip(result, clip.id, splitTime);
    }
  }
  return result;
}

export function duplicateClip(
  timeline: Timeline,
  clipId: string,
  newStartTime: number,
): { timeline: Timeline; newClipId: string | null } {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return { timeline, newClipId: null };

  const copy: Clip = {
    ...clip,
    id: generateId(),
    startTime: Math.max(0, newStartTime),
  };
  return {
    timeline: withDuration({ ...timeline, clips: [...timeline.clips, copy] }),
    newClipId: copy.id,
  };
}

export function duplicateClips(
  timeline: Timeline,
  clipIds: string[],
  draggedClipId?: string,
): { timeline: Timeline; newClipIds: string[]; draggedCopyId: string | null } {
  const uniqueIds = [...new Set(clipIds)];
  const clipsToCopy = uniqueIds
    .map((id) => timeline.clips.find((c) => c.id === id))
    .filter((clip): clip is Clip => !!clip);

  if (clipsToCopy.length === 0) {
    return { timeline, newClipIds: [], draggedCopyId: null };
  }

  const idMap = new Map<string, string>();
  for (const clip of clipsToCopy) {
    idMap.set(clip.id, generateId());
  }

  const copies = clipsToCopy.map((clip) => ({
    ...clip,
    id: idMap.get(clip.id)!,
    linkedClipIds: clip.linkedClipIds
      ?.map((id) => idMap.get(id))
      .filter((id): id is string => !!id) ?? undefined,
  })).map((clip) => ({
    ...clip,
    linkedClipIds: clip.linkedClipIds?.length ? clip.linkedClipIds : undefined,
  }));

  return {
    timeline: withDuration({ ...timeline, clips: [...timeline.clips, ...copies] }),
    newClipIds: copies.map((clip) => clip.id),
    draggedCopyId: draggedClipId ? idMap.get(draggedClipId) ?? null : null,
  };
}

/* Track CRUD */

function nextTrackName(tracks: Track[], kind: TrackKind): string {
  const prefix = kind === 'video' ? 'V' : 'A';
  const existing = tracks
    .filter((t) => t.kind === kind)
    .map((t) => {
      const m = t.name.match(/^[VA](\d+)$/);
      return m ? parseInt(m[1], 10) : 0;
    });
  const next = Math.max(0, ...existing) + 1;
  return `${prefix}${next}`;
}

function nextTrackColor(_tracks: Track[], kind: TrackKind): string {
  return kind === 'video' ? DEFAULT_VIDEO_COLOR : DEFAULT_AUDIO_COLOR;
}

export function addTrack(timeline: Timeline, kind: TrackKind, color?: string): Timeline {
  const track: Track = {
    id: generateId(),
    name: nextTrackName(timeline.tracks, kind),
    kind,
    color: color ?? nextTrackColor(timeline.tracks, kind),
    muted: false,
    solo: false,
    locked: false,
    visible: true,
    volume: 1,
  };

  const videoTracks = timeline.tracks.filter((t) => t.kind === 'video');
  const audioTracks = timeline.tracks.filter((t) => t.kind === 'audio');

  const newTracks =
    kind === 'video'
      ? [...videoTracks, track, ...audioTracks]
      : [...videoTracks, ...audioTracks, track];

  return { ...timeline, tracks: newTracks };
}

/**
 * Insert a new track directly "above" a target track in the timeline's visual stacking.
 * Video tracks render reversed, so "above" = inserted immediately AFTER the target in the
 * tracks array. Returns the updated timeline and the new track id. If the target is unknown,
 * falls back to appending via addTrack.
 */
export function addTrackAbove(
  timeline: Timeline,
  targetTrackId: string,
  kind: TrackKind,
): { timeline: Timeline; trackId: string } {
  const targetIndex = timeline.tracks.findIndex((t) => t.id === targetTrackId);

  if (targetIndex < 0) {
    const appended = addTrack(timeline, kind);
    const originalIds = new Set(timeline.tracks.map((t) => t.id));
    const added = appended.tracks.find((t) => !originalIds.has(t.id))!;
    return { timeline: appended, trackId: added.id };
  }

  const track: Track = {
    id: generateId(),
    name: nextTrackName(timeline.tracks, kind),
    kind,
    color: nextTrackColor(timeline.tracks, kind),
    muted: false,
    solo: false,
    locked: false,
    visible: true,
    volume: 1,
  };

  const nextTracks = [...timeline.tracks];
  nextTracks.splice(targetIndex + 1, 0, track);
  return { timeline: { ...timeline, tracks: nextTracks }, trackId: track.id };
}

/* ------------------------------------------------------------------
   JianYing-style edge trims (剪映「入点删除」「出点删除」)
   ------------------------------------------------------------------ */

/**
 * 剪映式边缘删除：
 * side='in'  → 删掉片段从自身起点到 time 的左侧部分，剩余及后方片段整体左移闭合空隙；
 * side='out' → 删掉 time 到片段末尾的右侧部分，同轨右侧片段左移闭合空隙。
 * clipIds 为空时对 time 处所有跨线片段生效；联动配对片段在各自轨道同步删。
 */
export function trimEdgeAtTime(
  timeline: Timeline,
  time: number,
  side: 'in' | 'out',
  clipIds?: string[],
): Timeline {
  const EPS = 1e-6;
  const effEnd = (c: Clip) => c.startTime + clipEffectiveDuration(c);
  const want = clipIds && clipIds.length > 0 ? new Set(clipIds) : null;

  let tl = timeline;
  // 目标：跨线的片段（限定选择时只取选中的）
  const seed = new Set(
    tl.clips.filter((c) => c.startTime < time - EPS && effEnd(c) > time + EPS && (!want || want.has(c.id))).map((c) => c.id),
  );
  if (seed.size === 0) return tl;
  // 扩展到联动搭档（搭档也跨线才动它）
  for (const c of [...tl.clips]) {
    if (!seed.has(c.id)) continue;
    for (const lid of getLinkedIds(c)) {
      const p = tl.clips.find((x) => x.id === lid);
      if (p && p.startTime < time - EPS && effEnd(p) > time + EPS) seed.add(lid);
    }
  }

  const targets = tl.clips.filter((c) => seed.has(c.id));
  // 每轨只处理最左一个目标，避免 gap 叠加
  const perTrack = new Map<string, Clip>();
  for (const c of targets) {
    const cur = perTrack.get(c.trackId);
    if (!cur || c.startTime < cur.startTime) perTrack.set(c.trackId, c);
  }

  for (const t of perTrack.values()) {
    const oldEnd = effEnd(t);
    if (side === 'in') {
      const gap = time - t.startTime;
      if (gap <= EPS) continue;
      tl = {
        ...tl,
        clips: tl.clips.map((x) => {
          if (x.id === t.id) {
            return { ...x, startTime: Math.max(0, x.startTime - gap), trimStart: x.trimStart + gap * x.speed };
          }
          if (x.trackId === t.trackId && x.startTime > t.startTime + EPS) {
            return { ...x, startTime: Math.max(0, x.startTime - gap) };
          }
          return x;
        }),
      };
    } else {
      const gap = oldEnd - time;
      if (gap <= EPS) continue;
      tl = {
        ...tl,
        clips: tl.clips.map((x) => {
          if (x.id === t.id) {
            return { ...x, trimEnd: x.trimEnd + gap * x.speed };
          }
          if (x.trackId === t.trackId && x.startTime >= oldEnd - EPS) {
            return { ...x, startTime: Math.max(0, x.startTime - gap) };
          }
          return x;
        }),
      };
    }
  }

  return withDuration(tl);
}

export function removeTrack(timeline: Timeline, trackId: string): Timeline {
  const track = timeline.tracks.find((t) => t.id === trackId);
  if (!track) return timeline;

  // Protect the last track of its kind from accidental removal when it is empty.
  // If the track has clips on it, allow removal even if it is the last of its kind.
  const sameKindCount = timeline.tracks.filter((t) => t.kind === track.kind).length;
  const trackHasClips = timeline.clips.some((c) => c.trackId === trackId);
  if (sameKindCount <= 1 && !trackHasClips) return timeline;

  return withDuration({
    ...timeline,
    tracks: timeline.tracks.filter((t) => t.id !== trackId),
    clips: timeline.clips.filter((c) => c.trackId !== trackId),
  });
}

export function updateTrack(
  timeline: Timeline,
  trackId: string,
  updates: Partial<Pick<Track, 'muted' | 'solo' | 'locked' | 'visible' | 'volume' | 'name' | 'color' | 'ducking' | 'isDuckTarget'>>,
): Timeline {
  return {
    ...timeline,
    tracks: timeline.tracks.map((t) =>
      t.id === trackId ? { ...t, ...updates } : t,
    ),
  };
}

/* Helpers */

export function clipsOnTrack(timeline: Timeline, trackId: string): Clip[] {
  return timeline.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.startTime - b.startTime);
}

export function clipAtTime(timeline: Timeline, trackId: string, time: number): Clip | undefined {
  return timeline.clips.find(
    (c) => c.trackId === trackId && c.startTime <= time && clipEndTime(c) > time,
  );
}

export function createDefaultTimeline(name: string): Timeline {
  return {
    id: generateId(),
    name,
    tracks: [
      { id: generateId(), name: 'V1', kind: 'video', color: DEFAULT_VIDEO_COLOR, muted: false, solo: false, locked: false, visible: true, volume: 1 },
      { id: generateId(), name: 'V2', kind: 'video', color: DEFAULT_VIDEO_COLOR, muted: false, solo: false, locked: false, visible: true, volume: 1 },
      { id: generateId(), name: 'A1', kind: 'audio', color: DEFAULT_AUDIO_COLOR, muted: false, solo: false, locked: false, visible: true, volume: 1 },
      { id: generateId(), name: 'A2', kind: 'audio', color: DEFAULT_AUDIO_COLOR, muted: false, solo: false, locked: false, visible: true, volume: 1 },
    ],
    clips: [],
    duration: 0,
    transitions: [],
    markers: [],
  };
}

/* ------------------------------------------------------------------
   Advanced Editing Operations
   ------------------------------------------------------------------ */

const MIN_CLIP_DURATION = 0.1;

export function rippleTrim(
  timeline: Timeline,
  clipId: string,
  edge: 'left' | 'right',
  delta: number,
): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;

  const effDur = clipEffectiveDuration(clip);
  let actualDelta = delta;

  if (edge === 'right') {
    const maxTrimInward = -(effDur - MIN_CLIP_DURATION);
    const maxExtendOutward = clip.trimEnd;
    actualDelta = Math.max(maxTrimInward, Math.min(maxExtendOutward, delta));
  } else {
    const maxTrimInward = effDur - MIN_CLIP_DURATION;
    const maxExtendOutward = -clip.trimStart;
    actualDelta = Math.max(maxExtendOutward, Math.min(maxTrimInward, delta));
  }

  if (actualDelta === 0) return timeline;

  const trackClips = clipsOnTrack(timeline, clip.trackId);
  const clipIndex = trackClips.findIndex((c) => c.id === clipId);

  const subsequentIds = new Set(
    trackClips.slice(clipIndex + 1).map((c) => c.id),
  );

  const rippleAmount = edge === 'right' ? actualDelta : -actualDelta;

  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === clipId) {
        if (edge === 'right') {
          return { ...c, trimEnd: Math.max(0, c.trimEnd - actualDelta) };
        } else {
          return {
            ...c,
            trimStart: Math.max(0, c.trimStart + actualDelta),
          };
        }
      }
      if (subsequentIds.has(c.id)) {
        return { ...c, startTime: Math.max(0, c.startTime + rippleAmount) };
      }
      return c;
    }),
  });
}

export function rollTrim(
  timeline: Timeline,
  leftClipId: string,
  rightClipId: string,
  delta: number,
): Timeline {
  const left = timeline.clips.find((c) => c.id === leftClipId);
  const right = timeline.clips.find((c) => c.id === rightClipId);
  if (!left || !right) return timeline;

  const leftEff = clipEffectiveDuration(left);
  const rightEff = clipEffectiveDuration(right);

  const maxRight = Math.min(rightEff - MIN_CLIP_DURATION, left.trimEnd);
  const maxLeft = Math.min(leftEff - MIN_CLIP_DURATION, right.trimStart);
  const clamped = Math.max(-maxLeft, Math.min(maxRight, delta));

  if (clamped === 0) return timeline;

  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === leftClipId) {
        return { ...c, trimEnd: Math.max(0, c.trimEnd - clamped) };
      }
      if (c.id === rightClipId) {
        return {
          ...c,
          trimStart: Math.max(0, c.trimStart + clamped),
          startTime: Math.max(0, c.startTime + clamped),
        };
      }
      return c;
    }),
  });
}

export function slipClip(timeline: Timeline, clipId: string, delta: number): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;

  const maxRight = clip.trimEnd;
  const maxLeft = clip.trimStart;
  const clamped = Math.max(-maxLeft, Math.min(maxRight, delta));

  if (clamped === 0) return timeline;

  return {
    ...timeline,
    clips: timeline.clips.map((c) =>
      c.id === clipId
        ? { ...c, trimStart: c.trimStart + clamped, trimEnd: c.trimEnd - clamped }
        : c,
    ),
  };
}

export function slideClip(timeline: Timeline, clipId: string, delta: number): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;

  const trackClips = clipsOnTrack(timeline, clip.trackId);
  const idx = trackClips.findIndex((c) => c.id === clipId);

  const leftNeighbor = idx > 0 ? trackClips[idx - 1] : null;
  const rightNeighbor = idx < trackClips.length - 1 ? trackClips[idx + 1] : null;

  if (!leftNeighbor || !rightNeighbor) return timeline;

  const rightEff = clipEffectiveDuration(rightNeighbor);
  const leftEff = clipEffectiveDuration(leftNeighbor);
  // Slide right: left neighbor absorbs (trimEnd decreases), right neighbor gets trimmed more (trimStart increases)
  const maxRight = Math.min(leftNeighbor.trimEnd, rightEff - MIN_CLIP_DURATION);
  // Slide left: right neighbor absorbs (trimStart decreases), left neighbor gets trimmed more (trimEnd increases)
  const maxLeft = Math.min(rightNeighbor.trimStart, leftEff - MIN_CLIP_DURATION);
  const clamped = Math.max(-maxLeft, Math.min(maxRight, delta));

  if (clamped === 0) return timeline;

  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === clipId) {
        return { ...c, startTime: c.startTime + clamped };
      }
      if (leftNeighbor && c.id === leftNeighbor.id) {
        return { ...c, trimEnd: Math.max(0, c.trimEnd - clamped) };
      }
      if (rightNeighbor && c.id === rightNeighbor.id) {
        return {
          ...c,
          trimStart: Math.max(0, c.trimStart + clamped),
          startTime: Math.max(0, c.startTime + clamped),
        };
      }
      return c;
    }),
  });
}

export function trackSelectForward(timeline: Timeline, clipId: string): Set<string> {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return new Set();

  const trackClips = clipsOnTrack(timeline, clip.trackId);
  const ids = new Set<string>();
  for (const c of trackClips) {
    if (c.startTime >= clip.startTime) ids.add(c.id);
  }
  return ids;
}

/* ------------------------------------------------------------------
   Keyframe & Transition Operations
   ------------------------------------------------------------------ */

export function interpolateProperty(
  clip: Clip,
  property: 'opacity' | 'volume',
  clipTime: number,
): number;
export function interpolateProperty(
  clip: Clip,
  property: 'posX' | 'posY' | 'scale' | 'rotation' | 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'maskFeather',
  clipTime: number,
  base: number,
): number;
export function interpolateProperty(
  clip: Clip,
  property: Keyframe['property'],
  clipTime: number,
  base?: number,
): number {
  const kfs = clip.keyframes
    .filter((k) => k.property === property)
    .sort((a, b) => a.time - b.time);

  if (kfs.length === 0) return base ?? ((clip as unknown as Record<string, number>)[property] ?? 0);
  if (kfs.length === 1) return kfs[0].value;
  if (clipTime <= kfs[0].time) return kfs[0].value;
  if (clipTime >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value;

  // Find surrounding keyframes
  for (let i = 0; i < kfs.length - 1; i++) {
    if (clipTime >= kfs[i].time && clipTime <= kfs[i + 1].time) {
      const t = (clipTime - kfs[i].time) / (kfs[i + 1].time - kfs[i].time);
      // 剪映语义：easing 挂在"到达下一关键帧"这一段上
      const eased = easingFn(kfs[i + 1].easing)(t);
      return kfs[i].value + eased * (kfs[i + 1].value - kfs[i].value);
    }
  }
  return kfs[kfs.length - 1].value;
}

/**
 * 剪映式淡入淡出包络：按片段可见窗口的相对时间返回 0–1 的乘数。
 * fadeIn 作用于 [0, fadeIn]，fadeOut 作用于 [dur - fadeOut, dur]；
 * 两者取最小值以兼容极短片段。无淡化时返回 1。
 */
export function fadeEnvelope(clip: Clip, clipTime: number): number {
  const fadeIn = Math.max(0, clip.fadeIn ?? 0);
  const fadeOut = Math.max(0, clip.fadeOut ?? 0);
  if (fadeIn <= 0 && fadeOut <= 0) return 1;
  const dur = Math.max(0.001, (clip.duration - clip.trimStart - clip.trimEnd) / (clip.speed || 1));
  let env = 1;
  if (fadeIn > 0) env = Math.min(env, Math.max(0, Math.min(1, clipTime / fadeIn)));
  if (fadeOut > 0) env = Math.min(env, Math.max(0, Math.min(1, (dur - clipTime) / fadeOut)));
  return env;
}

/** 更新片段淡入/淡出时长（clamp 到 [0, 可见时长]） */
export function setClipFade(timeline: Timeline, clipId: string, side: 'in' | 'out', seconds: number): Timeline {
  return {
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id !== clipId) return c;
      const dur = Math.max(0, clipEffectiveDuration(c));
      const v = Math.max(0, Math.min(dur, seconds));
      if (side === 'in') return { ...c, fadeIn: v };
      return { ...c, fadeOut: v };
    }),
  };
}

export function addKeyframe(timeline: Timeline, clipId: string, keyframe: Keyframe): Timeline {
  return {
    ...timeline,
    clips: timeline.clips.map((c) =>
      c.id === clipId
        ? { ...c, keyframes: [...c.keyframes, keyframe].sort((a, b) => a.time - b.time) }
        : c,
    ),
  };
}

export function removeKeyframe(timeline: Timeline, clipId: string, keyframeIndex: number): Timeline {
  return {
    ...timeline,
    clips: timeline.clips.map((c) =>
      c.id === clipId
        ? { ...c, keyframes: c.keyframes.filter((_, i) => i !== keyframeIndex) }
        : c,
    ),
  };
}

/** 设置某关键帧的缓动曲线（到达该关键帧这一段生效；null=线性）。 */
export function setKeyframeEasing(timeline: Timeline, clipId: string, keyframeIndex: number, easing: string | null): Timeline {
  return {
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id !== clipId) return c;
      const kfs = [...c.keyframes];
      if (!kfs[keyframeIndex]) return c;
      kfs[keyframeIndex] = { ...kfs[keyframeIndex], easing: easing ?? undefined };
      return { ...c, keyframes: kfs };
    }),
  };
}

export function moveKeyframe(
  timeline: Timeline,
  clipId: string,
  keyframeIndex: number,
  newTime: number,
): Timeline {
  return {
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id !== clipId) return c;
      const kfs = c.keyframes.map((kf, i) =>
        i === keyframeIndex ? { ...kf, time: Math.max(0, newTime) } : kf,
      );
      return { ...c, keyframes: kfs.sort((a, b) => a.time - b.time) };
    }),
  };
}

export function addTransition(timeline: Timeline, transition: Transition): Timeline {
  if (transition.type === 'dissolve' && transition.clipBId) {
    const clipA = timeline.clips.find((c) => c.id === transition.clipAId);
    const clipB = timeline.clips.find((c) => c.id === transition.clipBId);
    if (!clipA || !clipB) return timeline;

    // Available handle: outgoing material from A (trimEnd), incoming material from B (trimStart)
    const available = Math.min(clipA.trimEnd, clipB.trimStart);
    if (available <= 0) return timeline;

    const clampedDuration = Math.min(transition.duration, available);
    // Shift clipB left by the transition duration so the clips overlap
    return withDuration({
      ...timeline,
      clips: timeline.clips.map((c) =>
        c.id === transition.clipBId
          ? { ...c, startTime: c.startTime - clampedDuration }
          : c,
      ),
      transitions: [...(timeline.transitions ?? []), { ...transition, duration: clampedDuration }],
    });
  }

  // Fade transitions have no handle requirement
  return {
    ...timeline,
    transitions: [...(timeline.transitions ?? []), transition],
  };
}

export function removeTransition(timeline: Timeline, transitionId: string): Timeline {
  const target = (timeline.transitions ?? []).find((t) => t.id === transitionId);
  if (!target) return timeline;
  // 旧式单边淡化（fadeToBlack/fadeFromBlack）不占重叠区，直接删除即可
  const legacyFade = target.type === 'fadeToBlack' || target.type === 'fadeFromBlack';
  const clipB = target.clipBId ? timeline.clips.find((c) => c.id === target.clipBId) : undefined;
  const clipA = target.clipAId ? timeline.clips.find((c) => c.id === target.clipAId) : undefined;
  let clips = timeline.clips;
  // 剪映真模型：转场不移动片段 → 删除也不移动任何片段。
  // 但旧版"涟漪存档"里 B（及其后内容）被左移过（clipEnd(A) 明显越过 B 起点），
  // 这种才需要整体右移回原位，否则老项目删转场会留永久重叠。
  const legacyRippled =
    !legacyFade && clipA && clipB && clipEndTime(clipA) - clipB.startTime > 0.001;
  if (legacyRippled && clipB && target.duration > 0) {
    const junction = clipB.startTime;
    clips = clips.map((c) =>
      c.startTime >= junction - 0.001 ? { ...c, startTime: c.startTime + target.duration } : c,
    );
    const movedB = clips.find((c) => c.id === clipB.id)!;
    const linked = new Set(getLinkedIds(movedB));
    const audioTrackIds = new Set(timeline.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
    clips = clips.map((c) =>
      linked.has(c.id) && audioTrackIds.has(c.trackId) && Math.abs(c.startTime - movedB.startTime) > 0.01
        ? { ...c, startTime: movedB.startTime }
        : c,
    );
  }
  return withDuration({
    ...timeline,
    clips,
    transitions: (timeline.transitions ?? []).filter((t) => t.id !== transitionId),
  });
}

/**
 * 涟漪前置处理：把跨越 splitTime 的片段（典型场景=铺满全片的 BGM/长音频）
 * 在该点切成两半，这样"交界之后的内容整体移动"不会漏掉后半段音频
 * （否则后半段音频留在原地 = 音画永久错位）。
 */
function splitStraddlersAt(timeline: Timeline, splitTime: number): Timeline {
  const straddlers = timeline.clips.filter((c) => {
    const end = c.startTime + clipEffectiveDuration(c);
    return c.startTime < splitTime - 0.001 && end > splitTime + 0.001;
  });
  if (straddlers.length === 0) return timeline;
  let clips = timeline.clips;
  for (const clip of straddlers) {
    const rel = splitTime - clip.startTime;
    const sourceOffset = rel * clip.speed;
    const first: Clip = {
      ...clip,
      trimEnd: clip.trimEnd + (clip.duration - clip.trimStart - clip.trimEnd - sourceOffset),
      keyframes: clip.keyframes.filter((kf) => kf.time < sourceOffset),
    };
    const second: Clip = {
      ...clip,
      id: generateId(),
      startTime: splitTime,
      trimStart: clip.trimStart + sourceOffset,
      keyframes: clip.keyframes
        .filter((kf) => kf.time >= sourceOffset)
        .map((kf) => ({ ...kf, time: kf.time - sourceOffset })),
    };
    clips = clips.flatMap((c) => (c.id === clip.id ? [first, second] : [c]));
  }
  return { ...timeline, clips };
}

/**
 * 剪映式"添加转场"入口：在同轨道紧邻（间隙 ≤0.01s）的两个视频片段之间加溶解。
 * 剪映语义：**不要求两侧有裁剩的手柄素材，也不移动任何片段** —— 转场窗口
 * 骑在交界上，吃掉 A 的尾部与 B 的头部的"可见时间"做效果渲染。
 * 时长上限 = min(双方可见时长) / 2（剪映官方规则）。不移动任何片段、总时长不变。
 * 成功返回 { timeline, transitionId }；条件不满足返回 null（不改动时间线）。
 */
export function applyDissolveBetween(
  timeline: Timeline,
  clipAId: string,
  clipBId: string,
  duration = 0.5,
  id: string,
  type: TransitionType = 'dissolve',
): { timeline: Timeline; transitionId: string } | null {
  const clipA = timeline.clips.find((c) => c.id === clipAId);
  const clipB = timeline.clips.find((c) => c.id === clipBId);
  if (!clipA || !clipB || clipA.trackId !== clipB.trackId) return null;
  // 剪映语义：转场只能加在紧邻的两个片段之间（有间隙或已重叠都不行）
  if (Math.abs(clipEndTime(clipA) - clipB.startTime) > 0.01) return null;
  // 同一对片段之间不能有两个转场
  if ((timeline.transitions ?? []).some((t) => t.clipAId === clipAId && t.clipBId === clipBId)) return null;

  const visA = clipEffectiveDuration(clipA);
  const visB = clipEffectiveDuration(clipB);
  // 剪映官方规则：转场最长 = 相邻两片段中较短者显示时长的一半
  const maxDur = Math.min(visA, visB) / 2;
  const dur = Math.min(Math.max(0.1, duration), maxDur);
  if (dur <= 0) return null;

  // 剪映真模型（pycapcut 实证）：添加转场不移动任何片段、总时长不变。
  // 转场是"骑在交界上"的窗口 [J-dur/2, J+dur/2]，吃 A 尾 / B 头做效果渲染。
  return {
    timeline: {
      ...timeline,
      transitions: [
        ...(timeline.transitions ?? []),
        { id, type, duration: dur, clipAId, clipBId },
      ],
    },
    transitionId: id,
  };
}

/**
 * 解析"转场焦点交界"（剪映式）：
 * - 先剔除联动音频（点选视频会连带选中它的音频，那只是"一个片段"）
 * - 选中 2 个画面片段：二者构成交界（要求同轨、紧邻）
 * - 选中 1 个片段：剪映"添加到轨道"规则 —— 播放头在片段前半段=片段头部交界，
 *   后半段=片段尾部交界；该侧无紧邻片段时回退另一侧
 * - 无选区：所有视频轨上离播放头最近的紧邻交界
 * 返回 null 表示没有可用交界（不执行操作）。
 */
export function resolveTransitionJunction(
  timeline: Timeline,
  selectedClipIds: Set<string>,
  currentTime: number,
): { clipAId: string; clipBId: string } | null {
  const byStart = (a: Clip, b: Clip) => a.startTime - b.startTime;
  const audioTrackIds = new Set(timeline.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));

  // 联动音频剔除：点选视频=选中{视频+联动音频}，转场焦点应是那个视频
  const pickedAll = timeline.clips.filter((c) => selectedClipIds.has(c.id));
  const pickedVisual = pickedAll.filter((c) => !audioTrackIds.has(c.trackId));
  const picked = pickedVisual.length > 0 ? pickedVisual.sort(byStart) : pickedAll.sort(byStart);

  if (picked.length === 2) {
    if (picked[0].trackId === picked[1].trackId
      && Math.abs(clipEndTime(picked[0]) - picked[1].startTime) <= 0.01) {
      return { clipAId: picked[0].id, clipBId: picked[1].id };
    }
    return null;
  }
  if (picked.length === 1) {
    const clip = picked[0];
    const same = timeline.clips.filter((c) => c.trackId === clip.trackId).sort(byStart);
    const idx = same.findIndex((c) => c.id === clip.id);
    const adjacent = (a: Clip | undefined, b: Clip | undefined): boolean =>
      !!a && !!b && Math.abs(clipEndTime(a) - b.startTime) <= 0.01;
    const prev = idx > 0 ? same[idx - 1] : undefined;
    const next = idx >= 0 && idx < same.length - 1 ? same[idx + 1] : undefined;
    // 剪映规则：播放头在片段前半=头部交界（prev,clip）；后半=尾部交界（clip,next）
    const effDur = clipEffectiveDuration(clip);
    const rel = Math.max(0, Math.min(effDur, currentTime - clip.startTime));
    const preferNext = rel >= effDur / 2;
    if (preferNext && adjacent(clip, next)) return { clipAId: clip.id, clipBId: next!.id };
    if (!preferNext && adjacent(prev, clip)) return { clipAId: prev!.id, clipBId: clip.id };
    if (adjacent(clip, next)) return { clipAId: clip.id, clipBId: next!.id };
    if (adjacent(prev, clip)) return { clipAId: prev!.id, clipBId: clip.id };
    return null;
  }
  // 无选区：所有视频轨的紧邻交界中离播放头最近的一对
  let best: { a: Clip; b: Clip } | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const track of timeline.tracks.filter((t) => t.kind === 'video')) {
    const same = timeline.clips.filter((c) => c.trackId === track.id).sort(byStart);
    for (let i = 0; i < same.length - 1; i++) {
      if (Math.abs(clipEndTime(same[i]) - same[i + 1].startTime) > 0.01) continue;
      const mid = (clipEndTime(same[i]) + same[i + 1].startTime) / 2;
      const dist = Math.abs(mid - currentTime);
      if (dist < bestDist) { bestDist = dist; best = { a: same[i], b: same[i + 1] }; }
    }
  }
  return best ? { clipAId: best.a.id, clipBId: best.b.id } : null;
}

/** 修改转场时长：新模型只改属性（片段不动，上限=较短可见时长一半）；
 * 旧"涟漪存档"保持旧语义（时长变化=交界后内容整体移动）。
 */
export function setTransitionDuration(
  timeline: Timeline,
  transitionId: string,
  newDuration: number,
): Timeline {
  const target = (timeline.transitions ?? []).find((t) => t.id === transitionId);
  if (!target || !target.clipBId) return updateTransition(timeline, transitionId, { duration: Math.max(0.1, newDuration) });
  const clipB = timeline.clips.find((c) => c.id === target.clipBId);
  const clipA = timeline.clips.find((c) => c.id === target.clipAId);
  if (!clipB || !clipA) return timeline;
  const legacyRippled = clipEndTime(clipA) - clipB.startTime > 0.001;
  if (legacyRippled) {
    // 旧"涟漪存档"：保持旧的时长=移动 B 语义，改动最小
    const delta = newDuration - target.duration;
    const junction = clipB.startTime;
    const base = Math.abs(delta) <= 0.0005 ? timeline : splitStraddlersAt(timeline, junction);
    const moved = Math.abs(delta) <= 0.0005 ? base.clips : base.clips.map((c) =>
      c.startTime >= junction - 0.001 ? { ...c, startTime: Math.max(0, c.startTime - delta) } : c,
    );
    return withDuration({
      ...base,
      clips: moved,
      transitions: (timeline.transitions ?? []).map((t) =>
        t.id === transitionId ? { ...t, duration: newDuration } : t,
      ),
    });
  }
  // 剪映真模型：改时长不移动任何片段，只按"较短片段可见时长一半"封顶
  const maxDur = Math.min(clipEffectiveDuration(clipA), clipEffectiveDuration(clipB)) / 2;
  const dur = Math.max(0.1, Math.min(newDuration, maxDur));
  return updateTransition(timeline, transitionId, { duration: dur });
}

/** 修改转场效果类型（时长与布局不变，只换效果）。 */
export function setTransitionType(
  timeline: Timeline,
  transitionId: string,
  type: TransitionType,
): Timeline {
  return updateTransition(timeline, transitionId, { type });
}

/**
 * 「应用到全部」：把源转场的 type+duration 复制到其他所有"干净"的相邻视频交界
 * （同轨道、紧邻、无现有转场），逐处套用同款同长转场。
 * 时长按每处两侧可见时长的 40% 再钳制一次。
 */
export function applyTransitionToAll(
  timeline: Timeline,
  sourceTransitionId: string,
  makeId: () => string,
): Timeline {
  const src = (timeline.transitions ?? []).find((t) => t.id === sourceTransitionId);
  if (!src || !src.clipBId) return timeline;
  let current = timeline;
  for (;;) {
    const tl: Timeline = current;
    const busy = new Set<string>();
    for (const t of (tl.transitions ?? [])) {
      if (t.clipBId) busy.add(`${t.clipAId}:${t.clipBId}`);
    }
    let next: { a: string; b: string } | null = null;
    outer: for (const track of tl.tracks.filter((t) => t.kind === 'video')) {
      const same = tl.clips.filter((c) => c.trackId === track.id).sort((x, y) => x.startTime - y.startTime);
      for (let i = 0; i < same.length - 1; i++) {
        const a = same[i];
        const b = same[i + 1];
        if (Math.abs(clipEndTime(a) - b.startTime) > 0.01) continue;
        if (busy.has(`${a.id}:${b.id}`)) continue;
        next = { a: a.id, b: b.id };
        break outer;
      }
    }
    if (!next) return current;
    const res = applyDissolveBetween(current, next.a, next.b, src.duration, makeId(), src.type);
    if (!res) return current;
    current = res.timeline;
  }
}

export function updateTransition(
  timeline: Timeline,
  transitionId: string,
  updates: Partial<Pick<Transition, 'type' | 'duration'>>,
): Timeline {
  return {
    ...timeline,
    transitions: (timeline.transitions ?? []).map((t) =>
      t.id === transitionId ? { ...t, ...updates } : t,
    ),
  };
}

/* ------------------------------------------------------------------
   Link / Unlink Operations
   ------------------------------------------------------------------ */

/** Link two clips bidirectionally so they move/trim together. */
export function linkClips(timeline: Timeline, clipIdA: string, clipIdB: string): Timeline {
  return { ...timeline, clips: addLink(timeline.clips, clipIdA, clipIdB) };
}

/** Unlink two clips so they become independent. */
export function unlinkClips(timeline: Timeline, clipIdA: string, clipIdB: string): Timeline {
  return { ...timeline, clips: removeLink(timeline.clips, clipIdA, clipIdB) };
}

/** Unlink a clip from ALL its linked clips. */
export function unlinkAllFromClip(timeline: Timeline, clipId: string): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  if (!clip) return timeline;
  let clips = timeline.clips;
  for (const linkedId of getLinkedIds(clip)) {
    clips = removeLink(clips, clipId, linkedId);
  }
  return { ...timeline, clips };
}

/* ------------------------------------------------------------------
   Sync Operations
   ------------------------------------------------------------------ */

interface SyncedPair {
  videoAsset: { id: string; name: string; duration: number };
  audioAsset: { id: string; name: string; duration: number };
  offsetSeconds: number;
}

export function syncClips(
  timeline: Timeline,
  videoClipId: string,
  audioClipId: string,
  offsetSeconds: number,
  scratchMode: 'replace' | 'keep',
): Timeline {
  const videoClip = timeline.clips.find((c) => c.id === videoClipId);
  if (!videoClip) return timeline;

  // Add bidirectional link between video and audio (preserving existing links)
  let clips = addLink(timeline.clips, videoClipId, audioClipId);

  // Position the audio clip at the sync offset
  clips = clips.map((c) => {
    if (c.id === audioClipId) {
      return { ...c, startTime: Math.max(0, videoClip.startTime + offsetSeconds) };
    }
    return c;
  });

  // Handle scratch audio — mute the TRACK so user can toggle it back
  let tracks = timeline.tracks;
  const existingLinkedIds = getLinkedIds(videoClip);
  if (existingLinkedIds.length > 0 && scratchMode === 'replace') {
    const audioClipObj = clips.find((c) => c.id === audioClipId);
    // Mute tracks of existing linked audio clips (not the new one)
    for (const linkedId of existingLinkedIds) {
      if (linkedId === audioClipId) continue; // Don't mute the clip we just synced
      const scratchClip = timeline.clips.find((c) => c.id === linkedId);
      if (scratchClip && audioClipObj && scratchClip.trackId !== audioClipObj.trackId) {
        tracks = tracks.map((t) =>
          t.id === scratchClip.trackId ? { ...t, muted: true } : t
        );
      }
    }
  }

  return withDuration({ ...timeline, clips, tracks });
}

export function createSyncedTimeline(
  name: string,
  pairs: SyncedPair[],
  scratchMode: 'replace' | 'keep',
  unmatchedVideoAssets: Array<{ id: string; name: string; duration: number }>,
  unmatchedAudioAssets: Array<{ id: string; name: string; duration: number }>,
): Timeline {
  let tl = createDefaultTimeline(name);

  if (scratchMode === 'keep') {
    tl = addTrack(tl, 'audio');
    const lastAudioTrack = [...tl.tracks].reverse().find((t) => t.kind === 'audio')!;
    tl = {
      ...tl,
      tracks: tl.tracks.map((t) =>
        t.id === lastAudioTrack.id ? { ...t, name: 'A3 (Scratch)', muted: true } : t
      ),
    };
  }

  const v1Track = tl.tracks.find((t) => t.kind === 'video')!;
  const a1Track = tl.tracks.find((t) => t.kind === 'audio')!;
  const scratchTrack = scratchMode === 'keep' ? tl.tracks.find((t) => t.name === 'A3 (Scratch)') ?? null : null;

  let cursor = 0;
  const clips: Clip[] = [];

  for (const pair of pairs) {
    const videoClipId = generateId();
    const audioClipId = generateId();
    const scratchClipId = scratchMode === 'keep' ? generateId() : undefined;

    clips.push({
      id: videoClipId, assetId: pair.videoAsset.id, trackId: v1Track.id,
      name: pair.videoAsset.name, startTime: cursor, duration: pair.videoAsset.duration,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1,
      flipH: false, flipV: false, keyframes: [], linkedClipIds: [audioClipId],
    });

    clips.push({
      id: audioClipId, assetId: pair.audioAsset.id, trackId: a1Track.id,
      name: pair.audioAsset.name, startTime: Math.max(0, cursor + pair.offsetSeconds),
      duration: pair.audioAsset.duration, trimStart: 0, trimEnd: 0, speed: 1, opacity: 1,
      volume: 1, flipH: false, flipV: false, keyframes: [], linkedClipIds: [videoClipId],
    });

    if (scratchMode === 'keep' && scratchTrack) {
      clips.push({
        id: scratchClipId!, assetId: pair.videoAsset.id, trackId: scratchTrack.id,
        name: `${pair.videoAsset.name} (scratch)`, startTime: cursor,
        duration: pair.videoAsset.duration, trimStart: 0, trimEnd: 0, speed: 1,
        opacity: 1, volume: 0, flipH: false, flipV: false, keyframes: [],
      });
    }

    cursor += pair.videoAsset.duration;
  }

  for (const asset of unmatchedVideoAssets) {
    clips.push({
      id: generateId(), assetId: asset.id, trackId: v1Track.id,
      name: asset.name, startTime: cursor, duration: asset.duration,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1,
      flipH: false, flipV: false, keyframes: [],
    });
    cursor += asset.duration;
  }

  let audioCursor = cursor;
  for (const asset of unmatchedAudioAssets) {
    clips.push({
      id: generateId(), assetId: asset.id, trackId: a1Track.id,
      name: asset.name, startTime: audioCursor, duration: asset.duration,
      trimStart: 0, trimEnd: 0, speed: 1, opacity: 1, volume: 1,
      flipH: false, flipV: false, keyframes: [],
    });
    audioCursor += asset.duration;
  }

  return withDuration({ ...tl, clips });
}

export function updateClipProperties(
  timeline: Timeline,
  clipId: string,
  updates: Partial<Pick<Clip, 'speed' | 'opacity' | 'volume' | 'flipH' | 'flipV' | 'posX' | 'posY' | 'scale' | 'rotation' | 'animIn' | 'animOut' | 'animDuration' | 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'colorPreset' | 'curves' | 'colorWheels' | 'lutPath' | 'mixMode' | 'maskType' | 'maskFeather' | 'maskInvert' | 'speedMode' | 'voiceMode' | 'cutoutMode' | 'cutoutBgColor' | 'soundEffect' | 'pitch' | 'pan' | 'denoise' | 'eqLow' | 'eqMid' | 'eqHigh' | 'compress' | 'reverb' | 'cropTop' | 'cropBottom' | 'cropLeft' | 'cropRight' | 'blur' | 'sharpen'>>,
): Timeline {
  const clip = timeline.clips.find((c) => c.id === clipId);
  const linkedIds = new Set(getLinkedIds(clip));
  // Speed 和 volume 传播给联动片段（剪映语义：在视频片段上调音量=调它的声音）；
  // 视觉属性（opacity/flip）不传播。
  const linkedUpdates: Partial<Pick<Clip, 'speed' | 'volume'>> = {};
  if (updates.speed !== undefined) linkedUpdates.speed = updates.speed;
  if (updates.volume !== undefined) linkedUpdates.volume = updates.volume;

  return withDuration({
    ...timeline,
    clips: timeline.clips.map((c) => {
      if (c.id === clipId) {
        const merged = { ...c, ...updates };
        merged.speed = Math.max(0.25, Math.min(4, merged.speed));
        merged.opacity = Math.max(0, Math.min(1, merged.opacity));
        merged.volume = Math.max(0, Math.min(4, merged.volume));
        if (merged.posX !== undefined) merged.posX = Math.max(-1, Math.min(1, merged.posX));
        if (merged.posY !== undefined) merged.posY = Math.max(-1, Math.min(1, merged.posY));
        if (merged.scale !== undefined) merged.scale = Math.max(0.1, Math.min(10, merged.scale));
        if (merged.rotation !== undefined) merged.rotation = ((merged.rotation + 180) % 360 + 360) % 360 - 180;
        if (merged.animDuration !== undefined) merged.animDuration = Math.max(0.1, Math.min(5, merged.animDuration));
        for (const k of ['brightness', 'contrast', 'saturate', 'temperature'] as const) {
          if (merged[k] !== undefined) merged[k] = Math.max(-1, Math.min(1, merged[k]!));
        }
        if (merged.maskFeather !== undefined) merged.maskFeather = Math.max(0, Math.min(50, merged.maskFeather));
        if (merged.pitch !== undefined) merged.pitch = Math.max(0.5, Math.min(2, merged.pitch));
        if (!merged.soundEffect) delete merged.soundEffect;
        if (!merged.voiceMode || merged.voiceMode === 'none') delete merged.voiceMode;
        if (!merged.cutoutMode || merged.cutoutMode === 'none') delete merged.cutoutBgColor;
        if (!merged.animIn) delete merged.animIn;
        if (!merged.animOut) delete merged.animOut;
        if (!merged.mixMode) delete merged.mixMode;
        if (!merged.maskType) { delete merged.maskFeather; delete merged.maskInvert; }
        return merged;
      }
      if (linkedIds.has(c.id) && Object.keys(linkedUpdates).length > 0) {
        const merged = { ...c, ...linkedUpdates };
        merged.speed = Math.max(0.25, Math.min(4, merged.speed));
        merged.volume = Math.max(0, Math.min(4, merged.volume));
        return merged;
      }
      return c;
    }),
  });
}
