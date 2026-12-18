"""Adds 25 real human clips from hf-internal-testing/librispeech_asr_dummy (clean,
validation; 16 kHz FLAC) to a clips dir made by make_clips.mjs, as condition
"librispeech". A general check: read audiobook speech, not commands.
  python -I librispeech_clips.py <clips dir>      (needs pyarrow, soundfile, numpy)
"""
import io, json, os, sys, urllib.request
import numpy as np, pyarrow.parquet as pq, soundfile as sf

out = sys.argv[1]
URL = 'https://huggingface.co/api/datasets/hf-internal-testing/librispeech_asr_dummy/parquet/clean/validation/0.parquet'
data = urllib.request.urlopen(URL).read()
rows = pq.read_table(io.BytesIO(data)).to_pylist()
man_path = os.path.join(out, 'manifest.json')
manifest = [m for m in json.load(open(man_path)) if m['cond'] != 'librispeech']
for j, row in enumerate(rows[:25]):
    a, sr = sf.read(io.BytesIO(row['audio']['bytes']), dtype='float32')
    assert sr == 16000, sr
    cid = f'ls{j:02d}'
    a.astype('<f4').tofile(os.path.join(out, cid + '.f32'))
    manifest.append({'id': cid, 'cmd': None, 'voice': 'librispeech:' + str(row.get('speaker_id', '')), 'cond': 'librispeech',
                     'say': row['text'], 'typed': None, 'file': cid + '.f32', 'secs': round(len(a) / 16000, 3)})
json.dump(manifest, open(man_path, 'w'))
print('librispeech clips', sum(m['cond'] == 'librispeech' for m in manifest), 'total', len(manifest))
