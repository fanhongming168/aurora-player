'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { isMedia } = require('./library');

/** 解析 M3U / M3U8 播放列表（本地或 URL），返回条目数组。 */
function parseM3U(text, baseDir) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const items = [];
  let pending = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      const m = line.match(/^#EXTINF:\s*(-?[\d.]+)?\s*(.*)$/i);
      let title = '';
      let duration = null;
      if (m) {
        duration = m[1] && Number(m[1]) >= 0 ? Number(m[1]) : null;
        const rest = m[2] || '';
        const comma = rest.lastIndexOf(',');
        title = comma >= 0 ? rest.slice(comma + 1).trim() : rest.trim();
        const nameAttr = rest.match(/tvg-name="([^"]*)"/i);
        if (nameAttr && !title) title = nameAttr[1];
      }
      pending = { title, duration };
      continue;
    }
    if (line.startsWith('#')) continue;
    let source = line;
    if (/^https?:\/\//i.test(source)) { /* URL 保留原样 */ }
    else if (baseDir && !path.isAbsolute(source)) source = path.resolve(baseDir, source.replace(/^\.\//, ''));
    else if (!/^[a-zA-Z]:[\\/]/.test(source) && baseDir) source = path.resolve(baseDir, source);
    items.push({ source, title: (pending && pending.title) || path.basename(source.split('?')[0]) || source, duration: pending ? pending.duration : null });
    pending = null;
  }
  return items;
}

async function collectDir(dir, out, depth, max) {
  if (out.length >= max || depth > 6) return;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true }));
  for (const ent of entries) {
    if (out.length >= max) return;
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) await collectDir(full, out, depth + 1, max);
    else if (ent.isFile() && isMedia(full)) out.push(full);
  }
}

/** 展开拖放/打开对话框传入的路径：文件保留，目录递归收集媒体文件。 */
async function expandPaths(inputs, { max = 2000 } = {}) {
  const out = [];
  for (const p of inputs || []) {
    let st;
    try { st = await fsp.stat(p); } catch { out.push(String(p)); continue; }
    if (st.isDirectory()) await collectDir(p, out, 0, max);
    else if (st.isFile()) {
      const ext = path.extname(p).toLowerCase();
      if (ext === '.m3u' || ext === '.m3u8') {
        try {
          const text = await fsp.readFile(p, 'utf8');
          const parsed = parseM3U(text, path.dirname(p));
          for (const it of parsed) out.push(it.source);
        } catch { out.push(p); }
      } else out.push(p);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

module.exports = { parseM3U, expandPaths };
