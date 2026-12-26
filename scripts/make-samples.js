'use strict';
/**
 * 生成格式矩阵用的合成测试片源（全部由 FFmpeg 合成，无版权素材）。
 * 用法：node scripts/make-samples.js [outDir]
 * 环境变量 FFMPEG 可指定 ffmpeg 可执行文件，默认 F:/AuroraCache/ffmpeg/ffmpeg.exe
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const FF = process.env.FFMPEG || 'F:/AuroraCache/ffmpeg/ffmpeg.exe';
const OUT = process.argv[2] || 'F:/AuroraPlayerData/matrix';
fs.mkdirSync(OUT, { recursive: true });

const V = ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6'];
const A = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6'];
const V4K = ['-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=60:duration=5'];

function vi(codec, extra = []) { return [...V, ...A, ...extra, '-c:v', codec]; }
const tasks = [
  // —— 主流容器与编码 ——
  { name: 'h264_aac.mp4', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '26']), '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'] },
  { name: 'h264_aac.mov', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '28']), '-c:a', 'aac', '-b:a', '128k'] },
  { name: 'hevc_aac.mkv', args: [...vi('libx265', ['-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '30', '-x265-params', 'log-level=error']), '-c:a', 'aac', '-b:a', '128k'] },
  { name: 'hevc_main10_hdr10.mp4', args: [...vi('libx265', ['-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast', '-crf', '30', '-x265-params', 'log-level=error:hdr10=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc']), '-c:a', 'aac', '-b:a', '128k', '-tag:v', 'hvc1'] },
  { name: 'hevc_hlg_hlg.mkv', args: [...vi('libx265', ['-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast', '-crf', '30', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc']), '-c:a', 'aac', '-b:a', '128k'] },
  { name: 'av1_10bit_opus.mkv', args: [...vi('libsvtav1', ['-pix_fmt', 'yuv420p10le', '-preset', '12', '-crf', '40', '-g', '60']), '-c:a', 'libopus', '-b:a', '96k'] },
  { name: 'vp9_vorbis.webm', args: [...vi('libvpx-vp9', ['-pix_fmt', 'yuv420p', '-b:v', '800k', '-deadline', 'realtime', '-cpu-used', '8']), '-c:a', 'libvorbis', '-b:a', '96k'] },
  { name: 'mpeg2_ac3.mpg', args: [...vi('mpeg2video', ['-pix_fmt', 'yuv420p', '-q:v', '8']), '-c:a', 'ac3', '-b:a', '192k'] },
  { name: 'mpeg2_ts.ts', args: [...vi('mpeg2video', ['-pix_fmt', 'yuv420p', '-q:v', '8']), '-c:a', 'mp2', '-b:a', '160k', '-f', 'mpegts'] },
  { name: 'h264_aac.ts', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '28']), '-c:a', 'aac', '-b:a', '128k', '-f', 'mpegts'] },
  { name: 'wmv2_wmav2.asf', args: [...vi('wmv2', ['-pix_fmt', 'yuv420p', '-q:v', '6']), '-c:a', 'wmav2', '-b:a', '128k', '-f', 'asf'] },
  { name: 'flv_h264_mp3.flv', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '28', '-profile:v', 'main']), '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-f', 'flv'] },
  { name: 'mpeg4_xvid.avi', args: [...vi('mpeg4', ['-pix_fmt', 'yuv420p', '-q:v', '6']), '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'avi'] },
  { name: 'mjpeg_pcm.avi', args: [...vi('mjpeg', ['-pix_fmt', 'yuvj420p', '-q:v', '8']), '-c:a', 'pcm_s16le', '-f', 'avi'] },
  { name: 'h264_1080p60.mp4', args: ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=60:duration=8', ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '26', '-c:a', 'aac', '-b:a', '128k'] },
  // —— 多音轨 / 内封字幕 ——
  {
    name: 'multitrack_subs.mkv',
    args: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6',
      '-i', path.join(OUT, '_embed_zh.srt'), '-i', path.join(OUT, '_embed_en.srt'),
      '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-map', '4:s',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '28',
      '-c:a:0', 'aac', '-b:a:0', '128k', '-metadata:s:a:0', 'language=zho', '-metadata:s:a:0', 'title=中文 440Hz',
      '-c:a:1', 'ac3', '-b:a:1', '192k', '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=English 880Hz',
      '-c:s', 'srt', '-metadata:s:s:0', 'language=chi', '-metadata:s:s:0', 'title=简体中文',
      '-metadata:s:s:1', 'language=eng', '-metadata:s:s:1', 'title=English'],
  },
  // —— 音频文件 ——
  { name: 'audio_flac.flac', args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:a', 'flac'] },
  { name: 'audio_mp3.mp3', args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:a', 'libmp3lame', '-b:a', '128k'] },
  { name: 'audio_opus.ogg', args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:a', 'libopus', '-b:a', '96k'] },
  { name: 'audio_pcm.wav', args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:a', 'pcm_s16le'] },
  { name: 'audio_aac.m4a', args: ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8', '-c:a', 'aac', '-b:a', '128k'] },
  // —— 异常与路径 ——
  { name: 'zero_byte.mp4', args: null, special: 'zero' },
  { name: 'fake_extension.mkv', args: null, special: 'fake' },
  { name: 'corrupt_header.mp4', args: null, special: 'corrupt' },
  { name: 'truncated.mp4', args: null, special: 'truncated' },
  { name: '只读样本 read-only.mp4', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '32']), '-c:a', 'aac', '-b:a', '96k', '-t', '3'], special: 'readonly' },
  { name: '超长文件名_' + '极光'.repeat(40) + '_😀🎬_测试.mp4', args: [...vi('libx264', ['-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-crf', '34']), '-c:a', 'aac', '-b:a', '96k', '-t', '2'] },
];

function run(args) {
  return new Promise((resolve) => {
    const p = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => err += d);
    p.on('close', (code) => resolve({ code, err: err.trim().slice(-400) }));
  });
}

(async () => {
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, 'i') : null;
  // 供内封字幕使用的小文件
  fs.writeFileSync(path.join(OUT, '_embed_zh.srt'), '1\n00:00:00,500 --> 00:00:02,500\n内封中文字幕：极光播放器测试\n\n2\n00:00:03,000 --> 00:00:05,500\n第二句字幕，用于测试样式与位置。\n', 'utf8');
  fs.writeFileSync(path.join(OUT, '_embed_en.srt'), '1\n00:00:00,500 --> 00:00:02,500\nEmbedded English subtitle: Aurora Player test\n\n2\n00:00:03,000 --> 00:00:05,500\nSecond line for style and position checks.\n', 'utf8');
  const results = [];
  for (const t of tasks) {
    if (only && !only.test(t.name)) continue;
    const file = path.join(OUT, t.name);
    if (t.special === 'zero') { fs.writeFileSync(file, ''); results.push({ name: t.name, ok: true, note: 'zero' }); console.log('OK  ', t.name, '(0 字节)'); continue; }
    if (t.special === 'fake') { fs.writeFileSync(file, 'This is plain text, not a video file.\n'.repeat(40)); results.push({ name: t.name, ok: true, note: 'fake' }); console.log('OK  ', t.name, '(假扩展名)'); continue; }
    if (t.special === 'corrupt') { const b = Buffer.alloc(4096); for (let i = 0; i < b.length; i++) b[i] = (i * 7919 + 13) & 0xff; fs.writeFileSync(file, b); results.push({ name: t.name, ok: true, note: 'corrupt' }); console.log('OK  ', t.name, '(损坏头部)'); continue; }
    if (t.special === 'truncated') {
      const src = path.join(OUT, 'h264_aac.mp4');
      if (fs.existsSync(src)) { const b = fs.readFileSync(src).subarray(0, 30000); fs.writeFileSync(file, b); results.push({ name: t.name, ok: true, note: 'truncated' }); console.log('OK  ', t.name, '(截断)'); }
      continue;
    }
    const r = await run([...t.args, file]);
    if (t.special === 'readonly' && r.code === 0) { try { fs.chmodSync(file, 0o444); } catch {} }
    results.push({ name: t.name, ok: r.code === 0, err: r.err });
    console.log(r.code === 0 ? 'OK  ' : 'FAIL', t.name, r.code === 0 ? '' : r.err);
  }
  fs.writeFileSync(path.join(OUT, '_samples_result.json'), JSON.stringify(results, null, 2));
  console.log('done', results.filter(r => r.ok).length, '/', results.length);
})();
