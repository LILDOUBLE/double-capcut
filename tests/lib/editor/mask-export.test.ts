import { describe, expect, it } from 'vitest';
import { maskExpr, maskToFFmpeg } from '@/lib/editor/mask-export';
import { buildMultiTrackGraph, type ExportClipPayload } from '@/lib/editor/multi-track-export';

describe('9R maskExpr', () => {
  it('无类型返回 null', () => {
    expect(maskExpr('')).toBeNull();
    expect(maskExpr(undefined as unknown as string)).toBeNull();
  });
  it('circle 硬边：lte/hypot 表达式；反选 gte', () => {
    expect(maskExpr('circle', 0)).toContain('lte(hypot(X-0.5*W\\,Y-0.5*H)');
    expect(maskExpr('circle', 0, true)).toContain('gte(');
  });
  it('circle 羽化：clip 归一且分母含羽化带宽', () => {
    const e = maskExpr('circle', 10)!;
    expect(e).toContain('clip(');
    expect(e).toContain('hypot(W\\,H)/1.414214*0.1');
  });
  it('linear 反选翻转坡向；mirror 用 Y；无逗号语法错误（括号配平）', () => {
    for (const t of ['linear', 'mirror', 'circle', 'rectangle', 'heart', 'star']) {
      for (const f of [0, 15]) for (const inv of [false, true]) {
        const e = maskExpr(t, f, inv)!;
        let d = 0;
        for (const ch of e) { if (ch === '(') d++; if (ch === ')') d--; expect(d).toBeGreaterThanOrEqual(0); }
        expect(d).toBe(0);
      }
    }
    expect(maskExpr('linear', 10, true)).toContain('clip((X-');
    expect(maskExpr('mirror', 0, true)).toContain('gte(Y');
  });
  it('rectangle 正选=between 硬边内缩；反选=四边 clip 连乘羽化', () => {
    expect(maskExpr('rectangle', 10)).toContain('between(X');
    const inv = maskExpr('rectangle', 10, true)!;
    expect(inv.split('*clip(').length).toBe(4);
  });
});

describe('9R maskToFFmpeg', () => {
  it('无蒙版返回空数组', () => {
    expect(maskToFFmpeg(undefined, 0, false)).toEqual([]);
    expect(maskToFFmpeg('unknown', 0, false)).toEqual([]);
  });
  it('主轨：gbrp 三相乘回 yuv420p；叠加轨 alpha:true 走 gbrap+alpha 通道', () => {
    const base = maskToFFmpeg('circle', 10, false);
    expect(base[0]).toBe('format=gbrp');
    expect(base[1]).toMatch(/^geq=r='r\(X\\,Y\)/);
    expect(base[1]).toContain("b='b(X\\,Y)");
    expect(base[base.length - 1]).toBe('format=yuv420p');
    const alpha = maskToFFmpeg('circle', 10, false, { alpha: true });
    expect(alpha[0]).toBe('format=gbrap');
    expect(alpha[1]).toContain("a='p(X\\,Y)");
    expect(alpha[alpha.length - 1]).toBe('format=yuva420p');
  });
});

function clip(over: Partial<ExportClipPayload>): ExportClipPayload {
  return {
    id: 'c', inputPath: 'in.mp4', startTime: 0, duration: 2, trimStart: 0,
    speed: 1, volume: 1, type: 'video', keyframes: [], ...over,
  } as ExportClipPayload;
}

describe('9R buildMultiTrackGraph 蒙版集成', () => {
  it('主轨片段蒙版进 geq；叠加轨带 alpha 乘', () => {
    const base = clip({ id: 'b', maskType: 'circle', maskFeather: 10 });
    const pip = clip({ id: 'p', trackOrder: 1, maskType: 'rectangle', maskInvert: true, maskFeather: 10 });
    const g = buildMultiTrackGraph([base, pip], [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    const baseGeq = g.filterParts.find((p) => p.includes('geq=') && p.includes('hypot'));
    const pipGeq = g.filterParts.find((p) => p.includes('geq=') && p.includes("a='p("));
    expect(baseGeq).toBeDefined();
    expect(pipGeq).toBeDefined();
    expect(pipGeq).toContain("a='p(X\\,Y)"); // 叠加轨真透明
    // geq 在 setpts/防抖之后、scale 几何之前：mask 作用于元素盒
    const part = baseGeq!;
    expect(part.indexOf('geq=')).toBeLessThan(part.indexOf('scale='));
  });
  it('maskFeather 关键帧存在时取中点值参与表达式', () => {
    const c = clip({ id: 'k', maskType: 'circle', keyframes: [
      { time: 0, property: 'maskFeather', value: 5 } as never,
      { time: 1, property: 'maskFeather', value: 20 } as never,
    ] });
    const g = buildMultiTrackGraph([c], [], [], { fps: 30, presetScale: 1, canvas: { w: 1920, h: 1080 }, jobId: 'j' });
    const geq = g.filterParts.find((p) => p.includes('geq='))!;
    expect(geq).toContain('hypot(W\\,H)/1.414214*0.2'); // 中点 20%（与 9L 中点近似同策略）
  });
});
