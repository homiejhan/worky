"""Builds the eval clips: each command in commands.json spoken by 3 of 4 Kokoro-82M
voices (US/UK, female/male; the voice left out rotates), resampled 24 kHz -> 16 kHz,
in three conditions: clean, noisy (pink-ish noise at 15 dB SNR over the speech),
quiet (scaled to -30 dBFS peak). Also real speech from
hf-internal-testing/librispeech_asr_dummy (clean only), if it can be fetched.
Writes raw little-endian float32 files and manifest.json to the output dir.
  python make_clips.py <commands.json> <out dir>
"""
import json, os, sys
import numpy as np
from scipy.signal import resample_poly

cmds_path, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
cmds = json.load(open(cmds_path))
VOICES = ['af_heart', 'am_michael', 'bf_emma', 'bm_george']   # US F, US M, UK F, UK M
rng = np.random.default_rng(20261217)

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
for i, (say, typed) in enumerate(cmds):
    for k, v in enumerate([v for j, v in enumerate(VOICES) if j != i % 4]):
        a = tts(say, v)
        for cond, x in conditions(a).items():
            cid = f'c{i:02d}-{v}-{cond}'
            x.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
            manifest.append({'id': cid, 'cmd': i, 'voice': v, 'cond': cond, 'say': say, 'typed': typed, 'file': cid + '.f32', 'secs': round(len(x) / 16000, 3)})
    print(i, say, flush=True)

try:
    from datasets import load_dataset
    ds = load_dataset('hf-internal-testing/librispeech_asr_dummy', 'clean', split='validation')
    for j, row in enumerate(ds):
        if j >= 25: break
        a = np.asarray(row['audio']['array'], dtype=np.float32)
        sr = row['audio']['sampling_rate']
        if sr != 16000: a = resample_poly(a, 16000, sr).astype(np.float32)
        cid = f'ls{j:02d}'
        a.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
        manifest.append({'id': cid, 'cmd': None, 'voice': 'librispeech:' + str(row.get('speaker_id', '')), 'cond': 'librispeech', 'say': row['text'], 'typed': None, 'file': cid + '.f32', 'secs': round(len(a) / 16000, 3)})
except Exception as e:
    print('librispeech skipped:', e, flush=True)

json.dump(manifest, open(os.path.join(out, 'manifest.json'), 'w'), indent=0)
print('clips', len(manifest))
