"""Builds the eval clips: each command in commands.json spoken by 3 of 4 Kokoro-82M
voices (US/UK, female/male; the voice left out rotates), resampled 24 kHz -> 16 kHz,
in three conditions: clean, noisy (pink-ish noise at 15 dB SNR over the speech),
quiet (scaled to -30 dBFS peak). Also real speech from
hf-internal-testing/librispeech_asr_dummy (clean only), if it can be fetched.
Writes raw little-endian float32 files and manifest.json to the output dir.
  python make_clips.py <commands.json> <out dir>
  LIBRISPEECH_ONLY=1 python make_clips.py <commands.json> <out dir>   (adds LibriSpeech to existing clips)
"""
import json, os, sys
import numpy as np
from scipy.signal import resample_poly

cmds_path, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
cmds = json.load(open(cmds_path))
VOICES = ['af_heart', 'am_michael', 'bf_emma', 'bm_george']   # US F, US M, UK F, UK M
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

def conditions(a):
    p = float(np.max(np.abs(a)))
    sig_rms = float(np.sqrt(np.mean(a[np.abs(a) > 0.02 * p] ** 2)))   # speech level (not the gaps)
    lead = np.zeros(int(0.25 * 16000), np.float32)                     # a quarter second before the words, as the recorder keeps
    clean = np.concatenate([lead, a])
    n = noise_like(len(clean)).astype(np.float32) * (sig_rms / 10 ** (15 / 20))
    noisy = clean + n
    quiet = clean * (10 ** (-30 / 20) / p)
    return {'clean': clean, 'noisy': noisy.astype(np.float32), 'quiet': quiet.astype(np.float32)}

manifest = []
for i, (say, typed) in enumerate([] if os.environ.get('LIBRISPEECH_ONLY') else cmds):
    for k, v in enumerate([v for j, v in enumerate(VOICES) if j != i % 4]):
        a = tts(say, v)
        for cond, x in conditions(a).items():
            cid = f'c{i:02d}-{v}-{cond}'
            x.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
            manifest.append({'id': cid, 'cmd': i, 'voice': v, 'cond': cond, 'say': say, 'typed': typed, 'file': cid + '.f32', 'secs': round(len(x) / 16000, 3)})
    print(i, say, flush=True)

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
try:
    librispeech(manifest)
except Exception as e:
    print('librispeech skipped:', e, flush=True)

json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=0)
print('clips', len(manifest))
