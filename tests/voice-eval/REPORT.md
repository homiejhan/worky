# Voice input: speech-to-text model eval

**Status: not measured.** No speech model and no TTS voice could be downloaded in this
session, so there are **no WER, command-accuracy or speed numbers** here, and no
recommendation based on measurement. This page says exactly what blocked the run, what
was checked, and how to run the harness where downloads work. No numbers below are
guesses. Every one was either listed by the Hugging Face API or produced by a script in
this folder.

## What blocked it

The session's network allows `huggingface.co` and the package registries. Hugging Face
serves every model **weight** file (anything stored with LFS/Xet: all `.onnx` files and
Kokoro's `.pth`) from other hosts, and the proxy refused both:

| Client | Request | Result |
|---|---|---|
| Transformers.js 4.3.2 in Node 22.23.5 (`NODE_USE_ENV_PROXY=1`, CA bundle set) | `onnx-community/moonshine-tiny-ONNX/resolve/main/onnx/encoder_model.onnx` | `huggingface.co` answered 302 to `us.aws.cdn.hf.co`, and the proxy refused that host (HTTP 403, "this session's network settings don't allow this host"). `TypeError: fetch failed`. |
| `huggingface_hub` (Python, with `hf_xet`) | the same file | `cas-server.xethub.hf.co` refused (HTTP 403) ×7 |

Small, non-LFS files came through: `config.json`, `generation_config.json` and
`preprocessor_config.json` were cached for every candidate. All 10 model configs
below failed at the first `.onnx` file with the same `fetch failed`. That is a network
failure, not a model failure, so it says nothing about whether each config loads.
As the brief instructs, I did not ask for the environment to be changed.

TTS was blocked twice. Kokoro-82M's weights sit behind the same hosts, and
`pip install kokoro` also failed on this Python 3.13.18 (`Failed to build 'spacy'`, which
its `misaki[en]` dependency needs). Use Python 3.12, or `kokoro-js` on npm, where it can
download. espeak-ng installed fine from apt, but it is a robotic voice and there was no
model to test it on anyway.

`js/assistheard.js` and `voiceLevel` were not on the branch when this started. They arrived
in c5ab259/b06bcda, which I merged before committing. The scripts use the real
`heardClean` (`score.mjs` reports which cleaner it used). `common.mjs` keeps a stand-in
only for a checkout without that file. `voiceLevel` is copied from `js/assistvoice.js`
(peak under 0.5 raised toward 0.9, at most 20×), because that module imports browser-only
code.

## Candidate models (from the Hugging Face API)

Found with `https://huggingface.co/api/models?author=onnx-community&search=…` (moonshine,
whisper, parakeet, distil). Sizes are the `.onnx` files this dtype config would fetch, **as
listed by the API** (`/api/models/<repo>/tree/main/onnx`, MB = 10⁶ bytes). They were **not
downloaded**. Tokenizer and config files (well under 5 MB) are not included.

| Key in `transcribe.mjs` | Repo | dtype | Files | Listed size |
|---|---|---|---|---|
| moonshine-base-wasm (current app, WASM) | onnx-community/moonshine-base-ONNX | enc fp32, dec q8 | encoder_model 81 + decoder_model_merged_quantized 42 | 123 MB |
| moonshine-base-webgpu (current app, WebGPU) | onnx-community/moonshine-base-ONNX | enc fp32, dec q4 | 81 + decoder_model_merged_q4 73 | 154 MB |
| moonshine-tiny | onnx-community/moonshine-tiny-ONNX | enc fp32, dec q8 | 31 + 20 | 51 MB |
| whisper-tiny.en | onnx-community/whisper-tiny.en | enc fp32, dec q8 | 33 + 31 | 64 MB |
| whisper-base.en | onnx-community/whisper-base.en | enc fp32, dec q8 | 82 + 54 | 136 MB |
| whisper-base.en-q4 | onnx-community/whisper-base.en | enc fp32, dec q4 | 82 + 124 | 206 MB |
| whisper-small.en | onnx-community/whisper-small.en | enc fp32, dec q8 | 353 + 157 | 510 MB |
| whisper-small.en-q8 | onnx-community/whisper-small.en | enc q8, dec q8 | 92 + 157 | 249 MB |
| distil-small.en | onnx-community/distil-small.en | enc fp32, dec q8 | 353 + 80 | 433 MB |
| parakeet-ctc-0.6b | onnx-community/parakeet-ctc-0.6b-ONNX (`ParakeetForCTC`) | q8 | model_quantized.onnx + .onnx_data 611 | 612 MB |

Left out: `parakeet-tdt-0.6b-v2-ONNX` (TDT, not the `parakeet_ctc` architecture the brief
names); parakeet-ctc fp32 (2,435 MB) and fp16 (1,217 MB), both over the 1 GB limit; and
whisper-large/turbo variants, which are over the limit too or not English-only. Note that the
whisper q4 decoder is *larger* than the q8 one (124 vs 54 MB for base.en). For moonshine
it is the other way round (73 vs 42 MB).

## What was checked

- **Test set** (`commands.json`): 81 commands, each a pair: the spoken form for TTS
  ("spent twelve dollars on lunch") and the typed form whose parse is the right answer
  ("spent $12 on lunch"). It covers tasks on Groceries/Errands/Deadlines/Morning/day by day,
  reminders with days, timed events ("dentist tuesday three to four", "standup tomorrow at
  nine fifteen", "yoga tomorrow at seven a.m."), spending (including "one hundred twenty
  dollars"), timers (Productivity Timer/Study/Work, all), estimates, questions, check-offs,
  removes, undo/help/open/"I'm up", and one two-part command. Names include Priya,
  Siobhan, Marcus, Darnell and Mateo.
- **Every typed form parses** with `quickParse(typed, ctx)` (81/81 non-null), using the
  brief's ctx: now = 2026-12-17 15:40; lists Groceries, Errands, Deadlines, Morning (daily);
  timers Productivity Timer, Study, Work.
- **`heardClean` agrees with the references.** `quickParse(heardClean(spoken), ctx)`, using
  the real `js/assistheard.js`, equals `quickParse(typed, ctx)` for all 81. So a model that
  writes exactly the spoken words scores 100%. The stand-in in `common.mjs` passes the same
  81 checks.
- **Scoring dry run** (stand-in transcripts, not a model): each reference was capitalized and
  given a full stop, the way Whisper writes. That gave 0.0% WER but 92.6% strict command
  accuracy on those clips. Every miss was a capital the model's sentence case puts in a
  task name: "Cardio takes thirty minutes." → task `"Cardio"`, not `"cardio"`. This is with
  the real `heardClean`, which keeps the capital: 6 of the 81 commands (the estimates and
  "laundry is done") are affected. So `score.mjs` also reports accuracy ignoring case, and
  accuracy without the cleaner (66.7% in this dry run, mostly the number words). The
  capital is worth a look in `heardClean` or the task matcher whatever model is chosen,
  since sentence-case models such as Whisper will always produce it.

## How to run it (where Hugging Face downloads work)

In a scratch folder outside the repo:

```sh
npm i @huggingface/transformers@4.3.2
cp <repo>/tests/voice-eval/{common.mjs,transcribe.mjs,score.mjs} .
python3.12 -m venv venv && venv/bin/pip install kokoro soundfile scipy numpy datasets   # apt-get install -y espeak-ng
venv/bin/python <repo>/tests/voice-eval/make_clips.py <repo>/tests/voice-eval/commands.json clips   # 729 TTS clips + 25 LibriSpeech
export FOCUS_ROOT=<repo>   # plus NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=… behind a proxy
for k in moonshine-base-wasm moonshine-base-webgpu moonshine-tiny whisper-tiny.en whisper-base.en \
         whisper-base.en-q4 whisper-small.en whisper-small.en-q8 distil-small.en parakeet-ctc-0.6b; do
  node transcribe.mjs $k clips tr; done
node transcribe.mjs <best> clips tr --no-level   # level raise off, for the best two
node score.mjs clips tr out                      # out/results.json, out/summary.json, a table on stdout
```

- `make_clips.py` uses Kokoro voices af_heart (US F), am_michael (US M), bf_emma (UK F) and
  bm_george (UK M). Each command is spoken by 3 of the 4 (the one left out rotates), resampled
  24 → 16 kHz, with 0.25 s of lead-in. The conditions are clean; noisy (brown-ish noise plus
  white noise at 15 dB SNR against the speech RMS); and quiet (scaled to −30 dBFS peak).
- `transcribe.mjs` copies the app: it pads 0.3 s (to at least 1 s), applies `voiceLevel`
  unless `--no-level`, and passes `max_new_tokens = max(16, ceil(secs·8)+8)` to seq2seq
  models (none for CTC). It warms up on 1 s of silence, then records each config's
  downloaded bytes (one cache directory per config), load time and seconds per clip on CPU
  (onnxruntime-node).
- The quiet clips peak at −30 dBFS (0.032). The raise's 20× cap lifts them only to about
  0.63 peak, not 0.9. With `--no-level` they go to the model at 0.032. The two runs show
  what the raise is worth.

## Recommendation

None from measurement: nothing was measured. Choosing a model now would mean guessing, and
the brief asks for no guessing. The next step is to run the commands above in an
environment whose network allows Hugging Face's download hosts (`us.aws.cdn.hf.co`, and
`cas-server.xethub.hf.co` for Python).
