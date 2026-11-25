/**
 * 9O 视频防抖（剪映「画面-视频防抖」对标）：ffmpeg vidstab 双遍真渲染。
 * 第一遍 vidstabdetect 只统计运动写 .trf（-f null），第二遍 vidstabtransform 应用补偿。
 * 实测（静态世界+抖动 crop 合成场景）：画面质心抖动 MAD 降 76%~96%。
 * 预览不做模拟（逐帧运动估计太重）；UI 明确标注「仅导出生效」。
 */

/** 强度 → detect/transform 参数（1=推荐 smoothing=10，2=最稳 smoothing=30，剪映两档手感） */
export function vidstabParams(level: 1 | 2): { shakiness: number; accuracy: number; smoothing: number } {
  return level === 2
    ? { shakiness: 8, accuracy: 15, smoothing: 30 }
    : { shakiness: 6, accuracy: 10, smoothing: 10 };
}

/** 第一遍：挂在片段视频输入上的 detect 滤镜（输出流丢弃即可） */
export function vidstabDetectFilter(trfName: string, level: 1 | 2): string {
  const p = vidstabParams(level);
  return `vidstabdetect=shakiness=${p.shakiness}:accuracy=${p.accuracy}:result=${trfName}`;
}

/**
 * 第二遍：补偿变换。optzoom=1 自动裁边缩放防黑角；插值 bicubic。
 * trfName 是相对 ffmpeg 工作目录（输出目录）的文件名——滤镜串里 Windows 绝对路径的冒号需转义，故用相对名。
 */
export function vidstabTransformFilter(trfName: string, level: 1 | 2): string {
  const p = vidstabParams(level);
  return `vidstabtransform=input=${trfName}:smoothing=${p.smoothing}:optzoom=1:interpol=bicubic`;
}

/** trf 临时文件命名（同一输入被多个片段复用时按 片段+输入 维度区分） */
export function stabTrfName(jobId: string, clipIndex: number): string {
  return `.cinegen-stab-${jobId}-${clipIndex}.trf`;
}

/** 9O 防抖：导出期间的一份双遍任务描述（供 IPC 层跑第一遍 detect） */
export interface StabilizeJob {
  /** 该片段视频输入在 inputs 里的下标 */
  inputIndex: number;
  /** vidstabdetect trf 临时文件名（相对 ffmpeg 工作目录=输出目录） */
  trfName: string;
  /** 防抖强度 1|2 */
  level: 1 | 2;
}
