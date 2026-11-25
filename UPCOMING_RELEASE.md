# Upcoming Release — Feature Changelog

> **Status:** Draft — update this file as work continues, then copy into a GitHub Release when you ship.  
> **Last updated:** November 26, 2026 (9X 文本朗读)

Use this document to announce what’s new in the next CineGen update. Items marked **(committed)** are already on `main`; items marked **(in progress)** include local/uncommitted work from the current session.

---

## 3D 透视旋转 X/Y（9N） **(committed)**
- 画面页「旋转」下方新增「旋转X」「旋转Y」滑杆（±45°，剪映同款范围）：让画面绕水平/垂直轴立体转动（左上/右下倾斜的海报感）。
- 预览：CSS `perspective(900px) rotateX rotateY`；转场窗口内出现 3D 旋转时 canvas 合成自动回退 DOM（canvas 画不了透视，行为不变）。
- 导出真渲染：ffmpeg `perspective=sense=destination`，帧尺寸不变，画面四角按同一针孔投影模型（焦距随帧高 1.78×H 等比）投到目的四边形，溢出裁掉——与剪映一致。单轨/多轨两条导出路径共用一个 helper（`perspective3d.ts`）。
- DB 新列 rotate_x/rotate_y（ALTER 迁移，老项目默认 0）；SQL 守卫同步 61 列。
- 测试：`perspective3d.test.ts` 12 用例（表达式代入对照数值四边形，抓出投影系数两处 bug）；ffmpeg 真渲染像素验证方向正确；全量 `235 files / 1931 passed`。
## 文字关键帧位移 + 渐变字色（9M） **(committed)**
- 文字/字幕样式条新增「位移」：设 X/Y 偏移（1080p 画布像素），◆ 在**播放头位置**加位移关键帧（可多个，点标签即删）。预览逐帧线性平移；导出 ASS `\move` 逐帧真渲染（ffmpeg 抽帧实测中心 754→954→1154 线性移动）。
- 新增「渐变字」：选第二色后文字自上而下双色渐变（预览 background-clip:text；导出 ASS 近似取主色——libass 无渐变字）。渐变与描边互斥（CSS 限制）。
- 时间语义：位移点 `t` 相对片段起点；实测 libass `\move` 的 t1/t2 为**相对行起点的毫秒**（写厘秒/小数会被按 ms 截断致瞬移，已按实测修正并回归锁定）。
- 字幕样式 JSON 存储，新字段零迁移，老项目兼容。
- 测试：`tests/lib/editor/subtitle-motion.test.ts` 14 用例；全量 `1919 passed`。

## 调色/蒙版关键帧（9L） **(committed)**
- 亮度/对比度/饱和度/色温/蒙版羽化五条新关键帧轨：滑杆右侧 ◆ 加点，点加在**播放头位置**（全属性统一改为剪映手感，含原有变换/音量轨）
- 预览逐帧插值（复用 interpolateProperty + easing）；调色 tab 关键帧列表可见可删可配缓动
- 导出真渲染：ffmpeg `eq` 表达式 `eval=frame`（ffmpeg signalstats 实测帧均值随时间线性变化）；色温 colorbalance 不支持表达式，取片段中点插值常量（近似）
- 单测 color-keys.test 10 用例；全量 1905 用例 + tsc 全绿

## 调色面板：高光 / 阴影 / 褪色（9K） **(committed)**
- 调色页新增三条滑杆：高光（-100..100，调亮部电平）、阴影（-100..100，调暗部电平）、褪色（0..100，抬黑点做胶片褪色感），DB 新列 highlights/shadows/fade_amount
- 导出真渲染：折算 ffmpeg `curves=master` 五点串（0/0.25/0.5/0.75/1），按序单调化保证极端组合曲线不交叉；单轨与多轨两条导出路径都接入；ffmpeg 实测滤镜通过
- 预览 brightness/contrast 折算近似（同 9E 曲线/9I 色轮的预览策略）；「重置调色」一并归零
- 新增 `highlights-shadows-fade.test.ts` 9 用例（单调性/限幅/滤镜串格式）；SQL 守卫测试同步 59 列

## 预览转场 canvas 逐帧真合成（9H） **(committed)**
- 骑缝转场预览从「DOM 双层透明度近似」升级为 canvas 逐帧真合成：`transition-compositor.ts` 在转场窗口内隐藏 A/B 两个 DOM 层，把它们的当前帧（video 实时帧 / img / 冻结 canvas）drawImage 到盖在画面区的 canvas
- 复刻 `transitionFrameVisual()` 全部视觉数学：opacity / CSS filter（ctx.filter，Chromium 语义一致）/ transform（translate 像素 + scale + 旋转 origin）/ clip-path（inset、circle 半径按 CSS `circle(r% at 50% 50%)` 参考盒语义精确换算）
- contain 适配留边透明（主轨透出）；object-fit/posX/posY/scale/旋转与预览 DOM 语义对齐
- 保守回退：同帧多个活跃转场、混合模式层、渐变蒙版（maskImage）、素材不可用 → 自动回退原 DOM 近似；闪光仍由 DOM 遮罩层负责，无双绘
- 测试：`transition-compositor.test.ts` 34 用例（解析器/几何/31 款全类型扫描）+ Electron 渲染进程真 canvas 像素回读 5 项全过（wipe 左右分界、dissolve alpha 混合值、slide 位移、flash 压暗、竖素材 contain 居中）；全量 1886 用例绿

## 色轮 + LUT 导入 **(committed)**
- 调色页新增 Lift/Gamma/Gain 三个 2D 色轮（拖动调 RGB 偏移、双击归零），JSON 存 `clips.color_wheels`
- 导出真渲染：`colorlevels`（黑/白点）+ `curves` 中点（gamma），ffmpeg 实测滤镜链通过
- LUT 导入：`.cube/.dat/.3dl` 文件对话框选择，导出 `lut3d=file='…'`（Windows 路径冒号转义）
- 顺带修复：9E 引入的 clips INSERT VALUES 空槽（`?, , ?`）SQL 语法错误——此前每次片段写库都在静默抛错
- 新增 `tests/lib/editor/color-wheels.test.ts` 20 用例

## 元素面板：形状 / 贴纸 / 背景 **(committed)**
- 素材池工具栏新增「元素」：形状 7 款（矩形/圆角矩形/圆/三角/箭头/星形/横线）、emoji 贴纸 12 款、背景纯色 6 + 渐变 6 预设
- Canvas 直出 1920x1080 透明 PNG，经 writeTempImage 落盘进素材池，可直接拖上时间轴当画中画/背景
- 新增 `src/lib/editor/elements.ts` 纯绘制逻辑 + fake-ctx 单测 12 个（星形 10 点路径/箭头 7 顶点/渐变方向向量等）

## 转场导出真渲染（9F） **(committed)**
- 导出端交界转场改 ffmpeg `xfade` 链真混合：tpad clone 帧骑缝补长，总时长守恒实测（6.000s/180 帧），预览保持骑缝双层近似

## 轨道手感增强（对照 OpenCut-classic 源码） **(committed)**
- 播放中播放头自动跟随：跑出视口即滚动到视口中央（OpenCut handlePlaybackUpdate 同款语义）
- 拖片段/修剪柄接近视口左右边缘自动横向滚动（OpenCut use-edge-auto-scroll 同款：边缘 100px 内按距离加速，最高 15px/帧）
- 拖拽片段"浮起"反馈：dragging 态半透明+阴影+上浮，多选整组一起浮起（React state 传递，跨轨 remount 不丢）

## 第九批 9A：缓动曲线 / 声像 / 自动闪避 **(committed)**
- 关键帧缓动曲线库 `src/lib/editor/easing.ts`：20+ 曲线中文标签（线性/二次/三次/四次/正弦/指数/回弹/ elastic 等 In/Out/InOut），剪映语义=easing 挂在"到达下一关键帧"段上；检查器关键帧列表逐条缓动下拉；`setKeyframeEasing` 操作；旧数据无 easing 保持线性兼容
- 声像 Panning：`Clip.pan`（-1 左 / 1 右），预览 StereoPannerNode 统一输出拓扑（reconnectToOutput，语音滤镜不绕过）；音频页声像滑杆（左/中/右）；导出 `aformat=channel_layouts=stereo,pan=stereo|c0=k*c0|c1=k*c1`（实测 pan=0.75 → 左 -36.1dB / 右 -24.1dB；ffmpeg pan 系数必须在前、单声道素材必须先转立体声）
- 自动闪避 Ducking：`Track.ducking`（轨道头「闪」=本轨为音乐，对话有声时自动压低）+ `Track.isDuckTarget`（「话」=对话目标轨）；预览引擎按目标轨有声区间平滑压低；导出侧多轨混音 ducking 后续批补
- DB 新列迁移：`keyframes.easing`、`clips.pan`、`tracks.ducking`、`tracks.is_duck_target`（ALTER + legacy 重建列名按 DDL 过滤，PRAGMA 不再 prepare）
- 测试：新增 `tests/lib/editor/easing-ducking.test.ts`（端点收敛/方向性/段语义/旧数据兼容）；`KeyframeRow.property` 放宽为 string；tsc 干净，tests/lib/editor + tests/electron/db 164 passed

## 第九批 9B：音频效果链 **(committed)**
- 检查器音频页新增「音频效果」段：降噪/压缩开关 + 低频/中频/高频 EQ 滑杆(-12..12dB) + 混响强度滑杆(0..1)
- 预览：WebAudio 统一效果链（BiquadFilter lowshelf/peaking/highshelf + DynamicsCompressor + feedback-delay 混响 dry/wet 并联），人声分离滤波并入同一链；设置签名不变不重建
- 导出：ffmpeg `bass/equalizer/treble/acompressor/aecho` 多抽头混响（衰减数=抽头数是 ffmpeg 硬约束，实测 `aecho=1.0:0.9:80|160|320:0.65|0.45|0.33` 通过）；`src/lib/editor/audio-fx.ts` 预览/导出同源
- DB：clips 新增 denoise/eq_low/eq_mid/eq_high/compress/reverb 六列（ALTER 迁移），upsertClip 46 列；音频效果链语音分离从 exports 内联迁移进 audio-fx（行为对齐）
- 测试：audio-fx.test.ts 9 用例（激活判定/滤镜顺序/aecho 抽头约束），tests/lib/editor 169 全绿

## 第九批 9C：画面裁剪 / 模糊 / 锐化 **(committed)**

- **裁剪**：Clip 新增 cropTop/Bottom/Left/Right（0..0.45 比例）；检查器调色页「裁剪/模糊」四滑杆；预览 inset clipPath（与蒙版/转场 inset 合并内缩）；导出 `crop+scale=-2:-2`（剪映裁后放大语义，ffmpeg 实测通过）
- **模糊**：0..20px；预览 `filter: blur()`，导出 `gblur=sigma=px/3`
- **锐化**：0..1；预览对比度增强近似，导出 `unsharp=5:5:N`（真实锐化）
- DB：clips 表 6 新列（crop_top/crop_bottom/crop_left/crop_right/blur/sharpen），52 列 upsert；往返测试 3 个；定向 176 全绿


## 第九批 9D：卡拉OK字幕 **(committed)**

- **词级时间戳贯通**：智能字幕导入保留 whisper 词级 `words`（绝对时间线秒）；长句自动拆分时词按字符占比随分句分配，保证每句 ≥1 词、不重不漏
- **卡拉OK开关**：字幕块单条选中显示「唱」切换按钮；字幕轨道头「唱」按钮一键全轨开/关（仅有词级时间戳的字幕生效）；开启的字幕块显示黄色「唱」角标
- **预览逐字点亮**：播放器字幕叠加按播放头逐字变黄（`karaokeSegments`，英文词自动补空格、中文逐字相邻、无词时间戳回退整句）
- **导出烧录**：ASS `\k<厘秒>` 逐字标签 + 配色（未读白、已读黄，与预览一致），ffmpeg 抽帧 1.2s/3.8s 视觉验证逐字点亮正确
- 测试：`tests/lib/editor/karaoke-subtitles.test.ts` 7 用例（导入offset、开关、进度、空格、回退、拆分分配、SRT兼容）；定向 183 全绿；tsc 干净

## 第九批 9E：调色曲线 / 磁性轨道 / 智能踩点 **(committed)**
- 一键调色预设：检查器调色页 8 款滤镜按钮（胶片/复古/冷色/暖色/黑白/鲜艳/奶油/暗角），替换式开关，曲线数据随片段入库（color_preset/curves 两列迁移）
- RGB 曲线：内嵌 SVG 曲线编辑器（单击加点、拖动调形、双击删点，最多 4 点）；导出走 ffmpeg curves= 真渲染（master/r/g/b，实测通过），预览为亮度/对比度近似
- 顺带修复 9C 遗留 bug：clip upsert 的 ON CONFLICT 漏 crop/blur/sharpen 等列，更新后裁剪参数不落库
- 磁性轨道：时间轴工具栏磁铁开关（持久化）；开启后普通删除与拖拽落定自动闭合空隙（compactTracks/closeTrackGapAfter，联动片段跟移）
- 智能踩点：选中音频右键「智能踩点」，从波形峰值包络检测节拍（onset flux+自相关估间隔），按 trim/speed 映射生成橙色「节拍」标记，重复点击增量去重
- 测试：新增 color-beat.test.ts 9 用例，修 beat-detect 重采样索引 bug；定向 12 files / 192 tests 全绿

## 第九批 9F：转场导出真渲染 (xfade) **(committed)**
- 导出不再"顺序拼接近似"：相邻片段交界转场改走 ffmpeg **xfade** 真渲染（xfade-plan.ts：31 款类型 → xfade 名称映射，方向语义对照预览逐条核对）
- 骑缝冻结补长：A 尾/B 头各克隆 d/2 帧（tpad clone，冻结在调色之后），xfade offset 递推保证**组输出时长 = 片段时长之和（守恒）**；连续多转场自动并链（链式 xfade），组音频预拼 concat 硬切（与剪映"画面转场不动音频"一致）
- 顺带修正 concat 输入顺序 bug：旧实现 [v0][v1]…[a0][a1]… 与 concat 要求的 [v][a] 交替不符，2 片段以上多轨导出会类型错位
- 实测：3 段红/绿/蓝测试片 + dissolve(1s) + 左擦(2s) 双转场链导出 6.000s 时长守恒；t=2.0s 抽出红绿 dissolve 混合帧、t=4.0s 抽出左绿右蓝硬边擦除帧（视觉验证）
- 兼容：有时间间隙/旧涟漪重叠存档、无映射类型（fadeToBlack 等单边淡变）自动回退拼接；预览侧仍为 CSS 近似（shader 化列后续）
- 测试：新增 xfade-plan.test.ts 10 用例；定向 13 files / 202 tests 全绿；tsc 干净

## 第九批 9G：文字轨（独立文字样式） **(committed)**
- 字幕栏新增「文本」按钮：播放头处一键新建文字片段（剪映「新建文本」），双击改字、拖动/拉边调时间
- 选中文字浮出样式工具条：字体 5 款、字号、6 预设色+取色器、描边宽/色、加粗/斜体、字距、左中右对齐、顶/中/底位置、半透明底盒、淡入/淡出秒数、卡拉OK唱词色、删除
- 预览与导出同源：预览按容器高度等比缩放（cqh）实时所见即所得；导出 ASS 每条样式独立成行（对齐 9 宫格/BorderStyle 底盒/\fad 淡变/\1c\2c 唱词色），真 ffmpeg 抽帧验证三种样式位置/颜色/描边/底盒全对
- 修 bug：数据库读回字幕丢 words/karaoke——重新打开项目后卡拉OK逐字高亮全部失效
- 测试：新增 subtitle-style.test.ts 13 用例；定向 14 files / 215 tests 全绿；tsc 干净

## 第九批 9I（上）：音量关键帧导出 + NVENC 硬件编码 **(committed)**
- 音量关键帧导出终于生效：时间轴拉好的音量包络不再只在预览里响，导出走 ffmpeg volume 逐帧表达式（实测 1→0 斜坡 RMS 正确衰减至静音）
- 导出面板新增「编码器」下拉：自动（有 N 卡优先硬件，失败自动回退 x264）/ NVIDIA NVENC / x264 软件；NVENC 本机实测通过
- 测试：audio-keys.test.ts 8 用例（迷你表达式解析器真验证分段语义）；定向 15 files / 223 tests 全绿；tsc 干净

## Highlights

- **Director tab:** script-to-Seedance 2.5 shotlist with takes, nested Edit folders, shot-size coverage, and a camera Life slider for filmic moves
- **CINEDANCE / Oneiric clip prompts:** compiled bodies use the Higgsfield Oneiric block order (ACTIVE REFERENCES, FORMAT MODE, SEGMENT n, DIALOGUE, AUDIO, STYLE, POSITIVE LOCKS) instead of ELEMENTS / SHOT n
- **Oneiric Tig skills in-repo:** `skills/tig-acting-task` and `skills/tig-diagram` (blocking map) — scene direction compiles into `ACTING TASK`, staging stills attach last on Generate
- **Global Elements library:** characters, locations, props, and vehicles are shared across projects and organized in folders
- **New fal.ai video models:** Seedance 2.0 (text/image + reference-to-video)
- **Multi-shot workflows:** “Shot Prompt” renamed to **Multi Prompt** (matches Kling 3 API)
- **fal.ai model audit:** 39 cloud models reviewed; inputs, outputs, and routing aligned with official API schemas
- **Video quality controls:** Resolution / quality selectors on every video node that supports them
- **Smarter routing:** Endpoint-based quality tiers (Kling 3, Sora 2, LTX 2.3 Pro/Fast) handled automatically

---

## New Features

### 9W 智能一键成片 **（committed）**
- 素材池右键新增「一键成片」：多选素材按池内顺序自动编辑成新时间线——视频/图片串主轨（图片 3s）、独立音频铺 A 轨、交界自动 0.5s 溶解（剪映半长钳制、不移动片段）
- 时长未知素材自动探测补齐；剪映「一键成片」本地近似，零外部依赖

### 9X 文本朗读（Edge TTS） **（in progress）**
- 选中字幕点样式条「读」→ 选声音/语速 →「朗读」：微软 Edge TTS 本地直连合成（零 API key，默认 zh-CN-XiaoxiaoNeural 小晓）
- 配音自动落入音频轨（起点对齐字幕），配音更长时字幕自动对齐延长；长文本自动切段拼接
- 声音列表懒加载（首次打开弹层拉取，24h 缓存）；新增依赖 msedge-tts + ws

### 9V 智能去气口 **（committed）**
- 工具栏新增剪刀按钮：ffmpeg silencedetect 检测长静音，自动切开→删除→澜漪闭合（剪映「智能剪口播」本地近似，零外部依赖）
- 切点保护 0.12s 防切字；字幕与词级时间戳同步平移；悬空转场自动清理；同素材多片段只检测一次

### 9U 字幕出场动画 **（committed）**
- 字幕样式条新增「出场」下拉：8 款退场动画（渐出/左滑出/右滑出/上飘出/下坠出/放大出/缩小出/旋转出），cue 结束前 0.4s 播放
- 预览按剩余时间确定性计算，与入场动画可共存；导出 ASS 行尾 \move/\t/\fad 真渲染；与「淡出秒数」同设时出场动画优先
- 修复：「渐」渐变字按钮关闭后再点无法重新开启

### 9T 花字样式库 **（committed）**
- 字幕样式条新增「花字」下拉：10 款一键整套样式（经典白/金标题/红爆/蓝科技/荧光绿/黄底盒/半透盒/紫渐变/日落渐变/水墨）
- 外观整套替换并显式清除旧底盒/旧渐变；保留入场动画、位移关键帧、对齐、字体、淡入出
- 导出 ASS 真渲染字色/描边/底盒；渐变花字导出为纯色近似（主色）

### 9S 文字入场动画 **(committed)**
- 字幕样式条新增「动画」下拉 10 款：打字机 / 弹出 / 弹跳 / 上浮 / 下落 / 左滑入 / 右滑入 / 旋转 / 放大 / 缩小
- 预览按播放头确定性计算入场（拖播放头画面正确、不重放 CSS 动画）；导出 ASS 真渲染：打字机=逐字 `\k`+透明 Secondary、位移类=`\move`、变换类=`\t`
- 与 9M 自定义位移共存：设了 motion 关键帧时 motion 优先；与卡拉OK同开时卡拉OK优先

### 9R 蒙版导出真渲染 **(committed)**
- 片段「蒙版」此前只在预览生效，导出成片丢失遮罩；现在导出 ffmpeg 链用 geq 逐像素乘遮罩函数真渲染。
- 6 种形状全部支持：圆形 / 线性 / 镜面 / 矩形 / 心形 / 星形，含羽化与反选；羽化边缘为平滑渐变。
- 画中画（叠加轨）蒙版外区域真透明，透出主轨画面；主轨自身蒙版外区域变黑（与预览黑底一致）。
- 蒙版羽化关键帧在导出取片段中点值（近似）。

### 9Q 自动闪避（Ducking）导出真渲染 **(committed)**
- 此前「闪/话」闪避只在预览生效，导出成片不压低；现在导出对齐预览：开启「闪」的轨上所有片段，在「话」轨有声期间自动压低到 30%（250ms 梯形斜坡）
- 实现：`ducking-export.ts` 生成 ffmpeg `volume='if(lt(t,…)…)':eval=frame` 梯形包络表达式；单条音乐被多段对话切割时自动合并窗口（间隙 <500ms 斜坡不重叠）；对话区间跳过片段 fade-in 头部，与预览引擎一致
- 对话轨静音、无对话、音乐轨未开闪避时零开销；音量关键帧与 duck 包络相乘共存
- 验证：`ducking-export.test.ts` 9 用例；应用同款表达式 ffmpeg 实测压低 10.5dB（0.3x 理论 10.46dB）、结束后恢复

### 9P 智能补帧 **(committed)**
- 检查器·画面页新增「智能补帧（慢放导出时生效）」三档（关闭/标准/丝滑），对标剪映变速「优」/丝滑慢动作；仅视频片段显示
- 导出插帧走 ffmpeg minterpolate：标准=`mi_mode=blend`（混合补帧，快）；丝滑=`mi_mode=mci + aobmc/bidir/vsbmc`（块运动估计真生成中间帧，导出明显变慢）
- 仅慢放（speed<1）时生效——匀速/加速无补帧收益（与剪映一致）；插在变速 setpts/几何链之后直接补到时间线输出帧率
- 单轨与多轨（含画中画）两条导出路径都支持；DB 新列 `clips.frame_interpolation`（INTEGER 0/1/2，ALTER 迁移）；预览不模拟（UI 标注导出时生效）
- 验证：`frame-interp.test.ts` 7 用例；端到端走应用真实 planner 图渲染 0.5x 慢放素材，重复帧 48.7% → 0.8%、逐帧亮度差 2.79 → 3.63（真插帧）`E2E_MCI_OK`

### 9O 视频防抖 **(committed)**
- 检查器·画面页新增「视频防抖」三档（关闭/推荐/最稳），对标剪映画面面板防抖开关；仅导出时生效（预览不模拟，UI 已标注）
- 导出走 ffmpeg vidstab 双遍：主跑前每片段先跑 `vidstabdetect` 写 .trf（-f null 丢弃），主跑滤镜链 `setpts` 后插 `vidstabtransform=optzoom=1`（自动裁边防黑角）
- 单轨 concat 与多轨合成两条导出路径都支持（主轨+画中画叠加轨均可防抖）；detect 失败自动降级为不防抖，导出不失败
- DB 新列 `clips.stabilize`（INTEGER 0/1/2，ALTER 迁移）；.trf 临时文件写输出目录（相对名避开 Windows 盘符冒号转义坑）
- 验证：`stabilize.test.ts` 7 用例；端到端走应用真实 planner 图渲染抖动素材，白盒质心抖动 MAD 12/10 → 0/0（降 100%）`E2E_VIDSTAB_OK`

### 剪辑页：转场入口 + 剪映式检查器 **(in progress)**

- 工具栏「转场」按钮改为打开**剪映式转场面板**（左栏内嵌替换素材库）：11 种效果网格（叠化/闪黑/闪白/四向擦除/圆形/双向推入/放大）+ 时长滑块 + 「应用到全部」+「删除转场」；点轨道上的转场角标选中并编辑它
- 转场按剪映**涟漪语义**：新建/改时长时交界之后的全部内容整体移动（时间线缩短/增长，不留空隙）；不要求两侧有裁剩素材（时长自动钳到可见时长 40%）；内核新增 `applyDissolveBetween/setTransitionDuration/applyTransitionToAll/resolveTransitionJunction`
- 播放引擎支持重叠转场全家桶：闪黑/闪白走全屏闪光遮罩，擦除/圆形走 CSS clip-path，推入走 translateX，放大走 scale；进入方 B 层自动提层
- 修复 `removeTransition`：删除溶解转场时 clipB 弹回原位，不再留下永久重叠
- 素材库卡片剪映化：缩略图默认更大（96px），文件名叠在缩略图底部渐变上，类型徽标中文化（视频/音频/图片/时间线），片段计数中文化
- 页面格局剪映化：默认布局改为**时间轴通长**（素材栏只占上半区，存档自动迁移）；**右上角面板固定常驻**，带剪映式六 tab：画面 / 动画 / 转场 / 调色 / 音频 / AI
- 「画面」tab 做实：位置X/Y、缩放、旋转、不透明度、翻转（双击滑杆重置）；「动画」tab 做实：入场 9 款/出场 8 款预设+动画时长（渐显/放大/缩小/四向滑入滑出/旋转/弹入），预览全效果、导出按淡化近似；「调色」tab 新增：亮度/对比度/饱和度（预览 CSS filter，导出 ffmpeg eq）；「AI」仍为占位
- 布局比例对齐剪映：默认左栏 300px、右栏 330px、预览/时间轴分割 0.52；拖动范围左/右栏 260–420px、上下分割 0.35–0.75（剪映专业版 1080p 默认布局量级）
- 新片段属性持久化到项目数据库（clips 表 +10 列自动迁移：pos_x/pos_y/scale/rotation/anim_in/anim_out/anim_duration/brightness/contrast/saturate）
- 检查器参数行剪映化：滑杆右侧改为**可直接键入的数值框**（回车/失焦生效，自动 clamp，带单位 x/%/°/s；音量改剪映式百分比；双击整行重置）
- **测试套件全面修复（100% 绿）**：全量 217 文件 / 1735 用例通过（修前 219 失败）。根因：① shell 带 NODE_ENV=production 使 React 加载 production 构建缺 act()，测试环境钉死 NODE_ENV=test；② Windows 平台断言（chmod 0600、/tmp 路径、file:// URL 形态）；③ Vitest 4 已移除 environmentMatchGlobs 一直没生效，改为 @vitest-environment pragma；④ MCP viewer 构建产物不同步，npm run build:mcp 重新生成。
- **audio-sync worker 死循环 bug（生产代码）**：crossCorrelatePcm 的 coarseStep/fineStep 用 floor(sampleRate×0.01) 在低采样率下为 0，for 步进 0 永久挂起（音频同步 worker 卡死）。已 Math.max(1,…) 修复并有测试覆盖。
- **local-media:// Windows 解析 bug（生产代码）**：resolveLocalSourcePath 前缀判定写成 'local-media://file/'，Windows 路径 local-media://fileC:\… 永不命中，AI 素材引用解析失败；同时 file:// 分支改用 fileURLToPath。
- **导出变速时长 bug 修复（自查发现）**：payload 里 clip.duration 是时间线有效时长，导出输入却按 `duration/speed` 裁剪再 setpts 加速，导致 2x 片段只导出 1/4 时长（2x 片段成片 0.97s 而非 2s）。已改为按 `duration*speed` 消耗源素材（真 ffmpeg 实测 2x 段精确 2.00s）。磁带变速/移调滤镜先统一 aresample=48000 再 asetrate，44.1k 源不再变调不准。
- **新增自检测试** `tests/lib/editor/clip-features.test.ts`（20 例）：变换关键帧插值、pitch/rotation/scale clamp、字段清理、音效库、DB 往返、动画视觉。
- **剪映功能查缺补漏全部落地（第八批，"都检查一遍，都放进去，不要留着不做"）**：
  - **变换关键帧**：位置X/Y、缩放、旋转、不透明度、音量全部支持菱形◆一键加关键帧（剪映同款按钮），预览按关键帧插值动画；关键帧列表显示属性名
  - **变速双模式**：常规（音调随速度，磁带效应）/ 曲线·保音调（预览 preservesPitch，导出 asetrate vs atempo 链）
  - **语音分离**：保留环境音 / 仅保留人声（预览 WebAudio 滤波链近似，导出 lowpass/highpass+lowpass；剪映真人声分离是 AI，UI 已注明）
  - **音调**滑杆 0.5–2x（预览 playbackRate 近似，导出 asetrate+atempo 精确）
  - **音效** 10 款（亲吻/拳击/点击/鼠标/相机/开门/呼啸/叮/爆炸/玻璃）：预览 WebAudio 即时合成、片段起点触发；导出 lavfi 合成源 + adelay 定位 + amix 混入（ffmpeg 全链路实测通过）
  - **抠像**：智能抠像（预览增强近似）+ 色度抠像（选背景色；预览 CSS 色底，导出 chromakey 实测通过）
  - Clip 新字段 speedMode/voiceMode/cutoutMode/cutoutBgColor/soundEffect/pitch 全链路持久化（DB 迁移，upsert 现 39 列）
  - 诚实边界：真实 AI 人声分离/逐帧抠像/文本朗读（需 ElevenLabs key）未接模型，UI 明示"近似/规划中"，不留假按钮
- **剪映功能整体搬入（第七批，"把开源剪映的功能都放进来"）**：
  - 转场库 11 → **31 款剪映真名效果**，按剪映分组（基础/擦除/滑动/运镜/幻灯片/遮罩/特效）+ 分组筛选 tab：新增模糊叠化、色彩溶解、横/竖向拉幕、上/下滑动、推近、拉远、旋焦、翻页、立方体、压缩、弹跳、分割、星星、爱心、撕纸、故障、快门、动感模糊、扫光（全部 CSS clip-path/transform/filter 可实现子集；剪映全库 1137 款需 shader）
  - **混合模式 10 款**（正片叠底/柔光/滤色/叠加…与 pycapcut mix_mode_meta 同款，预览=CSS mix-blend-mode）——画面页新增
  - **蒙版 6 款**（线性/镜面/圆形/矩形/爱心/星形 + 内缩/羽化滑杆 + 反选，预览=CSS mask/clip-path 近似）——画面页新增
  - **色温**滑杆（调色页；预览 sepia+hue-rotate 近似，导出 colorbalance）
  - 入场动画 9→16 款、出场 8→12 款（剪映真名：向上滑动/模糊渐显/螺旋飞入/左右抖动/下沉消失…，动画库新增 blurPx）
  - Clip 新字段 temperature/mixMode/maskType/maskFeather/maskInvert 全链路持久化（DB 5 列迁移+converters+导出参数）
- **转场内核改为剪映真实模型（重大）**：经 pycapcut（直接读写剪映 draft 的工程实现）实证——剪映转场只是片段上的一个属性，**添加/删除/改时长都不移动任何片段，时间线总长不变**。彻底移除自造"涟漪"语义：B 不再左移、时间线不再缩短，从根上消灭"转场导致音频错位"。预览中转场窗口**骑在交界上居中**（前半吃 A 尾、后半吃 B 头），窗口超出单段的画用冻结帧补（= 剪映的补重复帧）；转场块 UI 同样骑缝居中。时长上限改为剪映官方规则：较短片段可见时长的一半。旧"涟漪存档"自动识别并按旧语义回弹，不会留重叠
- **转场焦点改为剪映"添加到轨道"规则**：选中一个片段时，播放头在其前半段=把转场加到它的**头部交界**，后半段=**尾部交界**（旧逻辑永远优先尾部，导致"加的不是我选的那段"）；点选视频连带联动音频不再被误判为"选中两个片段"；单侧无紧邻片段时自动回退另一侧
- **修复转场删除后音频永久错位**：removeTransition 从"只弹 clipB"改为全轨涟漪回位（任何重叠式转场类型都回弹，非仅叠化），联动音频 snap 保险；添加/改时长时自动切分跨交界的长音频（BGM），其后半段随涟漪移动不再掉队
- 检查器面板全中文 + 剪映式分组（变速/声音/画面/关键帧）：视频片段现可调音量（dB 显示）与淡入/淡出时长；音量调整自动传播给联动音频片段（剪映语义：在视频上调音量=调它的声音）
- 导出渲染补齐：片段不透明度（colorchannelmixer）与水平/垂直翻转（hflip/vflip）现在体现在导出成片里，之前只有预览生效

### Studio: Edit video mode **(in progress)**

- **Edit video** joins **Frames** and **References** in the Studio guidance menu (panel and docked bar) for Seedance 2.x, the models whose reference-to-video route actually edits a clip. Picking it says up front that the job is an edit, so the request carries the provider's inherited-length sentinel on the **first** submit — no charged-then-refunded task and retry to discover the verdict
- A **Video to edit** slot names the clip the way the frame slots name stills: choose it from the Space's own videos or **From your computer** (the docked tile picks from disk, like the frame tiles). The clip leads the reference list, so Elements attached alongside it read as what to change it into — "replace the player wearing 13 with this character sheet"
- The duration control disappears in this mode rather than being ignored: an edit takes its length and framing from the clip. The choice and the clip survive a reload, and **Reuse** on an edit reopens the composer in Edit video with the same clip when that asset is still in the project

### Header Assistant **(in progress)**
- Chat bubble to the **right of Settings** opens a right drawer. Ask questions or give tasks about the current project (Director shots, timelines, assets). The model picker is the same **Director LLM** custom dropdown (Claude Code, Codex, Gemini CLI, ChatGPT Luna, OpenAI Luna, fal.ai, Higgsfield). Replies render as markdown; `cinegen-skill-action` JSON is hidden and shown as an **Add / Apply** button (same as Copilot). Prompts use Director **@Tags** (`@Peter`, `@Sofa`) from the breakdown, including ACTIVE REFERENCES. **Add to Spaces** also drops matching Element stills onto the model’s Medias / Image ports — `@tags` in the prompt text alone do not send reference images. Thread is saved per project. Esc or the dimmed area closes it.

### Director tab **(in progress)**
- New workspace tab between **Spaces** and **Edit** that turns a script or idea into timed Seedance 2.5 clips
- Breakdown reviews characters/locations/props/vehicles and matches existing Elements by `@Tag` / name. Unmatched items stay as **suggestions** on the Breakdown rail (big ref image left, info right) — **Assign to existing** or **Create new element** (opens the New Element modal). Approving no longer auto-creates library entries, so you don't have to delete extras on the Elements page
- Shotlist compiler uses CINEDANCE / Oneiric prompt blocks (ACTIVE REFERENCES, FORMAT MODE, `SEGMENT n` with LENS / ACTION TASK, DIALOGUE, AUDIO, STYLE, POSITIVE LOCKS); isolate the selected beat as full multishot, held to clip length, or native length without creating a second clip **(in progress)**
- Generate queues takes per variant into `Director / Scene / Clip / Full|Shot N` media-pool folders (`1A · T01`, `1A · S3 · T01`)
- Look bible builder: upload a script, pick a Seedance genre, type film references, drop mood-board stills — **Look notes** live-updates from those refs and stays editable; **Rewrite with LLM** attaches up to 6 stills so the model can see them and write palette/lighting into the prefix that every clip prompt uses
- Breakdown / shotlist / look bible / rewrite run through a picked **Claude, Codex, or Gemini CLI** (same install detect as Copilot) — no fal key required
- Director CLI jobs use headless Claude `--permission-mode dontAsk`, show errors instead of spinning **Writing…**, and time out / cancel if the CLI hangs
- Look bible style prefix, director notes Keep/Discard rewrite, and a Seedance 2.5 video adapter (future model versions are extra adapters, not UI rewrites)

### Director tab: LLM script breakdown **(in progress)**

- Breakdown is **LLM-only**: the chosen Director LLM reads the script as a professional script supervisor / breakdown artist and returns the complete character, location, prop and vehicle list. The old instant lexicon extractor no longer auto-fills the rail while you type
- Accuracy pass: the script is sent with numbered **ACTION** lines; the model must quote evidence for each item using the script's own words (`jacket`, not "wardrobe"). A second supervisor audit then re-walks those lines for misses (ordinary clothes and furniture are the usual gaps) — still LLM judgment, not a noun list
- Rail cards are suggestions, not auto-created library Elements: big ref image on the left, name / `@tag` / INT-DAY pill on the right. Dismiss with ✕ (hides from this scene, or from every scene it appears in when **All scenes** is selected). Click a card to jump to its first highlight in the script — the mention lights up for a second so you can spot it. **Assign to existing** links a library element; **Create new element** opens the New Element modal
- Uploading a script starts the LLM breakdown immediately — no need to click **Run breakdown**. The button stays so you can re-run after you edit the script. Auto-sync will not fire a second pass for that same upload
- Scene nav has **All scenes** (default) so the right panel lists every unique element in the show at once; pick SC1 / SC2 / … to filter to that scene. The Approve button is gone — shotlisting no longer waits on it
- Full re-runs drop unassigned leftovers the model no longer listed; assigned Elements, scene headings, and enrichment (descriptions, profiles, voices) are kept. A scoped edit only adds/updates from the changed scenes
- Auto-sync waits for that LLM pass before shotlisting — a failed breakdown no longer continues into an empty bible

### Director tab: film-craft prompt system **(committed)**

- Breakdown, shotlist, look bible and rewrite jobs now run on a shared **craft doctrine** (`src/lib/director/craft/`) covering spatial blocking, lens optics, physics/lighting, character performance and palette discipline
- **Lens locks replace focal-length metadata:** clips carry a diagonal field of view (8° / 18° / 29° / 47° / 84° / 107°) that compiles into observable optical language plus the anti-drift lock for that lens — a stray value snaps to the nearest anchor
- **Blocking block** per clip: screen positions, body facing, gaze targets, depth and landmark contact, with a warning when vague proximity words (`near`, `beside`, `around`) leave the geography free to flip
- **Acting tasks** per character in frame follow `skills/tig-acting-task`: compiled `ACTING TASK — @tag` with **SCENE DIRECTION** (scene event), motive / goal / obstacle / tactic, dialogue-keyed moments, and the eye-life safety line. Scene **physical action** is a line under SCENE CONTEXT. Characters still carry an acting profile and a **locked voice** pasted only where they speak
- **Staging references** (blocking maps) follow `skills/tig-diagram`: schematic outline diagram prompt, `@staging_` connector in LOCATION MAP, and the staging still attached **last** on Generate so photo refs dominate the style vote
- Compiled clip bodies follow the **CINEDANCE / Oneiric** skeleton: **SCENE CONTEXT → ACTIVE REFERENCES → LOCATION MAP (exact positions) → FORMAT MODE → SEGMENT n (LENS + ACTING TASK) → DIALOGUE → AUDIO → STYLE → POSITIVE LOCKS**. Empty blocks (PHYSICS, LIGHTING) are omitted. Beat `cam` becomes the segment label and `LENS:` line; clip-level CAMERA sits under FORMAT MODE. Breakdown copy fills ACTIVE REFERENCES as `@tag: … 100% matches the reference` (locations: architecture/materials/clutter/light only)

### Director tab: Generate page redesign **(in progress)**

- Two-column workspace: the left column is the **production console** — clip identity with generate actions in the title row, 16:9 viewer, takes grouped by Full vs each isolated shot (native / held); the right column is the **prompt stack** — collapsible sections for **Director's notes** (open by default), Prompt, Edit body, Camera, Shots, Setup, Craft, and Style & constraints (the rest collapsed by default) (clicking S1 / S2 in the variant bar still opens Shots and jumps to that beat). Generate notes patch the clip like Shotlist so the compiled Prompt updates immediately
- Variant selection is a **segmented control**: Full multishot · S1 · S2 · S3, with a Held/Native length toggle appearing when a shot is isolated — replacing the old separate beat list + three buttons
- Queue tick sits next to **Generate queued** (also still on Shotlist rows and the structure rail) so the prompt stack starts at the top of the column; Edit body textarea is taller (~320px) so more of the compiled prompt is visible without scrolling
- Generate actions sit in the **title row, top right**: accent **Generate 1A** for this clip, a quiet divider, then the queue tick + **Queued · N** + **Scene N** — no boxed THIS CLIP / BATCH card under the viewer. Hover titles still spell out the scope. The Seedance / queued / scene / show line sits under that cluster.
- Collapses to one column on narrow windows
- **Delete any take** from the takes board: in-chip delete control (always visible on failed/red takes), right-click, or Delete/Backspace. A dark in-app confirm (Cancel / Delete) replaces the browser dialog; live takes warn that they are still generating. Linked media-pool assets are removed with the take **(in progress)**
- Media-pool take names use the paper slate (`1A · T01`, `1A · S1 · T01`) instead of leaking the stored clip id (`S01_1-p0a_S1_T01`). Opening Edit rewrites leftover names and clip folders **(in progress)**
- **Shot grammar + camera movement** on Generate and Shotlist: size / bodies / dirty-clean / angle chips per beat; the variant bar labels each beat `S1 · MCU` / `S2 · WS` from the grammar (or the LLM cam line); a beat with no size of its own **holds the previous setup** (`S4 · CU` after an S3 CU, hover: same setup as S3). A **HARD CUT / REVERSE CUT / portrait** is a new setup, not a hold — only true continuations share a color wash; the selected shot keeps a gold inset ring. Chips light up from that cam line (`medium two shot` → MS + Two-shot, OTS + dirty from a shoulder-in-the-foreground). Each shot shows the LLM beat in plain language (cam + who + action + line) so you know what you are rewriting; **Reset** restores that first cam / action / line / chips. Scene coverage (master, singles, OTS, two-shot, insert) stamps empty beats; **Use this CU for every CU in the scene** copies a liked size. Hover a chip (or read the line under the row) for the plain-language framing — WS is a wide of full bodies in the room, CU is a face, OTS looks past one person to the other. Camera stays locked off unless you pick a move (dolly, track, crane, pan, tilt) or push the **Life** slider, which injects a filmic move when the frame feels static. Isolation allows that one move and still bans everything else. Acting take notes plus Whisper/Under/Full, Hold/Pick up/Overlap, and eyeline chips compile into `TAKE NOTE` / `DIRECTION`. Scene line of action locks screen direction **(in progress)**
- **Blocking map from a liked take:** pause the viewer, **Set as frame**, then **Make blocking map**. Higgsfield Nano Banana draws the tig-diagram schematic from that still and stores it as the clip's staging reference (or copies it to the whole scene). If CineGen misses the finished URL, **Load from Higgsfield** pulls the completed outline. **Clear this shot** empties the Frame and Map stills on this clip (saved storyboard cards stay). The Frame · map strip is a collapsed section like Prompt / Craft (header shows frame set / map ready / drawing). Generate still attaches the map last so photo refs keep the look **(in progress)**
- **Frame · map storyboard:** saved maps sit in a **Saved framings** strip under the current Frame / Map stills. **Set as frame** on an isolated take tags that shot; on **Full multishot** the playhead is mapped to S1 / S2 / S3… from beat timings so a pause in the CU stretch saves as that CU. The card keeps chips + cam line. Clicking it on another shot rewrites coverage; the blocking diagram still attaches last on Generate **(in progress)**
- **Full-take shot ruler:** under the Generate viewer, a **S1 / S2 / S3** timeline sizes each beat by duration. Click a shot to seek the Full take there (and jump the Shots list). Times are **baked into that take** from the SEGMENT headings in the prompt that made the video, so rewriting Shots later does not move the cuts. Overlapping `from`/`to` clip at the next shot’s start (S2 to 13 / S3 from 12 → S3 at 12s). Isolate from the variant bar as before **(in progress)**

### Director tab: Setup + Look bible chrome **(in progress)**

- **Setup** and **Look bible** are a paired control next to Auto-sync (same treatment as the stage tabs), with line icons instead of emoji and a quiet active state
- Script page **Start over** / **Upload** use the same paired control (line icons, shared pill) as Setup / Look bible; **Run breakdown** stays the accent action
- Setup is a full-width production strip: segmented **Clip length / Aspect / Resolution**, a flattened Adapter select (no native 3D dropdown), and **Generate audio** on the same switch as Auto-sync. **Clip length** here is the source of truth for shotlisting (how long each new clip runs); the duplicate picker next to **Shotlist show** is gone
- Look bible is a two-column sheet: genre chips, film-reference composer, and a drag-and-drop mood board (capped at 6 stills) on the left; **Look notes** as the document on the right with Rewrite / Update from refs in the header
- Left rails share the Script panel's **270px** width (Breakdown scene nav, Shotlist/Generate structure tree) so switching tabs doesn't jump the center column **(in progress)**
- Script scene list: stacked **SC#** over the heading, with card padding and 8px gaps so rows no longer sit on top of each other **(in progress)**
- Script Assistant context: **drag across lines** (or ⌘-click to add) — each script line is its own block, so a normal text highlight couldn't span them; the chip shows **N lines** and those blocks stay tinted **(in progress)**

### Director tab: Shotlist page redesign **(in progress)**

- The Shotlist tab is now a **planning document** (modeled on the Higgsfield HTML shotlist — nothing on this page generates video): an **asset registry** strip up top with element thumbnails, a collapsible **style prefix** section, and every clip as an independently collapsible row — queue checkbox, id/title, running timecode, shots pill and **Copy prompt** in the header; the open body shows element chips, the shotmap and the **full compiled prompt as readable text** (no scroll box). Queue marks feed the Generate tab's "Generate queued"
- **Director's notes per scene**: a notes box under each scene's clips — write freeform notes referencing clips by label ("1A should be a medium close-up · 1B — Peter's tone more angry"), hit **Apply notes with LLM** (or ⌘↵), and the LLM patches exactly the clips the notes mention: framing notes move the lens lock and beat camera language, tone notes rewrite the acting task as behaviour (never emotion adjectives), everything unmentioned stays untouched. Updates land in the structured clip data so the shotmap and compiled prompt both refresh; label-as-id answers are remapped so a sloppy model can't duplicate clips
- **Director's notes per clip**: the same notes box sits **above the compiled prompt** on each open clip — this clip is implied (no need to type 1A), and you can name shots as S1 / S2. **Apply notes with LLM** rewrites only that clip; other clips in the scene stay. The notes field **clears after a successful apply**. **Reset to original** (clip or scene) and per-shot **Reset** restore the first shotlist write — later notes / redo do not overwrite that snapshot. Scene-level notes remain for cross-clip notes. **Generate uses the same apply** on Full or an isolated shot (unnamed notes hit the visible shot) so the Prompt panel updates instead of a hidden Keep/Discard draft **(in progress)**
- **Per-shot isolation on the shotmap** (matches the Higgsfield HTML shotlist interaction): every shot row carries two buttons — hold this shot as one unbroken take for the **full clip length**, or take it at its **own native length** — plus a **Full multishot** reset; isolating rewrites the displayed prompt live (single-take format, camera lock, isolated-prefix rewrite) and the same variant carries over to the Generate tab
- **Clip length lives in Setup**: 10/15/20/30s in the Setup drawer sets shot density for the next shotlist run (existing clips keep their timing); a totals line tracks clips · shots · total runtime as the board fills
- **Per-scene shotlisting**: every scene block has its own Shotlist / Re-shotlist button plus inline scene **event** and **physical action** fields, so a single scene can be (re)broken without touching the rest of the show. **Coverage / line of action / camera movement** sit in a collapsible **Coverage** section, closed by default. **Re-shotlist scene** (and Shotlist show, once clips exist) asks for confirm first — it replaces those clips and drops their takes. Each shot row has **Redo** to rewrite just that camera; duration and dialogue stay. **Redo** on the clip (next to Copy prompt / Full multishot) rebuilds that clip's whole coverage — 1A stays 1A, other clips in the scene are untouched **(in progress)**
- **Compiled prompts match CINEDANCE / Oneiric**: same blocks in the same order (SCENE CONTEXT, ACTIVE REFERENCES, LOCATION MAP, FORMAT MODE, SEGMENT n, DIALOGUE, AUDIO, STYLE, POSITIVE LOCKS). Multi-shot clips are a controlled HARD-CUT sequence; a single beat is a continuous take. Acting compiles as `ACTING TASK —` on the matching segment, with scene direction from the scene event **(in progress)**
- **Single-beat clips compile as held singles**: `ONE CONTINUOUS UNBROKEN TAKE — a cut is a failed take` instead of "one shot with hard cuts", per the CINEDANCE format-mode rule
- **Dialogue discipline compiles automatically**: any clip carrying a quoted line now ships the CINEDANCE audio lock (only scripted lines spoken, lips still when silent, listeners say nothing, ambient ducks under dialogue) in both full and isolated variants
- Shotlist segmentation now knows the **4-second shot floor** (below it the model whips/blends), that a beat needing six angles is two clips, that **held singles are often the strongest 30s material**, and that dialogue cuts land where the power shifts — not at every line
- **ChatGPT Luna as a director LLM**: the picker offers **ChatGPT Luna** (`gpt-5.6-luna` via the Codex CLI). It uses your **ChatGPT Codex quota**, not the cheap API rate — if Codex is rate-limited, pick fal.ai or OpenAI Luna until it resets. Director JSON jobs now skip `~/.codex/config.toml` MCP servers, run in an empty workspace, and send the prompt on stdin so shotlist batches do not boot Linear/Cloudflare MCP or hang on “Reading additional input from stdin”. **(in progress)**
- **OpenAI Luna as a director LLM**: a second picker option, **OpenAI Luna**, runs the same `gpt-5.6-luna` model through the **OpenAI API** (`$0.20 / $1.20` token rate). Add an OpenAI key in Settings; Director JSON jobs go through main-process Chat Completions (`json_object`, low reasoning) so the renderer never hits `api.openai.com` directly. Shotlisting can run up to 3 concurrent API jobs, like fal. A Spend / Tokens / Requests card sits at the bottom of the left rail on **Script, Breakdown, Shotlist, and Generate** (same layout as the LLM tab), priced from each response's token counts (cached input at `$0.02/M`, long-context >272k input at 2×/1.5×). Hover for in/out tokens and the last request. **(in progress)**
- **fal.ai as a director LLM**: the LLM picker now offers **fal.ai — Gemini 2.5 Flash** (via `fal-ai/any-llm`, latency priority) alongside the Claude/Codex/Gemini CLIs — typically much faster than a local CLI round-trip. Enabled whenever a fal key is set in Settings; it also becomes the automatic fallback when no CLI is installed. The Script Assistant chat stays on a CLI (fal has no streaming chat path)
- **Higgsfield as a director LLM (plumbed, gated off)**: the picker shows **Higgsfield — GPT-5 mini** (their `llm_text` model) but disabled with the reason — Higgsfield's CLI cannot run LLM jobs end to end today: pre-1.x builds submit `llm_text` but never print the answer, and CLI 1.1.23's v2-alpha generate path refuses to submit it. Full plumbing (provider, transport via `higgsfield:generate`, `result_json` text extraction, error mapping) is in place behind `HIGGSFIELD_LLM_CLI_SUPPORTED` — one flag flip when Higgsfield ships CLI LLM support
- **Start over is now a real reset**: it clears the script *and* the breakdown, scenes, clips, style prefix, and sync state (library Elements are kept), stops any running CLI job, and drops results from still-in-flight jobs so a late "Shotlisting show…" can't repopulate the cleared board — previously it cleared only the script and the breakdown badge kept its count
- **Full-scene coverage, not highlights**: shotlisting now runs **one LLM call per scene** (each gets the full output budget; clips land on the board progressively), the job input carries only that scene's script slice plus a **coverage target** estimated from its word count (~1 page ≈ 1 min ≈ three 20s clips), and the system prompt mandates walking the scene first line to last — "a nine-page scene needs twenty or more clips, never two". Scenes are written in **small batches** that land on the board as each returns — 3 clips on the first request (fast first paint; measured cost is ~2k output tokens per clip) then 5 per continuation, up to 20 rounds with a 5-minute timeout per call — until the model reports the scene's final line is covered, so long scenes stream in progressively instead of arriving after one giant response. Running status is a short **Shotlisting…** plus **Stop** at the far right of the Shotlist action row — no scene name, part count, or clip estimate
- **Per-scene element scoping + fast CLI model**: every shotlist request now carries only the breakdown elements the scene actually uses (detected by the same matcher that powers breakdown highlighting, plus per-scene AI suggestions and manual overrides; falls back to the full bible when a scene can't be matched) — on a 64-element show this cuts the prompt dramatically for every provider. Claude Code CLI shotlist batches also run on **Haiku** instead of Sonnet, closing most of the speed gap with fal
- **fal.ai shotlist parallelism:** fal shotlisting now runs **up to 3 Gemini Flash jobs at once**. A ~12-clip scene is split into chronological script slices that generate in parallel (clips still land in scene order); **Shotlist show** shoots every scene concurrently instead of waiting for scene 1 to finish. CLI/Higgsfield stay sequential (one local process). Slice splits follow screenplay lines (not blank paragraphs) so a dialogue scene cannot collapse into one 60s 13-clip job. **(in progress)**
- **New clips no longer orphan on arrival**: the shotlist LLM answers with invented scene ids ("scene-1") while the deterministic breakdown assigns real ones — the merge now remaps every incoming clip onto the existing scene (by id, then heading, then scene number, then the clip-id prefix), the job input hands the LLM the real `[sceneId: …]` values, and the system prompt forbids inventing ids. Previously every fresh shotlist run produced clips pointing at nonexistent scenes — invisible on the board and counted only by the totals
- **Zero-click flow actually works now**: auto-sync's scoped shotlist runs used to shotlist only the FIRST changed scene — on a fresh script upload that meant one scene got clips and the rest silently stayed empty; every changed scene is now shotlisted. A failed LLM breakdown stops the chain (no shotlist against an empty bible), the run stays dirty for retry on the next edit, and the Shotlist page shows live status ("Shotlisting 3 scenes…") and surfaces auto-sync errors with a fix hint instead of failing silently. Shotlist buttons no longer wait for breakdown approval

### LLM tab: Acoustic-emotional clip analysis **(in progress)**

- Copilot can now analyze the **audio performance** of each clip (vocal delivery, emotion, energy, pacing) and detect **silence boundaries**; results are stored per-asset and joined into the project insight index so chat can answer performance questions with real timecodes
- **Local Gemini CLI is the primary transport** (no API key, hears the audio track via inline `@path` attach); falls back to **fal.ai `video-understanding`** only when Gemini CLI is unavailable or declines the media (and a fal key is set)
- **"Analyze entire project"** button batch-runs ingest across the media pool, showing `Analyzing {done}/{total}…` progress; status persists per asset so a re-run resumes where it left off
- Speechless b-roll clips get **content / shotType / cutawayCandidate** descriptors instead of vocal-delivery fields

### LLM tab: Performance-aware selection **(in progress)**

- Moment retrieval now reads the acoustic **emotion / energy / pace / delivery** descriptors instead of keyword matching alone, **specialized per editorial persona** (a documentary editor surfaces reflective/measured takes; a promo-trailer editor surfaces high-energy ones) — deterministic and a strict superset of the old keyword behavior
- New **story-shape map** (narrative arc beats + emotional climax) and **repetition/contradiction map** (catches duplicate takes and conflicting statements) on the project index, surfaced in chat context and as **"arc:" / "N duplicate moments"** stats in the Copilot topbar
- Optional **LLM re-rank** of the top candidates when a non-auto quality goal is set; any failure falls back to the heuristic order, so cut generation can't regress

### LLM tab: Human-feeling cuts **(in progress)**

- New **"Humanize cut"** toggle (off by default): when on, generated cuts **snap their boundaries to the analyzed silence/breaths** instead of landing mid-word, add small **room-tone handles** so cuts breathe, and create **J/L cuts** (audio trails the picture) where the source has handle and there's adjacent silence
- Boundary math is fully clamped — never shrinks a clip below a floor, never trims past source, never crosses a neighbor — and is the first consumer of the Phase 1 objective silence map
- With the toggle off, generated-cut output is **byte-for-byte unchanged** (guarded by a no-regression snapshot test)

### LLM tab: Copilot app actions **(in progress)**

- Copilot can apply changes across CineGen via **`cinegen-skill-action`** buttons: **`add_nodes`** (prompt/model nodes to active or named Spaces workspace), **`save_elements`**, **`edit_timeline`** (split/trim/remove clips, close gaps, add markers), plus existing **`create_space`** workflows
- **Prompt / node requests** ("give me a node for shot 13") show a one-click **Add to [workspace]** button — client infers the action even when the model only asks in text
- **New chat empty state:** Claude Code, Codex, Gemini CLI, and Local modes now show the message composer on the landing screen (previously only Cloud did) **(in progress)**
- Project context now includes **active Spaces workspace** and workspace list so Copilot knows where nodes will land

### LLM tab: Skill Builder **(in progress)**

- **Skill Builder** sparkle button in the **main top nav**, immediately left of Settings (LLM tab only)
- Each skill has a **name**, **description** (when Copilot should use it), and **markdown instructions** injected into the system prompt when active
- **Skill selector** in the composer — **Shift+Space** opens the skill picker; selected skills insert as `#skill-name` tags in the reply field (same highlight treatment as `@` elements and `/` assets)
- **11 built-in default skills** auto-seed on first load: **shot-list**, **storyboard**, **shot-list-video**, **editorial-brief**, **rough-cut**, **remove-dead-space**, **prompt-writer**, **selects-highlights**, **b-roll-planner**, **delivery-prep**, **character-look-bible** — each tagged with surfaces (`llm`, `spaces`, `edit`, `elements`, `export`) and action instructions for cross-tab workflows
- **Import / export** via SKILL.md (YAML frontmatter + markdown body); skills stored app-wide in localStorage
- Active skill highlighted in main nav, sidebar, and skill list
- **AI skill authoring:** **New skill → Build with AI** opens a guided Q&A; uses installed CLI first (Claude Code / Codex / Gemini), then Cloud or Local
- **Chat skill authoring:** ask Copilot to “create a skill for …” — same guided flow in chat with a **Save skill** button when the draft is ready
- **Skill → Spaces actions:** shot-list outputs a formatted list only; **Create storyboards** / **Create videos** fork buttons launch **storyboard** or **shot-list-video** skills; Spaces workspaces use **one wired row per panel/clip** (Prompt → Nano Banana 2 / Seedance 2 / Kling 3 → Asset Output), not a single Multi Prompt node; **shot-list-video** supports intelligent durations and optional shot combining (Seedance up to 15s) **(in progress)**

### LLM tab: Background Copilot **(in progress)**

- Copilot **keeps running when you switch tabs** — LLM tab stays mounted in the background so streaming and in-flight requests continue while you work in Spaces, Edit, or Export
- **LLM nav indicator** while Copilot is thinking (pulsing dot) and when a response is **ready** (green dot) after you navigate away
- **In-app toast** (bottom-right) when a background reply finishes — **View** opens the LLM tab; auto-dismisses after 8s; **skipped on errors** (e.g. CLI exit failures)
- **Desktop notification** when a background reply finishes (macOS/Windows system notification, if allowed)
- Unread indicator clears when you return to the LLM tab

---

### LLM tab: CLI LLM detection (Claude Code, Codex, Gemini CLI) **(in progress)**

- Copilot scans for **Claude Code**, **Codex**, and **Gemini CLI** on startup (`~/.local/bin`, `~/.npm-global/bin`, Homebrew, PATH)
- Each installed CLI appears as its own backend toggle and model group in the unified picker
- Subscription CLI chat, context caching, Enhance Prompt, and token stats work across all detected CLIs
- Uses your Claude subscription — no fal.ai API key or token billing
- Sends full chat history plus project context (assets, transcripts, timelines, elements) on each message
- Streams responses back into the Copilot chat UI in real time
- Unified **Model** dropdown in composer and Settings lists Cloud, Local, and Claude Code models — selecting one switches backend automatically
- Collapsed model chip shows **`provider: model`** (e.g. `claude: opus`); open menu uses grouped short labels (Claude / Codex / Gemini / Cloud / Local)
- Sidebar and top bar show **Input / Output / Tokens** for CLI backends (Claude Code, Ollama) instead of API spend; per-message token counts included
- Gemini CLI model picker uses CLI-native aliases (`auto`, `flash`, `pro`) plus Gemini 3.1/3 preview IDs — not pinned to 2.5 only
- **Gemini CLI Copilot speed:** default model is **gemini-2.5-flash** (was `auto`); compact project context, stable Gemini workspace dir (fixes resume errors), headless **default** approval mode, 90s first-token timeout with visible tool status while waiting **(in progress)**
- **Gemini CLI visual timeline analysis:** questions like “describe the first clip in the timeline” auto-attach the clip via inline `@/path/to/clip.mp4` (same as terminal Gemini CLI), auto-approve `read_many_files`, skip CineGen project metadata on visual turns, and export trimmed clips with **video + audio** via ffmpeg — no fal.ai fallback **(in progress)**
- **Gemini CLI visual `/` references:** `/asset` or `/clip` mentions attach local image/video files the same way **(in progress)**
- **Generated media local persist:** AI outputs and remote-only pool assets auto-download/copy into `{project}/media/generated/` on project load and when added; sets `fileRef` + `sourceUrl` and queues metadata/thumbnail/filmstrip jobs **(in progress)**
- **Enhance Prompt:** works with Cloud, Local (Ollama), and CLI backends; rewrites composer text only (does not answer the question — use Send for that)
- **Claude Code model picker:** Opus, Sonnet, and Haiku via `--model`
- **Smart context caching:** full project context injected on first message only; follow-ups use `--resume` session (much lower token use)
- **Auto context refresh** when assets/timelines/transcripts change, or when Claude indicates missing project info
- **Copilot chat guardrails:** Claude Code runs with **all tools disabled** (`--tools ""`) so it answers from injected project context instead of invoking MCP/plugin tools or searching the CineGen repo on disk
- **Timeline clip list formatting:** chronological numbered list with clickable `[timeline:…]` citations; repeat questions stay in list format with auto-retry if a table slips through
- **GFM markdown tables:** Copilot chat renders GitHub-flavored markdown tables (via `remark-gfm`) with scrollable styled table blocks

**Requirements:** Install Claude Code from [code.claude.com](https://code.claude.com) and sign in once via Terminal (`claude`). Restart CineGen after install.

---

### Spaces canvas file drop **(in progress)**

- Drag image, video, or audio files from your desktop onto the Spaces canvas to create **File Upload** nodes at the drop position
- Supports multi-file drop (each file becomes its own node, slightly offset)
- Uses local file paths in Electron via `webUtils.getPathForFile` (no cloud upload needed for desktop files)
- Dashed highlight appears while dragging files over the canvas

**Bug fix:** Dropped files no longer fall back to fal.ai upload when a local path is available (fixes failures when fal balance is exhausted).

---

### Seedance 2.0 (fal.ai) **(committed)**

Two new Spaces video nodes:

| Node | Endpoint | Description |
|------|----------|-------------|
| **Seedance 2.0** | `text-to-video` / `image-to-video` | Auto-routes when a first frame is connected |
| **Seedance 2.0 Reference** | `reference-to-video` | Multi-modal references (images, video, audio) |

**Controls:** prompt, first/last frame, duration (auto + 4–15s), resolution (480p/720p/1080p), aspect ratio, generate audio, seed.

---

### Multi Prompt utility node **(committed)**

- Renamed **Shot Prompt** → **Multi Prompt** to match the `multi_prompt` port on Kling 3 and similar models
- Node type is now `multiPrompt` (was `shotPrompt`)
- **Backward compatible:** old workflows with `shotPrompt` nodes migrate automatically on load

Use Multi Prompt to define multiple shots (prompt + duration each) and connect to Kling 3 for multi-shot video generation.

---

### Video quality & resolution selectors **(in progress)**

Every video model that supports quality or resolution now exposes it in the node settings:

| Model / group | Control | Options |
|---------------|---------|---------|
| **Kling 3** (fal) | Quality | Standard (720p) / Pro (1080p) / 4K |
| **Sora 2** (fal) | Quality + Resolution | Standard vs Pro tier; resolution auto-clamps on Standard |
| **LTX 2.3** / **LTX 2.3 Image to Video** | Quality + Resolution | Pro vs Fast endpoint; 1080p / 1440p / 4K |
| **KIE Kling 3.0** | Quality | Standard (720p) / Pro (1080p) / 4K |
| **KIE Veo 3.1** | Quality | Fast vs Quality |
| **Veo 3.1, Wan, Seedance, LTX, Sora, RunPod/Pod Wan, Local LTX** | Resolution | Per-model API options |
| **KIE Runway** | Quality | 720p / 1080p |

Models with **fixed output tiers** and no API control (Kling 2.5, MiniMax Video, LTX Audio/Extend/Retake, SAM 3 Track) are unchanged — no fake selectors added.

---

### Elements: multi-select and bulk delete **(in progress)**

- **⌘/Ctrl-click** toggles cards into a selection; **Shift-click** selects a range; drag a marquee across the grid to grab several at once
- Dragging across cards no longer highlights names with the native blue text selection
- Right-click the selection for **Delete** (or Delete/Backspace); a confirmation names the elements before they are removed
- Plain click still opens the editor; bulk delete is one undo step

### Global Elements library **(in progress)**

- Elements are shared across every project (stored in `Documents/CINEGEN/elements-library.json`) instead of locked to one show
- Existing per-project elements migrate into **folders named after their project** on first load
- The Elements page has **All** / **Unfiled** / per-project folders, plus **New folder**; right-click a card to move it, double-click a folder to rename
- New elements created from **All** land in the current project's folder so the library stays organized as you work

---

## Improvements

### Studio composer menus **(in progress)**

- Guidance, aspect ratio, and resolution popovers now follow the Higgsfield bar: a titled sheet, a two-column shape grid for ratios, a lit row instead of a tick, and an icon on each guidance mode (Frames, References, Edit video)

### Studio docked composer **(in progress)**

- The grid-mode bar is tighter (shorter pills, smaller Image/Video toggle, Generate no longer a 108px block) so it covers less of the clip grid
- A corner handle on the top-right of Generate resizes the FAB: drag up to grow the prompt, drag left to grow the bar, double-click to restore the compact size. The size is remembered with the composer draft
- Generate sits inset in the bar instead of hanging below it; the wide outer shadow halo around the docked composer is gone
- Docked chips match Higgsfield’s compact row (28px, tighter padding) and Frames / References labels stay white like the other pills

### Copy buttons flash **Copied** **(in progress)**

- Clicking **Copy** (Generate prompt, Shotlist style prefix / Copy prompt, diagram prompt, transcript **Copy Text**, Copilot **Copy SKILL.md**) shows **Copied** for 2 seconds, then the original label — only if the clipboard write succeeded

### fal.ai model registry audit **(committed + in progress)**

Full pass over **39 fal.ai nodes** in `MODEL_REGISTRY`. Goals: correct model IDs, parameter names, enum values, output paths, and alt-endpoint routing.

#### Video models

| Node | What changed |
|------|----------------|
| **Veo 3.1** | Removed invalid 1:1 aspect; added 4K, negative prompt, seed, auto-fix |
| **Kling 3** | Duration 3–15s; shot type; optional prompt when using Multi Prompt; quality tier routing |
| **Kling 2.5 Image** | Removed unsupported aspect ratio; added `tail_image_url` |
| **Kling First & Last** | Switched to v2.5 endpoint that supports `tail_image_url` |
| **MiniMax Video** | Added prompt optimizer |
| **Wan 2.2** | Added 580p, aspect ratio, negative prompt, last frame, FPS, guidance, seed |
| **LTX 2 Video** | altId for image-to-video; fps, audio, 4K resolution |
| **LTX 2.3 Fast** | Full duration range (6–20s) |
| **Sora 2** | Duration 4–20s; resolution options; IP blocking toggle; quality tier routing |
| **SAM 3 Track** | Fixed output path (`video.url`); added prompt, apply mask, detection threshold |

#### Image models

| Node | What changed |
|------|----------------|
| **FLUX 2 Max** | Fixed model ID (`fal-ai/flux-2-max`); safety tolerance, output format |
| **FLUX Dev / Fast SDXL / SD3** | Safety checker, formats, negative prompts, num images where supported |
| **Flux Kontext** | Correct image-to-image altId; strength param for edits |
| **Nano Banana Pro / 2** | Expanded aspect ratios; output format; safety/web search options; removed invalid seed (NB2) |

#### Audio & edit models

| Node | What changed |
|------|----------------|
| **ElevenLabs** (music, TTS, voice changer, STT, dubbing, isolation) | Expanded formats, timestamps, language codes, dubbing options |
| **SAM 3 Segment / Layer Decompose** | Interactive segmentation params; SAM prompt routing for layer decompose |
| **Qwen Image Layered / Edit** | Negative prompt, output format, safety checker, image size |
| **Whisper / Wizper** | Version options, diarization params |

---

### Workflow execution **(committed + in progress)**

- **Endpoint routing:** Quality/tier choices map to the correct fal.ai URL (not sent as invalid API params)
- **Param sanitization:** Strip image params on text-only endpoints (Seedance, LTX 2); strip routing-only `quality` without breaking KIE Runway’s real `quality` field
- **Type coercion:** Duration/FPS/music length coerced to correct API types (string vs number)
- **Flux Kontext:** Strips incompatible params when using image edit endpoint
- **Layer Decompose (cloud):** SAM 3 calls pass `return_multiple_masks` and `max_masks`

New module: `src/lib/fal/video-model-routing.ts` — shared logic for execute path and Electron IPC.

---

### Director Generate takes **(in progress)**

- Takes on Generate are grouped by **Full** vs each isolated shot (`S1 · 7s` native, `S1 · 20s held`) so you can see isolate takes without clicking the shot then Held/Native
- Clicking a take (or its group label) jumps to that variant; Full / S1…S5 buttons show take counts. Held/Native still chooses what Generate produces next
- Generating is a monitor overlay (REC, take slate, render bar) instead of faded **Generating…** text on a black frame; the take chip pulses while that take is live
- If Higgsfield finishes while CineGen still shows **Rendering**, Generate rejoins the job (`generate get` / recent video list) and attaches the mp4 instead of leaving T01 stuck — including the **web** Higgsfield service (`generateList` / get without wait). The overlay has **Load from Higgsfield** if it is still catching up

---

## Bug Fixes

- **Topview / Seedance undersized reference video:** Attaching a low-resolution clip (a 640x360 beat is the usual case) as a motion reference failed late with the raw provider string ``The parameter `content[2]` specified in the request is not valid: the parameter video pixel count … must be greater than or equal to 407696 … in r2v``, after credits were charged and refunded. CineGen now recognizes both provider IDs and Studio labels such as `Seedance 2.5`, ffprobes video references before upload, applies the current model-specific floor (**407,696 pixels for Seedance 2.5; 409,600 for other Seedance 2.x routes**), and automatically uploads a temporary H.264 compatibility copy at a safe even size (854x480 for a 16:9 640x360 source), leaving the original untouched. If probing fails, an area-based FFmpeg fallback still prepares the clip; Studio shows **Upscaling reference video…** before submission, then the applied `source → upload` size with **Generating…** while rendering. Asynchronous provider rejections include the same actionable resize guidance as immediate Desktop/web errors. **(in progress)**
- **Topview / Seedance video-edit duration:** A reference-to-video prompt that asks for a change to the attached clip ("replace the player in the video with…") is classified by Seedance as *video editing*, where the render inherits the clip's length and aspect ratio and the request must carry the provider's `duration: -1` sentinel — so the picked 4s/8s length failed with ``The parameter `duration` specified in the request is not valid … Issues: [0] `duration` must be -1``. That verdict depends on the prompt and Seedance only reports it **after** the task is created, charged, and refunded, so CineGen now resubmits once with the inherited length from the polled failure (and from an immediate rejection, for accounts that validate up front) instead of surfacing a dead end. Detection accepts any dash the provider renders the sentinel with, `-1` bypasses the advertised 4-30s duration options rather than being validated against them, the node stops claiming a length it does not control, and a repeat failure explains the provider's 4-30 second limit on the clip being edited. Ordinary failures and resumed tasks are never resubmitted, so no render is paid for twice. **(in progress)**
- **Dev launch under Cursor/VS Code:** `npm run dev` inherited `ELECTRON_RUN_AS_NODE=1` from the editor, so Electron booted as plain Node and died with `TypeError: Cannot read properties of undefined (reading 'exports')`. The spawn now clears that variable. **(in progress)**
- **Director Frame · map crash:** Clicking a frame/map thumbnail threw `Can't find variable: diagramCopy` because Craft's staging block used a copy-flash hook that lived on the parent **(in progress)**
- **FLUX 2 Max:** Wrong endpoint slug (`flux-2/max` → `flux-2-max`)
- **Kling First & Last:** `tail_image_url` was sent to an endpoint that ignored it
- **SAM 3 Track:** Response mapping pointed at non-existent `segmented_video.url`
- **ElevenLabs STT:** `language` renamed to `language_code` to match API
- **Nano Banana 2:** Removed unsupported `seed` parameter
- **Layer Decompose:** `reconstruct_bg` kept as app-only (not sent to SAM 3 API)
- **KIE Runway:** Quality param no longer stripped before API call **(in progress fix)**
- **Gemini CLI Copilot hang / resume:** Headless chat uses a stable app workspace (fixes `No previous sessions found for this project` on follow-ups); `/clip` and `/asset` refs attach local media for visual Q&A **(in progress)**
- **Claude Code Copilot exit 1:** Use `--tools ""` (disable all tools) instead of a partial deny list — MCP/plugin tools were still callable, hitting `--max-turns 1` with no reply text; clearer errors from CLI `result.errors` **(in progress)**
- **Claude Code Director shotlist hang:** JSON jobs (`shotlist`, breakdown, look bible) no longer inherit the CineGen repo as cwd. They spawn in an empty userData workspace with `--safe-mode` (OAuth still works) and `--effort low`, replace the default coding system prompt, and stop duplicating that prompt into the user message. Copilot chat is unchanged. The web CLI allowlist now accepts purpose `json-job` (it previously rejected shotlist as “CLI chat purpose is invalid”). Shotlist CLI runs now land **1 clip on the first round** (fal still does 3) and **resume the same Claude session** for later batches so Haiku isn't cold-starting 15k tokens of doctrine every round — the board staying at `0/~12` for 100s was that first 3-clip JSON blob, not a hang. **(in progress)**
- **Claude Code max turns:** Raise Copilot to `--max-turns 2`, disable slash commands, auto-retry with fresh context on max-turn failures; `#skill-name` in a message loads that skill into the prompt **(in progress)**
- **Copilot skill inventory:** Inject **CineGen SKILLS** catalog into system context; auto-retry when Claude deflects with “let me check / use Skill tool” instead of listing skills **(in progress)**
- **Director breakdown remove:** ✕ on a side-panel card already hid it from that scene’s assets; the script highlight now uses the same per-scene list, so the mark in the script goes too **(in progress)**
- **Director FDX trailer:** `.fdx` import only reads the `<Content>` script block, so Final Draft `ElementSettings` / `FontSpec` / `ParagraphSpec` chrome no longer appears after `CUT TO:`. Already-open shows are scrubbed on load; a `.txt` that is actually FDX is sniffed and parsed the same way **(in progress)**
- **Director Generate looked dead:** clicking Generate could no-op when no clip id was stored, hide a failed Higgsfield take as “No take yet”, and wait on character enrich before any UI. Failed takes now show the CLI error; Generate starts immediately via Higgsfield CLI (`higgsfield` / `higgs`) **(in progress)**
- **Seedance 2.5 unknown params:** Generate no longer sends `genre` or `multi_shots` — the live Higgsfield CLI dropped those flags. Genre and shot list stay in the prompt; CLI args are filtered to the current `seedance_2_5` schema **(in progress)**
- **Higgsfield 503 during Generate:** a 503 while polling no longer kills a job that already landed. CineGen submits, then `generate wait` / `get` the job id and retries transient errors; the Generating spinner clears if the job really failed **(in progress)**
- **Generate stuck on Rendering:** a take no longer stays “rendering” after Higgsfield has the mp4. CineGen stores the job id, fetches completed jobs (web `higgsfield.generateList` + `generate get`), and attaches the video; recovery retries instead of giving up after the first miss, and the overlay can **Load from Higgsfield** **(in progress)**
- **Higgsfield finished without a media URL:** blocking maps submit Nano Banana as `nano_banana_2` but Higgsfield lists them as `nano_banana_pro` with `result_url`. CineGen now stores the job id, waits with `generate wait --timeout`, falls back to `generate list` (image jobs, not `--video`), and **Load from Higgsfield** pulls the completed outline. Parser prefers `result_url` over the `_min.webp` thumbnail and skips `params.input_images` **(in progress)**
- **Director element stills on Generate:** isolated prompts include `ACTIVE REFERENCES`, and tagged library stills are sent to Seedance 2.5 as `omni_reference` `--image` refs so identity is locked to Peter / Jordan / locations, not invented from text **(in progress)**
- **Generate take player:** the video fills the 16:9 viewer instead of sitting in a 240px-tall postage stamp with black padding **(in progress)**
- **Shotlist page crash:** opening Shotlist threw `Can't find variable: getDirectorAdapter` — the adapter import was missing **(in progress)**

---

## Migration & Compatibility

| Change | Action needed |
|--------|----------------|
| `shotPrompt` → `multiPrompt` | None — auto-migrated on workflow load |
| Kling 3 quality default | **Pro (1080p)** — same effective default as before |
| Sora 2 quality default | **Pro** — same endpoint as before |
| Existing workflows | Should run unchanged; new settings appear with defaults |

---

## Documentation

- README updated for Multi Prompt naming **(committed)**

---

## Suggested GitHub Release Title

**CineGen — Seedance 2.0, Multi Prompt, fal.ai model audit & video quality controls**

### Suggested release blurb (short)

```
### What's new
- Seedance 2.0 on fal.ai (text/image + reference-to-video)
- Multi Prompt node (renamed from Shot Prompt) for Kling 3 multi-shot video
- Quality/resolution selectors on all supported video models
- Full fal.ai model registry audit — fixes IDs, params, and API routing

### Fixes
- FLUX 2 Max, Kling First/Last, SAM 3 Track output mapping, and more

See UPCOMING_RELEASE.md for the full list.
```

---

## Checklist before shipping

- [ ] Commit remaining quality/routing changes (`video-model-routing.ts`, KIE labels, execute/IPC updates)
- [ ] Run `npm run build` and smoke-test Kling 3 / Sora 2 / LTX quality switching
- [ ] Copy relevant sections into GitHub Release notes
- [ ] Bump version in `package.json` if you version releases
- [ ] Archive or move shipped items from **Unreleased** to a dated section below

---

## Shipped history (move items here after release)

<!-- Example:
## v1.x.x — 2026-06-01
- ...
-->
