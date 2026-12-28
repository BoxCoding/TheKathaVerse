import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { demoLabel, hookPlan, review, timeline } from './creative.ts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { RenderReport, RenderSpec } from './store.ts';

const exec = promisify(execFile);
export function mediaTool(name: 'ffmpeg' | 'ffprobe') {
  const local = resolve('.kathaverse/tools', name, name);
  return process.env['KV_' + name.toUpperCase()] ?? (existsSync(local) ? local : name);
}
const ffmpeg = () => mediaTool('ffmpeg');
const ffprobe = () => mediaTool('ffprobe');
const tools = [ffmpeg, ffprobe];
export const files = {
  'preview.mp4': 'video/mp4', 'captions.srt': 'application/x-subrip', 'captions.vtt': 'text/vtt; charset=utf-8',
  'dialogue-cues.wav': 'audio/wav', 'ambience.wav': 'audio/wav', 'shot-list.json': 'application/json',
  'storyboard.html': 'text/html; charset=utf-8', 'screenplay.txt': 'text/plain; charset=utf-8',
  'publishing.json': 'application/json', 'manifest.json': 'application/json',
  'thumbnail-1.jpg': 'image/jpeg', 'thumbnail-2.jpg': 'image/jpeg', 'thumbnail-3.jpg': 'image/jpeg',
  'kathaverse-export.tar.gz': 'application/gzip',
};
export type MediaFile = keyof typeof files;

export async function mediaHealth() {
  const checks = await Promise.all(tools.map(async (command) => {
    try {
      const { stdout } = await exec(command(), ['-version'], { timeout: 2500, maxBuffer: 64000 });
      return stdout.split('\n')[0];
    } catch { return null; }
  }));
  return { ffmpeg: checks[0], ffprobe: checks[1], ready: checks.every(Boolean) };
}

export const timestamp = (ms: number) => {
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

export function captions(spec: RenderSpec) {
  const entries = timeline(spec.snapshot.shots).flatMap((shot) => shot.line ? [{
    start: shot.startMs + shot.line.offsetMs - shot.trimInMs,
    end: shot.startMs + shot.line.offsetMs - shot.trimInMs + (spec.assembly?.dialogue[shot.id]?.duration_ms ?? shot.line.durationMs),
    text: shot.line.caption.replace(/<[^>]*>/g, '').replace(/[\r\n]+/g, ' ').replaceAll('-->', '→'),
  }] : []);
  if (!entries.length) entries.push({ start: 0, end: 1000, text: spec.assembly ? '[No spoken dialogue]' : 'DEMO storyboard · Dialogue unavailable' });
  const serialize = (delimiter: '.' | ',') => entries.map(({ start, end, text }, index) =>
    `${index + 1}\n${timestamp(start).replace('.', delimiter)} --> ${timestamp(end).replace('.', delimiter)}\n${text}\n`).join('\n');
  return { srt: serialize(','), vtt: 'WEBVTT\n\n' + serialize('.'), entries };
}

export function screenplay(spec: RenderSpec) {
  return [
    spec.snapshot.brief.title, spec.snapshot.brief.premise, spec.assembly ? 'PRODUCTION SCREENPLAY' : 'DEMO WORKING SCREENPLAY', '',
    ...timeline(spec.snapshot.shots).flatMap((shot) => [
      `${shot.scene}.${shot.index + 1}  ${shot.location}  [${timestamp(shot.startMs)}–${timestamp(shot.endMs)}]`,
      shot.action, ...(shot.line ? [`${shot.line.speaker.toUpperCase()}  ${shot.line.spoken}`, `[EN] ${shot.line.caption}`] : []), '',
    ]),
  ].join('\n');
}

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function storyboard(spec: RenderSpec) {
  const shots = timeline(spec.snapshot.shots);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(spec.snapshot.brief.title)} – Storyboard</title><style>
  body{margin:2rem auto;width:min(90%,72rem);background:#101215;color:#f3efe6;font:16px system-ui}
  main{display:grid;grid-template-columns:repeat(auto-fit,minmax(235px,1fr));gap:1rem}
  article{padding:1rem;border:1px solid #8c795b;border-radius:.75rem}small{color:#e7bf83}
  </style><h1>${escape(spec.snapshot.brief.title)}</h1><p>${spec.assembly ? 'Production storyboard' : demoLabel}</p><main>${shots.map((shot) =>
  `<article><small>${shot.index + 1} · ${timestamp(shot.startMs)} / ${timestamp(shot.endMs)}</small>
  <h2>${escape(shot.title)}</h2><p>${escape(shot.action)}</p><p>${escape(shot.camera)} · ${escape(shot.lighting)}</p></article>`).join('')}</main></html>`;
}

const fonts = [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf',
];
function lines(text: string, limit: number) {
  const result: string[] = [];
  let current = '';
  for (const word of text.replace(/[\r\n\t]+/g, ' ').split(' ')) {
    if (current && current.length + word.length + 1 > limit) { result.push(current); current = ''; }
    current = current ? `${current} ${word}` : word;
  }
  if (current) result.push(current);
  return result.slice(0, 4).join('\n');
}

const seconds = (milliseconds: number) => (milliseconds / 1000).toFixed(3);

export async function render(dir: string, spec: RenderSpec, signal: AbortSignal, progress: (percent: number) => void, sourceFile?: (id: string) => string): Promise<RenderReport> {
  const health = await mediaHealth();
  if (!health.ready) throw new Error('FFmpeg and FFprobe are required. Configure the local media tools, then retry.');
  const checklist = review(spec.snapshot, spec.pilot);
  if (spec.assembly) checklist.releaseBlockers = ['Owner performance, continuity, rights and disclosure review required.'];
  if (checklist.issues.length) throw new Error('The render plan contains blocking timing issues.');

  await mkdir(dir, { recursive: true, mode: 0o700 });
  const assembly = spec.assembly;
  const mode = assembly ? 'assembly' : 'demo';
  const label = assembly ? 'PRODUCTION — owner-supplied and selected media' : demoLabel;
  if (!assembly) {
    let selectedFont: string | undefined;
    for (const font of process.env.KV_FONT ? [process.env.KV_FONT] : fonts) {
      try { await access(font); selectedFont = font; break; } catch { /* Try the next system font. */ }
    }
    if (!selectedFont) throw new Error('Set KV_FONT to a local TrueType font for storyboard cards.');
    await copyFile(selectedFont, join(dir, 'font.ttf'));
  }
  if (assembly && !sourceFile) throw new Error('The production source resolver is missing.');

  const command = async (file: string, args: string[], timeout = 120000) => {
    signal.throwIfAborted();
    return exec(file, args, { cwd: dir, signal, timeout, maxBuffer: 256000 });
  };
  const ff = (args: string[], timeout?: number) => command(ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], timeout);
  const vertical = spec.snapshot.brief.format === 'vertical';
  const [width, height] = vertical ? [1080, 1920] : [1920, 1080];
  const fps = 30;
  const shots = timeline(spec.snapshot.shots);
  const durationMs = shots.at(-1)!.endMs;
  const available = captions(spec);
  const subs = ['captions.srt', 'captions.vtt'] as const;
  await writeFile(join(dir, subs[0]), available.srt);
  await writeFile(join(dir, subs[1]), available.vtt);
  const clips: string[] = [];
  for (const shot of shots) {
    const clip = `clip-${shot.index}.mp4`;
    clips.push(clip);
    const frame = `card-${shot.index}.jpg`;
    if (assembly) {
      const take = assembly.takes[shot.id];
      await ff(['-protocol_whitelist', 'file', '-f', 'mov', '-ss', seconds(shot.trimInMs), '-i', sourceFile!(take.id),
        '-t', seconds(shot.durationMs), '-vf', `fps=30,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-threads', '2', '-pix_fmt', 'yuv420p', '-an', clip]);
      await ff(['-protocol_whitelist', 'file', '-i', clip, '-frames:v', '1', '-update', '1', '-q:v', '3', frame]);
      progress(10 + Math.round(65 * (shot.index + 1) / shots.length));
      continue;
    }
    await Promise.all([
      writeFile(join(dir, 'label.txt'), `KATHAVERSE STUDIO     /     DEMO     /     SHOT ${String(shot.index + 1).padStart(2, '0')}`),
      writeFile(join(dir, 'title.txt'), lines(shot.title, vertical ? 22 : 32)),
      writeFile(join(dir, 'action.txt'), lines(shot.action, vertical ? 38 : 63)),
      writeFile(join(dir, 'location.txt'), lines(shot.location, 50)),
    ]);
    const text = (name: string, size: number, color: string, at: string) =>
      `drawtext=fontfile=font.ttf:textfile=${name}.txt:expansion=none:fontsize=${size}:fontcolor=${color}:x=w*0.09:y=${at}:line_spacing=15`;
    const filter = [
      'drawbox=x=iw*0.09:y=ih*0.29:w=iw*0.82:h=ih*0.002:color=0xc7a066:t=fill',
      'drawbox=x=iw*0.09:y=ih*0.71:w=iw*0.82:h=ih*0.002:color=0xc7a066:t=fill',
      text('label', 24, '0xe1b877', 'h*0.18'),
      text('title', 54, '0xfff5e6', 'h*0.35'),
      text('action', 32, '0xe3e5e7', 'h*0.47'),
      text('location', 22, '0xe1b877', 'h*0.75'),
    ].join(',');
    await ff(['-f', 'lavfi', '-i', `color=c=0x${shot.color.slice(1)}:s=${width}x${height}`,
      '-vf', filter, '-frames:v', '1', '-update', '1', '-q:v', '3', '-threads', '1', frame]);
    await ff(['-loop', '1', '-framerate', String(fps), '-i', frame, '-t', seconds(shot.durationMs),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', '-an', clip]);
    progress(10 + Math.round(65 * (shot.index + 1) / shots.length));
  }
  await writeFile(join(dir, 'concat.txt'), clips.map((clip) => `file '${clip}'\n`).join(''));
  if (assembly) {
    const pcm = ['-t', seconds(durationMs), '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le'];
    const opts = (asset: import('./production.ts').Asset) => ['-protocol_whitelist', 'file', '-f', asset.mime === 'audio/wav' ? 'wav' : 'mp3', '-i', sourceFile!(asset.id)];
    const silent = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono'];
    const spoken = shots.filter((shot) => !!shot.line);
    if (spoken.length) {
      const filters = spoken.map((shot, index) => `[${index}:a]aformat=sample_rates=48000:channel_layouts=mono,adelay=${shot.startMs + shot.line!.offsetMs - shot.trimInMs}[a${index}]`);
      await ff([...spoken.flatMap((shot) => opts(assembly.dialogue[shot.id])), '-filter_complex',
        [...filters, spoken.map((_, index) => `[a${index}]`).join('') + `amix=inputs=${spoken.length}:normalize=0,apad[out]`].join(';'),
        '-map', '[out]', ...pcm, 'dialogue-cues.wav']);
    } else await ff([...silent, ...pcm, 'dialogue-cues.wav']);
    if (assembly.beds.length) {
      const filters = assembly.beds.map((_, index) => `[${index}:a]aformat=sample_rates=48000:channel_layouts=mono[b${index}]`);
      await ff([...assembly.beds.flatMap((asset) => [...(asset.kind === 'ambience' ? ['-stream_loop', '-1'] : []), ...opts(asset)]),
        '-filter_complex', [...filters, assembly.beds.map((_, index) => `[b${index}]`).join('') + `amix=inputs=${assembly.beds.length}:normalize=0,apad[out]`].join(';'),
        '-map', '[out]', ...pcm, 'ambience.wav']);
    } else await ff([...silent, ...pcm, 'ambience.wav']);
  } else {
    const cueTimes = timeline(spec.snapshot.shots).filter((shot) => shot.line)
      .map((shot) => seconds(shot.startMs + shot.line!.offsetMs - shot.trimInMs));
    // Short, non-musical timing pulses stand in for missing recorded dialogue.
    const cue = cueTimes.map((at) => `between(t,${at},${Number(at) + 0.055})`).join('+') || '0';
    await ff(['-f', 'lavfi', '-i', `aevalsrc=exprs='(${cue})*sin(2*PI*410*t)*0.12':s=48000`,
      '-t', seconds(durationMs), '-ac', '1', '-c:a', 'pcm_s16le', 'dialogue-cues.wav']);
    await ff(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.09:seed=176:sample_rate=48000',
      '-t', seconds(durationMs), '-ac', '1', '-c:a', 'pcm_s16le', 'ambience.wav']);
  }
  const { ambienceLevel, dialogueLevel } = spec.snapshot.mix;
  const speech = assembly ? shots.flatMap((shot) => {
    if (!shot.line) return [];
    const start = seconds(shot.startMs + shot.line.offsetMs - shot.trimInMs);
    const end = seconds(shot.startMs + shot.line.offsetMs - shot.trimInMs + assembly.dialogue[shot.id].duration_ms);
    return [`clip((t-${start}+0.1)/0.1,0,1)*clip((${end}+0.25-t)/0.25,0,1)`];
  }) : [];
  const bedGain = speech.length
    ? `'${ambienceLevel / 100}*(1-0.66*clip(${speech.join('+')},0,1))':eval=frame`
    : String(ambienceLevel / 100);
  await ff(['-f', 'concat', '-safe', '1', '-i', 'concat.txt', '-i', 'dialogue-cues.wav', '-i', 'ambience.wav',
    '-i', 'captions.srt', '-filter_complex', `[1:a]volume=${dialogueLevel / 100}[cue];[2:a]volume=${bedGain}[bed];[cue][bed]amix=inputs=2:normalize=0,alimiter=limit=0.95:level=0[mix]`,
    '-map', '0:v:0', '-map', '[mix]', '-map', '3:s:0', '-c:v', 'copy', '-c:a', 'aac', '-c:s', 'mov_text',
    '-metadata:s:s:0', 'language=eng', '-movflags', '+faststart', 'preview.mp4']);
  progress(88);
  const { stdout } = await command(ffprobe(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', 'preview.mp4']);
  const probe = JSON.parse(stdout) as { streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }>; format: { duration: string } };
  const video = probe.streams.find((stream) => stream.codec_type === 'video');
  const audio = probe.streams.find((stream) => stream.codec_type === 'audio');
  const subtitle = probe.streams.find((stream) => stream.codec_type === 'subtitle');
  const verifiedMs = Math.round(Number(probe.format.duration) * 1000);
  if (video?.width !== width || video.height !== height || video.codec_name !== 'h264' || audio?.codec_name !== 'aac'
    || subtitle?.codec_name !== 'mov_text' || !Number.isFinite(verifiedMs) || Math.abs(verifiedMs - durationMs) > 120) {
    throw new Error('FFprobe rejected the preview dimensions, duration or stream layout.');
  }

  const writeJson = (name: MediaFile, data: unknown) => writeFile(join(dir, name), JSON.stringify(data, null, 2) + '\n');
  await Promise.all([
    writeFile(join(dir, 'screenplay.txt'), screenplay(spec)),
    writeFile(join(dir, 'storyboard.html'), storyboard(spec)),
    writeJson('shot-list.json', { brief: spec.snapshot.brief, cast: spec.snapshot.cast, hooks: hookPlan(spec.snapshot, spec.pilot),
      shots, mix: spec.snapshot.mix, source: 'Original deterministic storyboard plan', approval: spec.approval, review: checklist }),
    writeJson('publishing.json', { ...spec.snapshot.metadata, visibility: 'private', mode, publishable: false }),
    ...[0, Math.floor(shots.length / 2), shots.length - 1].map((index, number) =>
      copyFile(join(dir, `card-${index}.jpg`), join(dir, `thumbnail-${number + 1}.jpg`))),
  ]);
  const items: RenderReport['items'] = {};
  const report: RenderReport = { label, mode, width, height, durationMs: verifiedMs, videoCodec: video.codec_name,
    audioCodec: audio.codec_name, subtitleCodec: subtitle.codec_name, frameRate: video.r_frame_rate ?? 'unknown',
    items, costMinor: 0, isPublishable: false };
  const bundle = Object.keys(files).filter((file) => !['manifest.json', 'kathaverse-export.tar.gz'].includes(file));
  const add = async (name: string) => {
    const path = join(dir, name);
    const h = createHash('sha256');
    for await (const chunk of createReadStream(path)) h.update(chunk);
    items[name] = { bytes: (await stat(path)).size, checksum: h.digest('hex') };
  };
  for (const name of bundle) await add(name);
  await writeJson('manifest.json', { schemaVersion: 1, render: report, inputHash: spec.inputHash,
    rights: assembly ? { status: 'Owner review required', takeAssets: Object.values(assembly.takes), dialogue: Object.values(assembly.dialogue),
      references: assembly.references, beds: assembly.beds } : { visuals: 'Original procedural storyboard cards',
      audio: 'Procedural ambience and timing beeps. No recorded performances or score.', status: 'Demo only' },
    technicalProbe: probe, checklist });
  await add('manifest.json');
  await command('tar', ['-czf', 'kathaverse-export.tar.gz', ...bundle.map((name) => basename(name)), 'manifest.json']);
  await add('kathaverse-export.tar.gz');
  progress(98);
  return report;
}
