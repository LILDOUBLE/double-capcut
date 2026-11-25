import type { ToolType } from '@/types/timeline';

/**
 * 剪映式时间线工具栏：横向一行动作按钮，位于时间线正上方。
 * 与剪映对齐的结构：撤销 | 重做 ‖ 分割 ‖ 入点删除 | 出点删除 | 删除 ‖ 复制 | 粘贴 ‖ AI 生成组（音乐 / 补帧间 / 延长）‖ 冻结
 * 按钮全部是"动作"（点击立即执行）或 AI 模式开关（再点/再选取消），没有传统 NLE 的指针模式。
 */

interface TimelineToolbarProps {
  activeTool: ToolType;
  onToolChange: (tool: ToolType) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSplit: () => void;
  onTrimIn: () => void;
  onTrimOut: () => void;
  onDelete: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onFreeze: () => void;
  onSmartSubs: () => void;
  onDeBreath: () => void;
  onAutoBeat: () => void;
  magnetEnabled: boolean;
  onMagnetToggle: () => void;
  onAddTransition: () => void;
}

const Ico = ({ children }: { children: React.ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const UndoIcon = () => <Ico><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 016 6v1" /></Ico>;
const RedoIcon = () => <Ico><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 00-6 6v1" /></Ico>;
const SplitIcon = () => <Ico><line x1="12" y1="3" x2="12" y2="21" /><path d="M8 6H5v12h3" /><path d="M16 6h3v12h-3" /></Ico>;
const TrimInIcon = () => <Ico><rect x="4" y="6" width="16" height="12" rx="1" /><path d="M12 6v12" /><path d="M8 10L5 12l3 2" /></Ico>;
const TrimOutIcon = () => <Ico><rect x="4" y="6" width="16" height="12" rx="1" /><path d="M12 6v12" /><path d="M16 10l3 2-3 2" /></Ico>;
const TrashIcon = () => <Ico><path d="M3 6h18" /><path d="M8 6V5a1 1 0 011-1h6a1 1 0 011 1v1" /><path d="M6 6l1 14a2 2 0 002 2h6a2 2 0 002-2l1-14" /><path d="M10 11v6M14 11v6" /></Ico>;
const CopyIcon = () => <Ico><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></Ico>;
const PasteIcon = () => <Ico><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a2 2 0 012-2h2a2 2 0 012 2" /><path d="M9 12h6M9 16h4" /></Ico>;
const MusicIcon = () => <Ico><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></Ico>;
const FillGapIcon = () => <Ico><rect x="3" y="7" width="6" height="10" rx="1" /><rect x="15" y="7" width="6" height="10" rx="1" /><path d="M11 8v8M13 8v8" strokeDasharray="2 2" /></Ico>;
const ExtendIcon = () => <Ico><rect x="3" y="8" width="12" height="8" rx="1" /><path d="M17 12h5M19 9l3 3-3 3" /></Ico>;
const FreezeIcon = () => <Ico><path d="M12 3v18M5 6l14 12M19 6L5 18" /><path d="M9 4l3 2 3-2M9 20l3-2 3 2M4 9l2 3-2 3M20 9l-2 3 2 3" /></Ico>;
const AiIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2l1.8 5.4a2 2 0 001.3 1.3L20.5 10.5l-5.4 1.8a2 2 0 00-1.3 1.3L12 19l-1.8-5.4a2 2 0 00-1.3-1.3L3.5 10.5l5.4-1.8a2 2 0 001.3-1.3L12 2z" />
    <path d="M19 15l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6z" opacity=".7" />
  </svg>
);
const SubsIcon = () => (
  <Ico>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 13h4M13 13h4" />
    <path d="M7 16h3" />
  </Ico>
);
const ScissorsIcon = () => (
  <Ico>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M8.2 7.6L20 18M8.2 16.4L20 6" />
  </Ico>
);
const BeatIcon = () => (
  <Ico>
    <path d="M2 18h4l3-9 3 12 3-15 3 12 2-6h2" fill="none" />
  </Ico>
);
const MagnetIcon = () => (
  <Ico>
    <path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z" fill="none" />
    <path d="M6 8h4M14 8h4" />
  </Ico>
);
const TransitionIcon = () => (
  <Ico>
    <rect x="3" y="6" width="8" height="12" rx="1" />
    <rect x="13" y="6" width="8" height="12" rx="1" />
    <path d="M11 6v12" strokeDasharray="2 2" />
    <path d="M13 6v12" strokeDasharray="2 2" />
  </Ico>
);

interface BtnDef {
  key: string;
  title: string;
  icon: React.ReactNode;
  onClick: () => void;
  modeTool?: ToolType;
  toggleActive?: boolean;
}

export function TimelineToolbar({
  activeTool,
  onToolChange,
  onUndo,
  onRedo,
  onSplit,
  onTrimIn,
  onTrimOut,
  onDelete,
  onCopy,
  onPaste,
  onFreeze,
  onSmartSubs,
  onDeBreath,
  onAutoBeat,
  magnetEnabled,
  onMagnetToggle,
  onAddTransition,
}: TimelineToolbarProps) {
  const toggleMode = (tool: ToolType) =>
    onToolChange(activeTool === tool ? 'select' : tool);

  const groups: BtnDef[][] = [
    [
      { key: 'undo', title: '撤销', icon: <UndoIcon />, onClick: onUndo },
      { key: 'redo', title: '重做', icon: <RedoIcon />, onClick: onRedo },
    ],
    [
      { key: 'split', title: '分割（切开选中片段；未选中时切所有跨线片段）', icon: <SplitIcon />, onClick: onSplit },
    ],
    [
      { key: 'trimIn', title: '入点删除（删掉播放头左侧，后段左移闭合）', icon: <TrimInIcon />, onClick: onTrimIn },
      { key: 'trimOut', title: '出点删除（删掉播放头右侧，后段左移闭合）', icon: <TrimOutIcon />, onClick: onTrimOut },
      { key: 'delete', title: '删除所选片段', icon: <TrashIcon />, onClick: onDelete },
    ],
    [
      { key: 'copy', title: '复制所选片段', icon: <CopyIcon />, onClick: onCopy },
      { key: 'paste', title: '在播放头粘贴', icon: <PasteIcon />, onClick: onPaste },
      { key: 'transition', title: '转场：在选中片段与其相邻片段之间加 0.5s 溶解（再次点击转场角标上的 × 可移除）', icon: <TransitionIcon />, onClick: onAddTransition },
    ],
    [
      { key: 'music', title: 'AI 生成音乐：在音频轨拖出一段范围', icon: <MusicIcon />, onClick: () => toggleMode('music'), modeTool: 'music' },
      { key: 'fillGap', title: 'AI 填补空隙：点击两片段之间的空洞', icon: <FillGapIcon />, onClick: () => toggleMode('fillGap'), modeTool: 'fillGap' },
      { key: 'extend', title: 'AI 延长片段：从片段头/尾向外拖', icon: <ExtendIcon />, onClick: () => toggleMode('extend'), modeTool: 'extend' },
      { key: 'mask', title: '蒙版：给选中片段画遮罩', icon: <AiIcon />, onClick: () => toggleMode('mask'), modeTool: 'mask' },
      { key: 'freeze', title: '冻结：在播放头生成一帧静照插图', icon: <FreezeIcon />, onClick: onFreeze },
    ],
    [
      { key: 'smartSubs', title: '智能字幕：用转录结果一键生成字幕轨', icon: <SubsIcon />, onClick: onSmartSubs },
      { key: 'deBreath', title: '智能去气口：检测并剪掉选中片段（未选中=全部）里的长静音，后段自动闭合，字幕同步平移', icon: <ScissorsIcon />, onClick: onDeBreath },
      { key: 'beat', title: '智能踩点：按选中音频片段的节拍自动打标记（未选中=最长音频）', icon: <BeatIcon />, onClick: onAutoBeat },
    ],
    [
      { key: 'magnet', title: magnetEnabled ? '磁性轨道：开（拖动/删除后空隙自动闭合并吸附）' : '磁性轨道：关', icon: <MagnetIcon />, onClick: onMagnetToggle, toggleActive: magnetEnabled },
    ],
  ];

  return (
    <div className="tl-toolbar" role="toolbar" aria-label="时间线工具栏">
      {groups.map((group, gi) => (
        <div className="tl-toolbar__group" key={gi}>
          {group.map((btn) => (
            <button
              key={btn.key}
              type="button"
              className={`tl-toolbar__btn ${(btn.modeTool && btn.modeTool === activeTool) || btn.toggleActive ? 'tl-toolbar__btn--active' : ''}`}
              title={btn.title}
              onClick={btn.onClick}
            >
              {btn.icon}
            </button>
          ))}
          {gi < groups.length - 1 && <div className="tl-toolbar__sep" />}
        </div>
      ))}
    </div>
  );
}
