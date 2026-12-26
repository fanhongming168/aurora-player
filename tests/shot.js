'use strict';
/**
 * 实机截屏（含 mpv 视频层）：先把窗口带到前台，再按窗口屏幕坐标裁剪桌面截图。
 * 用法：node tests/shot.js <out.png> [--full]
 */
const { spawnSync } = require('child_process');
const path = require('path');
const { open } = require('./cdp');

const PYLIBS = process.env.PYLIBS || 'F:\\GuangyingCache\\pylibs';

/** 将 Aurora 窗口带到前台（截图前必须，否则会被其它窗口遮挡）。 */
function activate() {
  const ps = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public class AuroraFg {',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);',
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);',
    '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
    '  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);',
    '  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
    '}',
    '"@',
    '$p = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like "Aurora*" } | Select-Object -First 1',
    'if ($p) {',
    '  $h = $p.MainWindowHandle',
    '  [AuroraFg]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)',
    '  $fg = [AuroraFg]::GetForegroundWindow(); $pidFg = 0; $tFg = [AuroraFg]::GetWindowThreadProcessId($fg, [ref]$pidFg); $tMe = [AuroraFg]::GetCurrentThreadId()',
    '  [AuroraFg]::AttachThreadInput($tMe, $tFg, $true) | Out-Null',
    '  [AuroraFg]::ShowWindow($h, 9) | Out-Null',
    '  [AuroraFg]::SetForegroundWindow($h) | Out-Null',
    '  [AuroraFg]::AttachThreadInput($tMe, $tFg, $false) | Out-Null',
    '  [AuroraFg]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)',
    '}'
  ].join('\n');
  try { spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 15000 }); } catch {}
}

module.exports = async function shot(outFile, opts = {}) {
  if (!opts.noActivate) activate();
  await new Promise(r => setTimeout(r, 300));
  const c = await open();
  let box = null;
  try {
    await c.send('Page.bringToFront');
    await new Promise(r => setTimeout(r, opts.wait == null ? 450 : opts.wait));
    box = await c.eval('JSON.stringify({x:window.screenX,y:window.screenY,w:window.outerWidth,h:window.outerHeight,dpr:window.devicePixelRatio})').then(JSON.parse);
  } finally { c.close(); }
  if (opts.full || !box) box = { x: 0, y: 0, w: 1920, h: 1080, dpr: 1 };
  const out = path.resolve(outFile);
  const py = [
    'import os,sys',
    'from PIL import ImageGrab',
    `b=${[box.x, box.y, box.w, box.h, box.dpr].join(',')}`,
    'x,y,w,h,dpr=b',
    'im=ImageGrab.grab()',
    'sx,sy=im.size[0]/1920.0,im.size[1]/1080.0',
    'im2=im.crop((int(x*sx),int(y*sy),int((x+w)*sx),int((y+h)*sy)))',
    'im2.save(sys.argv[1])'
  ].join('\n');
  const r = spawnSync('python', ['-c', py, out], { env: { ...process.env, PYTHONPATH: PYLIBS }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('截图失败: ' + (r.stderr || r.stdout));
  return out;
};

if (require.main === module) {
  module.exports(process.argv[2] || 'F:/AuroraPlayerData/tmp/shot.png', { full: process.argv.includes('--full') })
    .then(f => console.log(f)).catch(e => { console.error(e.message); process.exit(1); });
}
