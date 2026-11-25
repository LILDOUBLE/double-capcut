import { ipcMain, BrowserWindow } from 'electron';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { getFfmpegPath, getFfprobePath } from '../lib/ffmpeg-paths.js';
import {
  SOUND_EFFECT_PRESETS,
  soundEffectLavfi,
  type SoundEffectPreset,
} from '@/lib/editor/sound-effects';
import { audioFxToFFmpeg } from '@/lib/editor/audio-fx';
import { volumeKeyframes, volumeExprFromKeys } from '@/lib/editor/audio-keys';
import { curvesToFFmpeg, highlightsShadowsFadeToFFmpeg, parseCurves } from '@/lib/editor/color-grades';
import { colorEqFilterForClip, colorKeyframeMidpoint, colorKeyframes } from '@/lib/editor/color-keys';
import { hasPerspective3d, perspective3dFilterExpr } from '@/lib/editor/perspective3d';
import { colorWheelsToFFmpeg, parseColorWheels, lutToFFmpeg } from '@/lib/editor/color-wheels';
import { planXfadeEdges, buildXfadeGraph } from '@/lib/editor/xfade-plan';
import { buildMultiTrackGraph, type ExportClipPayload } from '@/lib/editor/multi-track-export';
import { planTrackLayout } from '@/lib/editor/multi-track-plan';
import { probeVideoFrameSize } from '../lib/video-frame-size.js';
import { buildAssDocument } from '@/lib/editor/subtitle-style';
import { vidstabDetectFilter, vidstabTransformFilter, stabTrfName, type StabilizeJob } from '@/lib/editor/stabilize';
import { maskToFFmpeg } from '@/lib/editor/mask-export';
import { frameInterpolationActive, minterpolateFilter } from '@/lib/editor/frame-interp';
import type { SubtitleStyle } from '@/types/timeline';

interface ExportSubtitleCue {
  start: number;
  end: number;
  text: string;
  /** 卡拉OK：词级时间（绝对时间线秒）；导出转 ASS \k 逐字点亮 */
  words?: Array<{ word: string; start: number; end: number }>;
  karaoke?: boolean;
  /** 9G: 单条文字样式（预览/导出 ASS 同源） */
  style?: SubtitleStyle;
}

interface ExportParams {
  /** 9I 视频编码器：auto=优先 NVENC 失败回退 x264；nvenc=硬件；x264=软件 */
  encoder?: 'auto' | 'nvenc' | 'x264';
  preset?: 'draft' | 'standard' | 'high';
  fps?: number;
  outputPath?: string;
  // Timeline data for rendering
  clips: Array<{
    id?: string;
    inputPath: string;
    startTime: number;
    duration: number;
    trimStart: number;
    speed: number;
    volume: number;
    type: 'video' | 'audio' | 'image';
    /** 视频轨在轨道数组中的下标（小=底层）；多轨导出合成用 */
    trackOrder?: number;
    fadeIn?: number;
    fadeOut?: number;
    opacity?: number;
    temperature?: number;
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
    colorPreset?: string; curves?: string;
    colorWheels?: string; lutPath?: string;
    highlights?: number; shadows?: number; fadeAmount?: number;
    flipH?: boolean;
    flipV?: boolean;
    posX?: number;
    posY?: number;
    scale?: number;
    rotation?: number;
    rotateX?: number;
    rotateY?: number;rotateX?: number;
    stabilize?: 0 | 1 | 2;
    maskType?: string;
    maskFeather?: number;
    maskInvert?: boolean;
    frameInterpolation?: 0 | 1 | 2;
    animIn?: string;
    animOut?: string;
    animDuration?: number;
    brightness?: number;
    contrast?: number;
    saturate?: number;
  }>;
  totalDuration: number;
  subtitles?: ExportSubtitleCue[];
  /** 时间轴转场（画面 xfade 真渲染用） */
  transitions?: Array<{ type: string; duration: number; clipAId: string; clipBId?: string }>;
}

interface ExportJob {
  id: string;
  status: 'queued' | 'rendering' | 'complete' | 'failed';
  progress: number;
  preset: string;
  fps: number;
  outputUrl?: string;
  fileSize?: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

const PRESETS = {
  draft: { crf: 28, scale: 0.5 },
  standard: { crf: 20, scale: 1 },
  high: { crf: 16, scale: 1 },
} as const;

const exportJobs = new Map<string, ExportJob>();
const activeProcesses = new Map<string, ChildProcess>();

function broadcastProgress(jobId: string, progress: number): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('export:progress', { jobId, progress });
  }
}

function parseTimeProgress(line: string, totalDuration: number): number | null {
  // ffmpeg outputs: time=00:01:23.45
  const match = line.match(/time=(\d+):(\d+):(\d+)\.(\d+)/);
  if (!match) return null;
  const hours = parseInt(match[1], 10);
  const mins = parseInt(match[2], 10);
  const secs = parseInt(match[3], 10);
  const frac = parseInt(match[4], 10) / 100;
  const currentTime = hours * 3600 + mins * 60 + secs + frac;
  return totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;
}

/** 9O 防抖第一遍：跑一条 ffmpeg 到结束（-f null 丢弃输出）；失败/超时返回 false，绝不卡死主导出。 */
function runFfmpegPass(jobId: string, ffmpegPath: string, passArgs: string[], cwd: string, timeoutMs = 15 * 60 * 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, passArgs, { cwd });
    activeProcesses.set(`${jobId}#detect`, proc);
    let stderrTail = '';
    proc.stderr?.on('data', (d: Buffer) => { stderrTail = (stderrTail + d.toString()).slice(-1024); });
    const timer = setTimeout(() => { try { proc.kill(); } catch { /* ignore */ } resolve(false); }, timeoutMs);
    proc.on('close', (code) => {
      clearTimeout(timer);
      activeProcesses.delete(`${jobId}#detect`);
      if (code !== 0) console.error(`[export:${jobId}] vidstab detect pass failed (code ${code}):`, stderrTail.slice(-400));
      resolve(code === 0);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      activeProcesses.delete(`${jobId}#detect`);
      console.error(`[export:${jobId}] vidstab detect pass spawn error:`, err);
      resolve(false);
    });
  });
}

async function renderWithFfmpeg(jobId: string, params: ExportParams): Promise<void> {
  const job = exportJobs.get(jobId);
  if (!job) return;

  const ffmpegPath = getFfmpegPath();
  const preset = PRESETS[params.preset || 'standard'] || PRESETS.standard;
  const fps = params.fps || 30;
  const outputPath = params.outputPath || path.join(process.cwd(), `export_${jobId}.mp4`);

  // Update job status
  exportJobs.set(jobId, { ...job, status: 'rendering' });

  // Filter to only video/image clips with valid paths
  const videoClips = params.clips.filter(
    (c) => (c.type === 'video' || c.type === 'image') && c.inputPath,
  );

  if (videoClips.length === 0) {
    exportJobs.set(jobId, { ...job, status: 'failed', error: 'No video clips to export' });
    return;
  }

  // 多视频轨/画中画导出合成：叠加轨 overlay + 主轨空隙黑底 + 音频轨 amix。
  // 单轨时间轴（无叠加轨、无空隙）走下面原有顺序 concat 路径，行为零变化。
  {
    const layout = planTrackLayout(videoClips.map((c, i) => ({
      id: c.id ?? `__c${i}`, trackOrder: c.trackOrder ?? 0, startTime: c.startTime, duration: c.duration,
    })));
    // 新载荷（带 trackOrder）一律走多轨合成路径：主轨 concat 时间定位 + 空隙黑底 + 叠加轨 overlay + 音频轨 amix（旧路径丢 BGM/联动音频双画面）；
    // 旧载荷（diag/EXPORT_XFADE_FILE，无 trackOrder）仅画中画时走新路径；EXPORT_LEGACY_CONCAT 强制回退对照
    const orderedPayload = videoClips.every((c) => c.trackOrder !== undefined);
    const useMultiTrack = orderedPayload
      ? !process.env.EXPORT_LEGACY_CONCAT
      : layout.overlayClipIds.length > 0;
    if (useMultiTrack) {
      {
        // 成片画幅：主轨首个视频片段实测尺寸，兜底 1920x1080（均偶数）
        let canvas = { w: 1920, h: 1080 };
        const probeTarget = videoClips.find((c) => c.type === 'video') ?? videoClips[0];
        if (probeTarget) {
          const size = await probeVideoFrameSize({ ffprobePath: getFfprobePath(), filePath: probeTarget.inputPath });
          if (size && size.width > 2 && size.height > 2) {
            canvas = { w: size.width - (size.width % 2), h: size.height - (size.height % 2) };
          }
        }
        const audioOnly = params.clips.filter((c) => c.type === 'audio' && c.inputPath);
          const sfxClips: Array<{ clip: ExportClipPayload; lavfi: string }> = [];
          for (const c of videoClips) {
            const sp = SOUND_EFFECT_PRESETS.find((pp) => pp.id === c.soundEffect);
            if (sp) sfxClips.push({ clip: c, lavfi: soundEffectLavfi(sp) });
          }
          const g = buildMultiTrackGraph(
            videoClips as ExportClipPayload[], audioOnly as ExportClipPayload[], sfxClips,
            { fps, presetScale: preset.scale, canvas, jobId, transitions: params.transitions },
          );

          // 9O 防抖：主跑前先跑 detect 第一遍（每片段一条 -f null，写 trf 到输出目录）。
          // 任何一遍失败 → 该片段去抖降级（摘掉 transform，导出照常出片不失败）。
          if (g.stabJobs.length > 0) {
            const outDir = path.dirname(outputPath);
            for (const sj of g.stabJobs) {
              const inp = g.inputs[sj.inputIndex];
              const detArgs: string[] = [];
              if (inp.ss > 0) detArgs.push('-ss', String(inp.ss));
              detArgs.push('-t', String(inp.t));
              detArgs.push('-i', inp.path);
              detArgs.push('-filter_complex', `[0:v]${vidstabDetectFilter(sj.trfName, sj.level)}[dv]`, '-map', '[dv]', '-f', 'null', '-');
              const ok = await runFfmpegPass(jobId, ffmpegPath, detArgs, outDir);
              if (!ok) {
                const token = `vidstabtransform=input=${sj.trfName}`;
                for (let fi = 0; fi < g.filterParts.length; fi++) {
                  const fp = g.filterParts[fi]!;
                  const at = fp.indexOf(token);
                  if (at >= 0) {
                    let end = fp.indexOf(',', at);
                    if (end < 0) end = fp.indexOf('[', at);
                    g.filterParts[fi] = fp.slice(0, at) + fp.slice(end + 1);
                    break;
                  }
                }
                try { if (fs.existsSync(path.join(outDir, sj.trfName))) fs.unlinkSync(path.join(outDir, sj.trfName)); } catch { /* ignore */ }
              }
            }
          }
          // 字幕烧录（与单轨路径同款 ASS 相对路径方案）
          let mtVideoLabel = g.videoLabel;
          const mtSubs = (params.subtitles ?? []).filter((s) => s.text && s.text.trim() && s.end > s.start);
          if (mtSubs.length > 0) {
            const ass = buildAssDocument(mtSubs.map((c) => ({ start: c.start, end: c.end, text: c.text, karaoke: c.karaoke, words: c.words, style: c.style })));
            const assName = `.cinegen-subs-${jobId}.ass`;
            fs.writeFileSync(path.join(path.dirname(outputPath), assName), '\ufeff' + ass, 'utf-8');
            g.filterParts.push(`${mtVideoLabel}subtitles='${assName}'[mtsub]`);
            mtVideoLabel = '[mtsub]';
          }
          const mtArgs: string[] = [];
          for (const inp of g.inputs) {
            if (inp.lavfi) { mtArgs.push('-f', 'lavfi', '-i', inp.path); continue; }
            if (inp.ss > 0) mtArgs.push('-ss', String(inp.ss));
            mtArgs.push('-t', String(inp.t));
            mtArgs.push('-i', inp.path);
          }
          mtArgs.push('-filter_complex', g.filterParts.join(';'));
          mtArgs.push('-map', mtVideoLabel, '-map', g.audioLabel);
          mtArgs.push('-c:a', 'aac', '-b:a', '192k');
          const mtEncOrder: Array<'h264_nvenc' | 'libx264'> =
            params.encoder === 'x264' ? ['libx264'] : ['h264_nvenc', 'libx264'];
          const mtTotal = Math.max(g.totalDuration, 0.001);
          const runMt = (encIdx: number): Promise<void> => new Promise<void>((resolve, reject) => {
            const enc = mtEncOrder[encIdx] ?? 'libx264';
            const encArgs = enc === 'h264_nvenc'
              ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(preset.crf), '-b:v', '0']
              : ['-c:v', 'libx264', '-crf', String(preset.crf), '-preset', 'fast'];
            const proc = spawn(ffmpegPath, [...mtArgs, ...encArgs, '-y', outputPath], { cwd: path.dirname(outputPath) });
            activeProcesses.set(jobId, proc);
            let mtErr = '';
            proc.stderr?.on('data', (data: Buffer) => {
              mtErr += data.toString();
              const lines = mtErr.split('\r');
              const lastLine = lines[lines.length - 1] || lines[lines.length - 2];
              if (lastLine) {
                const progress = parseTimeProgress(lastLine, mtTotal);
                if (progress !== null) {
                  const updated = exportJobs.get(jobId);
                  if (updated) {
                    exportJobs.set(jobId, { ...updated, progress });
                    broadcastProgress(jobId, progress);
                  }
                }
              }
              if (mtErr.length > 2048) mtErr = mtErr.slice(-1024);
            });
            proc.on('close', (code) => {
              activeProcesses.delete(jobId);
              const cur = exportJobs.get(jobId);
              if (!cur) { resolve(); return; }
              if (code === 0) {
                let fileSize: number | undefined;
                try { fileSize = fs.statSync(outputPath).size; } catch { /* optional */ }
                exportJobs.set(jobId, { ...cur, status: 'complete', progress: 100, outputUrl: outputPath, fileSize, completedAt: new Date().toISOString() });
              } else if (enc === 'h264_nvenc' && encIdx + 1 < mtEncOrder.length && /nvenc|cuda|gpu/i.test(mtErr)) {
                mtErr = '';
                runMt(encIdx + 1).then(resolve, reject);
                return;
              } else {
                exportJobs.set(jobId, { ...cur, status: 'failed', error: `ffmpeg exited with code ${code}` });
              }
              resolve();
            });
            proc.on('error', (err) => {
              activeProcesses.delete(jobId);
              const errJob = exportJobs.get(jobId);
              if (errJob) exportJobs.set(jobId, { ...errJob, status: 'failed', error: err.message });
              reject(err);
            });
          });
          runMt(0).finally(() => {
            for (const sj of g.stabJobs) {
              try { const f = path.join(path.dirname(outputPath), sj.trfName); if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ }
            }
          });
          return;
      }
    }
  }

  // 9F：交界转场 → ffmpeg xfade 真渲染。冻结补长 + 链式 xfade，组输出时长守恒
  // （= 两/多片段时长之和），音频保持 concat 硬切，与剪映"画面转场不动音频"一致。
  // 诊断：EXPORT_XFADE_FILE 指定片段 JSON（{clips:[{id,inputPath,startTime,duration,trimStart,speed,volume,type}],transitions:[...]}）时走纯 xfade 快速路径，供自动化验证
  const xfadeDiagFile = process.env.EXPORT_XFADE_FILE;
  if (xfadeDiagFile) {
    const diag = JSON.parse(fs.readFileSync(xfadeDiagFile, 'utf8'));
    params.clips.forEach((c, i) => {
      if (c.inputPath === '__diag__') {
        const src = diag.clips[i];
        c.inputPath = src.inputPath; c.id = src.id; c.startTime = src.startTime;
        c.duration = src.duration; c.trimStart = src.trimStart; c.speed = src.speed;
        c.volume = src.volume; c.type = src.type;
      }
    });
    params.transitions = diag.transitions;
  }
  const xfadeGraph = (() => {
    const infos = videoClips.map((c, i) => ({
      id: c.id ?? `__v${i}`, startTime: c.startTime, duration: c.duration,
    }));
    const edges = planXfadeEdges(infos, params.transitions ?? []);
    return buildXfadeGraph(videoClips.map((c) => c.duration), edges);
  })();

  // 9O 防抖（单轨路径）：预扫描 detect 第一遍，失败的片段降级为不防抖
  const stabTrfNames: Array<string | undefined> = [];
  const stabLevels: Array<1 | 2 | undefined> = [];
  {
    const outDirStab = path.dirname(outputPath);
    for (let i = 0; i < videoClips.length; i++) {
      const c = videoClips[i]!;
      const lvl = (c.stabilize === 1 || c.stabilize === 2) ? (c.stabilize as 1 | 2) : 0;
      if (!lvl) continue;
      const trf = stabTrfName(jobId, i);
      const detArgs: string[] = [];
      if (c.trimStart > 0) detArgs.push('-ss', String(c.trimStart));
      detArgs.push('-t', String(c.duration * (c.speed || 1)));
      detArgs.push('-i', c.inputPath!);
      detArgs.push('-filter_complex', `[0:v]${vidstabDetectFilter(trf, lvl)}[dv]`, '-map', '[dv]', '-f', 'null', '-');
      const ok = await runFfmpegPass(jobId, ffmpegPath, detArgs, outDirStab);
      if (ok) { stabTrfNames[i] = trf; stabLevels[i] = lvl; }
    }
  }

  // Build ffmpeg args for sequential concat
  const args: string[] = [];

  // Input files with trim
  for (const clip of videoClips) {
    if (clip.trimStart > 0) {
      args.push('-ss', String(clip.trimStart));
    }
    // clip.duration 是时间线有效时长 D（clipEffectiveDuration）；
    // N 倍速要消耗的源素材秒数 = D * speed
    args.push('-t', String(clip.duration * (clip.speed || 1)));
    args.push('-i', clip.inputPath);
  }

  // 剪映"音效"：额外 lavfi 合成输入（跟随对应片段，导出时 amix 混入）
  const sfxPresets: Array<{ clipIndex: number; lavfi: string; duration: number }> = [];
  {
    videoClips.forEach((clip, i) => {
      const preset: SoundEffectPreset | undefined = SOUND_EFFECT_PRESETS.find(
        (p) => p.id === clip.soundEffect,
      );
      if (preset) {
        sfxPresets.push({ clipIndex: i, lavfi: soundEffectLavfi(preset), duration: preset.duration });
      }
    });
    for (const sfx of sfxPresets) {
      args.push('-f', 'lavfi', '-i', sfx.lavfi);
    }
  }

  // Filter complex for concat
  const filterParts: string[] = [];
  for (let i = 0; i < videoClips.length; i++) {
    const clip = videoClips[i];
    const speed = clip.speed || 1;
    const volume = clip.volume ?? 1;

    // Video processing
    const videoFilters: string[] = [];

    // 剪映式淡入淡出（传入的 clip.duration 已是时间线有效时长，滤镜链
    // 在 setpts/atempo 之后的局部时间轴即以此计）
    const fadeIn = Math.max(0, clip.fadeIn ?? 0);
    const fadeOut = Math.max(0, clip.fadeOut ?? 0);
    const segDur = clip.duration;

    // Speed adjustment
    if (speed !== 1) {
      videoFilters.push(`setpts=${(1 / speed).toFixed(4)}*PTS`);
    }
    // 9O 防抖：第二遍 transform（trf 由 runFfmpegPass detect 预扫描生成；detect 失败的片段在预扫描里已跳过注册）
    if (stabTrfNames[i]) videoFilters.push(vidstabTransformFilter(stabTrfNames[i]!, stabLevels[i]!));
    // 9R 蒙版真渲染（legacy 单轨路径；新载荷一律走多轨合成）
    {
      const featherKeys = clip.keyframes.filter((k) => k.property === 'maskFeather');
      const feather = featherKeys.length > 0 ? featherKeys[Math.floor(featherKeys.length / 2)]!.value : (clip.maskFeather ?? 0);
      videoFilters.push(...maskToFFmpeg(clip.maskType, feather, clip.maskInvert));
    }

    // Scale for draft preset
    if (preset.scale !== 1) {
      videoFilters.push(`scale=iw*${preset.scale}:ih*${preset.scale}`);
    }

    // 翻转（剪映式画面变换）
    if (clip.flipH) videoFilters.push('hflip');
    if (clip.flipV) videoFilters.push('vflip');

    // 剪映式变换：缩放+位置（画面宽高千分比偏移）——缩放≥ 1 用裁剪窗口，<1 用黑底留白
    {
      const s = Math.max(0.1, Math.min(10, clip.scale ?? 1));
      const px = Math.max(-1, Math.min(1, clip.posX ?? 0));
      const py = Math.max(-1, Math.min(1, clip.posY ?? 0));
      if (Math.abs(s - 1) > 0.001 || px !== 0 || py !== 0) {
        videoFilters.push(`scale=trunc(iw*${s.toFixed(4)}/2)*2:trunc(ih*${s.toFixed(4)}/2)*2`);
        if (s >= 1) {
          const x = `(iw-iw/${s.toFixed(4)})/2+${px.toFixed(4)}*iw/${s.toFixed(4)}`;
          const y = `(ih-ih/${s.toFixed(4)})/2+${py.toFixed(4)}*ih/${s.toFixed(4)}`;
          videoFilters.push(`crop=w='iw/${s.toFixed(4)}':h='ih/${s.toFixed(4)}':x='${x}':y='${y}'`);
        } else {
          const padW = `trunc(iw/${s.toFixed(4)}/2)*2`;
          const padH = `trunc(ih/${s.toFixed(4)}/2)*2`;
          const x = `(ow-iw)/2-${px.toFixed(4)}*ow`;
          const y = `(oh-ih)/2-${py.toFixed(4)}*oh`;
          videoFilters.push(`pad=w='${padW}':h='${padH}':x='${x}':y='${y}':color=black`);
        }
      }
    }
    // 旋转（画幅不变，角落填黑，与预览一致）
    {
      const rot = clip.rotation ?? 0;
      if (Math.abs(rot) > 0.01) {
        videoFilters.push(`rotate=${(rot * Math.PI / 180).toFixed(5)}:fillcolor=black`);
      }
    }
    // 9N 3D 透视（剪映旋转 X/Y）：destination 四边形真渲染
    if (hasPerspective3d(clip.rotateX, clip.rotateY)) {
      const pf = perspective3dFilterExpr(clip.rotateX, clip.rotateY);
      if (pf) videoFilters.push(pf);
    }
    // 9C 画面裁剪：裁掉四边后 scale 回原幅（剪映裁剪=裁后放大）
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
    // 剪映式调色（亮度/对比度/饱和度）
    {
      // 9L 调色关键帧：亮度/对比/饱和走 eq 表达式逐帧（≥2 帧），色温 colorbalance 不支持表达式取中点插值
      {
        const ceq = colorEqFilterForClip(clip);
        if (ceq.eq) videoFilters.push(ceq.evalFrame ? `${ceq.eq}:eval=frame` : ceq.eq);
      }
      // 色温：正值偏暖（红↑蓝↓），负值偏冷（colorbalance 中调）
      {
        const tpKeys = colorKeyframes(clip.keyframes, 'temperature');
        const tp = tpKeys.length > 0 ? colorKeyframeMidpoint(tpKeys, 0, segDur / 2) : (clip.temperature ?? 0);
        if (Math.abs(tp) > 0.01) {
          const d = tp * 0.2;
          videoFilters.push(`colorbalance=rm=${d.toFixed(3)}:bm=${(-d).toFixed(3)}`);
        }
      }
      // 9E RGB 曲线（真渲染：ffmpeg curves 点串）
      {
        const curvesFilter = curvesToFFmpeg(parseCurves(clip.curves));
        if (curvesFilter) videoFilters.push(curvesFilter);
      }
      // 9I 色轮 Lift/Gamma/Gain（colorlevels + curves 中点）
      for (const wf of colorWheelsToFFmpeg(parseColorWheels(clip.colorWheels))) {
        videoFilters.push(wf);
      }
      // 9K 高光/阴影/褪色（真渲染 curves master 点串）
      {
        const hsfFilter = highlightsShadowsFadeToFFmpeg(clip.highlights, clip.shadows, clip.fadeAmount);
        if (hsfFilter) videoFilters.push(hsfFilter);
      }
      // 9I LUT 导入（.cube/.dat/.3dl 真渲染 lut3d）
      {
        const lutFilter = lutToFFmpeg(clip.lutPath);
        if (lutFilter) videoFilters.push(lutFilter);
      }
    }
    // 9C 模糊/锐化
    {
      const bl = clip.blur ?? 0;
      if (bl > 0.05) videoFilters.push(`gblur=sigma=${(bl / 3).toFixed(3)}`);
      const sh = clip.sharpen ?? 0;
      if (sh > 0.01) {
        const amount = Math.round(sh * 2);
        videoFilters.push(`unsharp=5:5:${amount}:5:5:${Math.round(amount / 2)}`);
      }
    }
    // 入场/出场动画：导出按淡化近似（几何运动只在预览渲染，与转场同策略）
    {
      const animDur = Math.max(0.1, Math.min(5, clip.animDuration ?? 0.5));
      if (clip.animIn) videoFilters.push(`fade=t=in:st=0:d=${animDur.toFixed(3)}`);
      if (clip.animOut) videoFilters.push(`fade=t=out:st=${Math.max(0, segDur - animDur).toFixed(3)}:d=${animDur.toFixed(3)}`);
    }

    // 不透明度：单轨顺序合成=叠加在黑底上，输出=颜色×不透明度，
    // 用 colorchannelmixer 直接缩放 RGB（与预览的 opacity 视觉等价）。
    const opacity = clip.opacity ?? 1;
    if (opacity < 0.999) {
      const o = Math.max(0, opacity).toFixed(4);
      videoFilters.push(`colorchannelmixer=rr=${o}:gg=${o}:bb=${o}`);
    }

    // 色度抠像：抠掉所选背景色（chromakey），透明处叠黑（单轨近似）
    if (clip.cutoutMode === 'bg' && clip.cutoutBgColor) {
      const hex = clip.cutoutBgColor.replace('#', '');
      videoFilters.push(`chromakey=0x${hex}:0.12:0.05,format=yuva420p,colorchannelmixer=aa=0,format=yuv420p`);
    }
    // 混合模式（单轨顺序合成没有"下层"可叠，blend=与黑底混合的等效：滤色≈不变，正片叠底≈压暗）
    if (clip.mixMode === 'multiply') {
      videoFilters.push(`curves=all='0/0 0.5/0.25 1/1'`);
    } else if (clip.mixMode === 'screen') {
      videoFilters.push(`curves=all='0/0 0.5/0.75 1/1'`);
    } else if (clip.mixMode === 'overlay') {
      videoFilters.push(`eq=contrast=1.25`);
    }
    // FPS
    // 9P 智能补帧：慢放+开档时 minterpolate 直接补到输出帧率（替代 fps 重采样）
    if (frameInterpolationActive(clip.frameInterpolation, speed)) {
      videoFilters.push(minterpolateFilter(clip.frameInterpolation as 1 | 2, fps));
    } else {
      videoFilters.push(`fps=${fps}`);
    }

    // 淡入淡出（在 setpts/fps 之后按输出时间轴计算）
    // 9F 冻结补长 + 淡入淡出顺序：tpad 先补克隆帧，fade 再按补长后的时间轴定位
    // （冻结的是已调色首/尾帧，与预览冻结一致；头补 hp 会推后淡入起点 st=hp，
    // 淡出结束点保持在原片段末尾 hp+segDur 处，尾补部分为该帧克隆）。
    {
      const hp = xfadeGraph.headPad[i] > 0.005 ? xfadeGraph.headPad[i] : 0;
      const tp = xfadeGraph.tailPad[i] > 0.005 ? xfadeGraph.tailPad[i] : 0;
      if (hp > 0 || tp > 0) {
        const parts: string[] = [];
        if (hp > 0) parts.push(`start_mode=clone:start_duration=${hp.toFixed(4)}`);
        if (tp > 0) parts.push(`stop_mode=clone:stop_duration=${tp.toFixed(4)}`);
        videoFilters.push(`tpad=${parts.join(':')}`);
      }
      if (fadeIn > 0) videoFilters.push(`fade=t=in:st=${hp.toFixed(4)}:d=${fadeIn.toFixed(3)}`);
      if (fadeOut > 0) videoFilters.push(`fade=t=out:st=${Math.max(0, hp + segDur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }

    filterParts.push(`[${i}:v]${videoFilters.join(',')}[v${i}]`);

    // Audio processing — images and silent videos won't have audio streams,
    // so generate silence with anullsrc instead of referencing [i:a].
    const clipDuration = clip.duration;
    if (clip.type === 'image') {
      // Images have no audio — generate silence
      filterParts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${clipDuration.toFixed(4)}[a${i}]`);
    } else {
      const audioFilters: string[] = [];
      if (speed !== 1) {
        // 剪映变速：常规=音调随速度（磁带 asetrate），曲线=保音调（atempo）
        if ((clip.speedMode ?? 'normal') === 'curve') {
          // atempo 只接受 0.5–2：超出就链式拆两段
          if (speed > 2) audioFilters.push(`atempo=2,atempo=${(speed / 2).toFixed(4)}`);
          else if (speed < 0.5) audioFilters.push(`atempo=0.5,atempo=${(speed / 0.5).toFixed(4)}`);
          else audioFilters.push(`atempo=${speed}`);
        } else {
          // 先统一到 48k 再改标称速率，否则源若是 44.1k 会变调比例不准
          audioFilters.push(`aresample=48000,asetrate=48000*${speed},aresample=48000`);
        }
      }
      // 音调：asetrate 移调 + atempo 补回时长（与预览 playbackRate 近似同源）
      const pitch = clip.pitch ?? 1;
      if (Math.abs(pitch - 1) > 0.01) {
        const pp = Math.max(0.5, Math.min(2, pitch));
        audioFilters.push(`aresample=48000,asetrate=48000*${pp.toFixed(3)},aresample=48000,atempo=${(1 / pp).toFixed(3)}`);
      }
      {
        // 9B 音频效果链（降噪/EQ/压缩/混响 + 人声分离，与预览 audio-fx 同源）
        const fxChain = audioFxToFFmpeg(
          { denoise: clip.denoise, eqLow: clip.eqLow, eqMid: clip.eqMid, eqHigh: clip.eqHigh, compress: clip.compress, reverb: clip.reverb },
          clip.voiceMode,
        );
        if (fxChain) audioFilters.push(fxChain);
      }
      {
        // 9I 音量关键帧导出：≥2 帧逐帧表达式包络，否则退回常量音量
        const volKeys = volumeKeyframes(clip.keyframes as never);
        if (volKeys.length >= 2) {
          const expr = volumeExprFromKeys(volKeys, volume);
          if (expr) audioFilters.push(`volume='${expr}':eval=frame`);
        } else if (volKeys.length === 1) {
          audioFilters.push(`volume=${(volKeys[0]!.value * volume).toFixed(4)}`);
        } else if (volume !== 1) {
          audioFilters.push(`volume=${volume}`);
        }
      }
      // 剪映"声像"：线性声像（p>0 偏右压低左声道，p<0 反之）
      const panV = clip.pan ?? 0;
      if (panV !== 0) {
        const lg = panV > 0 ? (1 - panV).toFixed(3) : '1';
        const rg = panV < 0 ? (1 + panV).toFixed(3) : '1';
        audioFilters.push(`aformat=channel_layouts=stereo,pan=stereo|c0=${lg}*c0|c1=${rg}*c1`);
      }
      if (fadeIn > 0) audioFilters.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
      if (fadeOut > 0) audioFilters.push(`afade=t=out:st=${Math.max(0, segDur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      if (audioFilters.length > 0) {
        filterParts.push(`[${i}:a]${audioFilters.join(',')}[a${i}]`);
      } else {
        filterParts.push(`[${i}:a]anull[a${i}]`);
      }
    }
  }

  // Concat（concat 输入必须按段交替 [v][a][v][a]…，此前 [v..][a..] 顺序 n≥2 会类型错位）
  // 9F：xfade 组把组内片段折叠为 [xgN] 标签（时长守恒），组音频先预拼 [agN]
  const groupLabelOfClip = new Map<number, number>();
  xfadeGraph.groups.forEach((g, gi) => g.indices.forEach((idx) => groupLabelOfClip.set(idx, gi)));
  const concatInputs: string[] = [];
  {
    const emittedGroup = new Set<number>();
    for (let i = 0; i < videoClips.length; i++) {
      const gi = groupLabelOfClip.get(i);
      if (gi === undefined) {
        concatInputs.push(`[v${i}]`, `[a${i}]`);
      } else if (!emittedGroup.has(gi)) {
        emittedGroup.add(gi);
        const g = xfadeGraph.groups[gi];
        const aLabels = g.indices.map((idx) => `[a${idx}]`).join('');
        concatInputs.push(`[xg${gi}]`, `[ag${gi}]`);
        filterParts.push(`${aLabels}concat=n=${g.indices.length}:v=0:a=1[ag${gi}]`);
      }
    }
  }
  // 组内链式 xfade（冻结补长已在各片段自身滤镜链头尾）
  xfadeGraph.groups.forEach((g, gi) => {
    for (let k = 0; k < g.chain.length; k++) {
      const out = k === g.chain.length - 1 ? `[xg${gi}]` : `[xg${gi}x${k}]`;
      const left = k === 0 ? `[v${g.indices[k]}]` : `[xg${gi}x${k - 1}]`;
      const right = `[v${g.indices[k + 1]}]`;
      const c = g.chain[k];
      filterParts.push(
        `${left}${right}xfade=transition=${c.transition}:duration=${c.duration.toFixed(3)}:offset=${c.offset.toFixed(3)}${out}`,
      );
    }
  });
  const segmentCount = groupLabelOfClip.size > 0
    ? videoClips.length - xfadeGraph.groups.reduce((n, g) => n + g.indices.length - 1, 0)
    : videoClips.length;
  filterParts.push(
    `${concatInputs.join('')}concat=n=${segmentCount}:v=1:a=1[outv][outa]`,
  );

  // 音效混入：adelay 定位到片段起点（该片段起点=前面片段时长累计），amix 回主音轨
  if (sfxPresets.length > 0) {
    const baseInputCount = videoClips.length;
    const mixLabels: string[] = ['[outa]'];
    sfxPresets.forEach((sfx, j) => {
      const sfxInputIndex = baseInputCount + j;
      // 该视频片段在成片时间轴的起点 = 前序片段占用的成片时长累计。
      // clip.duration=有效时长=成片占用，直接累计
      let startSec = 0;
      for (let i = 0; i < sfx.clipIndex; i++) {
        startSec += videoClips[i].duration;
      }
      const delayMs = Math.max(0, Math.round(startSec * 1000));
      // 不 apad：apad 产生无限流会让 amix(duration=longest) 永不结束；
      // 音效流提前结束时 amix（normalize=0）自动补静音。
      filterParts.push(
        `[${sfxInputIndex}:a]adelay=${delayMs}|${delayMs},volume=1.2[a${j}]`,
      );
      mixLabels.push(`[a${j}]`);
    });
    filterParts.push(
      `${mixLabels.join('')}amix=inputs=${mixLabels.length}:normalize=0[outm]`,
    );
  }

  // 字幕烧录：写 ASS（libass 渲染，中文字体+描边），挂在 concat 输出后。
  // ASS 写到输出同目录、滤镜用相对路径 + spawn cwd —— 绕开 Windows 盘符冒号转义坑。
  let videoMapLabel = '[outv]';
  const subs = (params.subtitles ?? []).filter((s) => s.text && s.text.trim() && s.end > s.start);
  if (subs.length > 0) {
    const ass = buildAssDocument(subs.map((c) => ({ start: c.start, end: c.end, text: c.text, karaoke: c.karaoke, words: c.words, style: c.style })));
    const assName = `.cinegen-subs-${jobId}.ass`;
    fs.writeFileSync(path.join(path.dirname(outputPath), assName), '\ufeff' + ass, 'utf-8');
    filterParts.push(`[outv]subtitles='${assName}'[subv]`);
    videoMapLabel = '[subv]';
  }

  args.push('-filter_complex', filterParts.join(';'));
  args.push('-map', videoMapLabel, '-map', sfxPresets.length > 0 ? '[outm]' : '[outa]');

  // Encoding settings — 9I：NVENC 硬件编码选项（crf→CQ 映射），auto 失败自动回退 x264
  const encOrder: Array<'h264_nvenc' | 'libx264'> =
    params.encoder === 'x264' ? ['libx264'] : ['h264_nvenc', 'libx264'];
  const encodeArgs = (enc: 'h264_nvenc' | 'libx264'): string[] =>
    enc === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(preset.crf), '-b:v', '0']
      : ['-c:v', 'libx264', '-crf', String(preset.crf), '-preset', 'fast'];
  args.push('-c:a', 'aac', '-b:a', '192k');
  args.push('-y', outputPath);

  const attempt = (encIdx: number): Promise<void> => new Promise<void>((resolve, reject) => {
    const enc = encOrder[encIdx] ?? 'libx264';
    const proc = spawn(ffmpegPath, [...args.slice(0, args.length - 1), ...encodeArgs(enc), args[args.length - 1]!], { cwd: path.dirname(outputPath) });
    activeProcesses.set(jobId, proc);

    let stderrBuffer = '';

    proc.stderr?.on('data', (data: Buffer) => {
      stderrBuffer += data.toString();
      // Parse progress from the latest line
      const lines = stderrBuffer.split('\r');
      const lastLine = lines[lines.length - 1] || lines[lines.length - 2];
      if (lastLine) {
        const progress = parseTimeProgress(lastLine, params.totalDuration);
        if (progress !== null) {
          const updatedJob = exportJobs.get(jobId);
          if (updatedJob) {
            exportJobs.set(jobId, { ...updatedJob, progress });
            broadcastProgress(jobId, progress);
          }
        }
      }
      // Keep only last 2KB of stderr to avoid memory issues
      if (stderrBuffer.length > 2048) {
        stderrBuffer = stderrBuffer.slice(-1024);
      }
    });

    proc.on('close', (code) => {
      activeProcesses.delete(jobId);
      const finalJob = exportJobs.get(jobId);
      if (!finalJob) {
        resolve();
        return;
      }

      if (code === 0) {
        let fileSize: number | undefined;
        try {
          fileSize = fs.statSync(outputPath).size;
        } catch {
          // file size is optional
        }
        exportJobs.set(jobId, {
          ...finalJob,
          status: 'complete',
          progress: 100,
          outputUrl: outputPath,
          fileSize,
          completedAt: new Date().toISOString(),
        });
      } else if (enc === 'h264_nvenc' && encIdx + 1 < encOrder.length && /nvenc|cuda|gpu/i.test(stderrBuffer)) {
        stderrBuffer = '';
        attempt(encIdx + 1).then(resolve, reject);
        return;
      } else {
        exportJobs.set(jobId, {
          ...finalJob,
          status: 'failed',
          error: `ffmpeg exited with code ${code}`,
        });
      }
      resolve();
    });

    proc.on('error', (err) => {
      activeProcesses.delete(jobId);
      const errJob = exportJobs.get(jobId);
      if (errJob) {
        exportJobs.set(jobId, { ...errJob, status: 'failed', error: err.message });
      }
      reject(err);
    });
  });
  return attempt(0).finally(() => {
    for (const trf of stabTrfNames) {
      if (!trf) continue;
      try { const f = path.join(path.dirname(outputPath), trf); if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ }
    }
  });
}

export function registerExportHandlers(): void {
  ipcMain.handle('export:start', async (_event, params: ExportParams) => {
    const { preset = 'standard', fps = 30 } = params;
    const job: ExportJob = {
      id: crypto.randomUUID(),
      status: 'queued',
      progress: 0,
      preset,
      fps,
      createdAt: new Date().toISOString(),
    };

    exportJobs.set(job.id, job);

    // Start rendering in the background (don't await)
    renderWithFfmpeg(job.id, params).catch((err) => {
      console.error('[export] Render failed:', err);
    });

    return job;
  });

  ipcMain.handle('export:poll', async (_event, id: string) => {
    const job = exportJobs.get(id);
    if (!job) throw new Error('Export not found');
    return job;
  });

  ipcMain.handle('export:cancel', async (_event, id: string) => {
    const proc = activeProcesses.get(id);
    if (proc) {
      proc.kill('SIGTERM');
      activeProcesses.delete(id);
    }
    const job = exportJobs.get(id);
    if (job) {
      exportJobs.set(id, { ...job, status: 'failed', error: 'Cancelled by user' });
      // Clean up partial output file
      if (job.outputUrl) {
        try {
          fs.unlinkSync(job.outputUrl);
        } catch {
          // partial file may not exist
        }
      }
    }
    return { ok: true };
  });
}