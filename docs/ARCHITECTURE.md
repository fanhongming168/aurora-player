# Aurora Player 架构说明

## 1. 总览

```
┌───────────────────────────── Electron 主进程 (src/main) ─────────────────────────────┐
│ main.js      生命周期、窗口、IPC 路由、播放状态机、托盘/电源、日志、崩溃转储          │
│ mpv.js       mpv 子进程管理 + 命名管道 JSON IPC（请求/响应、属性订阅、事件分发）       │
│ native.js    koffi 调用 user32.dll：FindWindowW / GetWindowRect / SetWindowPos 等      │
│ settings.js  34 项设置的 schema、校验、原子写、导入导出、损坏回退                      │
│ library.js   node:sqlite(WAL) 媒体库：扫描、查询、播放状态、最近播放；损坏自动重建     │
│ playlist.js  M3U/M3U8 解析、路径展开（文件夹递归、过滤、数量上限）                     │
│ subtitles.js 同名外挂字幕发现评分、编码探测（BOM/UTF-8/UTF-16/GB18030/Big5）           │
│ paths.js / logger.js  数据目录解析、日志轮转（5MB×4）与敏感串脱敏                      │
└───────────────▲──────────────────────────────────────────────────────┬───────────────┘
                │ contextBridge 白名单 IPC（invoke / 事件）              │ JSON IPC（命名管道）
┌───────────────┴───────────── 渲染进程 (src/renderer) ────────────────┐ │
│ index.html / styles.css   深色玻璃拟态界面、CSP 仅允许本地资源         │ │
│ app.js                    视图、队列、媒体库虚拟列表、弹层、键盘、状态 │ │
│ i18n.js / icons.js        中英双语、内联 SVG 图标                      │ ▼
│ 透明点击层 + 视频孔洞 (#video-hole)                                   │ ┌──────────────────────┐
└───────────────────────────────────────────────────────────────────────┘ │ mpv.exe 独立进程      │
                 SetWindowPos(mpvHwnd, electronHwnd, 孔洞物理坐标)  ◄──────┤ 原生窗口 + GPU 渲染   │
                                                                          │ WASAPI / D3D11VA      │
                                                                          └──────────────────────┘
```

- 进程：1 个 Electron 主进程、1 个渲染进程（及 Electron 自带的 GPU/Utility 子进程）、1 个 mpv 子进程。
- 数据全部在本机：`F:\AuroraPlayerData`（`AURORA_DATA_DIR` 可覆盖；不可写时回退到程序目录下的 `AuroraPlayerData`）。

## 2. 为什么是 Electron + 独立 mpv 进程

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| Electron `<video>`（Chromium） | 否决 | 编解码覆盖取决于 Chromium 构建：HEVC Main10/HDR、AV1 10bit、MPEG-2/WMV/FLV、AC-3、内封多音轨/字幕、精确逐帧、A-B 循环、0.25×–4× 保音调、WASAPI 设备选择、硬件解码方式透明展示均无法满足或不可控 |
| libmpv 链接进主进程 / Node FFI | 否决 | libmpv 渲染 API（OpenGL/Vulkan）需要在同一渲染上下文中嵌入；Electron 的合成器不暴露可用的原生上下文，且 GPL 链接方式还会改变自有代码的许可义务 |
| mpv `--wid` 嵌入 Electron 窗口 | 否决 | Electron 无边框透明窗口由 Chromium 合成，子 HWND 会被合成层覆盖或无法获得可见区域，实测视频不可见/输入错位 |
| **Electron 透明界面 + mpv 独立无边框窗口分层贴合** | **采用** | mpv 以自己的原生窗口全速 GPU 渲染（gpu-next/d3d11），界面层负责全部 UI；通过 Win32 `SetWindowPos` 把 mpv 窗口精确贴合到界面中的“视频孔洞”，Z 序置于 Electron 窗口之下，视觉上成为一个整体 |

### 2.1 窗口贴合细节

1. 主进程创建 `frame:false, transparent:true, hasShadow:false` 的 Electron 窗口，渲染层在播放区留下 `#video-hole` 占位（不绘制背景）。
2. 渲染层用 `ResizeObserver` + `resize` + `matchMedia('(resolution: Xdppx)')` 监听孔洞的 CSS 矩形与 DPR，经 `video:rect` 上报。
3. 主进程将 DIP 坐标换算为物理像素，调用 `SetWindowPos(mpvHwnd, electronHwnd, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW)`：
   - `hWndInsertAfter = electronHwnd` 使 mpv 窗口始终位于 Electron 窗口正下方（Electron 的透明区域即“透出”视频）；
   - `SWP_NOACTIVATE` 避免抢焦点；mpv 窗口设置 `WS_EX_TOOLWINDOW` 隐藏任务栏按钮。
4. 最小化/还原/最大化/全屏/迷你模式（520×320）/跨显示器移动时重算并重新贴合；找不到 mpv 窗口时按 16ms 级定时器重试有限次数。
5. **全屏**：实测无边框透明窗口调用 `setFullScreen(true)` 后 Electron 的 `isFullScreen()` 可能持续返回 `false`，因此主进程自行维护 `isFsMode` 状态（进入前保存普通窗口 bounds，退出还原），并在 280ms / 700ms 后补发 `win:state` 与重新贴合，避免状态与实际不一致。
6. **交互**：孔洞区域由渲染层的透明点击层接管鼠标手势（单击按设置执行播放/暂停/无动作/全屏，双击全屏，滚轮音量），键盘事件在 `document` 级统一处理；输入控件聚焦时屏蔽单键快捷键。

## 3. mpv 进程与 JSON IPC

- 启动参数（`mpv.js baseArgs`）：`--no-config --idle=yes --keep-open=yes --force-window=yes --border=no --title=AuroraVideoSurface --osc=no --osd-level=0 --load-scripts=no --input-default-bindings=no --input-vo-keyboard=no --sub-auto=no --ytdl=no --volume-max=130 --vo=gpu-next --gpu-api=d3d11 --gpu-context=d3d11 --hwdec=auto-safe --cache=yes --demuxer-max-bytes=150MiB --input-ipc-server=\\.\pipe\aurora-mpv-<pid> --log-file=...` 等；音频输出设备、滤镜、字幕样式、色调映射等由 `applyRuntimeSettings` 按设置动态下发。
- 通信：每行一个 JSON 对象。请求带自增 `request_id`，响应按 id 匹配 Promise；`observe_property` 订阅 `time-pos/duration/pause/volume/mute/track-list/sid/aid/...` 等 60+ 属性；事件（`file-loaded`、`end-file`、`start-file`、`seek`、`playback-restart`、`shutdown` 等）转为 `EventEmitter` 事件。
- 播放结束判定：`eof-reached` 属性变为 `true` 时立即派发 `mpv:ended`（并用 `eofHandled` 去重），`end-file` 的 `eof` 分支作为兜底；这解决了 `keep-open=yes` 下 `end-file` 时点不稳定导致的自动下一集/单曲循环失效。
- 相对跳转与 A-B 循环：主进程读取实时 `time-pos` 计算绝对目标后再 `seek absolute`（规避 mpv 相对跳转在播放中的异常表现）；B 点写入实时时间 + 0.1s，避免设置瞬间播放头已越过 B 点。
- 截图：`screenshot-to-file` 异步落盘，主进程轮询文件大小连续 3 次稳定（最多 100×60ms）后返回 `{path, dir, size}`；文件名 `安全影片名_YYYYMMDD-HHMMSS-mmm_时-分-秒.ext`，去扩展名、过滤非法字符，毫秒时间戳防覆盖。
- 崩溃自愈：mpv 进程异常退出时记录日志、通知界面 toast，并在 800ms 后自动重启内核、重开当前文件（仅自动恢复一次）。
- 画面裁剪与填充：渲染层按 mpv 当前的 `width/height` 与 `video-rotate` 计算目标比例的居中裁剪矩形（源码像素坐标，90°/270° 时做轴向换算），通过 `mpv:setProp('video-crop', 'WxH+X+Y')` 下发；`video-crop=""` 取消；“填充”使用 `panscan=1`（保持比例放大铺满并裁边）。两者都是 mpv 运行时属性，无滤镜重建、无重编码开销，`openPath` 打开新文件时统一复位。

## 4. IPC 协议与安全边界

- `preload.js` 通过 `contextBridge.exposeInMainWorld('aurora', ...)` 仅暴露按域分组的方法（`app/win/video/mpv/settings/dialog/files/library/session/on`）。
- 主进程统一 `handle(channel, fn)` 包装：返回 `{ok:true,data}` 或 `{ok:false,error}`，渲染层 `call()` 统一抛错。
- 事件通道白名单：`mpv:ready/prop/loaded/ended/error/crashed/seeked/restarted`、`settings:changed`、`win:state`、`library:progress/changed`、`app:openFiles`。
- 渲染进程：`contextIsolation:true, nodeIntegration:false, webSecurity:true`，CSP `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'`；禁用新窗口、禁止导航到 `file:` 以外地址、拒绝一切权限请求（摄像头/麦克风/通知等）。
- `mpv:setProp` 仅允许白名单属性（`sid/aid/vid/sub-delay/audio-delay/video-rotate/video-zoom/video-aspect-override/panscan/video-crop/deinterlace/af/audio-device/ab-loop-a/ab-loop-b/loop-file/pause/speed/volume/mute/sub-*` 等）；`video-crop` 额外校验 `^\d{1,5}x\d{1,5}([+-]\d{1,5}[+-]\d{1,5})?$`（或空串），`panscan` 钳制到 0–1；`mpv:openUrl` 仅接受 http(s)。
- 诊断：`app:crashInfo` 只读列出 `crash\` 下转储（递归 `reports/`、`attachments/`，忽略 `settings.dat` 与点文件）；`app:exportDiag` 由主进程弹出系统保存对话框写出单个 UTF-8 文本（配置 + 转储清单 + 主日志末尾 400 行 + mpv 日志末尾 200 行）。自动化测试可传 `{path}` 快捷路径，但仅允许落在数据目录内。`app:info.crashNew` 返回自上次提示后新增的转储数量（`.noticed` 记录已提示清单），渲染层据此提示一次。
- 外部程序调用全部为数组参数（无 shell 拼接）；文件名、字幕文本、M3U 内容只作为数据传给 mpv，不解析为指令。
- 渲染层另外对 `http(s)` 链接仅通过 `shell.openExternal`（主进程校验协议）打开。

## 5. 数据层

### 5.1 设置（settings.js）

- `buildSchema()` 为唯一事实来源：34 项、6 组，类型 `bool/number/select/text`，每项含中英标题与说明、默认值、范围、步长、单位、枚举选项。
- 加载时逐项校验：未知键丢弃、类型不符回退默认、数字 clamp、枚举非法回退默认、`audioDevice` 校验设备存在性（异步）。
- 写回：`set/setMany/reset/import` 均先写 `config.json.tmp` 再 `fs.renameSync` 原子替换；写失败保留内存值并记录日志。
- 损坏回退：`JSON.parse` 失败或根不是对象时，把原文件改名为 `config.json.corrupt-<ts>.bak`，以全默认值启动。
- 导出/导入/恢复默认：导出为带版本号与时间戳的 JSON；导入逐项按 schema 过滤与钳制；恢复默认后广播 `settings:changed` 让界面即时刷新。
- 部分设置通过 `applySettingSideEffects` 立即作用到 mpv（音量、倍速、硬解、色调映射、字幕样式、音频滤镜、输出设备等）。

### 5.2 媒体库（library.js）

- `node:sqlite` `DatabaseSync`（Electron 35 内置 Node 22.16），`journal_mode=WAL, synchronous=NORMAL`。
- 表：`meta(key,value)`、`media(id,path UNIQUE,title,folder,ext,kind,size,mtime,duration,width,height,added_at,missing)`、`playback_state(path,position,duration,sid,aid,speed,sub_delay,audio_delay,updated_at)`、`recent(path,title,played_at,duration)`。
- 扫描：基于 `fs.promises` 的异步目录遍历（每处理 40 个匹配文件回调一次 `library:progress`），跳过 0 字节文件、隐藏目录与系统目录；`cancel()` 置标志位在当前条目后中止；每个媒体文件单独事务 upsert（`size/mtime` 变化时更新并计入 updated）；扫描结束后对账并清理已不存在的记录。时长/分辨率/宽高在文件首次播放时由 mpv 属性回写（`setMeta`），媒体库不依赖外部 ffprobe。
- 查询：`list({search,kind,sort,order,limit,offset})` 返回 `{total, items}`，单页上限 500；搜索在标题/文件夹/路径上不区分大小写匹配；排序字段白名单映射到列。
- 万条性能：`tests/unit.test.js` 直接向 SQLite 插入 10,000 行后实测查询耗时（见 `docs/PERFORMANCE.md`）。
- 损坏重建：`openLibrary()` 首次打开即做 `SELECT COUNT(*) FROM media` 心跳；抛错时把 `library.db`、`-wal`、`-shm` 备份为 `*.corrupt-<ts>[*].bak` 后重新建库；仍失败则退回内存库并在日志中说明。

### 5.3 会话与窗口

- `session.json`：退出/入队/切歌时防抖保存队列、当前索引、随机/重复模式、视图；启动时以“暂停态”恢复上次当前项（命令行/文件关联启动时不恢复会话，优先播放传入文件）。
- `window.json`：移动/缩放防抖保存位置与大小；启动时校验是否仍落在任一显示器工作区内（留 120×80 可见余量），否则回到主屏默认尺寸。
- 命令行/文件关联启动：`pendingCliFiles` 在创建窗口前解析；渲染层在事件订阅完成后通过 `app:ready` 握手，主进程随即投递 `app:openFiles`，与媒体库加载并行，去掉固定延时。

## 6. 渲染层

- 单页无框架（原生 JS），`state` 单一状态对象 `S`；`renderX` 纯函数式重绘局部区域。
- 媒体库/队列/最近使用**虚拟滚动**：外层 spacer 高度 = `total × 行高`，可见行绝对定位；首屏 120 行，滚动接近底部再取下一块 160 行；`chunkLoading` 标志防止重复请求并在响应序号过期时复位。
- 队列拖拽排序：HTML5 `dragstart/dragover/drop`，按落点上半/下半决定插入前/后，移动时保持当前播放项索引指向同一文件；`Alt+↑/↓` 键盘等价操作。
- 控制条自动隐藏：全屏播放时记录最后指针活动时间，3 秒（`autoHideDelaySec`，下限 1.2 秒）后淡出；鼠标移动或按键时唤出，窗口模式下控制条常驻。
- 主题：CSS 变量驱动深/浅色与三种强调色；`prefers-reduced-motion` 与设置项 `reduceMotion` 共同关闭过渡动画。
- 弹层：设置、快捷键（F1）、关于、打开链接、错误日志、字幕/音轨/画面/倍速菜单均由 `modalShell/popover` 统一渲染，支持 Esc 关闭与焦点回退。
- 自动化钩子 `window.__auroraTest`：仅暴露界面已有动作与只读状态，供 CDP 测试驱动真实实例，不引入额外权限或网络能力。

## 7. 关键设计决策记录（ADR 摘要）

| 编号 | 决策 | 备选 | 理由 / 代价 |
| --- | --- | --- | --- |
| D1 | Electron 35 做界面 + mpv 独立窗口分层 | 纯原生 WinUI/Qt+libmpv、Electron `<video>` | 界面开发效率与视觉表现最佳；代价是双窗口贴合与全屏状态需自行维护，已用 `native.js` 与 `isFsMode` 处理 |
| D2 | mpv 通过 JSON IPC 命名管道控制 | libmpv FFI、命令行参数重开 | 进程隔离（内核崩溃可自愈）、GPL 聚合边界清晰；代价是属性更新为异步事件 |
| D3 | Win32 调用用 koffi 预编译 FFI | 原生 addon（node-gyp）、PowerShell | 无需编译工具链，安装即用；仅使用 5 个 user32 函数，攻击面小 |
| D4 | 数据层用内置 `node:sqlite` | better-sqlite3、JSON 文件 | 零原生依赖、WAL 可靠、万条查询毫秒级；`node:sqlite` 在 Node 22 标记为实验特性（Electron 内置可用） |
| D5 | 设置 schema 驱动 + 原子写 | 自由 JSON | 校验/界面/导入导出共享同一份定义，避免非法值；新增设置只需改 schema |
| D6 | 不打包 ffmpeg/ffprobe，元数据由 mpv 探测 | 外部 ffprobe | 减少约 100MB 体积与许可复杂度；媒体库元数据探测只读取 mpv 属性 |
| D7 | 默认零联网 | 遥测/更新检查 | 隐私与安全合规；所有功能离线可用 |
| D8 | NSIS 当前用户安装（perMachine:false, asInvoker） | 机器级安装 | 无 UAC、写入 HKCU、卸载无需提权；代价是文件关联仅对当前用户生效 |
| D9 | 崩溃处理：本地 crashReporter 转储 + 日志轮转 + 配置/库损坏自愈 | 静默重启 | 可靠性优先；转储只写本地 `F:\AuroraPlayerData\crash`，不上传 |
| D10 | 测试通过 CDP 驱动真实实例 + 真实 mpv 内核 | 仅单元测试/mock | 结论可信（真实解码、真实窗口尺寸、真实键盘事件）；测试脚本随源码交付 |
| D11 | 裁剪/填充用 mpv 原生运行时属性（`video-crop`/`panscan`） | `vf crop` 滤镜、重编码、CSS 裁切 | 零滤镜链重建、零额外拷贝，切换即时生效、打开新文件自动复位；代价是只支持矩形与比例预设（不做自由框选），信息面板只能读取矩形字符串 |
| D12 | 诊断导出由主进程写单个纯文本文件 | zip 打包、渲染层 Blob 下载 | 不新增压缩依赖，用户可直接阅读/粘贴；配置不含密钥类数据；测试快捷路径限定数据目录内，正常使用必须经系统保存对话框 |
| D13 | 一条命令发布用 Node 脚本（`scripts/release.mjs`）串联各阶段，CI 复用 `npm test`/`npm run dist` | 仅 npm scripts 拼接、第三方发布工具 | 无新增依赖、Windows/Linux 均可用、每步失败即停；E2E 在无片源/无桌面环境自动跳过，可用 `AURORA_E2E_REQUIRED=1` 设为阻断 |

## 8. 目录与模块职责

| 文件 | 职责 |
| --- | --- |
| `src/main/main.js` | 约 770 行：窗口创建与状态、`applyVideoRect` 贴合、全部 IPC handler、`openPath` 播放管线、属性分发、自动下一项/循环、截图、电源阻止、单实例、文件关联参数、crashReporter |
| `src/main/mpv.js` | 启动 mpv、命名管道连接与重连、`command/getProp/setProp/observe`、日志重定向到 `mpv.log` |
| `src/main/native.js` | koffi 加载 user32.dll，窗口查找/矩形/置位/扩展样式 |
| `src/main/settings.js` | 设置 schema 与持久化 |
| `src/main/library.js` | SQLite 媒体库与扫描 |
| `src/main/playlist.js` | M3U 解析与路径展开 |
| `src/main/subtitles.js` | 外挂字幕发现与编码检测 |
| `src/main/paths.js` / `logger.js` | 路径与日志 |
| `src/preload.js` | contextBridge API |
| `src/renderer/*` | 界面与交互 |
| `scripts/*` | 图标生成（Pillow 原创绘制）、合成片源与基准片源生成（FFmpeg）、`release.mjs` 一条命令发布流水线 |
| `.github/workflows/ci.yml` | CI：依赖安装 → 下载并三重校验 mpv 运行时 → 语法检查 → 单元测试 → 打包 NSIS 安装包（`--publish never`）→ 校验安装包/app.asar 哈希并上传 artifact；已在真实 Actions 实跑通过（`fanhongming168/aurora-player`，run 51947428601） |
| `tests/*` | 单元、CDP 客户端、端到端（57 项）、格式矩阵、性能基准 |
