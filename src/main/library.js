'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'vob', 'wmv', 'asf', 'flv', 'f4v', '3gp', '3g2', 'ogv', 'rm', 'rmvb', 'divx', 'mxf', 'm2v', 'dat']);
const AUDIO_EXT = new Set(['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma', 'alac', 'ape', 'aiff', 'aif', 'mka']);
const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git', '__pycache__', 'windows', 'program files', 'program files (x86)', 'programdata']);

function extOf(p) { return path.extname(p).slice(1).toLowerCase(); }
function isMedia(p) { const e = extOf(p); return VIDEO_EXT.has(e) || AUDIO_EXT.has(e); }
function kindOf(p) { return AUDIO_EXT.has(extOf(p)) ? 'audio' : 'video'; }
function normPath(p) { return path.resolve(String(p)); }
function titleOf(p) { return path.basename(p, path.extname(p)); }

class Library {
  constructor(dbFile) {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    this.db = new DatabaseSync(dbFile);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.migrate();
    this.cancelFlag = false;
    this.scanning = false;
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS media (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        ext TEXT NOT NULL,
        kind TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        mtime INTEGER NOT NULL DEFAULT 0,
        duration REAL, width INTEGER, height INTEGER,
        added_at INTEGER NOT NULL DEFAULT 0,
        missing INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_media_folder ON media(folder);
      CREATE INDEX IF NOT EXISTS idx_media_kind ON media(kind);
      CREATE INDEX IF NOT EXISTS idx_media_title ON media(title COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS playback_state (
        path TEXT PRIMARY KEY, position REAL NOT NULL DEFAULT 0, duration REAL,
        sid INTEGER, aid INTEGER, speed REAL, sub_delay REAL, audio_delay REAL,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS recent (
        path TEXT PRIMARY KEY, title TEXT, played_at INTEGER NOT NULL DEFAULT 0, duration REAL
      );
    `);
    const cur = this.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get();
    if (!cur) this.db.prepare("INSERT INTO meta (key,value) VALUES ('schema_version','1')").run();
  }

  close() { try { this.db.close(); } catch {} }

  // ---------- 扫描 ----------
  async scanFolder(folder, hooks = {}) {
    const root = normPath(folder);
    this.cancelFlag = false;
    this.scanning = true;
    const started = Date.now();
    let visited = 0, matched = 0, added = 0, updated = 0;
    const seen = new Set();
    const stack = [root];
    const upsert = this.db.prepare(`
      INSERT INTO media (path,title,folder,ext,kind,size,mtime,added_at) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(path) DO UPDATE SET title=excluded.title, folder=excluded.folder, ext=excluded.ext, kind=excluded.kind,
        size=excluded.size, mtime=excluded.mtime, missing=0`);
    const exists = this.db.prepare('SELECT id,size,mtime FROM media WHERE path=?');
    const now = Date.now();
    try {
      while (stack.length) {
        if (this.cancelFlag) break;
        const dir = stack.pop();
        let entries;
        try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
        for (const ent of entries) {
          if (this.cancelFlag) break;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            const low = ent.name.toLowerCase();
            if (ent.name.startsWith('.') || ent.name.startsWith('$') || SKIP_DIRS.has(low)) continue;
            stack.push(full);
          } else if (ent.isFile()) {
            visited++;
            if (!isMedia(full)) continue;
            matched++;
            seen.add(full);
            try {
              const st = await fsp.stat(full);
              if (st.size === 0) continue;
              const prev = exists.get(full);
              this.db.exec('BEGIN');
              try {
                upsert.run(full, titleOf(full), dir, extOf(full), kindOf(full), st.size, Math.round(st.mtimeMs), now);
                this.db.exec('COMMIT');
              } catch (e) { this.db.exec('ROLLBACK'); throw e; }
              if (!prev) added++; else if (prev.size !== st.size || prev.mtime !== Math.round(st.mtimeMs)) updated++;
            } catch {}
          }
          if (hooks.onProgress && matched % 40 === 0) hooks.onProgress({ folder: root, visited, matched, current: full });
        }
      }
      // 清理该目录下已不存在的记录
      let removed = 0;
      if (!this.cancelFlag) {
        const rows = this.db.prepare('SELECT path FROM media WHERE folder LIKE ?').all(root + '%');
        const del = this.db.prepare('DELETE FROM media WHERE path=?');
        this.db.exec('BEGIN');
        try {
          for (const r of rows) {
            if (seen.has(r.path)) continue;
            let ok = false; try { await fsp.access(r.path); ok = true; } catch {}
            if (!ok) { del.run(r.path); removed++; }
          }
          this.db.exec('COMMIT');
        } catch { this.db.exec('ROLLBACK'); }
      }
      this.db.prepare("INSERT INTO meta (key,value) VALUES ('last_scan_at',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(Date.now()));
      return { folder: root, visited, matched, added, updated, removed, cancelled: this.cancelFlag, ms: Date.now() - started };
    } finally {
      this.scanning = false;
      if (hooks.onProgress) hooks.onProgress({ folder: root, visited, matched, current: '', done: true, cancelled: this.cancelFlag });
    }
  }

  cancelScan() { this.cancelFlag = true; }

  // ---------- 查询 ----------
  list(opts = {}) {
    const where = ['missing = 0'];
    const params = [];
    if (opts.folder) { where.push('folder LIKE ?'); params.push(normPath(opts.folder) + '%'); }
    if (opts.kind && (opts.kind === 'video' || opts.kind === 'audio')) { where.push('kind = ?'); params.push(opts.kind); }
    if (opts.search) {
      const q = '%' + String(opts.search).trim().toLowerCase().replace(/[%_]/g, '') + '%';
      where.push('(lower(title) LIKE ? OR lower(folder) LIKE ? OR lower(path) LIKE ?)');
      params.push(q, q, q);
    }
    const sortMap = { title: 'title COLLATE NOCASE', mtime: 'mtime', size: 'size', duration: 'COALESCE(duration,0)', resolution: 'COALESCE(width,0)*COALESCE(height,0)', added: 'added_at' };
    const col = sortMap[opts.sort] || 'title COLLATE NOCASE';
    const dir = String(opts.order).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const limit = Math.min(500, Math.max(1, Number(opts.limit) || 200));
    const offset = Math.max(0, Number(opts.offset) || 0);
    const w = where.join(' AND ');
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM media WHERE ${w}`).get(...params).n;
    const items = this.db.prepare(`SELECT id,path,title,folder,ext,kind,size,mtime,duration,width,height FROM media WHERE ${w} ORDER BY ${col} ${dir}, id ASC LIMIT ? OFFSET ?`).all(...params, limit, offset);
    return { total, items: items.map(r => ({ ...r, kindLabel: r.kind === 'audio' ? '音频' : '视频' })) };
  }

  folders() {
    return this.db.prepare('SELECT folder, COUNT(*) AS n FROM media WHERE missing=0 GROUP BY folder ORDER BY folder COLLATE NOCASE').all();
  }

  stats() {
    const r = this.db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN kind=\'video\' THEN 1 ELSE 0 END) AS videos, SUM(CASE WHEN kind=\'audio\' THEN 1 ELSE 0 END) AS audios, COALESCE(SUM(size),0) AS bytes FROM media WHERE missing=0').get();
    const ls = this.db.prepare("SELECT value FROM meta WHERE key='last_scan_at'").get();
    return { total: r.total || 0, videos: r.videos || 0, audios: r.audios || 0, bytes: r.bytes || 0, lastScanAt: ls ? Number(ls.value) : null };
  }

  updateMeta(id, meta) {
    try { this.db.prepare('UPDATE media SET duration=?, width=?, height=? WHERE id=?').run(meta.duration || null, meta.width || null, meta.height || null, id); } catch {}
  }

  updateMetaByPath(file, meta) {
    try { this.db.prepare('UPDATE media SET duration=COALESCE(?,duration), width=COALESCE(?,width), height=COALESCE(?,height) WHERE path=?').run(meta.duration || null, meta.width || null, meta.height || null, normPath(file)); } catch {}
  }

  removeAll() {
    this.db.exec('DELETE FROM media');
    return true;
  }

  // ---------- 最近播放 ----------
  recentAdd(file, title, duration) {
    const p = normPath(file);
    this.db.prepare(`INSERT INTO recent (path,title,played_at,duration) VALUES (?,?,?,?)
      ON CONFLICT(path) DO UPDATE SET title=excluded.title, played_at=excluded.played_at, duration=excluded.duration`).run(p, title || titleOf(p), Date.now(), duration || null);
  }
  recentList(limit = 100) {
    return this.db.prepare('SELECT path,title,played_at,duration FROM recent ORDER BY played_at DESC LIMIT ?').all(Math.min(500, Math.max(1, Number(limit) || 100)));
  }
  clearRecent() { this.db.exec('DELETE FROM recent'); return true; }

  // ---------- 播放状态 ----------
  stateGet(file) {
    try { return this.db.prepare('SELECT * FROM playback_state WHERE path=?').get(normPath(file)) || null; } catch { return null; }
  }
  stateSet(file, st) {
    const p = normPath(file);
    try {
      this.db.prepare(`INSERT INTO playback_state (path,position,duration,sid,aid,speed,sub_delay,audio_delay,updated_at) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(path) DO UPDATE SET position=excluded.position, duration=excluded.duration, sid=excluded.sid, aid=excluded.aid,
          speed=excluded.speed, sub_delay=excluded.sub_delay, audio_delay=excluded.audio_delay, updated_at=excluded.updated_at`)
        .run(p, Number(st.position) || 0, Number(st.duration) || null,
          st.sid == null ? null : Number(st.sid), st.aid == null ? null : Number(st.aid),
          Number(st.speed) || 1, Number(st.subDelay) || 0, Number(st.audioDelay) || 0, Date.now());
    } catch {}
  }
  stateClear(file) { try { this.db.prepare('DELETE FROM playback_state WHERE path=?').run(normPath(file)); } catch {} }
}

/**
 * 打开媒体库；数据库损坏（非 SQLite 文件、页损坏等）时把原文件备份为 *.corrupt-<时间戳>.bak 并重建空库。
 * @returns {Library}
 */
function openLibrary(dbFile, hooks = {}) {
  const tryOpen = () => { const lib = new Library(dbFile); lib.db.prepare('SELECT COUNT(*) AS c FROM media').get(); return lib; };
  try { return tryOpen(); } catch (e) {
    const stamp = Date.now();
    const backup = [];
    for (const suffix of ['', '-wal', '-shm']) {
      const f = dbFile + suffix;
      if (!fs.existsSync(f)) continue;
      const b = dbFile + '.corrupt-' + stamp + suffix + '.bak';
      try { fs.copyFileSync(f, b); backup.push(b); } catch { /* 备份失败时仍尝试清理 */ }
      try { fs.renameSync(f, b); } catch { try { fs.rmSync(f, { force: true }); } catch {} }
    }
    if (hooks.onCorrupt) { try { hooks.onCorrupt(e, backup); } catch {} }
    try { return tryOpen(); } catch (e2) {
      if (hooks.onRebuildFailed) { try { hooks.onRebuildFailed(e2); } catch {} }
      return new Library(':memory:');
    }
  }
}

module.exports = { Library, openLibrary, VIDEO_EXT, AUDIO_EXT, isMedia, kindOf, extOf, normPath, titleOf };
