# Aurora Player 1.0.0 测试与验收报告

报告日期：2026-12-26
测试对象：Aurora Player 1.0.0（Windows x64；Electron 35.7.5 + mpv v0.42.0-269-gafd386480）
交付物（**最终构建 #3**）：`F:\AuroraPlayer\dist\AuroraPlayer-Setup-1.0.0-win-x64.exe`（130,434,148 字节，SHA-256 `05edd8fb7b47c2b19ff3ef504d85a9aec467890253e1317a252f9bce0e60718e`）
构建沿革：#1 初版（已弃用）→ #2 `102c9068…7f22`（130,431,629 字节；首轮安装/卸载/重装与性能基准所用）→ #3 `05edd8fb…718e`（最终交付：新增画面裁剪/填充、诊断导出、依赖审计与 CI/发布脚本；`resources/app.asar` SHA-256 `213e4fd01905f30d43e7cbdb527cc8f0b5e54510f8dfdf67b6c2e18ed827df96`）。

判定口径：**PASS** = 本机实测通过并有证据；**FAIL** = 实测不通过；**NOT VERIFIED** = 因环境/时间/设备限制未验证，不等同于失败，也绝不写成“支持”。

## 1. 总结

| 测试集 | 结果 | 证据 |
| --- | --- | --- |
| 单元测试（`tests/unit.test.js`，node:test） | **12 / 12 PASS** | `docs\evidence\unit-test.log` |
| 端到端验收（`tests/e2e.js`，CDP 驱动真实实例 + 真实 mpv） | **57 / 57 PASS**（含新增 VID-05 裁剪/填充、DIAG-01 诊断导出） | `docs\evidence\e2e-result.json`（SHA-256 `276baf4ac0534a8cbb83fa9801d30f5239873cbc0a80edbec521614d4fab033f`） |
| 格式矩阵（`tests/matrix.js`，27 个合成样本） | **24 加载成功（19 视频 + 5 音频）；3 个异常样本按预期报错**；截断 MP4 为有限支持 | `docs\evidence\matrix-result.json`、`docs\FORMAT_MATRIX.md` |
| 性能基准（`tests/bench.js`，开发实例 + 安装版） | 4K HEVC 硬解 10 分钟、4K AV1 软解 10 分钟、1080p 循环 10 分钟全部 0 丢帧；跳转 19 ms、操作 0.5 ms、暂停/最小化 CPU ≤0.16%；**AV1 硬解、24h 连续播放 NOT VERIFIED** | `docs\PERFORMANCE.md`、`docs\evidence\bench-*.json` |
| 打包 | NSIS 安装包生成成功（electron-builder 26.18.0），内容核对通过 | `docs\evidence`、本报告 §6 |
| 安装 / 卸载 / 重装（本机） | **PASS**（构建 #2：安装到 `F:\AuroraPlayer\App`、卸载彻底清理、重装；构建 #3：覆盖升级保留设置、中文空格路径 `F:\Aurora 测试\播放器` 安装→播放→卸载清理、重装回 `F:\AuroraPlayer\App`） | 本报告 §6、`docs\evidence\install-lifecycle-build3.json` |
| 依赖漏洞审计（`npm audit`，官方源） | 生产依赖仅 `koffi@3.5.1` → **0 条**；开发/构建期依赖 **10 条（3 high / 7 moderate）**，全部来自 Electron 35.7.5 与 electron-builder 26.18.0 工具链，修复均需跨主版本；已披露（§9 第 9 条、`KNOWN_LIMITS.md`、`SBOM.md` §4） | `docs\evidence\install-lifecycle-build3.json` |
| GitHub Actions CI（真实 public 仓库，托管 `windows-latest` runner） | **PASS**（run 51947428601，2026-12-26）：13 个步骤全部 success——依赖安装、mpv 三项哈希校验、语法检查、12 单测、NSIS 打包、产物校验、artifact 上传；首跑 run 51947058741 暴露 electron-builder 隐式发布问题，已修复（`--publish never`）；文档提交后复跑 run 51948414134 同样全绿。局限：E2E/安装/性能不在托管 CI 运行；CI 安装包与本地交付包字节不同（§6.8） | `docs\evidence\ci-run.json`、`docs\evidence\ci-job-160611439407.log`、`docs\evidence\ci-job-160614553807.log` |
| 干净 Win10/Win11 虚拟机全流程 | **NOT VERIFIED**（无虚拟机环境） | — |
| Defender 扫描 | 构建 #1 `found no threats`；**最终构建（#2、#3）未能复扫**（本机 Defender 服务处于停止/禁用状态，由第三方安全软件接管），最终安装包扫描 **NOT VERIFIED**；建议安装前自行右键扫描 | 本报告 §6.6 |
| 代码签名 | 无证书，未签名（SmartScreen 会提示未知发布者） | 本报告 §6.6 |

无 FAIL 级别的功能缺陷；存在 1 项指标余量不足（安装版稳态双击到首帧中位 1467 ms，接近 1.5 s 目标，冷态首次打开 3417 ms 超出），以及上表 NOT VERIFIED 项，均已在 `docs\KNOWN_LIMITS.md` 如实列出。

## 2. 测试环境

- Windows 11 专业版 10.0.26100（x64），Intel Core i3-10100（4C/8T），15.9 GB 内存，NVIDIA GeForce GTX 960（驱动 32.0.15.6094，支持 H.264/HEVC/VP9 D3D11VA 硬解，无 AV1 硬解）。
- 显示：单显示器，100 Hz；测试中用 CDP `Emulation.setDeviceMetricsOverride` 模拟 125% / 150% 缩放。
- 安装有腾讯电脑管家（测试后期接管并停止了 Windows Defender 服务）。
- 合成片源：`F:\AuroraPlayerData\matrix`（27 个矩阵样本 + 2 个 4K60 基准片源 + 1 个 1080p30 基准片源 + 样例目录 samples）。
- 注：本机 shell 环境变量预置 `ELECTRON_RUN_AS_NODE=1`，启动 Electron 前已清除（这是运行环境特性，不影响最终用户）。

## 3. 单元测试（12 项，全部 PASS）

命令：`node --test tests/unit.test.js`；日志：`docs\evidence\unit-test.log`。

| # | 用例 | 验证点 | 结果 |
| --- | --- | --- | --- |
| 1 | 设置 schema 完整性 | 34 项、6 分组、中英标题/说明齐全、默认值类型合法、key 唯一 | PASS |
| 2 | 设置校验与钳制 | 数字超界钳制、select 非法值回退、未知 key 拒绝、`setMany` 部分非法处理、`audioDevice` 校验 | PASS |
| 3 | 配置损坏回退 | 非法 JSON → 生成 `config.json.corrupt-*.bak` 并回退默认值启动 | PASS |
| 4 | 导出 / 导入 / 恢复默认 | 导出文件可读、导入非法值被钳制、reset 全部回默认 | PASS |
| 5 | M3U/M3U8 解析 | 相对路径按列表目录解析、注释/空行/非法行忽略、URL 保留 | PASS |
| 6 | expandPaths | 目录递归、M3U 展开、扩展名过滤、数量上限、不存在路径忽略 | PASS |
| 7 | 外挂字幕发现评分 | 同名/语言后缀（zh、zh-Hans、en 等）评分与排序 | PASS |
| 8 | 字幕编码探测 | UTF-8（含/不含 BOM）、UTF-16 LE/BE、GB18030、Big5、无法判定回退 | PASS |
| 9 | 媒体库基础操作 | 扫描、元数据、播放状态读写、最近播放、清理已删、取消扫描 | PASS |
| 10 | 万条库查询性能 | 10,000 条：首屏 5.1 ms、深偏移(9000) 5.9 ms、搜索 23.4 ms、按大小排序 24.8 ms、计数 0.7 ms（阈值 150 ms） | PASS |
| 11 | 扫描边界 | 跳过 0 字节、`node_modules`、点目录；只收媒体扩展名 | PASS |
| 12 | **媒体库损坏重建**（本次新增） | 伪造损坏 `library.db` → `openLibrary` 触发 onCorrupt、生成 `*.corrupt-<ts>.bak`、重建空库且可继续写入查询 | PASS |

## 4. 端到端验收（57 项，全部 PASS）

方法：`tests/e2e.js` 通过 CDP 连接真实运行实例（`electron . --remote-debugging-port=9223`），执行真实 DOM 点击/输入、真实键盘事件（`Input.dispatchKeyEvent`）、真实 mpv IPC 与属性读取；全部断言基于实际播放状态、磁盘文件与进程行为，不做 mock。证据：`docs\evidence\e2e-result.json`（57/57，复跑于全部代码修改之后；结果文件 SHA-256 `276baf4ac0534a8cbb83fa9801d30f5239873cbc0a80edbec521614d4fab033f`）。

| 编号 | 验收点 | 实测关键值 | 结果 |
| --- | --- | --- | --- |
| UI-01 | 首启空态：引导页、控制坞、标题栏、信息面板；34 项设置 6 分组；默认深色/中文/音量 80 | 引导卡 3、标题栏按钮 11、schema 34、groups 6 | PASS |
| ERR-01 | 打开不存在文件 → 通俗提示、不崩溃 | “文件不存在或已被移动/删除” | PASS |
| ERR-02 | 零字节文件 | “文件大小为 0 字节，可能已损坏” | PASS |
| ERR-03 | 损坏文件头 | 错误卡片“无法播放该文件：可能已损坏、被移除、无访问权限…” | PASS |
| ERR-04 | 纯文本改名 .mkv | 同上，进程存活 | PASS |
| ERR-05 | 非法 URL 拒绝 | “请输入合法的 http(s) 地址” | PASS |
| PLAY-01 | 打开 H.264/AAC：加载、时长、硬解、自动外挂字幕 | 首帧≈337–400 ms，`hwdec=d3d11va`，时长 12 s，4 条外挂字幕（UTF-8 / GB18030 等） | PASS |
| PLAY-02 | 播放推进 | 1.2 s 墙钟推进 1.23 s | PASS |
| PLAY-03 | 信息面板显示真实解码方式与参数 | 显示 d3d11va、容器、编码、分辨率等 | PASS |
| CTL-01 | 暂停冻结 / 继续恢复 | 暂停 Δt=0 s；继续 0.6 s 后 Δt=0.6 s | PASS |
| CTL-02 | 逐帧前进 | 3 帧推进 0.133 s（30 fps） | PASS |
| SEEK-01 | 绝对跳转 6 s | 跳转后继续播放 | PASS |
| SEEK-02 | 相对跳转 −2 s | 6.67 s → 5.30 s 并继续播放 | PASS |
| SEEK-03 | 跳到结尾附近再回 1 s | 11.83 s → 1.77 s | PASS |
| VOL-01 | 音量设置与静音切换 | volume=35，mute true→false | PASS |
| SPD-01 | 2× 倍速保音调与范围钳制 | 1.2 s 内推进 2.4 s；请求 99→4；`audio-pitch-correction=true` | PASS |
| SPD-02 | 0.25× 慢放 | 1.2 s 内推进 0.3 s | PASS |
| AB-01 | A-B 循环与清除 | 区间 [1.67, 4.23] 循环后清除 | PASS |
| SUB-01 | 自动发现外挂字幕并默认中文轨 | 4 条字幕，`sid=1(zh-hans)`，编码识别 utf-8/gb18030 | PASS |
| SUB-02 | 字幕延迟 ±100 ms 并写回设置 | 0→0.5→−0.2→0 s，config 同步 | PASS |
| SUB-03 | 字号/颜色/描边/位置即时生效 | 渲染侧读回 size 66 / #FFFFE27A / 3.5 / 85 | PASS |
| SUB-04 | 关闭/重选/临时加载 VTT | 轨道 4→5，可切换 | PASS |
| VID-01 | 旋转 90°/复位、缩放、翻转、比例 | rotate 90→0，zoom 0.1，vf hflip→∅，aspect 1.778 | PASS |
| VID-02 | 亮度/对比度/饱和度/伽马 | 设置生效并恢复 | PASS |
| VID-03 | 反交错 YADIF 与色调映射 | vf=yadif→∅；tone-mapping=hable | PASS |
| VID-04 | 硬解关闭→软解；自动→硬解 | `no(yuv420p)` → `d3d11va` | PASS |
| VID-05 | 画面裁剪（按比例居中计算矩形、应用、清除、非法参数拒绝）与“填充”模式（panscan） | 1:1→`720x720+280+0`、21:9→`1280x548+0+86`；应用后 mpv 回读一致、信息面板同步；非法格式被主进程拒绝；清除后为空串；panscan=1 生效；菜单含“填充（裁边铺满窗口）”“裁剪为比例”“取消裁剪” | PASS |
| SHOT-01 | PNG 截图、影片名+日期+时间码命名、连拍不覆盖 | 2 张均 64 万字节级、PNG 签名正确、文件大小与主进程回报一致 | PASS |
| SHOT-02 | 切换 JPG 输出 .jpg | 输出 jpg 文件存在 | PASS |
| WIN-01 | 全屏进出，视频孔洞铺满 | 全屏时孔洞 1920×1080 | PASS |
| WIN-02 | 窗口置顶开关 | true→false | PASS |
| WIN-03 | 迷你窗口 520×320 与恢复 | 520×320 → 恢复 1180×720 | PASS |
| WIN-04 | 最小尺寸 960×600 | 请求 600×380 → 实际 960×600 | PASS |
| WIN-05 | 窗口位置大小记忆 | window.json 1180×720 @(260,110) | PASS |
| UI-02 | 浅色主题 / 紫色强调色 / 英文界面即时切换 | 英文提示 “Settings (Ctrl+,)” | PASS |
| UI-03 | 减少动画 + 点击区 ≥40 px | 标题栏与控制坞按钮均 ≥40 px | PASS |
| CFG-01 | 设置 34 项、搜索“硬解”命中、分类过滤 | 搜索命中“硬件解码”；音频分类 5 项 | PASS |
| CFG-02 | 修改写回 config.json、重置恢复默认 | seekStep 30→10、vol 65→80 | PASS |
| CFG-03 | 快捷键/关于/错误日志/打开链接弹层 | 快捷键 33 条、关于含版本、各弹层可开可关 | PASS |
| DIAG-01 | 崩溃转储清单与诊断信息导出（仅本地、限数据目录、不含上传） | 导出 39,415 字符 txt，含“设置 / 崩溃转储清单 / 主日志 / mpv 日志”四段；向数据目录外写入被拒；关于页新增“导出诊断信息”按钮 | PASS |
| KEY-01 | 真实按键：空格、→、M | 空格暂停/继续；→ 快进 10 s；M 静音切换 | PASS |
| AUD-01 | 多音轨 MKV 识别与切换、内封字幕 | 中文 AAC / English AC-3 两条，切换 1→2→1；内封字幕 2 条 | PASS |
| AUD-02 | 音频设备列表、延迟、均衡器/音量统一/夜间模式 | 设备 4 个（auto + WASAPI）；延迟 0.12 s 写回；AF 链 dynaudnorm / acompressor / lavfi；关闭后清空 | PASS |
| QUE-01 | 多文件入队、上/下一项、拖拽排序、键盘排序 | 拖拽后顺序变化正确；Alt+↓ 移动；当前播放项保持 | PASS |
| QUE-02 | 重复模式三态与随机切换 | off→all→one→off；shuffle 开关 | PASS |
| QUE-03 | 播完自动下一项 | h264_aac.mp4 播完自动播 h264_aac.mov | PASS |
| QUE-04 | 单曲循环 | 播完回到同一项并继续 | PASS |
| QUE-05 | 停止回到空态 | 引导页可见 | PASS |
| LIB-01 | 添加文件夹扫描（带进度事件） | 2 个目录，进度事件 4 次，共 29 条（视频 24 / 音频 5） | PASS |
| LIB-02 | 搜索、类型过滤、排序（界面输入） | 搜 hevc 得 4 条；音频 5 条；视频 24 条；大小降序正确 | PASS |
| LIB-03 | 双击媒体库条目播放 | 双击 audio_aac 正在播放 audio_aac.m4a | PASS |
| LIB-04 | 最近播放、清空最近、清除单文件进度 | 清空前 5 行→清空后 0 行 | PASS |
| LIB-05 | 万条库首屏与滚动分块（DOM 受控） | 总数 10029；DOM 120→440→600 行（每次 +160 分块） | PASS |
| LIB-06 | 重扫清理已不存在记录 | 万条测试数据回收后恢复 29 条 | PASS |
| SES-01 | 重启渲染层恢复队列与播放项（暂停态） | 队列/索引恢复，当前项暂停态 | PASS |
| UI-04 | 125% / 150% 缩放：无横向溢出，mpv 窗口物理尺寸精确匹配 | 125%：孔洞 712×590 → mpv 890×738（期望 890×738）；150%：890×738@1.25 → 1068×885（期望一致） | PASS |
| APP-01 | 单实例：二次启动退出并把文件交给主实例 | 第二实例 260 ms 退出（code 0），主实例开始播放传入文件 | PASS |

## 5. 格式矩阵与性能基准

- 格式矩阵：27 个合成样本实测明细见 `docs\FORMAT_MATRIX.md`；证据 `docs\evidence\matrix-result.json`。要点：24 个加载成功（H.264/HEVC Main10 HDR10/HLG/VP9 走 d3d11va；AV1 10bit 本机软解；MPEG-2/MPEG-4/MJPEG/WMV2 软解；5 种音频），零字节/损坏头/假扩展名 3 个按预期报错；只读、超长中文+emoji 文件名、多音轨内封字幕正常；截断 MP4 有限支持。
- 性能基准：完整数据表与口径见 `docs\PERFORMANCE.md`；证据 `docs\evidence\bench-result.json`（开发实例）、`docs\evidence\bench-packaged.json`（安装版）、`docs\evidence\bench-loop-samples.json`。要点：4K60 HEVC10 硬解 10 分钟 0 丢帧、\|avsync\|<1 ms；4K60 AV1 10bit 软解 10 分钟 60 fps 0 丢帧（硬解 NOT VERIFIED）；1080p 循环 10 分钟 3 循环无错误、内存平稳；跳转中位 19 ms；操作往返 0.5 ms；暂停 0.02–0.156%、最小化+暂停 0.04% CPU；安装版稳态冷启动中位 879 ms、双击到首帧中位 1467 ms（冷态首开 3417 ms，余量不足已在限制中说明）。说明：性能数据采集于构建 #2；构建 #3 的增量仅为画面属性（`video-crop`/`panscan`）菜单、诊断导出、CI 脚本与文档，不触及解码/渲染/音频路径，未重跑 10 分钟基准。

## 6. 打包、安装、卸载与重装验收（本机实测）

### 6.1 构建

- 命令：`ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/ npm run dist`（等价 `electron-builder --win nsis --x64`；本机无法直连 GitHub，经 npmmirror 获取 NSIS 3.0.4.1 / nsis-resources 3.4.1 / 7zip；Electron 使用本地 `node_modules\electron\dist`）。一条命令流水线：`npm run release [-- --no-e2e]`（`scripts/release.mjs`：语法检查 → 单元测试 → 可选 E2E → 打包 → 输出 SHA-256 并写 `dist\<安装包>.sha256`）。
- 产物（构建 #3，最终交付）：`dist\AuroraPlayer-Setup-1.0.0-win-x64.exe`，**130,434,148 字节**，SHA-256 `05edd8fb7b47c2b19ff3ef504d85a9aec467890253e1317a252f9bce0e60718e`；`dist\win-unpacked\` 约 410 MB（含 Electron、`resources\app.asar`（SHA-256 `213e4fd0…df96`）、`resources\app.asar.unpacked\node_modules\koffi`、`resources\mpv\{mpv.exe,d3dcompiler_43.dll}`、`resources\legal\*`）。
- 上一轮构建 #2（`102c9068…7f22`，130,431,629 字节）为同一基线、未含本次新增功能；§6.2–6.5 的首轮安装/卸载/重装与 §5 性能数据均采自 #2，最终构建 #3 的完整生命周期复测见 §6.7。
- 安装包为 NSIS 辅助安装向导，`oneClick=false, perMachine=false, allowElevation=false, allowToChangeInstallationDirectory=true, runAfterFinish=true, deleteAppDataOnUninstall=false`；17 种常见音视频扩展名文件关联；自定义 `build\installer.nsh` 在卸载时清理扩展名关联键。
- 未签名：electron-builder 日志 “no code signing certificate configured, signing is skipped”。SHA-256 见报告头与 `docs\SHA256SUMS.txt`。

### 6.2 安装（构建 #2 实测）

- 命令：`AuroraPlayer-Setup-1.0.0-win-x64.exe /S /D=F:\AuroraPlayer\App`（PowerShell 直接调用，无 UAC 提权）。
- 结果：程序安装至 `F:\AuroraPlayer\App`（409.6 MB），`Aurora Player.exe` 存在；数据目录仍为 `F:\AuroraPlayerData`。
- 桌面快捷方式：`C:\Users\Administrator\Desktop\Aurora Player 极光播放器.lnk`（1003 字节，目标 `F:\AuroraPlayer\App\Aurora Player.exe`，图标为 exe 内嵌原创图标；桌面实拍见 `docs\evidence\screenshot-installed-desktop.png`）。
- 开始菜单：`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Aurora Player 极光播放器.lnk`。
- 卸载项：`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{a2555e9d-...}`，DisplayName “Aurora Player 1.0.0”，UninstallString `"F:\AuroraPlayer\App\Uninstall Aurora Player.exe" /currentuser`。
- 文件关联（全部写入 `HKCU\Software\Classes`，无 HKLM 写入）：17 个 `Aurora.<ext>` ProgId + 17 个扩展名默认值（`.mp4/.mkv/.avi/.mov/.wmv/.flv/.webm/.m4v/.ts/.mpg/.mpeg/.mp3/.flac/.m4a/.wav/.ogg/.opus`）；`Aurora.mp4\shell\open\command` = `F:\AuroraPlayer\App\Aurora Player.exe "%1"`。
- 系统“打开方式”联动：通过系统“选择应用打开 .mp4”对话框截图确认列表中出现带原创图标的 “Aurora Player 极光播放器”（`docs\evidence\screenshot-installed-desktop.png`）。说明：Windows 10/11 的 UserChoice 默认应用保护会保持既有默认播放器（本机为系统 AppX 播放器），用户需在“打开方式”中选择一次 Aurora Player 才会成为默认；安装器不会也不能强制篡改 UserChoice。

### 6.3 安装版运行验证（构建 #2；构建 #3 复测见 §6.7）

- 直接运行 `F:\AuroraPlayer\App\Aurora Player.exe --remote-debugging-port=9228 <样例>`（为自动化验证额外加的调试端口参数，正常双击不带）：
  - `state.info.isPackaged=true`，`dataDir=F:\AuroraPlayerData`，`mpvPath=F:\AuroraPlayer\App\resources\mpv\mpv.exe`；
  - 打开样例 `loaded=true`、时间前进、`hwdec-current=d3d11va`；界面 34 项设置、标题“Aurora Player 极光播放器”；
  - 截图证据：`docs\evidence\screenshot-installed.png`（仅 Electron 界面，透明视频区在 CDP 截图中为黑是架构所致）与 `docs\evidence\screenshot-installed-desktop.png`（桌面实拍，视频区正在播放彩条测试画面，证明 mpv 视频层与界面贴合正常）。
- 安装版性能复测见 `docs\PERFORMANCE.md` §4.4、`docs\evidence\bench-packaged.json`。
- 注：本自动化会话内 Shell 无法触发 .lnk 启动（沙箱限制，`Invoke-Item`/`cmd start` 均未产生进程），快捷方式通过解析目标路径、桌面/打开方式截图与“目标 exe 直接启动成功”交叉验证；未做人工双击。

### 6.4 卸载（构建 #2 的卸载实测；构建 #1 旧构建残留 15 个 `.ext` 键后由 `installer.nsh` 修复）

- 最终构建卸载：`"F:\AuroraPlayer\App\Uninstall Aurora Player.exe" /S /currentuser`。
- 卸载后检查：`F:\AuroraPlayer\App` 不存在；桌面快捷方式不存在；开始菜单 Aurora 项 0；HKCU Uninstall 项 0；`Aurora.*` ProgId 0；扩展名默认值指向 `Aurora.*` 的键 0（旧构建曾残留 15 个 `.ext` 键，已在最终构建中用 `build\installer.nsh` 修复并复测为 0）。
- 用户数据与媒体保留：`F:\AuroraPlayerData\config.json`、`library.db`、`samples\demo_h264_aac.mp4` 均存在，样例文件 SHA-256 卸载前后一致（`75A34589…CD252A`）。
- 卸载不会删除用户媒体目录；`F:\AuroraPlayerData` 保留（设计如此，彻底清除需手动删除）。

### 6.5 重装（构建 #2）

- 卸载验证后再次以 `/S /D=F:\AuroraPlayer\App` 安装最终包成功；桌面快捷方式、开始菜单项、17 个 ProgId、卸载项恢复；最终状态为已安装（`F:\AuroraPlayer\App`，409.6 MB）并保留桌面快捷方式。重装后安装版再次启动验证 `loaded=true`、`d3d11va`、packaged=true。

### 6.6 安全扫描与签名

- 构建 #1（初版）用本机 `C:\Program Files\Windows Defender\MpCmdRun.exe -Scan -ScanType 3 -File … -DisableRemediation` 扫描结果：`Scanning F:\AuroraPlayer\dist\AuroraPlayer-Setup-1.0.0-win-x64.exe found no threats.`（Exit 0）。
- 构建 #2（新增 `build\installer.nsh` 卸载清理）复扫失败：`hr=0x80004005`，`Get-MpComputerStatus` 显示 `AntivirusEnabled=False / AMServiceEnabled=False`，`Get-Service WinDefend` 为 Stopped；`SecurityCenter2` 显示本机由“腾讯电脑管家系统防护”接管。构建 #3 重新打包后（2026-12-26 18:5x）再次检查仍为 `AV=False / AM=False / RT=False / WinDefend=Stopped`，无法调用 Defender 复扫。因此**最终安装包（#3）的 Defender 扫描为 NOT VERIFIED**；#3 相对 #1 的差异为自有 JS 代码（裁剪/填充/诊断导出）、文档与版本信息，未引入新的第三方二进制或原生模块（`mpv.exe`、`d3dcompiler_43.dll`、`koffi` 与 #1 完全相同，哈希见 `legal\sbom.cdx.json`），风险可控，但仍建议用户安装前自行右键扫描。
- 未签名：无代码签名证书，安装包与 exe 均未签名；Windows SmartScreen 会提示“未知发布者”，未验证其信誉提示行为。

### 6.7 最终构建 #3 的生命周期复测（升级 / 中文空格路径 / 卸载 / 重装）

证据：`docs\evidence\install-lifecycle-build3.json`（本机 2026-12-26 18:45–18:53 实测）。

1. **覆盖升级（保留用户数据）**：在已安装 #2（`app.asar` `53bc993a…dc96`）的 `F:\AuroraPlayer\App` 上执行新安装包 `/S /D=F:\AuroraPlayer\App`。约 32 s 后 `App\resources\app.asar` 变为 `213e4fd0…df96`（与 #3 产物一致），`Aurora Player.exe` 同步更新；桌面快捷方式重建（18:46:54），卸载项与 17 项 HKCU 关联保持；`config.json` MD5 升级前后均为 `6179807b…ac61`，媒体库 `library.db`（7.7 MB）与样例文件完整保留。
2. **升级后的安装版功能验证**（以 `--remote-debugging-port=9225` 启动，仅自动化用）：`app:info` 返回 `isPackaged=true`、`dataDir=F:\AuroraPlayerData`、`crashNew=0`、Electron 35.7.5 / Chromium 134.0.6998.205；打开样例 `loaded=true`、1280×720、`hwdec=d3d11va`；裁剪 1:1 计算 `720x720+280+0` 且 mpv 回读一致，`panscan=1` 生效；`exportDiag({path: 数据目录/tmp/diag-installed.txt})` 写出 43,599 字节、首行“Aurora Player 诊断信息（在本机生成，不会上传到任何服务器）”、含“安装形态: 安装版”与四段结构；关于页存在“导出诊断信息”按钮。
3. **中文 + 空格路径全新安装**：`/S /D=F:\Aurora 测试\播放器` 安装成功（约 25 s）；`app.asar` 哈希与 #3 一致；从该路径启动并打开样例：`mpvPath=F:\Aurora 测试\播放器\resources\mpv\mpv.exe`、`loaded=true`、`hwdec=d3d11va`、`title=demo_h264_aac.mp4`，证明 exe/mpv 路径含中文与空格时 spawn、命名管道 IPC 与窗口贴合均正常。
4. **卸载清理**：`"F:\Aurora 测试\播放器\Uninstall Aurora Player.exe" /S` 后：安装目录已删除；`HKCU\Software\Classes\.mp4/.mkv/.mp3/.flac` 默认值均为空；`Aurora.mp4/.mkv/.mp3` ProgId 键不存在；桌面无 Aurora 快捷方式、开始菜单无 Aurora 项；`F:\AuroraPlayerData\config.json` 与 `samples\demo_h264_aac.mp4` 保留。
5. **重装**：`/S /D=F:\AuroraPlayer\App` 重装 #3；`app.asar` `213e4fd0…df96`；卸载项 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\a2555e9d-c8f6-5030-b05d-439f8f5e5044`（DisplayName “Aurora Player 1.0.0”，UninstallString `"F:\AuroraPlayer\App\Uninstall Aurora Player.exe" /currentuser`）恢复；桌面快捷方式重建（18:52:33）；静默安装后无自启残留进程。最终状态：已安装 #3 于 `F:\AuroraPlayer\App`，桌面快捷方式在位。

### 6.8 GitHub Actions 实跑记录（2026-12-26，真实 public 仓库）

- 仓库：<https://github.com/fanhongming168/aurora-player>（public，默认分支 `main`）。本机 git 协议被网络阻断，经 REST API 建库并以 58 个 blob → tree → commit → ref 推送完整工程快照。证据：`docs\evidence\ci-run.json`；作业全文日志 `docs\evidence\ci-job-160610281248.log`（首跑失败）、`docs\evidence\ci-job-160611439407.log`（复跑成功）。
- **首跑 run 51947058741（commit `54d4997`，failure，102 s）**：`npm ci`（package-lock 全部解析自 registry.npmjs.org）、mpv 运行时下载与三项 SHA-256 校验、语法检查、12/12 单测全部成功；“Package NSIS installer (unsigned)” 失败——electron-builder 26.18.0 在 CI 环境下自动开启隐式发布（日志 `Implicit publishing triggered by CI detection … Please use --publish explicitly`），安装包与 blockmap 实际已生成，但发布阶段因未设置 `GH_TOKEN` 报错退出（`GitHub Personal Access Token is not set …`，exit code 1）。
- **修复 commit `3269c38`**：`package.json` 的 `dist` 改为 `electron-builder --win nsis --x64 --publish never`；`scripts/release.mjs` 同步加 `--publish never`；`.github/workflows/ci.yml` 注释说明。本机复验：`node --check scripts/release.mjs` 通过、workflow YAML 可解析、`npm test` 12/12 PASS。
- **复跑 run 51947428601（commit `62db1ef`，success，99 s，job `160611439407`）**：13 个步骤全部 success。作业日志关键输出：mpv 归档 `f91b579e…a63a`、`mpv.exe` `96339a38…c1f0`、`d3dcompiler_43.dll` `4b074a39…0345` 三项均与固定值一致；`# tests 12 / # pass 12 / # fail 0`；安装包 `AuroraPlayer-Setup-1.0.0-win-x64.exe` **130,434,562 字节**，SHA-256 `39126c3b7c87d5ad57edd84a151af445d68c9ad1cc4b03d2e2c0e0ad80118bcc`；`app.asar` SHA-256 `db5a3d7e38643dc545e5499f5c122e10db62a0b62c7c4a55c08a9ef651771531`；打包后的 `resources/mpv/mpv.exe` 复查哈希通过；`upload-artifact@v4` 上传 `AuroraPlayer-Setup-win-x64`（**130,440,984 字节**，zip SHA-256 `532288574110e14cbbd4eeb1cf86c66bdda95b954e7e371d6a9c7efcd9bd407d`，保留至 2027-01-09）。
- **CI 构建 vs 本地交付构建 #3**：安装包字节不同（CI 130,434,562 字节 / `39126c3b…8bcc`；本地 130,434,148 字节 / `05edd8fb…718e`）。原因：CI 提交比 #3 多了 `--publish never`（`package.json` 文本变化被打进 `app.asar`，asar 哈希 `db5a3d7e…` vs `213e4fd0…`），另加 electron-builder/NSIS 写入的构建环境元数据；`mpv.exe` 与 `d3dcompiler_43.dll` 哈希两侧一致。**交付物仍是本地构建 #3 的 `05edd8fb…718e`**。
- **文档提交复跑 run 51948414134（commit `757dbaa`，success，90 s，job `160614553807`）**：提交本节等文档与证据（含 `.gitignore` 放行 `docs/evidence/*.log`，并把此前被 `*.log` 规则挡在 git 外的 `docs\evidence\unit-test.log` 一并纳入仓库）后再次全绿。安装包 130,434,590 字节，SHA-256 `f8da9434b68965b1e7ccdd5e45c7726c442f5f249ce87f98acb947b15e8925b6`；`app.asar` 仍为 `db5a3d7e…`（应用代码未变）；artifact `17912296237`（130,441,047 字节，zip SHA-256 `eaf67ab4…bfcc`，REST `digest` 字段一致）。同一份代码两次 CI 构建的安装包字节也不同（130,434,562 vs 130,434,590），印证 NSIS/7z 会写入时间戳等环境元数据，CI 包与本地交付包哈希不同属预期。日志：`docs\evidence\ci-job-160614553807.log`。
- **未在 CI 中执行**：57 项 E2E、安装/卸载/重装、性能基准、Defender 扫描（托管 runner 无桌面会话与本地合成片源，workflow 内已留自托管 runner 的注释）；artifact zip 本体未回下载复核（本机到制品下载链路仅 13–35 KB/s），其大小与哈希取自 Actions 日志与 REST 元数据。

## 7. 安全与合规检查

| 检查项 | 结果 | 依据 |
| --- | --- | --- |
| 默认不联网 | PASS | 代码中无任何启动期网络请求；仅用户主动输入 http(s) 链接时 `openExternal`/mpv 打开；E2E 全程离线运行通过 |
| 不执行文件名/字幕/列表中的指令 | PASS | mpv 参数以数组经 JSON IPC 传递，不经 shell；`--load-scripts=no --input-default-bindings=no --ytdl=no`；字幕仅文本渲染 |
| 只写安装目录与用户数据目录 | PASS | 配置/数据库/日志/截图/缓存（Electron userData,cache,temp）/crash 均在 `F:\AuroraPlayerData`；安装器写 `F:\AuroraPlayer\App`、桌面与开始菜单快捷方式、HKCU Uninstall 与 HKCU Classes；未见其他写入 |
| HKCU 文件关联与卸载清理 | PASS | §6.2/§6.4：17 个 ProgId 与扩展名键卸载后全部清除 |
| 渲染层隔离 | PASS（含已知取舍） | `contextIsolation:true, nodeIntegration:false, webSecurity:true, CSP default-src 'self'`；禁止新窗口/非 file 导航/全部权限请求；`sandbox:false` 为已知取舍 |
| 崩溃日志与转储 | PASS（本地） | `crashReporter` 仅本地 `F:\AuroraPlayerData\crash`，`uploadToServer:false`；`uncaughtException/unhandledRejection/render-process-gone/child-process-gone/unresponsive` 均写日志；日志 5 MB×4 轮转并脱敏 `sk-`/Bearer/token 等；（本报告编写过程中强制结束进程产生的子进程 exitCode 5/143 崩溃日志即由该机制记录） |
| 配置损坏回退默认 | PASS | 单元测试 #3；备份 `config.json.corrupt-*.bak` |
| 媒体库损坏重建 | PASS | 单元测试 #12；`openLibrary` 备份 `.corrupt-<ts>.bak` 并重建空库，失败退回内存库 |
| 播放时阻止休眠 / 暂停释放 | PASS（代码与事件核对） | `powerSaveBlocker` 在 `file-loaded` 后启用、`pause/unpause` 与 `eof-reached`/`end-file`/`stop` 时更新；未做 120 秒实测的系统级 `powercfg` 观测（见限制说明） |
| 依赖漏洞检查（npm audit） | ⚠️ 已披露 | 官方源（`--registry=https://registry.npmjs.org`；npmmirror 未实现 audit 接口）：生产依赖 2 个包 → 0 条；全量 341 个包 → 10 条（3 high：Electron、extract-zip、tar；7 moderate：electron-builder 工具链）。全部位于开发/构建期依赖，修复均需跨主版本（Electron 45.x 等）；运行期仅 `koffi@3.5.1` 进入安装包且无公告。评估与计划见 §9 第 9 条、`KNOWN_LIMITS.md` |
| 诊断信息导出（查看 / 导出） | PASS | 关于 → “导出诊断信息”：系统保存对话框输出 txt（配置、崩溃转储清单、主日志末尾 400 行、mpv 日志末尾 200 行），仅本地生成；测试快捷路径限定在数据目录内、越界被拒（E2E DIAG-01）；启动时读取新增转储数量并通过 `crashNew` 提示一次（逻辑已代码核对，未注入真实转储做 E2E） |
| 发布脚本（`npm run release`） | ⚠️ | `scripts/release.mjs`（语法 → 单测 → 可选 E2E → 打包 → SHA-256）：以 `--no-e2e --skip-package` 实跑验证了步骤 1/2/5（语法检查、12 单测、产物 SHA-256 输出）；步骤 3（E2E）与步骤 4（electron-builder 打包，追加 `--publish never` 后）均已分别实测，打包同参数亦经 GitHub Actions 实跑验证；整条脚本**未一次性从头跑到尾**（避免重复打包改变安装包字节导致哈希变化）；另输出 `dist\AuroraPlayer-Setup-1.0.0-win-x64.exe.sha256` |
| GitHub Actions 实跑 | PASS | 真实 public 仓库 `fanhongming168/aurora-player`，托管 `windows-latest` runner：run 51947058741 首跑在打包步骤暴露 electron-builder 隐式发布问题 → 修复（`--publish never`，commit `3269c38`）→ run 51947428601（commit `62db1ef`）13 个步骤全部 success：依赖安装、mpv 三项哈希、语法检查、12 单测、NSIS 打包、产物校验（安装包 `39126c3b…8bcc`、asar `db5a3d7e…`）与 artifact 上传（130,440,984 字节）；文档提交后复跑 run 51948414134（commit `757dbaa`）同样 13 步 success（安装包 `f8da9434…25b6`、asar 不变、artifact 130,441,047 字节）。E2E/安装/性能不在托管 CI 执行；详见 §6.8、`docs\evidence\ci-run.json` |
| 第三方许可与 SBOM | PASS | `legal\`：THIRD_PARTY_NOTICES、GPL-2.0、LGPL-2.1、koffi/Electron MIT、PATENT_NOTICE、sbom.cdx.json；`docs\SBOM.md`；打包进 `resources\legal\` |
| 未验证能力未写成“支持” | PASS | FORMAT_MATRIX / KNOWN_LIMITS / 本报告均区分 PASS/NOT VERIFIED |
| GPL 源码随附 | 部分 | 交付环境无外网，未附 mpv/FFmpeg 源码包，仅给出上游仓库与提交及书面要约说明（KNOWN_LIMITS §3.13） |

补充：`powerSaveBlocker` 的“阻止休眠”属系统电源状态，自动化难以在不进入睡眠的前提下给出可复现证据；本次通过代码路径核对与播放/暂停时 `psbId` 启停逻辑确认，未做 2 分钟以上的实际熄屏观测，此项证据强度标注为“代码核对”，如需实测可在真机观察屏幕不熄灭。

## 8. 任务书验收对照表

图例：✅ 已实现并实测；⚠️ 部分/有保留；❌ 未做（列入已知限制）；⏳ NOT VERIFIED。

### 8.1 交付物与流程

| 要求 | 结果 | 说明 / 证据 |
| --- | --- | --- |
| 工程放 F 盘 | ✅ | `F:\AuroraPlayer`（源码）；安装版 `F:\AuroraPlayer\App`；数据 `F:\AuroraPlayerData`；缓存/工具 `F:\AuroraCache` |
| 桌面快捷方式 | ✅ | `C:\Users\Administrator\Desktop\Aurora Player 极光播放器.lnk`（目标 `F:\AuroraPlayer\App\Aurora Player.exe`） |
| 科技感播放器图标 | ✅ | 原创绘制（极光同心环 + 发光播放三角 + 深空底 + 网格），`assets\icon.ico`（16–256 多尺寸）/icon.png/icon-256.png；桌面实拍与“打开方式”列表中可见 |
| 可双击安装的 NSIS 安装包 | ✅ | `dist\AuroraPlayer-Setup-1.0.0-win-x64.exe`（辅助向导、可选目录、桌面+开始菜单、文件关联、安装后运行、卸载） |
| 源码 | ✅ | `src/`、`scripts/`、`tests/`、`build/` |
| 文档（README/用户手册/ADR/格式矩阵/测试报告/已知限制/Release Notes/第三方声明/SBOM/SHA-256） | ✅ | `README.md`、`docs\*`、`legal\*`、`docs\SHA256SUMS.txt` |
| M1 核心播放 → M2 界面与媒体库 → M3 安装加固验收 | ✅ | 三阶段均落地并留证；M3 见 §6/§7 |
| 测试报告 PASS/FAIL/NOT VERIFIED + 证据 | ✅ | 本报告 + `docs\evidence\` |
| 干净 Win10/Win11 虚拟机全流程 | ⏳ | 无虚拟机环境，仅本机实测 |
| 40 个真实片源矩阵 | ⏳ | 改用 27 个合成样本 + 2 个 4K60 基准 + 1 个 1080p 基准 |

### 8.2 P0 功能

| 要求 | 结果 | 证据 |
| --- | --- | --- |
| 打开文件 / 拖放 / 打开文件夹 / 打开 M3U / URL | ✅ | E2E PLAY-01、QUE-01、ERR-05；单测 M3U/路径展开；拖放经 `handleDroppedPaths`（E2E 未逐项模拟 OS 拖放，代码路径与标题/打开流程共用 `openPaths`） |
| 队列 / 拖拽排序 / 上一项下一项 / 自动下一集 / 重复随机 | ✅ | E2E QUE-01\05 |
| 播放暂停停止 / 进度拖动 / 音量 / 静音 | ✅ | E2E CTL-01、SEEK-01、VOL-01、QUE-05；进度条拖动实现于 `setupProgress`（E2E 验证了 seek 能力与时间提示） |
| 全屏 / 置顶 / 迷你窗口 / 单实例 | ✅ | E2E WIN-01\03、APP-01 |
| 精确跳转 / 逐帧 / 0.25×–4× 保音调变速 / A-B 循环 | ✅ | E2E SEEK-01\03、CTL-02、SPD-01/02、AB-01 |
| 每文件进度/音轨/字幕轨/倍速记忆 | ✅ | `playback_state` 表与 `stateSet/stateGet`；单测 #9；E2E SUB-02/CFG-02/SES-01、AUD-01（切换读回）；断点续播由 `pendingResume` 实现（进度 >5 s 且距结尾 >8 s） |
| 最近播放可清空 | ✅ | E2E LIB-04 |
| 窗口位置记忆与多显示器防丢失 | ✅ | E2E WIN-05；`loadWindowState` 对 `screen.getAllDisplays().workArea` 做可见性校验 |
| 同名外挂字幕与内封字幕 | ✅ | E2E SUB-01/04、AUD-01；单测 #7/#8 |
| 字幕延迟校正 / 字号颜色描边位置 / 字体回退 | ✅ | E2E SUB-02/03；字体回退由 mpv/libass 与 Windows 字体链承担（未单独构造缺字体样本） |
| 音轨切换 / 音频延迟 / 输出设备 / 音量统一 | ✅ | E2E AUD-01/02 |
| 夜间模式 / 均衡器 / 色调映射选项 / 硬解开关 | ✅ | E2E AUD-02、VID-03、VID-04 |
| 旋转 / 翻转 / 缩放 / 裁剪 / 比例（原始/16:9/4:3/2.35:1/1:1/填充）/ 反交错 | ✅ | E2E VID-01（旋转/缩放/翻转/比例）、VID-03（反交错）、VID-05（裁剪 + 填充） |
| 截图 PNG/JPG、时间码命名、不覆盖 | ✅ | E2E SHOT-01/02 |
| 播放信息面板（含实际解码方式） | ✅ | E2E PLAY-03、VID-04；截图 evidence |
| 损坏/权限/移除等通俗说明 | ✅ | E2E ERR-01\04；权限错误并入“无访问权限”提示 |
| 崩溃/挂死本地转储，下次启动可查看/导出 | ✅ | `crashReporter` 仅写本地 `crash\`；关于 → 导出诊断信息（E2E DIAG-01）；新增转储启动提示（`app:info.crashNew`）为代码核对 |
| 设置可搜索 / 导入导出 / 恢复默认 | ✅ | E2E CFG-01\03；单测 #2\4 |
| 播放时阻止休眠，暂停释放 | ✅（代码核对，未见系统级观测） | §7 补充说明 |
| F1 快捷键可查 | ✅ | E2E CFG-03；`F1` 打开快捷键弹层（33 条按键提示） |
| 控制条自动隐藏 | ✅ | 全屏播放 3 s 隐藏、移动/按键/Tab 唤出（代码路径：`resetIdle`；E2E 未做计时器逐秒断言） |
| 深色默认 + #22D3EE 主强调 + 冷紫渐变 + 玻璃拟态 + 12–16px 圆角 | ✅ | 截图 `docs\evidence\screenshot-installed.png` |
| 可折叠左侧媒体库 + 右侧信息面板 | ✅ | 截图与 E2E |
| 首启引导 / 空库 / 扫描进度 / 加载骨架 / 错误卡片 / 拖放遮罩 | ✅ | UI-01、ERR-03、LIB-01、拖放遮罩存在于 `index.html#drop-overlay` |
| 150–250 ms 缓动与减少动画 | ✅ | 主题/动效变量与 `reduceMotion` 设置；E2E UI-03 切换生效 |
| 键盘全操作 / 焦点可见 / ARIA / WCAG AA / 点击区≥40px / 最小 960×600 | ✅ | 点击区与最小尺寸 E2E UI-03/WIN-04；键盘 KEY-01；对比度按调色板设计核对（未做逐元素自动化对比度审计） |
| 125–200% 缩放 | ⚠️ | 实测 125% / 150%（E2E UI-04）；175%/200% 未逐档实测 |
| 深浅主题与可切换强调色 | ✅ | E2E UI-02 |
| 简体中文默认、可切英文 | ✅ | E2E UI-01/UI-02 |
| 设置项带说明 | ✅ | schema 每项含双语说明；CFG-01 |

### 8.3 P1

| 要求 | 结果 | 说明 |
| --- | --- | --- |
| 媒体库扫描/搜索/排序/万条流畅/进度可取消 | ✅ | E2E LIB-01\06；单测 #10/#11；取消由 `Library.cancelScan` 实现（单测 #9 覆盖取消标志路径） |
| 均衡器 / 音量统一 / 夜间模式 / 色调映射选项 / 硬解开关 | ✅ | E2E AUD-02、VID-03/04 |
| 缩略图进度预览 | ❌ | 未实现（进度条仅时间提示） |
| 画中画 | ❌ | 未实现（有迷你窗口） |
| 快捷键自定义 | ❌ | 未实现（F1 可查固定键位） |
| 音频播放 | ✅ | 矩阵 5 种音频 + E2E LIB-03 |
| 播放列表管理 | ⚠️ | 支持 M3U/M3U8 读取、队列拖拽排序与清空；无另存/编辑器 |
| 硬解开关与显示当前方式 | ✅ | E2E VID-04、PLAY-03 |
| SMB 缓冲 | ❌/⏳ | 未实现 SMB 直连与缓冲策略；仅 http(s) 直链；SMB 映射盘符可当本地文件播放（未单独实测） |

### 8.4 性能与可靠性

| 要求 | 结果 | 说明 |
| --- | --- | --- |
| 解码渲染不占 UI 线程 | ✅ | 架构上解码/渲染在 mpv 独立进程；操作往返 0.5 ms |
| D3D11VA 硬解自动回退、可手动切换并显示 | ✅ | 矩阵硬/软解自动选择；VID-04；PLAY-03 |
| WASAPI 输出 | ✅ | E2E AUD-02 `output=wasapi/…` |
| 4K60 HEVC10 硬解 10 分钟丢帧 ≤0.5%、音画偏差 ≤50 ms | ✅ | 0%、<1 ms（PERFORMANCE P-01/02） |
| 4K60 AV1 10 硬解 10 分钟 | ⏳ | 本机无 AV1 硬解；软解 60 fps 0 丢帧实测通过，硬解未验证 |
| 1080p 首帧 ≤1.5 s | ⚠️ | 稳态中位 1467 ms（最大 1626 ms）；冷态首次 3417 ms |
| 跳转 ≤0.5 s | ✅ | 中位 19 ms，最大 30 ms |
| 冷启动 ≤2 s | ✅（稳态） | 中位 879 ms；安装后首启 4.9 s（安全软件扫描，一次性） |
| 界面操作 <100 ms | ✅ | 0.5 ms 往返 / 1.4 ms 生效 |
| 24h 循环 | ⏳ | 10 分钟循环实测通过；24h 未跑满 |
| 暂停 / 最小化 CPU <2% | ✅ | 0.02–0.156% / 0.04% |
| 切显示器 / 音频设备不崩溃 | ⏳/⚠️ | 模拟 DPR 变化与设备切换（AUD-02 默认 auto）已测不崩溃；物理双屏热切换与真实耳机热插拔未实测 |
| 损坏/零字节/假扩展名/只读/改名删除/超长/emoji 路径 | ✅ | 矩阵 + E2E ERR-01\04 |
| 拔盘 / 权限拒绝 / 100GB | ⏳ | 拔盘与 ACL 拒绝未构造真实样本（不存在/不可读走同一错误路径）；100GB 未实测 |
| 崩溃日志与转储 / 配置损坏回退 / 媒体库损坏重建 | ✅ | §7；单测 #3/#12 |
| 卸载不删用户媒体 | ✅ | §6.4 |

### 8.5 安全与合规

| 要求 | 结果 | 说明 |
| --- | --- | --- |
| 默认不联网 | ✅ | §7 |
| 不执行外部指令 | ✅ | §7 |
| 只写安装目录与用户数据目录 | ✅ | §7 |
| HKCU 文件关联与卸载清理 | ✅ | §6.2/6.4 |
| 依赖漏洞检查 | ⚠️ | 运行期生产依赖 0 条；开发/构建期依赖 10 条已披露（§9 第 9 条） |
| 许可证合规（mpv GPL / FFmpeg / libass / libplacebo） | ✅ | `legal\THIRD_PARTY_NOTICES.md`、GPL-2.0、LGPL-2.1 原文；源码获取说明 |
| HEVC/AAC 专利说明 | ✅ | `legal\PATENT_NOTICE.md` |
| SBOM | ✅ | `legal\sbom.cdx.json`、`docs\SBOM.md` |
| Defender 扫描说明 | ⚠️ | 构建 #1 干净；最终构建因 Defender 被第三方安全软件停止而未能复扫 |
| 不把未验证写成“支持” | ✅ | 全文口径 |

## 9. 未关闭事项

1. 干净 Win10/Win11 虚拟机安装/卸载/重装：NOT VERIFIED。
2. 4K60 AV1 硬件解码：NOT VERIFIED（本机 GTX 960 无 AV1 硬解；软解实测 0 丢帧）。
3. 24 小时连续播放：NOT VERIFIED（已提供 10 分钟 × 3 组长稳数据）。
4. 首帧冷态超 1.5 s（首次启动/首次打开受安全软件与冷缓存影响）：性能指标余量不足，功能正常。
5. 最终安装包未复扫 Defender；安装包未签名。
6. 物理双屏/混合 DPI、拔盘、ACL 权限拒绝、>100GB 文件、HDR 直通真机、SMB 未实测。
7. P1 未做项：缩略图进度预览、画中画、快捷键自定义、播放列表保存管理、SMB 直连缓冲。
8. 无外网导致 GPL 源码包未随附（提供上游仓库/提交/重建说明）。
9. 依赖漏洞：`npm audit` 对开发/构建期依赖（Electron 35.7.5、electron-builder 26.18.0 及传递依赖）报告 10 条公告（3 high / 7 moderate），生产依赖仅 `koffi@3.5.1` 为 0 条；修复均需跨主版本升级（如 Electron 45.x）。当前 Electron 主版本已超出官方支持窗口。缓解现状：应用仅加载本地打包内容、CSP `default-src 'self'`、拒绝新窗口/远程导航/全部权限请求、默认不开放远程调试端口（文档中的 `--remote-debugging-port` 仅自动化测试使用）；计划在 1.1.0 升级 Electron/electron-builder 并全量回归。
10. ~~CI 未实跑~~ 已关闭：GitHub Actions 已在真实 public 仓库（`fanhongming168/aurora-player`）实跑通过（run 51947428601，§6.8）；首跑暴露的 electron-builder 26 隐式发布问题已用 `--publish never` 修复。保留事项：`npm run release` 脚本以分步方式验证（`--no-e2e --skip-package` 本机实跑；打包同参数经 CI 实跑），未在交付后整链一次跑完（重新打包会改变安装包字节）；托管 CI 不执行 E2E/安装/性能基准，如需在 CI 中跑 E2E 需自托管带桌面会话与合成片源的 Windows runner（workflow 内已留注释）。
11. 画面“裁剪”实现为按比例居中裁剪预设（16:9/4:3/21:9/2.35:1/1:1），不含鼠标框选自由裁剪区域；旋转 90°/270° 时按显示方向换算裁剪矩形（算法已计入，E2E 仅验证未旋转场景）。
12. 启动时新增崩溃转储提示依赖 Chromium `crashReporter` 实际写出 `crash\reports\*.dmp`；本次未人为制造真实转储做端到端断言（诊断导出、转储清单读取与关于页入口已实测）。

