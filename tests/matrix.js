'use strict';
/**
 * 格式矩阵自动验证：逐个打开 F:/AuroraPlayerData/matrix 下的合成样本，
 * 通过渲染层测试钩子读取加载结果、解码方式、轨道信息、播放进度等。
 * 用法：AURORA_CDP=http://127.0.0.1:9223 node tests/matrix.js
 */
const fs = require('fs');
const path = require('path');
const { open } = require('./cdp');

const DIR = process.env.AURORA_MATRIX_DIR || 'F:/AuroraPlayerData/matrix';
const OUT = process.env.AURORA_MATRIX_OUT || path.join(DIR, '_matrix_result.json');

async function waitReady(c) {
  for (let i = 0; i < 40; i++) {
    try { if (await c.eval('!!(window.__auroraTest && window.__auroraTest.state.media)')) return; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('渲染层测试钩子未就绪');
}

async function runOne(c, full) {
  const expr = `(async () => {
    const T = window.__auroraTest, M = T.state.media;
    const w = ms => new Promise(r => setTimeout(r, ms));
    const card = document.querySelector('#error-card');
    card.classList.add('hidden');
    document.querySelector('#error-msg').textContent = '';
    M.loaded = false; M.info = {}; M.duration = 0; M.time = 0;
    const p = ${JSON.stringify(full)};
    const t0 = performance.now();
    let thrown = '';
    try { await T.openPaths([p]); } catch (e) { thrown = String(e && e.message || e); }
    const tOpen = Math.round(performance.now() - t0);
    let state = 'timeout';
    while (performance.now() - t0 < 12000) {
      if (M.loaded) { state = 'loaded'; break; }
      if (!card.classList.contains('hidden')) { state = 'error'; break; }
      if (thrown) { state = 'rejected'; break; }
      await w(80);
    }
    const tLoad = Math.round(performance.now() - t0);
    const err = thrown || document.querySelector('#error-msg').textContent || '';
    if (state !== 'loaded') return JSON.stringify({ state, tOpen, tLoad, err });
    const info = M.info || {};
    const vp = info['video-params'] || {};
    const ap = info['audio-params'] || {};
    const tl = Array.isArray(info['track-list']) ? info['track-list'] : [];
    const vtr = tl.find(t => t.type === 'video') || {};
    const atr = tl.find(t => t.type === 'audio') || {};
    const ptr = tl.find(t => t.type === 'sub') || {};
    const before = Number(M.time) || 0;
    await w(1100);
    const after = Number(M.time) || 0;
    const adv = Number((after - before).toFixed(2));
    return JSON.stringify({
      state, tOpen, tLoad,
      container: info['file-format'] || '',
      vcodec: vtr.codec || '', acodec: atr.codec || '', scodec: ptr.codec || '',
      w: vp.w || 0, h: vp.h || 0, pixfmt: vp.pixelformat || '', primaries: vp.primaries || '', gamma: vp.gamma || '',
      fps: Number((Number(info['container-fps'] || 0)).toFixed(2)),
      hwdec: M.hwdec || info['hwdec-current'] || '',
      dw: vp['display-window'] ? 1 : 0, drops: M.drops || null,
      adevice: info['current-ao'] || '', ao: info['audio-out-params'] ? info['audio-out-params'].driver || '' : '',
      afmt: ap.format || '', ach: ap.channelCount || ap['channel-count'] || 0,
      duration: Number((Number(M.duration) || 0).toFixed(2)), adv, paused: !!M.paused,
      subTracks: tl.filter(t => t.type === 'sub').map(t => (t.external ? 'ext:' : 'emb:') + (t.title || t.lang || '')),
      audioTracks: tl.filter(t => t.type === 'audio').map(t => t.title || t.lang || t.codec || ''),
      chapters: (M.chapters || []).length
    });
  })()`;
  const raw = await c.eval(expr);
  try { return JSON.parse(raw); } catch { return { state: 'bad-output', raw: String(raw).slice(0, 300) }; }
}

(async () => {
  const c = await open();
  await waitReady(c);
  const files = fs.readdirSync(DIR).filter(f => !f.startsWith('_') && fs.statSync(path.join(DIR, f)).isFile()).sort();
  const results = [];
  for (const f of files) {
    const full = DIR + '/' + f;
    let r;
    try { r = await runOne(c, full); } catch (e) { r = { state: 'exception', err: String(e && e.message || e).slice(0, 300) }; }
    r.file = f;
    results.push(r);
    const flag = r.state === 'loaded' ? (r.adv > 0.2 ? 'PLAY ' : 'LOAD ') : 'FAIL ';
    console.log(flag + f + '  ' + (r.state === 'loaded'
      ? [r.container, r.vcodec + '/' + r.acodec, (r.w ? r.w + 'x' + r.h : ''), r.pixfmt, r.fps ? r.fps + 'fps' : '', 'hw=' + (r.hwdec || '-'), 't=' + r.tLoad + 'ms', 'adv=' + r.adv].filter(Boolean).join(' ')
      : '[' + r.state + '] ' + (r.err || '').slice(0, 120)));
  }
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), count: results.length, results }, null, 2));
  const ok = results.filter(r => r.state === 'loaded').length;
  console.log(`done ${ok}/${results.length} loaded -> ${OUT}`);
  c.close();
})().catch(e => { console.error(e); process.exit(1); });
