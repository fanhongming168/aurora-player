'use strict';
/** Win32 窗口定位桥：让 mpv 视频窗口精确贴合 Electron 界面中的“视频孔洞”。 */
let koffi = null;
let api = null;

function load() {
  if (api) return api;
  koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const RECT = koffi.struct('AURORA_RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
  api = {
    RECT,
    FindWindowW: user32.func('uintptr __stdcall FindWindowW(str16 cls, str16 title)'),
    GetWindowRect: user32.func('bool __stdcall GetWindowRect(uintptr hWnd, _Out_ AURORA_RECT *rc)'),
    SetWindowPos: user32.func('bool __stdcall SetWindowPos(uintptr hWnd, uintptr hWndInsertAfter, int X, int Y, int cx, int cy, uint32 uFlags)'),
    ShowWindow: user32.func('bool __stdcall ShowWindow(uintptr hWnd, int nCmdShow)'),
    IsWindow: user32.func('bool __stdcall IsWindow(uintptr hWnd)'),
    GetWindowLongPtrW: user32.func('intptr __stdcall GetWindowLongPtrW(uintptr hWnd, int nIndex)'),
    SetWindowLongPtrW: user32.func('intptr __stdcall SetWindowLongPtrW(uintptr hWnd, int nIndex, intptr dwNewLong)')
  };
  return api;
}

const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const GWL_EXSTYLE = -20;
const GWLP_HWNDPARENT = -8;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const WS_EX_NOACTIVATE = 0x08000000;

function hwndFromBuffer(buf) {
  if (!buf || buf.length < 8) return 0;
  return Number(buf.readBigUInt64LE(0));
}

function findWindow(title) {
  try { return Number(load().FindWindowW(null, title)) || 0; } catch { return 0; }
}

function isWindow(hwnd) {
  try { return !!hwnd && !!load().IsWindow(hwnd); } catch { return false; }
}

/** 隐藏任务栏按钮并禁止被激活，避免视频窗口抢焦点。 */
function makeToolWindow(hwnd) {
  try {
    const a = load();
    if (!a.IsWindow(hwnd)) return false;
    const ex = Number(a.GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
    const next = (ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) & ~WS_EX_APPWINDOW;
    a.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
    return true;
  } catch { return false; }
}

function getWindowRect(hwnd) {
  try {
    const a = load();
    const rc = { left: 0, top: 0, right: 0, bottom: 0 };
    if (!a.GetWindowRect(hwnd, rc)) return null;
    return rc;
  } catch { return null; }
}

/** 将视频窗口放到界面窗口正下方（z 序紧邻）并定位到物理像素矩形。 */
function placeBelow(videoHwnd, ownerHwnd, x, y, w, h, show = true) {
  try {
    const a = load();
    if (!a.IsWindow(videoHwnd)) return false;
    return !!a.SetWindowPos(videoHwnd, ownerHwnd, Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)),
      SWP_NOACTIVATE | (show ? SWP_SHOWWINDOW : 0));
  } catch { return false; }
}

function hide(hwnd) { try { return !!load().ShowWindow(hwnd, 0); } catch { return false; } }
function showNoActivate(hwnd) { try { return !!load().ShowWindow(hwnd, 4); } catch { return false; } }

module.exports = { hwndFromBuffer, findWindow, isWindow, makeToolWindow, getWindowRect, placeBelow, hide, showNoActivate };
