import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const exec = promisify(execFile);
const dir = await mkdtemp(path.join(tmpdir(), 'aam-drama-media-test-'));
const output = path.join(dir, 'test-episode.mp4');

async function run(program, args) {
  try {
    return await exec(program, args, { timeout: 60000, maxBuffer: 2_000_000 });
  } catch (error) {
    throw new Error(`${program} failed: ${error.stderr || error.message}`);
  }
}

try {
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '4', '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output
  ]);

  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,pix_fmt',
    '-of', 'json', output
  ]);
  const media = JSON.parse(stdout);
  const streams = media.streams || [];
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.find(stream => stream.codec_type === 'audio');
  const duration = Number(media.format?.duration);

  if (!video || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p')
    throw new Error('Generated MP4 does not contain browser-compatible H.264/yuv420p video.');
  if (video.width !== 360 || video.height !== 640)
    throw new Error('Generated MP4 dimensions are incorrect.');
  if (!audio || audio.codec_name !== 'aac')
    throw new Error('Generated MP4 does not contain an AAC audio stream.');
  if (!Number.isFinite(duration) || duration < 3.8 || duration > 4.2)
    throw new Error('Generated MP4 duration is outside the expected range.');

  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', output, '-f', 'null', '-']);
  console.log('PASS: MP4 contains H.264/yuv420p video and AAC audio.');
  console.log('PASS: Full generated file decoded without FFmpeg errors.');
  console.log('PASS: Duration and portrait dimensions verified.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
