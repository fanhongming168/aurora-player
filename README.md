# Aurora Player 极光播放器 v1.0.0

本地优先的 Windows 桌面视频播放器：**mpv 播放内核 + Electron 界面**。深空黑 / 石墨蓝玻璃拟态界面，默认不联网，只在本机读写媒体与配置。

- 安装包：`dist\AuroraPlayer-Setup-1.0.0-win-x64.exe`（NSIS，x64，当前用户安装，无需管理员权限；本次交付已安装到 `F:\AuroraPlayer\App`，安装向导中可自选目录，命令行可追加 `/D=F:\AuroraPlayer\App`）
- 用户数据：`F:\AuroraPlayerData`（配置、媒体库、截图、日志、会话）
- 缓存 / 临时：`F:\AuroraCache`（仅构建与测试用的 FFmpeg 工具在此外，运行时不写入）
- 许可证：MIT（自有代码）；随附第三方组件许可见 `legal\THIRD_PARTY_NOTICES.md`

## 快速开始

| 方式 | 操作 |
| --- | --- |
| 安装版 | 双击 `dist\AuroraPlayer-Setup-1.0.0-win-x64.exe`，按向导选择安装目录（本次已选 `F:\AuroraPlayer\App`）、是否创建桌面快捷方式 / 开始菜单项 / 关联视频文件，完成后即可从桌面 “Aurora Player 极光播放器” 图标启动 |
| 免安装运行 | 在 `F:\AuroraPlayer` 执行 `npm start`（开发模式，需 `node_modules` 已安装） |
| 打开文件 | 双击关联文件、把文件/文件夹拖进窗口、`Ctrl+O` 打开文件、`Ctrl+Shift+O` 打开文件夹、把 `.m3u/.m3u8` 拖入 |
| 帮助 | 按 `F1` 查看全部快捷键；`Ctrl+,` 打开设置；设置面板右上角可导出 / 导入 / 恢复默认 |

## 功能地图

**P0（全部交付）**

- 播放：打开文件 / 文件夹 / M3U / URL、拖放、队列与拖拽排序、上一项下一项、自动下一集、列表循环 / 单曲循环 / 随机、播放暂停停止、进度拖动、音量与静音、全屏、置顶、迷你窗口（520×320）、单实例、精确跳转、逐帧、0.25×–4× 变速保音调、A-B 循环。
- 记忆：每文件播放进度、音轨、字幕轨、倍速、音量/静音、窗口位置大小（多显示器防丢失）、最近播放（可清空、可删除单项）。
- 字幕：同名外挂自动发现（`.srt/.ass/.ssa/.vtt`、`.zh.srt`、`.zh-Hans.ass` 等语言后缀）、内封字幕、拖入加载、延迟校正、字号 / 颜色 / 描边 / 位置、字体回退、UTF-8 / UTF-16 / GB18030 / Big5 编码识别。
- 音频：音轨切换、音频延迟、输出设备选择（WASAPI）、音量统一（响度归一化）、夜间模式、均衡器预设、音频文件播放（mp3 / flac / m4a / ogg / wav 等）。
- 画面：旋转 90°、水平 / 垂直翻转、缩放、按比例居中裁剪（16:9 / 4:3 / 21:9 / 2.35:1 / 1:1，可一键取消）、画面比例（原始 / 16:9 / 4:3 / 2.35:1 / 1:1 / 填充裁边铺满）、反交错（YADIF）、亮度 / 对比度 / 饱和度 / 伽马、HDR 色调映射选项、HDR 直通开关、硬解自动 / 强制关闭。
- 截图：PNG / JPG，按 `影片名_YYYYMMDD-HHMMSS-mmm_时-分-秒.png` 命名，连拍不覆盖。
- 信息：播放信息面板实时显示实际解码方式（`d3d11va`/软件）、容器、编码、分辨率、像素格式、帧率、丢帧、音频输出等。
- 错误提示：损坏 / 零字节 / 假扩展名 / 不存在 / 无权限 / 文件被移除 / 非法 URL 等给出通俗中文说明与“打开日志”入口。
- 诊断：崩溃转储只写入本地 `F:\AuroraPlayerData\crash`（不上传）；上次运行若产生新转储会在启动时提示一次，“关于 → 导出诊断信息”可导出配置、转储清单、主日志与 mpv 日志（仅保存到用户选择的位置）。
- 设置：34 项、6 个分组、可搜索（中英文关键字）、每项带说明、原子写回 `config.json`、损坏自动备份回退默认、导出 / 导入 / 恢复默认。
- 体验：播放时阻止屏幕休眠（暂停/停止即释放）、控制条自动隐藏、F1 快捷键帮助、深浅主题、三种强调色、中英双语、减少动画、WCAG AA 对比度、点击区 ≥ 40px、最小窗口 960×600、125% / 150% DPI 适配。
- 媒体库：添加文件夹、扫描进度与取消、搜索、类型过滤、6 种排序、万条数据流畅（虚拟滚动 + 分块懒加载）、重扫清理已删除记录、双击播放。

**P1（已实现）**

- 媒体库全功能（见上）
- 均衡器预设 / 音量统一 / 夜间模式 / 色调映射选项 / 硬解开关
- 音频播放
- 播放列表中 M3U / M3U8 读取

**P1（未实现，已列入已知限制）**

- 缩略图进度条预览、画中画（PiP）、快捷键自定义、播放列表保存/编辑管理界面、SMB 直连与网络缓冲选项（当前仅 `http(s)` 直链，SMB 需系统已映射盘符）。

## 目录结构

```
F:\AuroraPlayer\
  src\main\        主进程：main.js（窗口/IPC/状态）、mpv.js（内核进程与 JSON IPC）、native.js（Win32 窗口定位）、
                   settings.js、library.js（node:sqlite）、playlist.js、subtitles.js、paths.js、logger.js
  src\preload.js   预加载桥（contextIsolation，仅暴露白名单 IPC）
  src\renderer\    界面：index.html、styles.css、app.js、i18n.js、icons.js
  assets\          应用图标（icon.ico / icon.png / icon-256.png，原创极光棱镜+播放核心）
  vendor\mpv\      mpv.exe（v0.42.0-269-gafd386480）、d3dcompiler_43.dll 及 mpv 安装脚本/手册
  legal\           第三方许可原文、THIRD_PARTY_NOTICES、PATENT_NOTICE、SBOM
  scripts\         make-icon.py、make-samples.js、make-bench.js（合成片源生成）、release.mjs（一条命令：语法→单测→可选 E2E→打包→SHA-256）
  tests\           cdp.js、unit.test.js、e2e.js、matrix.js、bench.js、shot.js
  .github\workflows\ci.yml   CI 配置（语法检查、单元测试、打包安装包）
  docs\            用户手册、架构说明、格式矩阵、测试报告、性能基准、已知限制、发布说明、SHA-256
  dist\            构建产物（安装包）
```

## 文档索引

| 文档 | 内容 |
| --- | --- |
| `docs\USER_GUIDE.md` | 用户手册：安装、界面、快捷键、字幕、音频、设置、数据位置、卸载、故障排查 |
| `docs\ARCHITECTURE.md` | 架构与关键设计决策（为什么是 Electron + 独立 mpv 窗口、透明孔洞定位、IPC 协议） |
| `docs\FORMAT_MATRIX.md` | 格式支持矩阵（27 个合成样本实测，区分“支持 / 有限支持 / 不支持 / 未验证”） |
| `docs\PERFORMANCE.md` | 性能基准方法与实测数字（4K60 硬解长稳、冷启动、首帧、跳转、CPU） |
| `docs\TEST_REPORT.md` | 测试报告：单元 12 项、端到端 57 项、格式矩阵、打包安装（含升级 / 中文空格路径 / 卸载 / 重装）验收、依赖漏洞审计，逐项 PASS / FAIL / NOT VERIFIED 与证据路径 |
| `docs\KNOWN_LIMITS.md` | 已知限制、未验证项与原因 |
| `docs\RELEASE_NOTES.md` | 发布说明 |
| `docs\SBOM.md` / `legal\sbom.cdx.json` | 软件物料清单 |
| `docs\SHA256SUMS.txt` | 交付物 SHA-256 校验值 |

## 测试

```powershell
cd F:\AuroraPlayer
npm test                                    # 单元测试 12 项
$env:ELECTRON_RUN_AS_NODE=$null; .\node_modules\electron\dist\electron.exe . --remote-debugging-port=9223   # 另开窗口运行
node tests\e2e.js                           # 端到端 57 项（驱动真实运行实例）
node tests\bench.js                         # 性能基准（默认每项 600s）
npm run release -- --no-e2e                 # 一条命令：语法检查→单测→打包→输出 SHA-256（去掉 --no-e2e 则先跑 E2E）
```

> 本机 shell 若预置了 `ELECTRON_RUN_AS_NODE=1`，启动 Electron 前需先清除该变量。
> 打包时可设 `ELECTRON_BUILDER_BINARIES_MIRROR=https://registry.npmmirror.com/-/binary/electron-builder-binaries/` 以在无法直连 GitHub 的网络中下载 NSIS 工具链。
> CI 配置见 `.github\workflows\ci.yml`（依赖安装 → 下载并校验 mpv 运行时 → 语法检查 → 单元测试 → 打包 NSIS 安装包 → 校验产物哈希并上传 artifact）。**已在真实 GitHub Actions 实跑通过**：<https://github.com/fanhongming168/aurora-player>（托管 `windows-latest` runner，2026-12-26，run 51947428601；`--publish never` 避免 electron-builder 26 在 CI 中隐式发布），详见 `docs\TEST_REPORT.md` §6.8。

## 安全与隐私

- 默认不发起任何网络请求；仅当用户主动输入 `http(s)` 地址或点击关于对话框中的链接时才访问网络。
- 不执行文件名、字幕、播放列表、媒体元数据中的任何指令；参数一律以数组形式传给 mpv IPC，不经过 shell。
- 渲染进程开启 `contextIsolation`、关闭 `nodeIntegration`，只通过 `preload.js` 白名单调用主进程能力；CSP 仅允许本地资源。
- 仅写入安装目录、`F:\AuroraPlayerData` 与用户主动选择的截图目录；文件关联仅写 `HKCU`，卸载时清理；不删除用户媒体文件。
- 崩溃日志与配置损坏回退见 `docs\KNOWN_LIMITS.md` 与 `docs\ARCHITECTURE.md`。
