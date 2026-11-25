import type { Timeline, Clip, Track } from '@/types/timeline';
import type { Asset } from '@/types/project';
import { clipEffectiveDuration, clipEndTime } from '@/types/timeline';
import { interpolateProperty, fadeEnvelope } from './timeline-operations';
import { isOverlapTransition, transitionFrameVisual, maskVisual } from './transition-render';
import {
  buildTransitionScene,
  drawComposite,
  parseClipPath,
  parseTransformParts,
} from './transition-compositor';
import { clipAnimVisual } from './clip-animation';
import { findSoundEffect } from './sound-effects';
import { buildAudioFxChain, audioFxActive, clipAudioFx, type AudioFxChain } from './audio-fx';
import { curvesActive, curvePreviewFilters, highlightsShadowsFadePreviewFilters } from './color-grades';
import { perspective3dCss } from './perspective3d';
import { colorWheelsActive, colorWheelsToCss } from './color-wheels';
import type { SoundEffectPreset } from './sound-effects';
import { toFileUrl } from '@/lib/utils/file-url';
import { mediaDebug, mediaDebugWarn } from '@/lib/debug/media-debug';

export interface ActiveClipEntry {
  clip: Clip;
  asset: Asset;
}

export type PlaybackProxyMode = 'off' | 'auto' | 'on';

export interface PlaybackEngineCallbacks {
  onTimeUpdate: (time: number) => void;
  onPlay: () => void;
  onPause: () => void;
  onActiveClipsChange: (clips: ActiveClipEntry[]) => void;
  onProxyFallbackRequest?: (assetIds: string[]) => void;
}

export class PlaybackEngine {
  private static readonly MAX_POOL_SIZE = 8;
  private static readonly LOOKAHEAD_SECONDS = 10;
  private static readonly POOL_REFRESH_STEP_SECONDS = PlaybackEngine.LOOKAHEAD_SECONDS / 2;
  private static readonly AUTO_PROXY_LAG_FRAMES_THRESHOLD = 22;
  private static readonly AUTO_PROXY_STAGNANT_FRAMES_THRESHOLD = 14;
  private static readonly AUTO_PROXY_DRIFT_SECONDS = 0.9;
  private static readonly DRIFT_CORRECTION_SECONDS = 1.2;
  private static readonly DRIFT_CORRECTION_COOLDOWN_MS = 500;
  private static readonly AUTO_PROXY_REQUEST_COOLDOWN_MS = 15000;
  private static readonly AUTO_PROXY_METADATA_TIMEOUT_MS = 3500;
  private static readonly AUDIO_DRIFT_CORRECTION_SECONDS = 0.12;
  private static readonly VIDEO_AUDIO_DRIFT_CORRECTION_SECONDS = 0.35;
  private static readonly NON_HTML_VIDEO_CODEC_HINTS = ['prores', 'dnxhr', 'dnxhd', 'cfhd', 'cineform', 'rawvideo'];
  private static readonly MAX_PRELOAD_CACHE_SIZE = 4;

  private timeline: Timeline | null = null;
  private assets: Asset[] = [];
  private callbacks: PlaybackEngineCallbacks;

  // Transport state
  private _currentTime = 0;
  private _isPlaying = false;
  private _speed = 1;
  private _loop = false;

  // RAF
  private rafId: number | null = null;
  private lastFrameTime = 0;

  // Video pool — keyed by clip ID so each clip gets its own element
  private videoPool = new Map<string, HTMLVideoElement>();
  private videoContainer: HTMLDivElement | null = null;
  /** 闪黑/闪白转场的全屏遮罩层（惰性创建，挂在 videoContainer 上） */
  private flashOverlay: HTMLDivElement | null = null;
  /** 9H 转场 canvas 合成层（惰性创建，挂在 videoContainer 上） */
  private transitionCanvas: HTMLCanvasElement | null = null;
  /** 图片素材 <img> 缓存（合成转场取当前帧用） */
  private compositeImgCache = new Map<string, HTMLImageElement>();
  private pendingSeeks = new Map<HTMLVideoElement, number>();

  // Audio playback (HTML media elements with optional Web Audio gain routing for clip boost)
  private audioEls = new Map<string, HTMLAudioElement>();
  private audioContainer: HTMLDivElement | null = null;
  private trackVolumes = new Map<string, number>();
  private audioContext: AudioContext | null = null;
  private mediaAudioNodes = new Map<HTMLMediaElement, { source: MediaElementAudioSourceNode; gain: GainNode; panner: StereoPannerNode | null }>();
  private audioFxChains = new Map<HTMLMediaElement, { chain: AudioFxChain | null; sig: string }>();
  // 自动闪避：开启 ducking 的轨 与 作为避让目标的对话轨（setTimeline 时重建）
  private duckingTrackIds = new Set<string>();
  private duckTargetTrackIds = new Set<string>();
  // 剪映"音效"：播放头越过片段起点时合成一次（前进 crossing 触发，回退/跳转重置）
  private firedSoundEffectClips = new Set<string>();
  private audioGraphUnavailable = false;

  // Proxy mode + runtime fallback state
  private _proxyMode: PlaybackProxyMode = 'off';
  private autoProxyAssetIds = new Set<string>();
  private autoProxyPendingAssetIds = new Set<string>();
  private proxyRequestTimestamps = new Map<string, number>();
  private compatibilityFallbackWarned = new Set<string>();
  private compatibilityProxyRequested = new Set<string>();
  private playbackHealth = new Map<string, { lastVideoTime: number; lagFrames: number; stagnantFrames: number }>();
  private driftCorrectionTimestamps = new WeakMap<HTMLVideoElement, number>();
  private metadataTimeouts = new WeakMap<HTMLVideoElement, number>();
  private activeClipIdsPrev = new Set<string>(); // tracks previous frame's active clip IDs for newly-active detection
  private clipEntryTimestamps = new Map<string, number>(); // clipId → wall time when it first became active

  // Mute/solo cache
  private mutedTrackIds = new Set<string>();

  // 隐藏轨道（剪映眼睛按钮）：只关画面，不关声音
  private hiddenTrackIds = new Set<string>();

  // Asset lookup cache (rebuilt on setAssets)
  private assetMap = new Map<string, Asset>();

  // Cached track ID sets (rebuilt on setTimeline)
  private videoTrackIds = new Set<string>();
  private audioTrackIds = new Set<string>();
  private videoTrackOrder: string[] = [];

  // Previous active clips for change detection
  private prevActiveClipIds = '';
  private lastPoolAnchorTime = Number.NaN;

  // Metadata preload cache — eagerly fetches container headers for all video assets
  // so the browser HTTP cache is warm when updateVideoPool creates real elements.
  private metadataPreloadCache = new Map<string, { el: HTMLVideoElement; url: string }>();
  private preloadedAssetOrder: string[] = []; // LRU tracking (oldest first)
  private metadataPreloadEnabled = true;

  // Throttle: UI time updates and audio sync
  private lastUIUpdate = 0;
  private lastAudioSync = 0;

  constructor(callbacks: PlaybackEngineCallbacks) {
    this.callbacks = callbacks;
  }

  // --- Public API ---

  get currentTime(): number {
    return this._currentTime;
  }
  get isPlaying(): boolean {
    return this._isPlaying;
  }
  get speed(): number {
    return this._speed;
  }
  get loop(): boolean {
    return this._loop;
  }

  play(): void {
    if (this._isPlaying) return;
    this._isPlaying = true;
    this.ensureAudioContext()?.resume().catch(() => {});
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.callbacks.onPlay();
    this.syncAudio();
  }

  pause(): void {
    if (!this._isPlaying) return;
    this._isPlaying = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.callbacks.onPause();
    this.pauseAllAudio();
    this.pauseAllVideo();
  }

  seek(time: number): void {
    this._currentTime = Math.max(0, time);
    this.callbacks.onTimeUpdate(this._currentTime);
    // Clear newly-active tracking so all clips get force-seeked on the next syncVideo
    this.activeClipIdsPrev.clear();
    this.clipEntryTimestamps.clear();
    this.firedSoundEffectClips.clear();
    this.updateVideoPool(true);
    this.syncVideo();
    this.syncAudio();
    this.updateActiveClips();
  }

  handleSystemWake(): void {
    this.ensureAudioContext()?.resume().catch(() => {});
    this.lastFrameTime = performance.now();
    this.lastUIUpdate = 0;
    this.lastAudioSync = 0;
    this.activeClipIdsPrev.clear();
    this.clipEntryTimestamps.clear();
    this.updateVideoPool(true);
    this.syncVideo();
    this.syncAudio();
    this.updateActiveClips();
  }

  setSpeed(rate: number): void {
    this._speed = Math.max(0.25, Math.min(4, rate));
  }

  toggleLoop(): void {
    this._loop = !this._loop;
  }

  setProxyMode(mode: PlaybackProxyMode): void {
    if (this._proxyMode === mode) return;
    mediaDebug('setProxyMode', { from: this._proxyMode, to: mode });
    this._proxyMode = mode;
    if (mode !== 'auto') {
      this.autoProxyAssetIds.clear();
      this.autoProxyPendingAssetIds.clear();
      this.playbackHealth.clear();
      for (const video of this.videoPool.values()) {
        this.clearMetadataTimeout(video);
      }
    }
    if (mode === 'on' || mode === 'off') {
      this.compatibilityFallbackWarned.clear();
    }
    this.updateVideoPool(true);
    this.syncVideo();
    this.updateMetadataPreloadCache();
  }

  setMetadataPreloadEnabled(enabled: boolean): void {
    if (this.metadataPreloadEnabled === enabled) return;
    this.metadataPreloadEnabled = enabled;
    if (!enabled) {
      this.clearMetadataPreloadCache();
      return;
    }
    this.updateMetadataPreloadCache();
  }

  get proxyMode(): PlaybackProxyMode {
    return this._proxyMode;
  }

  setUseProxies(value: boolean): void {
    this.setProxyMode(value ? 'on' : 'off');
  }

  get useProxies(): boolean {
    return this._proxyMode === 'on';
  }

  private isLikelyUnsupportedInHtmlVideo(asset: Asset): boolean {
    if (asset.type !== 'video') return false;
    const codec = (asset.codec ?? '').toLowerCase();
    return PlaybackEngine.NON_HTML_VIDEO_CODEC_HINTS.some((hint) => codec.includes(hint));
  }

  private requestCompatibilityProxy(asset: Asset, reason: string): void {
    if (asset.type !== 'video' || asset.proxyRef) return;
    if (this.compatibilityProxyRequested.has(asset.id)) return;
    this.compatibilityProxyRequested.add(asset.id);
    mediaDebugWarn('compatibility proxy requested', { assetId: asset.id, reason, codec: asset.codec });
    this.callbacks.onProxyFallbackRequest?.([asset.id]);
  }

  private resolvePlaybackUrl(asset: Asset): string {
    const originalUrl = toFileUrl(asset.fileRef || asset.url);
    if (!asset.proxyRef) return originalUrl;
    if (this._proxyMode === 'on') return toFileUrl(asset.proxyRef);
    if (this._proxyMode === 'auto' && this.autoProxyAssetIds.has(asset.id)) {
      return toFileUrl(asset.proxyRef);
    }
    if (this._proxyMode === 'off' && this.isLikelyUnsupportedInHtmlVideo(asset)) {
      if (!this.compatibilityFallbackWarned.has(asset.id)) {
        this.compatibilityFallbackWarned.add(asset.id);
        mediaDebugWarn('original mode compatibility fallback to proxy', {
          assetId: asset.id,
          codec: asset.codec,
          proxyRef: asset.proxyRef,
        });
      }
      return toFileUrl(asset.proxyRef);
    }
    return originalUrl;
  }

  private requestAutoProxy(asset: Asset, reason = 'unspecified'): void {
    if (this._proxyMode !== 'auto' || asset.type !== 'video') return;

    if (asset.proxyRef) {
      if (!this.autoProxyAssetIds.has(asset.id)) {
        this.autoProxyAssetIds.add(asset.id);
        mediaDebug('auto-proxy activated (proxy already exists)', { assetId: asset.id, reason, proxyRef: asset.proxyRef });
        this.updateVideoPool(true);
      }
      return;
    }

    const now = Date.now();
    const lastRequested = this.proxyRequestTimestamps.get(asset.id) ?? 0;
    if (now - lastRequested < PlaybackEngine.AUTO_PROXY_REQUEST_COOLDOWN_MS) {
      mediaDebug('auto-proxy request throttled', { assetId: asset.id, reason });
      return;
    }
    this.proxyRequestTimestamps.set(asset.id, now);
    this.autoProxyPendingAssetIds.add(asset.id);
    mediaDebugWarn('auto-proxy requested', { assetId: asset.id, reason });
    this.callbacks.onProxyFallbackRequest?.([asset.id]);
  }

  private clearMetadataTimeout(video: HTMLVideoElement): void {
    const timeout = this.metadataTimeouts.get(video);
    if (timeout === undefined) return;
    clearTimeout(timeout);
    this.metadataTimeouts.delete(video);
  }

  private armMetadataTimeout(video: HTMLVideoElement, assetId: string): void {
    this.clearMetadataTimeout(video);
    if (this._proxyMode !== 'auto') return;

    const asset = this.assetMap.get(assetId);
    if (!asset || asset.type !== 'video') return;

    const timeout = window.setTimeout(() => {
      const latest = this.assetMap.get(assetId);
      if (latest) this.requestAutoProxy(latest, 'metadata-timeout');
    }, PlaybackEngine.AUTO_PROXY_METADATA_TIMEOUT_MS);

    this.metadataTimeouts.set(video, timeout);
  }

  // --- State Sync ---

  setTimeline(timeline: Timeline): void {
    this.timeline = timeline;
    this.videoTrackIds = new Set(timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.id));
    this.audioTrackIds = new Set(timeline.tracks.filter((t) => t.kind === 'audio').map((t) => t.id));
    this.videoTrackOrder = timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.id);
    this.updateMutedTracks();
    this.updateVideoPool(true);
    this.updateAudioGraph();
    if (!this._isPlaying) {
      this.syncVideo();
      this.updateActiveClips();
    }
  }

  setAssets(assets: Asset[]): void {
    this.assets = assets;
    this.assetMap.clear();
    for (const a of assets) this.assetMap.set(a.id, a);
    if (this._proxyMode === 'auto' && this.autoProxyPendingAssetIds.size > 0) {
      for (const assetId of [...this.autoProxyPendingAssetIds]) {
        const asset = this.assetMap.get(assetId);
        if (asset?.proxyRef) {
          this.autoProxyPendingAssetIds.delete(assetId);
          this.autoProxyAssetIds.add(assetId);
          mediaDebug('auto-proxy became available', { assetId, proxyRef: asset.proxyRef });
        }
      }
    }
    for (const assetId of [...this.compatibilityProxyRequested]) {
      const asset = this.assetMap.get(assetId);
      if (asset?.proxyRef) {
        this.compatibilityProxyRequested.delete(assetId);
        mediaDebug('compatibility proxy became available', { assetId, proxyRef: asset.proxyRef });
      }
    }
    this.updateVideoPool(true);
    this.updateMetadataPreloadCache();
  }

  /**
   * Eagerly preload metadata for all video assets so the browser HTTP cache
   * is warm when updateVideoPool() creates real playback elements.
   * Elements are detached (not in the DOM) and use preload='metadata'
   * to fetch only the container headers (~100-500 KB per file).
   */
  private updateMetadataPreloadCache(): void {
    if (!this.metadataPreloadEnabled) {
      this.clearMetadataPreloadCache();
      return;
    }

    const currentAssetIds = new Set<string>();
    if (this.timeline) {
      for (const clip of this.timeline.clips) {
        if (this.videoTrackIds.has(clip.trackId)) currentAssetIds.add(clip.assetId);
      }
    }

    // Remove entries for assets that no longer exist
    for (const [assetId, entry] of this.metadataPreloadCache) {
      if (!currentAssetIds.has(assetId)) {
        entry.el.removeAttribute('src');
        entry.el.load();
        this.metadataPreloadCache.delete(assetId);
      }
    }
    this.preloadedAssetOrder = this.preloadedAssetOrder.filter((id) => currentAssetIds.has(id));

    // Determine which video assets need preloading
    const toPreload: Array<{ id: string; url: string }> = [];
    for (const asset of this.assets) {
      if (asset.type !== 'video' || !currentAssetIds.has(asset.id)) continue;
      const url = this.resolvePlaybackUrl(asset);
      if (!url) continue;

      const existing = this.metadataPreloadCache.get(asset.id);
      if (existing) {
        // URL changed (e.g., proxy became available) — update it
        if (existing.url !== url) {
          existing.el.src = url;
          existing.el.load();
          existing.url = url;
          mediaDebug('preload cache: url updated', { assetId: asset.id, url });
        }
        continue;
      }
      toPreload.push({ id: asset.id, url });
    }

    // Evict oldest entries if adding new ones would exceed limit
    const totalAfter = this.metadataPreloadCache.size + toPreload.length;
    if (totalAfter > PlaybackEngine.MAX_PRELOAD_CACHE_SIZE) {
      const evictCount = totalAfter - PlaybackEngine.MAX_PRELOAD_CACHE_SIZE;
      const toEvict = this.preloadedAssetOrder.splice(0, evictCount);
      for (const evictId of toEvict) {
        const entry = this.metadataPreloadCache.get(evictId);
        if (entry) {
          entry.el.removeAttribute('src');
          entry.el.load();
          this.metadataPreloadCache.delete(evictId);
          mediaDebug('preload cache: evicted', { assetId: evictId });
        }
      }
    }

    // Create preload elements for new assets
    for (const { id, url } of toPreload) {
      const el = document.createElement('video');
      el.preload = 'metadata';
      el.muted = true;
      el.src = url;
      el.load();
      this.metadataPreloadCache.set(id, { el, url });
      this.preloadedAssetOrder.push(id);
      mediaDebug('preload cache: started', { assetId: id, url });
    }
  }

  private clearMetadataPreloadCache(): void {
    for (const [, entry] of this.metadataPreloadCache) {
      entry.el.removeAttribute('src');
      entry.el.load();
    }
    this.metadataPreloadCache.clear();
    this.preloadedAssetOrder = [];
  }

  // --- Video Pool ---

  setVideoContainer(container: HTMLDivElement | null): void {
    if (this.videoContainer && (!container || this.videoContainer !== container)) {
      // Container cleared or changed — tear down all HTML playback elements.
      for (const [, el] of this.videoPool) {
        el.pause();
        this.clearMetadataTimeout(el);
        el.remove();
      }
      this.videoPool.clear();
      this.compositeImgCache.clear();
      if (this.transitionCanvas) {
        this.transitionCanvas.remove();
        this.transitionCanvas = null;
      }
    }
    this.videoContainer = container;
    if (container) {
      this.ensureAudioContainer(container.parentElement ?? document.body);
      this.updateVideoPool(true);
    } else {
      this.lastPoolAnchorTime = Number.NaN;
      this.ensureAudioContainer(document.body);
    }
  }

  private ensureAudioContainer(host: HTMLElement | null): void {
    if (!host) return;
    if (!this.audioContainer) {
      this.audioContainer = document.createElement('div');
      this.audioContainer.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
      host.appendChild(this.audioContainer);
      return;
    }
    if (this.audioContainer.parentElement !== host) {
      host.appendChild(this.audioContainer);
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.audioGraphUnavailable || typeof window === 'undefined') return null;
    if (this.audioContext) return this.audioContext;

    const AudioContextCtor = window.AudioContext
      || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) {
      this.audioGraphUnavailable = true;
      return null;
    }

    try {
      this.audioContext = new AudioContextCtor();
      return this.audioContext;
    } catch (error) {
      this.audioGraphUnavailable = true;
      mediaDebugWarn('audio graph unavailable', { error });
      return null;
    }
  }

  private ensureMediaAudioNode(el: HTMLMediaElement): { source: MediaElementAudioSourceNode; gain: GainNode } | null {
    const existing = this.mediaAudioNodes.get(el);
    if (existing) return existing;

    const audioContext = this.ensureAudioContext();
    if (!audioContext) return null;

    try {
      const source = audioContext.createMediaElementSource(el);
      const gain = audioContext.createGain();
      source.connect(gain);
      gain.connect(audioContext.destination);
      const node = { source, gain, panner: null as StereoPannerNode | null };
      this.mediaAudioNodes.set(el, node);
      return node;
    } catch (error) {
      mediaDebugWarn('failed to create media audio node', { error });
      return null;
    }
  }

  /**
   * 音频效果链预览（9B）：降噪/EQ/压缩/混响 + 人声分离滤波，统一一条 WebAudio 链。
   * 设置签名未变时跳过重建；无效果时回到 source→gain 直连。
   */
  private applyAudioFx(el: HTMLMediaElement, clip: { voiceMode?: string; denoise?: boolean; eqLow?: number; eqMid?: number; eqHigh?: number; compress?: boolean; reverb?: number }): void {
    const ctx = this.audioContext;
    if (!ctx) return;
    const node = this.mediaAudioNodes.get(el);
    if (!node) return;
    const fx = clipAudioFx(clip);
    const sig = `${clip.voiceMode ?? ''}|${fx ? JSON.stringify(fx) : ''}`;
    const prev = this.audioFxChains.get(el);
    if (prev && prev.sig === sig) return;
    if (prev) { prev.chain?.dispose(); this.audioFxChains.delete(el); }

    try { node.gain.disconnect(); } catch {}
    node.source.disconnect();
    if (!audioFxActive(fx, clip.voiceMode)) {
      node.source.connect(node.gain);
      this.reconnectToOutput(el, node);
      this.audioFxChains.set(el, { chain: null, sig });
      return;
    }
    const chain = buildAudioFxChain(ctx, fx, clip.voiceMode);
    if (!chain) {
      node.source.connect(node.gain);
      this.reconnectToOutput(el, node);
      this.audioFxChains.set(el, { chain: null, sig });
      return;
    }
    // 拓扑：source → [效果链] → gain → (panner→) destination
    chain.feed(node.source);
    chain.exit.connect(node.gain);
    this.reconnectToOutput(el, node);
    this.audioFxChains.set(el, { chain, sig });
  }

  /** gain 之后的输出接线：有声像时经 panner，否则直连 destination。拓扑唯一入口。 */
  private reconnectToOutput(el: HTMLMediaElement, node: { gain: GainNode; panner: StereoPannerNode | null }): void {
    const ctx = this.audioContext;
    if (!ctx) return;
    try { node.gain.disconnect(); } catch {}
    if (node.panner) {
      node.gain.connect(node.panner);
      node.panner.connect(ctx.destination);
    } else {
      node.gain.connect(ctx.destination);
    }
  }

  /**
   * 剪映"声像"（Panning）：懒建 StereoPanner 挂在 gain 之后。
   * pan 为 -1(左)..1(右)；平滑过渡避免点击噪声。
   */
  private applyClipPan(el: HTMLMediaElement, pan: number | undefined): void {
    const ctx = this.audioContext;
    if (!ctx) return;
    const node = this.mediaAudioNodes.get(el);
    if (!node) return;
    const p = Math.max(-1, Math.min(1, pan ?? 0));
    if (p !== 0 && !node.panner) {
      try { node.panner = ctx.createStereoPanner(); } catch { return; }
      node.panner.pan.value = p;
      this.reconnectToOutput(el, node);
      return;
    }
    if (p === 0 && node.panner) {
      try { node.panner.disconnect(); } catch {}
      node.panner = null;
      this.reconnectToOutput(el, node);
      return;
    }
    if (node.panner) node.panner.pan.setTargetAtTime(p, ctx.currentTime, 0.03);
  }

  private setMediaElementGain(el: HTMLMediaElement, gainValue: number, muted = false, options?: { pan?: number; duckSmooth?: boolean }): void {
    const safeGain = Math.max(0, gainValue);
    const node = this.ensureMediaAudioNode(el);
    if (node) {
      el.volume = 1;
      el.muted = muted;
      const target = muted ? 0 : safeGain;
      const ctx = this.audioContext;
      if (options?.duckSmooth && ctx) {
        // 自动闪避：250ms 平滑包络，避免音量硬切换"闪"
        node.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
      } else {
        node.gain.gain.value = target;
      }
      this.applyClipPan(el, options?.pan);
      return;
    }

    el.muted = muted || safeGain === 0;
    el.volume = Math.max(0, Math.min(1, safeGain));
  }

  private disconnectMediaAudioNode(el: HTMLMediaElement): void {
    const node = this.mediaAudioNodes.get(el);
    if (!node) return;
    try {
      node.source.disconnect();
    } catch {}
    try {
      node.gain.disconnect();
    } catch {}
    try {
      node.panner?.disconnect();
    } catch {}
    this.mediaAudioNodes.delete(el);
  }

  /** Returns clip IDs that overlap [currentTime, currentTime + LOOKAHEAD_SECONDS] on video tracks. */
  private getLookaheadClips(): Set<string> {
    if (!this.timeline) return new Set();
    const start = this._currentTime;
    const end = start + PlaybackEngine.LOOKAHEAD_SECONDS;
    const ids = new Set<string>();
    for (const clip of this.timeline.clips) {
      if (!this.videoTrackIds.has(clip.trackId)) continue;
      const clipEnd = clip.startTime + clipEffectiveDuration(clip);
      // Clip overlaps the lookahead window if it starts before window end AND ends after window start
      if (clip.startTime < end && clipEnd > start) {
        ids.add(clip.id);
      }
    }
    return ids;
  }

  private updateVideoPool(force = false): void {
    if (!this.videoContainer || !this.timeline) return;
    if (
      !force
      && Number.isFinite(this.lastPoolAnchorTime)
      && Math.abs(this._currentTime - this.lastPoolAnchorTime) < PlaybackEngine.POOL_REFRESH_STEP_SECONDS
    ) {
      return;
    }
    this.lastPoolAnchorTime = this._currentTime;

    // Build set of clip IDs within the viewport window
    const lookaheadIds = this.getLookaheadClips();

    // Map clipId → playback URL/poster for clips that need video elements
    const allNeeded = new Map<string, { url: string; poster: string; assetId: string; distance: number }>();
    for (const clip of this.timeline.clips) {
      if (!this.videoTrackIds.has(clip.trackId)) continue;
      if (!lookaheadIds.has(clip.id)) continue;
      const asset = this.assetMap.get(clip.assetId);
      if (!asset) continue;
      if (this._proxyMode === 'off' && this.isLikelyUnsupportedInHtmlVideo(asset) && !asset.proxyRef) {
        this.requestCompatibilityProxy(asset, 'orig-mode-known-unsupported-codec');
      }
      const url = this.resolvePlaybackUrl(asset);
      const poster = asset.thumbnailUrl ? toFileUrl(asset.thumbnailUrl) : '';
      if ((asset.type === 'video' || asset.type === 'image') && url) {
        // Distance from playhead for priority ranking
        const clipEnd = clip.startTime + clipEffectiveDuration(clip);
        const distance = clip.startTime <= this._currentTime && clipEnd > this._currentTime
          ? 0 // Currently active — highest priority
          : Math.min(Math.abs(clip.startTime - this._currentTime), Math.abs(clipEnd - this._currentTime));
        allNeeded.set(clip.id, { url, poster, assetId: asset.id, distance });
      }
    }

    // Limit to MAX_POOL_SIZE — prioritize clips closest to playhead
    let neededClips: Map<string, { url: string; poster: string; assetId: string }>;
    if (allNeeded.size <= PlaybackEngine.MAX_POOL_SIZE) {
      neededClips = new Map([...allNeeded].map(([id, { url, poster, assetId }]) => [id, { url, poster, assetId }]));
    } else {
      const sorted = [...allNeeded.entries()].sort((a, b) => a[1].distance - b[1].distance);
      neededClips = new Map(
        sorted.slice(0, PlaybackEngine.MAX_POOL_SIZE).map(([id, { url, poster, assetId }]) => [id, { url, poster, assetId }]),
      );
    }

    // Remove stale
    for (const [clipId, el] of this.videoPool) {
      if (!neededClips.has(clipId)) {
        el.pause();
        el.removeAttribute('src');
        this.clearMetadataTimeout(el);
        this.disconnectMediaAudioNode(el);
        el.remove();
        this.videoPool.delete(clipId);
        this.playbackHealth.delete(clipId);
        this.compositeImgCache.delete(clipId);
      }
    }

    // Add new or update src if asset changed
    for (const [clipId, source] of neededClips) {
      let video = this.videoPool.get(clipId);
      if (!video) {
        const createdVideo = document.createElement('video');
        createdVideo.preload = 'auto';
        createdVideo.muted = true;
        createdVideo.playsInline = true;
        createdVideo.style.cssText =
          'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;opacity:0;pointer-events:none;';
        this.videoContainer.appendChild(createdVideo);
        this.videoPool.set(clipId, createdVideo);
        video = createdVideo;

        if (!createdVideo.dataset.autoProxyWatchers) {
          createdVideo.dataset.autoProxyWatchers = '1';
          const requestFromDataset = () => {
            if (this._proxyMode !== 'auto') return;
            const assetId = createdVideo.dataset.assetId;
            if (!assetId) return;
            const asset = this.assetMap.get(assetId);
            if (asset) this.requestAutoProxy(asset, 'media-element-event');
          };
          const clearTimeoutHandler = () => {
            this.clearMetadataTimeout(createdVideo);
          };
          createdVideo.addEventListener('error', (event) => {
            mediaDebugWarn('video error event', {
              assetId: createdVideo.dataset.assetId,
              currentTime: createdVideo.currentTime,
              readyState: createdVideo.readyState,
              eventType: event.type,
            });
            requestFromDataset();
          });
          createdVideo.addEventListener('stalled', (event) => {
            mediaDebugWarn('video stalled event', {
              assetId: createdVideo.dataset.assetId,
              currentTime: createdVideo.currentTime,
              readyState: createdVideo.readyState,
              eventType: event.type,
            });
            requestFromDataset();
          });
          createdVideo.addEventListener('abort', (event) => {
            mediaDebugWarn('video abort event', {
              assetId: createdVideo.dataset.assetId,
              currentTime: createdVideo.currentTime,
              readyState: createdVideo.readyState,
              eventType: event.type,
            });
            requestFromDataset();
          });
          createdVideo.addEventListener('loadedmetadata', clearTimeoutHandler);
          createdVideo.addEventListener('loadeddata', clearTimeoutHandler);
          createdVideo.addEventListener('canplay', clearTimeoutHandler);
          createdVideo.addEventListener('playing', clearTimeoutHandler);
        }
      }
      video.dataset.assetId = source.assetId;
      if (source.poster && video.poster !== source.poster) {
        video.poster = source.poster;
      } else if (!source.poster && video.poster) {
        video.removeAttribute('poster');
      }
      const currentSource = video.dataset.sourceUrl ?? '';
      if (currentSource !== source.url) {
        mediaDebug('clip source swap', {
          clipId,
          assetId: source.assetId,
          proxyMode: this._proxyMode,
          url: source.url,
        });
        video.dataset.sourceUrl = source.url;
        video.src = source.url;
        video.load();
        this.pendingSeeks.delete(video);
        this.playbackHealth.delete(clipId);
        this.armMetadataTimeout(video, source.assetId);
      }
    }
  }

  private syncVideo(): void {
    if (!this.timeline) return;
    const now = performance.now();

    // Collect all active visual clips on video tracks
    const activeVisuals = this.getActiveClips().filter(
      (e) => (e.asset.type === 'video' || e.asset.type === 'image') && this.videoTrackIds.has(e.clip.trackId) && !this.hiddenTrackIds.has(e.clip.trackId),
    );
    const activeClipIds = new Set(activeVisuals.map((e) => e.clip.id));

    // Sort active visuals by track order (lower index = higher z)
    activeVisuals.sort((a, b) => {
      const ai = this.videoTrackOrder.indexOf(a.clip.trackId);
      const bi = this.videoTrackOrder.indexOf(b.clip.trackId);
      return ai - bi;
    });

    // 本帧活跃的重叠转场 + 闪光遮罩（剪映式转场效果）
    const activeOverlapTransitions = this.getActiveOverlapTransitions();
    this.updateFlashOverlay(activeOverlapTransitions);

    // Sync each active clip
    let z = 1;
    /** 9H 合成快照：clipId → 本帧最终 style（仅转场活跃帧构建） */
    const transitionLayerStyles = new Map<string, { transform: string; opacity: number; clipPath: string; filter: string; maskImage: string }>();
    for (const entry of activeVisuals) {
      const el = this.videoPool.get(entry.clip.id);
      if (!el) continue;
      const isVideoAsset = entry.asset.type === 'video';

      const clipSpeed = entry.clip.speed ?? 1;
      const sourceTime =
        entry.clip.trimStart +
        (this._currentTime - entry.clip.startTime) * clipSpeed;

      // Detect first frame this clip becomes active — force-seek to sourceTime to
      // ensure the video decoder starts from a clean keyframe (prevents H.264 artifacts)
      const isNewlyActive = !this.activeClipIdsPrev.has(entry.clip.id);
      if (isNewlyActive && isVideoAsset) {
        this.clipEntryTimestamps.set(entry.clip.id, now);
        if (el.readyState >= 1) {
          el.currentTime = sourceTime;
        }
      }

      // Hold opacity to 0 for a brief window after entry to let the seek complete
      const entryTime = this.clipEntryTimestamps.get(entry.clip.id) ?? 0;
      const mssinceEntry = now - entryTime;
      const seekSettleMs = 80; // ~5 frames at 60fps
      const seekPending = isNewlyActive && isVideoAsset && mssinceEntry < seekSettleMs && el.seeking;

      // Keyframed opacity
      const clipTime = this._currentTime - entry.clip.startTime;
      let opacity = interpolateProperty(entry.clip, 'opacity', clipTime);

      // 剪映式淡入淡出角标（乘性包络）
      opacity *= fadeEnvelope(entry.clip, clipTime);

      // 出入场动画（透明度分量；变换分量在下方 transform 处应用）
      const anim = clipAnimVisual(entry.clip, clipTime, clipEffectiveDuration(entry.clip));
      opacity *= anim.opacityMul;

      // Transition effects: dissolve/fade + 剪映式重叠转场（闪黑闪白/擦除/平移/缩放）
      const tv = this.getClipTransitionVisual(entry.clip, activeOverlapTransitions);
      opacity *= tv.opacityMul;

      // Suppress visibility until seek settles to avoid showing a corrupt/wrong frame
      if (seekPending) opacity = 0;

      // 剪映式变换（位置/缩放/旋转，支持关键帧）+ 出入场动画 + Flip + 转场附加变换/裁剪
      const kfScale = interpolateProperty(entry.clip, 'scale', clipTime, entry.clip.scale ?? 1);
      const baseScale = kfScale * anim.scaleMul;
      const scaleX = (entry.clip.flipH ? -1 : 1) * baseScale;
      const scaleY = (entry.clip.flipV ? -1 : 1) * baseScale;
      const posX = interpolateProperty(entry.clip, 'posX', clipTime, entry.clip.posX ?? 0) + anim.dx;
      const posY = interpolateProperty(entry.clip, 'posY', clipTime, entry.clip.posY ?? 0) + anim.dy;
      const rot = interpolateProperty(entry.clip, 'rotation', clipTime, entry.clip.rotation ?? 0) + anim.rotation;
      const move = posX !== 0 || posY !== 0 ? ` translate(${(posX * 100).toFixed(2)}%, ${(posY * 100).toFixed(2)}%)` : '';
      const spin = rot !== 0 ? ` rotate(${rot.toFixed(2)}deg)` : '';
      const persp3d = perspective3dCss(entry.clip.rotateX, entry.clip.rotateY);
      el.style.transform = `${move}scale(${scaleX}, ${scaleY})${spin}${tv.extraTransform ? ` ${tv.extraTransform}` : ''}${persp3d ? ` ${persp3d}` : ''}`;
      el.style.transformOrigin = tv.origin ?? '';
      // 蒙版与转场裁剪共存：优先转场裁剪（转场期更短暂）
      const maskFeatherV = entry.clip.keyframes.some((k) => k.property === 'maskFeather') ? interpolateProperty(entry.clip, 'maskFeather', clipTime, entry.clip.maskFeather ?? 0) : (entry.clip.maskFeather ?? 0);
      const mask = maskVisual(entry.clip.maskType, maskFeatherV, entry.clip.maskInvert ?? false);
      {
        // 9C 画面裁剪（剪映=裁后放大回原幅）；与转场/蒙版的 inset clipPath 合并内缩
        const c = entry.clip;
        const ct = Math.max(0, Math.min(0.45, c.cropTop ?? 0)) * 100;
        const cb = Math.max(0, Math.min(0.45, c.cropBottom ?? 0)) * 100;
        const cl = Math.max(0, Math.min(0.45, c.cropLeft ?? 0)) * 100;
        const cr = Math.max(0, Math.min(0.45, c.cropRight ?? 0)) * 100;
        const other = tv.clipPath ?? mask.clipPath ?? '';
        const m = /^inset\(([-\d.%\s]+)\)$/.exec(other.trim());
        if (ct + cb + cl + cr > 0.1 && m) {
          const nums = m[1].trim().split(/\s+/).map((v) => parseFloat(v));
          const ot = nums[0] ?? 0;
          const orr = nums[1] ?? ot;
          const ob = nums[2] ?? ot;
          const ol = nums[3] ?? orr;
          el.style.clipPath = `inset(${(ot + ct).toFixed(1)}% ${(orr + cr).toFixed(1)}% ${(ob + cb).toFixed(1)}% ${(ol + cl).toFixed(1)}%)`;
        } else if (ct + cb + cl + cr > 0.1) {
          el.style.clipPath = `inset(${ct.toFixed(1)}% ${cr.toFixed(1)}% ${cb.toFixed(1)}% ${cl.toFixed(1)}%)`;
        } else {
          el.style.clipPath = other;
        }
      }
      el.style.maskImage = mask.maskImage ?? '';
      el.style.webkitMaskImage = mask.maskImage ?? '';
      el.style.maskComposite = mask.maskComposite ? ('' + mask.maskComposite) as string : '';
      // 剪映混合模式（预览=CSS blend，作用于下层画面）
      el.style.mixBlendMode = entry.clip.mixMode ?? '';
      // 剪映式调色（基础三级 + 色温 + 动画/转场模糊）
      // 9L 调色关键帧：有帧则逐帧插值，无帧维持常量
      const hasKf = (prop: string): boolean => entry.clip.keyframes.some((k) => k.property === prop);
      const br = hasKf('brightness') ? interpolateProperty(entry.clip, 'brightness', clipTime, 0) : (entry.clip.brightness ?? 0);
      const ct = hasKf('contrast') ? interpolateProperty(entry.clip, 'contrast', clipTime, 0) : (entry.clip.contrast ?? 0);
      const sa = hasKf('saturate') ? interpolateProperty(entry.clip, 'saturate', clipTime, 0) : (entry.clip.saturate ?? 0);
      const tp = hasKf('temperature') ? interpolateProperty(entry.clip, 'temperature', clipTime, 0) : (entry.clip.temperature ?? 0);
      const filterBits: string[] = [];
      if (br !== 0) filterBits.push(`brightness(${Math.max(0, 1 + br * 0.5).toFixed(3)})`);
      if (ct !== 0) filterBits.push(`contrast(${(1 + ct).toFixed(3)})`);
      if (sa !== 0) filterBits.push(`saturate(${(1 + sa).toFixed(3)})`);
      if (tp !== 0) filterBits.push(`sepia(${(Math.abs(tp) * 0.5).toFixed(3)}) hue-rotate(${(tp > 0 ? -18 : 22).toFixed(0)}deg)`);
      if (anim.blurPx > 0.1) filterBits.push(`blur(${anim.blurPx.toFixed(1)}px)`);
      // 9C 模糊/锐化（锐化预览=对比度增强近似，导出 unsharp）
      if ((entry.clip.blur ?? 0) > 0.05) filterBits.push(`blur(${(entry.clip.blur ?? 0).toFixed(1)}px)`);
      if ((entry.clip.sharpen ?? 0) > 0.01) filterBits.push(`contrast(${(1 + (entry.clip.sharpen ?? 0) * 0.15).toFixed(3)})`);
      // 9E RGB 曲线预览近似（曲线折算亮度/对比乘子；导出为真 curves）
      if (curvesActive(entry.clip.curves)) {
        const cv = curvePreviewFilters(entry.clip.curves);
        filterBits.push(`brightness(${cv.brightness.toFixed(3)}) contrast(${cv.contrast.toFixed(3)})`);
      }
      // 9I 色轮预览近似（Lift/Gamma/Gain 折算亮度/对比；导出为 colorlevels+curves；LUT 预览不渲染）
      if (colorWheelsActive(entry.clip.colorWheels)) {
        const cw = colorWheelsToCss(entry.clip.colorWheels);
        filterBits.push(`brightness(${cw.brightness.toFixed(3)}) contrast(${cw.contrast.toFixed(3)})`);
      }
      // 9K 高光/阴影/褪色预览近似（导出为真 curves master）
      {
        const hsf = highlightsShadowsFadePreviewFilters(entry.clip.highlights, entry.clip.shadows, entry.clip.fadeAmount);
        if (hsf.brightness !== 1 || hsf.contrast !== 1) {
          filterBits.push(`brightness(${hsf.brightness.toFixed(3)}) contrast(${hsf.contrast.toFixed(3)})`);
        }
      }
      if (tv.filterExtra) filterBits.push(tv.filterExtra);
      if (entry.clip.cutoutMode && entry.clip.cutoutMode !== 'none') {
        // 抠像预览近似：主体=提高对比+去背景边缘（真实语义需模型分割，见导出注释）
        filterBits.push('contrast(1.15) saturate(1.05)');
      }
      el.style.filter = filterBits.join(' ');
      if (entry.clip.cutoutMode === 'bg') {
        el.style.objectFit = 'contain';
        el.style.backgroundColor = entry.clip.cutoutBgColor ?? '#00ff00';
      } else {
        el.style.backgroundColor = '';
      }

      el.style.opacity = String(opacity);
      // 转场中的进入方（B 层）盖在普通轨序之上（闪光遮罩 9000 之下）
      el.style.zIndex = tv.isTopLayer ? '8000' : String(z++);
      // 9H：为本帧可能进入 canvas 合成的层抓取最终 style 快照（几何语义与 DOM 一致）
      if (activeOverlapTransitions.length > 0) {
        transitionLayerStyles.set(entry.clip.id, {
          transform: el.style.transform,
          opacity,
          clipPath: el.style.clipPath,
          filter: el.style.filter,
          maskImage: el.style.maskImage,
        });
      }
      if (!isVideoAsset) {
        el.pause();
        this.pendingSeeks.delete(el);
        this.playbackHealth.delete(entry.clip.id);
        continue;
      }
      const canSeek = el.readyState >= 1;
      const pendingSourceTime = this.pendingSeeks.get(el);
      const targetTime = pendingSourceTime ?? tv.frozenSourceTime ?? sourceTime;

      // 转场骑缝窗口边缘：冻结帧（剪映 duplicate frames）。钉住元素、禁止正常播放推进。
      if (tv.frozenSourceTime !== undefined && isVideoAsset && canSeek) {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - tv.frozenSourceTime) > 0.05) {
          el.currentTime = tv.frozenSourceTime;
        }
        el.style.opacity = String(opacity);
        el.style.zIndex = tv.isTopLayer ? '8000' : String(z++);
        continue;
      }

      if (!canSeek) {
        this.pendingSeeks.set(el, sourceTime);
        if (!el.dataset.metadataQueued) {
          el.dataset.metadataQueued = '1';
          el.addEventListener(
            'loadedmetadata',
            () => {
              delete el.dataset.metadataQueued;
              const pending = this.pendingSeeks.get(el);
              if (pending !== undefined) {
                this.pendingSeeks.delete(el);
                el.currentTime = pending;
              }
              if (this._isPlaying && el.paused) {
                el.play().catch(() => {
                  if (this._proxyMode === 'auto') {
                    this.requestAutoProxy(entry.asset, 'play-rejected-after-metadata');
                  }
                });
              }
            },
            { once: true },
          );
        }
      }

      if (this._isPlaying) {
        el.playbackRate = this._speed * clipSpeed;
        // 剪映变速：常规=音调随速度（磁带效应），曲线变速=保持音调（时间伸缩）
        el.preservesPitch = (entry.clip.speedMode ?? 'normal') === 'curve';
        const drift = canSeek ? Math.abs(el.currentTime - targetTime) : 0;
        if (canSeek && drift > PlaybackEngine.DRIFT_CORRECTION_SECONDS) {
          const lastCorrection = this.driftCorrectionTimestamps.get(el) ?? 0;
          if (now - lastCorrection >= PlaybackEngine.DRIFT_CORRECTION_COOLDOWN_MS) {
            el.currentTime = targetTime;
            this.driftCorrectionTimestamps.set(el, now);
          }
        }
        if (this._proxyMode === 'auto' && isVideoAsset && canSeek && !el.seeking) {
          const health = this.playbackHealth.get(entry.clip.id) ?? { lastVideoTime: -1, lagFrames: 0, stagnantFrames: 0 };
          const advanced = health.lastVideoTime < 0 || el.currentTime > health.lastVideoTime + 0.01;
          const stagnant = !el.paused && !el.ended && !advanced;
          health.lastVideoTime = el.currentTime;
          health.stagnantFrames = stagnant ? (health.stagnantFrames + 1) : 0;
          health.lagFrames = drift > PlaybackEngine.AUTO_PROXY_DRIFT_SECONDS ? (health.lagFrames + 1) : Math.max(0, health.lagFrames - 1);
          this.playbackHealth.set(entry.clip.id, health);

          if (
            health.stagnantFrames >= PlaybackEngine.AUTO_PROXY_STAGNANT_FRAMES_THRESHOLD
            || health.lagFrames >= PlaybackEngine.AUTO_PROXY_LAG_FRAMES_THRESHOLD
          ) {
            health.stagnantFrames = 0;
            health.lagFrames = 0;
            this.requestAutoProxy(entry.asset, 'decode-lag-or-stagnant');
          }
        }
        if (el.paused) {
          el.play().catch(() => {
            if (this._proxyMode === 'auto') {
              this.requestAutoProxy(entry.asset, 'play-rejected');
            }
          });
        }
      } else {
        el.pause();
        this.playbackHealth.delete(entry.clip.id);
        if (!canSeek) {
          // Keep poster visible until metadata is loaded.
          continue;
        }
        if (el.seeking) {
          this.pendingSeeks.set(el, targetTime);
          if (!el.dataset.seekQueued) {
            el.dataset.seekQueued = '1';
            el.addEventListener('seeked', () => {
              delete el.dataset.seekQueued;
              const pending = this.pendingSeeks.get(el);
              if (pending !== undefined) {
                this.pendingSeeks.delete(el);
                el.currentTime = pending;
              }
            }, { once: true });
          }
        } else {
          el.currentTime = targetTime;
          this.pendingSeeks.delete(el);
        }
      }
    }

    // 9H 转场 canvas 真合成：单一活跃重叠转场且 A/B 两层素材可用时，隐藏 DOM 两层，
    // 由 canvas 按同一份数学逐像素绘制（消除 DOM 双层叠加的近似感）
    const compositedIds = this.updateTransitionCompositing(activeOverlapTransitions, transitionLayerStyles);

    // Hide inactive clips; pre-seek clips that are about to start so they're frame-ready at the cut point
    const PRE_SEEK_WINDOW = 0.5; // seconds before clip start to pre-position the video element
    for (const [clipId, el] of this.videoPool) {
      if (activeClipIds.has(clipId)) continue;
      if (compositedIds.has(clipId)) {
        // 本帧合成隐藏：只压透明度，保留 style（合成结束后下一帧照常复用）
        el.style.opacity = '0';
        if (!el.paused) el.pause();
        continue;
      }
      el.style.opacity = '0';
      el.style.zIndex = '0';
      el.style.transform = '';
      el.style.filter = '';
      if (!el.paused) el.pause();
      this.playbackHealth.delete(clipId);

      // Pre-seek to trimStart for clips starting soon, so no stale frame shows at the cut
      if (this._isPlaying && this.timeline) {
        const clip = this.timeline.clips.find((c) => c.id === clipId);
        if (clip && el.readyState >= 1) {
          const timeUntilStart = clip.startTime - this._currentTime;
          if (timeUntilStart > 0 && timeUntilStart <= PRE_SEEK_WINDOW) {
            const targetSourceTime = clip.trimStart;
            if (Math.abs(el.currentTime - targetSourceTime) > 0.04) {
              el.currentTime = targetSourceTime;
            }
          }
        }
      }
    }

    // Update prev active set for next frame's newly-active detection
    this.activeClipIdsPrev = activeClipIds;
    // Clean up entry timestamps for clips no longer in the pool
    for (const clipId of this.clipEntryTimestamps.keys()) {
      if (!this.videoPool.has(clipId)) this.clipEntryTimestamps.delete(clipId);
    }
  }

  /** Find the video pool element for a given clip. */
  private findVideoElementForClip(clip: Clip): HTMLVideoElement | null {
    return this.videoPool.get(clip.id) ?? null;
  }

  /**
   * 当前播放时刻处于活跃期的重叠转场（叠化/闪黑/闪白/擦除/平移/缩放等）。
   * 剪映真模型：片段不重叠、不移动 —— 转场窗口**骑在交界 J 上居中**：
   * [J - dur/2, J + dur/2]。A 尾半段与 B 头半段被效果吃掉，窗口两端超出
   * 单段范围的画用**冻结帧**补（= 剪映自动补重复帧 duplicate frames）。
   * 兼容旧"涟漪存档"：若 A 尾已越过 B 起点（历史重叠），窗口取 [B.start, A.end]。
   */
  private getActiveOverlapTransitions(): Array<{
    transition: Timeline['transitions'][number];
    clipA: Clip;
    clipB: Clip;
    p: number;
  }> {
    type Active = { transition: Timeline['transitions'][number]; clipA: Clip; clipB: Clip; p: number };
    const out: Active[] = [];
    if (!this.timeline) return out;
    for (const transition of (this.timeline.transitions ?? [])) {
      if (!transition.clipBId || !isOverlapTransition(transition.type)) continue;
      const clipA = this.timeline.clips.find((c) => c.id === transition.clipAId);
      const clipB = this.timeline.clips.find((c) => c.id === transition.clipBId);
      if (!clipA || !clipB) continue;
      const endA = clipEndTime(clipA);
      let winStart: number;
      let winEnd: number;
      if (endA - clipB.startTime > 0.001) {
        // 旧涟漪存档：A、B 实际重叠，重叠区即窗口
        winStart = clipB.startTime;
        winEnd = endA;
      } else {
        // 新模型：交界 J = A 尾 = B 头（允许亚帧误差），窗口居中骑缝
        const junction = (endA + clipB.startTime) / 2;
        winStart = junction - transition.duration / 2;
        winEnd = junction + transition.duration / 2;
      }
      if (winEnd - winStart <= 0.001) continue;
      if (this._currentTime < winStart || this._currentTime >= winEnd) continue;
      out.push({ transition, clipA, clipB, p: (this._currentTime - winStart) / (winEnd - winStart) });
    }
    return out;
  }

  /**
   * 计算某片段在本帧因转场产生的视觉修正（不透明度乘子、裁剪、附加变换、是否顶层）。
   * 重叠类转场：A 层用 aOpacity、B 层用 bOpacity+裁剪/位移（B 提升到顶层遮盖 A）。
   * 旧版 fadeToBlack/fadeFromBlack 保持原单边淡化行为。
   */
  private getClipTransitionVisual(
    clip: Clip,
    activeOverlap: Array<{ transition: Timeline['transitions'][number]; clipA: Clip; clipB: Clip; p: number }>,
  ): { opacityMul: number; clipPath?: string; extraTransform?: string; origin?: string; filterExtra?: string; isTopLayer?: boolean; frozenSourceTime?: number } {
    let opacityMul = 1;
    let clipPath: string | undefined;
    let extraTransform: string | undefined;
    let origin: string | undefined;
    let filterExtra: string | undefined;
    let isTopLayer = false;
    let frozenSourceTime: number | undefined;

    for (const { transition, clipA, clipB, p } of activeOverlap) {
      if (transition.clipAId !== clip.id && transition.clipBId !== clip.id) continue;
      const frame = transitionFrameVisual(transition.type, p);
      if (transition.clipAId === clip.id) {
        opacityMul *= frame.aOpacity;
        if (frame.aClipPath) clipPath = frame.aClipPath;
        if (frame.aExtraTransform) extraTransform = frame.aExtraTransform;
        if (frame.aOrigin) origin = frame.aOrigin;
        if (frame.aFilter) filterExtra = frame.aFilter;
        // 骑缝窗口的前半段 A 正常播放；后半段（交界之后）A 已"演完"→ 冻结尾帧
        const endA = clipEndTime(clipA);
        if (this._currentTime >= endA - 0.0005) {
          frozenSourceTime = clipA.trimStart + clipEffectiveDuration(clipA) * clipA.speed;
        }
      } else if (transition.clipBId === clip.id) {
        opacityMul *= frame.bOpacity;
        if (frame.bClipPath) clipPath = frame.bClipPath;
        if (frame.bExtraTransform) extraTransform = frame.bExtraTransform;
        if (frame.bOrigin) origin = frame.bOrigin;
        if (frame.bFilter) filterExtra = frame.bFilter;
        isTopLayer = true;
        // 骑缝窗口的前半段（交界之前）B 还没开始 → 冻结首帧
        if (this._currentTime < clipB.startTime - 0.0005) {
          frozenSourceTime = clipB.trimStart;
        }
      }
    }

    // 旧版单边淡入淡出（不参与重叠渲染）
    if (!this.timeline) return { opacityMul };
    for (const transition of (this.timeline.transitions ?? [])) {
      if (transition.clipBId) continue;
      if (transition.type === 'fadeFromBlack' && transition.clipAId === clip.id) {
        const fadeEnd = clip.startTime + transition.duration;
        if (this._currentTime >= clip.startTime && this._currentTime < fadeEnd) {
          opacityMul *= (this._currentTime - clip.startTime) / transition.duration;
        }
      } else if (transition.type === 'fadeToBlack' && transition.clipAId === clip.id) {
        const clipEnd = clipEndTime(clip);
        const fadeStart = clipEnd - transition.duration;
        if (this._currentTime >= fadeStart && this._currentTime < clipEnd) {
          opacityMul *= 1 - (this._currentTime - fadeStart) / transition.duration;
        }
      }
    }

    return { opacityMul, clipPath, extraTransform, origin, filterExtra, isTopLayer, frozenSourceTime };
  }

  /** 闪黑/闪白遮罩：盖在所有画面层之上的全屏纯色层（无活跃闪光时隐藏）。 */
  private updateFlashOverlay(activeOverlap: Array<{ transition: Timeline['transitions'][number]; clipA: Clip; clipB: Clip; p: number }>): void {
    if (!this.videoContainer) return;
    let flash: { color: 'black' | 'white'; opacity: number } | null = null;
    for (const { transition, p } of activeOverlap) {
      const frame = transitionFrameVisual(transition.type, p);
      if (frame.flash && (!flash || frame.flash.opacity > flash.opacity)) flash = frame.flash;
    }
    let overlay = this.flashOverlay;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.style.cssText =
        'position:absolute;inset:0;pointer-events:none;opacity:0;z-index:9000;display:none;';
      this.videoContainer.appendChild(overlay);
      this.flashOverlay = overlay;
    }
    if (flash) {
      overlay.style.display = '';
      overlay.style.background = flash.color;
      overlay.style.opacity = String(Math.max(0, Math.min(1, flash.opacity)));
    } else {
      overlay.style.display = 'none';
      overlay.style.opacity = '0';
    }
  }

  /**
   * 9H：本帧若恰有一个活跃重叠转场且 A/B 素材可绘制，则隐藏两个 DOM 层，
   * 把它们的当前帧画进 canvas 逐像素合成（同一份 transitionFrameVisual 数学）。
   * 返回本帧被 canvas 接管（应隐藏 DOM）的 clipId 集合；空集合 = 回退 DOM。
   */
  private updateTransitionCompositing(
    activeOverlap: Array<{ transition: Timeline['transitions'][number]; clipA: Clip; clipB: Clip; p: number }>,
    styles: Map<string, { transform: string; opacity: number; clipPath: string; filter: string; maskImage: string }>,
  ): Set<string> {
    const empty = new Set<string>();
    const hideAll = (): Set<string> => {
      if (this.transitionCanvas) this.transitionCanvas.style.display = 'none';
      return empty;
    };
    if (!this.videoContainer || activeOverlap.length !== 1) return hideAll();
    const { transition, clipA, clipB, p } = activeOverlap[0];
    const elA = this.videoPool.get(clipA.id);
    const elB = this.videoPool.get(clipB.id);
    const stA = styles.get(clipA.id);
    const stB = styles.get(clipB.id);
    if (!elA || !elB || !stA || !stB) return hideAll();
    // CSS 混合模式与 canvas globalCompositeOperation 语义不一致：混合层回退 DOM
    if (elA.style.mixBlendMode || elB.style.mixBlendMode) return hideAll();
    // 渐变蒙版（maskImage）canvas 无法复刻 alpha 渐变：回退 DOM
    if (stA.maskImage || stB.maskImage) return hideAll();
    // 3D/透视变换 canvas 画不了：回退 DOM
    if (parseTransformParts(stA.transform).unsupported || parseTransformParts(stB.transform).unsupported) return hideAll();
    const srcA = this.getCompositeSource(clipA, elA);
    const srcB = this.getCompositeSource(clipB, elB);
    if (!srcA || !srcB) return hideAll();
    const cw = this.videoContainer.clientWidth;
    const ch = this.videoContainer.clientHeight;
    if (cw < 2 || ch < 2) return hideAll();

    let canvas = this.transitionCanvas;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8000;display:none;';
      this.videoContainer.appendChild(canvas);
      this.transitionCanvas = canvas;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(cw * dpr);
    const pxH = Math.round(ch * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const scene = buildTransitionScene(transitionFrameVisual(transition.type, p), {
      clipAId: clipA.id,
      clipBId: clipB.id,
      aMediaW: srcA.width,
      aMediaH: srcA.height,
      bMediaW: srcB.width,
      bMediaH: srcB.height,
      canvasW: cw,
      canvasH: ch,
      aTransform: stA.transform,
      bTransform: stB.transform,
      aOpacity: stA.opacity,
      bOpacity: stB.opacity,
      // 元素上的最终 clipPath（已并入用户裁剪/蒙版）优先；解析失败(如遮罩)则整层回退 DOM
      aClipPath: stA.clipPath || undefined,
      bClipPath: stB.clipPath || undefined,
      aFilter: stA.filter,
      bFilter: stB.filter,
    });
    scene.dpr = dpr;
    // 闪黑/闪白由 z-9000 的 DOM 遮罩统一负责，canvas 场景不再二次绘制
    scene.flash = null;
    if ((stA.clipPath && !parseClipPath(stA.clipPath)) || (stB.clipPath && !parseClipPath(stB.clipPath))) return hideAll();

    const ok = drawComposite(canvas, scene, { [clipA.id]: srcA.image, [clipB.id]: srcB.image });
    if (!ok) return hideAll();
    canvas.style.display = '';
    elA.style.opacity = '0';
    elB.style.opacity = '0';
    return new Set<string>([clipA.id, clipB.id]);
  }

  /** 9H：某 clip 本帧可绘制的源（视频帧 / 图片素材 <img>）；不可用返回 null（回退 DOM） */
  private getCompositeSource(
    clip: Clip,
    el: HTMLVideoElement,
  ): { image: CanvasImageSource; width: number; height: number } | null {
    if (el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0 && !el.seeking) {
      return { image: el, width: el.videoWidth, height: el.videoHeight };
    }
    const asset = this.assetMap.get(clip.assetId);
    if (asset?.type !== 'image') return null;
    const url = this.resolvePlaybackUrl(asset);
    if (!url) return null;
    let img = this.compositeImgCache.get(clip.id);
    if (!img || img.dataset.src !== url) {
      img = new Image();
      img.dataset.src = url;
      img.src = url;
      this.compositeImgCache.set(clip.id, img);
    }
    if (!img.complete || !img.naturalWidth) return null;
    return { image: img, width: img.naturalWidth, height: img.naturalHeight };
  }

  private pauseAllVideo(): void {
    for (const el of this.videoPool.values()) {
      if (!el.paused) el.pause();
    }
  }

  // --- Web Audio API ---

  private getTrackVolume(track: Track): number {
    return 'volume' in track
      ? ((track as unknown as Record<string, unknown>).volume as number)
      : 1;
  }

  private updateAudioGraph(): void {
    if (!this.timeline) return;
    // 自动闪避集合（视频+音频轨都可能有对话/音乐）
    this.duckingTrackIds = new Set(this.timeline.tracks.filter((t) => t.ducking).map((t) => t.id));
    this.duckTargetTrackIds = new Set(this.timeline.tracks.filter((t) => t.isDuckTarget).map((t) => t.id));
    // Cache track volumes and mute state for use in syncAudio
    for (const track of this.timeline.tracks) {
      if (track.kind !== 'audio') continue;
      const isMuted = this.mutedTrackIds.has(track.id);
      this.trackVolumes.set(track.id, isMuted ? 0 : this.getTrackVolume(track));
    }
  }

  /**
   * 自动闪避（剪映式 ducking）：任一"避让目标轨"（对话）在当前时刻有声时，
   * 开启 ducking 的轨压低到原音量的 30%，250ms 平滑包络（preview setTargetAtTime）。
   */
  private computeDuckMultiplier(at: number): number {
    if (!this.timeline || this.duckingTrackIds.size === 0 || this.duckTargetTrackIds.size === 0) return 1;
    for (const clip of this.timeline.clips) {
      if (!this.duckTargetTrackIds.has(clip.trackId)) continue;
      if (this.mutedTrackIds.has(clip.trackId)) continue;
      const end = clip.startTime + clipEffectiveDuration(clip);
      const fade = Math.min(clip.fadeIn ?? 0, 0.25);
      if (at >= clip.startTime + fade && at <= end) {
        // 目标轨上的片段视为"对话活动"
        if ((clip.volume ?? 1) > 0) return 0.3;
      }
    }
    return 1;
  }

  // Track which video elements are being used for audio routing (unmuted)
  private videoElsUsedForAudio = new Set<string>();

  private findLinkedVideoPoolEntry(clip: Clip): { clipId: string; clip: Clip; el: HTMLVideoElement } | null {
    if (!this.timeline) return null;
    for (const linkedId of clip.linkedClipIds ?? []) {
      const linkedClip = this.timeline.clips.find((candidate) => candidate.id === linkedId);
      if (!linkedClip || !this.videoTrackIds.has(linkedClip.trackId)) continue;
      const el = this.videoPool.get(linkedId);
      if (!el) continue;
      return { clipId: linkedId, clip: linkedClip, el };
    }
    return null;
  }

  /** 播放头前进越过带音效片段的起点 → WebAudio 合成播放一次该音效。 */
  private maybeFireSoundEffects(prevTime: number, nextTime: number): void {
    if (!this.timeline || !this._isPlaying || nextTime <= prevTime) return;
    for (const clip of this.timeline.clips) {
      if (!clip.soundEffect) continue;
      if (this.firedSoundEffectClips.has(clip.id)) continue;
      if (prevTime < clip.startTime && nextTime >= clip.startTime) {
        this.firedSoundEffectClips.add(clip.id);
        this.playSoundEffectSynth(findSoundEffect(clip.soundEffect));
      }
    }
    // 倒退重放（loop 回卷）时重新武装
    if (nextTime < prevTime) this.firedSoundEffectClips.clear();
  }

  /** 用振荡器/噪声缓冲即时合成音效（与导出 lavfi 同参数近似）。 */
  private playSoundEffectSynth(preset: SoundEffectPreset | null): void {
    const ctx = this.ensureAudioContext();
    if (!ctx || !preset) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(preset.gain, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + preset.duration);
    gain.connect(ctx.destination);
    if (preset.wave === 'sine') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = preset.frequency ?? 440;
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + preset.duration);
    } else {
      const len = Math.max(1, Math.floor(ctx.sampleRate * preset.duration));
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      // brown/pink/white 粗近似：brown=一阶低通白噪声
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        if (preset.noiseColor === 'brown') {
          last = (last + 0.02 * white) / 1.02;
          data[i] = last * 3.5;
        } else {
          data[i] = white * (preset.noiseColor === 'pink' ? 0.6 : 0.4);
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      src.start(now);
    }
  }

  private syncAudio(): void {
    if (!this.timeline) return;

    // Audio clips: standalone audio assets OR video assets on audio tracks (linked audio)
    const activeAudio = this.getActiveClips().filter(
      (e) => e.asset.type === 'audio' || this.audioTrackIds.has(e.clip.trackId),
    );
    const activeIds = new Set(activeAudio.map((e) => e.clip.id));

    const newVideoElsUsedForAudio = new Set<string>();

    // Start/sync active audio
    for (const entry of activeAudio) {
      const clipSpeed = entry.clip.speed ?? 1;
      const sourceTime =
        entry.clip.trimStart + (this._currentTime - entry.clip.startTime) * clipSpeed;

      // Apply volume: track volume * keyframed clip volume
      const clipTime = this._currentTime - entry.clip.startTime;
      const kfVolume = interpolateProperty(entry.clip, 'volume', clipTime);
      const trackVol = this.trackVolumes.get(entry.clip.trackId) ?? 1;
      let vol = Math.max(0, kfVolume * trackVol * fadeEnvelope(entry.clip, clipTime));
      // 自动闪避：本片段所在轨开了 ducking 且对话轨有声 → 压低（平滑包络）
      const ducked = this.duckingTrackIds.has(entry.clip.trackId);
      if (ducked) vol *= this.computeDuckMultiplier(this._currentTime);

      // Route linked scratch audio through the exact paired visual clip when
      // that HTML video element is active and shares timing with the audio clip.
      const poolEntry = entry.asset.type === 'video'
        ? this.findLinkedVideoPoolEntry(entry.clip)
        : null;
      const videoEl = poolEntry?.el ?? null;
      const timingMatches = poolEntry && videoEl
        && Math.abs(poolEntry.clip.startTime - entry.clip.startTime) < 0.01
        && Math.abs(poolEntry.clip.trimStart - entry.clip.trimStart) < 0.01
        && Math.abs((poolEntry.clip.speed ?? 1) - clipSpeed) < 0.01;

      if (videoEl && entry.asset.type === 'video' && timingMatches) {
        // Use the video element for audio — unmute it and set volume
        this.setMediaElementGain(videoEl, vol, vol === 0, { pan: entry.clip.pan, duckSmooth: ducked });
        this.applyAudioFx(videoEl, entry.clip);
        newVideoElsUsedForAudio.add(poolEntry.clipId);

        // Clean up any stale <audio> element for this clip
        const staleAudio = this.audioEls.get(entry.clip.id);
        if (staleAudio) {
          staleAudio.pause();
          this.disconnectMediaAudioNode(staleAudio);
          staleAudio.remove();
          this.audioEls.delete(entry.clip.id);
        }
        continue;
      }

      // For pure audio assets or video assets without a matching video element:
      // use a separate <audio> element
      let el = this.audioEls.get(entry.clip.id);
      if (!el) {
        el = new Audio(this.resolvePlaybackUrl(entry.asset));
        el.preload = 'auto';
        this.audioContainer?.appendChild(el);
        this.audioEls.set(entry.clip.id, el);
      }
      if (this.audioContainer && el.parentElement !== this.audioContainer) {
        this.audioContainer.appendChild(el);
      }

      this.setMediaElementGain(el, vol, false, { pan: entry.clip.pan, duckSmooth: ducked });
      this.applyAudioFx(el, entry.clip);
      const ready = el.readyState >= 2;
      const driftThreshold = entry.asset.type === 'video'
        ? PlaybackEngine.VIDEO_AUDIO_DRIFT_CORRECTION_SECONDS
        : PlaybackEngine.AUDIO_DRIFT_CORRECTION_SECONDS;

      if (this._isPlaying) {
        // 剪映"音调"：预览用 playbackRate 近似（内容提前放完；导出走 asetrate 精确）
        const pitch = Math.max(0.5, Math.min(2, entry.clip.pitch ?? 1));
        el.playbackRate = this._speed * clipSpeed * pitch;
        el.preservesPitch = pitch === 1 && (entry.clip.speedMode ?? 'normal') === 'curve';
        // 漂移基准 = 源位置 × pitch（速率已含 pitch，否则校正会把变速率拽回去打嗝）
        const pitchSourceTime = entry.clip.trimStart + (this._currentTime - entry.clip.startTime) * clipSpeed * pitch;
        if (ready && (el.paused || Math.abs(el.currentTime - pitchSourceTime) > driftThreshold)) {
          el.currentTime = pitchSourceTime;
        }
        if (ready && el.paused) el.play().catch(() => {});
      } else {
        el.pause();
        if (ready) el.currentTime = sourceTime;
      }
    }

    // Re-mute video elements that are no longer used for audio
    for (const clipId of this.videoElsUsedForAudio) {
      if (!newVideoElsUsedForAudio.has(clipId)) {
        const videoEl = this.videoPool.get(clipId);
        if (videoEl) {
          this.setMediaElementGain(videoEl, 0, true);
        }
      }
    }
    this.videoElsUsedForAudio = newVideoElsUsedForAudio;

    // Pause inactive audio elements
    for (const [id, el] of this.audioEls) {
      if (!activeIds.has(id)) {
        el.pause();
      }
    }
  }

  private pauseAllAudio(): void {
    for (const el of this.audioEls.values()) {
      el.pause();
    }
    // Re-mute any video elements that were being used for audio
    for (const clipId of this.videoElsUsedForAudio) {
      const videoEl = this.videoPool.get(clipId);
      if (videoEl) {
        this.setMediaElementGain(videoEl, 0, true);
      }
    }
    this.videoElsUsedForAudio.clear();
  }

  // --- Mute/Solo ---

  private updateMutedTracks(): void {
    if (!this.timeline) return;
    const hasSolo = this.timeline.tracks.some((t) => t.solo);
    this.mutedTrackIds.clear();
    this.hiddenTrackIds.clear();
    for (const track of this.timeline.tracks) {
      if (track.visible === false) this.hiddenTrackIds.add(track.id);
      if (hasSolo ? !track.solo : track.muted) {
        this.mutedTrackIds.add(track.id);
      }
    }
    this.updateAudioGraph();
  }

  // --- Active Clips ---

  private getActiveClips(): ActiveClipEntry[] {
    if (!this.timeline) return [];
    const clips: ActiveClipEntry[] = [];
    const pushed = new Set<string>();
    for (const clip of this.timeline.clips) {
      if (this.mutedTrackIds.has(clip.trackId)) continue;
      if (
        this._currentTime >= clip.startTime &&
        this._currentTime < clipEndTime(clip)
      ) {
        const asset = this.assetMap.get(clip.assetId);
        if (asset) {
          clips.push({ clip, asset });
          pushed.add(clip.id);
        }
      }
    }
    // 剪映式骑缝转场：窗口覆盖到的相邻片段即使还没/已经不"活跃"，
    // 也要在转场期间进入活跃集（交叉淡化需要两段同时可见，边缘用冻结帧）。
    for (const { transition, clipA, clipB } of this.getActiveOverlapTransitions()) {
      void transition;
      for (const c of [clipA, clipB]) {
        // 只拉画面层进活跃集；音频不参与骑缝提前激活（音频在交界硬切，与剪映一致）
        if (pushed.has(c.id) || this.mutedTrackIds.has(c.trackId)) continue;
        if (!this.videoTrackIds.has(c.trackId)) continue;
        const asset = this.assetMap.get(c.assetId);
        if (asset) {
          clips.push({ clip: c, asset });
          pushed.add(c.id);
        }
      }
    }
    return clips;
  }

  private updateActiveClips(): void {
    const active = this.getActiveClips();
    const key = active.map((e) => e.clip.id).join(',');
    if (key !== this.prevActiveClipIds) {
      this.prevActiveClipIds = key;
      this.callbacks.onActiveClipsChange(active);
    }
  }

  // --- RAF Tick ---

  private tick = (now: number): void => {
    const prevTime = this._currentTime;
    const dt = ((now - this.lastFrameTime) / 1000) * this._speed;
    this.lastFrameTime = now;
    const duration = this.timeline?.duration ?? 0;
    let nextTime = this._currentTime + dt;

    const maxPlayback = duration + Math.max(30, duration * 0.5);
    if (nextTime >= maxPlayback) {
      if (this._loop) {
        nextTime = 0;
      } else {
        nextTime = maxPlayback;
        this.pause();
        this._currentTime = nextTime;
        this.callbacks.onTimeUpdate(nextTime);
        this.updateActiveClips();
        return;
      }
    }

    this._currentTime = nextTime;
    this.maybeFireSoundEffects(prevTime, nextTime);
    this.updateVideoPool();

    // Video sync every frame for smooth visuals
    this.syncVideo();

    // Throttle React state updates to ~30fps
    if (now - this.lastUIUpdate >= 33) {
      this.lastUIUpdate = now;
      this.callbacks.onTimeUpdate(nextTime);
      this.updateActiveClips();
    }

    // Keep audio tighter to the master timeline clock to reduce drift against native video.
    if (now - this.lastAudioSync >= 33) {
      this.lastAudioSync = now;
      this.syncAudio();
    }

    if (this._isPlaying) {
      this.rafId = requestAnimationFrame(this.tick);
    }
  };

  // --- Cleanup ---

  destroy(): void {
    this.pause();
    // Clean video pool
    for (const el of this.videoPool.values()) {
      el.pause();
      el.removeAttribute('src');
      this.clearMetadataTimeout(el);
      this.disconnectMediaAudioNode(el);
      el.remove();
    }
    this.videoPool.clear();

    // Clean audio
    for (const el of this.audioEls.values()) {
      el.pause();
      el.src = '';
      this.disconnectMediaAudioNode(el);
    }
    this.audioEls.clear();
    this.trackVolumes.clear();
    this.autoProxyAssetIds.clear();
    this.autoProxyPendingAssetIds.clear();
    this.proxyRequestTimestamps.clear();
    this.playbackHealth.clear();
    this.videoElsUsedForAudio.clear();
    this.audioContainer?.remove();
    this.audioContainer = null;
    this.audioContext?.close().catch(() => {});
    this.audioContext = null;
    this.mediaAudioNodes.clear();

    this.clearMetadataPreloadCache();
  }
}
