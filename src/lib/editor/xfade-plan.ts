/**
 * 9F：导出转场真渲染规划器（纯函数，可单测）。
 *
 * 剪映模型：转场是片段属性，A/B 不移动、总时长不变；窗口 [J-d/2, J+d/2] 骑缝，
 * A 尾冻结 d/2 + B 头冻结 d/2 补足窗口素材。ffmpeg 侧等价实现：
 *   A 链尾 tpad=stop_mode=clone:stop_duration=d/2
 *   B 链头 tpad=start_mode=clone:start_duration=d/2
 *   xfade=offset=len(A')-d → 输出时长恰好 = durA + durB（守恒）。
 * 多个连续转场构成链组：xfade(xfade(A,B),C)…，中间片段两头各冻结。
 * 音频保持 concat 硬切（剪映画面转场默认不动音频，交点即硬切）。
 */

export type XfadeClipInfo = {
  id: string;
  startTime: number;
  duration: number;
};

export type XfadeTransitionInfo = {
  type: string;
  duration: number;
  clipAId: string;
  clipBId?: string;
};

/** 交界边：clipIndex 与 clipIndex+1 之间的转场（transition 为 ffmpeg xfade 名称） */
export type XfadeEdge = {
  clipIndex: number;
  transition: string;
  duration: number;
};

/**
 * 我们的转场类型 → ffmpeg xfade transition 映射。
 * 未列出的类型（fadeToBlack/fadeFromBlack 等单边淡变）不参与 xfade。
 * 方向语义已对照预览 transitionFrameVisual 逐条核对。
 */
export const XFADE_TRANSITION_MAP: Record<string, string> = {
  dissolve: 'fade',
  blurDissolve: 'hblur',
  colorDissolve: 'dissolve',
  fadeThroughBlack: 'fadeblack',
  fadeThroughWhite: 'fadewhite',
  curtainHorizontal: 'horzopen',
  curtainVertical: 'vertopen',
  wipeRight: 'wiperight',
  wipeLeft: 'wipeleft',
  wipeDown: 'wipedown',
  wipeUp: 'wipeup',
  slideFromLeft: 'coverleft',
  slideFromRight: 'coverright',
  slideFromUp: 'coverup',
  slideFromDown: 'coverdown',
  pushIn: 'zoomin',
  pullOut: 'circleopen',
  swirl: 'radial',
  pageTurn: 'smoothright',
  cube: 'slideright',
  compress: 'squeezeh',
  bounce: 'fade',
  split: 'hlslice',
  circle: 'circleopen',
  star: 'dissolve',
  heart: 'dissolve',
  paperTear: 'hlslice',
  glitch: 'pixelize',
  shutter: 'rectcrop',
  motionBlur: 'hblur',
  lightSweep: 'fadefast',
  zoomIn: 'zoomin',
};

/** 近似映射（观感与预览 CSS 近似同源，但非像素级一致） */
export const XFADE_APPROXIMATED = new Set([
  'blurDissolve', 'pullOut', 'bounce', 'star', 'heart', 'paperTear',
  'shutter', 'motionBlur', 'lightSweep', 'pageTurn', 'cube', 'compress', 'split',
]);

/**
 * 在传入的片段顺序上找出可做 xfade 的交界边。
 * 条件：A 紧邻 B（|A.end-B.start|≤0.03s）、类型有 xfade 映射、转场时长 ≥0.02s；
 * 同一 clipA 只允许一个转场（与预览一致）。
 */
export function planXfadeEdges(
  clips: XfadeClipInfo[],
  transitions: XfadeTransitionInfo[],
): XfadeEdge[] {
  const edges: XfadeEdge[] = [];
  const usedA = new Set<string>();
  for (let i = 0; i < clips.length - 1; i++) {
    const a = clips[i];
    const b = clips[i + 1];
    if (b.startTime - (a.startTime + a.duration) > 0.03) continue;
    if (a.startTime + a.duration - b.startTime > 0.03) continue; // 旧涟漪重叠存档：跳过
    if (Math.abs(a.startTime - b.startTime) < 0.001) continue;
    const t = transitions.find(
      (tr) => !usedA.has(tr.clipAId) && tr.clipAId === a.id && tr.clipBId === b.id && XFADE_TRANSITION_MAP[tr.type],
    );
    if (!t) continue;
    const d = Math.min(t.duration, a.duration, b.duration);
    if (d <= 0.02) continue;
    usedA.add(t.clipAId);
    edges.push({ clipIndex: i, transition: XFADE_TRANSITION_MAP[t.type], duration: d });
  }
  return edges;
}

export type XfadeGroup = {
  /** 组内片段下标（连续递增） */
  indices: number[];
  /** 链式 xfade 序列：chain[k] 作用在 indices[k] 与 indices[k+1] 之间 */
  chain: Array<{ transition: string; duration: number; offset: number }>;
};

export type XfadeGraph = {
  /** 每片段头/尾冻结补长（秒），不在任何组的片段为 0 */
  headPad: number[];
  tailPad: number[];
  /** ≥2 片段组成的 xfade 组 */
  groups: XfadeGroup[];
};

/**
 * 由片段时长数组 + 交界边生成 xfade 图。
 * offset 递推：acc_0 = dur_i + d0/2；offset_k = acc_k - d_k；
 * acc_{k+1} = offset_k + dur_{i+k+1} + d_k/2 + d_{k+1}/2（末项缺省 0）。
 * 数学保证组输出总时长 = Σdur（转场不吃时长）。
 */
export function buildXfadeGraph(durations: number[], edges: XfadeEdge[]): XfadeGraph {
  const headPad = new Array<number>(durations.length).fill(0);
  const tailPad = new Array<number>(durations.length).fill(0);
  const groups: XfadeGroup[] = [];
  const edgeAt = new Map<number, XfadeEdge>();
  for (const e of edges) edgeAt.set(e.clipIndex, e);

  let i = 0;
  while (i < durations.length) {
    if (!edgeAt.has(i)) { i++; continue; }
    // 收集连续组 i..j（i..j-1 都有边）
    const indices = [i];
    let k = i;
    while (edgeAt.has(k)) { indices.push(k + 1); k++; }
    const j = indices[indices.length - 1];
    const chain: XfadeGroup['chain'] = [];
    let accLen = durations[i] + (edgeAt.get(i)!.duration / 2); // 首片段流长 = dur + 尾冻结
    for (let m = i; m < j; m++) {
      const e = edgeAt.get(m)!;
      const dNext = edgeAt.get(m + 1)?.duration ?? 0;
      const offset = accLen - e.duration;
      chain.push({ transition: e.transition, duration: e.duration, offset });
      headPad[m + 1] = e.duration / 2;
      tailPad[m] = e.duration / 2;
      const nextDur = durations[m + 1] + e.duration / 2 + dNext / 2;
      accLen = offset + nextDur;
    }
    groups.push({ indices, chain });
    i = j + 1;
  }
  return { headPad, tailPad, groups };
}

/**
 * 生成 concat 的视频输入标签串：组内片段折叠为一个组标签，其余保持 [vN]。
 * 例如 4 片段、0-1 成组 → "[xg0][v2][v3]"。
 */
export function concatVideoLabels(clipCount: number, graph: XfadeGraph): string {
  const groupOf = new Map<number, number>();
  graph.groups.forEach((g, gi) => g.indices.forEach((idx) => groupOf.set(idx, gi)));
  const emitted = new Set<number>();
  const labels: string[] = [];
  for (let i = 0; i < clipCount; i++) {
    const gi = groupOf.get(i);
    if (gi === undefined) { labels.push(`[v${i}]`); continue; }
    if (!emitted.has(gi)) { emitted.add(gi); labels.push(`[xg${gi}]`); }
  }
  return labels.join('');
}
