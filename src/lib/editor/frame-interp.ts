/**
 * 9P 智能补帧（光流插帧）— 仅导出阶段生效，预览不模拟（与 9O 防抖同理）。
 *
 * 剪映「智能补帧/丝滑慢动作」语义：变速里选「优」= 帧率补满。
 * ffmpeg 用 minterpolate 实现：
 * - 标准(1)：mi_mode=blend（相邻帧混合，快、无运动估计、慢放略发虚）
 * - 丝滑(2)：mi_mode=mci + aobmc/bidir/vsbmc（块运动补偿插值，慢、真生成中间帧）
 *
 * 接线约定：插在变速 setpts/几何滤镜之后、链尾 `fps=R` 之前，直接以时间线输出帧率
 * R 生成中间帧——setpts=1/speed*PTS 拉伸后源呈现帧率为 源fps×speed（低于 R），
 * minterpolate=fps=R 补满被拉稀疏的帧，链尾 fps=R 直通。实测（640x360 匀速
 * 5px/帧素材、0.5x）：setpts 重复帧 48.7% → mci 0.8%（exact-dup），
 * 逐帧平均亮度差 2.79 → 3.63（真插帧）。
 */
export type FrameInterpolation = 0 | 1 | 2;

/** 是否真正启用：需档位≠0 且为慢放（speed<1）；加速场景剪映同样无补帧收益。 */
export function frameInterpolationActive(level: number | undefined, speed: number): boolean {
  return !!level && level !== 0 && speed > 0 && speed < 1;
}

/**
 * minterpolate 滤镜串。outFps 为时间线输出帧率（生成帧直接补到这个帧率）。
 */
export function minterpolateFilter(level: 1 | 2, outFps: number): string {
  if (level === 1) return `minterpolate=fps=${outFps}:mi_mode=blend`;
  return `minterpolate=fps=${outFps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`;
}
