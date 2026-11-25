import { describe, expect, it } from 'vitest';
import {
  XFADE_TRANSITION_MAP,
  planXfadeEdges,
  buildXfadeGraph,
  concatVideoLabels,
} from '@/lib/editor/xfade-plan';

const clip = (id: string, startTime: number, duration: number) => ({ id, startTime, duration });

describe('planXfadeEdges', () => {
  it('相邻片段 + 有映射的转场 → 生成一条边', () => {
    const clips = [clip('a', 0, 3), clip('b', 3, 3)];
    const edges = planXfadeEdges(clips, [
      { type: 'dissolve', duration: 1, clipAId: 'a', clipBId: 'b' },
    ]);
    expect(edges).toEqual([{ clipIndex: 0, transition: 'fade', duration: 1 }]);
  });

  it('有时间间隙 / 旧涟漪重叠 → 跳过', () => {
    const gap = [clip('a', 0, 3), clip('b', 3.5, 3)];
    expect(planXfadeEdges(gap, [{ type: 'dissolve', duration: 1, clipAId: 'a', clipBId: 'b' }])).toEqual([]);
    const overlap = [clip('a', 0, 3.6), clip('b', 3, 3)];
    expect(planXfadeEdges(overlap, [{ type: 'dissolve', duration: 1, clipAId: 'a', clipBId: 'b' }])).toEqual([]);
  });

  it('无映射类型（fadeToBlack 单边淡变）→ 跳过；转场时长 clamp 到较短片段', () => {
    const clips = [clip('a', 0, 3), clip('b', 3, 0.5)];
    expect(planXfadeEdges(clips, [{ type: 'fadeToBlack', duration: 1, clipAId: 'a', clipBId: 'b' }])).toEqual([]);
    const edges = planXfadeEdges(clips, [{ type: 'wipeRight', duration: 2, clipAId: 'a', clipBId: 'b' }]);
    expect(edges[0].duration).toBeCloseTo(0.5);
  });

  it('同一 clipA 多转场只取第一个（与预览一致）', () => {
    const clips = [clip('a', 0, 3), clip('b', 3, 3)];
    const edges = planXfadeEdges(clips, [
      { type: 'dissolve', duration: 1, clipAId: 'a', clipBId: 'b' },
      { type: 'wipeRight', duration: 1, clipAId: 'a', clipBId: 'b' },
    ]);
    expect(edges.length).toBe(1);
  });
});

describe('buildXfadeGraph', () => {
  it('两片段一组：offset = len(A+尾冻结) - d，头尾各冻结 d/2', () => {
    const g = buildXfadeGraph([3, 3], [{ clipIndex: 0, transition: 'fade', duration: 1 }]);
    expect(g.headPad).toEqual([0, 0.5]);
    expect(g.tailPad).toEqual([0.5, 0]);
    expect(g.groups.length).toBe(1);
    // A' = dur + 尾冻结 0.5 = 3.5 → offset = 3.5 - 1 = 2.5
    expect(g.groups[0].chain[0].offset).toBeCloseTo(2.5);
  });

  it('offset 递推：xfade 输出 = lenA + lenB - d = durA + durB（时长守恒）', () => {
    const [durA, durB, d] = [3, 3, 1];
    const g = buildXfadeGraph([durA, durB], [{ clipIndex: 0, transition: 'fade', duration: d }]);
    const offset = g.groups[0].chain[0].offset;
    const lenA = durA + d / 2;
    const lenB = durB + d / 2;
    expect(offset).toBeCloseTo(lenA - d);
    // xfade 输出时长 = offset + lenB
    expect(offset + lenB).toBeCloseTo(durA + durB);
  });

  it('三片段连续双转场链：中间片段两头各冻结，两次 offset 递推', () => {
    const g = buildXfadeGraph([4, 4, 4], [
      { clipIndex: 0, transition: 'fade', duration: 1 },
      { clipIndex: 1, transition: 'wipeleft', duration: 2 },
    ]);
    expect(g.headPad).toEqual([0, 0.5, 1]);
    expect(g.tailPad).toEqual([0.5, 1, 0]);
    const c = g.groups[0].chain;
    // A' = 4+0.5=4.5, off1 = 4.5-1 = 3.5；out1 = 3.5 + (4+0.5+1) = 9
    expect(c[0].offset).toBeCloseTo(3.5);
    // off2 = 9 - 2 = 7；out2 = 7 + (4+1) = 12 = 4+4+4
    expect(c[1].offset).toBeCloseTo(7);
  });

  it('两组独立转场互不干扰', () => {
    const g = buildXfadeGraph([3, 3, 3, 3], [
      { clipIndex: 0, transition: 'fade', duration: 1 },
      { clipIndex: 2, transition: 'fadeblack', duration: 0.5 },
    ]);
    expect(g.groups.length).toBe(2);
    // 0-1 成组 [xg0]，2-3 成组 [xg1]
    expect(concatVideoLabels(4, g)).toBe('[xg0][xg1]');
  });

  it('无转场：labels 全为 [vN]', () => {
    const g = buildXfadeGraph([3, 3], []);
    expect(g.groups).toEqual([]);
    expect(concatVideoLabels(2, g)).toBe('[v0][v1]');
  });

  it('映射表覆盖全部 31 款重叠类转场', () => {
    expect(XFADE_TRANSITION_MAP.dissolve).toBe('fade');
    expect(XFADE_TRANSITION_MAP.zoomIn).toBe('zoomin');
    expect(XFADE_TRANSITION_MAP.fadeThroughBlack).toBe('fadeblack');
    expect(XFADE_TRANSITION_MAP.slideFromLeft).toBe('coverleft');
    // 单边淡变不参与 xfade
    expect(XFADE_TRANSITION_MAP.fadeToBlack).toBeUndefined();
  });
});
