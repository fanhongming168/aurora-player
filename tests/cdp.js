'use strict';
/**
 * 极简 Chrome DevTools Protocol 客户端（仅用于自动化验证，不参与打包）。
 * 用法：const { open } = require('./cdp'); const c = await open(); await c.eval('1+1');
 */
const http = require('http');

const BASE = process.env.AURORA_CDP || 'http://127.0.0.1:9223';

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let s = '';
      res.on('data', d => s += d);
      res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function open(match = 'index.html') {
  let list = [];
  for (let i = 0; i < 60; i++) {
    try { list = await getJson(BASE + '/json'); if (Array.isArray(list)) break; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  const page = (list || []).find(t => t.type === 'page' && (!match || (t.url || '').includes(match))) || (list || []).find(t => t.type === 'page');
  if (!page) throw new Error('未找到可调试页面，请确认已用 --remote-debugging-port 启动');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')));
  });
  ws.addEventListener('message', (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error))); else p.resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP 超时: ' + method)); } }, 30000);
  });
  await send('Runtime.enable');
  await send('Page.enable');

  const api = {
    page, send, close: () => { try { ws.close(); } catch {} },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('页面脚本异常: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
      }
      return r.result ? r.result.value : undefined;
    },
    async screenshot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      require('fs').writeFileSync(file, Buffer.from(r.data, 'base64'));
      return file;
    },
    async insertText(text) { return send('Input.insertText', { text }); },
    async key(key, code, keyCode, modifiers = 0) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
    },
    async mouse(x, y, type = 'mousePressed', button = 'left', clickCount = 1) {
      return send('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
    }
  };
  return api;
}

module.exports = { open, getJson, BASE };

if (require.main === module) {
  (async () => {
    const c = await open();
    const expr = process.argv.slice(2).join(' ') || 'document.title';
    const v = await c.eval(expr);
    console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
    c.close();
  })().catch(e => { console.error('ERR', e.message); process.exit(1); });
}
