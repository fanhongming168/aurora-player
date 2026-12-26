'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, screen, powerSaveBlocker, Menu, crashReporter } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const paths = require('./paths');
const logger = require('./logger');
const { Settings, GROUPS } = require('./settings');
const { Library, openLibrary, isMedia, normPath, titleOf } = require('./library');
const { MpvClient, WINDOW_TITLE } = require('./mpv');
const native = require('./native');
const { findSidecars, detectEncoding } = require('./subtitles');
const { parseM3U, expandPaths } = require('./playlist');

const APP_NAME = 'Aurora Player';
const APP_VERSION = app.getVersion ? '1.0.0' : '1.0.0';
const devIcon = path.join(__dirname, '..', '..', 'assets', 'icon.png');

paths.init({ isPackaged: app.isPackaged });
logger.init(paths.logFile());
for (const sub of ['electron-user-data', 'electron-cache', 'electron-temp']) fs.mkdirSync(path.join(paths.DATA_DIR, sub), { recursive: true });
app.setPath('userData', path.join(paths.DATA_DIR, 'electron-user-data'));
app.setPath('cache', path.join(paths.DATA_DIR, 'electron-cache'));
app.setPath('temp', path.join(paths.DATA_DIR, 'electron-temp'));
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling');
// 崩溃转储：仅写入本地数据目录 crash\，不上传任何服务器（uploadToServer:false）
const CRASH_DIR = path.join(paths.DATA_DIR, 'crash');
function crashDumpFiles() {
  // 递归列出 reports/（.dmp 转储）与 attachments/（崩溃时附加的日志等），忽略 Chromium 自身的 settings.dat 与点文件
  const out = [];
  const walk = (dir, rel) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      if (!rel && e.name.toLowerCase() === 'settings.dat') continue;
      const p = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(p, r);
      else { try { const st = fs.statSync(p); out.push({ name: r, size: st.size, mtime: st.mtimeMs }); } catch {} }
    }
  };
  walk(CRASH_DIR, '');
  return out.sort((a, b) => b.mtime - a.mtime);
}
// 返回“自上次提示后新增”的转储数量，并记录已提示清单，避免每次启动重复打扰
function takeNewCrashCount() {
  const mark = path.join(CRASH_DIR, '.noticed');
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(mark, 'utf8')); } catch {}
  if (!Array.isArray(seen)) seen = [];
  const files = crashDumpFiles();
  const fresh = files.filter((f) => !seen.includes(f.name)).length;
  try { fs.writeFileSync(mark, JSON.stringify(files.map((f) => f.name))); } catch {}
  return fresh;
}
try {
  fs.mkdirSync(CRASH_DIR, { recursive: true });
  app.setPath('crashDumps', CRASH_DIR);
  crashReporter.start({ productName: APP_NAME, companyName: 'Aurora Player Project', submitURL: '', uploadToServer: false, compress: false, extra: { version: '1.0.0', dataDir: paths.DATA_DIR } });
} catch (e) { logger.warn('初始化崩溃转储失败：' + (e && e.message)); }

let win = null;
let mpv = null;
let settings = null;
let library = null;
let mpvHwnd = 0;
let electronHwnd = 0;
let videoRect = { x: 0, y: 0, w: 640, h: 360 };
let videoScale = 1;
let lastLoaded = '';
let lastLoadedTitle = '';
let currentDuration = 0;
let currentTime = 0;
let missingHwndTries = 0;
let isFsMode = false;
let normalBoundsBeforeFs = null;
let eofHandled = false;
let pendingCliFiles = null;
let moveTimer = null;
let saveTimer = null;
let psbId = null;
let pendingResume = null;
let crashedOnce = false;
let quitting = false;
let stateTimer = null;
let foldersFile = '';
let windowStateFile = '';
let sessionFile = '';
let showRequested = false;

// ---------- 工具 ----------
const send = (channel, payload) => { try { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); } catch {} };
const LIB = {
  folders: () => { try { return JSON.parse(fs.readFileSync(foldersFile, 'utf8')); } catch { return []; } },
  save: (list) => { try { fs.writeFileSync(foldersFile, JSON.stringify([...new Set(list.map(normPath))], null, 2)); } catch {} }
};
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function safeScreenshotName() {
  let base = (lastLoadedTitle || 'frame').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim();
  base = base.replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 80) || 'frame';
  const d = new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
  const t = Math.max(0, Math.floor(currentTime || 0));
  const tc = `${p(Math.floor(t / 3600))}-${p(Math.floor((t % 3600) / 60))}-${p(t % 60)}`;
  return { base, stamp, tc };
}

// ---------- 设置 → mpv 属性 ----------
const EQ = {
  pop: 'entry(60,2);entry(230,1);entry(910,0);entry(3600,2);entry(14000,3)',
  rock: 'entry(60,4);entry(230,2);entry(910,-1);entry(3600,3);entry(14000,4)',
  vocal: 'entry(60,-2);entry(230,0);entry(910,3);entry(3600,3);entry(14000,1)',
  bass: 'entry(60,7);entry(230,4);entry(910,0);entry(3600,0);entry(14000,0)'
};
function afChain() {
  const filters = [];
  if (settings.get('volumeNormalize')) filters.push('dynaudnorm');
  if (settings.get('nightMode')) filters.push('acompressor=threshold=-18dB:ratio=4:makeup=2');
  const eq = settings.get('eqPreset');
  if (eq && EQ[eq]) filters.push(`lavfi=[firequalizer=gain_entry='${EQ[eq]}']`);
  return filters.join(',');
}
async function mpvSet(name, value) { try { if (mpv && mpv.connected) await mpv.setProp(name, value); } catch (e) { logger.warn(`mpv set ${name} 失败：${e.message}`); } }

async function applyRuntimeSettings() {
  if (!mpv || !mpv.connected) return;
  await mpvSet('hwdec', settings.get('hwdec'));
  await mpvSet('tone-mapping', settings.get('toneMapping'));
  await mpvSet('target-colorspace-hint', settings.get('hdrPassthrough') ? 'yes' : 'no');
  await mpvSet('brightness', settings.get('brightness'));
  await mpvSet('contrast', settings.get('contrast'));
  await mpvSet('saturation', settings.get('saturation'));
  await mpvSet('gamma', settings.get('gamma'));
  await mpvSet('sub-font-size', settings.get('subFontSize') || 55);
  await mpvSet('sub-color', settings.get('subColor'));
  await mpvSet('sub-border-size', settings.get('subBorderSize'));
  await mpvSet('sub-pos', Number(settings.get('subPosition')) || 100);
  await mpvSet('audio-delay', settings.get('audioDelayMs') / 1000);
  await mpvSet('sub-delay', settings.get('subDelayMs') / 1000);
  await mpvSet('audio-device', settings.get('audioDevice') || 'auto');
  await mpvSet('af', afChain());
  const hwdec = settings.get('hwdec');
  try { await mpv.command('vf', 'set', settings.get('deinterlace') ? 'yadif' : ''); } catch {}
}

function applySettingSideEffects(key, value) {
  if (!mpv || !mpv.connected) return;
  switch (key) {
    case 'hwdec': mpvSet('hwdec', value); break;
    case 'toneMapping': mpvSet('tone-mapping', value); break;
    case 'hdrPassthrough': mpvSet('target-colorspace-hint', value ? 'yes' : 'no'); break;
    case 'deinterlace': mpv.command('vf', 'set', value ? 'yadif' : '').catch(() => {}); break;
    case 'brightness': case 'contrast': case 'saturation': case 'gamma': mpvSet(key, value); break;
    case 'audioDelayMs': mpvSet('audio-delay', value / 1000); break;
    case 'subDelayMs': mpvSet('sub-delay', value / 1000); break;
    case 'subFontSize': mpvSet('sub-font-size', value || 55); break;
    case 'subColor': mpvSet('sub-color', value); break;
    case 'subBorderSize': mpvSet('sub-border-size', value); break;
    case 'subPosition': mpvSet('sub-pos', Number(value) || 100); break;
    case 'audioDevice': mpvSet('audio-device', value || 'auto'); break;
    case 'volumeNormalize': case 'nightMode': case 'eqPreset': mpvSet('af', afChain()); break;
    case 'alwaysOnTop': if (win) win.setAlwaysOnTop(!!value); break;
    default: break;
  }
}

// ---------- 视频窗口定位 ----------
function applyVideoRect(show = true) {
  if (!mpvHwnd || !electronHwnd || !native.isWindow(mpvHwnd)) return;
  const rc = native.getWindowRect(electronHwnd);
  if (!rc) return;
  const sf = videoScale || 1;
  const x = rc.left + videoRect.x * sf;
  const y = rc.top + videoRect.y * sf;
  const w = Math.max(1, videoRect.w * sf);
  const h = Math.max(1, videoRect.h * sf);
  const ok = native.placeBelow(mpvHwnd, electronHwnd, x, y, w, h, show);
  if (!ok) logger.warn('SetWindowPos 失败');
}

function attachMpvWindow() {
  if (mpvHwnd && native.isWindow(mpvHwnd)) return;
  const h = native.findWindow(WINDOW_TITLE);
  if (h) {
    mpvHwnd = h;
    native.makeToolWindow(h);
    applyVideoRect(true);
    logger.info(`已挂接 mpv 视频窗口 hwnd=${h}`);
  } else if (missingHwndTries++ < 60) {
    setTimeout(attachMpvWindow, 100);
  } else {
    logger.error('未找到 mpv 视频窗口');
    send('mpv:error', { message: '视频渲染窗口未能创建，请尝试重启播放器。' });
  }
}

// ---------- mpv ----------
async function startMpv() {
  mpv = new MpvClient({ mpvPath: paths.MPV_PATH, logFile: paths.mpvLogFile(), pipeName: `aurora-mpv-${process.pid}` });
  mpv.on('ready', async () => {
    logger.info('mpv IPC 已连接');
    missingHwndTries = 0;
    attachMpvWindow();
    await mpvSet('volume', settings.get('defaultVolume'));
    await applyRuntimeSettings();
    send('mpv:ready', {});
  });
  mpv.on('prop', (name, data) => {
    if (name === 'time-pos' && typeof data === 'number') currentTime = data;
    if (name === 'duration' && typeof data === 'number') currentDuration = data;
    if (name === 'path' && typeof data === 'string') lastLoaded = data;
    if (name === 'pause') { mpv._paused = !!data; updatePowerBlocker(); }
    if (name === 'eof-reached') {
      if (data === true && !eofHandled) { eofHandled = true; send('mpv:ended', { path: lastLoaded }); updatePowerBlocker(true); }
      else if (data === false) eofHandled = false;
    }
    if (name === 'time-pos' || name === 'demuxer-cache-time' || name === 'cache-buffering-state') {
      const now = Date.now();
      if (now - (mpv._lastTimeSent || 0) < 40) return;
      mpv._lastTimeSent = now;
    }
    send('mpv:prop', { name, data });
  });
  mpv.on('mpv:file-loaded', async () => {
    try {
      const info = await collectInfo();
      const p = info.path || lastLoaded;
      lastLoaded = p;
      lastLoadedTitle = info['media-title'] || (p ? titleOf(p) : '');
      currentDuration = Number(info.duration) || 0;
      library.recentAdd(p, lastLoadedTitle, currentDuration);
      library.updateMetaByPath(p, { duration: currentDuration, width: info.width, height: info.height });
      // 恢复播放状态（进度、音轨、字幕轨、倍速），逐项容错，任何一项失败都不影响起播
      pendingResume = null; eofHandled = false;
      const st = library.stateGet(p);
      if (st) {
        const trySet = async (k, v) => { try { await mpv.setProp(k, v); } catch (e) { logger.warn(`恢复 ${k} 失败：${e.message}`); } };
        if (settings.get('resumeOnOpen') && st.position > 5 && (!currentDuration || st.position < currentDuration - 8)) pendingResume = st.position;
        if (st.speed && Math.abs(st.speed - 1) > 0.01) await trySet('speed', st.speed);
        if (st.aid != null && st.aid > 0) await trySet('aid', st.aid);
        if (st.sid != null && st.sid > 0) await trySet('sid', st.sid);
        if (st.sub_delay) await trySet('sub-delay', st.sub_delay);
        if (st.audio_delay) await trySet('audio-delay', st.audio_delay);
        if (pendingResume != null) { try { await mpv.command('seek', Number(pendingResume), 'absolute+keyframes'); } catch (e) { logger.warn('恢复播放进度失败：' + e.message); pendingResume = null; } }
      }
      // 自动加载外挂字幕
      const sidecars = settings.get('autoLoadSidecar') && p && fs.existsSync(p) ? findSidecars(p) : [];
      let firstSubId = null;
      for (const sc of sidecars) {
        try {
          const added = await mpv.command('sub-add', sc.path, 'auto', sc.lang || sc.name);
          if (firstSubId == null && added != null && Number(added) > 0) firstSubId = Number(added);
        } catch (e) { logger.warn('加载外挂字幕失败：' + e.message); }
      }
      // 若当前没有选中任何字幕轨，自动选中优先级最高的外挂字幕（最先加入的轨道 id 最小）
      if (sidecars.length) {
        try {
          const cur = await mpv.getProp('sid');
          if (cur === false || cur === 'no' || cur === 0 || cur == null) {
            const tl = await mpv.getProp('track-list').catch(() => []);
            const ext = (tl || []).filter(t => t.type === 'sub' && t.external).sort((a, b) => a.id - b.id);
            if (ext.length) await mpvSet('sid', ext[0].id);
          }
        } catch {}
      }
      const info2 = sidecars.length ? await collectInfo() : info;
      send('mpv:loaded', { info: info2, sidecars: sidecars.map(s => ({ path: s.path, name: s.name, lang: s.lang, encoding: detectEncoding(s.path) })), resumedAt: pendingResume || 0 });
      updatePowerBlocker();
    } catch (e) { logger.error('file-loaded 处理失败：' + e.message); }
  });
  mpv.on('mpv:end-file', (msg) => {
    if (msg.reason === 'error') {
      logger.warn(`播放失败 reason=error file=${lastLoaded}`);
      send('mpv:error', { message: '无法播放该文件：可能已损坏、被移除、无访问权限，或包含当前解码引擎不支持的编码。', path: lastLoaded });
    } else if (msg.reason === 'eof') {
      if (!eofHandled) { eofHandled = true; send('mpv:ended', { path: lastLoaded }); }
      updatePowerBlocker(true);
    } else if (msg.reason === 'stop' || msg.reason === 'quit') {
      updatePowerBlocker(true);
    }
  });
  mpv.on('mpv:seek', () => send('mpv:seeked', {}));
  mpv.on('mpv:playback-restart', () => send('mpv:restarted', {}));
  mpv.on('mpv:pause', () => updatePowerBlocker());
  mpv.on('mpv:unpause', () => updatePowerBlocker());
  mpv.on('crashed', (code) => {
    logger.error(`mpv 进程异常退出 code=${code}`);
    mpvHwnd = 0;
    send('mpv:crashed', { code });
    if (!crashedOnce && !quitting) { crashedOnce = true; setTimeout(async () => { try { await startMpv(); } catch (e) { logger.error('mpv 重启失败：' + e.message); } }, 800); }
  });
  await mpv.start();
}

const INFO_PROPS = ['path', 'media-title', 'filename', 'file-size', 'file-format', 'duration', 'width', 'height', 'video-codec', 'video-format',
  'video-params', 'audio-codec', 'audio-params', 'audio-channel-count', 'audio-sample-rate', 'hwdec-current', 'hwdec',
  'frame-drop-count', 'decoder-frame-drop-count', 'vo-drop-frame-count', 'est-video-fps', 'container-fps', 'display-fps',
  'track-list', 'chapter-list', 'current-ao', 'audio-device', 'cache-buffering-state', 'paused-for-cache', 'speed', 'pause', 'volume', 'mute',
  'video-rotate', 'video-zoom', 'video-aspect-override', 'panscan', 'video-crop', 'deinterlace', 'sub-delay', 'audio-delay', 'ab-loop-a', 'ab-loop-b', 'sid', 'aid', 'vid', 'eof-reached', 'seekable', 'metadata'];
async function collectInfo() {
  if (!mpv || !mpv.connected) return {};
  return mpv.getProps(INFO_PROPS);
}

function updatePowerBlocker(forceStop = false) {
  try {
    const active = !forceStop && mpv && mpv.connected && lastLoaded && !mpv._paused && settings.get('keepAwake');
    if (active && psbId == null) { psbId = powerSaveBlocker.start('prevent-display-sleep'); }
    if ((!active || forceStop) && psbId != null) { try { powerSaveBlocker.stop(psbId); } catch {} psbId = null; }
  } catch {}
}

// ---------- 打开媒体 ----------
function validateTarget(p) {
  if (/^https?:\/\//i.test(p)) return { ok: true, path: p };
  const abs = normPath(p);
  let st;
  try { st = fs.statSync(abs); } catch { return { ok: false, error: '文件不存在或已被移动/删除：' + path.basename(p) }; }
  if (!st.isFile()) return { ok: false, error: '不是有效的文件：' + path.basename(p) };
  if (st.size === 0) return { ok: false, error: '文件大小为 0 字节，可能已损坏：' + path.basename(p) };
  return { ok: true, path: abs };
}

async function openPath(p) {
  if (!mpv || !mpv.connected) return { ok: false, error: '播放内核尚未就绪，请稍候重试' };
  const v = validateTarget(p);
  if (!v.ok) { send('mpv:error', { message: v.error, path: p }); return { ok: false, error: v.error }; }
  crashedOnce = false; eofHandled = false;
  lastLoadedTitle = titleOf(v.path);
  lastLoaded = v.path;
  await applyRuntimeSettings();
  try { await mpv.command('stop'); } catch {}
  await mpvSet('pause', false);
  await mpvSet('volume', settings.get('defaultVolume'));
  await mpvSet('mute', false);
  await mpvSet('speed', 1);
  await mpvSet('audio-delay', settings.get('audioDelayMs') / 1000);
  await mpvSet('sub-delay', settings.get('subDelayMs') / 1000);
  await mpvSet('video-rotate', 0);
  await mpvSet('video-zoom', 0);
  await mpvSet('video-aspect-override', 'no');
  await mpvSet('panscan', 0);
  try { await mpvSet('video-crop', ''); } catch {}
  await mpvSet('ab-loop-a', 'no');
  await mpvSet('ab-loop-b', 'no');
  for (const flt of ['hflip', 'vflip']) { try { await mpv.command('vf', 'remove', flt); } catch {} }
  await mpv.command('loadfile', v.path, 'replace');
  return { ok: true, path: v.path };
}

// ---------- 窗口 ----------
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(windowStateFile, 'utf8'));
    if (s && s.width >= 960 && s.height >= 600) {
      const displays = screen.getAllDisplays();
      const visible = displays.some(d => {
        const a = d.workArea;
        return s.x < a.x + a.width - 120 && s.x + s.width > a.x + 120 && s.y < a.y + a.height - 80 && s.y + s.height > a.y + 60;
      });
      if (visible) return s;
    }
  } catch {}
  return null;
}
function saveWindowState() {
  try {
    if (!win || !settings.get('rememberBounds')) return;
    const b = win.getBounds();
    fs.writeFileSync(windowStateFile, JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized(), fullscreen: isFsMode }));
  } catch {}
}
function scheduleSaveWindow() { clearTimeout(saveTimer); saveTimer = setTimeout(saveWindowState, 400); }

function createWindow() {
  const st = loadWindowState();
  const primary = screen.getPrimaryDisplay().workArea;
  const opts = {
    width: st ? st.width : Math.min(1440, Math.max(1100, primary.width - 100)),
    height: st ? st.height : Math.min(900, Math.max(700, primary.height - 80)),
    minWidth: 960, minHeight: 600,
    frame: false, transparent: true, hasShadow: false, backgroundColor: '#00000000',
    show: false, resizable: true, maximizable: true, fullscreenable: true,
    title: APP_NAME, icon: devIcon,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false, webSecurity: true, spellcheck: false
    }
  };
  if (st) { opts.x = st.x; opts.y = st.y; }
  win = new BrowserWindow(opts);
  Menu.setApplicationMenu(null);
  // 安全加固：禁止新窗口、禁止离开本地页面、拒绝一切权限请求（本应用不需要摄像头/麦克风/定位/通知等）
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => { if (!String(url).startsWith('file:')) e.preventDefault(); });
    win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    win.webContents.session.setPermissionCheckHandler(() => false);
  } catch (e) { logger.warn('安全策略初始化失败：' + e.message); }
  electronHwnd = native.hwndFromBuffer(win.getNativeWindowHandle());
  if (settings.get('alwaysOnTop')) win.setAlwaysOnTop(true);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (st && st.maximized) win.maximize();
    win.show();
    if (st && st.fullscreen) { isFsMode = true; win.setFullScreen(true); }
    if (settings.get('startFullscreen')) win.setFullScreen(true);
  });
  win.on('move', () => { applyVideoRect(true); scheduleSaveWindow(); });
  win.on('resize', () => { applyVideoRect(true); scheduleSaveWindow(); });
  win.on('maximize', () => { applyVideoRect(true); scheduleSaveWindow(); send('win:state', winState()); });
  win.on('unmaximize', () => { applyVideoRect(true); scheduleSaveWindow(); send('win:state', winState()); });
  win.on('minimize', () => { if (mpvHwnd) native.hide(mpvHwnd); send('win:state', winState()); });
  win.on('restore', () => { applyVideoRect(true); send('win:state', winState()); });
  win.on('show', () => applyVideoRect(true));
  win.on('hide', () => { if (mpvHwnd) native.hide(mpvHwnd); });
  win.on('focus', () => { if (mpvHwnd) applyVideoRect(true); });
  win.on('enter-full-screen', () => { isFsMode = true; applyVideoRect(true); send('win:state', winState()); });
  win.on('leave-full-screen', () => { isFsMode = false; applyVideoRect(true); send('win:state', winState()); });
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); quitting = true; cleanup().finally(() => app.quit()); }
  });
  win.webContents.on('render-process-gone', (_e, d) => { logger.error('渲染进程异常：' + JSON.stringify(d)); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.key === 'F12' && input.type === 'keyDown') { win.webContents.toggleDevTools(); }
  });
}
// 说明：在 Windows 上，无边框透明窗口调用 setFullScreen(true) 后 Electron 的 isFullScreen() 可能持续返回 false，
// 因此以自维护的状态为准，并在窗口尺寸变化后补发状态。
function winState() {
  return { maximized: win ? win.isMaximized() : false, fullscreen: isFsMode, alwaysOnTop: win ? win.isAlwaysOnTop() : false };
}
function setFullscreenMode(v) {
  if (!win) return winState();
  const target = !!v;
  if (target === isFsMode) { const s = winState(); send('win:state', s); return s; }
  if (target) { try { normalBoundsBeforeFs = win.getBounds(); } catch {} }
  isFsMode = target;
  try { win.setFullScreen(target); } catch (e) { logger.warn('切换全屏失败：' + e.message); }
  const s = winState();
  send('win:state', s);
  setTimeout(() => { send('win:state', winState()); applyVideoRect(true); }, 280);
  setTimeout(() => { send('win:state', winState()); applyVideoRect(true); }, 700);
  return s;
}

async function cleanup() {
  try { saveWindowState(); } catch {}
  try { saveCurrentState(); } catch {}
  try { settings.saveNow(); } catch {}
  try { if (psbId != null) powerSaveBlocker.stop(psbId); } catch {}
  try { if (mpv) await mpv.stop(); } catch {}
  try { if (library) library.close(); } catch {}
  logger.info('应用退出');
}

function saveCurrentState() {
  if (!lastLoaded || !lastLoadedTitle) return;
  if (!/^https?:\/\//i.test(lastLoaded) && currentDuration > 1) {
    library.stateSet(lastLoaded, {
      position: Math.min(currentTime, Math.max(0, currentDuration - 1)), duration: currentDuration,
      sid: currentState.sid, aid: currentState.aid, speed: currentState.speed,
      subDelay: currentState.subDelay, audioDelay: currentState.audioDelay
    });
  }
}
let currentState = { sid: null, aid: null, speed: 1, subDelay: 0, audioDelay: 0 };
mpvStateInit();
function mpvStateInit() {}

// ---------- IPC 注册 ----------
function registerIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (e) { logger.warn(`IPC ${ch} 失败：${e.message}`); return { ok: false, error: e.message || String(e) }; }
  });

  handle('app:info', () => ({
    name: APP_NAME, version: APP_VERSION, dataDir: paths.DATA_DIR, mpvPath: paths.MPV_PATH, logFile: paths.logFile(), mpvLogFile: paths.mpvLogFile(),
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: process.platform, arch: process.arch,
    isPackaged: app.isPackaged, osRelease: os.release(), totalMemGB: Math.round(os.totalmem() / 1073741824 * 10) / 10, cpus: os.cpus().length, home: os.homedir(),
    cliFiles: !!(pendingCliFiles && pendingCliFiles.length),
    crashNew: takeNewCrashCount()
  }));
  // 渲染层初始化完成后才投递命令行文件，避免固定延时造成启动慢或事件丢失
  ipcMain.on('app:ready', () => {
    if (pendingCliFiles && pendingCliFiles.length) { const files = pendingCliFiles; pendingCliFiles = null; send('app:openFiles', files); }
  });
  handle('app:logTail', (lines) => logger.readTail(lines || 300));
  handle('app:openLogFolder', () => { shell.showItemInFolder(paths.logFile()); return true; });
  // 诊断：查看崩溃转储清单 / 导出本机诊断信息（配置 + 日志尾部 + 转储清单，用户自选保存位置，绝不上传）
  handle('app:crashInfo', () => ({ dir: CRASH_DIR, files: crashDumpFiles() }));
  handle('app:exportDiag', async (opts) => {
    opts = opts || null;
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    let target = '';
    if (opts && typeof opts.path === 'string' && opts.path) {
      // 仅允许写入数据目录内部（供自动化测试指定文件名）；正常使用走系统保存对话框
      const abs = path.resolve(opts.path);
      if (!abs.startsWith(path.resolve(paths.DATA_DIR) + path.sep)) throw new Error('诊断导出路径必须位于用户数据目录内');
      target = abs;
    } else {
      let docs = paths.DATA_DIR;
      try { docs = app.getPath('documents'); } catch {}
      const r = await dialog.showSaveDialog(win, { title: '导出诊断信息', defaultPath: path.join(docs, `AuroraPlayer-diagnostics-${stamp}.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] });
      if (r.canceled || !r.filePath) return { canceled: true };
      target = r.filePath;
    }
    if (!/\.txt$/i.test(target)) target += '.txt';
    const out = [];
    out.push('Aurora Player 诊断信息（在本机生成，不会上传到任何服务器）', '生成时间: ' + new Date().toISOString());
    out.push(`版本: ${APP_VERSION} · Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`);
    out.push(`系统: ${os.type()} ${os.release()} ${process.arch} · 内存 ${Math.round(os.totalmem() / 1048576)} MB · 逻辑核 ${os.cpus().length}`);
    out.push(`安装形态: ${app.isPackaged ? '安装版' : '开发模式'} · 数据目录: ${paths.DATA_DIR}`, '');
    out.push('=== 设置 ===');
    try { out.push(JSON.stringify(settings.all(), null, 2)); } catch (e) { out.push('(读取失败: ' + e.message + ')'); }
    out.push('', '=== 崩溃转储清单 ===');
    const dumps = crashDumpFiles();
    if (!dumps.length) out.push('(无)');
    for (const d of dumps) out.push(`${d.name}\t${d.size} 字节\t${new Date(d.mtime).toISOString()}`);
    out.push('', '=== 主日志（末尾 400 行）===');
    try { out.push(logger.readTail(400) || '(空)'); } catch { out.push('(不可用)'); }
    out.push('', '=== mpv 日志（末尾 200 行）===');
    try { out.push(fs.readFileSync(paths.mpvLogFile(), 'utf8').split(/\r?\n/).slice(-200).join('\n')); } catch { out.push('(不可用)'); }
    try { fs.writeFileSync(target, out.join('\n'), 'utf8'); } catch (e) { throw new Error('写入失败：' + e.message); }
    logger.info('已导出诊断信息到 ' + target);
    return { canceled: false, path: target, crashCount: dumps.length };
  });
  handle('app:showInFolder', (p) => { if (p && !/^https?:/i.test(p) && fs.existsSync(p)) shell.showItemInFolder(p); return true; });
  handle('app:openExternal', (url) => { if (/^https?:\/\//i.test(url)) return shell.openExternal(url); throw new Error('只允许打开 http(s) 链接'); });
  handle('app:engineVersion', async () => {
    try {
      const r = await new Promise((resolve, reject) => {
        const { execFile } = require('child_process');
        execFile(paths.MPV_PATH, ['--version'], { timeout: 5000, windowsHide: true }, (err, stdout) => err ? reject(err) : resolve(String(stdout)));
      });
      return r.split(/\r?\n/).slice(0, 4).join('\n');
    } catch { return 'mpv (版本信息不可用)'; }
  });

  // 窗口
  handle('win:minimize', () => { win.minimize(); return true; });
  handle('win:maximizeToggle', () => { if (win.isMaximized()) win.unmaximize(); else win.maximize(); return winState(); });
  handle('win:close', () => { win.close(); return true; });
  handle('win:fullscreenToggle', () => setFullscreenMode(!isFsMode));
  handle('win:setFullscreen', (v) => setFullscreenMode(!!v));
  handle('win:setAlwaysOnTop', (v) => { win.setAlwaysOnTop(!!v); settings.set('alwaysOnTop', !!v); return winState(); });
  handle('win:setMini', (v) => {
    if (!win) return false;
    if (v) { if (!win._normalBounds) win._normalBounds = win.getBounds(); win.setResizable(false); win.setBounds({ width: 520, height: 320, x: win.getBounds().x + 40, y: win.getBounds().y + 40 }); }
    else { win.setResizable(true); if (win._normalBounds) win.setBounds(win._normalBounds); win._normalBounds = null; }
    return true;
  });
  handle('win:state', () => winState());
  handle('win:setBounds', (b) => { if (b && b.width >= 480) { win.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height }); } return win.getBounds(); });

  // 视频孔洞位置上报（CSS 像素 + devicePixelRatio）
  ipcMain.on('video:rect', (_e, r) => {
    if (!r) return;
    videoRect = { x: Math.max(0, r.x), y: Math.max(0, r.y), w: Math.max(1, r.w), h: Math.max(1, r.h) };
    videoScale = Number(r.dpr) || 1;
    applyVideoRect(true);
  });

  // mpv 控制
  handle('mpv:open', async (p) => openPath(p));
  handle('mpv:openUrl', async (url) => {
    if (!/^https?:\/\//i.test(String(url))) throw new Error('请输入合法的 http(s) 地址');
    return openPath(String(url));
  });
  handle('mpv:togglePause', async () => { await mpv.command('cycle', 'pause'); return true; });
  handle('mpv:setPause', async (v) => { await mpvSet('pause', !!v); return true; });
  handle('mpv:stop', async () => { await mpv.command('stop'); lastLoaded = ''; return true; });
  handle('mpv:seek', async (sec) => { await mpv.command('seek', Number(sec), 'absolute'); return true; });
  handle('mpv:seekRelative', async (delta) => {
    const live = Number(await mpv.getProp('time-pos').catch(() => currentTime)) || Number(currentTime) || 0;
    const dur = Number(await mpv.getProp('duration').catch(() => currentDuration)) || Number(currentDuration) || 0;
    let target = live + Number(delta || 0);
    if (dur > 0) target = Math.min(dur - 0.05, target);
    target = Math.max(0, target);
    await mpv.command('seek', target, 'absolute');
    return target;
  });
  handle('mpv:frameStep', async (dir) => { await mpvSet('pause', true); await mpv.command('frame-step'); return true; });
  handle('mpv:frameBack', async () => { await mpvSet('pause', true); await mpv.command('frame-back-step'); return true; });
  handle('mpv:speed', async (v) => { const s = clamp(Number(v) || 1, 0.25, 4); await mpvSet('speed', s); return s; });
  handle('mpv:volume', async (v) => { const x = clamp(Number(v) || 0, 0, 130); await mpvSet('volume', x); return x; });
  handle('mpv:mute', async (v) => { await mpvSet('mute', !!v); return !!v; });
  handle('mpv:setProp', async (name, value) => {
    const allowed = new Set(['sid', 'aid', 'vid', 'sub-delay', 'audio-delay', 'video-rotate', 'video-zoom', 'video-aspect-override', 'panscan', 'video-crop', 'deinterlace',
      'af', 'audio-device', 'ab-loop-a', 'ab-loop-b', 'loop-file', 'pause', 'speed', 'volume', 'mute', 'sub-visibility', 'sub-font-size', 'sub-color', 'sub-border-size']);
    if (!allowed.has(name)) throw new Error('不允许设置的属性：' + name);
    if (name === 'video-crop' && typeof value === 'string' && value !== '' && !/^\d{1,5}x\d{1,5}([+-]\d{1,5}[+-]\d{1,5})?$/.test(value)) throw new Error('裁剪参数格式无效');
    if (name === 'panscan') value = clamp(Number(value) || 0, 0, 1);
    if (name === 'sub-delay' || name === 'audio-delay') {
      // 同时写回设置（毫秒），保持设置面板与即时调整同步
      settings.set(name === 'sub-delay' ? 'subDelayMs' : 'audioDelayMs', Math.round(Number(value) * 1000));
    }
    await mpvSet(name, value);
    return value;
  });
  handle('mpv:getInfo', async () => collectInfo());
  handle('mpv:getTrackList', async () => { try { return await mpv.getProp('track-list'); } catch { return []; } });
  handle('mpv:getProp', async (name) => { if (!/^[a-z0-9-]{1,40}$/i.test(String(name))) throw new Error('属性名无效'); try { return await mpv.getProp(name); } catch { return null; } });
  handle('mpv:rotate', async (delta) => { const cur = Number(await mpv.getProp('video-rotate').catch(() => 0)) || 0; const n = ((cur + Number(delta)) % 360 + 360) % 360; await mpvSet('video-rotate', n); return n; });
  handle('mpv:zoom', async (delta) => { const cur = Number(await mpv.getProp('video-zoom').catch(() => 0)) || 0; const n = clamp(Math.round((cur + Number(delta)) * 100) / 100, -3, 3); await mpvSet('video-zoom', n); return n; });
  handle('mpv:flip', async (axis) => {
    const vf = await mpv.getProp('vf').catch(() => []);
    const list = Array.isArray(vf) ? vf.map(f => f.name || f) : [];
    const name = axis === 'v' ? 'vflip' : 'hflip';
    if (list.includes(name)) await mpv.command('vf', 'remove', name); else await mpv.command('vf', 'add', name);
    const after = await mpv.getProp('vf').catch(() => []);
    return (Array.isArray(after) ? after : []).map(f => f.name || f);
  });
  handle('mpv:addSubtitle', async (file) => {
    let target = file;
    if (!target) {
      const r = await dialog.showOpenDialog(win, { title: '选择字幕文件', properties: ['openFile'], filters: [{ name: '字幕文件', extensions: ['srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup', 'smi'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      target = r.filePaths[0];
    }
    await mpv.command('sub-add', target, 'select');
    return { path: target, encoding: detectEncoding(target), tracks: await mpv.getProp('track-list').catch(() => []) };
  });
  handle('mpv:abLoop', async (action) => {
    const liveTime = async () => { const t = Number(await mpv.getProp('time-pos').catch(() => currentTime)); return Number.isFinite(t) ? t : (Number(currentTime) || 0); };
    const a = await mpv.getProp('ab-loop-a').catch(() => 'no');
    const b = await mpv.getProp('ab-loop-b').catch(() => 'no');
    const hasA = a !== 'no' && a != null; const hasB = b !== 'no' && b != null;
    if (action === 'a') { const t = await liveTime(); await mpvSet('ab-loop-a', t); return { a: t, b: hasB ? Number(b) : null }; }
    if (action === 'b') {
      const t = await liveTime();
      // 给 B 点预留极小提前量（0.1s），避免设置瞬间播放头已越过 B 点而不触发循环
      await mpvSet('ab-loop-b', t + 0.1);
      return { a: hasA ? Number(a) : null, b: t };
    }
    if (action === 'clear') { await mpvSet('ab-loop-a', 'no'); await mpvSet('ab-loop-b', 'no'); return { a: null, b: null }; }
    return { a: hasA ? Number(a) : null, b: hasB ? Number(b) : null };
  });
  handle('mpv:screenshot', async () => {
    let dir = settings.get('screenshotDir') || paths.screenshotsDir();
    try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); } catch { dir = paths.screenshotsDir(); fs.mkdirSync(dir, { recursive: true }); }
    const { base, stamp, tc } = safeScreenshotName();
    const ext = settings.get('screenshotFormat') === 'jpg' ? 'jpg' : 'png';
    let file = path.join(dir, `${base}_${stamp}_${tc}.${ext}`);
    let i = 1;
    while (fs.existsSync(file)) { file = path.join(dir, `${base}_${stamp}_${tc}_${i++}.${ext}`); }
    await mpvSet('screenshot-format', ext === 'jpg' ? 'jpg' : 'png');
    await mpv.command('screenshot-to-file', file, 'video');
    // 等待文件真正落盘（mpv 异步写入：先创建文件再写入内容，需等到大小 > 0 且连续两次采样不变）
    let lastSize = -1; let stable = 0;
    for (let k = 0; k < 100; k++) {
      let sz = 0; try { sz = fs.statSync(file).size; } catch {}
      if (sz > 0 && sz === lastSize) { stable++; if (stable >= 3) break; } else stable = 0;
      lastSize = sz;
      await new Promise(r => setTimeout(r, 60));
    }
    let finalSize = 0; try { finalSize = fs.statSync(file).size; } catch {}
    if (!finalSize) throw new Error('截图未能保存，请检查目录写入权限');
    return { path: file, dir, size: finalSize };
  });
  handle('mpv:cycleAudio', async () => {
    const list = await mpv.getProp('track-list').catch(() => []);
    const auds = (list || []).filter(t => t.type === 'audio');
    if (auds.length < 2) return null;
    const raw = await mpv.getProp('aid').catch(() => null);
    const cur = Number(raw);
    const idx = auds.findIndex(t => Number(t.id) === cur);
    let next;
    if (idx >= 0) next = auds[(idx + 1) % auds.length];
    else next = auds.find(t => Number(t.id) !== cur) || auds[0];
    await mpvSet('aid', next.id);
    return next.id;
  });

  // 设置
  handle('settings:schema', () => ({ items: settings.schema, groups: GROUPS }));
  handle('settings:all', () => settings.all());
  handle('settings:set', (key, value) => { const v = settings.set(key, value); applySettingSideEffects(key, v); send('settings:changed', { key, value: v, all: settings.all() }); return v; });
  handle('settings:setMany', (patch) => { const o = settings.setMany(patch); for (const [k, v] of Object.entries(o)) applySettingSideEffects(k, v); send('settings:changed', { all: settings.all() }); return o; });
  handle('settings:reset', () => { const all = settings.reset(); for (const k of Object.keys(all)) applySettingSideEffects(k, all[k]); send('settings:changed', { all }); return all; });
  handle('settings:export', async () => {
    const r = await dialog.showSaveDialog(win, { title: '导出设置', defaultPath: path.join(paths.DATA_DIR, 'aurora-settings-export.json'), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null;
    settings.exportTo(r.filePath); return r.filePath;
  });
  handle('settings:import', async () => {
    const r = await dialog.showOpenDialog(win, { title: '导入设置', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths.length) return null;
    const res = settings.importFrom(r.filePaths[0]);
    const all = settings.all();
    for (const k of Object.keys(all)) applySettingSideEffects(k, all[k]);
    send('settings:changed', { all });
    return { file: r.filePaths[0], applied: res.applied };
  });

  // 对话框
  handle('dialog:openFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '打开视频/音频', properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '媒体文件', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'vob', 'wmv', 'asf', 'flv', 'f4v', '3gp', '3g2', 'ogv', 'rm', 'rmvb', 'mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'mka'] },
        { name: '播放列表', extensions: ['m3u', 'm3u8'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (r.canceled) return [];
    return expandPathSafe(r.filePaths);
  });
  handle('dialog:openFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: '打开文件夹', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths.length) return [];
    return expandPathSafe(r.filePaths);
  });
  handle('dialog:openPlaylist', async () => {
    const r = await dialog.showOpenDialog(win, { title: '导入播放列表', properties: ['openFile'], filters: [{ name: 'M3U 播放列表', extensions: ['m3u', 'm3u8'] }, { name: '所有文件', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths.length) return null;
    const f = r.filePaths[0];
    const text = fs.readFileSync(f, 'utf8');
    return { file: f, items: parseM3U(text, path.dirname(f)) };
  });
  handle('dialog:chooseDirectory', async (defaultPath) => {
    const r = await dialog.showOpenDialog(win, { title: '选择文件夹', defaultPath: defaultPath || undefined, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('files:expand', async (inputs) => expandPathSafe(inputs || []));
  handle('files:exists', (p) => fs.existsSync(p));

  // 媒体库
  handle('library:folders', () => LIB.folders());
  handle('library:addFolder', async (folder) => {
    if (!folder) {
      const r = await dialog.showOpenDialog(win, { title: '添加媒体文件夹', properties: ['openDirectory'] });
      if (r.canceled || !r.filePaths.length) return null;
      folder = r.filePaths[0];
    }
    const list = LIB.folders();
    if (!list.some(f => normPath(f) === normPath(folder))) { list.push(normPath(folder)); LIB.save(list); }
    return { folder: normPath(folder), folders: LIB.folders() };
  });
  handle('library:removeFolder', (folder) => { LIB.save(LIB.folders().filter(f => normPath(f) !== normPath(folder))); return LIB.folders(); });
  handle('library:scan', async (folder) => {
    const target = folder || (LIB.folders()[0]);
    if (!target) throw new Error('请先添加媒体文件夹');
    send('library:progress', { folder: target, visited: 0, matched: 0, current: '' });
    const res = await library.scanFolder(target, { onProgress: (p) => send('library:progress', p) });
    send('library:changed', {});
    return res;
  });
  handle('library:scanAll', async () => {
    const folders = LIB.folders();
    const results = [];
    for (const f of folders) results.push(await library.scanFolder(f, { onProgress: (p) => send('library:progress', p) }));
    send('library:changed', {});
    return results;
  });
  handle('library:cancel', () => { library.cancelScan(); return true; });
  handle('library:list', (q) => library.list(q || {}));
  handle('library:stats', () => library.stats());
  handle('library:libraries', () => ({ folders: LIB.folders(), stats: library.stats() }));
  handle('library:recent', (limit) => library.recentList(limit || 60));
  handle('library:clearRecent', () => { library.clearRecent(); return true; });
  handle('library:removeFromRecent', (p) => { try { library.db.prepare('DELETE FROM recent WHERE path=?').run(normPath(p)); } catch {} return true; });
  handle('state:clear', (p) => { library.stateClear(p); return true; });

  // 会话
  handle('session:save', (data) => { try { fs.writeFileSync(sessionFile, JSON.stringify(data)); } catch {} return true; });
  handle('session:load', () => { try { return JSON.parse(fs.readFileSync(sessionFile, 'utf8')); } catch { return null; } });

  // 播放状态跟踪（供进度保存与测试）
  handle('player:savePoint', () => { saveCurrentState(); return true; });
}

async function expandPathSafe(list) {
  try { return await expandPaths(list, { max: 2000 }); } catch { return list; }
}

// 主进程内跟踪关键状态（节流写回播放进度）
function startStateTicker() {
  stateTimer = setInterval(async () => {
    if (!mpv || !mpv.connected) return;
    try {
      const [sid, aid, speed, subD, audD, pause] = await Promise.all(['sid', 'aid', 'speed', 'sub-delay', 'audio-delay', 'pause'].map(n => mpv.getProp(n).catch(() => null)));
      const nz = (v) => (v === 'no' || v === 0 || v == null ? null : v);
      currentState = { sid: nz(sid), aid: nz(aid), speed: speed || 1, subDelay: subD || 0, audioDelay: audD || 0 };
      mpv._paused = !!pause;
      updatePowerBlocker();
      if (!pause && lastLoaded) saveCurrentState();
    } catch {}
  }, 5000);
  stateTimer.unref && stateTimer.unref();
}

// ---------- 启动 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    const files = argv.slice(1).filter(a => { if (!a || a.startsWith('-')) return false; try { return fs.statSync(a).isFile() && (isMedia(a) || /\.m3u8?$/i.test(a)); } catch { return false; } });
    if (files.length) send('app:openFiles', files);
  });
  app.whenReady().then(async () => {
    logger.info(`Aurora Player 启动 version=${APP_VERSION} dataDir=${paths.DATA_DIR} packaged=${app.isPackaged}`);
    // 命令行传入的媒体路径（需在创建窗口前确定，供渲染层首屏判断）
    pendingCliFiles = process.argv.slice(1).filter(a => {
      if (!a || a.startsWith('-')) return false;
      try { return fs.statSync(a).isFile() && (isMedia(a) || /\.m3u8?$/i.test(a)); } catch { return false; }
    });
    if (!pendingCliFiles.length) pendingCliFiles = null;
    foldersFile = paths.dataPath('library-folders.json');
    windowStateFile = paths.dataPath('window.json');
    sessionFile = paths.sessionFile();
    settings = new Settings(paths.configFile());
    settings.load();
    if (settings.corruptBackup) logger.warn('配置文件损坏，已备份到 ' + settings.corruptBackup + ' 并恢复默认值');
    library = openLibrary(paths.dbFile(), {
      onCorrupt: (e, backup) => logger.error(`媒体库损坏（${e && e.message}），已备份到 ${backup.join('; ') || '(备份失败，已删除损坏文件)'} 并重建空库`),
      onRebuildFailed: (e2) => logger.error('媒体库重建失败，改用内存数据库：' + (e2 && e2.message))
    });
    registerIpc();
    createWindow();
    try { await startMpv(); } catch (e) { logger.error('启动 mpv 失败：' + e.message); send('mpv:error', { message: '播放内核启动失败：' + e.message }); }
    startStateTicker();
  });
  app.on('window-all-closed', () => { app.quit(); });
  app.on('before-quit', (e) => {
    if (!quitting) { e.preventDefault(); quitting = true; cleanup().finally(() => app.quit()); }
  });
  app.on('child-process-gone', (_e, details) => { try { logger.error('子进程异常退出：' + JSON.stringify(details)); } catch {} });
  app.on('web-contents-created', (_e, wc) => {
    wc.on('unresponsive', () => logger.warn('渲染进程无响应'));
  });
  process.on('uncaughtException', (err) => { logger.error('未捕获异常：' + (err && err.stack || err)); });
  process.on('unhandledRejection', (err) => { logger.error('未处理的 Promise 拒绝：' + (err && err.stack || err)); });
}
