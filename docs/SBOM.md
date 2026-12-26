# 软件物料清单（SBOM）

机器可读版本：`legal\sbom.cdx.json`（CycloneDX 1.5 风格）。本文件为对照说明。

## 随安装包分发的组件

| 组件 | 版本 | 许可证 | 位置 | SHA-256（随附文件） | 上游 |
| --- | --- | --- | --- | --- | --- |
| Aurora Player（自有代码） | 1.0.0 | MIT | `resources\app.asar` | 见 `SHA256SUMS.txt`（安装包） | 本交付物 |
| Electron | 35.7.5（Chromium 134.0.6998.205 / Node 22.16.0） | MIT；Chromium 及第三方见 `LICENSES.chromium.html` | 安装根目录 | — | https://github.com/electron/electron/releases/tag/v35.7.5 |
| koffi | 3.5.1 | MIT | `resources\app.asar.unpacked\node_modules\koffi` | 由 `app.asar.unpacked` 原样携带 | https://github.com/Koromix/koffi |
| mpv | v0.42.0-269-gafd386480（built 2026-12-10） | GPL-2.0-or-later | `resources\mpv\mpv.exe` | `96339a3869bdbaeb4dde87bd38bada73dfdd7ac36a9b8b3139a27d947e5dc1f0` | https://github.com/mpv-player/mpv （提交 afd386480） |
| FFmpeg（libavcodec 63.30.100、libavformat 63.21.102、libavfilter 12.12.101、libavutil 61.21.102、libswscale 10.6.100、libswresample 7.7.100） | N-129782-ga08586ab6 | LGPL-2.1-or-later / GPL-2.0-or-later（取决于构建选项） | 静态链接于 mpv.exe | 同上（整体哈希） | https://github.com/FFmpeg/FFmpeg |
| libplacebo | v7.414.0（v7.387.0-254-gbd81996） | LGPL-2.1-or-later | 静态链接于 mpv.exe | 同上 | https://code.videolan.org/videolan/libplacebo |
| libass | 随 mpv 构建内置 | ISC | 静态链接于 mpv.exe | 同上 | https://github.com/libass/libass |
| d3dcompiler_43.dll | DirectX SDK 运行时（随 mpv 构建提供） | Microsoft DirectX 运行时可再分发条款 | `resources\mpv\d3dcompiler_43.dll` | `4b074a3976399dc735484f5d43d04b519b7bdee8ac719d9ab8ed6bd4e6be0345` | 随 mpv Windows 发行包 |
| 许可与声明文件 | 1.0.0 | — | `resources\legal\` | 见安装包哈希 | 本交付物 |

## 构建期工具（不随安装包分发）

| 工具 | 版本 | 许可证 | 用途 |
| --- | --- | --- | --- |
| electron-builder / app-builder-lib | 26.18.0 | MIT | 生成 NSIS 安装包 |
| Node.js | 22.x（开发机） | MIT | 运行测试脚本与构建 |
| FFmpeg（`F:\AuroraCache\ffmpeg\ffmpeg.exe`） | 独立构建 | GPL/LGPL | 仅用于生成合成测试片源与基准片源，不随安装包分发 |
| Python + Pillow | 本机版本 | PSF / HPND | 生成原创应用图标（`scripts/make-icon.py`），产物 `assets\icon.ico` 随应用分发 |

## 传递依赖说明

- Electron 内含 Chromium、Node.js、V8、ICU、ffmpeg（Chromium 版，仅用于 `<video>`/媒体解码，本应用界面不播放视频，实际播放由 mpv 完成）、Skia、ANGLE 等，其许可证汇编由 Electron 官方随 `LICENSES.chromium.html` 提供，位于安装根目录。
- koffi 为预编译原生模块（`koffi.node`），其自身无第三方运行时依赖。
- 自有代码无除 `koffi` 之外的运行时 npm 依赖（`package.json` 的 `dependencies` 仅 `koffi`）。

## 许可合规要点

1. mpv（GPL-2.0-or-later）以独立进程、未经修改的二进制形式分发，Aurora Player 通过官方 JSON IPC 调用，属于聚合；许可证原文见 `legal\GPL-2.0.txt`，源码获取方式见 `legal\THIRD_PARTY_NOTICES.md` 第 3 节。
2. libplacebo 与（LGPL 模式下的）FFmpeg 适用 LGPL-2.1-or-later，原文见 `legal\LGPL-2.1.txt`；它们静态链接在 mpv.exe 内，由 mpv 上游构建负责合规，本项目原样分发。
3. koffi、Electron 为 MIT，原文见 `legal\koffi-LICENSE.txt`、`legal\Electron-LICENSE.txt`。
4. HEVC/AAC 等编解码专利独立于版权许可，见 `legal\PATENT_NOTICE.md`。

## 4. 依赖漏洞审计（2026-12-26）

命令：`npm audit --registry=https://registry.npmjs.org --json`（本机默认 npmmirror 源不实现 audit 接口，返回 404 NOT_IMPLEMENTED；改用官方源，可访问）。

| 范围 | 包数 | critical | high | moderate | low | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| 生产依赖（`--omit=dev`） | 2（`koffi@3.5.1` 及其自身） | 0 | 0 | 0 | 0 | 运行期唯一进入安装包的 npm 依赖 |
| 全部（含开发/构建期） | 341 | 0 | 3 | 7 | 0 | 集中在 `electron@35.7.5` 与 `electron-builder@26.18.0` 工具链 |

- high（3）：`electron@35.7.5`（上游安全公告）、`extract-zip`（符号链接路径穿越，经 electron-builder 引入，仅构建期解压官方 Electron 包时使用）、`tar`（解包类，经 electron-builder 引入，仅构建期使用）。
- moderate（7）：`electron-builder`、`app-builder-lib`、`dmg-builder`、`electron-builder-squirrel-windows`、`@electron/universal`、`minimatch`、`semver`（均为构建期工具链）。
- 修复路径：均需跨主版本升级（Electron 45.x 等；electron-builder 相关公告的自动建议为降级到 24.13.3，不采纳）。处理计划与缓解措施见 `docs\KNOWN_LIMITS.md` §2.1；原始审计 JSON 的关键字段摘录保存在 `docs\evidence\install-lifecycle-build3.json` 的 `audit` 字段。
- 结论：随安装包分发的运行期依赖无已知公告；构建期工具链风险已披露、且不参与最终用户运行路径，升级列入 1.1.0。
