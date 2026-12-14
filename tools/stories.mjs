#!/usr/bin/env node
// Builds the Instagram story series (shared/story-episodes.js) into files: <nn>-<slug>.mp4 (or .jpg for a still) and a poster <nn>-<slug>.jpg of every video, plus sheet.jpg and index.html to look at them all.
// Usage: node tools/stories.mjs <out dir> [slug...]. Needs Google Chrome (draws the page) and ffmpeg (cuts the clip and lays it into the page's window). Costs nothing; posts nothing.
// After the owner's yes the new files (without sheet.jpg and index.html) go into website/public/stories/: the Worker sends those to Telegram and Instagram.
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {SERIES} from '../shared/story-episodes.js';
import {frameHtml, HEIGHT, hole, WIDTH} from '../ops/stories/frame.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), MEDIA = join(ROOT, 'website/public/media');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [out, ...only] = process.argv.slice(2);
if (!out) { console.error('usage: node tools/stories.mjs <out dir> [slug...]'); process.exit(2); }
const work = mkdtempSync(join(tmpdir(), 'stories-')), logo = pathToFileURL(join(ROOT, 'website/public/images/logo-512.png')).href;
mkdirSync(out, {recursive: true});
const run = (bin, args) => execFileSync(bin, args, {stdio: ['ignore', 'ignore', 'pipe']});
const ffmpeg = args => run('ffmpeg', ['-v', 'error', '-y', ...args]);

// The page as a PNG; the clip's window stays see-through.
function draw(html, name) {
  const page = join(work, `${name}.html`), png = join(work, `${name}.png`);
  writeFileSync(page, html);
  run(CHROME, ['--headless=new', `--user-data-dir=${join(work, 'chrome')}`, '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${WIDTH},${HEIGHT}`, '--default-background-color=00000000', '--virtual-time-budget=9000', `--screenshot=${png}`, pathToFileURL(page).href]);
  return png;
}

const names = [];
for (const slug of only) if (!SERIES.some(episode => episode.slug === slug)) { console.error(`stories: no episode "${slug}"`); process.exit(2); }
SERIES.filter(episode => !only.length || only.includes(episode.slug)).forEach(episode => {
  const name = episode.file, facts = {number: episode.number, of: episode.of, logo};
  names.push({name, episode});
  if (!episode.cuts) {
    ffmpeg(['-i', draw(frameHtml(episode, facts), name), '-q:v', '2', join(out, `${name}.jpg`)]);
    console.log(`stories: ${name}.jpg`);
    return;
  }
  const box = hole(episode), speed = episode.speed || 1;
  const parts = episode.cuts.map(([clip, from, to, step = 0], cut) => {
    const frame = draw(frameHtml(episode, {...facts, step}), `${name}-${cut}`), part = join(work, `${name}-${cut}.mp4`);
    ffmpeg(['-ss', String(from), '-t', String(to - from), '-i', join(MEDIA, `${clip}.mp4`), '-i', frame, '-filter_complex',
      `color=c=black:s=${WIDTH}x${HEIGHT}:r=30[bg];[0:v]fps=30,scale=${box.w}:${box.h}:flags=lanczos,setpts=PTS/${speed}[clip];[bg][clip]overlay=${box.x}:${box.y}:shortest=1[under];[under][1:v]overlay=0:0,format=yuv420p`,
      '-c:v', 'libx264', '-crf', '12', '-preset', 'fast', '-an', part]);
    return part;
  });
  const list = join(work, `${name}.txt`), video = join(out, `${name}.mp4`);
  writeFileSync(list, parts.map(part => `file '${part}'`).join('\n'));
  // A silent sound track: some players and Instagram's checks expect one.
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', video]);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).toString());
  ffmpeg(['-ss', String(Math.min(seconds - 0.5, seconds * 0.7)), '-i', video, '-frames:v', '1', '-q:v', '2', join(out, `${name}.jpg`)]);
  console.log(`stories: ${name}.mp4 ${seconds.toFixed(1)} s`);
});

// All of them side by side, and a page that plays them.
if (names.length > 1) ffmpeg([...names.flatMap(({name}) => ['-i', join(out, `${name}.jpg`)]), '-filter_complex', `${names.map((_, at) => `[${at}:v]scale=540:960[s${at}]`).join(';')};${names.map((_, at) => `[s${at}]`).join('')}xstack=inputs=${names.length}:layout=${names.map((_, at) => `${at * 556}_0`).join('|')}:fill=white`, '-frames:v', '1', '-q:v', '3', join(out, 'sheet.jpg')]);
writeFileSync(join(out, 'index.html'), `<!DOCTYPE html><meta charset="utf-8"><title>Instagram stories</title><style>body{background:#222;color:#eee;font:16px -apple-system,sans-serif;margin:24px}main{display:flex;flex-wrap:wrap;gap:20px}figure{margin:0;width:324px}video,img{width:324px;height:576px;border-radius:12px;background:#000}figcaption{margin-top:8px}</style><main>
${names.map(({name, episode}) => `<figure>${episode.cuts ? `<video src="${name}.mp4" poster="${name}.jpg" controls muted loop playsinline></video>` : `<img src="${name}.jpg" alt="">`}<figcaption>${episode.number} / ${episode.of}: ${episode.tag}</figcaption></figure>`).join('\n')}</main>`);
console.log(`stories: ${join(out, 'index.html')}`);
