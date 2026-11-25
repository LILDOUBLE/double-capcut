

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useWorkspace, getActiveTimeline } from '@/components/workspace/workspace-shell';
import { ExportSettings } from './export-settings';
import { RenderProgress } from './render-progress';
import type { ExportPreset, ExportJob } from '@/types/export';
import { clipEffectiveDuration, clipEndTime } from '@/types/timeline';

export function ExportTab() {
  const { state, dispatch } = useWorkspace();
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  const activeTimeline = getActiveTimeline(state);
  const exportClips = useMemo(() => {
    const assetsById = new Map(state.assets.map((asset) => [asset.id, asset]));
    // 轨道归类：视频轨下标（小=底层主轨，与预览 zIndex 层序一致）；视频轨上的联动音频（linkedClipIds）实质是音频片段——它们共享视频 assetId，asset.type 也是 'video'，只能按轨道类型+联动关系判定
    const videoTrackOrder = new Map<string, number>();
    activeTimeline.tracks
      .filter((t) => t.kind === 'video')
      .forEach((t, i) => videoTrackOrder.set(t.id, i));
    const audioTrackIds = new Set(
      activeTimeline.tracks.filter((t) => t.kind === 'audio').map((t) => t.id),
    );
    const trackById = new Map(activeTimeline.tracks.map((t) => [t.id, t]));
    const clipsById = new Map(activeTimeline.clips.map((c) => [c.id, c]));
    const validAsset = (id: string) => {
      const a = assetsById.get(id);
      const ref = a?.fileRef || a?.url;
      return !!a && !!ref && typeof a.duration === 'number' && a.duration > 0;
    };
    return activeTimeline.clips.flatMap((clip) => {
      const asset = assetsById.get(clip.assetId);
      const inputPath = asset?.fileRef || asset?.url;
      const duration = clipEffectiveDuration(clip);
      if (!asset || !inputPath || duration <= 0) return [];
      const track = trackById.get(clip.trackId);
      // 视频轨隐藏：预览不可见→导出也不出画面（音频轨片段不受 visible 影响）
      if (track && track.kind === 'video' && track.visible === false) return [];
      const onVideoTrack = videoTrackOrder.has(clip.trackId);
      const isLinkedAudio = onVideoTrack && (clip.linkedClipIds?.length ?? 0) > 0;
      const visualType: 'video' | 'image' | 'audio' =
        asset.type === 'audio' || !onVideoTrack || isLinkedAudio ? 'audio' : asset.type;
      // 视频轨视频片段自带声：若存在有效联动音频片段则以其为准，否则回退用视频自带音轨（避免旧项目/断链时间轴导出无声）
      const hasValidLinkedAudio = (clip.linkedClipIds ?? []).some((lid) => {
        const lc = clipsById.get(lid);
        return !!lc && audioTrackIds.has(lc.trackId) && validAsset(lc.assetId);
      });
      return [{
        id: clip.id,
        inputPath,
        startTime: clip.startTime,
        duration,
        trimStart: clip.trimStart,
        speed: clip.speed || 1,
        volume: clip.volume ?? 1,
        keyframes: clip.keyframes,
        type: visualType,
        trackOrder: videoTrackOrder.get(clip.trackId) ?? 0,
        includeOwnAudio: visualType === 'video' ? !hasValidLinkedAudio : undefined,
        trackMuted: track?.muted ?? false,
        trackVolume: track?.volume ?? 1,
        trackDucking: track?.ducking ?? false,
        trackIsDuckTarget: track?.isDuckTarget ?? false,
        fadeIn: clip.fadeIn ?? 0,
        fadeOut: clip.fadeOut ?? 0,
        opacity: clip.opacity ?? 1,
        flipH: clip.flipH,
        flipV: clip.flipV,
        posX: clip.posX ?? 0,
        posY: clip.posY ?? 0,
        scale: clip.scale ?? 1,
        rotation: clip.rotation ?? 0,
        animIn: clip.animIn,
        animOut: clip.animOut,
        animDuration: clip.animDuration ?? 0.5,
        brightness: clip.brightness ?? 0,
        contrast: clip.contrast ?? 0,
        saturate: clip.saturate ?? 0,
        temperature: clip.temperature ?? 0,
        speedMode: clip.speedMode ?? 'normal',
        voiceMode: clip.voiceMode,
        cutoutMode: clip.cutoutMode,
        cutoutBgColor: clip.cutoutBgColor,
        soundEffect: clip.soundEffect,
        pitch: clip.pitch ?? 1,
        pan: clip.pan ?? 0,
        denoise: clip.denoise, eqLow: clip.eqLow, eqMid: clip.eqMid, eqHigh: clip.eqHigh, compress: clip.compress, reverb: clip.reverb,
        cropTop: clip.cropTop ?? 0, cropBottom: clip.cropBottom ?? 0, cropLeft: clip.cropLeft ?? 0, cropRight: clip.cropRight ?? 0, blur: clip.blur ?? 0, sharpen: clip.sharpen ?? 0,
        curves: clip.curves ? JSON.stringify(clip.curves) : undefined,
        colorWheels: clip.colorWheels ? JSON.stringify(clip.colorWheels) : undefined,
        lutPath: clip.lutPath,
        highlights: clip.highlights, shadows: clip.shadows, fadeAmount: clip.fadeAmount,
        rotateX: clip.rotateX, rotateY: clip.rotateY, stabilize: clip.stabilize, frameInterpolation: clip.frameInterpolation, maskType: clip.maskType, maskFeather: clip.maskFeather, maskInvert: clip.maskInvert,
      }];
    });
  }, [activeTimeline.clips, activeTimeline.tracks, state.assets]);
  const hasClips = exportClips.length > 0;
  const totalDuration = Math.max(
    activeTimeline.duration,
    ...activeTimeline.clips.map(clipEndTime),
  );
  const activeJob = state.exports.find(
    (e) => e.status === 'queued' || e.status === 'rendering'
  );
  const latestJob = state.exports[state.exports.length - 1];

  const handleRender = useCallback(async (preset: ExportPreset, fps: 24 | 30 | 60, encoder: 'auto' | 'nvenc' | 'x264') => {
    try {
      const job = await window.electronAPI.export.start({
        preset,
        fps,
        encoder,
        clips: exportClips,
        totalDuration,
        subtitles: (activeTimeline.subtitles ?? []).map((c) => ({ start: c.startTime, end: c.endTime, text: c.text, words: c.words, karaoke: c.karaoke, style: c.style })),
        transitions: (activeTimeline.transitions ?? []).map((tr) => ({ type: tr.type, duration: tr.duration, clipAId: tr.clipAId, clipBId: tr.clipBId })),
      });
      dispatch({ type: 'ADD_EXPORT', exportJob: job });
    } catch (error) {
      console.error('Failed to start render:', error);
    }
  }, [dispatch, exportClips, totalDuration]);

  useEffect(() => {
    if (!activeJob) {
      if (pollRef.current) clearInterval(pollRef.current);
      return;
    }

    pollRef.current = setInterval(async () => {
      try {
        const updated = await window.electronAPI.export.poll(activeJob.id);
        dispatch({
          type: 'UPDATE_EXPORT',
          exportId: activeJob.id,
          updates: {
            status: updated.status,
            progress: updated.progress,
            outputUrl: updated.outputUrl,
            fileSize: updated.fileSize,
            error: updated.error,
            completedAt: updated.completedAt,
          },
        });
      } catch {
        /* polling failures are non-fatal */
      }
    }, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [activeJob?.id, dispatch]);

  return (
    <div className="export-tab">
      <div className="export-tab__panel">
        <h2 className="export-tab__title">Export</h2>
        <p className="export-tab__subtitle">
          Render your timeline as an MP4 video
        </p>

        <ExportSettings hasClips={hasClips} onRender={handleRender} />

        {latestJob && (
          <div className="export-tab__progress">
            <RenderProgress job={latestJob} />
          </div>
        )}

        {!hasClips && (
          <p className="export-tab__hint">
            Add clips to the timeline in the Edit tab before exporting.
          </p>
        )}
      </div>
    </div>
  );
}
