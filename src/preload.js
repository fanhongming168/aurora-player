'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || r.ok !== true) throw new Error((r && r.error) || '操作失败');
  return r.data;
}
const EVENTS = new Set(['mpv:ready', 'mpv:prop', 'mpv:loaded', 'mpv:ended', 'mpv:error', 'mpv:crashed', 'mpv:seeked', 'mpv:restarted', 'settings:changed', 'win:state', 'library:progress', 'library:changed', 'app:openFiles']);
function on(channel, cb) {
  if (!EVENTS.has(channel)) throw new Error('未知事件：' + channel);
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('aurora', {
  app: {
    info: () => call('app:info'),
    logTail: (n) => call('app:logTail', n),
    openLogFolder: () => call('app:openLogFolder'),
    crashInfo: () => call('app:crashInfo'),
    exportDiag: (opts) => call('app:exportDiag', opts || null),
    showInFolder: (p) => call('app:showInFolder', p),
    openExternal: (url) => call('app:openExternal', url),
    engineVersion: () => call('app:engineVersion'),
    ready: () => ipcRenderer.send('app:ready')
  },
  win: {
    minimize: () => call('win:minimize'),
    maximizeToggle: () => call('win:maximizeToggle'),
    close: () => call('win:close'),
    fullscreenToggle: () => call('win:fullscreenToggle'),
    setFullscreen: (v) => call('win:setFullscreen', v),
    setAlwaysOnTop: (v) => call('win:setAlwaysOnTop', v),
    setMini: (v) => call('win:setMini', v),
    state: () => call('win:state'),
    setBounds: (b) => call('win:setBounds', b)
  },
  video: {
    reportRect: (r) => ipcRenderer.send('video:rect', r)
  },
  mpv: {
    open: (p) => call('mpv:open', p),
    openUrl: (u) => call('mpv:openUrl', u),
    togglePause: () => call('mpv:togglePause'),
    setPause: (v) => call('mpv:setPause', v),
    stop: () => call('mpv:stop'),
    seek: (s) => call('mpv:seek', s),
    seekRelative: (d) => call('mpv:seekRelative', d),
    frameStep: () => call('mpv:frameStep'),
    frameBack: () => call('mpv:frameBack'),
    speed: (v) => call('mpv:speed', v),
    volume: (v) => call('mpv:volume', v),
    mute: (v) => call('mpv:mute', v),
    setProp: (n, v) => call('mpv:setProp', n, v),
    getInfo: () => call('mpv:getInfo'),
    getProp: (name) => call('mpv:getProp', name),
    getTrackList: () => call('mpv:getTrackList'),
    rotate: (d) => call('mpv:rotate', d),
    zoom: (d) => call('mpv:zoom', d),
    flip: (axis) => call('mpv:flip', axis),
    addSubtitle: (file) => call('mpv:addSubtitle', file),
    abLoop: (action) => call('mpv:abLoop', action),
    screenshot: () => call('mpv:screenshot'),
    cycleAudio: () => call('mpv:cycleAudio'),
    savePoint: () => call('player:savePoint')
  },
  settings: {
    schema: () => call('settings:schema'),
    all: () => call('settings:all'),
    set: (k, v) => call('settings:set', k, v),
    setMany: (p) => call('settings:setMany', p),
    reset: () => call('settings:reset'),
    export: () => call('settings:export'),
    import: () => call('settings:import')
  },
  dialog: {
    openFiles: () => call('dialog:openFiles'),
    openFolder: () => call('dialog:openFolder'),
    openPlaylist: () => call('dialog:openPlaylist'),
    chooseDirectory: (d) => call('dialog:chooseDirectory', d)
  },
  files: {
    expand: (inputs) => call('files:expand', inputs),
    exists: (p) => call('files:exists', p),
    pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } }
  },
  library: {
    folders: () => call('library:folders'),
    addFolder: (folder) => call('library:addFolder', folder),
    removeFolder: (folder) => call('library:removeFolder', folder),
    scan: (folder) => call('library:scan', folder),
    scanAll: () => call('library:scanAll'),
    cancel: () => call('library:cancel'),
    list: (q) => call('library:list', q),
    stats: () => call('library:stats'),
    libraries: () => call('library:libraries'),
    recent: (n) => call('library:recent', n),
    clearRecent: () => call('library:clearRecent'),
    removeFromRecent: (p) => call('library:removeFromRecent', p),
    clearState: (p) => call('state:clear', p)
  },
  session: {
    save: (data) => call('session:save', data),
    load: () => call('session:load')
  },
  on
});
