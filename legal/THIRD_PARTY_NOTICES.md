# Aurora Player 第三方组件与许可声明（THIRD_PARTY_NOTICES）

版本：Aurora Player 1.0.0（Windows x64）
本文件随安装包一同分发（安装目录 `resources\legal\`），并在“关于”对话框与帮助菜单中提供查阅入口。

Aurora Player 自身的界面、业务代码与文档由 Aurora Player Project 编写。播放内核使用未经修改的第三方可执行文件
`mpv.exe`，界面运行时使用 Electron。下列组件以各自许可证分发，其许可证原文或获取方式见本目录各文件及链接。

## 1. 组件清单

| 组件 | 版本（实测/锁定） | 许可证 | 在 Aurora Player 中的形态 | 是否修改 |
| --- | --- | --- | --- | --- |
| mpv | v0.42.0-269-gafd386480（2026-12-10 构建） | GPL-2.0-or-later（部分组件 LGPL-2.1-or-later） | 独立进程 `resources\mpv\mpv.exe`，经命名管道 JSON IPC 控制 | 否 |
| FFmpeg（libavcodec / libavformat / libavfilter / libavutil / libswscale / libswresample 等） | N-129782-ga08586ab6（libavcodec 63.30.100 等） | LGPL-2.1-or-later 或 GPL-2.0-or-later（取决于该构建启用的可选组件；随 mpv 二进制一并分发） | 静态链接在 `mpv.exe` 内 | 否 |
| libplacebo | v7.414.0（v7.387.0-254-gbd81996） | LGPL-2.1-or-later | 静态链接在 `mpv.exe` 内（gpu-next 渲染、色调映射） | 否 |
| libass | 随 mpv 构建内置（具体版本号未在二进制中单独暴露；许可为 ISC） | ISC（International Software License） | 静态链接在 `mpv.exe` 内（字幕排版渲染） | 否 |
| 其他 mpv 内置依赖（libplacebo 之外的 shader 钩子、fontconfig、fribidi、harfbuzz、libarchive、libbluray、libdvdread、libjpeg、libpng、libwebp、luajit、spirv-cross、vulkan-loader 等，按 mpv 官方 Windows 构建实际启用项为准） | 随 mpv 构建内置 | 各自开源许可证（LGPL / MIT / BSD / ISC / Zlib 等） | 静态链接或随附于 mpv 发行目录 | 否 |
| Electron | 35.7.5（Chromium 134.0.6998.205，Node.js 22.16.0） | MIT（Electron 自身）；Chromium 及其中第三方组件为其各自许可证（BSD 风格等） | 应用运行时 `Aurora Player.exe` 及安装根目录下的 Electron 发行文件 | 否 |
| koffi | 3.5.1 | MIT | 仅用于调用 Windows `user32.dll`（窗口定位），位于 `app.asar.unpacked` | 否 |
| d3dcompiler_43.dll | DirectX SDK 运行时分发文件（随 mpv Windows 构建提供） | Microsoft 可再分发运行时（DirectX End-User Runtime） | `resources\mpv\d3dcompiler_43.dll`，供 mpv 的 D3D11 着色器编译 | 否 |

说明：
- 表中版本来自程序实测输出（`mpv --version`、`process.versions`、`npm ls`）与 `package-lock.json` 锁定版本。
- mpv 的 `vendor\mpv\doc\manual.pdf` 为 mpv 官方手册，随 mpv 发行目录原样附带。

## 2. 许可证原文（本目录）

| 文件 | 对应许可证 |
| --- | --- |
| `GPL-2.0.txt` | GNU General Public License, Version 2, June 1991（mpv、GPL 模式下的 FFmpeg） |
| `LGPL-2.1.txt` | GNU Lesser General Public License, Version 2.1, February 1999（libplacebo、LGPL 模式下的 FFmpeg 等） |
| `koffi-LICENSE.txt` | MIT License（koffi，Copyright (C) 2026 Niels Martignène） |
| `Electron-LICENSE.txt` | MIT License（Electron，Copyright (c) Electron contributors；Copyright (c) 2013-2020 GitHub Inc.） |

Electron 发行包自带的 `LICENSE` 与 `LICENSES.chromium.html`（Chromium 及其第三方组件许可证汇编，约 12 MB）
随 Electron 发行文件位于安装根目录（与 `Aurora Player.exe` 同级），本目录不再重复副本。

## 3. 源代码获取（GPL / LGPL 合规说明）

Aurora Player 分发的是未经修改的 mpv 可执行文件，未与 Aurora Player 自有代码静态或动态链接为单一程序；
Aurora Player 通过 mpv 官方提供的 JSON IPC（命名管道）以独立进程方式调用，按 GPL 的“聚合（mere aggregation）”处理。
依据 GPL-2.0 与 LGPL-2.1 第 6 条，随附相应的源代码获取方式：

- mpv：上游仓库 https://github.com/mpv-player/mpv ，对应提交 `afd386480`（`git clone` 后 `git checkout afd386480` 即可获得对应源码）。本软件随附的 `mpv.exe` 为第三方预编译的 Windows x64 构建（版本串 `v0.42.0-269-gafd386480`，构建日期 2026-12-10；`mpv.log` 首行显示其构建前缀为 `/__w/mpv-winbuild-cmake/mpv-winbuild-cmake/build_x86_64/...`，即由 mpv-winbuild-cmake 项目（https://github.com/shinchiro/mpv-winbuild-cmake ，GitHub Actions 工作流）基于 mpv 提交 `afd386480` 构建；目录内 `installer/`、`updater.bat` 为该 Windows 构建的安装/更新脚本）。使用该项目的构建配方在相同提交与依赖版本下可重建功能等价的二进制。
- FFmpeg：上游仓库 https://git.ffmpeg.org/ffmpeg.git 或 https://github.com/FFmpeg/FFmpeg ，对应版本串 `N-129782-ga08586ab6`（提交 `a08586ab6`）。
- libplacebo：https://code.videolan.org/videolan/libplacebo ，对应版本 `v7.414.0` / 提交 `bd81996`。
- libass：https://github.com/libass/libass ，随该 mpv 构建内置，具体提交未在二进制中暴露，可在 mpv 构建的 `version.sh`（或构建日志）中查到；许可证为 ISC。
- Electron：https://github.com/electron/electron/releases/tag/v35.7.5 。
- koffi：https://github.com/Koromix/koffi （npm 包内附完整源码与 `LICENSE.txt`）。

书面要约：Aurora Player Project 承诺自本版本分发之日起至少三年内，任何第三方可就上述 GPL/LGPL 组件
提出书面请求，获取对应版本的完整源代码副本（仅收取不超过物理分发成本的费用）。在无法联网的环境中，
上述上游仓库地址即为权威来源；本安装包未修改上述任何组件，因此上游对应提交的源码与二进制所含源码一致。
由于本次交付环境无法访问外网，未随安装包附带 mpv 的完整源码压缩包，这一点在《已知限制》中如实列出。

## 4. 专利与编解码器说明

见同目录 `PATENT_NOTICE.md`。HEVC/H.265、AV1（部分专利池）、AAC 等编解码器的使用可能涉及第三方专利许可，
本软件不包含任何专利授权，请在使用与分发前自行评估。

## 5. 商标

“Aurora Player / 极光播放器”为本项目名称。文中提及的其他名称仅用于说明兼容性，商标归各自权利人所有。
