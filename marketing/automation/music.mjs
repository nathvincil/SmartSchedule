import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SAMPLE_RATE = 44_100;
const TRACK_SECONDS = 120;

// These are original, locally synthesized instrumental beds. They do not rely on
// a platform music catalogue or a third-party recording licence, so the same MP4
// can be sent through TikTok, Instagram, or the Upload-Post adapter.
export const MUSIC_TRACKS = Object.freeze([
  { id: 'focus-groove', name: 'Focus Groove', bpm: 96, seed: 11, chords: [[261.63, 329.63, 392.00], [220.00, 261.63, 329.63], [174.61, 220.00, 261.63], [196.00, 246.94, 293.66]] },
  { id: 'bright-study', name: 'Bright Study', bpm: 108, seed: 23, chords: [[293.66, 369.99, 440.00], [246.94, 293.66, 369.99], [220.00, 277.18, 329.63], [261.63, 329.63, 392.00]] },
  { id: 'late-library', name: 'Late Library', bpm: 88, seed: 37, chords: [[220.00, 261.63, 329.63], [174.61, 220.00, 261.63], [196.00, 246.94, 293.66], [146.83, 196.00, 246.94]] },
]);

function pseudoRandom(index, seed) {
  const value = Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

function clamp(value) {
  return Math.max(-1, Math.min(1, value));
}

function writeWav(file, track) {
  const frames = SAMPLE_RATE * TRACK_SECONDS;
  const dataBytes = frames * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // mono source; ffmpeg fans it out to stereo AAC
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);

  const beatSeconds = 60 / track.bpm;
  for (let i = 0; i < frames; i++) {
    const t = i / SAMPLE_RATE;
    const beat = t / beatSeconds;
    const beatInBar = beat % 4;
    const bar = Math.floor(beat / 4);
    const chord = track.chords[bar % track.chords.length];
    let sample = 0;

    // A quiet sustained chord keeps the bed musical without masking the spoken
    // or on-screen product message that may be added to a future reel.
    for (const frequency of chord) sample += Math.sin(2 * Math.PI * frequency * t) * 0.018;

    // A plucked eighth-note arpeggio gives the track a recognisable rhythm.
    const step = Math.floor(beat * 2);
    const stepPhase = (beat * 2 - step) * beatSeconds / 2;
    const pluck = chord[step % chord.length];
    sample += Math.sin(2 * Math.PI * pluck * (t % (beatSeconds / 2))) * Math.exp(-8 * stepPhase) * 0.075;

    // Bass pulse and a soft kick on each downbeat.
    const beatPhase = (beat - Math.floor(beat)) * beatSeconds;
    sample += Math.sin(2 * Math.PI * chord[0] / 2 * beatPhase) * Math.exp(-4 * beatPhase) * 0.055;
    if (beatInBar < 0.16) sample += Math.sin(2 * Math.PI * (78 - beatInBar * 35) * beatInBar) * Math.exp(-18 * beatInBar) * 0.12;

    // Deterministic, filtered-noise eighth-note hats add movement without using
    // a recognisable sample or an unlicensed recording.
    const halfBeat = (beat * 2) % 1;
    if (halfBeat < 0.08) sample += pseudoRandom(i, track.seed) * Math.exp(-34 * halfBeat) * 0.018;

    const fadeIn = Math.min(1, t / 0.8);
    const fadeOut = Math.min(1, (TRACK_SECONDS - t) / 1.5);
    const value = Math.round(clamp(sample * fadeIn * fadeOut) * 32767);
    wav.writeInt16LE(value, 44 + i * 2);
  }
  writeFileSync(file, wav, { mode: 0o600 });
}

export function selectMusicTrack(asset, post, tracks = MUSIC_TRACKS) {
  // Keep one soundtrack per asset across platforms. Instagram Login fetches a
  // single public mirror by asset id, so platform-specific choices could race
  // and make the mirror differ from the MP4 that another destination received.
  const key = `${asset?.id || ''}:${asset?.concept || ''}`;
  const digest = createHash('sha256').update(key).digest();
  return tracks[digest[0] % tracks.length];
}

export function localLicensedTracks(dataDir) {
  const directory = path.join(dataDir, 'music', 'library');
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(aac|flac|m4a|mp3|ogg|wav)$/i.test(entry.name))
    .map(entry => {
      const name = entry.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Licensed track';
      const id = `licensed-${entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)}`;
      return { id, name, license: 'User-supplied track; verify commercial rights before publishing.', file: path.join(directory, entry.name) };
    });
}

export async function ensureMusicTrack(dataDir, track) {
  const musicDir = path.join(dataDir, 'music');
  mkdirSync(musicDir, { recursive: true, mode: 0o700 });
  const file = path.join(musicDir, `${track.id}.wav`);
  if (!existsSync(file)) writeWav(file, track);
  return file;
}

async function mediaDuration(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file], { timeout: 30_000 });
  const duration = Number(stdout.trim());
  if (!Number.isFinite(duration) || duration < 3) throw new Error('Music mix requires a video of at least three seconds.');
  return duration;
}

/**
 * Return an upload-ready asset with a locally embedded instrumental track.
 * Existing source assets are never overwritten; the mixed MP4 is cached by
 * source asset and platform so retries do not render or encode it again.
 */
export async function prepareAssetWithMusic(asset, post, dataDir, options = {}) {
  if (options.enabled === false) return asset;
  const tracks = [...localLicensedTracks(dataDir), ...MUSIC_TRACKS];
  const track = selectMusicTrack(asset, post, tracks);
  const trackFile = track.file || await ensureMusicTrack(dataDir, track);
  const versionDir = path.join(dataDir, 'music', 'videos');
  mkdirSync(versionDir, { recursive: true, mode: 0o700 });
  const target = path.join(versionDir, `${asset.id}-${track.id}-v1.mp4`);
  if (!existsSync(target)) {
    const duration = await mediaDuration(asset.file);
    const volume = Math.max(0.04, Math.min(0.8, Number(options.volume ?? 0.18)));
    const temp = `${target}.tmp-${process.pid}.mp4`;
    try {
      await run('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', asset.file,
        '-stream_loop', '-1', '-i', trackFile,
        '-map', '0:v:0', '-map', '1:a:0',
        '-t', duration.toFixed(3),
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
        '-af', `volume=${volume},afade=t=in:st=0:d=0.15,afade=t=out:st=${Math.max(0.3, duration - 0.35).toFixed(3)}:d=0.35`,
        '-map_metadata', '-1',
        '-metadata', `music_id=${track.id}`,
        '-metadata', `music_name=${track.name}`,
        '-metadata', `music_license=${track.license || 'Original Fasti instrumental; generated locally'}`,
        '-metadata:s:a:0', `music_id=${track.id}`,
        '-metadata:s:a:0', `title=${track.name}`,
        '-movflags', '+faststart',
        temp,
      ], { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 });
      renameSync(temp, target);
    } catch (error) {
      try { unlinkSync(temp); } catch {}
      throw error;
    }
  }
  // Instagram Login mode fetches a public mirror rather than receiving local
  // bytes. Refresh that mirror when the server has a public media directory so
  // the URL points to the same audio-bearing file as the direct upload.
  if (options.publicMediaDir) {
    mkdirSync(options.publicMediaDir, { recursive: true, mode: 0o755 });
    const publicTarget = path.join(options.publicMediaDir, `${asset.id}.mp4`);
    const publicTemp = `${publicTarget}.tmp-${process.pid}`;
    copyFileSync(target, publicTemp);
    renameSync(publicTemp, publicTarget);
  }
  return { ...asset, file: target, musicId: track.id, musicName: track.name };
}
