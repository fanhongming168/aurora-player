'use strict';
const path = require('path');
const fs = require('fs');

let DATA_DIR = '';
let MPV_PATH = '';
let MPV_DIR = '';
let IS_PACKAGED = false;

function exists(p) { try { fs.accessSync(p, fs.constants.F_OK); return true; } catch { return false; } }

function init(opts = {}) {
  IS_PACKAGED = !!opts.isPackaged;
  const candidates = [process.env.AURORA_DATA_DIR, 'F://AuroraPlayerData'].filter(Boolean);
  for (const c of candidates) {
    try {
      fs.mkdirSync(path.join(c, 'logs'), { recursive: true });
      fs.mkdirSync(path.join(c, 'screenshots'), { recursive: true });
      fs.mkdirSync(path.join(c, 'tmp'), { recursive: true });
      fs.accessSync(c, fs.constants.W_OK);
      DATA_DIR = path.resolve(c);
      break;
    } catch { /* try next */ }
  }
  if (!DATA_DIR) {
    DATA_DIR = path.join(path.dirname(process.execPath), 'AuroraPlayerData');
    for (const sub of ['logs', 'screenshots', 'tmp']) fs.mkdirSync(path.join(DATA_DIR, sub), { recursive: true });
  }
  MPV_DIR = IS_PACKAGED ? path.join(process.resourcesPath, 'mpv') : path.join(__dirname, '..', '..', 'vendor', 'mpv');
  MPV_PATH = path.join(MPV_DIR, process.platform === 'win32' ? 'mpv.exe' : 'mpv');
  return { DATA_DIR, MPV_PATH };
}

const p = (rel) => path.join(DATA_DIR, rel);

module.exports = {
  init,
  get DATA_DIR() { return DATA_DIR; },
  get MPV_PATH() { return MPV_PATH; },
  get MPV_DIR() { return MPV_DIR; },
  get IS_PACKAGED() { return IS_PACKAGED; },
  dataPath: p,
  exists,
  configFile: () => p('config.json'),
  dbFile: () => p('library.db'),
  sessionFile: () => p('session.json'),
  logDir: () => p('logs'),
  logFile: () => p('logs/aurora.log'),
  mpvLogFile: () => p('logs/mpv.log'),
  screenshotsDir: () => p('screenshots'),
  tmpDir: () => p('tmp')
};
