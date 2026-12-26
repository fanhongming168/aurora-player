# 编解码器专利与合规说明（PATENT NOTICE）

本说明不构成法律意见，仅为风险提示，帮助用户与分发者了解 Aurora Player 所依赖的编解码技术可能涉及的专利情况。

## 1. 可能涉及专利的技术

| 技术 | 在 Aurora Player 中的用途 | 常见专利池/权利人（示例，非穷尽） |
| --- | --- | --- |
| HEVC / H.265（含 Main10、HDR10、HLG） | 由 mpv/FFmpeg 解码 HEVC 视频，含 10bit 硬解/软解 | Access Advance（HEVC Advance）、Via LA（原 MPEG LA HEVC 池）、MPEG LA 历史池、各码流实现方 |
| H.264 / AVC | 解码 H.264 视频 | Via LA（AVC 池）等 |
| AAC | 解码 AAC 音频（LC、HE-AAC 等） | Via LA（AAC 池）等 |
| AV1 | 解码 AV1 视频（AOMedia 免专利费政策，但个别第三方仍可能主张专利） | AOMedia 成员免版税授权；第三方主张风险需自行评估 |
| MP3 | 解码 MP3 音频（相关核心专利多数已过期，视地区而定） | 历史权利人（Fraunhofer 等） |
| VP9 / MPEG-2 / MPEG-4 Part 2 / MJPEG / WMV 等 | 解码对应格式 | 部分地区的历史专利或权利人 |

## 2. 本软件的立场

1. Aurora Player **不包含、不授予**任何上述编解码器的专利许可。视频/音频的解码由随附的 mpv（内含 FFmpeg）完成。
2. 本软件为本地播放器，默认不联网、不提供任何受保护内容的下载、解密或绕过 DRM 的功能。
3. 个人在本地播放自己拍摄或合法获得的内容，通常属于专利权的私人使用例外或权利人已获许可的场景（例如购买的操作系统/显卡/相机已包含相应许可）；具体是否适用取决于所在国家/地区法律。
4. 若将本软件用于**商业分发、预装、销售或面向公众提供服务**，分发者应自行评估并取得 HEVC/AAC/H.264 等专利池的必要许可。部分专利池对“仅解码”的终端产品收取许可费或设有最低门槛。
5. 本声明不是对任何专利有效性的判断，也不是对是否构成侵权的结论。

## 3. 与许可证（版权）的区别

- mpv 的 **GPL-2.0-or-later**、FFmpeg/libplacebo 的 **LGPL/GPL**、libass 的 **ISC**、Electron/koffi 的 **MIT** 属于**版权许可**，约束的是代码的复制、修改与分发方式，已在 `THIRD_PARTY_NOTICES.md` 与同目录许可证原文中说明。
- **专利**是独立于版权的权利。即便完全遵守 GPL/LGPL，也不代表自动获得 HEVC/AAC 等编解码专利的授权。

## 4. 与 DRM 内容的关系

Aurora Player 不含 Widevine、PlayReady、FairPlay 等 DRM 模块，无法播放受 DRM 保护的流媒体内容；这不属于本软件的缺陷，而是合规设计。请勿使用本软件播放未经授权的内容。

## 5. 联系方式

如需开源合规相关澄清，请通过项目仓库 Issue 联系 Aurora Player Project（非法律咨询）。
