/**
 * 多视频轨导出合成（画中画）：ffmpeg graph 规划（纯函数，可在 vitest 直接测）。
 *
 * 模型见 multi-track-plan.ts：主轨顺序 concat（空隙插黑底），叠加轨 overlay 按
 * enable 时间窗贴上去；视频轨片段一律静音（剪映画中画默认无声），
 * 成片音频 = 音频轨片段 + 音效 lavfi，amix(duration=longest) 混合。
 * 单轨时间轴（无叠加轨、无空隙）由调用方走原顺序 concat 路径，不经此模块。
 */
import { audioFxToFFmpeg } from './audio-fx';
import { volumeKeyframes, volumeExprFromKeys } from './audio-keys';
import { curvesToFFmpeg, highlightsShadowsFadeToFFmpeg, parseCurves } from './color-grades';
import { colorEqFilterForClip, colorKeyframeMidpoint, colorKeyframes } from './color-keys';
import { hasPerspective3d, perspective3dFilterExpr } from './perspective3d';
import { vidstabTransformFilter, vidstabDetectFilter, stabTrfName, type StabilizeJob } from './stabilize';
import { frameInterpolationActive, minterpolateFilter } from './frame-interp';
import { duckWindowsForClip, duckEnvelopeExpr, type DuckWindow } from './ducking-export';
import { maskToFFmpeg } from './mask-export';
import { colorWheelsToFFmpeg, parseColorWheels, lutToFFmpeg } from './color-wheels';
import { planTrackLayout } from './multi-track-plan';
import { planXfadeEdges, buildXfadeGraph } from './xfade-plan';

/** preload/electron.d.ts 导出载荷里的片段结构（与 ExportParams.clips 元素一致） */
export interface ExportClipPayload {
  id?: string;
  inputPath: string;
  startTime: number;
  duration: number;
  trimStart: number;
  speed: number;
  volume: number;
  type: 'video' | 'audio' | 'image';
  /** 视频轨在轨道数组中的下标（小=底层）；undefined=旧载荷，视为同一主轨 */
  trackOrder?: number;
  fadeIn?: number;
  fadeOut?: number;
  opacity?: number;
  temperature?: number;
  highlights?: number;
  shadows?: number;
  fadeAmount?: number;
  speedMode?: 'normal' | 'curve';
  voiceMode?: string;
  cutoutMode?: string;
  cutoutBgColor?: string;
  soundEffect?: string;
  pitch?: number;
  pan?: number;
  keyframes?: Array<{ time: number; property: string; value: number }>;
  denoise?: boolean; eqLow?: number; eqMid?: number; eqHigh?: number; compress?: boolean; reverb?: number;
  cropTop?: number; cropBottom?: number; cropLeft?: number; cropRight?: number; blur?: number; sharpen?: number;
  /** 9O 防抖强度：1=推荐 2=最稳（导出 vidstab 双遍；trf 文件由 IPC 层预扫描生成） */
  stabilize?: 0 | 1 | 2;
  frameInterpolation?: 0 | 1 | 2;
  /** 9R 蒙版（导出真渲染 geq 乘遮罩；预览=CSS 近似同源语义） */
  maskType?: string;
  maskFeather?: number;
  maskInvert?: boolean;
  /** 9Q 该片段所在轨开启自动闪避（音乐轨） */
  trackDucking?: boolean;
  /** 9Q 该片段所在轨是对话避让目标 */
  trackIsDuckTarget?: boolean;
  colorPreset?: string; curves?: string;
  colorWheels?: string; lutPath?: string;
  flipH?: boolean;
  flipV?: boolean;
  posX?: number;
  posY?: number;
  scale?: number;
  rotation?: number;
  animIn?: string;
  animOut?: string;
  animDuration?: number;
  brightness?: number;
  contrast?: number;
  saturate?: number;
  mixMode?: string;
  rotateX?: number;
  rotateY?: number;
  /** 主轨视频片段是否携带自身音轨（无有效联动音频片段时=true）；多轨音频规划用 */
  includeOwnAudio?: boolean;
  /** 所在轨静音（预览 mutedTrackIds 对齐） */
  trackMuted?: boolean;
  /** 所在轨音量（预览 track.volume 对齐） */
  trackVolume?: number;
}

/**
 * 单片段画面滤镜链（原 exports.ts 内联块搬移至此，单轨/多轨共用）。
 * headPad/tailPad = 9F xfade 冻结补长（多轨模式传 0）。
 */
export function buildClipVisualFilters(
  clip: ExportClipPayload,
  opts: { fps: number; presetScale: number; speed: number; fadeIn: number; fadeOut: number; segDur: number; headPad: number; tailPad: number; alphaOpacity?: boolean; stabTrf?: string; stabLevel?: 1 | 2; frameInterpolation?: 0 | 1 | 2 },
): string[] {
  const { fps, presetScale, speed, fadeIn, fadeOut, segDur, headPad, tailPad, alphaOpacity } = opts;
  const videoFilters: string[] = [];
  if (speed !== 1) videoFilters.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
  // 9O 防抖：transform 紧跟 setpts（源像素上稳定，再走缩放/旋转等几何；trf 由第一遍 detect 生成）
  if (opts.stabTrf) videoFilters.push(vidstabTransformFilter(opts.stabTrf, opts.stabLevel ?? 1));
  // 9R 蒙版真渲染：遮罩函数乘 RGB(+alpha)。放在几何之前（CSS 语义：mask 作用元素盒，transform 连遮罩一起变换）。
  {
    const featherKeys = (clip.keyframes ?? []).filter((k) => k.property === 'maskFeather');
    const feather = featherKeys.length > 0
      ? featherKeys[Math.floor(featherKeys.length / 2)]!.value
      : (clip.maskFeather ?? 0);
    videoFilters.push(...maskToFFmpeg(clip.maskType, feather, clip.maskInvert, { alpha: !!alphaOpacity }));
  }
  if (presetScale !== 1) videoFilters.push(`scale=iw*${presetScale.toFixed(4)}:ih*${presetScale.toFixed(4)}`);
  if (clip.flipH) videoFilters.push('hflip');
  if (clip.flipV) videoFilters.push('vflip');
  {
    const s = Math.max(0.1, Math.min(10, clip.scale ?? 1));
    const px = Math.max(-1, Math.min(1, clip.posX ?? 0));
    const py = Math.max(-1, Math.min(1, clip.posY ?? 0));
    if (Math.abs(s - 1) > 0.001 || px !== 0 || py !== 0) {
      videoFilters.push(`scale=trunc(iw*${s.toFixed(4)}/2)*2:trunc(ih*${s.toFixed(4)}/2)*2`);
      if (s >= 1) {
        // 与预览 CSS translate(+x=右) 同向：裁剪窗反向偏移
        const x = `(iw-iw/${s.toFixed(4)})/2-${px.toFixed(4)}*iw/${s.toFixed(4)}`;
        const y = `(ih-ih/${s.toFixed(4)})/2-${py.toFixed(4)}*ih/${s.toFixed(4)}`;
        videoFilters.push(`crop=w='iw/${s.toFixed(4)}':h='ih/${s.toFixed(4)}':x='${x}':y='${y}'`);
      } else {
        const padW = `trunc(iw/${s.toFixed(4)}/2)*2`;
        const padH = `trunc(ih/${s.toFixed(4)}/2)*2`;
        const x = `(ow-iw)/2+${px.toFixed(4)}*ow`;
        const y = `(oh-ih)/2+${py.toFixed(4)}*oh`;
        // 叠加轨：pad 填充透明（黑边不遮住主轨），主轨路径保持黑边（与预览黑底一致）
        if (alphaOpacity) videoFilters.push('format=yuva420p');
        videoFilters.push(`pad=w='${padW}':h='${padH}':x='${x}':y='${y}':color=${alphaOpacity ? 'black@0.0' : 'black'}`);
      }
    }
  }
  {
    const rot = clip.rotation ?? 0;
    if (Math.abs(rot) > 0.01) {
      if (alphaOpacity) videoFilters.push('format=yuva420p');
      videoFilters.push(`rotate=${(rot * Math.PI / 180).toFixed(5)}:fillcolor=${alphaOpacity ? 'black@0.0' : 'black'}`);
    }
  }
  {
    // 9N 3D 透视（剪映旋转 X/Y）：destination 四边形，帧尺寸不变，溢出裁掉（与剪映一致）
    if (hasPerspective3d(clip.rotateX, clip.rotateY)) {
      const pf = perspective3dFilterExpr(clip.rotateX, clip.rotateY);
      if (pf) {
        if (alphaOpacity) videoFilters.push('format=yuva420p');
        videoFilters.push(pf);
      }
    }
  }
  {
    const ct = Math.max(0, Math.min(0.45, clip.cropTop ?? 0));
    const cb = Math.max(0, Math.min(0.45, clip.cropBottom ?? 0));
    const cl = Math.max(0, Math.min(0.45, clip.cropLeft ?? 0));
    const cr = Math.max(0, Math.min(0.45, clip.cropRight ?? 0));
    if (ct + cb + cl + cr > 0.001) {
      videoFilters.push(`crop=w='iw*(1-${(cl + cr).toFixed(4)})':h='ih*(1-${(ct + cb).toFixed(4)})':x='iw*${cl.toFixed(4)}':y='ih*${ct.toFixed(4)}'`);
      videoFilters.push('scale=-2:-2');
    }
  }
  {
    // 9L 调色关键帧：亮度/对比/饱和走 eq 表达式逐帧（≥2 帧），色温 colorbalance 不支持表达式取中点插值
    const ceq = colorEqFilterForClip(clip);
    if (ceq.eq) videoFilters.push(ceq.evalFrame ? `${ceq.eq}:eval=frame` : ceq.eq);
    const tpKeys = colorKeyframes(clip.keyframes, 'temperature');
    const tp = tpKeys.length > 0 ? colorKeyframeMidpoint(tpKeys, 0, segDur / 2) : (clip.temperature ?? 0);
    if (Math.abs(tp) > 0.01) {
      const d = tp * 0.2;
      videoFilters.push(`colorbalance=rm=${d.toFixed(3)}:bm=${(-d).toFixed(3)}`);
    }
    const curvesFilter = curvesToFFmpeg(parseCurves(clip.curves) ?? undefined);
    if (curvesFilter) videoFilters.push(curvesFilter);
    // 9K 高光/阴影/褪色（真渲染 curves master 点串）
    const hsfFilter = highlightsShadowsFadeToFFmpeg(clip.highlights, clip.shadows, clip.fadeAmount);
    if (hsfFilter) videoFilters.push(hsfFilter);
    for (const wf of colorWheelsToFFmpeg(parseColorWheels(clip.colorWheels))) {
      videoFilters.push(wf);
    }
    const lutFilter = lutToFFmpeg(clip.lutPath);
    if (lutFilter) videoFilters.push(lutFilter);
  }
  {
    const bl = clip.blur ?? 0;
    if (bl > 0.05) videoFilters.push(`gblur=sigma=${(bl / 3).toFixed(3)}`);
    const sh = clip.sharpen ?? 0;
    if (sh > 0.01) {
      const amount = Math.round(sh * 2);
      videoFilters.push(`unsharp=5:5:${amount}:5:5:${Math.round(amount / 2)}`);
    }
  }
  {
    const animDur = Math.max(0.1, Math.min(5, clip.animDuration ?? 0.5));
    if (clip.animIn) videoFilters.push(`fade=t=in:st=0:d=${animDur.toFixed(3)}`);
    if (clip.animOut) videoFilters.push(`fade=t=out:st=${Math.max(0, segDur - animDur).toFixed(3)}:d=${animDur.toFixed(3)}`);
  }
  const opacity = clip.opacity ?? 1;
  if (opacity < 0.999) {
    const o = Math.max(0, opacity).toFixed(4);
    // 叠加轨：透明度走 alpha（真半透明叠加）；单轨/主轨：乘黑底近似
    videoFilters.push(alphaOpacity ? `format=yuva420p,colorchannelmixer=aa=${o}` : `colorchannelmixer=rr=${o}:gg=${o}:bb=${o}`);
  }
  if (clip.cutoutMode === 'bg' && clip.cutoutBgColor) {
    const hex = clip.cutoutBgColor.replace('#', '');
    videoFilters.push(alphaOpacity
      ? `chromakey=0x${hex}:0.12:0.05,format=yuva420p,colorchannelmixer=aa=0`
      : `chromakey=0x${hex}:0.12:0.05,format=yuva420p,colorchannelmixer=aa=0,format=yuv420p`);
  }
  if (clip.mixMode === 'multiply') {
    videoFilters.push(`curves=all='0/0 0.5/0.25 1/1'`);
  } else if (clip.mixMode === 'screen') {
    videoFilters.push(`curves=all='0/0 0.5/0.75 1/1'`);
  } else if (clip.mixMode === 'overlay') {
    videoFilters.push(`eq=contrast=1.25`);
  }
  // 9P 智能补帧：慢放+开档时用 minterpolate 直接补到输出帧率（含 fps 重采样语义）
  if (frameInterpolationActive(opts.frameInterpolation, speed)) {
    videoFilters.push(minterpolateFilter(opts.frameInterpolation as 1 | 2, fps));
  } else {
    videoFilters.push(`fps=${fps}`);
  }
  {
    const hp = headPad > 0.005 ? headPad : 0;
    const tp2 = tailPad > 0.005 ? tailPad : 0;
    if (hp > 0 || tp2 > 0) {
      const parts: string[] = [];
      if (hp > 0) parts.push(`start_mode=clone:start_duration=${hp.toFixed(4)}`);
      if (tp2 > 0) parts.push(`stop_mode=clone:stop_duration=${tp2.toFixed(4)}`);
      videoFilters.push(`tpad=${parts.join(':')}`);
    }
    if (fadeIn > 0) videoFilters.push(`fade=t=in:st=${hp.toFixed(4)}:d=${fadeIn.toFixed(3)}`);
    if (fadeOut > 0) videoFilters.push(`fade=t=out:st=${Math.max(0, hp + segDur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  }
  return videoFilters;
}

/** 单片段音频滤镜链（变速/音调/效果链/音量包络/声像/淡入淡出；不含输入裁剪） */
export function buildClipAudioFilters(
  clip: ExportClipPayload,
  opts: { speed: number; fadeIn: number; fadeOut: number; segDur: number; duckWindows?: DuckWindow[] },
): string[] {
  const { speed, fadeIn, fadeOut, segDur } = opts;
  const volume = clip.volume ?? 1;
  const audioFilters: string[] = [];
  if (speed !== 1) {
    if ((clip.speedMode ?? 'normal') === 'curve') {
      if (speed > 2) audioFilters.push(`atempo=2,atempo=${(speed / 2).toFixed(4)}`);
      else if (speed < 0.5) audioFilters.push(`atempo=0.5,atempo=${(speed / 0.5).toFixed(4)}`);
      else audioFilters.push(`atempo=${speed}`);
    } else {
      audioFilters.push(`aresample=48000,asetrate=48000*${speed},aresample=48000`);
    }
  }
  const pitch = clip.pitch ?? 1;
  if (Math.abs(pitch - 1) > 0.01) {
    const pp = Math.max(0.5, Math.min(2, pitch));
    audioFilters.push(`aresample=48000,asetrate=48000*${pp.toFixed(3)},aresample=48000,atempo=${(1 / pp).toFixed(3)}`);
  }
  const fxChain = audioFxToFFmpeg(
    { denoise: clip.denoise, eqLow: clip.eqLow, eqMid: clip.eqMid, eqHigh: clip.eqHigh, compress: clip.compress, reverb: clip.reverb },
    clip.voiceMode,
  );
  if (fxChain) audioFilters.push(fxChain);
  const volKeys = volumeKeyframes(clip.keyframes as never);
  if (volKeys.length >= 2) {
    const expr = volumeExprFromKeys(volKeys, volume);
    if (expr) audioFilters.push(`volume='${expr}':eval=frame`);
  } else if (volKeys.length === 1) {
    audioFilters.push(`volume=${(volKeys[0]!.value * volume).toFixed(4)}`);
  } else if (volume !== 1) {
    audioFilters.push(`volume=${volume}`);
  }
  // 9Q 自动闪避：对话轨有声时整段压低到 30%（250ms 梯形斜坡，与预览引擎一致）。
  // 放在音量关键帧之后 → 两个 volume 表达式滤镜相乘，关键帧包络仍有效。
  if (opts.duckWindows && opts.duckWindows.length > 0) {
    const dExpr = duckEnvelopeExpr(opts.duckWindows);
    if (dExpr) audioFilters.push(`volume='${dExpr}':eval=frame`);
  }
  const panV = clip.pan ?? 0;
  if (panV !== 0) {
    const lg = panV > 0 ? (1 - panV).toFixed(3) : '1';
    const rg = panV < 0 ? (1 + panV).toFixed(3) : '1';
    audioFilters.push(`aformat=channel_layouts=stereo,pan=stereo|c0=${lg}*c0|c1=${rg}*c1`);
  }
  if (fadeIn > 0) audioFilters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
  if (fadeOut > 0) audioFilters.push(`afade=t=out:st=${Math.max(0, segDur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  return audioFilters;
}

/** 输入规格（-ss/-t/-i 由调用方按此顺序 push） */
export interface InputSpec {
  path: string;
  ss: number;
  /** -t 秒数（源素材时间 = 时间线时长 × speed）；0 = 不加 -t（lavfi 音效自带时长） */
  t: number;
  /** true = lavfi 合成输入（-f lavfi -i <path>） */
  lavfi?: boolean;
}

export interface MultiTrackGraph {
  inputs: InputSpec[];
  filterParts: string[];
  videoLabel: string;
  audioLabel: string;
  totalDuration: number;
  /** 9O 防抖：filterParts 里引用 <trfName> 的双遍任务（IPC 层第一遍跑 detect，第二遍主跑 transform） */
  stabJobs: StabilizeJob[];
}

const EPS = 0.01;


/**
 * 多轨 graph：inputs 顺序 = 主轨(按时间) → 叠加轨(自下而上) → 音频轨 → 音效 lavfi。
 * canvas = 成片画幅（黑底段/overlay 归一化用）。
 */
export function buildMultiTrackGraph(
  visualClips: ExportClipPayload[],
  audioClips: ExportClipPayload[],
  sfx: Array<{ clip: ExportClipPayload; lavfi: string }>,
  opts: { fps: number; presetScale: number; canvas: { w: number; h: number }; jobId?: string; transitions?: Array<{ type: string; duration: number; clipAId: string; clipBId?: string }> },
): MultiTrackGraph {
  const { fps, presetScale, canvas } = opts;
  const graphId = opts.jobId ?? 'g0';
  const stabJobs: StabilizeJob[] = [];
  const idOf = (c: ExportClipPayload, i: number) => c.id ?? `__c${i}`;
  const idMap = new Map<string, ExportClipPayload>();
  visualClips.forEach((c, i) => idMap.set(idOf(c, i), c));

  const layout = planTrackLayout(visualClips.map((c, i) => ({
    id: idOf(c, i),
    trackOrder: c.trackOrder ?? 0,
    startTime: c.startTime,
    duration: c.duration,
  })));

  const filterParts: string[] = [];
  const inputs: InputSpec[] = [];

  // 主轨片段 + 空隙 → concat（v=1:a=0，视频轨一律静音）
  const baseClips = layout.baseClipIds.map((id) => idMap.get(id)!);
  // 空隙按时间分配到"其后"的主轨片段前；片尾空隙单独补
  const gapsOrdered = [...layout.baseGaps].sort((a, b) => a.start - b.start);
  const gapBeforeByIndex = new Map<number, number[]>();
  {
    let prevEnd = 0;
    baseClips.forEach((c, k) => {
      const list = gapsOrdered.filter((g) => g.start >= prevEnd - EPS && g.start <= c.startTime + EPS && g.start + g.duration <= c.startTime + EPS);
      if (list.length > 0) gapBeforeByIndex.set(k, list.map((g) => g.duration));
      prevEnd = Math.max(prevEnd, c.startTime + c.duration);
    });
    const tailGapDur = layout.totalDuration - prevEnd;
    if (tailGapDur > EPS) gapBeforeByIndex.set(baseClips.length, [tailGapDur]);
  }

  // 主轨交界转场：与单轨路径同一 xfade 规划（组内冻结补长 + 链式 xfade，组折叠成 [xgN]）
  const xg = (() => {
    const infos = baseClips.map((c, k) => ({ id: layout.baseClipIds[k]!, startTime: c.startTime, duration: c.duration }));
    const edges = planXfadeEdges(infos, opts.transitions ?? []);
    return buildXfadeGraph(baseClips.map((c) => c.duration), edges);
  })();

  // 分段：v/a 成对（concat 要求 [v][a] 交替）；clipIdx=undefined 表示黑底空隙
  // 9Q 对话轨区间（避让目标、未静音轨上有声片段）：所有开启 ducking 的轨统一避让这些区间
  const dialogueIntervals: Array<[number, number]> = [...visualClips, ...audioClips]
    .filter((c) => c.trackIsDuckTarget && !c.trackMuted && c.type !== 'image' && !c.soundEffect)
    .map((c) => [c.startTime + Math.min(c.fadeIn ?? 0, 0.25), c.startTime + c.duration] as [number, number]);
  const segs: Array<{ v: string; a: string; clipIdx?: number }> = [];
  let silenceSeq = 0;
  const emitGap = (dur: number) => {
    const lbl = `vG${silenceSeq}`;
    const albl = `aG${silenceSeq}`;
    silenceSeq += 1;
    filterParts.push(`color=c=black:s=${canvas.w}x${canvas.h}:r=${fps}:d=${dur.toFixed(4)},setsar=1,format=yuv420p[${lbl}]`);
    filterParts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${dur.toFixed(4)}[${albl}]`);
    segs.push({ v: `[${lbl}]`, a: `[${albl}]` });
  };
  baseClips.forEach((clip, k) => {
    for (const gd of gapBeforeByIndex.get(k) ?? []) emitGap(gd);
    const idx = inputs.length;
    inputs.push({ path: clip.inputPath, ss: clip.trimStart, t: clip.duration * (clip.speed || 1) });
    const stabLevel = (clip.stabilize === 1 || clip.stabilize === 2) ? clip.stabilize : 0;
    const stabTrf = stabLevel ? stabTrfName(graphId, idx) : undefined;
    if (stabTrf) stabJobs.push({ inputIndex: idx, trfName: stabTrf, level: stabLevel as 1 | 2 });
    const chain = buildClipVisualFilters(clip, { fps, presetScale, speed: clip.speed || 1, fadeIn: clip.fadeIn ?? 0, fadeOut: clip.fadeOut ?? 0, segDur: clip.duration, headPad: xg.headPad[k] ?? 0, tailPad: xg.tailPad[k] ?? 0, stabTrf, stabLevel: stabLevel as 1 | 2, frameInterpolation: clip.frameInterpolation });
    chain.push(`scale=${canvas.w}:${canvas.h}:force_original_aspect_ratio=disable`, 'setsar=1', 'format=yuv420p');
    filterParts.push(`[${idx}:v]${chain.join(',')}[vB${k}]`);
    // 自带声主轨片段 → [aB k]；轨静音/有有效联动音频时的视频自带声去重 → 等长静音
    if (clip.trackMuted || !clip.includeOwnAudio) {
      filterParts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${clip.duration.toFixed(4)}[aB${k}]`);
      segs.push({ v: `[vB${k}]`, a: `[aB${k}]`, clipIdx: k });
    } else {
      const tv = clip.trackVolume ?? 1;
      let af = buildClipAudioFilters(clip, { speed: clip.speed || 1, fadeIn: clip.fadeIn ?? 0, fadeOut: clip.fadeOut ?? 0, segDur: clip.duration,
        duckWindows: clip.trackDucking ? duckWindowsForClip(dialogueIntervals, clip.startTime, clip.duration) : undefined });
      if (Math.abs(tv - 1) > 0.001) af = af.concat(`volume=${tv.toFixed(4)}`);
      if (af.length === 0) af = ['anull'];
      filterParts.push(`[${idx}:a]${af.join(',')},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[aB${k}]`);
      segs.push({ v: `[vB${k}]`, a: `[aB${k}]`, clipIdx: k });
    }
  });
  for (const gd of gapBeforeByIndex.get(baseClips.length) ?? []) emitGap(gd);
  {
    // 组折叠：xfade 组内片段段（v 折 [xgN]，a concat 成 [agN]，时长守恒硬切）；空隙不参与组
    const groupOf = new Map<number, number>();
    xg.groups.forEach((g, gi) => g.indices.forEach((idx) => groupOf.set(idx, gi)));
    xg.groups.forEach((g, gi) => {
      for (let m = 0; m < g.chain.length; m++) {
        const out = m === g.chain.length - 1 ? `[xg${gi}]` : `[xg${gi}x${m}]`;
        const left = m === 0 ? `[vB${g.indices[m]}]` : `[xg${gi}x${m - 1}]`;
        const right = `[vB${g.indices[m + 1]}]`;
        const c = g.chain[m]!;
        filterParts.push(
          `${left}${right}xfade=transition=${c.transition}:duration=${c.duration.toFixed(3)}:offset=${c.offset.toFixed(3)}${out}`,
        );
      }
    });
    const concatInputs: string[] = [];
    const emittedG = new Set<number>();
    for (const seg of segs) {
      if (seg.clipIdx === undefined) { concatInputs.push(seg.v + seg.a); continue; }
      const gi = groupOf.get(seg.clipIdx);
      if (gi === undefined) { concatInputs.push(seg.v + seg.a); continue; }
      if (!emittedG.has(gi)) {
        const g = xg.groups[gi]!;
        const aLabels = g.indices.map((idx) => `[aB${idx}]`).join('');
        filterParts.push(`${aLabels}concat=n=${g.indices.length}:v=0:a=1[ag${gi}]`);
        concatInputs.push(`[xg${gi}][ag${gi}]`);
        emittedG.add(gi);
      }
    }
    filterParts.push(`${concatInputs.join('')}concat=n=${concatInputs.length}:v=1:a=1[mv][ma]`);
  }

  // 叠加轨：同链 + 时间窗位移 + yuva（透明度/抠像走 alpha），overlay enable 定位
  let curV = '[mv]';
  layout.overlayClipIds.forEach((id, j) => {
    const clip = idMap.get(id)!;
    const idx = inputs.length;
    inputs.push({ path: clip.inputPath, ss: clip.trimStart, t: clip.duration * (clip.speed || 1) });
    const stabLevel = (clip.stabilize === 1 || clip.stabilize === 2) ? clip.stabilize : 0;
    const stabTrf = stabLevel ? stabTrfName(graphId, idx) : undefined;
    if (stabTrf) stabJobs.push({ inputIndex: idx, trfName: stabTrf, level: stabLevel as 1 | 2 });
    const chain = buildClipVisualFilters(clip, { fps, presetScale, speed: clip.speed || 1, fadeIn: 0, fadeOut: 0, segDur: clip.duration, headPad: 0, tailPad: 0, alphaOpacity: true, stabTrf, stabLevel: stabLevel as 1 | 2, frameInterpolation: clip.frameInterpolation });
    chain.push(`scale=${canvas.w}:${canvas.h}:force_original_aspect_ratio=disable`, 'setsar=1', 'format=yuva420p', `setpts=PTS-STARTPTS+${clip.startTime.toFixed(4)}/TB`);
    filterParts.push(`[${idx}:v]${chain.join(',')}[oV${j}]`);
    const out = j === layout.overlayClipIds.length - 1 ? '[mov]' : `[ov${j}]`;
    filterParts.push(
      `${curV}[oV${j}]overlay=enable='between(t,${clip.startTime.toFixed(4)},${(clip.startTime + clip.duration).toFixed(4)})':eof_action=pass${out}`,
    );
    curV = out;
  });
  if (layout.overlayClipIds.length === 0) {
    // 没有叠加轨（只有空隙的多轨场景）：改名统一
    filterParts.push(`[mv]null[mov]`);
    curV = '[mov]';
  }

  // 音频 = 主音轨 [ma] + 音频轨片段（adelay 定位） + 音效 lavfi，amix(duration=longest) 混合；叠加轨不出声
  const amixInputs: string[] = ['[ma]'];
  audioClips.forEach((clip, j) => {
    const idx = inputs.length;
    inputs.push({ path: clip.inputPath, ss: clip.trimStart, t: clip.duration * (clip.speed || 1) });
    let af = buildClipAudioFilters(clip, { speed: clip.speed || 1, fadeIn: clip.fadeIn ?? 0, fadeOut: clip.fadeOut ?? 0, segDur: clip.duration,
      duckWindows: clip.trackDucking ? duckWindowsForClip(dialogueIntervals, clip.startTime, clip.duration) : undefined });
    if (clip.trackMuted) af = [`volume=0`];
    else if (af.length === 0) af = ['anull'];
    else if (clip.trackVolume !== undefined && Math.abs(clip.trackVolume - 1) > 0.001) {
      af = af.concat(`volume=${clip.trackVolume.toFixed(4)}`);
    }
    const delayMs = Math.max(0, Math.round(clip.startTime * 1000));
    const head = clip.type === 'image'
      ? `anullsrc=r=48000:cl=stereo,atrim=duration=${clip.duration.toFixed(4)}`
      : `[${idx}:a]${af.join(',')}`;
    filterParts.push(`${head},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs}[aA${j}]`);
    amixInputs.push(`[aA${j}]`);
  });

  // 音效 lavfi（挂主轨片段，delay=片段 startTime）
  sfx.forEach((s, j) => {
    const idx = inputs.length;
    inputs.push({ path: s.lavfi, ss: 0, t: 0, lavfi: true });
    const delayMs = Math.max(0, Math.round(s.clip.startTime * 1000));
    filterParts.push(`[${idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=1.2[aS${j}]`);
    amixInputs.push(`[aS${j}]`);
  });

  let audioLabel: string;
  if (amixInputs.length === 1) {
    audioLabel = '[ma]';
  } else {
    filterParts.push(`${amixInputs.join('')}amix=inputs=${amixInputs.length}:duration=longest:normalize=0[outa]`);
    audioLabel = '[outa]';
  }

  return {
    inputs,
    filterParts,
    videoLabel: curV,
    audioLabel,
    totalDuration: layout.totalDuration,
    stabJobs,
  };
}

/** 是否应走多轨合成：存在叠加轨片段（trackOrder>0）或主轨空隙 */
export function needsMultiTrack(visualClips: ExportClipPayload[]): boolean {
  const layout = planTrackLayout(visualClips.map((c, i) => ({
    id: c.id ?? `__c${i}`,
    trackOrder: c.trackOrder ?? 0,
    startTime: c.startTime,
    duration: c.duration,
  })));
  return layout.overlayClipIds.length > 0 || layout.baseGaps.length > 0;
}
