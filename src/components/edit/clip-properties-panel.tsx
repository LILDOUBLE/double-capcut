import { useCallback } from 'react';
import type { Clip } from '@/types/timeline';
import type { Asset } from '@/types/project';
import { clipEffectiveDuration } from '@/types/timeline';
import { ANIM_IN_PRESETS, ANIM_OUT_PRESETS, DEFAULT_ANIM_DURATION } from '@/lib/editor/clip-animation';
import { MIX_MODES, MIX_MODE_LABELS, MASK_TYPES, MASK_TYPE_LABELS } from '@/lib/editor/transition-render';
import { SOUND_EFFECT_PRESETS } from '@/lib/editor/sound-effects';
import { EASING_PRESETS } from '@/lib/editor/easing';
import { COLOR_PRESETS, curvesActive, type CurveChannel, type CurvePoints } from '@/lib/editor/color-grades';
import type { ColorWheels, RgbOffset } from '@/lib/editor/color-wheels';

interface ClipUpdate {
  speed?: number;
  opacity?: number;
  volume?: number;
  flipH?: boolean;
  flipV?: boolean;
  posX?: number;
  posY?: number;
  scale?: number;
  rotation?: number;
  rotateX?: number;
  stabilize?: 0 | 1 | 2;
  frameInterpolation?: 0 | 1 | 2;
  rotateY?: number;
  animIn?: string;
  animOut?: string;
  animDuration?: number;
  brightness?: number;
  temperature?: number;
  mixMode?: string;
  maskType?: string;
  maskFeather?: number;
  maskInvert?: boolean;
  speedMode?: 'normal' | 'curve';
  voiceMode?: string;
  cutoutMode?: string;
  cutoutBgColor?: string;
  soundEffect?: string;
  pitch?: number;
  pan?: number;
  denoise?: boolean;
  eqLow?: number;
  eqMid?: number;
  eqHigh?: number;
  compress?: boolean;
  reverb?: number;
  cropTop?: number;
  cropBottom?: number;
  cropLeft?: number;
  cropRight?: number;
  blur?: number;
  sharpen?: number;
  contrast?: number;
  saturate?: number;
  colorPreset?: string;
  curves?: Record<string, Array<[number, number]>> | null;
  colorWheels?: ColorWheels | null;
  lutPath?: string | null;
  highlights?: number;
  shadows?: number;
  fadeAmount?: number;
}

interface ClipPropertiesPanelProps {
  clip: Clip | null;
  asset: Asset | null;
  /** 面板分栏：picture=变速+画面（默认），audio=声音+音量关键帧，color=调色，animation=出入场动画 */
  show?: 'picture' | 'audio' | 'color' | 'animation';
  onUpdateClip: (clipId: string, updates: ClipUpdate) => void;
  onSetFade?: (clipId: string, side: 'in' | 'out', seconds: number) => void;
  onAddKeyframe: (clipId: string, property: 'opacity' | 'volume' | 'posX' | 'posY' | 'scale' | 'rotation' | 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'maskFeather', time: number, value: number) => void;
  /** 播放头时间（绝对，秒）；提供时关键帧加在播放头位置（剪映手感） */
  playheadTime?: number;
  onRemoveKeyframe: (clipId: string, index: number) => void;
  onSetKeyframeEasing?: (clipId: string, index: number, easing: string | null) => void;
  onClose: () => void;
}

/** 剪映式音量显示：unity=0dB，0=-∞dB */
function formatDb(volume: number): string {
  if (volume <= 0) return '-\u221E dB';
  const db = 20 * Math.log10(volume);
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)}dB`;
}

/**
 * 剪映式参数行：label + 拖动滑杆 + 可直接键入的数值框。
 * 数值框失焦/回车提交并 clamp；双击滑杆重置默认值。
 */
function SliderRow(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  /** 数值框显示倍率（如比例 0–1 显示为 0–100 时用 100） */
  unitScale?: number;
  unit?: string;
  decimals?: number;
  /** 覆盖显示文字（如 dB）：此时数值框仍按线性值键入 */
  display?: string;
  onChange: (v: number) => void;
  defaultValue?: number;
  /** 剪映式菱形关键帧按钮（有值=点亮） */
  kfValue?: number | undefined;
  onAddKf?: () => void;
}) {
  const scale = props.unitScale ?? 1;
  const decimals = props.decimals ?? 0;
  const displayNum = (props.value * scale).toFixed(decimals);
  const commit = (raw: string) => {
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) return;
    const v = Math.max(props.min, Math.min(props.max, n / scale));
    props.onChange(v);
  };
  return (
    <div
      className="clip-properties-panel__row"
      onDoubleClick={() => props.defaultValue !== undefined && props.onChange(props.defaultValue)}
      title={props.defaultValue !== undefined ? '双击重置' : undefined}
    >
      <span className="clip-properties-panel__label">{props.label}</span>
      <input
        type="range"
        className="clip-properties-panel__slider"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(parseFloat(e.target.value))}
      />
      {props.display !== undefined && props.unit === undefined && props.unitScale === undefined ? (
        <span className="clip-properties-panel__value">{props.display}</span>
      ) : (
        <span className="clip-properties-panel__numwrap">
          <input
            type="number"
            className="clip-properties-panel__num"
            min={props.min * scale}
            max={props.max * scale}
            step={props.step * scale}
            defaultValue={props.display ?? displayNum}
            key={props.display ?? displayNum}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { commit((e.target as HTMLInputElement).value); (e.target as HTMLInputElement).blur(); }
            }}
          />
          {props.unit && <span className="clip-properties-panel__unit">{props.unit}</span>}
        </span>
      )}
      {props.onAddKf && (
        <button
          type="button"
          className={`clip-properties-panel__kf-diamond${props.kfValue !== undefined ? ' clip-properties-panel__kf-diamond--active' : ''}`}
          title="添加关键帧"
          onClick={props.onAddKf}
        >
          ◆
        </button>
      )}
    </div>
  );
}

/** 9I 色轮控件：2D 圆盘拖一个点表示 RGB 偏移（-1..1），Shift 双击归零 */
function ColorWheelControl(props: {
  label: string;
  value: [number, number, number] | undefined;
  onChange: (next: [number, number, number] | undefined) => void;
  hue: number; // 盘面主色相
}) {
  const { label, value, onChange, hue } = props;
  const SIZE = 84;
  const off = value ?? [0, 0, 0];
  const dx = Math.max(-1, Math.min(1, (off[0] - off[2]) / 2)); // 红-蓝 → x
  const dy = Math.max(-1, Math.min(1, -((off[0] + off[2]) / 2 - off[1]))); // 绿方向 → y(屏幕向下为+)
  const cx = SIZE / 2 + dx * (SIZE / 2 - 8);
  const cy = SIZE / 2 - dy * (SIZE / 2 - 8);
  const handle = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * SIZE;
    const ny = ((e.clientY - rect.top) / rect.height) * SIZE;
    const ndx = Math.max(-1, Math.min(1, (nx - SIZE / 2) / (SIZE / 2 - 8)));
    const ndy = Math.max(-1, Math.min(1, -(ny - SIZE / 2) / (SIZE / 2 - 8)));
    // 反解：dx=(r-b)/2, dy=g-(r+b)/2；给一个合理分配：保持亮度不变方向偏移
    const base = (off[0] + off[1] + off[2]) / 3;
    const r = Math.max(-1, Math.min(1, base + ndx));
    const b = Math.max(-1, Math.min(1, base - ndx));
    const g = Math.max(-1, Math.min(1, base + ndy));
    onChange([Math.round(r * 100) / 100, Math.round(g * 100) / 100, Math.round(b * 100) / 100]);
  };
  return (
    <div className="df-wheel">
      <svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="df-wheel__svg"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); handle(e); }}
        onPointerMove={(e) => { if (e.buttons === 1) handle(e); }}
        onDoubleClick={() => onChange(undefined)}
      >
        <defs>
          <radialGradient id={`wgrad-${label}`}>
            <stop offset="0%" stopColor="#555" />
            <stop offset="100%" stopColor={`hsl(${hue},70%,45%)`} />
          </radialGradient>
        </defs>
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 4} fill={`url(#wgrad-${label})`} opacity={0.85} />
        <circle cx={cx} cy={cy} r={5} fill="#fff" stroke="#000" strokeWidth={1.5} />
      </svg>
      <div className="df-wheel__label">{label}</div>
    </div>
  );
}

/** 9E RGB 曲线小编辑器：SVG 交互，单击加控制点，拖动移动，双击删除（端点不可删） */
function CurveEditor(props: {
  value: CurvePoints | undefined;
  onChange: (next: CurvePoints | null) => void;
}) {
  const { value, onChange } = props;
  const channel: CurveChannel = 'rgb';
  const pts = value?.[channel] ?? [];
  const SIZE = 150;
  const PAD = 8;
  const toSvg = (v: number) => PAD + v * (SIZE - 2 * PAD);
  const fromSvg = (px: number) => Math.max(0, Math.min(1, (px - PAD) / (SIZE - 2 * PAD)));
  const handlePointer = (e: React.PointerEvent<SVGSVGElement>, mode: 'add' | 'move', index?: number) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = fromSvg(((e.clientX - rect.left) / rect.width) * SIZE);
    const y = fromSvg(((e.clientY - rect.top) / rect.height) * SIZE);
    if (mode === 'move' && index !== undefined) {
      const next = pts.map((q, i) => (i === index ? ([q[0], y] as [number, number]) : q));
      onChange({ ...(value ?? {}), [channel]: next });
    }
  };
  const handleDown = (e: React.PointerEvent<SVGSVGElement>, index?: number) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = fromSvg(((e.clientX - rect.left) / rect.width) * SIZE);
    if (index === undefined) {
      // 加点：最多 4 个；加在中间（不抢端点位置）
      if (pts.length >= 4) return;
      const y = fromSvg(((e.clientY - rect.top) / rect.height) * SIZE);
      const next = [...pts, [x, y] as [number, number]].sort((a, b) => a[0] - b[0]);
      onChange({ ...(value ?? {}), [channel]: next });
      return;
    }
    handlePointer(e, 'move', index);
    const onMove = (ev: PointerEvent) => {
      const cx = fromSvg(((ev.clientX - rect.left) / rect.width) * SIZE);
      const cy = fromSvg(((ev.clientY - rect.top) / rect.height) * SIZE);
      const next = pts.map((q, i) => (i === index ? ([cx, cy] as [number, number]) : q)).sort((a, b) => a[0] - b[0]);
      onChange({ ...(value ?? {}), [channel]: next });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  // 曲线路径（含两端恒等锚定：首点前=首点y，末点后=末点y）
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  const pathBits = [`M ${toSvg(0)} ${toSvg(sorted[0]?.[1] ?? 0)}`];
  for (const q of sorted) pathBits.push(`L ${toSvg(q[0])} ${toSvg(q[1])}`);
  pathBits.push(`L ${toSvg(1)} ${toSvg(sorted[sorted.length - 1]?.[1] ?? 1)}`);
  return (
    <svg
      className="df-curve-editor"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      width={SIZE}
      height={SIZE}
      onPointerDown={(e) => {
        const t = e.target as SVGElement;
        const idx = t.getAttribute('data-kf');
        handleDown(e, idx ? Number(idx) : undefined);
      }}
      onDoubleClick={(e) => {
        const t = e.target as SVGElement;
        const idx = t.getAttribute('data-kf');
        if (idx === null) return;
        const i = Number(idx);
        if (i === 0 || i === pts.length - 1) return; // 端点保留
        const next = pts.filter((_, j) => j !== i);
        onChange(next.length >= 2 ? { ...(value ?? {}), [channel]: next } : null);
      }}
    >
      <line x1={PAD} y1={toSvg(0)} x2={toSvg(1)} y2={toSvg(1)} className="df-curve-editor__diag" />
      <path d={pathBits.join(' ')} className="df-curve-editor__path" />
      {pts.map((q, i) => (
        <circle key={i} data-kf={i} cx={toSvg(q[0])} cy={toSvg(q[1])} r={5} className="df-curve-editor__pt" />
      ))}
    </svg>
  );
}
export function ClipPropertiesPanel({
  clip,
  asset,
  show = 'picture',
  onUpdateClip,
  onSetFade,
  onAddKeyframe,
  onRemoveKeyframe,
  onSetKeyframeEasing,
  playheadTime,
}: ClipPropertiesPanelProps) {
  const isAudio = asset?.type === 'audio';
  const isImage = asset?.type === 'image';
  // 当前分栏显示哪类关键帧（保留原始索引：删除按钮按 clip.keyframes 索引走）
  const kfPropsForTab: Record<string, string[]> = {
    audio: ['volume'],
    picture: ['opacity', 'posX', 'posY', 'scale', 'rotation'],
    animation: ['opacity', 'posX', 'posY', 'scale', 'rotation'],
    color: ['brightness', 'contrast', 'saturate', 'temperature', 'maskFeather'],
  };
  const kfProps = kfPropsForTab[show] ?? ['opacity'];
  const KF_LABELS: Record<string, string> = {
    opacity: '不透明度', volume: '音量', posX: '位置X', posY: '位置Y', scale: '缩放', rotation: '旋转',
    brightness: '亮度', contrast: '对比度', saturate: '饱和度', temperature: '色温', maskFeather: '蒙版羽化',
  };
  const visibleKeyframes = clip
    ? clip.keyframes.map((kf, index) => ({ kf, index })).filter(({ kf }) => kfProps.includes(kf.property))
    : [];

  const update = useCallback(
    (updates: ClipUpdate) => {
      if (!clip) return;
      onUpdateClip(clip.id, updates);
    },
    [clip, onUpdateClip],
  );

  const handleFlipH = useCallback(() => {
    if (!clip) return;
    onUpdateClip(clip.id, { flipH: !clip.flipH });
  }, [clip, onUpdateClip]);

  const handleFlipV = useCallback(() => {
    if (!clip) return;
    onUpdateClip(clip.id, { flipV: !clip.flipV });
  }, [clip, onUpdateClip]);

  const handleFade = useCallback(
    (side: 'in' | 'out', seconds: number) => {
      if (!clip || !onSetFade) return;
      onSetFade(clip.id, side, seconds);
    },
    [clip, onSetFade],
  );

  const handleAddKeyframe = useCallback(
    (property: 'opacity' | 'volume' | 'posX' | 'posY' | 'scale' | 'rotation' | 'brightness' | 'contrast' | 'saturate' | 'temperature' | 'maskFeather') => {
      if (!clip) return;
      // 剪映手感：播放头在片段可见窗口内时加在播放头，否则加在窗口中点
      const dur = clipEffectiveDuration(clip);
      const rel = playheadTime !== undefined ? playheadTime - clip.startTime : dur / 2;
      const time = Math.max(0, Math.min(dur, rel));
      const value =
        property === 'opacity' || property === 'volume'
          ? clip[property]
          : (clip[property] ?? 0);
      onAddKeyframe(clip.id, property, time, value);
    },
    [clip, onAddKeyframe, playheadTime],
  );

  const panelTitle =
    show === 'audio' ? '音频' : show === 'color' ? '调色' : show === 'animation' ? '动画' : '画面';

  if (!clip) {
    return (
      <div className="clip-properties-panel">
        <div className="clip-properties-panel__header">
          <span className="clip-properties-panel__title">{panelTitle}</span>
        </div>
        <div className="clip-properties-panel__empty">
          <span className="clip-properties-panel__empty-text">未选中片段</span>
        </div>
      </div>
    );
  }

  return (
    <div className="clip-properties-panel">
      <div className="clip-properties-panel__header">
        <span className="clip-properties-panel__title">{clip.name}</span>
      </div>

      {/* ============ 画面页 ============ */}
      {show === 'picture' && (
        <>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">变速</div>
            <SliderRow
              label="倍速"
              min={0.25}
              max={4}
              step={0.25}
              value={clip.speed}
              decimals={2}
              unit="x"
              onChange={(v) => update({ speed: v })}
              defaultValue={1}
            />
            <div className="clip-properties-panel__toggle-row">
              <button
                className={`clip-properties-panel__toggle-btn${(clip.speedMode ?? 'normal') === 'normal' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ speedMode: 'normal' })}
                title="声音音调随速度变化"
              >
                常规
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.speedMode === 'curve' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ speedMode: 'curve' })}
                title="变速保持声音音调（剪映曲线变速近似）"
              >
                曲线(保音调)
              </button>
            </div>
          </div>

          {!isAudio && (
            <div className="clip-properties-panel__section">
              <div className="clip-properties-panel__section-title">画面</div>
              <SliderRow
                label="位置X"
                min={-1}
                max={1}
                step={0.01}
                value={clip.posX ?? 0}
                unitScale={100}
                unit="%"
                onChange={(v) => update({ posX: v })}
                defaultValue={0}
                kfValue={clip.keyframes.some((k) => k.property === 'posX') ? clip.posX : undefined}
                onAddKf={() => handleAddKeyframe('posX')}
              />
              <SliderRow
                label="位置Y"
                min={-1}
                max={1}
                step={0.01}
                value={clip.posY ?? 0}
                unitScale={100}
                unit="%"
                onChange={(v) => update({ posY: v })}
                defaultValue={0}
                kfValue={clip.keyframes.some((k) => k.property === 'posY') ? clip.posY : undefined}
                onAddKf={() => handleAddKeyframe('posY')}
              />
              <SliderRow
                label="缩放"
                min={0.1}
                max={3}
                step={0.01}
                value={clip.scale ?? 1}
                unitScale={100}
                unit="%"
                onChange={(v) => update({ scale: v })}
                defaultValue={1}
                kfValue={clip.keyframes.some((k) => k.property === 'scale') ? clip.scale : undefined}
                onAddKf={() => handleAddKeyframe('scale')}
              />
              <SliderRow
                label="旋转"
                min={-180}
                max={180}
                step={1}
                value={clip.rotation ?? 0}
                unit="°"
                onChange={(v) => update({ rotation: v })}
                defaultValue={0}
                kfValue={clip.keyframes.some((k) => k.property === 'rotation') ? clip.rotation : undefined}
                onAddKf={() => handleAddKeyframe('rotation')}
              />
              <SliderRow
                label="旋转X"
                min={-45}
                max={45}
                step={1}
                value={clip.rotateX ?? 0}
                unit="°"
                onChange={(v) => update({ rotateX: v })}
                defaultValue={0}
              />
              <SliderRow
                label="旋转Y"
                min={-45}
                max={45}
                step={1}
                value={clip.rotateY ?? 0}
                unit="°"
                onChange={(v) => update({ rotateY: v })}
                defaultValue={0}
              />
              {!isAudio && !isImage && (
                <>
              <div className="clip-properties-panel__section-title">视频防抖（导出时生效）</div>
                <div className="clip-properties-panel__toggle-row">
                  {([[0, '关闭'], [1, '推荐'], [2, '最稳']] as const).map(([lvl, label]) => (
                    <button
                      key={lvl}
                      className={`clip-properties-panel__toggle-btn${(clip.stabilize ?? 0) === lvl ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                      onClick={() => update({ stabilize: lvl })}
                      title={lvl === 0 ? '不做防抖' : lvl === 1 ? '轻度补偿（导出双遍分析，预览不模拟）' : '强补偿（大幅抖动，画面会裁边放大）'}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              <div className="clip-properties-panel__section-title">智能补帧（慢放导出时生效）</div>
                <div className="clip-properties-panel__toggle-row">
                  {([[0, '关闭'], [1, '标准'], [2, '丝滑']] as const).map(([lvl, label]) => (
                    <button
                      key={lvl}
                      className={`clip-properties-panel__toggle-btn${(clip.frameInterpolation ?? 0) === lvl ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                      onClick={() => update({ frameInterpolation: lvl })}
                      title={lvl === 0 ? '慢放保持重复帧（默认）' : lvl === 1 ? '标准：相邻帧混合补帧，快，导出耗时略增' : '丝滑：光流运动估计生成中间帧，慢放最顺滑但导出明显变慢'}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                </>
              )}
              <SliderRow
                label="不透明度"
                min={0}
                max={1}
                step={0.01}
                value={clip.opacity}
                unitScale={100}
                unit="%"
                onChange={(v) => update({ opacity: v })}
                defaultValue={1}
                kfValue={clip.keyframes.some((k) => k.property === 'opacity') ? clip.opacity : undefined}
                onAddKf={() => handleAddKeyframe('opacity')}
              />
              <div className="clip-properties-panel__toggle-row">
                <button
                  className={`clip-properties-panel__toggle-btn${clip.flipH ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                  onClick={handleFlipH}
                >
                  水平翻转
                </button>
                <button
                  className={`clip-properties-panel__toggle-btn${clip.flipV ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                  onClick={handleFlipV}
                >
                  垂直翻转
                </button>
              </div>
            </div>
          )}

          {!isAudio && (
            <div className="clip-properties-panel__section">
              <div className="clip-properties-panel__section-title">关键帧</div>
              <div className="clip-properties-panel__kf-list">
                {visibleKeyframes.length === 0 && (
                  <div className="clip-properties-panel__kf-item">
                    <span>暂无关键帧</span>
                  </div>
                )}
                {visibleKeyframes.map(({ kf, index }) => (
                  <div key={index} className="clip-properties-panel__kf-item">
                    <span>{kf.time.toFixed(2)}s</span>
                    <span>{KF_LABELS[kf.property] ?? kf.property}</span>
                    <span>{kf.property === 'rotation' ? `${kf.value.toFixed(0)}°` : kf.property === 'volume' ? formatDb(kf.value) : `${Math.round(kf.value * 100)}%`}</span>
                    {onSetKeyframeEasing && (
                      <select
                        className="clip-properties-panel__kf-easing"
                        value={kf.easing ?? ''}
                        title="到达本关键帧这一段的缓动曲线"
                        onChange={(e) => onSetKeyframeEasing(clip.id, index, e.target.value || null)}
                      >
                        <option value="">线性</option>
                        {EASING_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>{p.label}</option>
                        ))}
                      </select>
                    )}
                    <button
                      className="clip-properties-panel__kf-remove"
                      onClick={() => onRemoveKeyframe(clip.id, index)}
                      title="删除关键帧"
                    >
                      &times;
                    </button>
                  </div>
                ))}
              </div>
              <button
                className="clip-properties-panel__add-kf"
                onClick={() => handleAddKeyframe('opacity')}
              >
                + 添加不透明度关键帧
              </button>
            </div>
          )}
        </>
      )}

      {/* ============ 动画页 ============ */}
      {show === 'animation' && !isAudio && (
        <>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">入场动画</div>
            <div className="clip-properties-panel__anim-grid">
              <button
                className={`clip-properties-panel__anim-btn${!clip.animIn ? ' clip-properties-panel__anim-btn--active' : ''}`}
                onClick={() => update({ animIn: undefined })}
              >
                无
              </button>
              {ANIM_IN_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  className={`clip-properties-panel__anim-btn${clip.animIn === preset.id ? ' clip-properties-panel__anim-btn--active' : ''}`}
                  onClick={() => update({ animIn: preset.id })}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">出场动画</div>
            <div className="clip-properties-panel__anim-grid">
              <button
                className={`clip-properties-panel__anim-btn${!clip.animOut ? ' clip-properties-panel__anim-btn--active' : ''}`}
                onClick={() => update({ animOut: undefined })}
              >
                无
              </button>
              {ANIM_OUT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  className={`clip-properties-panel__anim-btn${clip.animOut === preset.id ? ' clip-properties-panel__anim-btn--active' : ''}`}
                  onClick={() => update({ animOut: preset.id })}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">动画时长</div>
            <SliderRow
              label="时长"
              min={0.1}
              max={Math.max(0.5, Math.min(5, clipEffectiveDuration(clip) / 2))}
              step={0.1}
              value={clip.animDuration ?? DEFAULT_ANIM_DURATION}
              decimals={1}
              unit="s"
              onChange={(v) => update({ animDuration: v })}
              defaultValue={DEFAULT_ANIM_DURATION}
            />
          </div>
        </>
      )}

      {/* ============ 音频页 ============ */}
      {show === 'audio' && !isImage && (
        <>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">声音</div>
            <SliderRow
              label="音量"
              min={0}
              max={4}
              step={0.01}
              value={clip.volume}
              unitScale={100}
              unit="%"
              onChange={(v) => update({ volume: v })}
              defaultValue={1}
              kfValue={clip.keyframes.some((k) => k.property === 'volume') ? clip.volume : undefined}
              onAddKf={() => handleAddKeyframe('volume')}
            />
            {onSetFade && (
              <>
                <SliderRow
                  label="淡入"
                  min={0}
                  max={Math.max(0.1, clipEffectiveDuration(clip))}
                  step={0.1}
                  value={clip.fadeIn ?? 0}
                  decimals={1}
                  unit="s"
                  onChange={(v) => handleFade('in', v)}
                  defaultValue={0}
                />
                <SliderRow
                  label="淡出"
                  min={0}
                  max={Math.max(0.1, clipEffectiveDuration(clip))}
                  step={0.1}
                  value={clip.fadeOut ?? 0}
                  decimals={1}
                  unit="s"
                  onChange={(v) => handleFade('out', v)}
                  defaultValue={0}
                />
              </>
            )}
            <SliderRow
              label="音调"
              min={0.5}
              max={2}
              step={0.05}
              value={clip.pitch ?? 1}
              decimals={2}
              unit="x"
              onChange={(v) => update({ pitch: v })}
              defaultValue={1}
            />
            <SliderRow
              label="声像"
              min={-1}
              max={1}
              step={0.05}
              value={clip.pan ?? 0}
              decimals={2}
              onChange={(v) => update({ pan: v })}
              defaultValue={0}
            />
          </div>

          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">音频效果</div>
            <div className="clip-properties-panel__toggle-row" style={{ marginBottom: 8 }}>
              <button
                className={`clip-properties-panel__toggle-btn${clip.denoise ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ denoise: clip.denoise ? undefined : true })}
                title="降低低频底噪（近似，剪映为 AI 降噪）"
              >
                降噪
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.compress ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ compress: clip.compress ? undefined : true })}
                title="压平动态、提升响度（ Loudness Normalize 近似）"
              >
                压缩
              </button>
            </div>
            <SliderRow
              label="低频"
              min={-12}
              max={12}
              step={0.5}
              value={clip.eqLow ?? 0}
              decimals={1}
              onChange={(v) => update({ eqLow: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="中频"
              min={-12}
              max={12}
              step={0.5}
              value={clip.eqMid ?? 0}
              decimals={1}
              onChange={(v) => update({ eqMid: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="高频"
              min={-12}
              max={12}
              step={0.5}
              value={clip.eqHigh ?? 0}
              decimals={1}
              onChange={(v) => update({ eqHigh: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="混响"
              min={0}
              max={1}
              step={0.05}
              value={clip.reverb ?? 0}
              decimals={2}
              onChange={(v) => update({ reverb: v || undefined })}
              defaultValue={0}
            />
          </div>

          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">语音分离</div>
            <div className="clip-properties-panel__toggle-row">
              <button
                className={`clip-properties-panel__toggle-btn${!clip.voiceMode ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ voiceMode: undefined })}
              >
                无
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.voiceMode === 'keepAmbient' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ voiceMode: 'keepAmbient' })}
                title="保留环境声（滤波近似，剪映为 AI 分离）"
              >
                保留环境音
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.voiceMode === 'isolateVoice' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ voiceMode: 'isolateVoice' })}
                title="仅保留人声（滤波近似，剪映为 AI 分离）"
              >
                仅保留人声
              </button>
            </div>
          </div>

          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">音效</div>
            <div className="clip-properties-panel__anim-grid">
              <button
                className={`clip-properties-panel__anim-btn${!clip.soundEffect ? ' clip-properties-panel__anim-btn--active' : ''}`}
                onClick={() => update({ soundEffect: undefined })}
              >
                无
              </button>
              {SOUND_EFFECT_PRESETS.map((fx) => (
                <button
                  key={fx.id}
                  className={`clip-properties-panel__anim-btn${clip.soundEffect === fx.id ? ' clip-properties-panel__anim-btn--active' : ''}`}
                  onClick={() => update({ soundEffect: clip.soundEffect === fx.id ? undefined : fx.id })}
                >
                  {fx.label}
                </button>
              ))}
            </div>
          </div>

          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">关键帧</div>
            <div className="clip-properties-panel__kf-list">
              {visibleKeyframes.length === 0 && (
                <div className="clip-properties-panel__kf-item">
                  <span>暂无关键帧</span>
                </div>
              )}
              {visibleKeyframes.map(({ kf, index }) => (
                <div key={index} className="clip-properties-panel__kf-item">
                  <span>{kf.time.toFixed(2)}s</span>
                  <span>{KF_LABELS[kf.property] ?? kf.property}</span>
                  <span>{formatDb(kf.value)}</span>
                  {onSetKeyframeEasing && (
                    <select
                      className="clip-properties-panel__kf-easing"
                      value={kf.easing ?? ''}
                      title="到达本关键帧这一段的缓动曲线"
                      onChange={(e) => onSetKeyframeEasing(clip.id, index, e.target.value || null)}
                    >
                      <option value="">线性</option>
                      {EASING_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  )}
                  <button
                    className="clip-properties-panel__kf-remove"
                    onClick={() => onRemoveKeyframe(clip.id, index)}
                    title="删除关键帧"
                  >
                    &times;
                  </button>
                </div>
              ))}
            </div>
            <button
              className="clip-properties-panel__add-kf"
              onClick={() => handleAddKeyframe('volume')}
            >
              + 添加音量关键帧
            </button>
          </div>
        </>
      )}

      {/* ============ 调色页 ============ */}
      {show === 'color' && !isAudio && (

        <>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">裁剪/模糊</div>
            <SliderRow
              label="上"
              min={0}
              max={0.45}
              step={0.01}
              value={clip.cropTop ?? 0}
              decimals={2}
              onChange={(v) => update({ cropTop: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="下"
              min={0}
              max={0.45}
              step={0.01}
              value={clip.cropBottom ?? 0}
              decimals={2}
              onChange={(v) => update({ cropBottom: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="左"
              min={0}
              max={0.45}
              step={0.01}
              value={clip.cropLeft ?? 0}
              decimals={2}
              onChange={(v) => update({ cropLeft: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="右"
              min={0}
              max={0.45}
              step={0.01}
              value={clip.cropRight ?? 0}
              decimals={2}
              onChange={(v) => update({ cropRight: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="模糊"
              min={0}
              max={20}
              step={0.5}
              value={clip.blur ?? 0}
              decimals={1}
              onChange={(v) => update({ blur: v || undefined })}
              defaultValue={0}
            />
            <SliderRow
              label="锐化"
              min={0}
              max={1}
              step={0.05}
              value={clip.sharpen ?? 0}
              decimals={2}
              onChange={(v) => update({ sharpen: v || undefined })}
              defaultValue={0}
            />
          </div>

        <div className="clip-properties-panel__section">
          <div className="clip-properties-panel__section-title">调色</div>
          <SliderRow
            label="亮度"
            min={-1}
            max={1}
            step={0.01}
            value={clip.brightness ?? 0}
            unitScale={100}
            onChange={(v) => update({ brightness: v })}
            defaultValue={0}
            kfValue={clip.keyframes.some((k) => k.property === 'brightness') ? clip.brightness : undefined}
            onAddKf={() => handleAddKeyframe('brightness')}
          />
          <SliderRow
            label="对比度"
            min={-1}
            max={1}
            step={0.01}
            value={clip.contrast ?? 0}
            unitScale={100}
            onChange={(v) => update({ contrast: v })}
            defaultValue={0}
            kfValue={clip.keyframes.some((k) => k.property === 'contrast') ? clip.contrast : undefined}
            onAddKf={() => handleAddKeyframe('contrast')}
          />
          <SliderRow
            label="饱和度"
            min={-1}
            max={1}
            step={0.01}
            value={clip.saturate ?? 0}
            unitScale={100}
            onChange={(v) => update({ saturate: v })}
            defaultValue={0}
            kfValue={clip.keyframes.some((k) => k.property === 'saturate') ? clip.saturate : undefined}
            onAddKf={() => handleAddKeyframe('saturate')}
          />
          <SliderRow
            label="色温"
            min={-1}
            max={1}
            step={0.01}
            value={clip.temperature ?? 0}
            unitScale={100}
            onChange={(v) => update({ temperature: v })}
            defaultValue={0}
            kfValue={clip.keyframes.some((k) => k.property === 'temperature') ? clip.temperature : undefined}
            onAddKf={() => handleAddKeyframe('temperature')}
          />
          <SliderRow
            label="高光"
            min={-1}
            max={1}
            step={0.01}
            value={clip.highlights ?? 0}
            unitScale={100}
            onChange={(v) => update({ highlights: v })}
            defaultValue={0}
          />
          <SliderRow
            label="阴影"
            min={-1}
            max={1}
            step={0.01}
            value={clip.shadows ?? 0}
            unitScale={100}
            onChange={(v) => update({ shadows: v })}
            defaultValue={0}
          />
          <SliderRow
            label="褪色"
            min={0}
            max={1}
            step={0.01}
            value={clip.fadeAmount ?? 0}
            unitScale={100}
            onChange={(v) => update({ fadeAmount: v })}
            defaultValue={0}
          />
          <div className="clip-properties-panel__section-title" style={{ marginTop: 8 }}>滤镜预设</div>
          <div className="df-color-presets">
            {COLOR_PRESETS.map((pr) => (
              <button
                key={pr.id}
                className={`df-color-presets__btn${clip.colorPreset === pr.id ? ' df-color-presets__btn--active' : ''}`}
                title={`${pr.name}（再次点击取消该滤镜）`}
                onClick={() => {
                  const turningOff = clip.colorPreset === pr.id;
                  update({
                    colorPreset: turningOff ? undefined : pr.id,
                    brightness: turningOff ? 0 : pr.brightness,
                    contrast: turningOff ? 0 : pr.contrast,
                    saturate: turningOff ? 0 : pr.saturate,
                    temperature: turningOff ? 0 : pr.temperature,
                    curves: turningOff ? undefined : pr.curves ?? undefined,
                  });
                }}
              >
                {pr.name}
              </button>
            ))}
          </div>
          <div className="clip-properties-panel__section-title" style={{ marginTop: 8 }}>RGB 曲线</div>
          <div className="df-curve-editor-row">
            <CurveEditor
              value={clip.curves}
              onChange={(next) => update({ curves: (next as CurvePoints | null) ?? undefined })}
            />
            <div className="df-curve-editor-hint">
              单击加控制点（最多4）
              <br />拖动移动，双击删点
              <br />预览为近似，导出为真曲线
            </div>
          </div>
          <div className="clip-properties-panel__section-title" style={{ marginTop: 8 }}>色轮（拖动调偏移，双击归零）</div>
          <div className="df-wheel-row">
            <ColorWheelControl
              label="Lift"
              hue={230}
              value={clip.colorWheels?.lift}
              onChange={(v) => update({ colorWheels: { ...(clip.colorWheels ?? {}), lift: v } as ColorWheels })}
            />
            <ColorWheelControl
              label="Gamma"
              hue={140}
              value={clip.colorWheels?.gamma}
              onChange={(v) => update({ colorWheels: { ...(clip.colorWheels ?? {}), gamma: v } as ColorWheels })}
            />
            <ColorWheelControl
              label="Gain"
              hue={20}
              value={clip.colorWheels?.gain}
              onChange={(v) => update({ colorWheels: { ...(clip.colorWheels ?? {}), gain: v } as ColorWheels })}
            />
          </div>
          <div className="clip-properties-panel__section-title" style={{ marginTop: 8 }}>LUT</div>
          <div className="df-lut-row">
            <button
              className="clip-properties-panel__add-kf"
              onClick={async () => {
                const picked = await window.electronAPI?.dialog?.showOpen?.({
                  filters: [{ name: 'LUT', extensions: ['cube', 'dat', '3dl'] }],
                });
                const p = Array.isArray(picked) ? picked[0] : picked;
                if (p) update({ lutPath: p });
              }}
            >
              导入 .cube / .3dl
            </button>
            {clip.lutPath && (
              <button className="clip-properties-panel__add-kf" onClick={() => update({ lutPath: undefined })} title={clip.lutPath}>
                清除{clip.lutPath.split(/[\\/]/).pop()}
              </button>
            )}
          </div>
          <button
            className="clip-properties-panel__add-kf"
            onClick={() => update({ brightness: 0, contrast: 0, saturate: 0, temperature: 0, highlights: 0, shadows: 0, fadeAmount: 0, colorPreset: undefined, curves: undefined, colorWheels: undefined, lutPath: undefined })}
          >
            重置调色
          </button>
        </div>
        </>
      )}

      {/* ============ 画面页附加：混合模式 + 蒙版（剪映"画面→混合模式/抠像蒙版"） ============ */}
      {show === 'picture' && !isAudio && (
        <>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">混合模式</div>
            <div className="clip-properties-panel__anim-grid">
              <button
                className={`clip-properties-panel__anim-btn${!clip.mixMode ? ' clip-properties-panel__anim-btn--active' : ''}`}
                onClick={() => update({ mixMode: undefined })}
              >
                正常
              </button>
              {MIX_MODES.map((mode) => (
                <button
                  key={mode}
                  className={`clip-properties-panel__anim-btn${clip.mixMode === mode ? ' clip-properties-panel__anim-btn--active' : ''}`}
                  onClick={() => update({ mixMode: mode })}
                >
                  {MIX_MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">蒙版</div>
            <div className="clip-properties-panel__anim-grid">
              <button
                className={`clip-properties-panel__anim-btn${!clip.maskType ? ' clip-properties-panel__anim-btn--active' : ''}`}
                onClick={() => update({ maskType: undefined })}
              >
                无
              </button>
              {MASK_TYPES.map((m) => (
                <button
                  key={m}
                  className={`clip-properties-panel__anim-btn${clip.maskType === m ? ' clip-properties-panel__anim-btn--active' : ''}`}
                  onClick={() => update({ maskType: m })}
                >
                  {MASK_TYPE_LABELS[m]}
                </button>
              ))}
            </div>
            {clip.maskType && (
              <>
                <SliderRow
                  label="内缩/羽化"
                  min={0}
                  max={50}
                  step={1}
                  value={clip.maskFeather ?? 0}
                  decimals={0}
                  unit="%"
                  onChange={(v) => update({ maskFeather: v })}
                  defaultValue={0}
                  kfValue={clip.keyframes.some((k) => k.property === 'maskFeather') ? clip.maskFeather : undefined}
                  onAddKf={() => handleAddKeyframe('maskFeather')}
                />
                <label className="clip-properties-panel__check">
                  <input
                    type="checkbox"
                    checked={clip.maskInvert ?? false}
                    onChange={(e) => update({ maskInvert: e.target.checked || undefined })}
                  />
                  反选
                </label>
              </>
            )}
          </div>
          <div className="clip-properties-panel__section">
            <div className="clip-properties-panel__section-title">抠像</div>
            <div className="clip-properties-panel__toggle-row">
              <button
                className={`clip-properties-panel__toggle-btn${!clip.cutoutMode ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ cutoutMode: undefined })}
              >
                无
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.cutoutMode === 'auto' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ cutoutMode: clip.cutoutMode === 'auto' ? undefined : 'auto' })}
                title="智能抠像（导出走 AI 分割，预览为增强近似）"
              >
                智能抠像
              </button>
              <button
                className={`clip-properties-panel__toggle-btn${clip.cutoutMode === 'bg' ? ' clip-properties-panel__toggle-btn--active' : ''}`}
                onClick={() => update({ cutoutMode: clip.cutoutMode === 'bg' ? undefined : 'bg' })}
                title="色度抠像（抠掉下方选择的背景色）"
              >
                色度抠像
              </button>
            </div>
            {clip.cutoutMode === 'bg' && (
              <label className="clip-properties-panel__check">
                背景色
                <input
                  type="color"
                  value={clip.cutoutBgColor ?? '#00ff00'}
                  onChange={(e) => update({ cutoutBgColor: e.target.value })}
                />
              </label>
            )}
          </div>
        </>
      )}
    </div>
  );
}
