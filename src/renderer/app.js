/* Aurora Player 渲染层主程序 */
(function () {
  'use strict';
  const A = window.aurora;
  const { t } = window.I18N;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad2 = (n, l = 2) => String(n).padStart(l, '0');
  function fmtTime(sec) {
    sec = Math.max(0, Number(sec) || 0);
    const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  }
  function fmtSize(b) {
    if (!b) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let n = Number(b);
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
  }
  function baseName(p) { return String(p || '').split(/[\\/]/).pop() || p; }
  function dirName(p) { const s = String(p || '').replace(/[\\/][^\\/]*$/, ''); return s || p; }
  function debounce(fn, ms) { let tm; return (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); }; }

  const S = {
    info: null, settings: {}, schema: [], groups: [],
    view: 'library',
    lib: {
      items: [], total: 0, folders: [], stats: null, query: { search: '', folder: '', kind: '', sort: 'title', order: 'asc' },
      chunkLoading: false, loadedTotal: 0, scanning: null, selected: null
    },
    recently: [],
    queue: [], qIndex: -1, shuffle: false, repeatMode: 'off',
    media: {
      path: '', title: '', loaded: false, duration: 0, time: 0, paused: true, volume: 80, mute: false, speed: 1,
      buffered: 0, info: {}, tracks: [], chapters: [], sid: 'no', aid: null, vid: null, abA: null, abB: null,
      subDelay: 0, audioDelay: 0, rotate: 0, zoom: 0, aspect: 'no', panscan: 0, crop: '', sidecars: [], hwdec: '', drops: { dec: 0, vo: 0, vo2: 0 }
    },
    ui: {
      fs: false, idle: false, idleTimer: null, playlistOpen: false, infoOpen: false, sideCollapsed: false,
      alwaysOnTop: false, mini: false, modal: null, popover: null, seekDrag: false, restorePaused: false, fsEnteredAt: 0
    },
    cfgQuery: '', cfgGroup: 'all',
    libReq: 0
  };
  window.__aurora = S;

  // ================= 基础 UI =================
  function applyIcons(root = document) {
    $$('[data-icon]', root).forEach(el => {
      const name = el.getAttribute('data-icon');
      const size = el.classList.contains('win-btn') ? 16 : (el.classList.contains('tiny') ? 16 : 20);
      if (!el.dataset.iconDone || el.dataset.iconName !== name) {
        el.innerHTML = window.icon(name, size);
        el.dataset.iconDone = '1'; el.dataset.iconName = name;
      }
    });
  }
  function applyStaticText() {
    $$('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', t(el.dataset.i18nTitle)); });
    $$('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    const repeatSel = $('#queue-repeat-select');
    if (repeatSel) $$('option', repeatSel).forEach(o => { o.textContent = t('repeat.' + o.value); });
    const sortSel = $('#lib-sort');
    if (sortSel) $$('option', sortSel).forEach(o => { o.textContent = t('sort.' + o.value); });
  }
  function applyAppearance() {
    const st = S.settings;
    document.body.classList.remove('theme-dark', 'theme-light', 'accent-cyan', 'accent-violet', 'accent-amber');
    document.body.classList.add('theme-' + (st.theme || 'dark'), 'accent-' + (st.accent || 'cyan'));
    const reduce = !!st.reduceMotion || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    document.body.classList.toggle('reduce-motion', reduce);
    window.I18N.setLang(st.language || 'zh');
    $('#btn-theme').dataset.icon = (st.theme === 'light') ? 'sun' : 'moon';
  }
  function toast(msg, type = 'info', ms = 3200, action = null) {
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = `<span class="t-ico">${window.icon(type === 'err' ? 'alert' : type === 'warn' ? 'alert' : 'check', 17)}</span><span class="t-msg">${esc(msg)}</span><button class="t-close">${window.icon('close', 14)}</button>`;
    $('.t-close', el).onclick = () => close();
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
    box.appendChild(el);
    if (action) { el.style.cursor = 'pointer'; el.querySelector('.t-msg').onclick = () => { action(); close(); }; }
    setTimeout(close, ms);
  }
  let osdTimer = null;
  function osd(text, ms = 1100) {
    const el = $('#osd'); el.textContent = text; el.classList.remove('hidden');
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.classList.add('hidden'), 200); }, ms);
  }
  function setLoading(on) { $('#loading-overlay').classList.toggle('hidden', !on); }
  function showError(msg) { $('#error-msg').textContent = msg; $('#error-card').classList.remove('hidden'); setLoading(false); }
  function hideError() { $('#error-card').classList.add('hidden'); }

  // ================= 视频孔洞上报 =================
  let rectRaf = null;
  function reportRect() {
    if (rectRaf) return;
    rectRaf = requestAnimationFrame(() => {
      rectRaf = null;
      const el = $('#video-hole'); if (!el) return;
      const r = el.getBoundingClientRect();
      A.video.reportRect({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), dpr: window.devicePixelRatio || 1 });
    });
  }

  // ================= 播放队列 =================
  function saveSession() {
    try { A.session.save({ queue: S.queue.map(q => ({ path: q.path, title: q.title, isUrl: !!q.isUrl })), index: S.qIndex, shuffle: S.shuffle, repeatMode: S.repeatMode, view: S.view }); } catch {}
  }
  function setQueueUI() {
    $('#queue-count').textContent = String(S.queue.length);
    if (S.view === 'queue') renderSideList();
    $('#btn-prev').disabled = !S.queue.length; $('#btn-next').disabled = !S.queue.length;
  }
  async function openPaths(paths, { append = false, start = 0, autoplay = true, paused = false } = {}) {
    if (!paths || !paths.length) return;
    const items = paths.map(p => (typeof p === 'string' ? { path: p, title: baseName(p), isUrl: /^https?:\/\//i.test(p) } : p));
    if (append) { S.queue = S.queue.concat(items); start = S.queue.length - items.length + start; }
    else { S.queue = items; start = start || 0; }
    setQueueUI(); saveSession();
    if (autoplay) await playQueueIndex(start, { paused });
  }
  async function playQueueIndex(i, { paused = false } = {}) {
    if (i < 0 || i >= S.queue.length) return;
    const item = S.queue[i];
    S.qIndex = i; S.ui.restorePaused = paused; hideError(); setLoading(true);
    S.media.loaded = false; document.body.classList.add('no-media'); $('#empty-state').style.display = '';
    $('#now-title').textContent = item.title;
    setQueueUI(); saveSession(); renderSideList();
    try {
      const r = await A.mpv.open(item.path);
      if (!r || !r.ok) { setLoading(false); showError((r && r.error) || '打开失败'); }
    } catch (e) { setLoading(false); showError(e.message || String(e)); }
  }
  function nextIndex(auto) {
    const n = S.queue.length; if (!n) return -1;
    if (S.shuffle) { if (n === 1) return 0; let r; do { r = Math.floor(Math.random() * n); } while (r === S.qIndex); return r; }
    if (S.qIndex + 1 < n) return S.qIndex + 1;
    if (auto && S.repeatMode === 'off') return -1;
    return (S.repeatMode === 'all' || S.repeatMode === 'one') ? 0 : -1;
  }
  async function next(auto = false) {
    if (!S.queue.length) return;
    if (S.repeatMode === 'one' && auto) { await A.mpv.seek(0); await A.mpv.setPause(false); return; }
    const i = nextIndex(auto);
    if (i < 0) { if (!auto) osd(t('osd.noNext')); return; }
    await playQueueIndex(i);
  }
  async function prev() {
    if (!S.queue.length) return;
    if (S.media.time > 3 && S.media.loaded) { await A.mpv.seek(0); return; }
    let i = S.qIndex - 1;
    if (i < 0) { if (S.repeatMode === 'all') i = S.queue.length - 1; else { osd(t('osd.noPrev')); return; } }
    await playQueueIndex(i);
  }
  async function cycleRepeat() {
    const order = ['off', 'all', 'one']; const cur = S.repeatMode || 'off';
    S.repeatMode = order[(order.indexOf(cur) + 1) % 3];
    $('#queue-repeat-select').value = S.repeatMode;
    $('#queue-repeat').classList.toggle('on', S.repeatMode !== 'off');
    try { await A.settings.set('repeatMode', S.repeatMode); } catch {}
    osd(t('repeat.' + S.repeatMode)); saveSession();
  }
  function cycleShuffle() { S.shuffle = !S.shuffle; $('#queue-shuffle').classList.toggle('on', S.shuffle); osd(S.shuffle ? (S.settings.language === 'en' ? 'Shuffle on' : '随机播放已开启') : (S.settings.language === 'en' ? 'Shuffle off' : '随机播放已关闭')); saveSession(); }

  // ================= mpv 事件 =================
  let uiRaf = null;
  function scheduleTimeUI() {
    if (uiRaf) return;
    uiRaf = requestAnimationFrame(() => { uiRaf = null; updateProgressUI(); });
  }
  let infoTimer = null;
  function scheduleInfo() { clearTimeout(infoTimer); infoTimer = setTimeout(renderInfo, 140); }
  let lastOsdVol = 0;

  function onProp(name, data) {
    const M = S.media;
    switch (name) {
      case 'time-pos': if (typeof data === 'number') { M.time = data; scheduleTimeUI(); } break;
      case 'duration': if (typeof data === 'number') { M.duration = data; scheduleTimeUI(); } break;
      case 'pause': M.paused = !!data; updatePlayBtn(); if (S.ui.fs) resetIdle(); break;
      case 'volume': M.volume = Number(data) || 0; updateVolumeUI(); break;
      case 'mute': M.mute = !!data; updateVolumeUI(); break;
      case 'speed': M.speed = Number(data) || 1; $('#btn-speed').textContent = M.speed.toFixed(2).replace(/\.?0+$/, '') + '×'; scheduleInfo(); break;
      case 'sid': M.sid = data; scheduleInfo(); break;
      case 'aid': M.aid = data; scheduleInfo(); break;
      case 'vid': M.vid = data; scheduleInfo(); break;
      case 'track-list': M.tracks = Array.isArray(data) ? data : []; scheduleInfo(); break;
      case 'chapter-list': M.chapters = Array.isArray(data) ? data : []; renderChapters(); scheduleInfo(); break;
      case 'chapter': renderChapterTitle(data); break;
      case 'demuxer-cache-time': if (typeof data === 'number' && M.duration > 0) { M.buffered = clamp(data / M.duration, 0, 1); scheduleTimeUI(); } break;
      case 'cache-buffering-state': scheduleInfo(); break;
      case 'ab-loop-a': M.abA = (data === 'no' || data == null) ? null : Number(data); updateAbUI(); break;
      case 'ab-loop-b': M.abB = (data === 'no' || data == null) ? null : Number(data); updateAbUI(); break;
      case 'sub-delay': M.subDelay = Number(data) || 0; scheduleInfo(); break;
      case 'audio-delay': M.audioDelay = Number(data) || 0; scheduleInfo(); break;
      case 'video-rotate': M.rotate = Number(data) || 0; scheduleInfo(); break;
      case 'video-zoom': M.zoom = Number(data) || 0; scheduleInfo(); break;
      case 'video-aspect-override': M.aspect = data; scheduleInfo(); break;
      case 'panscan': M.panscan = Number(data) || 0; scheduleInfo(); break;
      case 'video-crop': M.crop = (typeof data === 'string') ? data : ''; scheduleInfo(); break;
      case 'af': scheduleInfo(); break;
      case 'audio-device': scheduleInfo(); break;
      case 'audio-device-list': M.info['audio-device-list'] = data; break;
      case 'hwdec-current': M.info['hwdec-current'] = data; scheduleInfo(); break;
      case 'frame-drop-count': M.drops.vo = Number(data) || 0; scheduleInfo(); break;
      case 'decoder-frame-drop-count': M.drops.dec = Number(data) || 0; scheduleInfo(); break;
      case 'vo-drop-frame-count': M.drops.vo2 = Number(data) || 0; scheduleInfo(); break;
      case 'width': case 'height': case 'video-codec': case 'audio-codec': case 'video-params': case 'audio-params': case 'container-fps': case 'display-fps': case 'est-video-fps': case 'file-format': case 'current-ao': case 'audio-channel-count': case 'audio-sample-rate': case 'video-format': case 'file-size': case 'filename': case 'media-title': case 'eof-reached': case 'seekable': case 'paused-for-cache':
        M.info[name] = data; scheduleInfo(); break;
      case 'path': if (typeof data === 'string') M.info.path = data; break;
      default: break;
    }
  }

  async function onLoaded({ info, sidecars, resumedAt }) {
    const M = S.media;
    const path = info.path || S.media.path;
    M.loaded = true; M.path = path; M.info = info || {};
    M.title = info['media-title'] || baseName(path);
    M.duration = Number(info.duration) || 0; M.time = 0;
    M.paused = !!info.pause; M.volume = Number(info.volume) || S.settings.defaultVolume || 80;
    M.mute = !!info.mute; M.speed = Number(info.speed) || 1;
    M.tracks = Array.isArray(info['track-list']) ? info['track-list'] : [];
    M.chapters = Array.isArray(info['chapter-list']) ? info['chapter-list'] : [];
    M.sidecars = sidecars || [];
    M.sid = info.sid; M.aid = info.aid; M.vid = info.vid;
    M.hwdec = info['hwdec-current'] || '';
    M.buffered = 0;
    M.drops = { dec: Number(info['decoder-frame-drop-count']) || 0, vo: Number(info['frame-drop-count']) || 0, vo2: Number(info['vo-drop-frame-count']) || 0 };
    M.abA = (info['ab-loop-a'] === 'no' || info['ab-loop-a'] == null) ? null : Number(info['ab-loop-a']);
    M.abB = (info['ab-loop-b'] === 'no' || info['ab-loop-b'] == null) ? null : Number(info['ab-loop-b']);
    M.panscan = Number(info.panscan) || 0; M.crop = (typeof info['video-crop'] === 'string') ? info['video-crop'] : '';
    if (S.qIndex >= 0 && S.queue[S.qIndex]) S.queue[S.qIndex].title = M.title;
    $('#now-title').textContent = M.title;
    document.body.classList.remove('no-media');
    $('#empty-state').style.display = 'none';
    $('#click-layer').classList.remove('hidden');
    setLoading(false); hideError();
    updatePlayBtn(); updateVolumeUI(); updateAbUI();
    $('#btn-speed').textContent = M.speed.toFixed(2).replace(/\.?0+$/, '') + '×';
    renderChapters(); scheduleInfo(); renderSideList(); updateProgressUI();
    if (S.ui.restorePaused) {
      try { await A.mpv.setPause(true); } catch {}
      toast(S.settings.language === 'en' ? 'Session restored (paused)' : '已恢复上次会话（已暂停）', 'info', 2600);
    }
    if (resumedAt > 0) osd((S.settings.language === 'en' ? 'Resumed at ' : '已恢复上次进度 ') + fmtTime(resumedAt), 1800);
    saveSession();
    if (S.settings.language) scheduleInfo();
  }

  async function onEnded() {
    const M = S.media;
    if (S.repeatMode === 'one') { try { await A.mpv.seek(0); await A.mpv.setPause(false); } catch {} return; }
    if (!S.settings.autoPlayNext) return;
    await next(true);
  }

  // ================= 播放控制 UI =================
  function updatePlayBtn() {
    const b = $('#btn-play');
    b.innerHTML = window.icon(S.media.paused ? 'play' : 'pause', 24);
    b.title = S.media.paused ? t('tip.play') : t('tip.pause');
    b.setAttribute('aria-label', b.title);
  }
  function updateVolumeUI() {
    const v = Math.round(S.media.volume || 0);
    const slider = $('#vol-slider'); slider.value = clamp(v, 0, 130);
    slider.style.setProperty('--vol', Math.round(clamp(v / 130 * 100, 0, 100)) + '%');
    $('#vol-label').textContent = String(v);
    const btn = $('#btn-mute');
    btn.innerHTML = window.icon(S.media.mute || v === 0 ? 'volumeMute' : 'volume', 20);
    btn.classList.toggle('on', S.media.mute);
  }
  function updateAbUI() {
    const M = S.media; const btn = $('#btn-ab'); const marker = $('#ab-marker');
    btn.classList.toggle('on', M.abA != null && M.abB != null);
    btn.classList.toggle('armed', (M.abA != null && M.abB == null) || (M.abA == null && M.abB != null));
    if (M.abA != null && M.abB != null && M.duration > 0) {
      const a = Math.min(M.abA, M.abB), b = Math.max(M.abA, M.abB);
      marker.classList.remove('hidden');
      marker.style.left = (a / M.duration * 100) + '%';
      marker.style.width = Math.max(0.4, (b - a) / M.duration * 100) + '%';
    } else marker.classList.add('hidden');
  }
  function updateProgressUI() {
    const M = S.media; const dur = M.duration || 0; const cur = M.time || 0;
    $('#t-cur').textContent = fmtTime(cur);
    $('#t-dur').textContent = dur > 0 ? fmtTime(dur) : '--:--';
    const pct = dur > 0 ? clamp(cur / dur, 0, 1) : 0;
    if (!S.ui.seekDrag) {
      $('#progress-fill').style.width = (pct * 100) + '%';
      $('#progress-thumb').style.left = (pct * 100) + '%';
    }
    $('#progress-buffer').style.width = (clamp(M.buffered || 0, 0, 1) * 100) + '%';
  }
  function renderChapters() {
    const box = $('#chapter-marks'); const dur = S.media.duration || 0;
    box.innerHTML = '';
    if (!dur) return;
    for (const ch of S.media.chapters || []) {
      const tm = Number(ch.time) || 0; if (tm <= 0 || tm >= dur) continue;
      const d = document.createElement('div'); d.className = 'chapter-mark'; d.style.left = (tm / dur * 100) + '%';
      d.title = ch.title || fmtTime(tm); box.appendChild(d);
    }
    renderChapterTitle(null);
  }
  function renderChapterTitle(forced) {
    const chs = S.media.chapters || []; let cur = null;
    if (forced != null && chs[forced]) cur = chs[forced];
    else { const tm = S.media.time || 0; for (let i = 0; i < chs.length; i++) if (tm >= Number(chs[i].time || 0)) cur = chs[i]; }
    $('#chapter-title').textContent = cur ? (cur.title || '') : '';
  }

  // 进度条交互
  function setupProgress() {
    const wrap = $('#progress-wrap'), track = $('#progress-track'), tip = $('#seek-tip');
    const timeFromEvent = (e) => {
      const r = track.getBoundingClientRect(); const ratio = clamp((e.clientX - r.left) / r.width, 0, 1);
      return { ratio, time: ratio * (S.media.duration || 0), x: e.clientX };
    };
    const showTip = (e) => {
      if (!S.media.duration) return;
      const { time, x } = timeFromEvent(e);
      const r = wrap.getBoundingClientRect();
      tip.textContent = fmtTime(time); tip.classList.remove('hidden');
      tip.style.left = clamp(x - r.left, 30, r.width - 30) + 'px';
    };
    track.addEventListener('mousemove', showTip);
    track.addEventListener('mouseleave', () => { if (!S.ui.seekDrag) tip.classList.add('hidden'); });
    track.addEventListener('mousedown', (e) => {
      if (!S.media.duration) return;
      S.ui.seekDrag = true; track.classList.add('dragging');
      const { time, ratio } = timeFromEvent(e);
      $('#progress-fill').style.width = (ratio * 100) + '%'; $('#progress-thumb').style.left = (ratio * 100) + '%'; $('#t-cur').textContent = fmtTime(time);
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!S.ui.seekDrag) return;
      const { ratio, time } = timeFromEvent(e);
      $('#progress-fill').style.width = (ratio * 100) + '%'; $('#progress-thumb').style.left = (ratio * 100) + '%'; $('#t-cur').textContent = fmtTime(time);
    });
    window.addEventListener('mouseup', async (e) => {
      if (!S.ui.seekDrag) return;
      S.ui.seekDrag = false; track.classList.remove('dragging'); tip.classList.add('hidden');
      const { time } = timeFromEvent(e);
      if (S.media.duration) { try { await A.mpv.seek(time); osd(t('osd.seek', { t: fmtTime(time) }), 800); } catch {} }
    });
    track.addEventListener('keydown', async (e) => {
      if (!S.media.duration) return;
      if (e.key === 'ArrowLeft') { await A.mpv.seekRelative(-5); e.preventDefault(); e.stopPropagation(); }
      if (e.key === 'ArrowRight') { await A.mpv.seekRelative(5); e.preventDefault(); e.stopPropagation(); }
    });
  }

  // ================= 信息面板 =================
  function hdrInfo(vp) {
    const g = String(vp.gamma || '').toLowerCase(), pr = String(vp.primaries || '').toLowerCase();
    if (/pq|2084/.test(g) || /bt\.?2020/.test(pr) && /pq|2084/.test(g)) return { label: t('hdr.hdr10'), cls: 'warn' };
    if (/hlg|arib/.test(g)) return { label: t('hdr.hlg'), cls: 'warn' };
    return { label: t('hdr.sdr'), cls: 'muted' };
  }
  function bitDepthChroma(vp) {
    const raw = String(vp.pixelformat || '');
    const hw = /^(d3d11|cuda|vaapi|dxva2|videotoolbox|mediacodec|vdpau)/i.test(raw);
    const pf = String((hw && vp['hw-pixelformat']) || raw || '');
    let depth = 8;
    if (/p0?16|yuvj?\w*16|16le|16be/i.test(pf)) depth = 16;
    else if (/p0?12|yuvj?\w*12|12le|12be/i.test(pf)) depth = 12;
    else if (/p0?10|yuvj?\w*10|10le|10be/i.test(pf)) depth = 10;
    let chroma = '—';
    if (/444/.test(pf)) chroma = '4:4:4'; else if (/422/.test(pf)) chroma = '4:2:2'; else if (/420|nv12|nv21|p0?(10|12|16)|^yuv|^nv/.test(pf)) chroma = '4:2:0';
    if (/^rgb|gbr|bgr/i.test(pf)) chroma = 'RGB';
    const note = hw ? `（硬解 ${raw} 表面）` : '';
    return `${depth}-bit · ${chroma} · ${pf || '—'}${note}`;
  }
  function trackLabel(tr) {
    const parts = [];
    if (tr.title) parts.push(tr.title);
    if (tr.lang) parts.push(tr.lang);
    if (tr.codec) parts.push(String(tr.codec).split(' ')[0]);
    if (tr.external) parts.push(t('track.external'));
    if (tr.default) parts.push(t('track.default'));
    return parts.join(' · ') || (t('track.' + tr.type) + ' #' + tr.id);
  }
  function row(k, v, cls = '') { return `<div class="info-row"><div class="info-k">${esc(k)}</div><div class="info-v ${cls}">${v}</div></div>`; }
  function renderInfo() {
    const M = S.media, body = $('#info-body');
    if (!M.loaded) {
      body.innerHTML = `<div class="info-empty">${window.icon('info', 34)}<div>${esc(t('info.idle'))}</div><div style="margin-top:6px;font-size:11.5px">${esc(t('info.hint'))}</div></div>`;
      return;
    }
    const I = M.info || {};
    const vp = I['video-params'] || {}; const ap = I['audio-params'] || {};
    const hasVideo = !!(vp.w || I.width);
    const hdr = hdrInfo(vp);
    const hw = String(I['hwdec-current'] || M.hwdec || 'no');
    const hwOn = hw && hw !== 'no' && hw !== 'failed';
    let html = '';
    // 概览
    html += `<div class="info-sec"><h4>${window.icon('info', 14)}${esc(t('info.file'))}</h4>`;
    html += row(t('info.file'), esc(M.title));
    html += row(t('info.path'), esc(M.path), 'path');
    html += row(t('info.format'), esc(String(I['file-format'] || '').split(' ')[0] || '—'));
    html += row(t('info.size'), fmtSize(I['file-size']));
    html += row(t('info.duration'), fmtTime(M.duration));
    html += `</div>`;
    if (hasVideo) {
      const fps = Number(I['container-fps'] || I['est-video-fps'] || 0);
      html += `<div class="info-sec"><h4>${window.icon('video', 14)}${esc(t('info.video'))}</h4>`;
      html += row(t('info.codec'), esc(String(I['video-codec'] || vp.pixelformat || '—')) + (I['video-format'] ? ` <span class="pill-tag muted">${esc(String(I['video-format']).split(' ')[0])}</span>` : ''));
      html += row(t('info.resolution'), `${esc(String(I.width || vp.w || '—'))} × ${esc(String(I.height || vp.h || '—'))}` + (vp.dw && vp.dh ? ` <span style="color:var(--dim);font-size:11px">(${vp.dw}×${vp.dh})</span>` : ''));
      html += row(t('info.fps'), fps ? fps.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') + ' fps' : '—');
      html += row(t('info.bitdepth'), esc(bitDepthChroma(vp)));
      html += row(t('info.hdr'), `<span class="pill-tag ${hdr.cls}">${esc(hdr.label)}</span>`);
      html += row(t('info.hwdec'), `<span class="pill-tag ${hwOn ? 'ok' : 'muted'}">${esc(hwOn ? t('info.hwdecOn') : t('info.swdec'))}</span> <span class="mono" style="font-family:var(--mono);font-size:11px">${esc(hw)}</span>`);
      html += row(t('info.drops'), `${M.drops.dec || 0} / ${(M.drops.vo2 || M.drops.vo || 0)}`);
      html += row(t('info.color'), esc([vp.colormatrix || vp.primaries || vp.gamma].filter(Boolean).join(' / ') || '—'));
      html += `</div>`;
    }
    html += `<div class="info-sec"><h4>${window.icon('audio', 14)}${esc(t('info.audio'))}</h4>`;
    html += row(t('info.codec'), esc(String(I['audio-codec'] || ap.format || '—')));
    html += row(t('info.channels'), esc(String(ap.channels || I['audio-channel-count'] || '—')) + (ap['channel-count'] ? ` (${ap['channel-count']})` : ''));
    html += row(t('info.samplerate'), (ap.samplerate || I['audio-sample-rate']) ? `${ap.samplerate || I['audio-sample-rate']} Hz` : '—');
    const devList = Array.isArray(I['audio-device-list']) ? I['audio-device-list'] : [];
    const curDev = devList.find(d => d.name === I['audio-device']);
    html += row(t('info.output'), esc(curDev ? curDev.description : (I['audio-device'] || 'auto')));
    if (I['current-ao']) html += row('Audio Out', esc(I['current-ao']));
    html += `</div>`;
    // 轨道
    const auds = M.tracks.filter(x => x.type === 'audio');
    const subs = M.tracks.filter(x => x.type === 'subtitle');
    html += `<div class="info-sec"><h4>${window.icon('subtitles', 14)}${esc(t('info.tracks'))}</h4>`;
    html += row(t('info.audio'), auds.length ? auds.map((a, i) => `${a.selected ? '<span class="pill-tag ok">▶</span> ' : ''}#${a.id} ${esc(trackLabel(a))}`).join('<br>') : t('info.none'));
    html += row(t('info.subtitles'), subs.length ? subs.map(s => `${s.selected ? '<span class="pill-tag ok">▶</span> ' : ''}#${s.id} ${esc(trackLabel(s))}`).join('<br>') : t('info.none'));
    if (M.sidecars && M.sidecars.length) html += row(t('track.external'), M.sidecars.map(s => esc(s.name) + (s.encoding ? ` <span style="color:var(--dim)">(${esc(s.encoding)})</span>` : '')).join('<br>'));
    html += `</div>`;
    // 处理与章节
    html += `<div class="info-sec"><h4>${window.icon('settings', 14)}${esc(t('info.quality'))}</h4>`;
    html += row(t('info.tone'), esc(I['tone-mapping'] || S.settings.toneMapping));
    html += row(t('info.rotate'), `${M.rotate || 0}° · zoom ${Number(M.zoom || 0).toFixed(2)}`);
    html += row(t('info.crop'), M.crop ? esc(M.crop) : (M.panscan >= 0.99 ? esc(t('menu.aspectFill')) : '—'));
    html += row(t('info.speed'), `${(M.speed || 1).toFixed(2).replace(/\.?0+$/, '')}×`);
    html += row(t('info.buffered'), Math.round((M.buffered || 0) * 100) + '%');
    html += row(t('info.seekable'), I.seekable === false ? t('info.no') : t('info.yes'));
    html += `</div>`;
    if (M.chapters && M.chapters.length) {
      html += `<div class="info-sec"><h4>${window.icon('list', 14)}${esc(t('info.chapters'))}</h4>`;
      html += M.chapters.map((c, i) => `<button class="pop-item" data-chapter="${i}" style="width:100%;border-radius:0;padding:8px 12px"><span class="pi-main">${esc(c.title || (t('info.chapters') + ' ' + (i + 1)))}</span><span class="pi-sub">${fmtTime(c.time)}</span></button>`).join('');
      html += `</div>`;
    }
    body.innerHTML = html;
    $$('[data-chapter]', body).forEach(b => b.onclick = async () => { const ch = M.chapters[Number(b.dataset.chapter)]; if (ch) { await A.mpv.seek(Number(ch.time) || 0); } });
  }

  // ================= 媒体库 / 侧栏 =================
  function setView(v) {
    S.view = v;
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    $('#tools-library').classList.toggle('hidden', v !== 'library');
    $('#tools-queue').classList.toggle('hidden', v !== 'queue');
    $('#tools-recent').classList.toggle('hidden', v !== 'recent');
    if (v === 'recent') loadRecent();
    renderSideList();
    saveSession();
  }
  async function loadLibraryMeta() {
    try {
      const r = await A.library.libraries();
      S.lib.folders = r.folders || []; S.lib.stats = r.stats || null;
      renderFolders(); renderStats();
    } catch {}
  }
  function renderStats() {
    const st = S.lib.stats || {}; const n = st.total || 0;
    $('#lib-stats').textContent = `${n} ${t('lib.items')}`;
  }
  function renderFolders() {
    const box = $('#lib-folders');
    const cur = S.lib.query.folder;
    let html = `<button class="chip ${!cur ? 'active' : ''}" data-folder="">${esc(t('lib.allFolders'))}</button>`;
    for (const f of S.lib.folders) {
      html += `<span class="chip ${cur === f ? 'active' : ''}" data-folder="${esc(f)}" title="${esc(f)}">${esc(baseName(f))}<span class="x" data-remove-folder="${esc(f)}" title="${esc(t('lib.removeFolder'))}">×</span></span>`;
    }
    box.innerHTML = html;
    $$('.chip', box).forEach(c => {
      c.onclick = (e) => {
        const rem = e.target.closest('[data-remove-folder]');
        if (rem) { e.stopPropagation(); removeFolder(rem.dataset.removeFolder); return; }
        S.lib.query.folder = c.dataset.folder || ''; renderFolders(); queryLibrary(true);
      };
    });
  }
  async function removeFolder(f) {
    try { S.lib.folders = await A.library.removeFolder(f); if (S.lib.query.folder === f) S.lib.query.folder = ''; await loadLibraryMeta(); await queryLibrary(true); toast(S.settings.language === 'en' ? 'Folder removed from library (files kept)' : '已从媒体库移除该文件夹（磁盘文件未删除）', 'info'); } catch (e) { toast(e.message, 'err'); }
  }
  let searchTimer = null;
  function onSearchInput(v) { S.lib.query.search = v; clearTimeout(searchTimer); searchTimer = setTimeout(() => queryLibrary(true), 220); }

  async function queryLibrary(reset = true) {
    const q = S.lib.query; const reqId = ++S.libReq;
    S.lib.chunkLoading = true;
    try {
      const r = await A.library.list({ search: q.search, folder: q.folder, kind: q.kind, sort: q.sort, order: q.order, offset: 0, limit: 120 });
      if (reqId !== S.libReq) { S.lib.chunkLoading = false; return; }
      S.lib.total = r.total; S.lib.items = r.items || []; S.lib.loadedTotal = S.lib.items.length;
      S.lib.chunkLoading = false;
      renderSideList();
    } catch (e) { S.lib.chunkLoading = false; }
  }
  async function loadMoreChunk() {
    if (S.lib.chunkLoading || S.lib.loadedTotal >= S.lib.total) return;
    const q = S.lib.query; const reqId = S.libReq;
    S.lib.chunkLoading = true;
    try {
      const r = await A.library.list({ search: q.search, folder: q.folder, kind: q.kind, sort: q.sort, order: q.order, offset: S.lib.loadedTotal, limit: 160 });
      if (reqId !== S.libReq) return;
      S.lib.items = S.lib.items.concat(r.items || []); S.lib.loadedTotal = S.lib.items.length; S.lib.total = r.total;
      S.lib.chunkLoading = false;
      renderSideList();
    } catch { S.lib.chunkLoading = false; }
  }

  let listRaf = null;
  function renderSideList() {
    const box = $('#side-list');
    if (S.view === 'library') renderLibraryList(box);
    else if (S.view === 'queue') renderQueueList(box);
    else renderRecentList(box);
  }
  function rowHtml(item, { active = false, index = 0, view = 'library', removable = false } = {}) {
    const kindIco = item.kind === 'audio' ? 'music' : 'film';
    const dur = item.duration ? fmtTime(item.duration) : '';
    const sub = item.kind === 'audio' ? (t('lib.audio')) : `${fmtTime(0).slice(0, 0)}${item.ext ? item.ext.toUpperCase() + ' · ' : ''}${dirName(item.folder || item.path || '')}`;
    return `<div class="row ${active ? 'active' : ''}" data-idx="${index}" data-path="${esc(item.path || '')}" tabindex="0" role="option">
      <div class="row-ico ${item.kind === 'audio' ? 'audio' : ''}">${window.icon(kindIco, 19)}</div>
      <div class="row-main"><div class="row-title">${esc(item.title || baseName(item.path))}</div><div class="row-sub">${esc(sub)}</div></div>
      <div class="row-side"><span class="row-dur">${dur}</span><span class="row-idx">${view === 'library' ? '#' + pad2(index + 1, 3) : ''}</span>${removable ? `<button class="icon-btn tiny row-remove" data-remove="${index}" title="${esc(t('common.remove'))}">${window.icon('close', 13)}</button>` : ''}</div>
    </div>`;
  }
  function renderLibraryList(box) {
    if (S.lib.scanning && !S.lib.total && S.lib.scanning.matched === 0) {
      box.innerHTML = `<div class="side-empty"><div class="se-ico">${window.icon('refresh', 22)}</div><b>${esc(t('lib.scanning'))}</b><p>${esc(S.lib.scanning.current || '')}</p></div>`;
      return;
    }
    if (!S.lib.folders.length) {
      box.innerHTML = `<div class="side-empty"><div class="se-ico">${window.icon('library', 22)}</div><b>${esc(t('lib.emptyTitle'))}</b><p>${esc(t('lib.emptyDesc'))}</p><button class="btn primary small" id="empty-add-folder">${window.icon('plus', 15)} ${esc(t('lib.addFolder'))}</button></div>`;
      const b = $('#empty-add-folder'); if (b) b.onclick = () => addFolder();
      return;
    }
    if (!S.lib.total) {
      box.innerHTML = `<div class="side-empty"><div class="se-ico">${window.icon('search', 22)}</div><b>${esc(t('lib.searchEmpty'))}</b><p>${esc(t('lib.searchEmptyDesc'))}</p></div>`;
      return;
    }
    const curPath = S.media.path;
    let html = '<div class="list-spacer" style="height:' + (S.lib.total * 62) + 'px"><div class="list-inner">';
    for (let i = 0; i < S.lib.items.length; i++) {
      const it = S.lib.items[i];
      html += rowHtml(it, { active: it.path === curPath, index: i, view: 'library' }).replace('class="row ', 'style="position:absolute;left:0;right:0;top:' + (i * 62) + 'px" class="row ');
    }
    html += '</div></div>';
    box.innerHTML = html;
    bindRowEvents(box, 'library');
  }
  function renderQueueList(box) {
    if (!S.queue.length) {
      box.innerHTML = `<div class="side-empty"><div class="se-ico">${window.icon('list', 22)}</div><b>${esc(t('queue.empty'))}</b><p>${esc(t('queue.emptyDesc'))}</p></div>`;
      return;
    }
    let html = '';
    S.queue.forEach((q, i) => {
      const item = { path: q.path, title: q.title || baseName(q.path), kind: /\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|mka)$/i.test(q.path) ? 'audio' : 'video', ext: '', folder: q.isUrl ? q.path : dirName(q.path) };
      const row = rowHtml(item, { active: i === S.qIndex, index: i, view: 'queue', removable: true });
      html += row.replace('<div class="row-side">', i === S.qIndex ? `<div class="row-side"><span class="pill-tag ok">▶ ${esc(t('queue.now'))}</span>` : '<div class="row-side">');
    });
    box.innerHTML = html;
    bindRowEvents(box, 'queue');
  }
  function renderRecentList(box) {
    if (!S.recently.length) {
      box.innerHTML = `<div class="side-empty"><div class="se-ico">${window.icon('clock', 22)}</div><b>${esc(t('recent.empty'))}</b><p>${esc(t('recent.emptyDesc'))}</p></div>`;
      return;
    }
    let html = '';
    S.recently.forEach((r, i) => {
      const item = { path: r.path, title: r.title || baseName(r.path), kind: /\.(mp3|flac|wav|m4a|aac|ogg|opus|wma|mka)$/i.test(r.path) ? 'audio' : 'video', duration: r.duration, ext: '', folder: dirName(r.path) };
      html += rowHtml(item, { active: r.path === S.media.path, index: i, view: 'recent' });
    });
    box.innerHTML = html;
    bindRowEvents(box, 'recent');
  }
  function bindRowEvents(box, view) {
    $$('.row', box).forEach(row => {
      row.onclick = (e) => {
        const rm = e.target.closest('[data-remove]');
        if (rm) { e.stopPropagation(); removeQueueItem(Number(rm.dataset.remove)); return; }
        S.lib.selected = row.dataset.path || null;
      };
      row.ondblclick = () => { const i = Number(row.dataset.idx); playRow(view, i); };
      row.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); playRow(view, Number(row.dataset.idx)); return; }
        if (view === 'queue' && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault(); e.stopPropagation();
          const from = Number(row.dataset.idx); const to = from + (e.key === 'ArrowUp' ? -1 : 1);
          if (to < 0 || to >= S.queue.length) return;
          moveQueueItem(from, to, e.key === 'ArrowDown');
          const again = box.querySelector('.row[data-idx="' + to + '"]'); if (again) again.focus();
        }
      };
      row.oncontextmenu = (e) => { e.preventDefault(); rowMenu(e, view, row.dataset.path, Number(row.dataset.idx)); };
    });
    if (view === 'queue') {
      // 队列拖拽排序（HTML5 拖放），同时支持 Alt+↑/↓ 键盘调整顺序
      let dragFrom = -1;
      $$('.row', box).forEach(row => {
        row.draggable = true;
        row.ondragstart = (e) => {
          dragFrom = Number(row.dataset.idx); S.ui.queueDrag = dragFrom;
          row.classList.add('dragging');
          if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch {} }
        };
        row.ondragover = (e) => {
          if (dragFrom < 0) return;
          e.preventDefault();
          const r = row.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2;
          $$('.row', box).forEach(x => x.classList.remove('drag-top', 'drag-bottom'));
          if (Number(row.dataset.idx) !== dragFrom) row.classList.add(after ? 'drag-bottom' : 'drag-top');
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        };
        row.ondrop = (e) => {
          e.preventDefault(); e.stopPropagation();
          const to = Number(row.dataset.idx); const r = row.getBoundingClientRect(); const after = e.clientY > r.top + r.height / 2;
          const from = dragFrom; dragFrom = -1;
          $$('.row', box).forEach(x => x.classList.remove('drag-top', 'drag-bottom', 'dragging'));
          if (from >= 0 && to >= 0 && from !== to) moveQueueItem(from, to, after);
        };
        row.ondragend = () => { dragFrom = -1; $$('.row', box).forEach(x => x.classList.remove('drag-top', 'drag-bottom', 'dragging')); };
      });
    }
    if (view === 'library') {
      box.onscroll = () => { if (box.scrollTop + box.clientHeight > box.scrollHeight - 900) loadMoreChunk(); };
    } else box.onscroll = null;
  }
  async function playRow(view, i) {
    if (view === 'library') { const it = S.lib.items[i]; if (it) await openPaths([it.path], { append: true }); }
    else if (view === 'queue') { await playQueueIndex(i); }
    else if (view === 'recent') { const r = S.recently[i]; if (r) await openPaths([r.path]); }
  }
  async function removeQueueItem(i) {
    if (i < 0 || i >= S.queue.length) return;
    const wasCur = i === S.qIndex;
    S.queue.splice(i, 1);
    if (i < S.qIndex) S.qIndex--;
    else if (wasCur) { S.qIndex = Math.min(i, S.queue.length - 1); if (S.queue.length) await playQueueIndex(S.qIndex); else { await stopPlayback(); } }
    setQueueUI(); saveSession(); renderSideList();
  }
  function moveQueueItem(from, to, after) {
    if (from < 0 || from >= S.queue.length || to < 0 || to >= S.queue.length) return;
    const cur = S.queue[S.qIndex] || null;
    let insert = to + (after ? 1 : 0);
    const [item] = S.queue.splice(from, 1);
    if (from < insert) insert--;
    if (insert < 0) insert = 0; if (insert > S.queue.length) insert = S.queue.length;
    S.queue.splice(insert, 0, item);
    if (cur) { const ni = S.queue.indexOf(cur); if (ni >= 0) S.qIndex = ni; }
    setQueueUI(); renderSideList(); saveSession();
  }
  async function stopPlayback() {
    try { await A.mpv.stop(); } catch {}
    S.media.loaded = false; S.media.path = ''; S.media.title = ''; S.media.time = 0; S.media.duration = 0;
    document.body.classList.add('no-media'); $('#empty-state').style.display = ''; $('#click-layer').classList.add('hidden'); $('#now-title').textContent = '';
    renderInfo(); renderSideList();
  }
  function rowMenu(e, view, path, idx) {
    const items = [];
    if (view === 'queue') {
      items.push({ label: t('tip.play'), ico: 'play', fn: () => playQueueIndex(idx) });
      items.push({ label: t('common.remove'), ico: 'close', fn: () => removeQueueItem(idx) });
    } else {
      items.push({ label: t('tip.play'), ico: 'play', fn: () => (view === 'library' ? openPaths([path], { append: true }) : playRow('recent', idx)) });
      items.push({ label: S.settings.language === 'en' ? 'Append to queue' : '添加到队列', ico: 'list', fn: () => { S.queue.push({ path, title: baseName(path) }); setQueueUI(); saveSession(); toast(S.settings.language === 'en' ? 'Added to queue' : '已添加到队列'); } });
      if (!/^https?:\/\//i.test(path)) items.push({ label: S.settings.language === 'en' ? 'Show in Explorer' : '在文件夹中显示', ico: 'folder', fn: () => A.app.showInFolder(path) });
      if (view === 'recent') items.push({ label: S.settings.language === 'en' ? 'Remove from recent' : '从最近播放移除', ico: 'trash', fn: async () => { await A.library.removeFromRecent(path); loadRecent(); } });
      items.push({ sep: true });
      items.push({ label: S.settings.language === 'en' ? 'Clear saved position' : '清除该文件的播放进度', ico: 'reset', fn: async () => { await A.library.clearState(path); toast(S.settings.language === 'en' ? 'Saved position cleared' : '已清除播放进度'); } });
    }
    openPopoverAt(e.clientX, e.clientY, items);
  }

  async function loadRecent() { try { S.recently = await A.library.recent(80); } catch { S.recently = []; } if (S.view === 'recent') renderSideList(); }

  // 扫描
  async function addFolder() {
    try {
      const r = await A.library.addFolder();
      if (!r) return;
      await loadLibraryMeta();
      await scanFolder(r.folder);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function scanFolder(folder) {
    if (S.lib.scanning) return;
    S.lib.scanning = { folder, visited: 0, matched: 0, current: '' };
    renderScanBox();
    if (S.view === 'library') renderSideList();
    try {
      const res = await A.library.scan(folder);
      toast(t('lib.scanDone', { matched: res.matched, added: res.added, updated: res.updated }), res.cancelled ? 'warn' : 'info', 4200);
    } catch (e) { toast(t('lib.scanFailed', { msg: e.message }), 'err', 5000); }
    S.lib.scanning = null; renderScanBox();
    await loadLibraryMeta(); await queryLibrary(true);
    if (S.view === 'recent') loadRecent();
  }
  function renderScanBox() {
    const foot = $('#side-foot');
    if (!S.lib.scanning) { foot.innerHTML = ''; return; }
    const sc = S.lib.scanning;
    foot.innerHTML = `<div class="scan-box"><div class="scan-top"><span>${esc(t('lib.scanning'))} ${sc.matched} ${esc(t('lib.items'))}</span><button class="btn ghost small" id="scan-cancel" style="height:24px;padding:0 8px">${esc(t('common.cancel'))}</button></div><div class="scan-bar"></div><div class="scan-cur" style="margin-top:6px">${esc(sc.current || sc.folder)}</div></div>`;
    $('#scan-cancel').onclick = () => A.library.cancel();
  }

  // ================= 弹出菜单 =================
  function closePopover() {
    if (S.ui.popover && S.ui.popover.el) S.ui.popover.el.remove();
    S.ui.popover = null;
  }
  function popoverItemsHtml(items) {
    return items.map((it, i) => {
      if (it.sep) return '<div class="pop-sep"></div>';
      if (it.head) return `<div class="pop-head">${esc(it.head)}</div>`;
      return `<button class="pop-item ${it.active ? 'active' : ''} ${it.disabled ? 'disabled' : ''}" data-pi="${i}">
        <span class="pi-check">${it.active ? window.icon('check', 15) : ''}</span>
        <span class="pi-main">${esc(it.label)}${it.sub ? ` <span class="pi-sub">${esc(it.sub)}</span>` : ''}</span>
        ${it.toggle != null ? `<span class="pop-toggle ${it.toggle ? 'on' : ''}">${it.toggle ? 'ON' : 'OFF'}</span>` : ''}
        ${it.badge ? `<span class="pi-sub">${esc(it.badge)}</span>` : ''}
      </button>`;
    }).join('');
  }
  function bindPopoverItems(el, items) {
    $$('[data-pi]', el).forEach(b => b.onclick = async (e) => {
      e.stopPropagation();
      const it = items[Number(b.dataset.pi)];
      if (!it || it.disabled) return;
      if (it.keepOpen) { await it.fn(); return; }
      closePopover();
      try { await it.fn(); } catch (err) { toast(err.message || String(err), 'err'); }
    });
  }
  function openPopoverAt(x, y, items, width) {
    closePopover();
    const el = document.createElement('div'); el.className = 'popover';
    if (width) el.style.minWidth = width + 'px';
    el.innerHTML = popoverItemsHtml(items);
    document.body.appendChild(el);
    const r = el.getBoundingClientRect();
    el.style.left = clamp(x, 8, window.innerWidth - r.width - 8) + 'px';
    el.style.top = clamp(y, 8, window.innerHeight - r.height - 8) + 'px';
    S.ui.popover = { el, items };
    bindPopoverItems(el, items);
    S.ui.popoverClose = () => {};
  }
  function openPopover(anchor, items, width) {
    const r = anchor.getBoundingClientRect();
    const el = document.createElement('div'); el.className = 'popover';
    if (width) el.style.minWidth = width + 'px';
    el.innerHTML = popoverItemsHtml(items);
    document.body.appendChild(el);
    const pr = el.getBoundingClientRect();
    let left = clamp(r.left + r.width / 2 - pr.width / 2, 8, window.innerWidth - pr.width - 8);
    let top = r.top - pr.height - 8;
    if (top < 8) top = Math.min(window.innerHeight - pr.height - 8, r.bottom + 8);
    el.style.left = left + 'px'; el.style.top = top + 'px';
    S.ui.popover = { el, items };
    bindPopoverItems(el, items);
  }

  // 各菜单构建
  function subtitleMenu(e) {
    const M = S.media; const items = [];
    items.push({ head: t('menu.subtitle') });
    items.push({ label: t('menu.subOff'), active: M.sid === 'no' || M.sid === false || M.sid == null, fn: async () => { await A.mpv.setProp('sid', 'no'); osd(t('osd.subOff')); } });
    for (const tr of M.tracks.filter(x => x.type === 'subtitle')) {
      items.push({ label: '#' + tr.id + ' ' + trackLabel(tr), active: M.sid === tr.id, badge: tr.external ? t('track.external') : '', fn: async () => { await A.mpv.setProp('sid', tr.id); osd(t('osd.subOn', { v: trackLabel(tr) })); } });
    }
    items.push({ sep: true });
    items.push({ label: t('menu.loadSub'), ico: 'filePlus', fn: async () => { const r = await A.mpv.addSubtitle(); if (r) { toast(baseName(r.path) + ' · ' + r.encoding); } } });
    items.push({ head: t('osd.subDelay', { v: Math.round((M.subDelay || 0) * 1000) }) });
    items.push({ label: t('menu.subDelayMinus'), fn: async () => { const v = clamp((M.subDelay || 0) - 0.1, -60, 60); await A.mpv.setProp('sub-delay', +v.toFixed(3)); osd(t('osd.subDelay', { v: Math.round(v * 1000) })); } });
    items.push({ label: t('menu.subDelayPlus'), fn: async () => { const v = clamp((M.subDelay || 0) + 0.1, -60, 60); await A.mpv.setProp('sub-delay', +v.toFixed(3)); osd(t('osd.subDelay', { v: Math.round(v * 1000) })); } });
    items.push({ label: t('menu.subDelayReset'), fn: async () => { await A.mpv.setProp('sub-delay', 0); osd(t('osd.subDelay', { v: 0 })); } });
    openPopover($('#btn-sub'), items);
  }
  function audioMenu(e) {
    const M = S.media, I = M.info, st = S.settings; const items = [];
    items.push({ head: t('menu.audio') });
    items.push({ label: t('menu.audioOff'), active: M.aid === 'no', fn: async () => { await A.mpv.setProp('aid', 'no'); } });
    for (const tr of M.tracks.filter(x => x.type === 'audio')) items.push({ label: '#' + tr.id + ' ' + trackLabel(tr), active: M.aid === tr.id, fn: async () => { await A.mpv.setProp('aid', tr.id); osd(t('osd.audioOn', { v: trackLabel(tr) })); } });
    items.push({ sep: true });
    items.push({ head: t('menu.audioDevice') });
    items.push({ label: t('menu.audioDeviceAuto'), active: (st.audioDevice || 'auto') === 'auto', fn: async () => { S.settings.audioDevice = await A.settings.set('audioDevice', 'auto'); } });
    for (const d of (Array.isArray(I['audio-device-list']) ? I['audio-device-list'] : [])) {
      if (d.name === 'auto') continue;
      items.push({ label: d.description || d.name, active: st.audioDevice === d.name, fn: async () => { S.settings.audioDevice = await A.settings.set('audioDevice', d.name); } });
    }
    items.push({ sep: true });
    items.push({ head: t('menu.audioEffects') });
    items.push({ label: t('menu.normalize'), toggle: !!st.volumeNormalize, keepOpen: true, fn: async () => { S.settings.volumeNormalize = await A.settings.set('volumeNormalize', !S.settings.volumeNormalize); refreshPopoverItems($('#btn-audio'), audioMenuItems()); } });
    items.push({ label: t('menu.night'), toggle: !!st.nightMode, keepOpen: true, fn: async () => { S.settings.nightMode = await A.settings.set('nightMode', !S.settings.nightMode); refreshPopoverItems($('#btn-audio'), audioMenuItems()); } });
    for (const [k, lk] of [['off', 'menu.eqOff'], ['pop', 'menu.eqPop'], ['rock', 'menu.eqRock'], ['vocal', 'menu.eqVocal'], ['bass', 'menu.eqBass']]) {
      items.push({ label: t('menu.eq') + ' · ' + t(lk), active: (st.eqPreset || 'off') === k, keepOpen: true, fn: async () => { S.settings.eqPreset = await A.settings.set('eqPreset', k); refreshPopoverItems($('#btn-audio'), audioMenuItems()); } });
    }
    items.push({ sep: true });
    items.push({ head: t('osd.audioDelay', { v: Math.round((M.audioDelay || 0) * 1000) }) });
    items.push({ label: t('menu.audioDelayMinus'), fn: async () => { const v = clamp((M.audioDelay || 0) - 0.05, -5, 5); await A.mpv.setProp('audio-delay', +v.toFixed(3)); osd(t('osd.audioDelay', { v: Math.round(v * 1000) })); } });
    items.push({ label: t('menu.audioDelayPlus'), fn: async () => { const v = clamp((M.audioDelay || 0) + 0.05, -5, 5); await A.mpv.setProp('audio-delay', +v.toFixed(3)); osd(t('osd.audioDelay', { v: Math.round(v * 1000) })); } });
    items.push({ label: t('menu.audioDelayReset'), fn: async () => { await A.mpv.setProp('audio-delay', 0); osd(t('osd.audioDelay', { v: 0 })); } });
    openPopover($('#btn-audio'), items, 260);
  }
  function audioMenuItems() { return []; }
  function refreshPopoverItems(anchor, _ignored) {
    // 重新打开同一菜单以反映开关状态
    closePopover(); audioMenu();
  }
  // 按目标比例计算居中裁剪矩形（源码像素），供 mpv 的 video-crop 使用；已考虑 90°/270° 旋转
  function computeCropRect(ratioStr) {
    const I = (S.media && S.media.info) || {};
    const W = Number(I.width) || 0, H = Number(I.height) || 0;
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(ratioStr || ''));
    if (!W || !H || !m) return '';
    const A = Number(m[1]) / Number(m[2]);
    if (!(A > 0)) return '';
    const rot = (((Number(S.media.rotate) || 0) % 360) + 360) % 360;
    const turned = (rot === 90 || rot === 270);
    const dW = turned ? H : W, dH = turned ? W : H;
    let cw, ch;
    if (dW / dH > A) { ch = dH; cw = Math.round(dH * A); } else { cw = dW; ch = Math.round(dW / A); }
    cw = Math.max(2, cw - (cw % 2)); ch = Math.max(2, ch - (ch % 2));
    const dx = Math.floor((dW - cw) / 2), dy = Math.floor((dH - ch) / 2);
    const sw = turned ? ch : cw, sh = turned ? cw : ch;
    const sx = turned ? dy : dx, sy = turned ? dx : dy;
    return `${sw}x${sh}+${Math.max(0, sx)}+${Math.max(0, sy)}`;
  }
  function videoMenu() {
    const M = S.media, st = S.settings; const items = [];
    items.push({ head: t('menu.video') });
    items.push({ label: t('menu.rotateL'), ico: 'rotateL', fn: async () => { const n = await A.mpv.rotate(-90); osd(t('osd.rotate', { v: n })); } });
    items.push({ label: t('menu.rotateR'), ico: 'rotateR', fn: async () => { const n = await A.mpv.rotate(90); osd(t('osd.rotate', { v: n })); } });
    items.push({ label: t('menu.flipH'), ico: 'flipH', fn: async () => { await A.mpv.flip('h'); } });
    items.push({ label: t('menu.flipV'), ico: 'flipV', fn: async () => { await A.mpv.flip('v'); } });
    items.push({ sep: true });
    items.push({ label: t('menu.zoomIn') + '  +', fn: async () => { const z = await A.mpv.zoom(0.1); osd(t('osd.zoom', { v: (+z).toFixed(2) })); } });
    items.push({ label: t('menu.zoomOut') + '  −', fn: async () => { const z = await A.mpv.zoom(-0.1); osd(t('osd.zoom', { v: (+z).toFixed(2) })); } });
    items.push({ label: t('menu.zoomReset'), fn: async () => { await A.mpv.setProp('video-zoom', 0); osd(t('osd.zoom', { v: '0.00' })); } });
    items.push({ sep: true });
    items.push({ head: t('menu.aspect') });
    for (const [v, key] of [['no', 'menu.aspectAuto'], ['16:9', 'menu.aspect169'], ['4:3', 'menu.aspect43'], ['2.35:1', 'menu.aspect235'], ['1:1', 'menu.aspect1']]) {
      items.push({ label: t(key), active: (M.aspect || 'no') === v && !(v === 'no' && M.panscan >= 0.99), fn: async () => { try { await A.mpv.setProp('panscan', 0); } catch {} await A.mpv.setProp('video-aspect-override', v); osd(t('osd.aspect', { v: t(key) })); } });
    }
    // 填充：保持比例放大到铺满窗口，超出部分自动裁掉（mpv panscan=1）
    items.push({ label: t('menu.aspectFill'), active: (M.panscan >= 0.99), fn: async () => {
      const on = !(M.panscan >= 0.99);
      try { await A.mpv.setProp('video-aspect-override', 'no'); } catch {}
      await A.mpv.setProp('panscan', on ? 1 : 0);
      osd(t('osd.aspect', { v: t(on ? 'menu.aspectFill' : 'menu.aspectAuto') }));
    } });
    items.push({ sep: true });
    items.push({ head: t('menu.crop') });
    items.push({ label: t('menu.cropOff'), active: !M.crop, fn: async () => { await A.mpv.setProp('video-crop', ''); M.crop = ''; osd(t('osd.cropOff')); } });
    for (const [r, key] of [['16:9', 'menu.aspect169'], ['4:3', 'menu.aspect43'], ['21:9', 'menu.crop219'], ['2.35:1', 'menu.aspect235'], ['1:1', 'menu.aspect1']]) {
      items.push({ label: t(key), fn: async () => {
        const rect = computeCropRect(r);
        if (!rect) { toast(t('osd.cropNoVideo'), 'warn'); return; }
        try { await A.mpv.setProp('video-crop', rect); M.crop = rect; osd(t('osd.crop', { v: `${r} · ${rect}` })); } catch (e) { toast(String((e && e.message) || e), 'err'); }
      } });
    }
    items.push({ sep: true });
    items.push({ label: t('menu.deinterlace'), toggle: !!st.deinterlace, fn: async () => { S.settings.deinterlace = await A.settings.set('deinterlace', !st.deinterlace); } });
    items.push({ label: t('menu.resetPicture'), ico: 'reset', fn: async () => { await A.settings.setMany({ brightness: 0, contrast: 0, saturation: 0, gamma: 0 }); S.settings = await A.settings.all(); } });
    openPopover($('#btn-video'), items, 240);
  }
  function speedMenu() {
    const items = [{ head: t('menu.speed') }];
    for (const sp of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]) {
      items.push({ label: sp.toFixed(2).replace(/\.?0+$/, '') + '×', active: Math.abs((S.media.speed || 1) - sp) < 0.01, fn: async () => { const v = await A.mpv.speed(sp); osd(t('osd.speed', { v })); } });
    }
    items.push({ sep: true });
    items.push({ label: t('menu.speedReset'), fn: async () => { await A.mpv.speed(1); osd(t('osd.speedReset')); } });
    items.push({ label: t('menu.frameBack'), fn: async () => { await A.mpv.frameBack(); } });
    items.push({ label: t('menu.frameStep'), fn: async () => { await A.mpv.frameStep(); } });
    openPopover($('#btn-speed'), items);
  }

  // ================= 动作 =================
  async function togglePause() { if (!S.media.loaded) return; try { await A.mpv.togglePause(); } catch {} }
  async function seekRel(d) { if (!S.media.loaded) return; try { await A.mpv.seekRelative(d); osd(t('osd.seek', { t: fmtTime((S.media.time || 0) + d) }), 800); } catch {} }
  async function seekAbs(tm) { if (!S.media.loaded) return; try { await A.mpv.seek(tm); osd(t('osd.seek', { t: fmtTime(tm) }), 800); } catch {} }
  async function setVol(v, show = true) { const x = clamp(Math.round(v), 0, 130); try { await A.mpv.volume(x); S.media.volume = x; updateVolumeUI(); if (show) osd(t('osd.volume', { v: x }), 800); } catch {} }
  async function toggleMute() { try { await A.mpv.mute(!S.media.mute); osd(!S.media.mute ? t('osd.muted') : t('osd.unmuted'), 800); } catch {} }
  async function changeSpeed(delta) { const cur = S.media.speed || 1; const steps = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]; let idx = steps.findIndex(s => s >= cur - 0.01); idx = clamp(idx + delta, 0, steps.length - 1); const v = await A.mpv.speed(steps[idx]); osd(t('osd.speed', { v })); }
  async function doScreenshot() {
    if (!S.media.loaded) return;
    try {
      const r = await A.mpv.screenshot();
      toast(t('osd.screenshot', { name: baseName(r.path) }), 'info', 3600);
      osd(t('osd.screenshot', { name: baseName(r.path) }), 1800);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function abCycle() {
    if (!S.media.loaded) return;
    try {
      const M = S.media;
      if (M.abA == null) { const r = await A.mpv.abLoop('a'); M.abA = r.a; osd(t('osd.abA', { t: fmtTime(r.a) })); }
      else if (M.abB == null) { const r = await A.mpv.abLoop('b'); M.abB = r.b; osd(t('osd.abB', { t: fmtTime(r.b) })); }
      else { await A.mpv.abLoop('clear'); M.abA = null; M.abB = null; osd(t('osd.abClear')); }
      updateAbUI();
    } catch {}
  }
  async function toggleFs() { try { const st = await A.win.fullscreenToggle(); onWinState(st); } catch {} }
  function onWinState(st) {
    S.ui.fs = !!st.fullscreen; S.ui.alwaysOnTop = !!st.alwaysOnTop;
    document.body.classList.toggle('fs', S.ui.fs);
    $('#btn-fs').innerHTML = window.icon(S.ui.fs ? 'exitFullscreen' : 'fullscreen', 20);
    $('#btn-fs').title = S.ui.fs ? t('tip.exitFullscreen') : t('tip.fullscreen');
    $('#btn-top').classList.toggle('on', S.ui.alwaysOnTop || !!S.settings.alwaysOnTop);
    $('#btn-max').innerHTML = window.icon(st.maximized ? 'restore' in window.ICONS ? 'restore' : 'max' : 'max', 16);
    if (S.ui.fs) resetIdle(); else { document.body.classList.remove('idle'); clearTimeout(S.ui.idleTimer); }
    setTimeout(reportRect, 80); setTimeout(reportRect, 380);
  }
  function resetIdle() {
    document.body.classList.remove('idle');
    clearTimeout(S.ui.idleTimer);
    if (S.ui.fs && !S.media.paused) S.ui.idleTimer = setTimeout(() => { document.body.classList.add('idle'); if (S.ui.popover) closePopover(); }, Math.max(1200, (Number(S.settings.autoHideDelaySec) || 3) * 1000));
  }

  // ================= 模态框 =================
  function closeModal() {
    if (S.ui.modal && S.ui.modal.el) S.ui.modal.el.remove();
    S.ui.modal = null; S.cfgQuery = '';
  }
  function modalShell(cls, title, iconName, bodyHtml, footHtml = '') {
    closeModal();
    const ov = document.createElement('div'); ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true"><div class="modal-head"><div class="mh-ico">${window.icon(iconName, 20)}</div><h2>${esc(title)}</h2><button class="icon-btn" data-close-modal>${window.icon('close', 20)}</button></div><div class="modal-body">${bodyHtml}</div>${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ''}</div>`;
    document.body.appendChild(ov);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) closeModal(); });
    $$('[data-close-modal]', ov).forEach(b => b.onclick = closeModal);
    S.ui.modal = { el: ov };
    return ov;
  }
  function confirmDialog(title, message) {
    return new Promise((resolve) => {
      const ov = modalShell('small', title, 'alert', `<p class="form-hint" style="font-size:13.5px;margin:0 0 6px">${esc(message)}</p>`, `<span class="flex1"></span><button class="btn" id="cf-no">${esc(t('common.cancel'))}</button><button class="btn primary" id="cf-yes">${esc(t('common.ok'))}</button>`);
      const done = (v) => { ov.remove(); S.ui.modal = null; resolve(v); };
      $('#cf-no', ov).onclick = () => done(false);
      $('#cf-yes', ov).onclick = () => done(true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(false); });
    });
  }

  function settingControl(def) {
    const v = S.settings[def.key];
    const lang = S.settings.language || 'zh';
    if (def.type === 'bool') return `<button class="switch" role="switch" aria-checked="${!!v}" data-setkey="${def.key}" data-settype="bool" aria-label="${esc(def[lang])}"></button>`;
    if (def.type === 'select') {
      const opts = def.options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(lang === 'zh' ? o.zh : o.en)}</option>`).join('');
      return `<select data-setkey="${def.key}" data-settype="select" aria-label="${esc(def[lang])}">${opts}</select>`;
    }
    if (def.type === 'number') {
      return `<input type="range" min="${def.min}" max="${def.max}" step="${def.step}" value="${Number(v)}" data-setkey="${def.key}" data-settype="number" aria-label="${esc(def[lang])}"><input type="number" class="cfg-num" min="${def.min}" max="${def.max}" step="${def.step}" value="${Number(v)}" data-setnum="${def.key}"><span style="font-size:11px;color:var(--dim);width:22px;text-align:right">${esc(def.unit || '')}</span>`;
    }
    if (def.kind === 'folder') return `<div class="cfg-path"><span title="${esc(v)}">${esc(v)}</span><button class="btn small" data-pickdir="${def.key}">${esc(t('cfg.chooseDir'))}</button></div>`;
    return `<span style="font-size:12px;color:var(--muted);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(v)}">${esc(v)}</span>`;
  }
  function renderSettingsList() {
    const root = $('#cfg-list'); if (!root) return;
    const lang = S.settings.language || 'zh';
    const q = S.cfgQuery.trim().toLowerCase();
    const searching = !!q;
    const rows = S.schema.filter(d => {
      if (!searching && S.cfgGroup !== 'all' && d.group !== S.cfgGroup) return false;
      if (!searching) return true;
      return (String(d[lang]) + ' ' + String(d['desc' + (lang === 'zh' ? 'Zh' : 'En')] || '') + ' ' + d.key).toLowerCase().includes(q);
    });
    if (!rows.length) { root.innerHTML = `<div class="cfg-empty">${esc(t('cfg.noResults'))}</div>`; return; }
    let html = ''; let lastGroup = '';
    for (const def of rows) {
      if ((S.cfgGroup === 'all' || searching) && def.group !== lastGroup) {
        lastGroup = def.group; const g = S.groups.find(x => x.id === def.group);
        html += `<div class="cfg-group-title">${esc(g ? g[lang] : def.group)}</div>`;
      }
      const desc = def['desc' + (lang === 'zh' ? 'Zh' : 'En')] || '';
      html += `<div class="cfg-row"><div class="cfg-info"><div class="cfg-label">${esc(def[lang])}</div><div class="cfg-desc">${esc(desc)}</div></div><div class="cfg-ctl">${settingControl(def)}</div></div>`;
    }
    root.innerHTML = html;
    // 绑定
    $$('[data-settype]', root).forEach(el => {
      const key = el.dataset.setkey, type = el.dataset.settype;
      if (type === 'bool') el.onclick = async () => { const nv = el.getAttribute('aria-checked') !== 'true'; await applySettingFromUI(key, nv); el.setAttribute('aria-checked', String(nv)); };
      if (type === 'select') el.onchange = async () => { await applySettingFromUI(key, el.value); };
      if (type === 'number') el.oninput = async () => { await applySettingFromUI(key, Number(el.value)); const num = root.querySelector(`[data-setnum="${key}"]`); if (num) num.value = el.value; };
    });
    $$('[data-setnum]', root).forEach(el => {
      el.onchange = async () => { const key = el.dataset.setnum; const f = S.schema.find(x => x.key === key); const v = clamp(Number(el.value) || 0, f.min, f.max); el.value = v; await applySettingFromUI(key, v); const rng = root.querySelector(`[data-setkey="${key}"]`); if (rng) rng.value = v; };
    });
    $$('[data-pickdir]', root).forEach(b => b.onclick = async () => { try { const d = await A.dialog.chooseDirectory(S.settings[b.dataset.pickdir]); if (d) { await applySettingFromUI(b.dataset.pickdir, d); renderSettingsList(); } } catch (e) { toast(e.message, 'err'); } });
  }
  async function applySettingFromUI(key, value) {
    try {
      const v = await A.settings.set(key, value);
      S.settings[key] = v;
      applyAppearance();
      applyStaticText();
      if (key === 'language' || key === 'accent' || key === 'theme') renderSettingsModalStatic();
      if (key === 'language') { renderInfo(); renderFolders(); renderStats(); renderSideList(); updatePlayBtn(); updateVolumeUI(); const g = $('#cfg-cats'); if (g) renderCfgCats(); }
    } catch (e) { toast(e.message, 'err'); }
  }
  function renderCfgCats() {
    const box = $('#cfg-cats'); if (!box) return;
    const lang = S.settings.language || 'zh';
    let html = `<button class="cfg-cat ${S.cfgGroup === 'all' ? 'active' : ''}" data-cat="all">${window.icon('list', 16)}${esc(lang === 'zh' ? '全部' : 'All')}</button>`;
    for (const g of S.groups) html += `<button class="cfg-cat ${S.cfgGroup === g.id ? 'active' : ''}" data-cat="${g.id}">${window.icon('chevronRight', 15)}${esc(g[lang])}</button>`;
    box.innerHTML = html;
    $$('.cfg-cat', box).forEach(b => b.onclick = () => { S.cfgGroup = b.dataset.cat; S.cfgQuery = ''; const inp = $('#cfg-search-input'); if (inp) inp.value = ''; renderCfgCats(); renderSettingsList(); });
  }
  function renderSettingsModalStatic() {
    const el = S.ui.modal && S.ui.modal.el; if (!el) return;
    const h2 = $('.modal-head h2', el); if (h2) h2.textContent = t('cfg.title');
    const inp = $('#cfg-search-input', el); if (inp) inp.placeholder = t('cfg.search');
    const exp = $('#cfg-export', el), imp = $('#cfg-import', el), rst = $('#cfg-reset', el);
    if (exp) exp.textContent = t('cfg.export'); if (imp) imp.textContent = t('cfg.import'); if (rst) rst.textContent = t('cfg.reset');
    renderCfgCats(); renderSettingsList();
  }
  async function openSettings() {
    const ov = modalShell('', t('cfg.title'), 'settings',
      `<div class="cfg-side" id="cfg-cats"></div><div class="cfg-main"><div class="cfg-search"><div class="cfg-search-box">${window.icon('search', 18)}<input id="cfg-search-input" type="text" placeholder="${esc(t('cfg.search'))}" spellcheck="false"><button class="icon-btn tiny" id="cfg-search-clear">${window.icon('close', 14)}</button></div></div><div class="cfg-list" id="cfg-list"></div></div>`,
      `<button class="btn ghost small" id="cfg-export">${window.icon('external', 15)} ${esc(t('cfg.export'))}</button><button class="btn ghost small" id="cfg-import">${window.icon('filePlus', 15)} ${esc(t('cfg.import'))}</button><button class="btn ghost small" id="cfg-reset">${window.icon('reset', 15)} ${esc(t('cfg.reset'))}</button><span class="flex1"></span><button class="btn primary small" data-close-modal>${esc(t('cfg.close'))}</button>`);
    S.cfgGroup = 'all'; S.cfgQuery = '';
    renderCfgCats(); renderSettingsList();
    const inp = $('#cfg-search-input', ov);
    inp.oninput = () => { S.cfgQuery = inp.value; renderSettingsList(); };
    $('#cfg-search-clear', ov).onclick = () => { inp.value = ''; S.cfgQuery = ''; renderSettingsList(); inp.focus(); };
    $('#cfg-export', ov).onclick = async () => { try { const p = await A.settings.export(); if (p) toast(t('cfg.exported', { path: p })); } catch (e) { toast(e.message, 'err'); } };
    $('#cfg-import', ov).onclick = async () => { try { const r = await A.settings.import(); if (r) { S.settings = await A.settings.all(); applyAppearance(); applyStaticText(); renderCfgCats(); renderSettingsList(); onWinState(await A.win.state()); toast(t('cfg.imported', { n: r.applied })); } } catch (e) { toast(e.message, 'err'); } };
    $('#cfg-reset', ov).onclick = async () => {
      if (!(await confirmDialog(t('cfg.reset'), t('cfg.resetConfirm')))) { openSettingsNoResetReturn(); return; }
      try { S.settings = await A.settings.reset(); applyAppearance(); applyStaticText(); renderCfgCats(); renderSettingsList(); onWinState(await A.win.state()); toast(t('cfg.resetDone')); } catch (e) { toast(e.message, 'err'); }
    };
    setTimeout(() => inp.focus(), 60);
  }
  function openSettingsNoResetReturn() { openSettings(); }

  const SHORTCUTS = [
    ['Space', '播放 / 暂停', 'Play / pause'], ['← / →', '快退 / 快进', 'Seek back / forward'], ['Ctrl+← / Ctrl+→', '上一项 / 下一项', 'Previous / next'], ['↑ / ↓', '音量 ±5%', 'Volume ±5%'],
    ['Shift+← / Shift+→', '精确快退 / 快进 1 秒', 'Seek 1 s back / forward'], ['A / B / Shift+A', 'A-B 循环：起点 / 终点 / 清除', 'A-B loop: start / end / clear'], ['F / F11', '切换全屏', 'Toggle fullscreen'], ['Esc', '退出全屏 / 关闭弹层', 'Exit fullscreen / close popover'],
    ['M', '静音', 'Mute'], ['[ / ]', '减速 / 加速', 'Slower / faster'], [', / .', '逐帧后退 / 前进', 'Frame back / forward'], ['Ctrl+S', '截图', 'Screenshot'],
    ['I', '播放信息面板', 'Info panel'], ['Ctrl+,', '设置', 'Settings'], ['F1', '快捷键帮助', 'Shortcut help'], ['Ctrl+O', '打开文件', 'Open file'],
    ['Ctrl+Shift+O', '打开文件夹', 'Open folder'], ['Home / End', '跳到开头 / 结尾', 'Jump to start / end'], ['PageUp / PageDown', '上一章 / 下一章', 'Previous / next chapter'], ['滚轮（画面区）', '调整音量', 'Volume on video area'],
    ['双击画面', '切换全屏', 'Toggle fullscreen'], ['Tab', '显示控制条', 'Reveal controls']
  ];
  function openShortcuts() {
    const lang = S.settings.language || 'zh';
    const rows = SHORTCUTS.map(([k, zh, en]) => `<div class="sc-row"><span>${esc(lang === 'zh' ? zh : en)}</span><span class="kbd">${k.split(' / ').map(p => `<kbd>${esc(p)}</kbd>`).join(' ')}</span></div>`).join('');
    modalShell('medium', t('shortcuts.title'), 'keyboard', `<div class="shortcut-grid">${rows}</div>`, `<span class="flex1"></span><button class="btn primary small" data-close-modal>${esc(t('shortcuts.close'))}</button>`);
  }
  async function openAbout() {
    const i = S.info || {};
    const ov = modalShell('medium', t('about.title'), 'info', `
      <div class="about-hero"><img src="../../assets/icon-256.png" alt=""><div><h3><span class="grad">AURORA</span> PLAYER</h3><p>${esc(t('empty.sub'))}</p></div></div>
      <p class="about-tag">${esc(t('about.tagline'))}</p>
      <div class="about-grid">
        <dt>${esc(t('about.version'))}</dt><dd>${esc(i.version || '1.0.0')}</dd>
        <dt>Electron / Chromium</dt><dd>${esc(i.electron || '')} / ${esc(i.chrome || '')}</dd>
        <dt>Node.js</dt><dd>${esc(i.node || '')} · ${esc(i.platform || '')} ${esc(i.arch || '')}</dd>
        <dt>${esc(t('about.engine'))}</dt><dd id="about-engine">mpv …</dd>
        <dt>${esc(t('about.renderer'))}</dt><dd>libplacebo (gpu-next) · D3D11 · D3D11VA / WASAPI</dd>
        <dt>${esc(t('info.path'))}</dt><dd>${esc(i.dataDir || '')}</dd>
      </div>
      <div class="about-actions"><button class="btn small" id="ab-shortcuts">${window.icon('keyboard', 15)} ${esc(t('about.shortcuts'))}</button><button class="btn small" id="ab-settings">${window.icon('settings', 15)} ${esc(t('about.settings'))}</button><button class="btn small" id="ab-logs">${window.icon('folderOpen', 15)} ${esc(t('about.logs'))}</button><button class="btn small" id="ab-diag">${window.icon('info', 15)} ${esc(t('about.exportDiag'))}</button><button class="btn small" id="ab-license">${window.icon('external', 15)} ${esc(t('about.license'))}</button></div>
    `, `<span class="flex1"></span><button class="btn primary small" data-close-modal>${esc(t('common.close'))}</button>`);
    A.app.engineVersion().then(v => { const el = $('#about-engine', ov); if (el) el.textContent = String(v || '').split(/\r?\n/).slice(0, 2).join(' · '); }).catch(() => {});
    $('#ab-shortcuts', ov).onclick = openShortcuts;
    $('#ab-settings', ov).onclick = openSettings;
    $('#ab-logs', ov).onclick = () => A.app.openLogFolder();
    // 导出诊断信息：由主进程弹保存对话框写出 txt（配置 + 日志尾部 + 崩溃转储清单），仅本地、不上传
    $('#ab-diag', ov).onclick = async () => {
      try { const r = await A.app.exportDiag(); if (r && !r.canceled) toast(t('toast.diagSaved', { path: r.path }), 'info', 5600); } catch (e) { toast(t('toast.diagFailed', { msg: String((e && e.message) || e) }), 'err', 4600); }
    };
    $('#ab-license', ov).onclick = () => { closeModal(); showLicense(); };
  }
  function showLicense() {
    modalShell('medium', t('about.license'), 'info', `
      <p class="form-hint">Aurora Player 的界面与业务代码以 MIT 许可发布；播放内核使用 <b>mpv</b>（GPLv2+）及其内置的 <b>FFmpeg</b>（GPL 构建）、<b>libplacebo</b>、<b>libass</b> 等组件。完整声明与许可证全文位于安装目录 <code>resources/legal/</code>，源码与构建脚本随交付包提供。</p>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">mpv</div><div class="cfg-desc">GPLv2 or later · https://mpv.io · 视频/音频解码、渲染、字幕与音频输出内核</div></div></div>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">FFmpeg</div><div class="cfg-desc">GPL 构建（shinchiro mpv-winbuild）· https://ffmpeg.org · 解封装与解码库</div></div></div>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">libplacebo</div><div class="cfg-desc">LGPLv2.1+ · GPU 渲染、色彩管理与 HDR 色调映射</div></div></div>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">libass</div><div class="cfg-desc">ISC · ASS/SSA 字幕渲染</div></div></div>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">koffi</div><div class="cfg-desc">MIT · Node.js FFI，用于窗口定位</div></div></div>
      <div class="cfg-row"><div class="cfg-info"><div class="cfg-label">Electron</div><div class="cfg-desc">MIT · 应用界面运行时（Chromium / Node.js）</div></div></div>
      <p class="form-hint" style="margin-top:14px">HEVC、AAC、H.264 等编解码技术可能涉及专利许可，分发或商业使用前请自行评估。本软件不绕过任何 DRM。</p>
    `, `<span class="flex1"></span><button class="btn primary small" data-close-modal>${esc(t('common.close'))}</button>`);
  }
  function openUrlDialog() {
    const ov = modalShell('small', t('url.title'), 'globe', `<p class="form-hint">${esc(t('url.desc'))}</p><input class="url-input" id="url-input" type="text" placeholder="${esc(t('url.placeholder'))}" spellcheck="false"><div class="url-err" id="url-err"></div>`, `<span class="flex1"></span><button class="btn small" data-close-modal>${esc(t('url.cancel'))}</button><button class="btn primary small" id="url-go">${esc(t('url.go'))}</button>`);
    const inp = $('#url-input', ov); setTimeout(() => inp.focus(), 50);
    const go = async () => {
      const u = inp.value.trim();
      if (!/^https?:\/\/\S+$/i.test(u)) { $('#url-err', ov).textContent = t('url.invalid'); return; }
      closeModal(); await openPaths([u]);
    };
    $('#url-go', ov).onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  function openErrorLog() {
    const ov = modalShell('medium', t('error.log'), 'list', `<pre id="log-pre" style="margin:0;font-family:var(--mono);font-size:11px;line-height:1.6;white-space:pre-wrap;word-break:break-all;color:var(--text-2);user-select:text;max-height:56vh;overflow:auto"></pre>`, `<button class="btn small" id="log-folder">${window.icon('folderOpen', 15)} ${esc(t('about.logs'))}</button><span class="flex1"></span><button class="btn primary small" data-close-modal>${esc(t('common.close'))}</button>`);
    A.app.logTail(220).then(txt => { const pre = $('#log-pre', ov); if (pre) pre.textContent = txt || '(empty)'; }).catch(() => {});
    $('#log-folder', ov).onclick = () => A.app.openLogFolder();
  }

  // ================= 全局事件 =================
  let modalSearchFocusCheck = null;
  function setupEvents() {
    // 窗口按钮
    $('#btn-min').onclick = () => A.win.minimize();
    $('#btn-max').onclick = async () => onWinState(await A.win.maximizeToggle());
    $('#btn-close').onclick = () => A.win.close();
    $('#btn-fs').onclick = toggleFs;
    $('#btn-settings').onclick = openSettings;
    $('#btn-shortcuts').onclick = openShortcuts;
    $('#btn-theme').onclick = async () => { S.settings.theme = await A.settings.set('theme', S.settings.theme === 'light' ? 'dark' : 'light'); applyAppearance(); };
    $('#btn-top').onclick = async () => { const on = !(S.ui.alwaysOnTop); const st = await A.win.setAlwaysOnTop(on); S.settings.alwaysOnTop = on; onWinState(st); toast(on ? (S.settings.language === 'en' ? 'Always on top on' : '窗口已置顶') : (S.settings.language === 'en' ? 'Always on top off' : '已取消置顶')); };
    $('#btn-mini').onclick = async () => { S.ui.mini = !S.ui.mini; document.body.classList.toggle('mini', S.ui.mini); $('#btn-mini').classList.toggle('on', S.ui.mini); await A.win.setMini(S.ui.mini); osd(S.ui.mini ? t('osd.miniOn') : t('osd.miniOff')); setTimeout(reportRect, 260); };
    $('#btn-side').onclick = () => { S.ui.sideCollapsed = !S.ui.sideCollapsed; $('#sidebar').classList.toggle('collapsed', S.ui.sideCollapsed); setTimeout(reportRect, 260); };
    $('#info-close').onclick = () => toggleInfo(false);
    $('#btn-info').onclick = () => toggleInfo(!S.ui.infoOpen);
    $('#btn-open-file').onclick = () => openFilesDialog();
    $('#btn-open-folder').onclick = () => openFolderDialog();
    $('#hero-open-file').onclick = () => openFilesDialog();
    $('#hero-open-folder').onclick = () => openFolderDialog();
    $('#hero-open-url').onclick = openUrlDialog;
    $('#hero-add-lib').onclick = addFolder;
    $('#brand').ondblclick = toggleFs;

    // 播放控制
    $('#btn-play').onclick = togglePause;
    $('#btn-prev').onclick = prev;
    $('#btn-next').onclick = () => next(false);
    $('#btn-back').onclick = () => seekRel(-(Number(S.settings.seekStepSec) || 10));
    $('#btn-fwd').onclick = () => seekRel(Number(S.settings.seekStepSec) || 10);
    $('#btn-speed').onclick = speedMenu;
    $('#btn-ab').onclick = abCycle;
    $('#btn-audio').onclick = audioMenu;
    $('#btn-sub').onclick = subtitleMenu;
    $('#btn-video').onclick = videoMenu;
    $('#btn-shot').onclick = doScreenshot;
    $('#btn-mute').onclick = toggleMute;
    $('#vol-slider').oninput = (e) => setVol(Number(e.target.value), false);
    $('#vol-slider').onchange = (e) => setVol(Number(e.target.value), true);
    $('#err-retry').onclick = async () => { hideError(); if (S.media.path) { setLoading(true); try { await A.mpv.open(S.media.path); } catch (e) { showError(e.message); } } };
    $('#err-log').onclick = openErrorLog;

    // 点击画面层
    const layer = $('#click-layer'); let clickTimer = null;
    layer.addEventListener('click', () => {
      if (S.ui.fs) resetIdle();
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        const act = S.settings.clickAction;
        if (act === 'toggle-pause') togglePause();
        else if (act === 'fullscreen') toggleFs();
      }, 220);
    });
    layer.addEventListener('dblclick', () => { clearTimeout(clickTimer); toggleFs(); });
    layer.addEventListener('wheel', (e) => { e.preventDefault(); if (!S.media.loaded) return; const d = e.deltaY < 0 ? 4 : -4; setVol((S.media.volume || 0) + d, true); }, { passive: false });
    layer.addEventListener('contextmenu', (e) => { e.preventDefault(); openPopoverAt(e.clientX, e.clientY, [{ label: '播放 / 暂停', ico: 'play', fn: togglePause }, { label: '全屏', ico: 'fullscreen', fn: toggleFs }, { label: '截图', ico: 'camera', fn: doScreenshot }, { sep: true }, { label: '播放信息', ico: 'info', fn: () => toggleInfo(true) }]); });

    // 拖动窗口 / 全屏空闲
    window.addEventListener('mousemove', () => { if (S.ui.fs) resetIdle(); });
    window.addEventListener('keydown', (e) => { if (S.ui.fs && ['Tab', 'Shift', 'Control', 'Alt'].includes(e.key)) resetIdle(); });

    // 侧栏 tabs / 工具
    $$('.tab').forEach(b => b.onclick = () => setView(b.dataset.view));
    $('#lib-search').oninput = (e) => onSearchInput(e.target.value);
    $('#lib-add-folder').onclick = addFolder;
    $('#lib-sort').onchange = (e) => { S.lib.query.sort = e.target.value; queryLibrary(true); };
    $('#lib-order').onclick = () => { S.lib.query.order = S.lib.query.order === 'asc' ? 'desc' : 'asc'; $('#lib-order').classList.toggle('on', S.lib.query.order === 'desc'); queryLibrary(true); };
    $('#lib-refresh').onclick = async () => { try { const r = await A.library.scanAll(); if (!r.length) toast(t('lib.noFolder'), 'warn'); else { await loadLibraryMeta(); await queryLibrary(true); toast(t('lib.scanDone', { matched: r.reduce((s, x) => s + x.matched, 0), added: r.reduce((s, x) => s + x.added, 0), updated: r.reduce((s, x) => s + x.updated, 0) })); } } catch (e) { toast(t('lib.scanFailed', { msg: e.message }), 'err'); } };
    $$('.kind-chips .chip').forEach(c => c.onclick = () => { S.lib.query.kind = c.dataset.kind; $$('.kind-chips .chip').forEach(x => x.classList.toggle('active', x === c)); queryLibrary(true); });
    $('#queue-clear').onclick = async () => { S.queue = []; S.qIndex = -1; await stopPlayback(); setQueueUI(); saveSession(); renderSideList(); };
    $('#queue-shuffle').onclick = cycleShuffle;
    $('#queue-repeat').onclick = cycleRepeat;
    $('#queue-repeat-select').onchange = async (e) => { S.repeatMode = e.target.value; $('#queue-repeat').classList.toggle('on', S.repeatMode !== 'off'); saveSession(); };
    $('#recent-clear').onclick = async () => { S.recently = []; await A.library.clearRecent(); if (S.view === 'recent') renderSideList(); toast(S.settings.language === 'en' ? 'Recent list cleared' : '已清空最近播放'); };

    // 拖放
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => { e.preventDefault(); if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { dragDepth++; $('#drop-overlay').classList.remove('hidden'); } });
    window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $('#drop-overlay').classList.add('hidden'); });
    window.addEventListener('drop', async (e) => {
      e.preventDefault(); dragDepth = 0; $('#drop-overlay').classList.add('hidden');
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      const paths = files.map(f => { try { return A.files.pathForFile(f); } catch { return ''; } }).filter(Boolean);
      if (paths.length) await handleDroppedPaths(paths);
    });
    // 点击空白关闭菜单
    document.addEventListener('mousedown', (e) => { if (!S.ui.popover) return; const el = S.ui.popover.el; if (el && !el.contains(e.target) && !e.target.closest('#btn-audio,#btn-sub,#btn-video,#btn-speed')) closePopover(); });
    window.addEventListener('resize', () => { reportRect(); if (S.ui.popover) closePopover(); });
  }
  async function handleDroppedPaths(paths) {
    try {
      const expanded = await A.files.expand(paths);
      if (!expanded.length) { toast(S.settings.language === 'en' ? 'No supported media found' : '未找到支持的媒体文件', 'warn'); return; }
      const inLib = S.view === 'library' && S.ui.dropAddToLibWanted;
      await openPaths(expanded);
    } catch (e) { toast(e.message, 'err'); }
  }
  async function openFilesDialog() { try { const paths = await A.dialog.openFiles(); if (paths.length) await openPaths(paths); } catch (e) { toast(e.message, 'err'); } }
  async function openFolderDialog() { try { const paths = await A.dialog.openFolder(); if (paths.length) await openPaths(paths); } catch (e) { toast(e.message, 'err'); } }
  function toggleInfo(open) { S.ui.infoOpen = open; $('#infopanel').classList.toggle('collapsed', !open); $('#btn-info').classList.toggle('on', open); if (open) renderInfo(); setTimeout(reportRect, 20); }

  // 键盘
  function setupKeyboard() {
    document.addEventListener('keydown', async (e) => {
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        if (S.ui.modal) { closeModal(); e.preventDefault(); return; }
        if (S.ui.popover) { closePopover(); e.preventDefault(); return; }
        if (S.ui.fs) { await A.win.setFullscreen(false).then(onWinState); e.preventDefault(); return; }
        if (typing) { e.target.blur(); return; }
        return;
      }
      if (typing) return;
      if (e.key === 'F1') { e.preventDefault(); openShortcuts(); return; }
      if (ctrl && e.key.toLowerCase() === ',') { e.preventDefault(); openSettings(); return; }
      if (ctrl && e.key.toLowerCase() === 'o') { e.preventDefault(); if (e.shiftKey) openFolderDialog(); else openFilesDialog(); return; }
      if (ctrl && e.key.toLowerCase() === 's') { e.preventDefault(); doScreenshot(); return; }
      if (S.ui.modal) return;
      const k = e.key;
      if (k === ' ' || k === 'k' || k === 'K') { e.preventDefault(); if (S.media.loaded) togglePause(); else if (S.queue.length) playQueueIndex(Math.max(0, S.qIndex)); return; }
      if (k === 'ArrowLeft') { e.preventDefault(); if (ctrl) prev(); else seekRel(e.shiftKey ? -1 : -(Number(S.settings.seekStepSec) || 10)); return; }
      if (k === 'ArrowRight') { e.preventDefault(); if (ctrl) next(false); else seekRel(e.shiftKey ? 1 : (Number(S.settings.seekStepSec) || 10)); return; }
      if (k === 'ArrowUp') { e.preventDefault(); setVol((S.media.volume || 0) + 5, true); return; }
      if (k === 'ArrowDown') { e.preventDefault(); setVol((S.media.volume || 0) - 5, true); return; }
      if (k === 'j' || k === 'J') { e.preventDefault(); seekRel(-10); return; }
      if (k === 'l' || k === 'L') { e.preventDefault(); seekRel(10); return; }
      if (k === 'f' || k === 'F' || k === 'F11') { e.preventDefault(); toggleFs(); return; }
      if (k === 'm' || k === 'M') { e.preventDefault(); toggleMute(); return; }
      if (k === '[') { e.preventDefault(); changeSpeed(-1); return; }
      if (k === ']') { e.preventDefault(); changeSpeed(1); return; }
      if (k === ',') { e.preventDefault(); A.mpv.frameBack(); return; }
      if (k === '.') { e.preventDefault(); A.mpv.frameStep(); return; }
      if (k === 'i' || k === 'I') { e.preventDefault(); toggleInfo(!S.ui.infoOpen); return; }
      if (k === 'a' || k === 'A') {
        e.preventDefault();
        if (!S.media.loaded) return;
        if (e.shiftKey) { await A.mpv.abLoop('clear'); S.media.abA = null; S.media.abB = null; updateAbUI(); osd(t('osd.abClear')); return; }
        if (S.media.abA == null) { const r = await A.mpv.abLoop('a'); S.media.abA = r.a; osd(t('osd.abA', { t: fmtTime(r.a) })); } else { const r = await A.mpv.abLoop('b'); S.media.abB = r.b; osd(t('osd.abB', { t: fmtTime(r.b) })); }
        updateAbUI(); return;
      }
      if (k === 'b' || k === 'B') { e.preventDefault(); if (!S.media.loaded) return; const r = await A.mpv.abLoop('b'); S.media.abB = r.b; updateAbUI(); osd(t('osd.abB', { t: fmtTime(r.b) })); return; }
      if (k === 'Home') { e.preventDefault(); seekAbs(0); return; }
      if (k === 'End') { e.preventDefault(); if (S.media.duration) seekAbs(Math.max(0, S.media.duration - 0.5)); return; }
      if (k === 'PageUp' || k === 'PageDown') {
        e.preventDefault();
        const chs = S.media.chapters || [];
        if (chs.length) { const tm = S.media.time || 0; let idx = 0; for (let i = 0; i < chs.length; i++) if (tm >= Number(chs[i].time || 0)) idx = i; const n = clamp(idx + (k === 'PageDown' ? 1 : -1), 0, chs.length - 1); seekAbs(Number(chs[n].time) || 0); }
        else seekRel(k === 'PageDown' ? 60 : -60);
        return;
      }
      if (k === 'Tab') { if (S.ui.fs) resetIdle(); }
    });
  }

  // 订阅主进程事件
  function subscribe() {
    A.on('mpv:ready', () => { });
    A.on('mpv:prop', (p) => onProp(p.name, p.data));
    A.on('mpv:loaded', (d) => onLoaded(d));
    A.on('mpv:ended', () => onEnded());
    A.on('mpv:error', (d) => { setLoading(false); showError(d.message || '播放失败'); $('#loading-overlay').classList.add('hidden'); });
    A.on('mpv:crashed', () => { setLoading(true); toast(S.settings.language === 'en' ? 'Playback engine restarted, reloading…' : '播放内核异常退出，正在自动恢复…', 'warn', 3200); const p = S.media.path; setTimeout(async () => { if (p) { try { await A.mpv.open(p); } catch {} } }, 1800); });
    A.on('settings:changed', (d) => { if (d.all) { S.settings = d.all; applyAppearance(); applyStaticText(); } });
    A.on('win:state', (st) => onWinState(st));
    A.on('library:progress', (p) => { if (!S.lib.scanning) S.lib.scanning = { folder: p.folder, visited: 0, matched: 0, current: '' }; Object.assign(S.lib.scanning, p); renderScanBox(); });
    A.on('library:changed', () => { loadLibraryMeta(); queryLibrary(true); });
    A.on('app:openFiles', (files) => openPaths(files));
  }

  // ================= 启动 =================
  async function init() {
    S.info = await A.app.info();
    const sch = await A.settings.schema();
    S.schema = sch.items || []; S.groups = sch.groups || [];
    S.settings = await A.settings.all();
    S.repeatMode = S.settings.repeatMode || 'off'; $('#queue-repeat-select').value = S.repeatMode; $('#queue-repeat').classList.toggle('on', S.repeatMode !== 'off');
    applyAppearance(); applyStaticText(); applyIcons(document);
    document.body.classList.add('no-media');
    const st = await A.win.state().catch(() => ({}));
    onWinState(st || {});
    setupEvents(); setupKeyboard(); setupProgress();
    subscribe();
    // 文件关联/命令行启动：事件监听就绪后立即通知主进程投递文件，与媒体库加载并行，缩短首帧等待
    if (S.info.cliFiles) { try { A.app.ready(); } catch {} }
    // 上次运行出现新的崩溃转储时提示一次（仅本地，转储文件在数据目录 crash\ 下，可在“关于”中导出诊断信息）
    if (Number(S.info.crashNew) > 0) setTimeout(() => { try { toast(t('toast.crashFound', { n: Number(S.info.crashNew) }), 'warn', 6500); } catch {} }, 900);
    new ResizeObserver(reportRect).observe($('#video-hole'));
    window.addEventListener('resize', reportRect);
    // 跨显示器 / 系统缩放比例变化时，DPR 变化不会触发元素尺寸变化，需要单独监听并重新上报
    let dprMq = null;
    const watchDpr = () => {
      try {
        if (dprMq) dprMq.removeEventListener('change', onDprChange);
        dprMq = window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
        dprMq.addEventListener('change', onDprChange);
      } catch {}
    };
    const onDprChange = () => { reportRect(); setTimeout(reportRect, 160); watchDpr(); };
    watchDpr();
    setTimeout(reportRect, 100);
    S.media.volume = Number(S.settings.defaultVolume) || 80; updateVolumeUI(); updatePlayBtn(); renderInfo();
    await loadLibraryMeta();
    await queryLibrary(true);
    await loadRecent();
    // 恢复上次会话（队列 + 暂停的当前项）；由命令行/文件关联启动时优先打开指定文件
    if (!S.info.cliFiles) try {
      const s = await A.session.load();
      if (s && Array.isArray(s.queue) && s.queue.length) {
        S.queue = s.queue; S.qIndex = Math.max(0, Math.min(s.queue.length - 1, Number(s.index) || 0));
        S.shuffle = !!s.shuffle; S.repeatMode = s.repeatMode || S.repeatMode; $('#queue-shuffle').classList.toggle('on', S.shuffle);
        $('#queue-repeat-select').value = S.repeatMode; $('#queue-repeat').classList.toggle('on', S.repeatMode !== 'off');
        setQueueUI(); if (s.view) setView(s.view);
        const cur = S.queue[S.qIndex];
        if (cur && !/^https?:\/\//i.test(cur.path)) await playQueueIndex(S.qIndex, { paused: true });
      }
    } catch {}
    // 浏览器级错误上报（仅本地日志，不联网）
    window.addEventListener('error', (e) => { try { console.error('[renderer]', e.message); } catch {} });
    try { A.app.ready(); } catch {}
  }
  // 自动化验证钩子（仅暴露界面自身已有的动作，不引入额外权限或网络能力）
  window.__auroraTest = {
    openPaths, playQueueIndex, next, prev, stopPlayback, togglePause, seekRel, seekAbs, setVol, toggleMute, changeSpeed, doScreenshot,
    abCycle, toggleFs, cycleShuffle, cycleRepeat, moveQueueItem, setView, renderSideList, loadMoreChunk, applySettingFromUI, subtitleMenu, audioMenu, videoMenu, speedMenu, openPopover, closePopover,
    openSettings, openShortcuts, openAbout, openUrlDialog, openErrorLog, addFolder, scanFolder, queryLibrary, loadLibraryMeta, computeCropRect,
    loadRecent, renderInfo, showError, hideError, toast, osd, handleDroppedPaths, saveSession,
    state: S
  };
  document.addEventListener('DOMContentLoaded', init);
})();
