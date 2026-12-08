import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';

const input = resolve(process.argv[2] ?? 'out/video.mp4');
const output = resolve(process.argv[3] ?? 'out/video-final.mp4');

await mkdir(dirname(output), {recursive: true});

const args = [
  '-y',
  '-i', input,
  '-map', '0:v:0',
  '-map', '0:a?',
  '-c:v', 'libx264',
  '-preset', 'medium',
  '-crf', '18',
  '-pix_fmt', 'yuv420p',
  '-c:a', 'aac',
  '-b:a', '192k',
  '-movflags', '+faststart',
  output
];

const child = spawn('ffmpeg', args, {stdio: 'inherit'});
child.on('error', (error) => {
  console.error('Could not start FFmpeg. Install FFmpeg and ensure it is in PATH.', error);
  process.exitCode = 1;
});
child.on('close', (code) => {
  if (code !== 0) {
    console.error(`FFmpeg exited with code ${code}`);
    process.exitCode = code ?? 1;
  } else {
    console.log(`Post-processed video written to ${output}`);
  }
});
