'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

/**
 * 设置项定义（单一事实来源）：类型、默认值、范围与双语说明。
 * 说明：仅暴露已实际实现的选项，不放置占位开关。
 */
const GROUPS = [
  { id: 'playback', zh: '播放', en: 'Playback' },
  { id: 'video', zh: '画面与解码', en: 'Video & decoding' },
  { id: 'audio', zh: '音频', en: 'Audio' },
  { id: 'subtitles', zh: '字幕', en: 'Subtitles' },
  { id: 'screenshot', zh: '截图', en: 'Screenshots' },
  { id: 'interface', zh: '界面与语言', en: 'Interface & language' }
];
function buildSchema() {
  const B = (key, group, zh, en, descZh, descEn, def) => ({ key, group, type: 'bool', zh, en, descZh, descEn, default: def });
  const N = (key, group, zh, en, descZh, descEn, def, min, max, step, unit) => ({ key, group, type: 'number', zh, en, descZh, descEn, default: def, min, max, step, unit });
  const S = (key, group, zh, en, descZh, descEn, def, options) => ({ key, group, type: 'select', zh, en, descZh, descEn, default: def, options });
  const T = (key, group, zh, en, descZh, descEn, def, kind) => ({ key, group, type: 'text', zh, en, descZh, descEn, default: def, kind: kind || 'text' });

  return [
    // 播放
    B('resumeOnOpen', 'playback', '打开文件时恢复上次进度', 'Resume last position', '上次播放超过 5 秒且未接近结尾时，自动跳转到上次位置继续播放。', 'When a file was left after 5 seconds and not near the end, jump back to that position.', true),
    B('autoPlayNext', 'playback', '播完自动播放下一项', 'Play next automatically', '当前文件播放结束后自动切换到队列下一项；关闭后停留在结束画面。', 'Advance to the next queue item when playback ends.', true),
    S('repeatMode', 'playback', '重复模式', 'Repeat mode', '关闭 / 列表循环 / 单曲循环。队列只有一个文件时单曲循环等同于重复播放。', 'Off / repeat all / repeat one.', 'off', [
      { value: 'off', zh: '关闭', en: 'Off' }, { value: 'all', zh: '列表循环', en: 'Repeat all' }, { value: 'one', zh: '单曲循环', en: 'Repeat one' }]),
    N('seekStepSec', 'playback', '快进/快退步长（秒）', 'Seek step (seconds)', '方向键与“快退/快进”按钮每次跳转的秒数。', 'Seconds skipped by the arrow keys and seek buttons.', 10, 1, 120, 1, 's'),
    N('defaultVolume', 'playback', '启动音量（%）', 'Startup volume (%)', '每次启动时使用的音量，0–100。', 'Volume used when the application starts.', 80, 0, 100, 1, '%'),
    S('clickAction', 'playback', '单击画面动作', 'Single-click on video', '单击视频画面时执行的动作；双击始终切换全屏。', 'Action on single click; double click always toggles fullscreen.', 'toggle-pause', [
      { value: 'toggle-pause', zh: '播放/暂停', en: 'Play / pause' }, { value: 'none', zh: '无动作', en: 'Nothing' }, { value: 'fullscreen', zh: '切换全屏', en: 'Toggle fullscreen' }]),
    B('keepAwake', 'playback', '播放时阻止屏幕休眠', 'Prevent sleep while playing', '仅在正在播放时请求系统保持亮屏；暂停或退出立即释放，不修改电源计划。', 'Requests display-sleep inhibition only while playing; released on pause or exit.', true),

    // 画面
    S('hwdec', 'video', '硬件解码', 'Hardware decoding', '自动（安全）优先使用 D3D11VA 等硬解并在失败时回退软解；关闭则强制软件解码。切换后对下一次打开的文件生效。', 'Auto (safe) prefers D3D11VA and falls back to software; Off forces software. Applied to the next file.', 'auto-safe', [
      { value: 'auto-safe', zh: '自动（安全）', en: 'Auto (safe)' }, { value: 'auto-copy', zh: '自动并复制回内存', en: 'Auto (copy-back)' }, { value: 'none', zh: '关闭（软件解码）', en: 'Off (software)' }]),
    S('toneMapping', 'video', 'HDR 色调映射', 'HDR tone mapping', '在 SDR 屏幕上播放 HDR 内容时使用的映射算法；自动由 libplacebo 选择。', 'Algorithm used when mapping HDR to SDR; Auto lets libplacebo decide.', 'auto', [
      { value: 'auto', zh: '自动', en: 'Auto' }, { value: 'spline', zh: 'Spline', en: 'Spline' }, { value: 'hable', zh: 'Hable', en: 'Hable' }, { value: 'bt.2390', zh: 'BT.2390', en: 'BT.2390' }, { value: 'mobius', zh: 'Mobius', en: 'Mobius' }, { value: 'reinhard', zh: 'Reinhard', en: 'Reinhard' }, { value: 'clip', zh: 'Clip', en: 'Clip' }]),
    B('hdrPassthrough', 'video', 'HDR 直通（系统支持时）', 'HDR passthrough (if supported)', '在支持 HDR 的显示器和系统上请求输出 HDR 信号，交给显示器做色调映射。', 'Request HDR output on HDR-capable displays and let the display tone-map.', false),
    B('deinterlace', 'video', '反交错', 'Deinterlace', '对隔行扫描片源启用 YADIF 反交错；逐行片源可保持关闭。', 'Enable YADIF deinterlacing for interlaced content.', false),
    N('brightness', 'video', '亮度', 'Brightness', '画面亮度调整，-100 到 100，0 为原始。', 'Picture brightness, -100 to 100, 0 is neutral.', 0, -100, 100, 1, ''),
    N('contrast', 'video', '对比度', 'Contrast', '画面对比度调整，-100 到 100，0 为原始。', 'Picture contrast, -100 to 100, 0 is neutral.', 0, -100, 100, 1, ''),
    N('saturation', 'video', '饱和度', 'Saturation', '画面饱和度调整，-100 到 100，0 为原始。', 'Picture saturation, -100 to 100, 0 is neutral.', 0, -100, 100, 1, ''),
    N('gamma', 'video', '伽马', 'Gamma', '画面伽马调整，-100 到 100，0 为原始。', 'Picture gamma, -100 to 100, 0 is neutral.', 0, -100, 100, 1, ''),

    // 音频
    B('volumeNormalize', 'audio', '音量统一（响度归一化）', 'Volume normalization', '使用动态音频标准化（dynaudnorm）减小不同片源之间的响度差。', 'Dynamic audio normalisation (dynaudnorm) to reduce loudness gaps between files.', false),
    B('nightMode', 'audio', '夜间模式（动态压缩）', 'Night mode (compression)', '使用动态范围压缩压低突发大音量，适合夜间小音量观看。', 'Dynamic range compression for quieter night listening.', false),
    S('eqPreset', 'audio', '均衡器预设', 'Equalizer preset', '基于 5 段 FIR 均衡器（firequalizer）的简单预设，关闭时不处理。', 'Simple 5-band FIR equalizer presets; Off bypasses processing.', 'off', [
      { value: 'off', zh: '关闭', en: 'Off' }, { value: 'pop', zh: '流行', en: 'Pop' }, { value: 'rock', zh: '摇滚', en: 'Rock' }, { value: 'vocal', zh: '人声', en: 'Vocal' }, { value: 'bass', zh: '低音增强', en: 'Bass boost' }]),
    N('audioDelayMs', 'audio', '音频延迟（毫秒）', 'Audio delay (ms)', '正值让声音推后、负值让声音提前，用于修正音画不同步。', 'Positive delays audio, negative advances it.', 0, -5000, 5000, 10, 'ms'),
    T('audioDevice', 'audio', '音频输出设备', 'Audio output device', 'mpv/WASAPI 输出设备 ID；“auto”为系统默认设备，可在播放时随时切换。', 'mpv/WASAPI device id; "auto" follows the system default.', 'auto', 'readonly'),

    // 字幕
    B('autoLoadSidecar', 'subtitles', '自动加载同名外挂字幕', 'Auto-load sidecar subtitles', '打开视频时自动匹配同目录下的同名或“影片名.语言.srt/ass/vtt”等外挂字幕。', 'Automatically load same-name or "movie.lang.srt/ass/vtt" subtitles next to the video.', true),
    N('subFontSize', 'subtitles', '字幕字号', 'Subtitle font size', 'libass 渲染字号（0 为 mpv 默认 55）。对 SRT/ASS 均生效（ASS 可选择样式）。', 'libass font size (0 = mpv default 55).', 52, 0, 120, 1, 'px'),
    S('subColor', 'subtitles', '字幕颜色', 'Subtitle colour', '普通字幕文字颜色。', 'Primary subtitle text colour.', '#ffffff', [
      { value: '#ffffff', zh: '白色', en: 'White' }, { value: '#ffe27a', zh: '暖黄', en: 'Warm yellow' }, { value: '#7dd3fc', zh: '冰蓝', en: 'Ice blue' }, { value: '#a7f3d0', zh: '薄荷绿', en: 'Mint' }]),
    N('subBorderSize', 'subtitles', '描边宽度', 'Outline size', '字幕描边宽度，提升亮背景可读性。', 'Subtitle outline thickness for readability.', 2.5, 0, 8, 0.5, 'px'),
    S('subPosition', 'subtitles', '字幕位置', 'Subtitle position', '字幕距离画面底部的对齐位置，0 为较高、100 为贴底。', 'Vertical subtitle position, 0 (higher) to 100 (bottom).', '100', [
      { value: '92', zh: '略高', en: 'Higher' }, { value: '100', zh: '底部', en: 'Bottom' }, { value: '85', zh: '高', en: 'High' }]),
    N('subDelayMs', 'subtitles', '字幕延迟（毫秒）', 'Subtitle delay (ms)', '正值让字幕推迟、负值让字幕提前。', 'Positive delays subtitles, negative advances them.', 0, -60000, 60000, 100, 'ms'),

    // 截图
    T('screenshotDir', 'screenshot', '截图保存目录', 'Screenshot folder', '截图默认保存到该目录，文件名包含影片名、日期时间和播放时间码，不覆盖已有文件。', 'Screenshots are saved here with movie name, timestamp and timecode; existing files are never overwritten.', '', 'folder'),
    S('screenshotFormat', 'screenshot', '截图格式', 'Screenshot format', 'PNG 无损或 JPEG 高质量。', 'Lossless PNG or high-quality JPEG.', 'png', [
      { value: 'png', zh: 'PNG（无损）', en: 'PNG (lossless)' }, { value: 'jpg', zh: 'JPEG（高质量）', en: 'JPEG (high quality)' }]),

    // 界面
    S('theme', 'interface', '外观主题', 'Theme', '深色（默认，适合观影）或浅色。', 'Dark (default) or light.', 'dark', [
      { value: 'dark', zh: '深空黑（默认）', en: 'Deep space (dark)' }, { value: 'light', zh: '极昼白', en: 'Daylight (light)' }]),
    S('accent', 'interface', '强调色', 'Accent colour', '界面强调色与高亮光效。', 'Accent colour used for highlights and glows.', 'cyan', [
      { value: 'cyan', zh: '极光青 #22D3EE', en: 'Aurora cyan #22D3EE' }, { value: 'violet', zh: '星云紫 #8B5CF6', en: 'Nebula violet #8B5CF6' }, { value: 'amber', zh: '日冕橙 #F59E0B', en: 'Corona amber #F59E0B' }]),
    S('language', 'interface', '界面语言', 'Language', '简体中文或 English，即时生效。', 'Simplified Chinese or English, applied immediately.', 'zh', [
      { value: 'zh', zh: '简体中文', en: '简体中文' }, { value: 'en', zh: 'English', en: 'English' }]),
    B('reduceMotion', 'interface', '减少动画', 'Reduce motion', '关闭面板过渡与淡入淡出动画（系统“减少动画”设置也会被遵循）。', 'Disable transitions and fades (also follows the Windows animation setting).', false),
    B('rememberBounds', 'interface', '记住窗口位置与大小', 'Remember window bounds', '退出时保存窗口位置、大小与最大化状态，多显示器变化后自动回到可见屏幕内。', 'Save position, size and maximised state; restored onto a visible display.', true),
    B('alwaysOnTop', 'interface', '窗口置顶', 'Always on top', '让播放器窗口保持在其他窗口之上。', 'Keep the player window above other windows.', false)
  ];
}

class Settings {
  constructor(file) {
    this.file = file;
    this.schema = buildSchema();
    this.map = new Map(this.schema.map(d => [d.key, d]));
    this.values = {};
    this.corruptBackup = null;
    this.dirty = false;
    this.timer = null;
  }

  defaults() {
    const o = {};
    for (const d of this.schema) o[d.key] = d.key === 'screenshotDir' ? paths.screenshotsDir() : d.default;
    return o;
  }

  coerce(def, v) {
    if (def.type === 'bool') return !!v;
    if (def.type === 'number') {
      let n = Number(v);
      if (!Number.isFinite(n)) n = def.default;
      n = Math.min(def.max, Math.max(def.min, n));
      return n;
    }
    if (def.type === 'select') return def.options.some(o => String(o.value) === String(v)) ? String(v) : def.default;
    if (def.type === 'text') return v == null ? def.default : String(v).slice(0, 1000);
    return v;
  }

  load() {
    const defs = this.defaults();
    let raw = null;
    try {
      if (fs.existsSync(this.file)) raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      // 配置损坏：备份损坏文件并回退默认值，不阻止启动
      try {
        const backup = this.file + '.corrupt-' + Date.now() + '.bak';
        fs.copyFileSync(this.file, backup);
        this.corruptBackup = backup;
      } catch {}
      raw = null;
    }
    const merged = Object.assign({}, defs);
    if (raw && typeof raw === 'object') {
      const src = raw.settings && typeof raw.settings === 'object' ? raw.settings : raw;
      for (const def of this.schema) if (Object.prototype.hasOwnProperty.call(src, def.key)) merged[def.key] = this.coerce(def, src[def.key]);
    }
    this.values = merged;
    return this.values;
  }

  validate(key, value) {
    const def = this.map.get(key);
    if (!def) throw new Error('未知设置项：' + key);
    if (def.key === 'audioDevice' && String(value) !== 'auto' && !/^[A-Za-z0-9_.:\-]{1,200}$/.test(String(value))) throw new Error('音频设备 ID 无效');
    return this.coerce(def, value);
  }

  get(key) { return this.values[key]; }
  all() { return Object.assign({}, this.values); }

  set(key, value) {
    const v = this.validate(key, value);
    this.values[key] = v;
    this.scheduleSave();
    return v;
  }

  setMany(patch) {
    const out = {};
    for (const [k, v] of Object.entries(patch || {})) { const nv = this.validate(k, v); this.values[k] = nv; out[k] = nv; }
    this.scheduleSave();
    return out;
  }

  scheduleSave() {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.saveNow(); }, 150);
  }

  saveNow() {
    if (!this.dirty) return;
    try {
      const payload = { version: 1, savedAt: new Date().toISOString(), settings: this.values };
      const tmp = this.file + '.tmp';
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, this.file);
      this.dirty = false;
    } catch {}
  }

  reset() {
    this.values = this.defaults();
    this.scheduleSave();
    return this.all();
  }

  exportTo(file) {
    const payload = { app: 'Aurora Player', version: 1, exportedAt: new Date().toISOString(), settings: this.values };
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch {}
    fs.writeFileSync(file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    return file;
  }

  importFrom(file) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const src = raw && raw.settings && typeof raw.settings === 'object' ? raw.settings : raw;
    if (!src || typeof src !== 'object') throw new Error('设置文件格式无效');
    const next = this.defaults();
    let applied = 0;
    for (const def of this.schema) {
      if (Object.prototype.hasOwnProperty.call(src, def.key)) { next[def.key] = this.coerce(def, src[def.key]); applied++; }
    }
    this.values = next;
    this.scheduleSave();
    return { applied };
  }
}

module.exports = { Settings, buildSchema, GROUPS };
