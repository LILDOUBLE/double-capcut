import { describe, it, expect } from 'vitest';
import {
  vidstabParams,
  vidstabDetectFilter,
  vidstabTransformFilter,
  stabTrfName,
} from '@/lib/editor/stabilize';
import { buildMultiTrackGraph, type ExportClipPayload } from '@/lib/editor/multi-track-export';

const baseClip = (over: Partial<ExportClipPayload>): ExportClipPayload => ({
  id: over.id ?? 'c1',
  inputPath: 'in.mp4',
  startTime: 0,
  duration: 2,
  trimStart: 0,
  speed: 1,
  volume: 1,
  opacity: 1,
  type: 'video',
  ...over,
} as ExportClipPayload);

describe('stabilize helpers', () => {
  it('强度 1/2 参数区分：最稳档 smoothing/accuracy 更高', () => {
    const p1 = vidstabParams(1);
    const p2 = vidstabParams(2);
    expect(p2.smoothing).toBeGreaterThan(p1.smoothing);
    expect(p2.accuracy).toBeGreaterThanOrEqual(p1.accuracy);
  });

  it('detect/transform 滤镜串：trf 相对名直插，无 Windows 冒号', () => {
    const d = vidstabDetectFilter('x.trf', 1);
    expect(d).toMatch(/^vidstabdetect=shakiness=\d+:accuracy=\d+:result=x\.trf$/);
    const t = vidstabTransformFilter('x.trf', 2);
    expect(t).toContain('vidstabtransform=input=x.trf');
    expect(t).toContain('optzoom=1');
    expect(t).not.toMatch(/[A-Za-z]:[\\/]/); // trf 是相对名：滤镜里不应出现 Windows 盘符冒号
  });

  it('trf 名按 job+片段唯一（相对文件名，无路径分隔符）', () => {
    const a = stabTrfName('j1', 3);
    const b = stabTrfName('j1', 4);
    expect(a).not.toBe(b);
    expect(a).not.toMatch(/[\\/]/);
    expect(a).toMatch(/\.trf$/);
  });
});

describe('multi-track graph stabilize wiring', () => {
  it('无 stabilize：不产生 stabJobs，滤镜无 vidstab', () => {
    const g = buildMultiTrackGraph([baseClip({})], [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    expect(g.stabJobs).toHaveLength(0);
    expect(g.filterParts.join(';')).not.toContain('vidstab');
  });

  it('主轨片段 stabilize=2：登记 job 且 transform 紧跟 setpts 之后进入滤镜链', () => {
    const g = buildMultiTrackGraph([baseClip({ stabilize: 2 })], [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j9' });
    expect(g.stabJobs).toHaveLength(1);
    const job = g.stabJobs[0]!;
    expect(job.level).toBe(2);
    expect(job.trfName).toContain('j9');
    const chain = g.filterParts.find((f) => f.includes('vidstabtransform'));
    expect(chain).toBeDefined();
    expect(chain!).toContain(`input=${job.trfName}`);
  });

  it('叠加轨片段也登记 stabJob（独立输入下标）', () => {
    const clips = [
      baseClip({ id: 'base', startTime: 0, duration: 4, trackOrder: 0 }),
      baseClip({ id: 'pip', startTime: 1, duration: 2, trackOrder: 1, stabilize: 1 }),
    ];
    const g = buildMultiTrackGraph(clips, [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    expect(g.stabJobs).toHaveLength(1);
    const job = g.stabJobs[0]!;
    expect(g.inputs[job.inputIndex]?.path).toBe('in.mp4');
    // transform 必须出现在该输入的滤镜链 [idx:v] 上
    const chain = g.filterParts.find((f) => f.startsWith(`[${job.inputIndex}:v]`));
    expect(chain).toContain('vidstabtransform');
  });

  it('stabilize=0/undefined 混排：只注册开启的片段', () => {
    const clips = [
      baseClip({ id: 'a', stabilize: 0, startTime: 0, duration: 2, trackOrder: 0 }),
      baseClip({ id: 'b', startTime: 2, duration: 2, trackOrder: 0 }),
      baseClip({ id: 'c', stabilize: 2, startTime: 4, duration: 2, trackOrder: 0 }),
    ];
    const g = buildMultiTrackGraph(clips, [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    expect(g.stabJobs).toHaveLength(1);
    expect(g.stabJobs[0]!.level).toBe(2);
  });
});
