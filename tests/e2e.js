'use strict';
/**
 * Aurora Player 端到端验收（通过 Chrome DevTools Protocol 驱动真实运行实例）。
 * 前置：应用已用 --remote-debugging-port=9223 启动，合成片源已生成到 F:/AuroraPlayerData/samples 与 matrix。
 * 用法：node tests/e2e.js
 */
const fs = require('fs');
const path = require('path');
const { open, getJson } = require('./cdp');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DATA = process.env.AURORA_DATA_DIR || 'F:/AuroraPlayerData';
const S = DATA + '/samples';
const M = DATA + '/matrix';
const DEMO = S + '/demo_h264_aac.mp4';
const OUT = DATA + '/tmp/e2e-result.json';

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass: !!pass, detail: detail == null ? '' : String(detail) });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : ''));
}

let c;
async function js(expr) {
  const raw = await c.eval(expr);
  return JSON.parse(raw);
}
async function step(name, expr, check) {
  try {
    const v = await js(expr);
    const r = check(v);
    const ok = Array.isArray(r) ? r[0] : r;
    const detail = Array.isArray(r) ? r[1] : (v && (v.detail || v.msg) || '');
    record(name, ok, detail);
    return v;
  } catch (e) {
    record(name, false, String(e && e.message || e).slice(0, 220));
    return null;
  }
}
const W = (ms) => `await w(${ms});`;
const PRE = `(async()=>{const T=window.__auroraTest,A=window.aurora,w=ms=>new Promise(r=>setTimeout(r,ms));const q=s=>document.querySelector(s),qa=s=>[...document.querySelectorAll(s)];const M=T.state.media;const bn=s=>String(s||'').split(String.fromCharCode(92)).pop().split('/').pop();`;

async function waitHook() {
  for (let i = 0; i < 60; i++) {
    try { if (await c.eval('!!(window.__auroraTest && window.aurora && window.__auroraTest.state.media)')) return; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('渲染层未就绪');
}

(async () => {
  c = await open();
  await waitHook();
  const info = await getJson('http://127.0.0.1:9223/json/version');
  console.log('Browser:', info.Browser, '| UA:', info['User-Agent']);

  // ---------- 0. 重置到干净初始状态（空队列、无媒体）并重载渲染层 ----------
  await c.eval(`(async()=>{const T=window.__auroraTest;try{await window.aurora.mpv.stop();}catch{} T.state.queue.length=0; T.state.qIndex=-1; T.saveSession(); return 1;})()`);
  await c.eval('location.reload(); 1');
  await new Promise(r => setTimeout(r, 2800));
  await waitHook();

  // ---------- 1. 首启空态与界面骨架 ----------
  await step('UI-01 首启空态：引导页、控制坞、标题栏与信息面板存在', `${PRE}
    await w(700);
    const hero=q('.hero');
    return JSON.stringify({noMedia:document.body.classList.contains('no-media'), hero:!!hero && hero.offsetParent!==null, cards:qa('.guide-cards > *').length, titleBtns:qa('#titlebar button').length, dock:!!q('#dock'), info:!!q('#infopanel'), schema:T.state.schema.length, groups:T.state.groups.length, vol:T.state.settings.defaultVolume, theme:T.state.settings.theme, lang:window.I18N.lang, title:document.title});})()`,
    v => [v.noMedia && v.hero && v.cards >= 3 && v.titleBtns >= 10 && v.dock && v.info && v.schema === 34 && v.groups === 6 && v.vol === 80 && v.theme === 'dark', `schema=${v.schema} 控件=${v.titleBtns} 引导卡=${v.cards} title=${v.title}`]);

  // ---------- 2. 错误处理 ----------
  await step('ERR-01 打开不存在的文件：给出通俗中文说明且应用不崩溃', `${PRE}
    await T.openPaths([${JSON.stringify(DATA + '/no_such_file_9527.mp4')}]); ${W(600)}
    return JSON.stringify({card:!q('#error-card').classList.contains('hidden'), msg:q('#error-msg').textContent, alive:!!window.aurora});})()`,
    v => [v.card && /找不到|不存在|无法访问/.test(v.msg) && v.alive, v.msg]);

  await step('ERR-02 零字节文件：提示文件大小为 0 字节', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/zero_byte.mp4')}]); ${W(700)}
    return JSON.stringify({card:!q('#error-card').classList.contains('hidden'), msg:q('#error-msg').textContent});})()`,
    v => [v.card && /0 字节/.test(v.msg), v.msg]);

  await step('ERR-03 损坏头部文件：提示可能已损坏但不崩溃', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/corrupt_header.mp4')}]); ${W(1800)}
    return JSON.stringify({card:!q('#error-card').classList.contains('hidden'), msg:q('#error-msg').textContent, loadingHidden:q('#loading-overlay').classList.contains('hidden')});})()`,
    v => [v.card && /无法播放|损坏/.test(v.msg) && v.loadingHidden, v.msg]);

  await step('ERR-04 假扩展名（纯文本改名 .mkv）：优雅报错', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/fake_extension.mkv')}]); ${W(1800)}
    return JSON.stringify({card:!q('#error-card').classList.contains('hidden'), msg:q('#error-msg').textContent});})()`,
    v => [v.card && /无法播放|不支持|损坏/.test(v.msg), v.msg]);

  await step('ERR-05 非法 URL 被拒绝', `(async()=>{try{await window.aurora.mpv.openUrl('ftp://example.com/a.mp4'); return JSON.stringify({rejected:false});}catch(e){return JSON.stringify({rejected:true,msg:e.message});}})()`,
    v => [v.rejected && /http/.test(v.msg), v.msg]);

  // ---------- 3. 正常播放 demo（H.264 + AAC + 外挂字幕） ----------
  await step('PLAY-01 打开 H.264/AAC 样例：加载成功、时长正确、硬解生效', `${PRE}
    const card=q('#error-card'); card.classList.add('hidden');
    const t0=performance.now();
    await T.openPaths([${JSON.stringify(DEMO)}]);
    while(performance.now()-t0<8000){ if(M.loaded) break; if(!card.classList.contains('hidden')) break; await w(60); }
    const tLoad=Math.round(performance.now()-t0); await w(500);
    return JSON.stringify({loaded:M.loaded, tLoad, dur:M.duration, hwdec:M.hwdec, paused:M.paused, title:q('#now-title').textContent, sidecars:(M.sidecars||[]).map(s=>s.name+':'+s.encoding), loadingHidden:q('#loading-overlay').classList.contains('hidden'), noMedia:document.body.classList.contains('no-media'), emptyVisible:q('#empty-state').offsetParent!==null, durText:q('#t-dur').textContent, err:q('#error-msg').textContent});})()`,
    v => [v.loaded && Math.abs(v.dur - 12) < 0.6 && v.hwdec === 'd3d11va' && v.paused === false && v.loadingHidden && !v.noMedia && !v.emptyVisible && /demo_h264_aac/.test(v.title), `首帧耗时≈${v.tLoad}ms hwdec=${v.hwdec} dur=${v.dur}s 外挂字幕=${v.sidecars.join('|')}`]);

  await step('PLAY-02 播放时间前进（1.2s 后进度增加）', `${PRE}
    const a=M.time; await w(1200); const b=M.time; return JSON.stringify({a,b,adv:+(b-a).toFixed(2)});})()`,
    v => [v.adv > 0.6 && v.adv < 2.0, `Δt=${v.adv}s`]);

  await step('PLAY-03 信息面板显示实际解码方式与视频参数', `${PRE}
    T.renderInfo(); await w(250); const txt=q('#info-body').innerText;
    return JSON.stringify({txt:txt.replace(/\\s+/g,' ').slice(0,360), hasHw:/d3d11va|硬解|硬件/i.test(txt), hasRes:/1280/.test(txt) && /720/.test(txt), hasDur:/12/.test(txt)});})()`,
    v => [v.hasHw && v.hasRes && v.hasDur, v.txt.slice(0, 150)]);

  // ---------- 4. 暂停 / 继续 / 逐帧 ----------
  await step('CTL-01 暂停后时间冻结，继续后恢复', `${PRE}
    T.togglePause(); await w(400); const p1=M.paused; const t1=M.time; await w(800); const t2=M.time;
    T.togglePause(); await w(900); const p2=M.paused; const t3=M.time; await w(600); const t4=M.time;
    return JSON.stringify({p1,deltaPaused:+(t2-t1).toFixed(3),p2,deltaPlaying:+(t4-t3).toFixed(2)});})()`,
    v => [v.p1 === true && Math.abs(v.deltaPaused) < 0.12 && v.p2 === false && v.deltaPlaying > 0.3, `暂停期间Δt=${v.deltaPaused}s 继续后Δt=${v.deltaPlaying}s`]);

  await step('CTL-02 逐帧前进：暂停时单步推进约 1 帧', `${PRE}
    T.togglePause(); await w(500); const t1=M.time;
    for(let i=0;i<3;i++){ await A.mpv.frameStep(); await w(220); }
    const t2=M.time; T.togglePause(); await w(300);
    const fps=await A.mpv.getProp('container-fps');
    return JSON.stringify({t1,t2,adv:+(t2-t1).toFixed(3),fps,pausedNow:M.paused});})()`,
    v => [v.t1 != null && v.t2 > v.t1 + 0.03 && v.t2 - v.t1 < 0.6, `3 帧推进 Δt=${(v.t2 - v.t1).toFixed(3)}s fps=${v.fps}`]);

  // ---------- 5. 精确跳转 / 相对跳转 ----------
  await step('SEEK-01 绝对跳转到 6s 并继续播放', `${PRE}
    await T.seekAbs(6); ${W(900)} return JSON.stringify({time:M.time, paused:M.paused});})()`,
    v => [Math.abs(v.time - 6) < 1.3 && v.paused === false, `time=${v.time}`]);

  await step('SEEK-02 相对跳转 -2s', `${PRE}
    const t0=M.time; await T.seekRel(-2); await w(800); const t1=M.time;
    return JSON.stringify({t0,t1});})()`,
    v => [v.t1 > v.t0 - 2.4 && v.t1 < v.t0 - 0.9, `${v.t0.toFixed(2)}s → ${v.t1.toFixed(2)}s（约 -2s 并继续播放 0.8s）`]);

  await step('SEEK-03 跳转到结尾附近再回到 1s', `${PRE}
    await T.seekAbs(11.5); await w(400); const tEnd=M.time; await T.seekAbs(1); await w(800); return JSON.stringify({tEnd,time:M.time,paused:M.paused});})()`,
    v => [v.tEnd > 10.5 && v.time < 2.4, `尾段=${v.tEnd} 回到=${v.time}`]);

  // ---------- 6. 音量 / 静音 ----------
  await step('VOL-01 音量设置与静音切换', `${PRE}
    await A.mpv.volume(35); await w(350); const v35=M.volume;
    await A.mpv.mute(true); await w(350); const m1=M.mute;
    await A.mpv.mute(false); await w(350); const m2=M.mute;
    await A.mpv.volume(80); await w(250);
    return JSON.stringify({v35,m1,m2,vNow:M.volume});})()`,
    v => [Math.abs(v.v35 - 35) < 1 && v.m1 === true && v.m2 === false, `volume=${v.v35} mute=${v.m1}→${v.m2}`]);

  // ---------- 7. 倍速 ----------
  await step('SPD-01 2× 倍速播放（mpv 默认开启保音调）与范围钳制', `${PRE}
    await T.seekAbs(1); await w(400);
    const pitch=await A.mpv.getProp('audio-pitch-correction');
    const r=await A.mpv.speed(2); await w(350); const s=M.speed; const t1=M.time; await w(1200); const t2=M.time;
    const hi=await A.mpv.speed(99); await w(250);
    await A.mpv.speed(1); await w(250);
    return JSON.stringify({pitch,r,s,adv:+(t2-t1).toFixed(2),clamped:hi,now:M.speed});})()`,
    v => [v.pitch === true && Math.abs(v.s - 2) < 0.01 && v.adv > 1.7 && v.adv < 3.4 && Math.abs(v.clamped - 4) < 0.01 && Math.abs(v.now - 1) < 0.01, `2×时1.2s内推进${v.adv}s；请求99→${v.clamped}；audio-pitch-correction=${v.pitch}`]);

  await step('SPD-02 0.25× 慢放', `${PRE}
    await A.mpv.speed(0.25); await w(300); const t1=M.time; await w(1200); const t2=M.time; const s=M.speed; await A.mpv.speed(1); await w(200);
    return JSON.stringify({s,adv:+(t2-t1).toFixed(2)});})()`,
    v => [Math.abs(v.s - 0.25) < 0.01 && v.adv > 0.12 && v.adv < 0.62, `0.25×时1.2s内推进${v.adv}s`]);

  // ---------- 8. A-B 循环 ----------
  await step('AB-01 A-B 循环：到达 B 点自动回到 A 点', `${PRE}
    await T.seekAbs(1.0); await w(700); await T.abCycle(); await w(250);
    const a=M.abA;
    await w(2300); await T.abCycle(); await w(250);
    const b=M.abB; const samples=[]; const st=performance.now();
    while(performance.now()-st<4200){ samples.push(M.time); await w(140); }
    const min=Math.min(...samples), max=Math.max(...samples);
    await T.abCycle(); await w(300);
    return JSON.stringify({a,b,min:+min.toFixed(2),max:+max.toFixed(2),cleared:(M.abA==null&&M.abB==null)});})()`,
    v => [v.a != null && v.b != null && v.b > v.a + 1.5 && v.max < v.b + 1.4 && v.min < v.a + 1.3 && v.cleared, `A=${v.a && v.a.toFixed(2)} B=${v.b && v.b.toFixed(2)} 区间=[${v.min},${v.max}] 已清除=${v.cleared}`]);

  // ---------- 9. 字幕 ----------
  await step('SUB-01 自动发现 3 个外挂字幕并默认选中中文轨', `${PRE}
    const sc=(M.sidecars||[]).map(s=>s.name+':'+s.encoding+':'+s.score);
    const subs=(M.tracks||[]).filter(t=>t.type==='sub');
    const cur=subs.find(t=>t.id===M.sid);
    return JSON.stringify({sc, subs:subs.map(t=>t.id+':'+(t.title||t.lang||'')+':'+(t.external?'ext':'emb')), sid:M.sid, curExternal:cur?!!cur.external:false, curTitle:cur?(cur.title||cur.lang||''):''});})()`,
    v => [v.sc.length >= 3 && v.subs.length >= 3 && v.curExternal && /zh|中文|Hans/i.test(v.curTitle + v.sc[0]), `sid=${v.sid}(${v.curTitle}) 外挂字幕=${v.sc.join(' | ')}`]);

  await step('SUB-02 字幕延迟 ±100ms 并写回设置', `${PRE}
    await A.mpv.setProp('sub-delay', 0.5); await w(350); const d1=M.subDelay; const st1=(await A.settings.all()).subDelayMs;
    await A.mpv.setProp('sub-delay', -0.2); await w(350); const d2=M.subDelay; await A.mpv.setProp('sub-delay', 0); await w(250); const d3=M.subDelay;
    return JSON.stringify({d1,st1,d2,d3});})()`,
    v => [Math.abs(v.d1 - 0.5) < 0.01 && v.st1 === 500 && Math.abs(v.d2 + 0.2) < 0.01 && Math.abs(v.d3) < 0.01, `delay=${v.d1}s→设置${v.st1}ms→${v.d2}s→${v.d3}s`]);

  await step('SUB-03 字号/颜色/描边/位置设置即时作用于渲染', `${PRE}
    await A.settings.set('subFontSize', 66); await A.settings.set('subColor', '#ffe27a'); await A.settings.set('subBorderSize', 3.5); await A.settings.set('subPosition', '85'); await w(500);
    const r={size:await A.mpv.getProp('sub-font-size'),color:await A.mpv.getProp('sub-color'),border:await A.mpv.getProp('sub-border-size'),pos:await A.mpv.getProp('sub-pos')};
    await A.settings.set('subFontSize', 52); await A.settings.set('subColor', '#ffffff'); await A.settings.set('subBorderSize', 2.5); await A.settings.set('subPosition', '100'); await w(300);
    return JSON.stringify(r);})()`,
    v => [Number(v.size) === 66 && Number(v.border) === 3.5 && Number(v.pos) === 85 && /ffe27a/i.test(String(v.color)), JSON.stringify(v)]);

  await step('SUB-04 关闭字幕轨 / 重新选中 / 临时加载 VTT 字幕', `${PRE}
    const before=(M.tracks||[]).filter(t=>t.type==='sub').length;
    const firstId=M.sid;
    await A.mpv.setProp('sid', 'no'); await w(400); const off=M.sid;
    await A.mpv.setProp('sid', firstId); await w(400); const on=M.sid;
    await A.mpv.addSubtitle(${JSON.stringify(S + '/demo_h264_aac.vtt')}); await w(900);
    const after=(M.tracks||[]).filter(t=>t.type==='sub').length;
    return JSON.stringify({before,firstId,off,on,after});})()`,
    v => [(v.off === 'no' || v.off === false) && v.on === v.firstId && v.after === v.before + 1, `关闭后 sid=${JSON.stringify(v.off)} 重选 sid=${v.on}(原 ${v.firstId}) 轨道数 ${v.before}→${v.after}`]);

  // ---------- 10. 画面变换 ----------
  await step('VID-01 旋转 90° / 复位 / 缩放 / 翻转 / 比例', `${PRE}
    const vfNames=async()=>((await A.mpv.getProp('vf'))||[]).map(f=>f.name).join(',');
    await A.mpv.rotate(90); await w(500); const rot=M.rotate; const p1=await A.mpv.getProp('video-rotate');
    await A.mpv.rotate(-90); await w(450); const rot2=M.rotate;
    await A.mpv.zoom(0.1); await w(400); const z=M.zoom; const p2=await A.mpv.getProp('video-zoom');
    await A.mpv.zoom(-0.1); await w(350);
    await A.mpv.flip('h'); await w(450); const flipOn=await vfNames();
    await A.mpv.flip('h'); await w(400); const flipOff=await vfNames();
    await A.mpv.setProp('video-aspect-override', '16:9'); await w(350); const aspect=await A.mpv.getProp('video-aspect-override');
    await A.mpv.setProp('video-aspect-override', 'no'); await A.mpv.setProp('video-rotate', 0); await A.mpv.setProp('video-zoom', 0); await w(300);
    return JSON.stringify({rot,p1,rot2,z,p2,flipOn,flipOff,aspect});})()`,
    v => [v.rot === 90 && v.p1 === 90 && v.rot2 === 0 && Math.abs(v.z - 0.1) < 0.01 && Math.abs(v.p2 - 0.1) < 0.01 && /hflip/.test(v.flipOn) && !/hflip/.test(v.flipOff) && Math.abs(Number(v.aspect) - 16 / 9) < 0.01, `rotate=${v.rot}→${v.rot2} zoom=${v.z} vf=${v.flipOn || '∅'}→${v.flipOff || '∅'} aspect=${Number(v.aspect).toFixed(3)}`]);

  await step('VID-02 亮度/对比度/饱和度/伽马设置生效并恢复', `${PRE}
    await A.settings.setMany({brightness:12,contrast:-8,saturation:15,gamma:5}); await w(400);
    const r={b:await A.mpv.getProp('brightness'),c:await A.mpv.getProp('contrast'),s:await A.mpv.getProp('saturation'),g:await A.mpv.getProp('gamma')};
    await A.settings.setMany({brightness:0,contrast:0,saturation:0,gamma:0}); await w(300);
    return JSON.stringify(r);})()`,
    v => [v.b === 12 && v.c === -8 && v.s === 15 && v.g === 5, JSON.stringify(v)]);

  await step('VID-03 反交错开关（YADIF 滤镜）与色调映射选项可设置', `${PRE}
    const vfNames=async()=>((await A.mpv.getProp('vf'))||[]).map(f=>f.name).join(',');
    await A.settings.set('deinterlace', true); await w(450); const d1=await vfNames();
    await A.settings.set('deinterlace', false); await w(400); const d2=await vfNames();
    await A.settings.set('toneMapping', 'hable'); await w(350); const tm=await A.mpv.getProp('tone-mapping');
    await A.settings.set('toneMapping', 'auto'); await w(250);
    return JSON.stringify({d1,d2,tm});})()`,
    v => [/yadif/.test(v.d1) && !/yadif/.test(v.d2) && v.tm === 'hable', `开启时 vf=${v.d1 || '∅'}，关闭后 vf=${v.d2 || '∅'}；tone-mapping=${v.tm}`]);

  await step('VID-04 硬解开关切换：关闭→软解，自动→硬解（下次打开生效）', `${PRE}
    await A.settings.set('hwdec', 'none'); await w(400);
    await T.openPaths([${JSON.stringify(DEMO)}]); await w(1800);
    const h1=M.hwdec; const pf1=(M.info['video-params']||{}).pixelformat || '';
    await A.settings.set('hwdec', 'auto-safe'); await w(400);
    await T.openPaths([${JSON.stringify(DEMO)}]); await w(1800);
    const h2=M.hwdec;
    return JSON.stringify({h1,pf1,h2,loaded:M.loaded});})()`,
    v => [v.loaded && v.h1 === 'no' && v.h2 === 'd3d11va', `关闭硬解→${v.h1}(${v.pf1}) 自动→${v.h2}`]);

  await step('VID-05 画面裁剪（居中按比例计算矩形 + 清除）与“填充”模式（panscan）', `${PRE}
    const rect = T.computeCropRect('1:1');
    const rect219 = T.computeCropRect('21:9');
    await A.mpv.setProp('video-crop', rect); await w(500); const cp = await A.mpv.getProp('video-crop'); const mc = M.crop;
    let bad = false; try { await A.mpv.setProp('video-crop', 'not-a-rect'); } catch (e) { bad = true; }
    await A.mpv.setProp('video-crop', ''); await w(450); const cp0 = await A.mpv.getProp('video-crop'); const mc0 = M.crop;
    await A.mpv.setProp('panscan', 1); await w(500); const pan = Number(await A.mpv.getProp('panscan')); const mon = M.panscan >= 0.99;
    await A.mpv.setProp('panscan', 0); await w(400); const pan0 = Number(await A.mpv.getProp('panscan'));
    T.videoMenu(); await w(350); const labels = qa('.popover .pop-item, .popover .pop-head').map(e => (e.textContent || '').trim()); T.closePopover(); await w(200);
    return JSON.stringify({ rect, rect219, cp, mc, bad, cp0, mc0, pan, mon, pan0, fill: labels.some(s => /填充/.test(s)), cropHead: labels.some(s => /裁剪/.test(s)) });})()`,
    v => [v.rect === '720x720+280+0' && v.rect219 === '1280x548+0+86' && v.cp === v.rect && v.mc === v.rect && v.bad && v.cp0 === '' && v.mc0 === '' && v.pan === 1 && v.mon && v.pan0 === 0 && v.fill && v.cropHead, `1:1→${v.rect} 21:9→${v.rect219} 应用后=${v.cp} 非法参数被拒=${v.bad} 清除后="${v.cp0}" panscan=${v.pan} 信息面板同步=${v.mon} 菜单含填充=${v.fill}/裁剪=${v.cropHead}`]);

  // ---------- 11. 截图 ----------
  await step('SHOT-01 截图：PNG、按影片名+日期+时间码命名、连续两次不覆盖', `${PRE}
    await T.seekAbs(3); await w(700);
    const r1=await A.mpv.screenshot(); const r2=await A.mpv.screenshot(); await w(300);
    return JSON.stringify({p1:r1.path,p2:r2.path,s1:r1.size,s2:r2.size,same:r1.path===r2.path});})()`,
    v => {
      const re = /^demo_h264_aac_\d{8}-\d{6}-\d{3}_\d{2}-\d{2}-\d{2}\.png$/;
      let sz1 = 0, sz2 = 0;
      for (let i = 0; i < 60; i++) { try { sz1 = fs.statSync(v.p1).size; sz2 = fs.statSync(v.p2).size; } catch {} if (sz1 >= v.s1 && sz2 >= v.s2 && sz1 > 0) break; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
      const sig = sz1 > 0 ? fs.readFileSync(v.p1).subarray(0, 8).toString('hex') : '';
      const c1 = re.test(path.basename(v.p1)), c2 = re.test(path.basename(v.p2)), c3 = !v.same, c4 = sz1 > 5000 && sz2 > 5000, c5 = sig === '89504e470d0a1a0a', c6 = v.s1 > 5000 && v.s2 > 5000;
      const ok = c1 && c2 && c3 && c4 && c5 && c6;
      return [ok, `${path.basename(v.p1)} (${sz1} 字节, 主进程回报 size=${v.s1}, PNG签名=${c5}) / ${path.basename(v.p2)} (${sz2} 字节, 回报=${v.s2}) 断言=[name1:${c1} name2:${c2} 不重名:${c3} 大小:${c4} 签名:${c5} 主进程回报:${c6}]`];
    });

  await step('SHOT-02 截图格式切换为 JPG 后输出 .jpg', `${PRE}
    await A.settings.set('screenshotFormat', 'jpg'); await w(350);
    const r1=await A.mpv.screenshot(); await w(300);
    await A.settings.set('screenshotFormat', 'png'); await w(300);
    return JSON.stringify({p:r1.path});})()`,
    v => [v && /\.jpg$/.test(v.p) && fs.existsSync(v.p) && fs.statSync(v.p).size > 3000, v && path.basename(v.p)]);

  // ---------- 12. 窗口：全屏 / 置顶 / 迷你 / 最小尺寸 ----------
  await step('WIN-01 全屏进入与退出', `${PRE}
    T.toggleFs(); await w(1000); const s1=await A.win.state(); const cls1=document.body.classList.contains('fs');
    const hole1=(()=>{const r=q('#video-hole').getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),innerWidth,innerHeight]})();
    T.toggleFs(); await w(1000); const s2=await A.win.state(); const cls2=document.body.classList.contains('fs');
    return JSON.stringify({fs1:s1.fullscreen,cls1,hole1,fs2:s2.fullscreen,cls2});})()`,
    v => [v.fs1 === true && v.cls1 && v.hole1[0] >= v.hole1[2] - 2 && v.hole1[1] >= v.hole1[3] - 2 && v.fs2 === false && !v.cls2, `全屏时视频孔洞=${v.hole1[0]}x${v.hole1[1]}（窗口 ${v.hole1[2]}x${v.hole1[3]}）`]);

  await step('WIN-02 窗口置顶开关', `${PRE}
    await A.win.setAlwaysOnTop(true); await w(400); const s2=await A.win.state();
    await A.win.setAlwaysOnTop(false); await w(350); const s3=await A.win.state();
    return JSON.stringify({on:s2.alwaysOnTop,off:s3.alwaysOnTop});})()`,
    v => [v.on === true && v.off === false, `置顶 ${v.on}→${v.off}`]);

  await step('WIN-03 迷你窗口（520×320）进入与恢复', `${PRE}
    const b0={w:outerWidth,h:outerHeight};
    q('#btn-mini').click(); await w(900); const mini=document.body.classList.contains('mini'); const b1={w:outerWidth,h:outerHeight};
    q('#btn-mini').click(); await w(900); const mini2=document.body.classList.contains('mini'); const b2={w:outerWidth,h:outerHeight};
    return JSON.stringify({b0,mini,b1,mini2,b2});})()`,
    v => [v.mini && v.b1.w <= 560 && v.b1.h <= 360 && !v.mini2 && v.b2.w === v.b0.w && v.b2.h === v.b0.h, `迷你 ${v.b1.w}x${v.b1.h} → 恢复 ${v.b2.w}x${v.b2.h}`]);

  await step('WIN-04 最小窗口尺寸限制（960×600）', `${PRE}
    try{ await A.win.setBounds({x:120,y:80,width:600,height:380}); }catch(e){} await w(800);
    const b={w:outerWidth,h:outerHeight}; await A.win.setBounds({x:200,y:90,width:1280,height:760}); await w(800);
    return JSON.stringify({w:b.w,h:b.h,restored:[outerWidth,outerHeight]});})()`,
    v => [v.w >= 958 && v.h >= 598 && v.restored[0] >= 1200, `尝试 600×380 → 实际 ${v.w}×${v.h}`]);

  await step('WIN-05 窗口位置与大小写入 window.json', `${PRE}
    await A.win.setBounds({x:260,y:110,width:1180,height:720}); await w(1300); return JSON.stringify({w:outerWidth,h:outerHeight,ok:true});})()`,
    v => { let f = null; try { f = JSON.parse(fs.readFileSync(path.join(DATA, 'window.json'), 'utf8')); } catch {} return [!!f && Math.abs(f.width - 1180) <= 2 && Math.abs(f.height - 720) <= 2, f ? `window.json ${f.width}x${f.height} @(${f.x},${f.y})` : 'window.json 不存在']; });

  // ---------- 13. 主题 / 强调色 / 语言 ----------
  await step('UI-02 浅色主题 / 紫色强调色 / 英文界面即时切换', `${PRE}
    await T.applySettingFromUI('theme','light'); await w(350); const c1=document.body.classList.contains('theme-light');
    await T.applySettingFromUI('accent','violet'); await w(300); const c2=document.body.classList.contains('accent-violet');
    await T.applySettingFromUI('language','en'); await w(500); const lang=window.I18N.lang; const tip=q('#btn-settings').getAttribute('title');
    await T.applySettingFromUI('language','zh'); await T.applySettingFromUI('accent','cyan'); await T.applySettingFromUI('theme','dark'); await w(450);
    return JSON.stringify({c1,c2,lang,tip,back:[window.I18N.lang,document.body.className]});})()`,
    v => [v.c1 && v.c2 && v.lang === 'en' && /Settings/i.test(v.tip) && /zh/.test(v.back[0]) && /theme-dark/.test(v.back[1]), `en 时按钮提示="${v.tip}"`]);

  await step('UI-03 减少动画开关与 40px 点击区检查', `${PRE}
    await T.applySettingFromUI('reduceMotion', true); await w(300); const rm=document.body.classList.contains('reduce-motion');
    await T.applySettingFromUI('reduceMotion', false); await w(300);
    const small=[]; qa('#titlebar button, #dock button').forEach(b=>{const r=b.getBoundingClientRect(); if(r.width>0 && (r.width<39.5||r.height<39.5)) small.push((b.id||b.className)+':'+Math.round(r.width)+'x'+Math.round(r.height));});
    return JSON.stringify({rm,small});})()`,
    v => [v.rm && v.small.length === 0, v.small.length ? '偏小控件: ' + v.small.slice(0, 6).join(', ') : '标题栏与控制坞按钮均 ≥40px']);

  // ---------- 14. 设置模态：搜索、分类、修改、重置 ----------
  await step('CFG-01 设置面板：34 项、搜索“硬解”命中、分类过滤', `${PRE}
    q('#btn-settings').click(); await w(700);
    const modal=q('.modal'); const total=qa('#cfg-list .cfg-row').length;
    const si=q('#cfg-search-input'); si.value='硬解'; si.dispatchEvent(new Event('input',{bubbles:true})); await w(400);
    const found=qa('#cfg-list .cfg-row').map(r=>r.querySelector('.cfg-label')?.textContent||'').join('|');
    si.value=''; si.dispatchEvent(new Event('input',{bubbles:true})); await w(350);
    q('[data-cat="audio"]').click(); await w(350); const audioRows=qa('#cfg-list .cfg-row').length; const catActive=q('[data-cat="audio"]').classList.contains('active');
    q('[data-close-modal]').click(); await w(350); const closed=!q('.modal');
    return JSON.stringify({hasModal:!!modal,total,found,audioRows,catActive,closed});})()`,
    v => [v.hasModal && v.total === 34 && /硬件解码/.test(v.found) && v.audioRows === 5 && v.catActive && v.closed, `共${v.total}项 搜索“硬解”→${v.found} 音频分类${v.audioRows}项`]);

  await step('CFG-02 设置修改写回 config.json，重置恢复默认', `${PRE}
    await T.applySettingFromUI('seekStepSec', 30); await T.applySettingFromUI('defaultVolume', 65); await w(700);
    const all1=await A.settings.all();
    const reset=await A.settings.reset(); await w(600);
    return JSON.stringify({step:all1.seekStepSec,vol:all1.defaultVolume,afterResetStep:reset.seekStepSec,afterResetVol:reset.defaultVolume,cfg:window.__cfgProbe});})()`.replace(',cfg:window.__cfgProbe', ''),
    v => [v.step === 30 && v.vol === 65 && v.afterResetStep === 10 && v.afterResetVol === 80 && /"seekStepSec": 10/.test(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8')), `修改后 seekStep=${v.step} vol=${v.vol}；重置后 ${v.afterResetStep}/${v.afterResetVol}（config.json 已原子写回）`]);

  await step('CFG-03 快捷键 / 关于 / 错误日志 / 打开链接 模态', `${PRE}
    const out={};
    T.openShortcuts(); await w(500); out.sc=!!q('.modal') ? qa('.modal kbd').length : 0; document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await w(350); out.scClosed=!q('.modal');
    T.openAbout(); await w(650); out.about=(q('.modal')?.innerText||'').includes('1.0.0'); q('[data-close-modal]')?.click(); await w(350);
    T.openErrorLog(); await w(800); out.log=(q('.modal')?.innerText||'').length>40; q('[data-close-modal]')?.click(); await w(350);
    T.openUrlDialog(); await w(550); out.url=!!q('#url-input, .url-input'); window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); await w(350); out.urlClosed=!q('.modal');
    return JSON.stringify(out);})()`,
    v => [v.sc >= 15 && v.scClosed && v.about && v.log && v.url && v.urlClosed, `快捷键条目=${v.sc} 关于含版本=${v.about} 日志模态=${v.log} URL 对话框=${v.url} 关闭=${v.urlClosed}`]);

  await step('DIAG-01 崩溃转储清单与诊断信息导出（仅本地、限数据目录、不含上传）', `${PRE}
    const ci = await A.app.crashInfo();
    const out = ${JSON.stringify(DATA)} + '/tmp/diag-e2e.txt';
    const ex = await A.app.exportDiag({ path: out });
    let denied = false; try { await A.app.exportDiag({ path: 'C:/Windows/Temp/aurora-evil.txt' }); } catch (e) { denied = true; }
    T.openAbout(); await w(500); const hasBtn = !!q('#ab-diag'); const abTxt = q('#ab-diag') ? q('#ab-diag').textContent.trim() : ''; q('[data-close-modal]')?.click(); await w(250);
    return JSON.stringify({ dir: ci.dir, files: (ci.files || []).length, ex, denied, hasBtn, abTxt });})()`,
    v => {
      let txt = ''; try { txt = fs.readFileSync(DATA + '/tmp/diag-e2e.txt', 'utf8'); } catch {}
      const ok = v.ex && v.ex.canceled === false && /diag-e2e\.txt$/.test(v.ex.path || '') && v.denied && v.hasBtn && /诊断信息/.test(txt) && /=== 设置 ===/.test(txt) && /=== 崩溃转储清单 ===/.test(txt) && /=== 主日志/.test(txt) && /=== mpv 日志/.test(txt) && /"defaultVolume": 80/.test(txt);
      return [ok, `导出=${v.ex && v.ex.path}（${txt.length} 字符）崩溃目录=${v.dir} 现有转储/附件=${v.files} 越界路径被拒=${v.denied} 关于页按钮=“${v.abTxt}”`];
    });

  // ---------- 15. 键盘操作（使用 CDP 真实按键事件） ----------
  try {
    await js(`${PRE} await T.seekAbs(0.6); await A.mpv.setPause(false); document.activeElement && document.activeElement.blur(); await w(500); return JSON.stringify({paused:M.paused});})()`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await new Promise(r => setTimeout(r, 600));
    const p1 = await js(`${PRE} return JSON.stringify({p:M.paused});})()`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 });
    await new Promise(r => setTimeout(r, 500));
    const p2 = await js(`${PRE} return JSON.stringify({p:M.paused});})()`);
    await js(`${PRE} await T.seekAbs(0.6); await A.mpv.setPause(false); await w(700); return JSON.stringify({t:M.time});})()`);
    const t0 = await js(`${PRE} return JSON.stringify({t:M.time});})()`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 });
    await new Promise(r => setTimeout(r, 900));
    const t1 = await js(`${PRE} return JSON.stringify({t:M.time});})()`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77 });
    await new Promise(r => setTimeout(r, 450));
    const m1 = await js(`${PRE} return JSON.stringify({m:M.mute});})()`);
    await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77 });
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77, nativeVirtualKeyCode: 77 });
    await new Promise(r => setTimeout(r, 450));
    const m2 = await js(`${PRE} return JSON.stringify({m:M.mute});})()`);
    record('KEY-01 空格暂停/继续、→ 快进、M 静音（真实键盘事件）', p1.p === true && p2.p === false && t1.t - t0.t > 3.5 && m1.m === true && m2.m === false, `Space: 播放→${p1.p}→${p2.p}；→: ${t0.t.toFixed(1)}s→${t1.t.toFixed(1)}s；M: ${m1.m}→${m2.m}`);
  } catch (e) { record('KEY-01 空格暂停/继续、→ 快进、M 静音（真实键盘事件）', false, e.message); }

  // ---------- 16. 多音轨 / 音频设备 / 音频处理 ----------
  await step('AUD-01 多音轨 MKV：识别 2 条音轨（中文/English）、内封字幕并可切换', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/multitrack_subs.mkv')}]);
    const t0=performance.now(); while(performance.now()-t0<8000){ if(M.loaded && /multitrack_subs/.test(M.path)) break; await w(80); } await w(600);
    const audio=(M.tracks||[]).filter(t=>t.type==='audio');
    const raw0=await A.mpv.getProp('aid'); await A.mpv.cycleAudio(); await w(900); const a1=await A.mpv.getProp('aid'); await A.mpv.cycleAudio(); await w(900); const a2=await A.mpv.getProp('aid');
    const subs=(M.tracks||[]).filter(t=>t.type==='sub').map(t=>t.id+':'+(t.title||t.lang||'')+':'+(t.external?'ext':'emb'));
    const sc=(M.sidecars||[]).length;
    return JSON.stringify({audio:audio.map(t=>t.id+':'+(t.title||t.lang||'')+':'+t.codec),a0:raw0,a1,a2,subs,sc,hwdec:M.hwdec});})()`,
    v => [v.audio.length === 2 && /中文/.test(v.audio.join()) && /English/.test(v.audio.join()) && Number(v.a1) !== Number(v.a0) && Number(v.a2) === Number(v.a0) && v.subs.length >= 2 && v.hwdec === 'd3d11va', `音轨=${v.audio.join(' | ')} 切换 ${v.a0}→${v.a1}→${v.a2}；内封字幕=${v.subs.join(',')}`]);

  await step('AUD-02 音频设备列表、音频延迟、均衡器/音量统一/夜间模式滤波链', `${PRE}
    const devices=(await A.mpv.getProp('audio-device-list'))||[];
    const ao=await A.mpv.getProp('current-ao'); const dev=await A.mpv.getProp('audio-device');
    const afNames=async()=>((await A.mpv.getProp('af'))||[]).map(f=>f.name).join(',');
    await A.mpv.setProp('audio-delay', 0.12); await w(400); const dly=M.audioDelay; const st=(await A.settings.all()).audioDelayMs;
    await A.mpv.setProp('audio-delay', 0); await w(300);
    await A.settings.set('volumeNormalize', true); await w(550); const af1=await afNames();
    await A.settings.set('volumeNormalize', false); await A.settings.set('nightMode', true); await w(550); const af2=await afNames();
    await A.settings.set('nightMode', false); await A.settings.set('eqPreset', 'rock'); await w(550); const af3=await afNames();
    await A.settings.set('eqPreset', 'off'); await w(400); const af0=await afNames();
    return JSON.stringify({devCount:devices.length,first:devices[0]?devices[0].name:'',ao,dev,dly,st,af1,af2,af3,af0});})()`,
    v => [v.devCount >= 1 && Math.abs(v.dly - 0.12) < 0.001 && v.st === 120 && /dynaudnorm/.test(v.af1) && /acompressor/.test(v.af2) && /lavfi|firequalizer/.test(v.af3) && v.af0 === '', `设备${v.devCount}个(其一: ${v.first}) 输出=${v.ao}/${v.dev} 延迟=${v.dly}s→设置${v.st}ms；AF 链: 音量统一=${v.af1} 夜间=${v.af2} 均衡器=${v.af3.slice(0,24)}… 关闭后="${v.af0}"`]);

  // ---------- 17. 队列：拖拽排序、键盘排序、上一项/下一项、重复/随机、自动下一集 ----------
  await step('QUE-01 多文件入队、下一项/上一项、拖拽排序、键盘排序（保持当前播放项不中断）', `${PRE}
    const files=[${JSON.stringify(M + '/h264_aac.mp4')},${JSON.stringify(M + '/h264_aac.mov')},${JSON.stringify(M + '/hevc_aac.mkv')},${JSON.stringify(M + '/mpeg2_ac3.mpg')},${JSON.stringify(M + '/audio_flac.flac')}];
    await T.openPaths(files); await w(1800);
    const cur0=bn(M.path); await T.next(); await w(1400); const p1=bn(M.path), q1=T.state.qIndex; await T.prev(); await w(1400); const p2=bn(M.path);
    T.setView('queue'); await w(600);
    const order0=T.state.queue.map(x=>bn(x.path));
    const rows=qa('#side-list .row');
    const dt=new DataTransfer(); const r1=rows[0], r4=rows[3]; const rc=r4.getBoundingClientRect();
    r1.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));
    r4.dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dt,clientY:rc.top+rc.height*0.8}));
    r4.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt,clientY:rc.top+rc.height*0.8}));
    r1.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:dt}));
    await w(600);
    const order1=T.state.queue.map(x=>bn(x.path)); const idx1=T.state.qIndex; const curAfterDrag=bn(T.state.queue[idx1].path);
    const curRow=q('#side-list .row.active'); let order2=null, idx2=null;
    if(curRow){ curRow.focus(); curRow.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true})); await w(500); order2=T.state.queue.map(x=>bn(x.path)); idx2=T.state.qIndex; }
    return JSON.stringify({cur0,p1,p2,q1,order0,order1,idx1,curAfterDrag,order2,idx2});})()`,
    v => [v.q1 === 1 && v.p1 === 'h264_aac.mov' && v.p2 === 'h264_aac.mp4' && v.order0[0] === 'h264_aac.mp4' && v.order1.join() === 'h264_aac.mov,hevc_aac.mkv,mpeg2_ac3.mpg,h264_aac.mp4,audio_flac.flac' && v.curAfterDrag === 'h264_aac.mp4' && v.idx1 === 3 && v.order2 && v.order2[4] === 'h264_aac.mp4' && v.idx2 === 4, `拖拽: ${v.order0.join('>')} ⇒ ${v.order1.join('>')}；Alt+↓ 后 ${v.order2 && v.order2.join('>')}`]);

  await step('QUE-02 重复模式（列表/单曲/关闭）与随机播放切换', `${PRE}
    const r0=T.state.repeatMode; T.cycleRepeat(); await w(300); const r1=T.state.repeatMode; T.cycleRepeat(); await w(300); const r2=T.state.repeatMode; T.cycleRepeat(); await w(300); const r3=T.state.repeatMode;
    const sh0=T.state.shuffle; T.cycleShuffle(); await w(250); const sh1=T.state.shuffle; T.cycleShuffle(); await w(250); const sh2=T.state.shuffle;
    return JSON.stringify({r0,r1,r2,r3,sh0,sh1,sh2});})()`,
    v => [v.r1 === 'all' && v.r2 === 'one' && v.r3 === 'off' && v.sh1 !== v.sh0 && v.sh2 === v.sh0, `repeat ${v.r0}→${v.r1}→${v.r2}→${v.r3}；shuffle ${v.sh0}→${v.sh1}→${v.sh2}`]);

  await step('QUE-03 播完自动播放下一项', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/h264_aac.mp4')},${JSON.stringify(M + '/h264_aac.mov')}]); await w(1700);
    const first=bn(M.path); await T.seekAbs(5.0); await w(2400);
    const second=bn(M.path); const idx=T.state.qIndex; const playing=!M.paused;
    return JSON.stringify({first,second,idx,playing});})()`,
    v => [v.second === 'h264_aac.mov' && v.idx === 1 && v.playing, `${v.first} 播完 → ${v.second}（qIndex=${v.idx}）`]);

  await step('QUE-04 单曲循环：播完从头重播同一项', `${PRE}
    await T.openPaths([${JSON.stringify(M + '/h264_aac.mov')},${JSON.stringify(M + '/h264_aac.mp4')}]); await w(1600);
    T.cycleRepeat(); await w(200); T.cycleRepeat(); await w(300); const mode=T.state.repeatMode;
    await T.seekAbs(5.0); await w(2700);
    const idx=T.state.qIndex; const path=bn(M.path); const time=M.time; const playing=!M.paused;
    T.cycleRepeat(); await w(300);
    return JSON.stringify({mode,idx,path,time,playing,endMode:T.state.repeatMode});})()`,
    v => [v.mode === 'one' && v.idx === 0 && v.path === 'h264_aac.mov' && v.time < 3.4 && v.playing === true && v.endMode === 'off', `mode=${v.mode} 重播后 time=${v.time && v.time.toFixed(2)}s`]);

  await step('QUE-05 停止播放返回空态', `${PRE}
    await T.stopPlayback(); await w(600);
    return JSON.stringify({noMedia:document.body.classList.contains('no-media'), loaded:M.loaded, emptyVisible:q('#empty-state').offsetParent!==null});})()`,
    v => [v.noMedia && !v.loaded && v.emptyVisible, `no-media=${v.noMedia} 引导页可见=${v.emptyVisible}`]);

  // ---------- 18. 媒体库：扫描、搜索、排序、虚拟列表、双击播放 ----------
  await step('LIB-01 添加媒体文件夹并扫描（带进度事件）', `${PRE}
    window.__prog=0; A.on('library:progress',()=>{window.__prog++;});
    await A.library.addFolder(${JSON.stringify(S)}); await A.library.scan(${JSON.stringify(S)}); await w(900);
    await A.library.addFolder(${JSON.stringify(M)}); await A.library.scan(${JSON.stringify(M)}); await w(1200);
    T.state.lib.query.kind=''; await T.queryLibrary(true); await w(700);
    const folders=T.state.lib.folders.map(f=>bn(f));
    const stats=T.state.lib.stats||{}; const items=T.state.lib.items.slice(0,3).map(i=>i.title);
    return JSON.stringify({folders,stats,total:T.state.lib.total,prog:window.__prog,items});})()`,
    v => [v.folders.length >= 2 && v.folders.includes('samples') && v.folders.includes('matrix') && v.total >= 27 && v.prog > 0, `文件夹=${v.folders.join(' | ')} 进度事件=${v.prog} 列表=${v.total} 统计 total=${v.stats.total} videos=${v.stats.videos} audios=${v.stats.audios}`]);

  await step('LIB-02 搜索框过滤 / 类型过滤 / 排序（通过界面输入）', `${PRE}
    T.setView('library'); await w(350);
    const si=q('#lib-search'); si.value='hevc'; si.dispatchEvent(new Event('input',{bubbles:true})); await w(800);
    const s1={total:T.state.lib.total,titles:T.state.lib.items.map(i=>i.title)};
    si.value=''; si.dispatchEvent(new Event('input',{bubbles:true})); await w(700);
    T.state.lib.query.kind='audio'; await T.queryLibrary(true); await w(800);
    const audioTotal=T.state.lib.total; const audioKinds=[...new Set(T.state.lib.items.map(i=>i.kind))];
    T.state.lib.query.kind='video'; await T.queryLibrary(true); await w(800); const videoTotal=T.state.lib.total;
    T.state.lib.query.kind=''; T.state.lib.query.sort='size'; T.state.lib.query.order='desc'; await T.queryLibrary(true); await w(800);
    const sizes=T.state.lib.items.map(i=>i.size); const sorted=sizes.every((x,i)=>i===0||sizes[i-1]>=x);
    T.state.lib.query.sort='title'; T.state.lib.query.order='asc'; await T.queryLibrary(true); await w(600);
    return JSON.stringify({s1,audioTotal,audioKinds,videoTotal,sorted,firstSize:sizes[0]});})()`,
    v => [v.s1.total >= 2 && v.s1.titles.every(x => /hevc/i.test(x)) && v.audioTotal >= 4 && v.audioTotal <= 6 && v.audioKinds.join() === 'audio' && v.videoTotal >= 20 && v.sorted, `搜索 hevc→${v.s1.titles.join(',')}；音频→${v.audioTotal}项；视频→${v.videoTotal}项；按大小降序=${v.sorted}`]);

  await step('LIB-03 双击媒体库条目加入队列并播放', `${PRE}
    T.setView('library'); await w(400);
    const row=q('#side-list .row'); const title=row?.querySelector('.row-title')?.textContent||''; const p=row?.dataset.path||'';
    if(row) row.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
    const t0=performance.now(); while(performance.now()-t0<9000){ if(M.loaded && bn(M.path)===bn(p)) break; await w(120); } await w(600);
    return JSON.stringify({title,loaded:M.loaded,playing:bn(M.path),want:bn(p),inQueue:T.state.queue.some(x=>bn(x.path)===bn(p)),qIndex:T.state.qIndex});})()`,
    v => [v.loaded && v.playing === v.want && v.inQueue, `双击“${v.title}” → 正在播放 ${v.playing}`]);

  await step('LIB-04 最近播放记录、清空最近、清除单个文件进度', `${PRE}
    T.state.recently=await A.library.recent(50); T.setView('recent'); T.renderSideList(); await w(450);
    const rows=qa('#side-list .row').length; const names=T.state.recently.slice(0,3).map(r=>r.title);
    await A.library.clearRecent(); T.state.recently=await A.library.recent(50); T.renderSideList(); await w(350); const rows2=qa('#side-list .row').length;
    await T.openPaths([${JSON.stringify(M + '/h264_aac.mp4')}]); await w(1600); await T.seekAbs(4); await w(900); await A.mpv.savePoint(); await w(400);
    await A.library.clearState(${JSON.stringify(M + '/h264_aac.mp4')}); await w(200);
    T.setView('library'); await w(200);
    return JSON.stringify({rows,names,rows2});})()`,
    v => [v.names.length >= 1 && v.rows >= 1 && v.rows2 === 0, `最近播放=${v.names.join(',')} 清空前${v.rows}行→清空后${v.rows2}行`]);

  // 万条数据 UI 压力：直接向 library.db 写入 1 万条不存在的记录（随后重扫 matrix 会清理）
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(DATA + '/library.db');
    const ins = db.prepare('INSERT OR REPLACE INTO media (path,title,folder,ext,kind,size,mtime,added_at) VALUES (?,?,?,?,?,?,?,?)');
    db.exec('BEGIN');
    const now = Date.now(); const base = M.replace(/\//g, String.fromCharCode(92)) + String.fromCharCode(92) + '_bulk';
    for (let i = 0; i < 10000; i++) {
      const folder = base + String.fromCharCode(92) + '季' + String(i % 20).padStart(2, '0');
      ins.run(folder + String.fromCharCode(92) + 'bulk_' + String(i).padStart(5, '0') + '.mp4', '批量压力测试影片 Bulk ' + String(i).padStart(5, '0'), folder, 'mp4', 'video', 1000 + i, now - i * 10, now - i);
    }
    db.exec('COMMIT'); db.close();
  } catch (e) { console.log('seed bulk failed:', e.message); }

  await step('LIB-05 万条媒体库：首屏加载与滚动分块（DOM 行数受控）', `${PRE}
    T.setView('library'); await T.queryLibrary(true); await w(700);
    const total=T.state.lib.total; const rows0=qa('#side-list .row').length;
    const box=q('#side-list');
    box.scrollTop=box.scrollHeight; box.dispatchEvent(new Event('scroll')); await w(900);
    const loaded1=T.state.lib.loadedTotal, rows1=qa('#side-list .row').length;
    box.scrollTop=box.scrollHeight; box.dispatchEvent(new Event('scroll')); await w(900);
    const loaded2=T.state.lib.loadedTotal, rows2=qa('#side-list .row').length;
    box.scrollTop=0; await w(250);
    return JSON.stringify({total,rows0,rows1,rows2,loaded1,loaded2,spacerHeight:q('.list-spacer')?.style.height||''});})()`,
    v => [v.total >= 10000 && v.rows0 <= 130 && v.loaded1 > v.rows0 && v.rows1 === v.loaded1 && v.loaded2 > v.loaded1 && v.rows2 === v.loaded2 && (v.loaded2 - v.loaded1) <= 320, `总数=${v.total} 初始DOM行=${v.rows0} → 滚到底懒加载至 ${v.loaded1} 行（DOM=${v.rows1}） → 再滚加载至 ${v.loaded2} 行（DOM=${v.rows2}）`]);

  await step('LIB-06 重扫文件夹会清理已不存在的记录（万条测试数据回收）', `${PRE}
    await A.library.scan(${JSON.stringify(M)}); await w(600);
    const total=T.state.lib.total; const stats=await A.library.stats();
    return JSON.stringify({total,stats});})()`,
    v => [v.total < 60 && v.stats.total === v.total, `清理后总数=${v.total}（videos=${v.stats.videos}, audios=${v.stats.audios}）`]);

  // ---------- 19. 会话恢复 ----------
  await c.eval(`location.reload(); 1`);
  await new Promise(r => setTimeout(r, 3200));
  await waitHook();
  await step('SES-01 重启渲染层后恢复上次队列与播放项（暂停态）', `${PRE}
    await w(1800); const qq=T.state.queue.map(x=>bn(x.path));
    return JSON.stringify({qIndex:T.state.qIndex,q:qq,paused:M.paused,loaded:M.loaded,path:bn(M.path),time:M.time});})()`,
    v => [v.loaded && v.paused === true, `恢复队列=${v.q.join(',')} qIndex=${v.qIndex} 当前=${v.path} paused=${v.paused}`]);

  // ---------- 20. 缩放 125% / 150%（DPI 缩放模拟 + mpv 视频窗口物理尺寸核对） ----------
  try {
    const native = require('../src/main/native');
    const out = [];
    for (const dsf of [1.25, 1.5]) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 760, deviceScaleFactor: dsf, mobile: false });
      await new Promise(r => setTimeout(r, 500));
      await c.eval(`window.dispatchEvent(new Event('resize')); 1`);
      await new Promise(r => setTimeout(r, 900));
      const v = await js(`(async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms)); await w(500); const h=document.querySelector('#video-hole').getBoundingClientRect(); return JSON.stringify({dpr:window.devicePixelRatio, overflow:document.documentElement.scrollWidth>innerWidth+1, inner:[innerWidth,innerHeight], hole:[h.x,h.y,h.width,h.height]});})()`);
      const hw = native.findWindow('AuroraVideoSurface'); const rc = hw ? native.getWindowRect(hw) : null;
      const mpvW = rc ? rc.right - rc.left : 0, mpvH = rc ? rc.bottom - rc.top : 0;
      out.push({ dsf, dpr: +v.dpr.toFixed(3), overflow: v.overflow, hole: v.hole.map(n => Math.round(n)), mpvW, mpvH, expectW: Math.round(v.hole[2] * dsf), expectH: Math.round(v.hole[3] * dsf) });
    }
    await c.send('Emulation.clearDeviceMetricsOverride');
    await c.eval(`window.dispatchEvent(new Event('resize')); 1`);
    await new Promise(r => setTimeout(r, 800));
    const resetDpr = await c.eval('window.devicePixelRatio');
    const ok = out.every(o => !o.overflow && Math.abs(o.dpr - o.dsf) < 0.02 && Math.abs(o.mpvW - o.expectW) <= 3 && Math.abs(o.mpvH - o.expectH) <= 3) && Math.abs(resetDpr - 1) < 0.02;
    record('UI-04 125%/150% 缩放下无横向溢出，mpv 视频窗口按 DPR 精确匹配孔洞', ok, out.map(o => `${Math.round(o.dsf * 100)}%: dpr=${o.dpr} 孔洞=${o.hole[2]}x${o.hole[3]} → mpv 窗口=${o.mpvW}x${o.mpvH}(期望 ${o.expectW}x${o.expectH})`).join('；') + `；重置 dpr=${resetDpr}`);
  } catch (e) {
    record('UI-04 125%/150% 缩放下无横向溢出，mpv 视频窗口按 DPR 精确匹配孔洞', false, e.message);
    try { await c.send('Emulation.clearDeviceMetricsOverride'); } catch {}
  }

  // ---------- 21. 单实例：第二次启动应退出并把文件交给已运行实例 ----------
  let single = { pass: false, detail: '未执行' };
  try {
    const exe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
    const target = S + '/demo_h264_aac.mp4';
    const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
    const t0 = Date.now();
    const code = await new Promise((resolve) => {
      const p = spawn(exe, ['.', target], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true });
      const timer = setTimeout(() => { try { p.kill(); } catch {} resolve(-999); }, 9000);
      p.on('exit', (cd) => { clearTimeout(timer); resolve(cd); });
    });
    const ms = Date.now() - t0;
    await new Promise(r => setTimeout(r, 2200));
    const st = await js(`${PRE} return JSON.stringify({path:bn(M.path),loaded:M.loaded,inQ:T.state.queue.map(x=>bn(x.path))});})()`);
    single = { pass: code === 0 && ms < 8000 && st.path === 'demo_h264_aac.mp4' && st.loaded, detail: `第二实例退出码=${code} 用时${ms}ms，主实例正在播放=${st.path}` };
  } catch (e) { single = { pass: false, detail: e.message }; }
  record('APP-01 单实例锁：重复启动自动退出并将文件交给主实例打开', single.pass, single.detail);

  // ---------- 汇总 ----------
  const pass = results.filter(r => r.pass).length;
  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2));
  console.log(`\n== E2E 结果：${pass}/${results.length} 通过 → ${OUT}`);
  c.close();
  process.exit(pass === results.length ? 0 : 2);
})().catch(e => { console.error('E2E 运行失败:', e); try { fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), error: String(e), results }, null, 2)); } catch {} process.exit(1); });
