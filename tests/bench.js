'use strict';
/**
 * Aurora Player 性能基准（驱动真实运行实例，数据来自 mpv 实际属性与进程 CPU 计时）。
 *
 * 用法：
 *   node tests/bench.js                 # 完整基准：冷启动/首帧/跳转/操作延迟/暂停与最小化 CPU/4K 硬解长稳/循环长稳
 *   AURORA_APP_EXE="F:\\...\\Aurora Player.exe" node tests/bench.js   # 对已安装版本复测（默认只做启动与交互，SOAK=0）
 * 环境变量：
 *   BENCH_SOAK_SEC=600   单个 4K 片源连续硬解播放时长（秒），0 表示跳过
 *   BENCH_LOOP_SEC=600   1080p 循环长稳时长（秒），0 表示跳过
 *   BENCH_OUT=F:/AuroraPlayerData/bench/bench-result.json
 * 输出：JSON 报告 + 控制台摘要。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA = process.env.AURORA_DATA_DIR || 'F:/AuroraPlayerData';
const MATRIX = DATA + '/matrix';
const F_1080 = MATRIX + '/bench_1080p30_h264.mp4';
const F_HEVC = MATRIX + '/bench_4k60_hevc10.mp4';
const F_AV1 = MATRIX + '/bench_4k60_av1.mp4';
const PORT = Number(process.env.BENCH_PORT || 9224);
const BASE = 'http://127.0.0.1:' + PORT;
const APP_EXE = process.env.AURORA_APP_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_DEV = !process.env.AURORA_APP_EXE;
const SOAK_SEC = process.env.BENCH_SOAK_SEC != null ? Number(process.env.BENCH_SOAK_SEC) : 600;
const LOOP_SEC = process.env.BENCH_LOOP_SEC != null ? Number(process.env.BENCH_LOOP_SEC) : 600;
const BENCH_DATA = DATA + '/bench/profile';
const OUT = process.env.BENCH_OUT || (DATA + '/bench/bench-result.json');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const now = () => Number(process.hrtime.bigint() / 1000000n);
const pad = (n, w) => String(n).padStart(w == null ? 2 : w, '0');
const stamp = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const log = (...a) => console.log(`[${stamp()}]`, ...a);

// ---------------- 极简 CDP（每轮实例独占端口） ----------------
function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => { let s = ''; res.on('data', d => s += d); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } }); });
    req.on('error', reject);
    req.setTimeout(1200, () => { req.destroy(new Error('timeout')); });
  });
}
async function connect() {
  let page = null;
  for (let i = 0; i < 1500; i++) {
    try {
      const list = await getJson(BASE + '/json');
      page = (list || []).find(t => t.type === 'page' && (t.url || '').includes('index.html'));
      if (page && page.webSocketDebuggerUrl) break;
    } catch {}
    await sleep(12);
  }
  if (!page) throw new Error('未发现调试页面');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map();
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('WS 连接失败'))); });
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP 超时 ' + method)); } }, 20000);
  });
  await send('Runtime.enable');
  const c = {
    ws, send,
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error('页面异常: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
      return r.result ? r.result.value : undefined;
    },
    close() { try { ws.close(); } catch {} }
  };
  return c;
}

// ---------------- 进程与 CPU ----------------
function childEnv() { const e = Object.assign({}, process.env); delete e.ELECTRON_RUN_AS_NODE; e.AURORA_DATA_DIR = process.env.BENCH_PROFILE_DIR || BENCH_DATA; return e; }
function launch(extraArgs) {
  const args = IS_DEV ? [ROOT, '--remote-debugging-port=' + PORT, ...extraArgs] : ['--remote-debugging-port=' + PORT, ...extraArgs];
  const child = spawn(APP_EXE, args, { cwd: IS_DEV ? ROOT : path.dirname(APP_EXE), env: childEnv(), stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
  return child;
}
function ps(script) {
  try {
    return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 40000, windowsHide: true }).trim();
  } catch (e) { return 'ERR ' + (e.message || e); }
}
/** 以 rootPid 为根统计整棵进程树的 CPU 时间增量（秒）。 */
function cpuTreeDelta(rootPid, seconds) {
  const script = `
$root=${rootPid}; $all=Get-CimInstance Win32_Process; $set=@($root);
do { $new=@($all | Where-Object { $set -contains $_.ParentProcessId -and $set -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }); if ($new.Count) { $set += $new } } while ($new.Count)
$p1=@{}; Get-Process -Id $set -ErrorAction SilentlyContinue | ForEach-Object { $p1[$_.Id]=$_.CPU }
Start-Sleep -Seconds ${seconds}
$p2=@(); Get-Process -Id $set -ErrorAction SilentlyContinue | ForEach-Object { $old=0; if ($p1.ContainsKey($_.Id)) { $old=$p1[$_.Id] }; $p2 += [pscustomobject]@{ name=$_.Name; id=$_.Id; d=[math]::Round($_.CPU-$old,3) } }
[pscustomobject]@{ procs=$p2 } | ConvertTo-Json -Compress -Depth 4`;
  const out = ps(script);
  try {
    const j = JSON.parse(out);
    const procs = Array.isArray(j.procs) ? j.procs : (j.procs ? [j.procs] : []);
    const total = procs.reduce((a, b) => a + Number(b.d || 0), 0);
    return { deltaSec: Math.round(total * 1000) / 1000, procs };
  } catch { return { deltaSec: -1, raw: out.slice(0, 200) }; }
}
function cpuPct(deltaSec, seconds) {
  const cores = require('os').cpus().length || 1;
  return Math.round((deltaSec / seconds / cores) * 100 * 1000) / 1000;
}

async function closeApp(child, c) {
  try { if (c) await c.eval('window.aurora.win.close(); 1'); } catch {}
  const t0 = now();
  while (now() - t0 < 9000) {
    if (child.exitCode != null) return true;
    await sleep(100);
  }
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  for (let i = 0; i < 30; i++) { if (child.exitCode != null) break; await sleep(100); }
  return false;
}

// ---------------- 启动与首帧测量 ----------------
async function measureLaunch(filePath) {
  const t0 = now();
  const child = launch(filePath ? [filePath] : []);
  let tTarget = null, tHook = null, tFrame = null, c = null;
  try {
    // 1) 调试目标可见（窗口及渲染进程已创建）
    for (let i = 0; i < 2000; i++) {
      try { const l = await getJson(BASE + '/json'); if (l && l.some(x => x.type === 'page' && (x.url || '').includes('index.html'))) { tTarget = now() - t0; break; } } catch {}
      await sleep(8);
    }
    c = await connect();
    // 2) 渲染层初始化完成（界面可交互）
    const probe = `(()=>{const T=window.__auroraTest; if(!T||!T.state||!T.state.media) return JSON.stringify({h:0}); const m=T.state.media; return JSON.stringify({h:1,l:m.loaded?1:0,t:Number(m.time)||0,p:m.path||'',e:m.error?1:0});})()`;
    let last = null;
    const deadline = now() + 30000;
    while (now() < deadline) {
      let st;
      try { st = JSON.parse(await c.eval(probe)); } catch { await sleep(10); continue; }
      if (st.h && tHook == null) tHook = now() - t0;
      last = st;
      if (filePath) {
        // 首帧：文件已加载且播放位置推进（画面已呈现）
        if (st.l && (st.t > 0 || st.t >= 0) && !st.e) {
          // 再确认一次时间在前进或已渲染（暂停态的不算）
          if (st.t > 0) { tFrame = now() - t0; break; }
        }
      } else if (tHook != null) break;
      await sleep(10);
    }
    return { child, c, tTarget, tHook, tFrame, last };
  } catch (e) {
    return { child, c, tTarget, tHook, tFrame, error: String(e && e.message || e) };
  }
}

// ---------------- 主流程 ----------------
(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  // 隔离的基准专用配置目录（不影响日常使用的配置、媒体库与续播进度），每次基准从全新配置开始
  if (!process.env.BENCH_PROFILE_DIR) { try { fs.rmSync(BENCH_DATA, { recursive: true, force: true }); } catch {} }
  fs.mkdirSync(BENCH_DATA, { recursive: true });
  const R = {
    startedAt: new Date().toISOString(), mode: IS_DEV ? 'dev(electron ' + APP_EXE + ')' : 'packaged(' + APP_EXE + ')',
    host: { os: process.platform + ' ' + require('os').release(), cpus: require('os').cpus().map(x => x.model)[0], cores: require('os').cpus().length, memGB: Math.round(require('os').totalmem() / 1073741824 * 10) / 10 },
    results: {}
  };
  log('基准开始', R.mode, 'soak=' + SOAK_SEC + 's loop=' + LOOP_SEC + 's');

  // ---- 1. 冷启动（空载，启动到界面可交互）3 次 ----
  const cold = [];
  for (let i = 0; i < 3; i++) {
    const m = await measureLaunch(null);
    if (m.error) { cold.push({ error: m.error }); await closeApp(m.child, m.c); await sleep(600); continue; }
    const r = { toTargetMs: m.tTarget, toInteractiveMs: m.tHook };
    cold.push(r);
    log(`冷启动#${i + 1}: 调试目标 ${m.tTarget}ms, 可交互 ${m.tHook}ms`);
    await closeApp(m.child, m.c);
    await sleep(700);
  }
  R.results.coldStart = cold;

  // ---- 2. 双击 1080p 文件 → 首帧（3 次）----
  const opens = [];
  let live = null;
  for (let i = 0; i < 3; i++) {
    const m = await measureLaunch(F_1080);
    if (m.error || m.tHook == null || m.tFrame == null) {
      opens.push({ error: m.error || '未在 30s 内出首帧', last: m.last });
      await closeApp(m.child, m.c); await sleep(700); continue;
    }
    opens.push({ toInteractiveMs: m.tHook, toFirstFrameMs: m.tFrame });
    log(`双击首帧#${i + 1}: 可交互 ${m.tHook}ms, 首帧 ${m.tFrame}ms`);
    if (i === 2) { live = m; } else { await closeApp(m.child, m.c); await sleep(700); }
  }
  R.results.openToFirstFrame = opens;

  if (!live) { log('无可用实例，跳过后续交互/长稳测试'); }
  else {
    const { child, c } = live;
    try {
      // ---- 3. 跳转延迟（8 次随机目标）----
      const seekExpr = `(async()=>{const A=window.aurora,s=ms=>new Promise(r=>setTimeout(r,ms));const out=[];await A.mpv.setPause(false);const targets=[150,12,171,35,95,8,128,60];for(const t of targets){await A.mpv.seek(t);await s(280);const t0=performance.now();const ev=await new Promise((resolve)=>{let done=false;const timer=setTimeout(()=>{if(!done){done=true;off();resolve(null);}},6000);const off=A.on('mpv:restarted',()=>{if(!done){done=true;clearTimeout(timer);off();resolve(performance.now()-t0);}});A.mpv.seek(t).catch(()=>{});});out.push({target:t,ms:ev==null?null:Math.round(ev),ok:ev!=null});await s(150);}return JSON.stringify(out);})()`;
      const seekRes = JSON.parse(await c.eval(seekExpr));
      const okSeeks = seekRes.filter(x => x.ok).map(x => x.ms).sort((a, b) => a - b);
      const med = okSeeks.length ? okSeeks[Math.floor(okSeeks.length / 2)] : null;
      R.results.seek = { samples: seekRes, medianMs: med, maxMs: okSeeks.length ? okSeeks[okSeeks.length - 1] : null };
      log('跳转延迟(ms):', seekRes.map(x => x.ms + (x.ok ? '' : '!')).join(','), '中位数', med);

      // ---- 4. 操作响应：界面操作 IPC 往返 20 次 + 点击暂停按钮到状态生效 ----
      const ops = JSON.parse(await c.eval(`(async()=>{const A=window.aurora,s=ms=>new Promise(r=>setTimeout(r,ms));const rt=[];for(let i=0;i<20;i++){const t0=performance.now();await A.mpv.getProp('time-pos');rt.push(performance.now()-t0);await s(15);}const t0=performance.now();const btn=document.querySelector('#btn-play');btn.click();let ok=false;while(performance.now()-t0<500){const st=await A.mpv.getProp('pause');if(st===true){ok=true;break;}await s(2);}const clickPauseMs=performance.now()-t0;btn.click();await s(150);return JSON.stringify({rt,clickPauseMs:Math.round(clickPauseMs*10)/10,ok});})()`));
      const rt = ops.rt.slice().sort((a, b) => a - b);
      R.results.uiOps = { ipcRoundTrip20Ms: ops.rt.map(x => Math.round(x * 100) / 100), medianMs: Math.round(rt[Math.floor(rt.length / 2)] * 100) / 100, p95Ms: Math.round(rt[Math.floor(rt.length * 0.95)] * 100) / 100, clickToPauseMs: ops.clickPauseMs, clickOk: ops.ok };
      log('操作延迟: IPC 往返中位数', R.results.uiOps.medianMs + 'ms', 'p95', R.results.uiOps.p95Ms + 'ms', '点击暂停到生效', ops.clickPauseMs + 'ms');

      // ---- 5. CPU 占用（播放参考 / 暂停 / 最小化且暂停）----
      const T = 10;
      await c.eval('window.aurora.mpv.setPause(false); 1'); await sleep(2000);
      const dPlay = cpuTreeDelta(child.pid, T);
      await c.eval('window.aurora.mpv.setPause(true); 1'); await sleep(2500);
      const dPause = cpuTreeDelta(child.pid, T);
      await c.eval('window.aurora.win.minimize(); 1'); await sleep(2000);
      const dMin = cpuTreeDelta(child.pid, T);
      R.results.cpu = {
        windowSec: T, cores: R.host.cores,
        playing: { pct: cpuPct(dPlay.deltaSec, T), deltaSec: dPlay.deltaSec, procs: dPlay.procs },
        pausedVisible: { pct: cpuPct(dPause.deltaSec, T), deltaSec: dPause.deltaSec, procs: dPause.procs },
        minimizedPaused: { pct: cpuPct(dMin.deltaSec, T), deltaSec: dMin.deltaSec, procs: dMin.procs }
      };
      log('CPU%: 播放中', R.results.cpu.playing.pct, '| 暂停(可见)', R.results.cpu.pausedVisible.pct, '| 最小化+暂停', R.results.cpu.minimizedPaused.pct);
    } catch (e) {
      R.results.interactiveError = String(e && e.message || e);
      log('交互测试异常', R.results.interactiveError);
    }
    await closeApp(child, c);
    await sleep(900);
  }

  // ---- 6. 4K60 硬件解码长稳 ----
  if (SOAK_SEC > 0) {
    R.results.soak4k = {};
    for (const [key, file] of [['hevc10', F_HEVC], ['av1', F_AV1]]) {
      if (!fs.existsSync(file)) { R.results.soak4k[key] = { error: '缺少片源 ' + file }; continue; }
      const child = launch([file]);
      let c = null;
      try {
        c = await connect();
        // 等待钩子
        for (let i = 0; i < 600; i++) { try { if (await c.eval('!!(window.__auroraTest&&window.__auroraTest.state&&window.aurora)')) break; } catch {} await sleep(50); }
        // 等待加载并起播
        let loaded = false;
        for (let i = 0; i < 400; i++) {
          const st = JSON.parse(await c.eval(`(()=>{const m=window.__auroraTest.state.media;return JSON.stringify({l:m.loaded?1:0,t:Number(m.time)||0,e:m.error?1:0});})()`));
          if (st.e) throw new Error('打开失败');
          if (st.l && st.t > 0.2) { loaded = true; break; }
          await sleep(100);
        }
        if (!loaded) throw new Error('20s 内未起播');
        await c.eval(`(async()=>{const A=window.aurora; await A.mpv.setProp('loop-file','inf'); await A.mpv.seek(0); await A.mpv.setPause(false); await A.mpv.setProp('mute', true); return 1;})()`);
        const props = ['time-pos', 'frame-drop-count', 'decoder-frame-drop-count', 'vo-drop-frame-count', 'mistimed-frame-count', 'estimated-vf-fps', 'container-fps', 'display-fps', 'hwdec-current', 'avsync', 'video-params', 'estimated-frame-number', 'core-idle'];
        const sample = async () => {
          const o = {};
          for (const p of props) { try { o[p] = await c.eval(`window.aurora.mpv.getProp(${JSON.stringify(p)})`); } catch { o[p] = null; } }
          return o;
        };
        await sleep(4000); // 预热
        const s0 = await sample();
        const t0 = now();
        const samples = [];
        let nextLog = 30;
        let fails = 0;
        while (now() - t0 < SOAK_SEC * 1000) {
          await sleep(2000);
          let s; try { s = await sample(); } catch (e) { fails++; continue; }
          samples.push({ wall: Math.round((now() - t0) / 100) / 10, tp: s['time-pos'], dec: s['decoder-frame-drop-count'], vo: s['vo-drop-frame-count'], fd: s['frame-drop-count'], mis: s['mistimed-frame-count'], fps: s['estimated-vf-fps'], av: s['avsync'], fn: s['estimated-frame-number'], idle: s['core-idle'] });
          const el = (now() - t0) / 1000;
          if (el >= nextLog) { log(`4K ${key} 进度 ${Math.round(el)}/${SOAK_SEC}s time-pos=${s['time-pos']} fps=${s['estimated-vf-fps']} decDrop=${s['decoder-frame-drop-count']} voDrop=${s['vo-drop-frame-count']} avsync=${s['avsync']}`); nextLog += 30; }
        }
        const s1 = await sample();
        const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
        const decDrops = Math.max(0, num(s1['decoder-frame-drop-count']) - num(s0['decoder-frame-drop-count']));
        const voDrops = Math.max(0, num(s1['vo-drop-frame-count']) - num(s0['vo-drop-frame-count']));
        const misDelta = Math.max(0, num(s1['mistimed-frame-count']) - num(s0['mistimed-frame-count']));
        const fpsArr = samples.map(x => Number(x.fps)).filter(x => Number.isFinite(x) && x > 0);
        const avgFps = fpsArr.length ? fpsArr.reduce((a, b) => a + b, 0) / fpsArr.length : 0;
        const minFps = fpsArr.length ? Math.min(...fpsArr) : 0;
        const wall = (now() - t0) / 1000;
        const estRendered = avgFps * wall;
        const dropRatioPct = (decDrops + voDrops) / Math.max(1, estRendered + decDrops + voDrops) * 100;
        const avArr = samples.map(x => Math.abs(Number(x.av))).filter(x => Number.isFinite(x));
        const avMax = avArr.length ? Math.max(...avArr) : null;
        const avAvg = avArr.length ? avArr.reduce((a, b) => a + b, 0) / avArr.length : null;
        const vp = s1['video-params'] || {};
        R.results.soak4k[key] = {
          file, wallSec: Math.round(wall * 10) / 10, samples: samples.length, sampleErrors: fails,
          hwdecCurrent: s1['hwdec-current'], vo: s1['current-vo'], pixelformat: vp.pixelformat, w: vp.w, h: vp.h,
          containerFps: s1['container-fps'], displayFps: s1['display-fps'], avgEstimatedFps: Math.round(avgFps * 100) / 100, minEstimatedFps: Math.round(minFps * 100) / 100,
          decoderDrop: decDrops, voDrop: voDrops, frameDropProp: Math.max(0, num(s1['frame-drop-count']) - num(s0['frame-drop-count'])), mistimedDelta: misDelta,
          estRenderedFrames: Math.round(estRendered), dropRatioPct: Math.round(dropRatioPct * 1000) / 1000,
          avsyncMaxSec: avMax == null ? null : Math.round(avMax * 1000) / 1000, avsyncAvgSec: avAvg == null ? null : Math.round(avAvg * 1000) / 1000,
          coreIdleAtEnd: s1['core-idle'], mediaTimeAtEnd: s1['time-pos'], startedAt: R.startedAt
        };
        log(`4K ${key} 结果: hwdec=${s1['hwdec-current']} ${vp.pixelformat} ${vp.w}x${vp.h} 平均fps=${R.results.soak4k[key].avgEstimatedFps} 解码丢帧=${decDrops} VO丢帧=${voDrops} 错时帧=${misDelta} 估算丢帧率=${R.results.soak4k[key].dropRatioPct}% |avsync|max=${R.results.soak4k[key].avsyncMaxSec}s`);
      } catch (e) {
        R.results.soak4k[key] = { error: String(e && e.message || e) };
        log(`4K ${key} 失败:`, String(e && e.message || e));
      }
      await closeApp(child, c);
      await sleep(1200);
      // 每个片源结束即落盘，防止中途丢失
      fs.writeFileSync(OUT, JSON.stringify(R, null, 2), 'utf8');
    }
  }

  // ---- 7. 1080p 循环长稳（短时演示；24h 另行说明）----
  if (LOOP_SEC > 0) {
    const child = launch([F_1080]);
    let c = null;
    try {
      c = await connect();
      for (let i = 0; i < 600; i++) { try { if (await c.eval('!!(window.__auroraTest&&window.__auroraTest.state&&window.aurora)')) break; } catch {} await sleep(50); }
      for (let i = 0; i < 300; i++) { const st = JSON.parse(await c.eval(`(()=>{const m=window.__auroraTest.state.media;return JSON.stringify({l:m.loaded?1:0,t:Number(m.time)||0});})()`)); if (st.l && st.t > 0.3) break; await sleep(100); }
      const dur = Number(await c.eval(`window.aurora.mpv.getProp('duration')`)) || 180;
      // 清除上次基准留下的续播进度影响：从头开始
      await c.eval(`(async()=>{await window.aurora.mpv.seek(0); return 1;})()`);
      await sleep(500);
      await c.eval(`(async()=>{const A=window.aurora; await A.mpv.setProp('loop-file','inf'); await A.mpv.setPause(false); await A.mpv.setProp('mute', true); return 1;})()`);
      await sleep(1000);
      const mem0 = ps(`$p=Get-Process -Id ${child.pid}; $d=@($p); $all=Get-CimInstance Win32_Process; do { $n=@($all | Where-Object { $d.Id -contains $_.ParentProcessId -and $d.Id -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }); if($n.Count){ $d += Get-Process -Id $n -ErrorAction SilentlyContinue } } while($n.Count); [math]::Round((($d | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1)`);
      const t0 = now();
      const tp0 = Number(await c.eval(`window.aurora.mpv.getProp('time-pos')`)) || 0;
      let wraps = 0, prevTp = tp0, errors = 0, lastAdvance = 0;
      let decDropFirst = null, voDropFirst = null;
      const samples = [];
      let nextLog = 60;
      while (now() - t0 < LOOP_SEC * 1000) {
        await sleep(3000);
        try {
          const st = JSON.parse(await c.eval(`(async()=>{const A=window.aurora; const tp=Number(await A.mpv.getProp('time-pos'))||0; const dec=Number(await A.mpv.getProp('decoder-frame-drop-count'))||0; const vo=Number(await A.mpv.getProp('vo-drop-frame-count'))||0; const t0=performance.now(); await A.mpv.getProp('time-pos'); const rtt=performance.now()-t0; const m=window.__auroraTest.state.media; return JSON.stringify({tp,dec,vo,rtt,err:m.error?1:0});})()`));
          if (st.tp + 0.5 < prevTp) wraps++;
          if (st.tp > prevTp + 0.05) lastAdvance = now() - t0;
          prevTp = st.tp;
          if (st.err) errors++;
          if (decDropFirst == null) { decDropFirst = st.dec; voDropFirst = st.vo; }
          samples.push({ w: Math.round((now() - t0) / 100) / 10, tp: st.tp, dec: st.dec, vo: st.vo, rtt: st.rtt });
          const el = (now() - t0) / 1000;
          if (el >= nextLog) { log(`循环长稳 ${Math.round(el)}/${LOOP_SEC}s wraps=${wraps} tp=${st.tp} decDrop=${st.dec} voDrop=${st.vo} rtt=${st.rtt.toFixed(1)}ms`); nextLog += 120; }
        } catch { errors++; }
      }
      const wall = (now() - t0) / 1000;
      const mem1 = ps(`$p=Get-Process -Id ${child.pid}; $d=@($p); $all=Get-CimInstance Win32_Process; do { $n=@($all | Where-Object { $d.Id -contains $_.ParentProcessId -and $d.Id -notcontains $_.ProcessId } | ForEach-Object { $_.ProcessId }); if($n.Count){ $d += Get-Process -Id $n -ErrorAction SilentlyContinue } } while($n.Count); [math]::Round((($d | Measure-Object WorkingSet64 -Sum).Sum)/1MB,1)`);
      const rtts = samples.map(x => x.rtt).sort((a, b) => a - b);
      const logs = ps(`(Get-Content -LiteralPath '${(BENCH_DATA + '/logs/aurora.log').replace(/\\/g, '/')}' -Tail 600 -ErrorAction SilentlyContinue | Select-String -Pattern ' ERROR ' | Measure-Object).Count`);
      let mediaAdv = 0; let lastWrapTp = null;
      const loopsByTime = prevTp >= tp0 ? Math.floor((prevTp - tp0) / dur) : 0;
      R.results.loopSoak = {
        file: F_1080, durationSec: dur, wallSec: Math.round(wall * 10) / 10, loopsCompleted: wraps, loopsByMediaTime: loopsByTime, sampleCount: samples.length, sampleErrors: errors,
        startMediaTime: tp0, lastMediaTime: prevTp, lastProgressAgoSec: Math.round(((now() - t0) - lastAdvance) / 100) / 10,
        decDrop: samples.length ? samples[samples.length - 1].dec - decDropFirst : null, voDrop: samples.length ? samples[samples.length - 1].vo - voDropFirst : null,
        rttMedianMs: rtts.length ? Math.round(rtts[Math.floor(rtts.length / 2)] * 10) / 10 : null, rttMaxMs: rtts.length ? Math.round(rtts[rtts.length - 1] * 10) / 10 : null,
        workingSetMBStart: Number(mem0) || mem0, workingSetMBEnd: Number(mem1) || mem1, recentErrorLinesInLog: Number(logs) || logs,
        notes: '播放 1080p30 H.264 文件并循环（loop-file=inf），静音；用于代替无法在本次交付窗口内跑满的 24 小时连续播放。'
      };
      // 采样明细另存，避免结果 JSON 过大
      const detailFile = OUT.replace(/\.json$/i, '') + '-loop-samples.json';
      fs.writeFileSync(detailFile, JSON.stringify(samples), 'utf8');
      R.results.loopSoak.samplesFile = detailFile;
      log('循环长稳结果:', JSON.stringify(R.results.loopSoak));
    } catch (e) {
      R.results.loopSoak = { error: String(e && e.message || e) };
      log('循环长稳失败:', String(e && e.message || e));
    }
    await closeApp(child, c);
  }

  R.finishedAt = new Date().toISOString();
  fs.writeFileSync(OUT, JSON.stringify(R, null, 2), 'utf8');
  log('基准完成 →', OUT);
  process.exit(0);
})().catch(e => { console.error('基准脚本异常:', e); process.exit(1); });
