'use strict';
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 4;
let logPath = '';
let stream = null;
let buffered = [];

function redact(s) {
  return String(s == null ? '' : s)
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, 'sk-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***')
    .replace(/((?:password|passwd|secret|token|api[_-]?key|cookie)\s*[=:]\s*)[^\s;,&]+/gi, '$1***');
}

function rotateIfNeeded() {
  try {
    const st = fs.statSync(logPath);
    if (st.size < MAX_BYTES) return;
    if (stream) { try { stream.end(); } catch {} stream = null; }
    for (let i = MAX_FILES - 1; i >= 1; i--) {
      const a = logPath + '.' + i, b = logPath + '.' + (i + 1);
      if (fs.existsSync(a)) { try { fs.rmSync(b, { force: true }); } catch {} try { fs.renameSync(a, b); } catch {} }
    }
    try { fs.renameSync(logPath, logPath + '.1'); } catch {}
  } catch { /* ignore */ }
}

function init(file) {
  logPath = file;
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  rotateIfNeeded();
  if (!stream) stream = fs.createWriteStream(logPath, { flags: 'a', encoding: 'utf8' });
  for (const line of buffered) stream.write(line);
  buffered = [];
}

function write(level, msg) {
  const line = `[${new Date().toISOString()}] [${level}] ${redact(msg)}\n`;
  try {
    if (stream) stream.write(line);
    else buffered.push(line);
  } catch {}
  if (process.env.AURORA_DEBUG) process.stderr.write(line);
}

module.exports = {
  init, redact,
  info: (m) => write('INFO', m),
  warn: (m) => write('WARN', m),
  error: (m) => write('ERROR', m),
  readTail: (maxLines = 300) => {
    try {
      const txt = fs.readFileSync(logPath, 'utf8');
      const lines = txt.split(/\r?\n/);
      return lines.slice(Math.max(0, lines.length - maxLines - 1)).join('\n');
    } catch { return ''; }
  },
  get path() { return logPath; }
};
