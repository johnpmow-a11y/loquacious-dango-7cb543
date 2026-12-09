import { mkdtemp, rm, mkdir, readFile, stat } from 'node:fs/promises';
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

  const hlsDir = path.join(dir, 'hls');
  await mkdir(hlsDir, { recursive: true });
  const playlistPath = path.join(hlsDir, 'index.m3u8');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', output,
    '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy',
    '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0',
    '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
    '-hls_segment_filename', path.join(hlsDir, 'segment_%05d.ts'), playlistPath
  ]);
  const playlist = await readFile(playlistPath, 'utf8');
  if (!playlist.startsWith('#EXTM3U') || !playlist.includes('#EXT-X-ENDLIST'))
    throw new Error('HLS output is not a complete VOD playlist.');
  const segmentNames = playlist.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#'));
  const durations = playlist.split(/\r?\n/).filter(line => line.startsWith('#EXTINF:'))
    .map(line => Number(line.slice(8).split(',')[0]));
  if (!segmentNames.length || segmentNames.length !== durations.length ||
      Math.abs(durations.reduce((sum, value) => sum + value, 0) - duration) > 0.1)
    throw new Error('HLS segments do not preserve the complete source runtime.');
  for (const name of segmentNames) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.ts$/.test(name))
      throw new Error('HLS playlist contains an unsafe segment path.');
    const info = await stat(path.join(hlsDir, name));
    if (!info.isFile() || info.size < 188 || info.size > 50 * 1024 * 1024)
      throw new Error('HLS segment is missing or exceeds the 50 MiB object limit.');
  }

  const remuxed = path.join(dir, 'remuxed.mp4');
  await run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', playlistPath,
    '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', '-movflags', '+faststart', remuxed
  ]);
  const remuxProbe = await run('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name',
    '-of', 'json', remuxed
  ]);
  const remuxMedia = JSON.parse(remuxProbe.stdout);
  const remuxDuration = Number(remuxMedia.format?.duration);
  const remuxStreams = remuxMedia.streams || [];
  if (!remuxStreams.some(stream => stream.codec_type === 'video' && stream.codec_name === 'h264') ||
      !remuxStreams.some(stream => stream.codec_type === 'audio' && stream.codec_name === 'aac') ||
      !Number.isFinite(remuxDuration) || Math.abs(remuxDuration - duration) > 0.1)
    throw new Error('Temporary HLS-to-MP4 remux did not preserve H.264/AAC or the full runtime.');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', remuxed, '-f', 'null', '-']);

  console.log('PASS: MP4 contains H.264/yuv420p video and AAC audio.');
  console.log('PASS: Full generated file decoded without FFmpeg errors.');
  console.log('PASS: Duration and portrait dimensions verified.');
  console.log('PASS: HLS VOD playlist and all storage-safe segments preserve runtime.');
  console.log('PASS: Temporary HLS-to-MP4 remux is playable and preserves the full duration.');
} finally {
  await rm(dir, { recursive: true, force: true });
}
