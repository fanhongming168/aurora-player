'use strict';
/**
 * 生成性能基准用的合成片源（4K60 HEVC 10-bit、4K60 AV1 10-bit）。
 * 用法：node scripts/make-bench.js [秒数=45]
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const FF = process.env.FFMPEG || 'F:/AuroraCache/ffmpeg/ffmpeg.exe';
const OUT = process.env.AURORA_BENCH_DIR || 'F:/AuroraPlayerData/matrix';
const DUR = Number(process.argv[2] || 45);

const tasks = [
  {
    name: 'bench_4k60_hevc10.mp4',
    args: ['-f', 'lavfi', '-i', `testsrc2=size=3840x2160:rate=60:duration=${DUR}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${DUR}`,
      '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast', '-crf', '38',
      '-x265-params', 'log-level=error:keyint=60:bframes=0', '-tag:v', 'hvc1',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']
  },
  {
    name: 'bench_4k60_av1.mp4',
    args: ['-f', 'lavfi', '-i', `testsrc2=size=3840x2160:rate=60:duration=${Math.min(DUR, 25)}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${Math.min(DUR, 25)}`,
      '-c:v', 'libsvtav1', '-pix_fmt', 'yuv420p10le', '-preset', '10', '-crf', '45', '-g', '60',
      '-c:a', 'libopus', '-b:a', '96k', '-movflags', '+faststart']
  }
];

function run(args, name) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-stats', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '', last = '';
    p.stderr.on('data', d => { const s = d.toString(); err += s; last = s.slice(-160); });
    p.on('close', (code) => {
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(code === 0 ? 'OK  ' : 'FAIL', name, sec + 's', code === 0 ? '' : err.slice(-300));
      resolve(code === 0);
    });
  });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
  for (const t of tasks) {
    if (only && !only.test(t.name)) continue;
    await run([...t.args, path.join(OUT, t.name)], t.name);
  }
  console.log('bench samples done');
})();
