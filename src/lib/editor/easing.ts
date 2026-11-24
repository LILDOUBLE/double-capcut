/**
 * 关键帧缓动曲线（剪映/OpenReel 均有 20+ easing；我们此前只有线性）。
 *
 * 语义与剪映一致：easing 挂在"到达该关键帧"的这一段上（即前一个关键帧 →
 * 本关键帧 之间使用本关键帧的 easing；第一个关键帧之前无段）。
 * 函数签名 f(t): [0,1] → [0,1]（允许弹性类轻微越界，与剪映弹跳一致）。
 */

export interface EasingPreset {
  id: string
  label: string
  fn: (t: number) => number
}

const pow = Math.pow
const sqrt = Math.sqrt
const cos = Math.cos
const sin = Math.sin
const PI = Math.PI

export const EASING_PRESETS: EasingPreset[] = [
  { id: 'linear', label: '线性', fn: (t) => t },
  { id: 'easeIn', label: '缓入', fn: (t) => t * t },
  { id: 'easeOut', label: '缓出', fn: (t) => 1 - (1 - t) * (1 - t) },
  { id: 'easeInOut', label: '缓入缓出', fn: (t) => (t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2) },
  { id: 'quadIn', label: '二次缓入', fn: (t) => t * t },
  { id: 'quadOut', label: '二次缓出', fn: (t) => 1 - pow(1 - t, 2) },
  { id: 'quadInOut', label: '二次缓入缓出', fn: (t) => (t < 0.5 ? 2 * t * t : 1 - pow(-2 * t + 2, 2) / 2) },
  { id: 'cubicIn', label: '三次缓入', fn: (t) => pow(t, 3) },
  { id: 'cubicOut', label: '三次缓出', fn: (t) => 1 - pow(1 - t, 3) },
  { id: 'cubicInOut', label: '三次缓入缓出', fn: (t) => (t < 0.5 ? 4 * pow(t, 3) : 1 - pow(-2 * t + 2, 3) / 2) },
  { id: 'quartIn', label: '四次缓入', fn: (t) => pow(t, 4) },
  { id: 'quartOut', label: '四次缓出', fn: (t) => 1 - pow(1 - t, 4) },
  { id: 'quartInOut', label: '四次缓入缓出', fn: (t) => (t < 0.5 ? 8 * pow(t, 4) : 1 - pow(-2 * t + 2, 4) / 2) },
  { id: 'expoIn', label: '指数缓入', fn: (t) => (t === 0 ? 0 : pow(2, 10 * t - 10)) },
  { id: 'expoOut', label: '指数缓出', fn: (t) => (t === 1 ? 1 : 1 - pow(2, -10 * t)) },
  { id: 'expoInOut', label: '指数缓入缓出', fn: (t) =>
    t === 0 ? 0 : t === 1 ? 1 : t < 0.5 ? pow(2, 20 * t - 10) / 2 : (2 - pow(2, -20 * t + 10)) / 2 },
  { id: 'sineIn', label: '正弦缓入', fn: (t) => 1 - cos((t * PI) / 2) },
  { id: 'sineOut', label: '正弦缓出', fn: (t) => sin((t * PI) / 2) },
  { id: 'sineInOut', label: '正弦缓入缓出', fn: (t) => -(cos(PI * t) - 1) / 2 },
  { id: 'circIn', label: '圆形缓入', fn: (t) => 1 - sqrt(1 - t * t) },
  { id: 'circOut', label: '圆形缓出', fn: (t) => sqrt(1 - pow(t - 1, 2)) },
  { id: 'circInOut', label: '圆形缓入缓出', fn: (t) =>
    t < 0.5 ? (1 - sqrt(1 - pow(2 * t, 2))) / 2 : (sqrt(1 - pow(-2 * t + 2, 2)) + 1) / 2 },
  { id: 'backIn', label: '回拉缓入', fn: (t) => 2.70158 * t * t * t - 1.70158 * t * t },
  { id: 'backOut', label: '回拉缓出', fn: (t) => 1 + 2.70158 * pow(t - 1, 3) + 1.70158 * pow(t - 1, 2) },
  { id: 'backInOut', label: '回拉缓入缓出', fn: (t) =>
    t < 0.5
      ? (pow(2 * t, 2) * (3.5949095 * 2 * t - 2.5949095)) / 2
      : (pow(2 * t - 2, 2) * (3.5949095 * (2 * t - 2) + 2.5949095) + 2) / 2 },
  { id: 'elasticOut', label: '弹性缓出', fn: (t) =>
    t === 0 ? 0 : t === 1 ? 1 : -pow(2, 10 * t - 10) * sin((t * 10 - 10.75) * ((2 * PI) / 3)) },
  { id: 'elasticIn', label: '弹性缓入', fn: (t) =>
    t === 0 ? 0 : t === 1 ? 1 : pow(2, 10 * t - 10) * sin((t * 10 - 0.75) * ((2 * PI) / 3)) },
  { id: 'bounceOut', label: '弹跳缓出', fn: (t) => {
    const n1 = 7.5625, d1 = 2.75
    if (t < 1 / d1) return n1 * t * t
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375
    return n1 * (t -= 2.625 / d1) * t + 0.984375
  } },
  { id: 'bounceIn', label: '弹跳缓入', fn: (t) => {
    const out = EASING_PRESETS.find((p) => p.id === 'bounceOut')!.fn
    return 1 - out(1 - t)
  } },
]

const BY_ID = new Map(EASING_PRESETS.map((p) => [p.id, p]))

/** 未知/缺省 id 回退线性（旧数据无 easing 字段时行为与升级前一致）。 */
export function easingFn(id?: string): (t: number) => number {
  return BY_ID.get(id ?? '')?.fn ?? BY_ID.get('linear')!.fn
}

export function easingLabel(id?: string): string {
  return BY_ID.get(id ?? '')?.label ?? '线性'
}
