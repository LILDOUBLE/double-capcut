/**
 * 9Q 导出侧自动闪避（ducking）合成 — 与预览引擎 computeDuckMultiplier 对齐：
 * 任一「对话目标轨」(isDuckTarget) 片段有声时，开启 ducking 的轨压低到 30%，
 * 250ms 平滑斜坡（预览 setTargetAtTime；导出用 ffmpeg volume 表达式分段线性近似）。
 *
 * 生成为 ffmpeg `volume='expr':eval=frame` 表达式：clip 局部时间 t（= 时间线时间 -
 * clip.startTime，变速滤镜已在链前把时间轴折算到局部）上的梯形包络。
 */

export interface DuckWindow {
  /** clip 局部秒，压低区间 [a, b) */
  a: number;
  b: number;
}

const LEVEL = 0.3;
const RAMP = 0.25;

/** 全局对话区间与片段窗口求交，转为 clip 局部压低区间；间距 < 2*RAMP 的区间合并（斜坡不重叠）。 */
export function duckWindowsForClip(
  targetIntervals: Array<[number, number]>,
  clipStart: number,
  clipDur: number,
): DuckWindow[] {
  const out: DuckWindow[] = [];
  for (const [s0, e0] of targetIntervals) {
    const a = Math.max(0, s0 - clipStart);
    const b = Math.min(clipDur, e0 - clipStart);
    if (b - a > 0.001) out.push({ a, b });
  }
  out.sort((x, y) => x.a - y.a);
  const merged: DuckWindow[] = [];
  for (const w of out) {
    const last = merged[merged.length - 1];
    if (last && w.a <= last.b + 2 * RAMP) last.b = Math.max(last.b, w.b);
    else merged.push({ ...w });
  }
  return merged;
}

const n = (x: number) => String(Math.round(x * 1000) / 1000);

/**
 * 梯形包络表达式：t∈[a,a+RAMP) 从 1 线性降到 LEVEL（对齐预览"有声即开始压、250ms 平滑"），
 * t∈[a+RAMP,b) 保持 LEVEL，t∈[b,b+RAMP) 升回 1，其余为 1。无窗口返回 null（不加滤镜）。
 */
export function duckEnvelopeExpr(windows: DuckWindow[]): string | null {
  if (windows.length === 0) return null;
  const L = n(LEVEL);
  const slope = n((1 - LEVEL) / RAMP);
  const build = (i: number): string => {
    if (i >= windows.length) return '1';
    const w = windows[i]!;
    const inner = build(i + 1);
    return `if(lt(t,${n(w.a)}),1,if(lt(t,${n(w.a + RAMP)}),1-(t-${n(w.a)})*${slope},if(lt(t,${n(w.b)}),${L},if(lt(t,${n(w.b + RAMP)}),${L}+(t-${n(w.b)})*${slope},${inner}))))`;
  };
  return build(0);
}
