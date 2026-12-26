'use strict';
/**
 * Aurora Player 单元测试（node --test tests/*.test.js）
 * 覆盖：设置校验/损坏回退/导入导出、M3U 与路径展开、字幕发现与编码探测、媒体库扫描/查询/状态、万条数据查询性能。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'aurora-unit-'));
process.env.AURORA_DATA_DIR = path.join(ROOT, 'data');
const paths = require('../src/main/paths');
paths.init({});
const { Settings, buildSchema, GROUPS } = require('../src/main/settings');
const { parseM3U, expandPaths } = require('../src/main/playlist');
const { findSidecars, detectEncoding } = require('../src/main/subtitles');
const { Library, openLibrary, isMedia, kindOf, extOf, normPath, titleOf } = require('../src/main/library');

const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
const GBK_B64 = 'MQowMDowMDowMSwwMDAgLS0+IDAwOjAwOjAzLDAwMAq8q7nisqW3xcb319bEu7Hgwuuy4srUo7rV4srHvPLM5dbQzsShowo=';
const BIG5_B64 = 'MQowMDowMDowMSwwMDAgLS0+IDAwOjAwOjAzLDAwMAq3paX6vL2p8b65pnK59b1zvVi0+rjVoUezb6xPwWPF6aSkpOWhQwo=';

test('settings: schema is coherent and bilingual', () => {
  const schema = buildSchema();
  assert.equal(schema.length, 34, '设置项数量');
  assert.equal(GROUPS.length, 6);
  const keys = new Set();
  for (const d of schema) {
    assert.ok(!keys.has(d.key), '重复 key ' + d.key); keys.add(d.key);
    assert.ok(d.zh && d.en && d.descZh && d.descEn, '缺少双语说明 ' + d.key);
    assert.ok(GROUPS.some(g => g.id === d.group), '未知分组 ' + d.group);
    if (d.type === 'select') assert.ok(d.options.some(o => String(o.value) === String(d.default)), '默认值不在选项内 ' + d.key);
    if (d.type === 'number') assert.ok(d.default >= d.min && d.default <= d.max, '默认值越界 ' + d.key);
  }
  assert.deepEqual(schema.map(d => d.key).slice(0, 3), ['resumeOnOpen', 'autoPlayNext', 'repeatMode']);
});

test('settings: defaults, clamp, select validation, unknown key', () => {
  const file = path.join(ROOT, 'cfg', 'config.json');
  const s = new Settings(file);
  const v = s.load();
  assert.equal(v.defaultVolume, 80);
  assert.equal(v.hwdec, 'auto-safe');
  assert.equal(v.subPosition, '100');
  assert.equal(v.theme, 'dark');
  assert.equal(s.validate('seekStepSec', 9999), 120);
  assert.equal(s.validate('seekStepSec', -3), 1);
  assert.equal(s.validate('seekStepSec', 'abc'), 10);
  assert.equal(s.validate('toneMapping', 'hable'), 'hable');
  assert.equal(s.validate('toneMapping', 'not-a-mode'), 'auto');
  assert.equal(s.validate('resumeOnOpen', 0), false);
  assert.throws(() => s.validate('noSuchKey', 1), /未知设置项/);
  assert.throws(() => s.validate('audioDevice', 'bad id; rm -rf'), /音频设备 ID 无效/);
  assert.equal(s.validate('audioDevice', 'auto'), 'auto');
  s.set('defaultVolume', 66);
  s.setMany({ theme: 'light', subFontSize: 70 });
  s.saveNow();
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(json.version, 1);
  assert.equal(json.settings.defaultVolume, 66);
  assert.equal(json.settings.theme, 'light');
  const s2 = new Settings(file); s2.load();
  assert.equal(s2.get('defaultVolume'), 66);
  assert.equal(s2.get('subFontSize'), 70);
});

test('settings: corrupt config falls back to defaults and keeps a backup', () => {
  const file = path.join(ROOT, 'cfg2', 'config.json');
  mkdir(path.dirname(file));
  fs.writeFileSync(file, '{ this is not json !!!');
  const s = new Settings(file);
  const v = s.load();
  assert.equal(v.defaultVolume, 80);
  assert.ok(s.corruptBackup && fs.existsSync(s.corruptBackup), '应生成损坏备份');
  const bak = fs.readdirSync(path.dirname(file)).find(f => f.startsWith('config.json.corrupt-'));
  assert.ok(bak && bak.endsWith('.bak'));
});

test('settings: export / import / reset', () => {
  const file = path.join(ROOT, 'cfg3', 'config.json');
  const exp = path.join(ROOT, 'cfg3', 'exported.json');
  const s = new Settings(file); s.load();
  s.setMany({ accent: 'amber', seekStepSec: 15, subColor: '#ffe27a' });
  const res = s.exportTo(exp);
  assert.equal(res, exp);
  assert.equal(JSON.parse(fs.readFileSync(exp, 'utf8')).app, 'Aurora Player');
  s.reset();
  assert.equal(s.get('accent'), 'cyan');
  assert.equal(s.get('seekStepSec'), 10);
  const r = s.importFrom(exp);
  assert.ok(r.applied >= 3);
  assert.equal(s.get('accent'), 'amber');
  assert.equal(s.get('seekStepSec'), 15);
  assert.equal(s.get('subColor'), '#ffe27a');
  // 导入含非法值的文件会被钳制而不是崩溃
  const bad = path.join(ROOT, 'cfg3', 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({ settings: { defaultVolume: 999, hwdec: 'evil', theme: 123 } }));
  s.importFrom(bad);
  assert.equal(s.get('defaultVolume'), 100);
  assert.equal(s.get('hwdec'), 'auto-safe');
  assert.equal(s.get('theme'), 'dark');
});

test('playlist: parseM3U handles EXTINF, attributes, relative paths, URLs and comments', () => {
  const base = path.join(ROOT, 'pl');
  const text = '\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-name="频道一" group-title="测试",节目一\r\nsub/a.mp4\r\n#EXTINF:12.5,影片 B\r\nC:\\Videos\\b.mkv\r\n#EXTINF:-1,Remote\r\nhttps://example.com/stream.m3u8?token=1\r\n# comment\r\n./c.mp4\r\n';
  const items = parseM3U(text, base);
  assert.equal(items.length, 4);
  assert.equal(items[0].title, '节目一');
  assert.equal(items[0].duration, null);
  assert.equal(items[0].source, path.resolve(base, 'sub/a.mp4'));
  assert.equal(items[1].title, '影片 B');
  assert.equal(items[1].duration, 12.5);
  assert.equal(items[1].source, 'C:\\Videos\\b.mkv');
  assert.equal(items[2].source, 'https://example.com/stream.m3u8?token=1');
  assert.equal(items[2].title, 'Remote');
  assert.equal(items[3].source, path.resolve(base, 'c.mp4'));
  assert.equal(items[3].title, 'c.mp4');
  assert.ok(!items.some(i => i.source.startsWith('#')));
});

test('playlist: expandPaths recurses directories, expands m3u, filters non-media and respects max', async () => {
  const dir = path.join(ROOT, 'expand');
  mkdir(path.join(dir, 'sub', 'deep'));
  fs.writeFileSync(path.join(dir, 'a.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'b.MP3'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'deep', 'c.mkv'), 'x');
  fs.writeFileSync(path.join(dir, '.hidden.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'list.m3u'), '#EXTM3U\r\n#EXTINF:-1,Entry b\r\nsub/b.MP3\r\nmissing.mp4\r\n');
  const all = await expandPaths([dir]);
  const names = all.map(p => path.basename(p));
  assert.deepEqual(names.sort(), ['a.mp4', 'b.MP3', 'c.mkv'].sort());
  const viaM3u = await expandPaths([path.join(dir, 'list.m3u')]);
  assert.deepEqual(viaM3u.map(p => path.basename(p)), ['b.MP3', 'missing.mp4']);
  const limited = await expandPaths([dir], { max: 2 });
  assert.equal(limited.length, 2);
  const nonexist = await expandPaths(['Z:/definitely/not/here.mp4']);
  assert.deepEqual(nonexist, ['Z:/definitely/not/here.mp4']);
});

test('subtitles: findSidecars matches same-name variants and ranks language/ext priority', () => {
  const dir = path.join(ROOT, 'subs');
  mkdir(dir);
  const touch = (n) => fs.writeFileSync(path.join(dir, n), '1\n00:00:00,000 --> 00:00:01,000\nhi\n');
  for (const n of ['Movie.mp4', 'Movie.srt', 'Movie.en.srt', 'Movie.zh.srt', 'Movie.zh-Hans.ass', 'Movie.eng.vtt', 'Other.srt', 'Movie2.srt', 'Movie.txt', 'Movie.big.zh.srt']) touch(n);
  const list = findSidecars(path.join(dir, 'Movie.mp4'));
  const names = list.map(s => s.name);
  assert.ok(names.includes('Movie.zh.srt') && names.includes('Movie.zh-Hans.ass'));
  assert.ok(!names.includes('Other.srt') && !names.includes('Movie2.srt') && !names.includes('Movie.txt'));
  assert.equal(list[0].ext === 'srt' || list[0].ext === 'ass', true);
  assert.ok(list[0].score >= 30, '中文 srt/ass 应排在最前');
  const byName = Object.fromEntries(list.map(s => [s.name, s]));
  assert.equal(byName['Movie.en.srt'].score, 15);
  assert.equal(byName['Movie.srt'].score, 14);
  assert.equal(byName['Movie.eng.vtt'].score, 5);
  assert.equal(byName['Movie.en.srt'].lang, 'en');
  // 无匹配
  assert.deepEqual(findSidecars(path.join(dir, 'NoSuchVideo.xyz.mp4')), []);
});

test('subtitles: detectEncoding recognises BOM, UTF-8, UTF-16, GB18030 and Big5', () => {
  const dir = path.join(ROOT, 'enc'); mkdir(dir);
  const w = (n, buf) => { const f = path.join(dir, n); fs.writeFileSync(f, buf); return f; };
  const zh = '1\n00:00:01,000 --> 00:00:03,000\n极光播放器字幕编码测试：这是简体中文。\n';
  assert.equal(detectEncoding(w('utf8bom.srt', Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(zh, 'utf8')]))), 'utf-8');
  assert.equal(detectEncoding(w('utf8.srt', Buffer.from(zh, 'utf8'))), 'utf-8');
  assert.equal(detectEncoding(w('gbk.srt', Buffer.from(GBK_B64, 'base64'))), 'gb18030');
  assert.equal(detectEncoding(w('big5.srt', Buffer.from(BIG5_B64, 'base64'))), 'big5');
  assert.equal(detectEncoding(w('u16le.srt', Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(zh, 'utf16le')]))), 'utf-16le');
  assert.equal(detectEncoding(w('u16be.srt', Buffer.from([0xFE, 0xFF, 0x00, 0x31, 0x00, 0x0A]))), 'utf-16be');
  assert.equal(detectEncoding(path.join(dir, 'nope.srt')), 'unknown');
});

test('library: helpers classify extensions correctly', () => {
  assert.equal(isMedia('a.MP4'), true);
  assert.equal(isMedia('a.flac'), true);
  assert.equal(isMedia('a.txt'), false);
  assert.equal(kindOf('a.mp3'), 'audio');
  assert.equal(kindOf('a.mkv'), 'video');
  assert.equal(extOf('x.y.MoV'), 'mov');
  assert.equal(titleOf('D:/films/极光.2026.2160p.mkv'), '极光.2026.2160p');
  assert.equal(normPath('D:/films/../films/a.mp4'), path.resolve('D:/films/a.mp4'));
});

test('library: scan skips zero-byte/non-media/system folders, removes vanished entries, keeps state', async () => {
  const lib = new Library(path.join(ROOT, 'lib1', 'library.db'));
  const dir = path.join(ROOT, 'media');
  mkdir(path.join(dir, 'sub'));
  mkdir(path.join(dir, 'node_modules'));
  mkdir(path.join(dir, '.hidden'));
  fs.writeFileSync(path.join(dir, 'beta.mkv'), '12345');
  fs.writeFileSync(path.join(dir, 'alpha.mp4'), '1234567890');
  fs.writeFileSync(path.join(dir, 'empty.mp4'), '');
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'gamma.mp3'), '123');
  fs.writeFileSync(path.join(dir, 'node_modules', 'skip.mp4'), '123');
  fs.writeFileSync(path.join(dir, '.hidden', 'skip.mp4'), '123');
  const progress = [];
  const r = await lib.scanFolder(dir, { onProgress: (p) => progress.push(p) });
  assert.equal(r.cancelled, false);
  assert.equal(r.added, 3);
  assert.equal(r.matched, 4); // 3 个有效 + 1 个零字节
  assert.ok(progress.some(p => p.done));
  let all = lib.list({}).items;
  assert.deepEqual(all.map(i => i.title).sort(), ['alpha', 'beta', 'gamma']);
  assert.equal(lib.list({ kind: 'audio' }).total, 1);
  assert.equal(lib.list({ kind: 'video' }).total, 2);
  assert.equal(lib.list({ search: 'GAM' }).total, 1);
  assert.equal(lib.list({ search: '%' }).total, 3, 'LIKE 通配符应被清理');
  assert.equal(lib.list({ folder: path.join(dir, 'sub') }).total, 1);
  assert.deepEqual(lib.list({ sort: 'size', order: 'desc' }).items.map(i => i.title), ['alpha', 'beta', 'gamma']);
  const tot = lib.stats();
  assert.equal(tot.total, 3); assert.equal(tot.videos, 2); assert.equal(tot.audios, 1); assert.equal(tot.bytes, 18);
  assert.equal(lib.folders().length, 2);

  // 元数据与播放状态
  lib.updateMetaByPath(path.join(dir, 'alpha.mp4'), { duration: 123.5, width: 3840, height: 2160 });
  const alpha = lib.list({ search: 'alpha' }).items[0];
  assert.equal(alpha.duration, 123.5); assert.equal(alpha.width, 3840);
  lib.stateSet(path.join(dir, 'alpha.mp4'), { position: 42.5, duration: 123.5, sid: 2, aid: 1, speed: 1.25, subDelay: -0.1, audioDelay: 0.2 });
  const st = lib.stateGet(path.join(dir, 'alpha.mp4'));
  assert.equal(st.position, 42.5); assert.equal(st.sid, 2); assert.equal(st.speed, 1.25); assert.equal(st.sub_delay, -0.1);
  lib.stateSet(path.join(dir, 'alpha.mp4'), { position: 50, duration: 123.5, speed: 1 });
  assert.equal(lib.stateGet(path.join(dir, 'alpha.mp4')).position, 50);
  lib.stateClear(path.join(dir, 'alpha.mp4'));
  assert.equal(lib.stateGet(path.join(dir, 'alpha.mp4')), null);

  // 最近播放
  lib.recentAdd(path.join(dir, 'beta.mkv'), '贝塔', 10);
  await new Promise(r => setTimeout(r, 5));
  lib.recentAdd(path.join(dir, 'gamma.mp3'), '', 5);
  const rec = lib.recentList(10);
  assert.equal(rec.length, 2); assert.equal(rec[0].title, 'gamma'); assert.equal(rec[1].title, '贝塔');
  assert.equal(lib.recentList(1).length, 1);
  lib.clearRecent(); assert.equal(lib.recentList().length, 0);

  // 文件被删除后重扫：记录清理
  fs.unlinkSync(path.join(dir, 'sub', 'gamma.mp3'));
  fs.writeFileSync(path.join(dir, 'beta.mkv'), '123456789'); // 大小变化 → updated
  const r2 = await lib.scanFolder(dir);
  assert.equal(r2.removed, 1); assert.equal(r2.updated, 1); assert.equal(r2.added, 0);
  assert.equal(lib.list({}).total, 2);

  // 取消扫描
  lib.cancelScan();
  lib.cancelFlag = false;
  const p = lib.scanFolder(dir);
  lib.cancelScan();
  const r3 = await p;
  assert.equal(typeof r3.cancelled, 'boolean');

  // 损坏的数据库文件应能重建（由调用方删除坏文件后重新构造）
  lib.close();
  fs.rmSync(path.join(ROOT, 'lib1'), { recursive: true, force: true });
  const lib2 = new Library(path.join(ROOT, 'lib1', 'library.db'));
  assert.equal(lib2.list({}).total, 0);
  lib2.close();
});

test('library: 10,000 items stay fast for paged queries, search and sorting', () => {
  const lib = new Library(path.join(ROOT, 'lib10k', 'library.db'));
  const ins = lib.db.prepare('INSERT INTO media (path,title,folder,ext,kind,size,mtime,added_at) VALUES (?,?,?,?,?,?,?,?)');
  const now = Date.now();
  lib.db.exec('BEGIN');
  for (let i = 0; i < 10000; i++) {
    const folder = `F:/library/季${i % 20}/第${i % 7}集`;
    ins.run(`${folder}/episode_${String(i).padStart(5, '0')}.mp4`, `极光测试影片 Episode ${String(i).padStart(5, '0')}`, folder, 'mp4', i % 9 === 0 ? 'audio' : 'video', 1000 + i * 37, now - i * 1000, now - i * 10);
  }
  lib.db.exec('COMMIT');
  const time = (fn) => { const t = performance.now(); const r = fn(); return { ms: performance.now() - t, r }; };
  const first = time(() => lib.list({ sort: 'title', order: 'asc', limit: 200, offset: 0 }));
  assert.equal(first.r.total, 10000); assert.equal(first.r.items.length, 200);
  const deep = time(() => lib.list({ sort: 'title', order: 'asc', limit: 200, offset: 9000 }));
  assert.equal(deep.r.items.length, 200); assert.equal(deep.r.items[0].title, '极光测试影片 Episode 09000');
  const search = time(() => lib.list({ search: 'episode 0990', limit: 200 }));
  assert.equal(search.r.total, 10);
  const sortSize = time(() => lib.list({ sort: 'size', order: 'desc', limit: 120 }));
  assert.equal(sortSize.r.items[0].size, 1000 + 9999 * 37);
  const kind = time(() => lib.list({ kind: 'audio', limit: 50 }));
  assert.equal(kind.r.total, 1112);
  const count = time(() => lib.list({ limit: 1 }));
  for (const [label, t] of [['first page', first.ms], ['offset 9000', deep.ms], ['search', search.ms], ['sort size', sortSize.ms], ['count', count.ms]]) {
    assert.ok(t < 150, `${label} 查询过慢：${t.toFixed(1)}ms`);
  }
  const summary = { total: 10000, firstPageMs: +first.ms.toFixed(2), deepOffsetMs: +deep.ms.toFixed(2), searchMs: +search.ms.toFixed(2), sortSizeMs: +sortSize.ms.toFixed(2), countMs: +count.ms.toFixed(2) };
  fs.writeFileSync(path.join(ROOT, 'lib10k', 'perf.json'), JSON.stringify(summary, null, 2));
  console.log('  [10k perf]', JSON.stringify(summary));
  lib.close();
});

test('媒体库文件损坏：自动备份并重建空库，应用可继续使用', () => {
  const db = path.join(ROOT, 'corrupt', 'library.db');
  fs.mkdirSync(path.dirname(db), { recursive: true });
  fs.writeFileSync(db, Buffer.concat([Buffer.from('SQLite format 3\0'), Buffer.alloc(512, 0x5a), Buffer.from('this is not a valid sqlite database page')]));
  let hookErr = null, backups = [];
  const lib = openLibrary(db, { onCorrupt: (e, b) => { hookErr = e; backups = b; } });
  assert.ok(hookErr, '应触发损坏回调');
  assert.equal(backups.length, 1); assert.ok(/\.corrupt-\d+\.bak$/.test(backups[0])); assert.ok(fs.existsSync(backups[0]));
  assert.equal(lib.list({ limit: 10 }).total, 0);
  // 重建后的库可正常写入与查询
  lib.db.prepare('INSERT INTO media (path,title,folder,ext,kind,size,mtime,added_at) VALUES (?,?,?,?,?,?,?,?)').run('F:/v/a.mp4', 'a', 'F:/v', 'mp4', 'video', 10, 1, 1);
  assert.equal(lib.list({ limit: 10 }).total, 1);
  lib.close();
});

test.after(() => { try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {} });
