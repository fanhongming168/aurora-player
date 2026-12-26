'use strict';
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const WINDOW_TITLE = 'AuroraVideoSurface';

/**
 * mpv 播放内核控制器：spawn mpv 进程并通过 JSON IPC（命名管道）控制与订阅状态。
 * mpv 负责解封装/解码/渲染/字幕（libass）/音频输出（WASAPI），不在 UI 线程。
 */
class MpvClient extends EventEmitter {
  constructor(opts) {
    super();
    this.mpvPath = opts.mpvPath;
    this.logFile = opts.logFile;
    this.pipeName = opts.pipeName || `aurora-mpv-${process.pid}`;
    this.pipePath = `\\\\.\\pipe\\${this.pipeName}`;
    this.proc = null;
    this.sock = null;
    this.buf = '';
    this.seq = 0;
    this.pending = new Map();
    this.observers = new Map();
    this.connected = false;
    this.stopping = false;
    this.lastError = '';
  }

  baseArgs() {
    const args = [
      '--no-config', '--idle=yes', '--keep-open=yes', '--force-window=yes', '--border=no',
      `--title=${WINDOW_TITLE}`, '--osc=no', '--osd-level=0', '--osd-playing-msg=',
      '--load-scripts=no', '--input-default-bindings=no', '--input-vo-keyboard=no', '--no-input-cursor', '--no-window-dragging',
      '--save-position-on-quit=no', '--ytdl=no', '--sub-auto=no', '--audio-display=no',
      '--volume-max=130', '--volume=80', '--mute=no',
      '--vo=gpu-next', '--gpu-api=d3d11', '--gpu-context=d3d11', '--hwdec=auto-safe',
      '--tone-mapping=auto', '--cache=yes', '--demuxer-max-bytes=150MiB', '--demuxer-readahead-secs=20',
      '--screenshot-format=png', '--screenshot-png-compression=6', '--screenshot-jpeg-quality=95',
      `--input-ipc-server=${this.pipePath}`,
      `--log-file=${this.logFile}`, '--msg-level=all=info',
      '--geometry=640x360+0+0', '--keepaspect-window=no'
    ];
    return args;
  }

  async start() {
    if (this.proc) return;
    try { if (fs.existsSync(this.logFile) && fs.statSync(this.logFile).size > 8 * 1024 * 1024) fs.rmSync(this.logFile, { force: true }); } catch {}
    this.proc = spawn(this.mpvPath, this.baseArgs(), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    this.proc.stderr.on('data', () => {});
    this.proc.on('exit', (code) => {
      this.connected = false;
      this.proc = null;
      for (const { reject } of this.pending.values()) { try { reject(new Error('mpv 已退出')); } catch {} }
      this.pending.clear();
      if (!this.stopping) this.emit('crashed', code);
      else this.emit('exit', code);
    });
    await this._connectWithRetry();
    this.connected = true;
    // 订阅播放状态属性
    const props = ['time-pos', 'duration', 'pause', 'volume', 'mute', 'speed', 'sid', 'aid', 'vid', 'track-list',
      'chapter-list', 'chapter', 'media-title', 'path', 'file-format', 'width', 'height', 'video-codec', 'audio-codec',
      'video-params', 'audio-params', 'hwdec-current', 'frame-drop-count', 'decoder-frame-drop-count', 'vo-drop-frame-count',
      'est-video-fps', 'container-fps', 'display-fps', 'cache-buffering-state', 'demuxer-cache-time', 'paused-for-cache',
      'ab-loop-a', 'ab-loop-b', 'sub-delay', 'audio-delay', 'video-rotate', 'video-zoom', 'video-aspect-override', 'panscan', 'video-crop',
      'deinterlace', 'af', 'audio-device', 'audio-device-list', 'current-ao', 'eof-reached', 'keep-open', 'pause', 'seekable',
      'playlist-pos', 'playlist-count', 'playlist', 'filename', 'file-size', 'metadata', 'filtered-metadata', 'video-format', 'audio-channel-count', 'audio-sample-rate'];
    let id = 1;
    for (const name of props) {
      this.observers.set(name, id);
      this._send({ command: ['observe_property', id, name] }).catch(() => {});
      id++;
    }
    this.emit('ready');
  }

  _connectWithRetry() {
    return new Promise((resolve, reject) => {
      let tries = 0;
      const tryOnce = () => {
        if (!this.proc) return reject(new Error('mpv 未能启动'));
        const sock = net.connect(this.pipePath);
        const onErr = () => {
          try { sock.destroy(); } catch {}
          tries++;
          if (tries > 80) reject(new Error('无法连接 mpv IPC 管道'));
          else setTimeout(tryOnce, 50);
        };
        sock.once('error', onErr);
        sock.once('connect', () => {
          sock.removeListener('error', onErr);
          this.sock = sock;
          sock.setEncoding('utf8');
          sock.on('data', (chunk) => this._onData(chunk));
          sock.on('error', () => {});
          sock.on('close', () => { this.connected = false; });
          resolve();
        });
      };
      tryOnce();
    });
  }

  _onData(chunk) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this._handle(msg);
    }
  }

  _handle(msg) {
    if (msg.request_id && this.pending.has(msg.request_id)) {
      const p = this.pending.get(msg.request_id);
      this.pending.delete(msg.request_id);
      if (msg.error && msg.error !== 'success') p.reject(new Error(msg.error));
      else p.resolve(msg.data);
      return;
    }
    const ev = msg.event;
    if (!ev) return;
    if (ev === 'property-change') {
      if (msg.error) return;
      this.emit('prop', msg.name, msg.data);
      this.emit('prop:' + msg.name, msg.data);
    } else if (ev === 'log-message') {
      this.emit('log', msg);
    } else {
      this.emit('mpv:' + ev, msg);
      this.emit('event', msg);
    }
  }

  _send(payload) {
    return new Promise((resolve, reject) => {
      if (!this.sock || this.sock.destroyed) return reject(new Error('mpv IPC 未连接'));
      if (!this.connected && !this.stopping && payload.command && payload.command[0] === 'observe_property') {
        // 属性订阅在连接确认前发送，允许写入
      }
      const request_id = ++this.seq;
      this.pending.set(request_id, { resolve, reject });
      const line = JSON.stringify(Object.assign({ request_id }, payload)) + '\n';
      this.sock.write(line, (err) => { if (err) { this.pending.delete(request_id); reject(err); } });
      setTimeout(() => {
        if (this.pending.has(request_id)) { this.pending.delete(request_id); reject(new Error('mpv 命令超时')); }
      }, 8000);
    });
  }

  command(...args) {
    return this._send({ command: args.flat() }).catch((e) => { this.lastError = e.message; throw e; });
  }

  setProp(name, value) { return this.command('set_property', name, value); }
  getProp(name) { return this.command('get_property', name); }

  async getProps(names) {
    const out = {};
    for (const n of names) {
      try { out[n] = await this.getProp(n); } catch { out[n] = null; }
    }
    return out;
  }

  stop() {
    this.stopping = true;
    return new Promise((resolve) => {
      if (!this.proc) return resolve();
      const done = () => resolve();
      this.proc.once('exit', done);
      try { this.command('quit').catch(() => {}); } catch {}
      setTimeout(() => { try { if (this.proc) this.proc.kill(); } catch {} }, 1500);
      setTimeout(() => resolve(), 2600);
    });
  }
}

module.exports = { MpvClient, WINDOW_TITLE };
