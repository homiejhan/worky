"""Builds the eval clips: each command spoken by Kokoro-82M voices, resampled 24 kHz ->
16 kHz, a quarter second of quiet before the words (as the recorder keeps), in a few
conditions:
  clean;
  noisy: pink-ish noise at 15 dB SNR over the speech;
  quiet: scaled to -30 dBFS peak;
  room: a synthetic room (reverb, RT60 about 0.45 s) plus noise at 20 dB SNR, like a
        laptop microphone across a desk.
Plus, with --silence=N, N clips with no words (room tone, or noise bursts at speech
level) to see whether a model writes words that weren't said. Also real speech from
hf-internal-testing/librispeech_asr_dummy (clean only), unless --no-librispeech.
Writes raw little-endian float32 files and manifest.json to the output dir.

  python make_clips.py <commands.json> <out dir> [--voices=a,b,c,d] [--per-cmd=3]
         [--conds=clean,noisy,quiet] [--silence=0] [--no-librispeech]
  LIBRISPEECH_ONLY=1 python make_clips.py <commands.json> <out dir>   (adds LibriSpeech to existing clips)

commands.json is either a list of [spoken, typed] (v1) or {"commands": [[spoken, typed, split], ...]} (v2).
Defaults reproduce v1: voices af_heart, am_michael, bf_emma, bm_george, 3 per command, clean/noisy/quiet.
"""
import json, os, sys
import numpy as np
from scipy.signal import resample_poly, fftconvolve

args = [a for a in sys.argv[1:] if not a.startswith('--')]
flags = dict(a[2:].split('=', 1) if '=' in a else (a[2:], '1') for a in sys.argv[1:] if a.startswith('--'))
cmds_path, out = args[0], args[1]
os.makedirs(out, exist_ok=True)
raw = json.load(open(cmds_path))
cmds = raw['commands'] if isinstance(raw, dict) else raw
VOICES = flags.get('voices', 'af_heart,am_michael,bf_emma,bm_george').split(',')   # default: US F, US M, UK F, UK M
PER_CMD = int(flags.get('per-cmd', '3'))
CONDS = flags.get('conds', 'clean,noisy,quiet').split(',')
SILENCE = int(flags.get('silence', '0'))
rng = np.random.default_rng(20261217)

if not os.environ.get('LIBRISPEECH_ONLY'):
    from kokoro import KPipeline
    pipes = {'a': KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M'), 'b': KPipeline(lang_code='b', repo_id='hexgrad/Kokoro-82M')}

def tts(text, voice):
    chunks = [np.asarray(a, dtype=np.float32) for _, _, a in pipes[voice[0]](text, voice=voice, speed=1.0)]
    a24 = np.concatenate(chunks)
    return resample_poly(a24, 2, 3).astype(np.float32)          # 24 kHz -> 16 kHz

def noise_like(n):
    w = rng.standard_normal(n + 64).astype(np.float32)
    b = np.cumsum(w) ; b = b - np.convolve(b, np.ones(64) / 64, 'same')   # brownish, high-passed: a room/fan rumble
    x = 0.5 * w[:n] + b[:n] / (np.std(b[:n]) + 1e-9)
    return x / (np.std(x) + 1e-9)

def room_ir(rt60=0.45, sr=16000):
    """A synthetic room: the direct sound, then exponentially decaying noise (late reverb)."""
    n = int(rt60 * sr)
    t = np.arange(n) / sr
    tail = rng.standard_normal(n).astype(np.float32) * np.exp(-6.9 * t / rt60)    # -60 dB at rt60
    tail[: int(0.004 * sr)] = 0                                                  # 4 ms before the first reflection
    h = 0.35 * tail / (np.sqrt(np.sum(tail ** 2)) + 1e-9)
    h[0] = 1.0
    return h.astype(np.float32)

def conditions(a):
    p = float(np.max(np.abs(a)))
    sig_rms = float(np.sqrt(np.mean(a[np.abs(a) > 0.02 * p] ** 2)))   # speech level (not the gaps)
    lead = np.zeros(int(0.25 * 16000), np.float32)                     # a quarter second before the words, as the recorder keeps
    clean = np.concatenate([lead, a])
    out = {}
    if 'clean' in CONDS: out['clean'] = clean
    if 'noisy' in CONDS:
        out['noisy'] = (clean + noise_like(len(clean)).astype(np.float32) * (sig_rms / 10 ** (15 / 20))).astype(np.float32)
    if 'quiet' in CONDS: out['quiet'] = (clean * (10 ** (-30 / 20) / p)).astype(np.float32)
    if 'room' in CONDS:
        wet = fftconvolve(clean, room_ir())[: len(clean) + int(0.3 * 16000)].astype(np.float32)
        wet *= p / (np.max(np.abs(wet)) + 1e-9)
        out['room'] = (wet + noise_like(len(wet)).astype(np.float32) * (sig_rms / 10 ** (20 / 20))).astype(np.float32)
    return out

manifest = []
for i, row in enumerate([] if os.environ.get('LIBRISPEECH_ONLY') else cmds):
    say, typed = row[0], row[1]
    split = row[2] if len(row) > 2 else None
    if len(VOICES) == 4 and PER_CMD == 3:          # v1: the voice left out rotates
        chosen = [v for j, v in enumerate(VOICES) if j != i % 4]
    else:                                          # a window of PER_CMD voices that moves along
        chosen = [VOICES[(i + j) % len(VOICES)] for j in range(PER_CMD)]
    for v in chosen:
        a = tts(say, v)
        for cond, x in conditions(a).items():
            cid = f'c{i:02d}-{v}-{cond}'
            x.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
            manifest.append({'id': cid, 'cmd': i, 'voice': v, 'cond': cond, 'say': say, 'typed': typed, 'split': split, 'file': cid + '.f32', 'secs': round(len(x) / 16000, 3)})
    print(i, say, flush=True)

for j in range(SILENCE):
    """No words: room tone (half), or bursts of shaped noise at speech level (a cough, a door, a keyboard)."""
    n = int(rng.uniform(1.5, 4.0) * 16000)
    x = noise_like(n).astype(np.float32) * 0.003
    kind = 'tone'
    if j % 2:
        kind = 'bursts'
        for _ in range(int(rng.integers(1, 4))):
            s, L = int(rng.uniform(0, n - 8000)), int(rng.uniform(0.15, 0.5) * 16000)
            env = np.hanning(L).astype(np.float32)
            x[s:s + L] += noise_like(L).astype(np.float32) * env * 0.08
    cid = f'sil{j:02d}-{kind}'
    x.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
    manifest.append({'id': cid, 'cmd': None, 'voice': kind, 'cond': 'silence', 'say': '', 'typed': None, 'split': None, 'file': cid + '.f32', 'secs': round(n / 16000, 3)})

def librispeech(manifest):
    """25 real recordings from hf-internal-testing/librispeech_asr_dummy, decoded with
    soundfile (datasets' own decoder needs torchcodec)."""
    import io, soundfile as sf
    from datasets import load_dataset, Audio
    ds = load_dataset('hf-internal-testing/librispeech_asr_dummy', 'clean', split='validation').cast_column('audio', Audio(decode=False))
    for j, row in enumerate(ds):
        if j >= 25: break
        a, sr = sf.read(io.BytesIO(row['audio']['bytes']), dtype='float32')
        if a.ndim > 1: a = a.mean(axis=1)
        if sr != 16000: a = resample_poly(a, 16000, sr).astype(np.float32)
        cid = f'ls{j:02d}'
        a.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
        manifest.append({'id': cid, 'cmd': None, 'voice': 'librispeech:' + str(row.get('speaker_id', '')), 'cond': 'librispeech', 'say': row['text'], 'typed': None, 'file': cid + '.f32', 'secs': round(len(a) / 16000, 3)})

if os.environ.get('LIBRISPEECH_ONLY'):          # add the LibriSpeech clips to an existing manifest
    manifest = [m for m in json.load(open(os.path.join(out, 'manifest.json'))) if m['cond'] != 'librispeech']
if 'no-librispeech' not in flags:
    try:
        librispeech(manifest)
    except Exception as e:
        print('librispeech skipped:', e, flush=True)

json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=0)
print('clips', len(manifest))
