#!/usr/bin/env node
/**
 * Aurora Player 一条命令发布流水线：
 *   1. 语法检查（src/ tests/ scripts/ 下全部 .js/.mjs）
 *   2. 单元测试（node --test）
 *   3. 端到端冒烟（可选，默认执行；--no-e2e 或 AURORA_SKIP_E2E=1 跳过）
 *   4. 打包 NSIS 安装包（electron-builder --win nsis --x64）
 *   5. 校验产物并输出 SHA-256（写入 dist/<安装包>.sha256 并在终端打印）
 *
 * 用法：npm run release            （完整流程）
 *       npm run release -- --no-e2e（跳过需要桌面会话的端到端测试）
 * 说明：E2E 需要本机已生成合成片源（F:/AuroraPlayerData/samples、matrix，可用 scripts/make-samples.js 生成）
 *       以及可用的桌面会话；在无桌面环境（如无头 CI）中会自动跳过并提示。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = new Set(process.argv.slice(2));
const isWin = process.platform === 'win32';
const DATA_DIR = process.env.AURORA_DATA_DIR || 'F:/AuroraPlayerData';
let failed = false;

function log(step, msg) { console.log(`\n[release] ${step}: ${msg}`); }
function fail(step, msg) { console.error(`\n[release] ✗ ${step} 失败: ${msg}`); failed = true; }

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', shell: false, ...opts });
  return r.status === 0;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'App' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

// ---------- 1. 语法检查 ----------
log('1/5', '语法检查');
let syntaxOk = true;
for (const dir of ['src', 'tests', 'scripts']) {
  const d = path.join(ROOT, dir);
  if (!fs.existsSync(d)) continue;
  for (const f of walk(d)) {
    const r = spawnSync(process.execPath, ['--check', f], { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) { syntaxOk = false; console.error(r.stderr || r.stdout); console.error('  ✗ ' + path.relative(ROOT, f)); }
  }
}
if (!syntaxOk) { fail('语法检查', '存在语法错误，终止'); process.exit(1); }
log('1/5', '语法检查通过');

// ---------- 2. 单元测试 ----------
log('2/5', '单元测试');
const unitFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter(f => f.endsWith('.test.js')).map(f => path.join('tests', f));
if (!unitFiles.length || !run(process.execPath, ['--test', ...unitFiles])) { fail('单元测试', '未通过'); process.exit(1); }
log('2/5', '单元测试通过');

// ---------- 3. 端到端冒烟（可选） ----------
const skipE2E = argv.has('--no-e2e') || process.env.AURORA_SKIP_E2E === '1';
if (skipE2E) {
  log('3/5', '端到端冒烟：按参数跳过');
} else if (!fs.existsSync(path.join(DATA_DIR, 'samples')) || !fs.existsSync(path.join(DATA_DIR, 'matrix'))) {
  log('3/5', `端到端冒烟：跳过（未找到合成片源目录 ${DATA_DIR}/samples 与 matrix）`);
} else {
  log('3/5', '端到端冒烟（启动开发实例 :9223 并运行 tests/e2e.js）');
  const electron = path.join(ROOT, 'node_modules', 'electron', 'dist', isWin ? 'electron.exe' : 'electron');
  const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE;
  const { spawn } = await import('node:child_process');
  const app = spawn(electron, ['.', '--remote-debugging-port=9223'], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true });
  await new Promise(r => setTimeout(r, 3000));
  const e2eOk = run(process.execPath, ['tests/e2e.js']);
  try { spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { try { app.kill(); } catch {} }
  if (!e2eOk) {
    if (process.env.AURORA_E2E_REQUIRED === '1') { fail('端到端冒烟', 'E2E 未全部通过'); process.exit(1); }
    console.warn('[release] ! 端到端冒烟未全部通过（设置 AURORA_E2E_REQUIRED=1 可将其作为阻断项）；继续打包');
  } else log('3/5', '端到端冒烟通过');
  await new Promise(r => setTimeout(r, 1200));
}

// ---------- 4. 打包 ----------
if (argv.has('--skip-package')) {
  log('4/5', '打包：按参数跳过（--skip-package，仍校验 dist 中已有安装包并输出 SHA-256）');
} else {
  log('4/5', '打包安装包（electron-builder nsis x64）');
  // 直接用 node 执行 electron-builder 的 CLI：不经过 npm.cmd / shell（Node 22 在 Windows 上禁止无 shell 启动 .cmd）
  const ebCli = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js');
  if (!fs.existsSync(ebCli)) { fail('打包', '未找到 electron-builder，请先执行 npm ci'); process.exit(1); }
  // --publish never：electron-builder 26 在 CI 环境下会自动尝试发布并因缺少 GH_TOKEN 失败（GitHub 实跑 run 51947058741 证实），显式关闭
  if (!run(process.execPath, [ebCli, '--win', 'nsis', '--x64', '--publish', 'never'])) { fail('打包', 'electron-builder 返回非零'); process.exit(1); }
}

// ---------- 5. 校验产物与哈希 ----------
log('5/5', '校验产物并输出 SHA-256');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const exe = path.join(ROOT, 'dist', `AuroraPlayer-Setup-${pkg.version}-win-x64.exe`);
if (!fs.existsSync(exe)) { fail('产物校验', '未找到 ' + exe); process.exit(1); }
const buf = fs.readFileSync(exe);
const sha = crypto.createHash('sha256').update(buf).digest('hex');
fs.writeFileSync(exe + '.sha256', `${sha}  ${path.basename(exe)}\n`);
console.log(`\n安装包: ${exe}`);
console.log(`大小:   ${buf.length.toLocaleString('en-US')} 字节`);
console.log(`SHA-256: ${sha}`);
console.log(`校验文件: ${exe}.sha256`);
if (failed) process.exit(1);
console.log('\n[release] 完成');
