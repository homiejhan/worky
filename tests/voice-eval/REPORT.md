# Voice input: speech-to-text model eval

**Status: measured** (2026-12-18), on CPU only: onnxruntime-node through Transformers.js 4.3.2,
4 cores, no GPU. Speeds are this machine's, not a phone's or a browser's; a browser with
WebGPU will be faster for the larger models, and a phone slower. Every number below comes
from `summary.json` / `results.json` in this folder (produced by `score.mjs`) or from the
small analysis noted beside it. Nothing is estimated.

## Short answer

- **Fast (phone): keep Moonshine base** (`onnx-community/moonshine-base-ONNX`). It is the
  quickest model that is still usable (0.14–0.22 s per clip here, 127–157 MB) and scores level
  with whisper-base on the commands (80.9–81.6% ignoring case vs 80.8–81.1%) at 3–5× the
  speed. Moonshine tiny is smaller but drops short commands entirely (60 empty transcripts
  of 729: "undo", "I'm up", "I did my stretch").
- **Accurate (computer): keep whisper-small.en.** It is clearly the most accurate: 3.5% WER
  vs 5.6% for Moonshine base, and 87.1% command accuracy ignoring case vs 80.9%. Its biggest
  gains are task names (93% vs 75% of add-task commands right). Of the two dtypes the app
  uses, the **WASM one (encoder q8, decoder q8) is as accurate as the WebGPU one (fp32/q4)
  and is 252 MB instead of 589 MB**. Consider q8/q8 on WebGPU too (not measured on a GPU
  here: check its speed in a browser first).
- **The biggest remaining errors are in the app's text handling, not the models.** For
  whisper-small.en, 101 of its 169 wrong commands had the right words: 75 differ only by a
  capital (Whisper writes "Cardio takes 30 minutes.", "Add Return Library Books to errands"),
  and 26 more are times written "4.30", which `heardClean` does not read as 4:30. Fixing
  "9.15"→"9:15" alone takes whisper-small.en from 76.8% to 78.9% strict, and to 90.4%
  ignoring case (analysis below). **Done since:** with the fixes in the app, Accurate does
  95.7% of these commands right and Fast 90.1% (see "After the cleaner fixes" below).

## A second, independent run agrees

Another session ran this harness at the same time on its own clips (Kokoro through
`kokoro-js`, q8, instead of Python Kokoro), and pushed first: `REPORT-kokoro-js.md`,
`results-kokoro-js.json`, `make_clips.mjs`, `librispeech_clips.py`. Its numbers differ a little
(different TTS build and noise), but its conclusions match this one: keep Moonshine base for
the phone, whisper-small.en with q8/q8 for the computer, and fix the dot times and capitals in
the cleaner first. It did not measure the app's WebGPU Accurate dtype (fp32/q4), which is
measured here. It also fixed Parakeet's decoding (below).

## After the cleaner fixes: this run held out

The text-handling fixes are now in `js/assistheard.js` and `js/assistparse.js`. The list is
in `REPORT-kokoro-js.md`, under "After the cleaner fixes". They were written from the other
run's transcripts (`results-kokoro-js.json`) and never from this one's. That makes this run a
held-out check: other recordings of the same 81 commands. `rescore.mjs` re-scored this run's
saved transcripts with them (no model re-run):

| Model config | Strict, before → after | Case ignored, before → after | As the app, before → after |
|---|---|---|---|
| **whisper-small.en-app-wasm (Accurate on the processor, q8/q8)** | 76.8% → 89.8% | 87.1% → 94.8% | 89.3% → 95.7% |
| **whisper-small.en-app-webgpu (Accurate on the graphics chip, fp32/q4)** | 76.0% → 89.7% | 86.6% → 94.9% | 88.3% → 95.6% |
| **moonshine-base-wasm (Fast on the processor)** | 72.6% → 87.8% | 80.9% → 89.3% | 82.6% → 90.1% |
| **moonshine-base-webgpu (Fast on the graphics chip)** | 73.3% → 88.6% | 81.6% → 90.0% | 83.3% → 90.7% |
| whisper-base.en-q4 | 75.0% → 86.6% | 81.1% → 90.8% | 83.0% → 91.5% |
| whisper-base.en | 73.4% → 84.8% | 80.8% → 90.4% | 82.6% → 90.9% |
| whisper-tiny.en | 67.5% → 80.7% | 80.1% → 87.9% | 82.0% → 89.0% |
| moonshine-tiny | 65.2% → 78.9% | 73.1% → 80.2% | 74.6% → 81.1% |
| whisper-small.en (363 clips) | 73.6% → 88.2% | 84.6% → 93.4% | 86.8% → 93.9% |
| distil-small.en (363 clips) | 65.6% → 78.2% | 75.5% → 84.8% | 79.3% → 87.1% |

**As the app** ignores letter case. It also counts a task name the app would still find the
task with, using `bestMatch` the way `js/assistdo.js` does. The "before" columns match "All
configs" below (76.8% and 87.1% for Accurate on the processor), which checks the re-scorer.
No clip went from right to wrong on any of the three counts. Clips that went from wrong to
right: 880 strict, 555 with case ignored, 484 as the app.

On the app's four configs, wrong commands fell from 10.7–17.4% to 4.3–9.9%. For Accurate that
is from about 1 in 9 to 1 in 23, and for Fast from about 1 in 6 to 1 in 10.

The gain held on audio the rules were never tuned on:

| | Run the fixes were written from | This run (held out) |
|---|---|---|
| Accurate | 96.0% | 95.7% |
| Fast | 91.9% | 90.1% |

Two rules came after this check: "all-timers", and a comma after "Add" (items 4 and 5
under "Fixes in the app's code"). They moved Fast on the processor from 90.0% to 90.1% and
changed nothing else in the app's configs.

What's left on Accurate is mostly real mishearings:

- names: Darnell as "Donnell" or "John M", Marcus as "Markus", Priya as "PREA";
- "Fred" or "Frank" for Friday;
- "Stand up" for "Standup" (the event is still made, at the right time);
- "Polar's work", "Help with".

Moonshine adds:

- "male the package" (9 of 9);
- "Saturn" or "site" for Saturday;
- "Cole with Priya";
- "I'm out" for "I'm up".

What the app does now:

- **Defaults:** a computer starts with Accurate, a phone with Fast. A device that has already
  downloaded one keeps it until you choose the other.
- **The Accurate dtypes are unchanged.** q8/q8 is 252 MB against 589 MB and scored the same
  here. But Transformers.js uses q8 by default on the processor and fp32 on WebGPU, and its
  WebGPU Whisper demo uses fp32/q4. On a graphics chip, q8 could be slower, so measure it in
  a browser before switching. Settings shows Accurate as "up to 0.6 GB".
- **A test holds the gain:** section 2c of `tests/test_assistant.js` re-scores both runs. On
  this run it fails below 95% for Accurate and 89.5% for Fast, so a later change can't
  quietly undo the gain.

## What was run

- **Clips** (`make_clips.py`): the 81 commands in `commands.json`, each spoken by 3 of the 4
  Kokoro-82M voices (af_heart US F, am_michael US M, bf_emma UK F, bm_george UK M), in three
  conditions: clean; noisy (15 dB SNR); quiet (−30 dBFS peak). That is 729 command clips.
  Plus 25 real LibriSpeech recordings (`hf-internal-testing/librispeech_asr_dummy`), scored for
  WER only. Kokoro ran under Python 3.12.13 (uv); `pip install kokoro` pulled in
  `spacy-curated-transformers`, which breaks on the current torch (`torch.jit.script`
  missing), so it was uninstalled; Kokoro does not need it. LibriSpeech needed `torchcodec`
  for `datasets`' decoder, so `make_clips.py` now reads the raw bytes with soundfile.
- **Transcription** (`transcribe.mjs`): as `js/assistvoice.js`: 0.3 s of quiet after (at least
  1 s), `voiceLevel` (unless `--no-level`), a warm-up on 1 s of silence, then the pipeline with
  the app's `max_new_tokens` rule for that model. The two Accurate configs
  (`whisper-small.en-app-webgpu`: encoder fp32 / decoder q4; `whisper-small.en-app-wasm`:
  q8 / q8) use the Accurate rule `min(96, max(24, ceil(secs·6)+12))`; every other config uses
  the Fast rule `max(16, ceil(secs·8)+8)`. Each model was downloaded first (`--prefetch`), so
  **load time is from the disk cache** (including the warm-up run), not the download.
- **Scoring** (`score.mjs`): WER on normalized words (case, punctuation, number words vs
  digits, "a.m."/"am", "to-morrow"/"tomorrow" all treated as equal). A command is right when
  `quickParse(heardClean(transcript), ctx)` gives exactly the same actions as
  `quickParse(typed form, ctx)`. "Ignoring case" compares the two lowercased. "Without
  heardClean" parses the raw transcript. `heardClean` is the real `js/assistheard.js`.

### Subsets (time)

Each full run is 754 clips. The app's two models were run in full in all their configs. Four
slower or less likely configs were run on **2 of the 4 voices (af_heart, bm_george: 363
command clips + the 25 LibriSpeech)**, marked *2 voices* below; a table further down compares
every config on those same 363 clips.

- `distil-small.en`, `parakeet-ctc-0.6b`, `whisper-small.en` (fp32 / q8): 2 voices.
- `whisper-small.en-q8` (q8 / q8 with the Fast token rule) was **not run**: it is the same
  model and dtype as the app's Accurate WASM config, which was run in full; only the token
  cap differs (the Fast rule instead of the Accurate one).
- `--no-level`: Moonshine base (WASM) in full; whisper-small.en Accurate WASM on 2 voices.
- `whisper-small.en` (fp32 / q8) shared the CPU with another run for its first ~60 clips (my
  scheduling mistake), so its 2.08 s per clip overall is inflated; its last 328 clips, run
  alone, averaged **1.74 s**.

## Results

### All configs (command clips; LibriSpeech WER in the last column)

| Run | Clips | Download (MB) | Load (s) | WER | Command right | … ignoring case | … without heardClean | s / clip (CPU) | LibriSpeech WER |
|---|---|---|---|---|---|---|---|---|---|
| **moonshine-base-wasm** (app Fast, WASM) | 729 | 127 | 1.2 | 5.6% | 72.6% | 80.9% | 69.4% | 0.22 | 8.2% |
| moonshine-base-wasm, no level raise | 729 | 127 | 1.1 | 5.6% | 72.2% | 80.5% | 68.6% | 0.22 | 8.2% |
| **moonshine-base-webgpu** (app Fast, WebGPU dtype) | 729 | 157 | 1.3 | 5.6% | 73.3% | 81.6% | 69.4% | 0.14 | 8.4% |
| moonshine-tiny | 729 | 55 | 0.8 | 10.3% | 65.2% | 73.1% | 59.3% | 0.14 | 10.0% |
| whisper-tiny.en | 729 | 66 | 1.5 | 8.0% | 67.5% | 80.1% | 66.4% | 0.51 | 8.6% |
| whisper-base.en | 729 | 139 | 1.6 | 6.2% | 73.4% | 80.8% | 71.6% | 0.72 | 9.4% |
| whisper-base.en-q4 | 729 | 209 | 2.1 | 6.2% | 75.0% | 81.1% | 73.4% | 0.59 | 8.6% |
| **whisper-small.en-app-wasm** (app Accurate, WASM: q8/q8) | 729 | 252 | 3.2 | 3.5% | **76.8%** | **87.1%** | 72.6% | 1.40 | **5.4%** |
| whisper-small.en-app-wasm, no level raise *(2 voices)* | 363 | 252 | 3.1 | 3.9% | 73.3% | 83.7% | 68.3% | 1.57 | 5.6% |
| **whisper-small.en-app-webgpu** (app Accurate, WebGPU dtype: fp32/q4) | 729 | 589 | 4.3 | 3.5% | 76.0% | 86.6% | 73.1% | 1.47 | 6.2% |
| whisper-small.en (fp32/q8) *(2 voices)* | 363 | 512 | 4.7 | 3.9% | 73.6% | 84.6% | 69.7% | 2.08 (1.74 alone) | 6.4% |
| distil-small.en *(2 voices)* | 363 | 435 | 2.8 | 7.2% | 65.6% | 75.5% | 60.6% | 1.50 | 6.8% |
| parakeet-ctc-0.6b *(2 voices; see below)* | 363 | 613 | 2.2 | 31.3% | 34.7% | 35.0% | 27.5% | 0.27 | 14.4% |

Download = the bytes in that config's cache directory (ONNX files plus config/tokenizer).

### The same 363 clips for every config (voices af_heart and bm_george)

| Run | WER | Command right | … ignoring case |
|---|---|---|---|
| moonshine-base-wasm | 6.4% | 71.1% | 79.9% |
| moonshine-base-wasm, no level raise | 6.6% | 70.2% | 79.1% |
| moonshine-base-webgpu | 6.6% | 71.3% | 79.9% |
| moonshine-tiny | 10.4% | 63.6% | 72.7% |
| whisper-tiny.en | 8.2% | 65.8% | 79.1% |
| whisper-base.en | 6.6% | 69.7% | 78.8% |
| whisper-base.en-q4 | 6.4% | 71.1% | 79.1% |
| whisper-small.en-app-wasm | 3.7% | 73.8% | 85.7% |
| whisper-small.en-app-wasm, no level raise | 3.9% | 73.3% | 83.7% |
| whisper-small.en-app-webgpu | 3.7% | 73.8% | 84.8% |
| whisper-small.en (fp32/q8) | 3.9% | 73.6% | 84.6% |
| distil-small.en | 7.2% | 65.6% | 75.5% |
| parakeet-ctc-0.6b | 31.3% | 34.7% | 35.0% |

### Per condition (command right / WER)

| Run | clean | noisy 15 dB | quiet −30 dBFS |
|---|---|---|---|
| moonshine-base-wasm | 72.4% / 5.3% | 72.8% / 6.2% | 72.4% / 5.2% |
| moonshine-base-wasm, no level raise | 72.0% / 5.2% | 72.4% / 6.3% | 72.0% / 5.4% |
| moonshine-base-webgpu | 72.8% / 5.5% | 73.3% / 6.0% | 73.7% / 5.3% |
| moonshine-tiny | 64.2% / 11.4% | 66.7% / 8.5% | 64.6% / 11.1% |
| whisper-tiny.en | 66.7% / 7.5% | 70.0% / 8.3% | 65.8% / 8.2% |
| whisper-base.en | 74.1% / 5.7% | 72.8% / 6.9% | 73.3% / 6.0% |
| whisper-base.en-q4 | 75.7% / 6.0% | 74.1% / 6.4% | 75.3% / 6.2% |
| whisper-small.en-app-wasm | 77.0% / 3.4% | 77.0% / 3.8% | 76.5% / 3.4% |
| whisper-small.en-app-wasm, no level raise *(2 voices)* | 71.9% / 3.8% | 72.7% / 4.5% | 75.2% / 3.4% |
| whisper-small.en-app-webgpu | 76.1% / 3.4% | 76.5% / 3.7% | 75.3% / 3.5% |
| whisper-small.en *(2 voices)* | 72.7% / 3.8% | 75.2% / 4.3% | 72.7% / 3.6% |
| distil-small.en *(2 voices)* | 66.9% / 7.0% | 64.5% / 7.2% | 65.3% / 7.5% |
| parakeet-ctc-0.6b *(2 voices)* | 34.7% / 31.3% | 32.2% / 32.0% | 37.2% / 30.5% |

The 15 dB noise and the −30 dBFS level barely move any model. The noise is synthetic and the
quiet clips are TTS scaled down digitally, with no mic hiss, so this is a mild test of both.

### By kind of command (ignoring case; number of distinct commands in brackets)

| Run | add task (19) | two-part (3) | event (15) | spend (8) | timer (10) | estimate (5) | ask (6) | check (7) | remove (2) | undo (1) | help (1) | open (2) | I'm up (1) | time list (1) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| moonshine-base-wasm | 75% | 100% | 65% | 99% | 90% | 98% | 78% | 75% | 100% | 100% | 33% | 100% | 67% | 89% |
| moonshine-base-webgpu | 75% | 100% | 70% | 99% | 90% | 98% | 78% | 73% | 100% | 100% | 33% | 100% | 67% | 89% |
| moonshine-tiny | 71% | 100% | 61% | 96% | 79% | 98% | 76% | 46% | 100% | 0% | 22% | 94% | 22% | 100% |
| whisper-tiny.en | 73% | 96% | 56% | 100% | 92% | 91% | 89% | 79% | 100% | 78% | 33% | 100% | 100% | 100% |
| whisper-base.en | 77% | 100% | 52% | 99% | 93% | 100% | 89% | 73% | 100% | 100% | 33% | 100% | 100% | 100% |
| whisper-base.en-q4 | 78% | 100% | 53% | 99% | 92% | 100% | 89% | 71% | 100% | 100% | 33% | 100% | 100% | 100% |
| whisper-small.en-app-wasm | 93% | 100% | 68% | 100% | 89% | 100% | 93% | 70% | 100% | 100% | 33% | 100% | 100% | 100% |
| whisper-small.en-app-webgpu | 92% | 100% | 64% | 100% | 89% | 100% | 93% | 75% | 100% | 100% | 33% | 100% | 100% | 100% |
| whisper-small.en *(2 v.)* | 88% | 100% | 68% | 100% | 84% | 100% | 88% | 67% | 100% | 100% | 0% | 100% | 100% | 100% |
| distil-small.en *(2 v.)* | 73% | 100% | 41% | 100% | 96% | 79% | 88% | 64% | 100% | 100% | 0% | 100% | 100% | 100% |

**Money is solved**: every model but Parakeet gets 96–100% of the spending commands
("one hundred twenty dollars" included). Timers, estimates and two-part commands are also
fine. **Events and check-offs are the weak spots** for nearly every model (41–79%), mostly from
names and the time format, below.

### Where the wrong commands come from

Each wrong command (strict) sorted into: only a capital differs; the words were right
(normalized) but the parse was still wrong; or a word was misheard.

| Run | Clips | Right | Capital only | Words right, parse wrong | Misheard (of which empty) |
|---|---|---|---|---|---|
| moonshine-base-wasm | 729 | 529 | 61 | 9 | 130 (1) |
| moonshine-base-webgpu | 729 | 534 | 61 | 9 | 125 (1) |
| moonshine-tiny | 729 | 475 | 58 | 3 | 193 (60) |
| whisper-tiny.en | 729 | 492 | 92 | 6 | 139 (0) |
| whisper-base.en | 729 | 535 | 54 | 21 | 119 (0) |
| whisper-base.en-q4 | 729 | 547 | 44 | 17 | 121 (0) |
| whisper-small.en-app-wasm | 729 | 560 | 75 | 26 | **68** (0) |
| whisper-small.en-app-webgpu | 729 | 554 | 77 | 24 | 74 (0) |
| whisper-small.en *(2 v.)* | 363 | 267 | 40 | 15 | 41 (0) |
| distil-small.en *(2 v.)* | 363 | 238 | 36 | 9 | 80 (0) |
| parakeet-ctc-0.6b *(2 v.)* | 363 | 126 | 1 | 0 | 236 (48) |

whisper-small.en mishears about half as many commands as Moonshine base (68 vs 130).

## The most common mistakes (reference → transcript, times seen)

Capital-only misses are left out here (they are covered in the next section).

**Moonshine base (WASM, app Fast)**: names, and a few sound-alikes.
- names: "lunch with Darnell" → "Lunch with Donel" (2), "birthday card for Darnell" → "…for donel" (2);
  "coffee with Siobhan" → "chavan", "chivon", "chavon" (2 each); "text Marcus" → "text markers" (2);
  "check off call Priya" → "call prayer" (2), "cold prayer"; "pick up Mateo" → "Matteo" (3)
- task words: "add mail the package" → "Add male the package" (7); "add buy a birthday card" → "Add by a…" (6);
  "add pick up dry cleaning" → "Add pickup dry cleaning" (9); "gym tomorrow at six a.m." → "Jim tomorrow at 6 am." (7);
  "piano lesson" → "Piano lessened" (4); "schedule oil change" → "Shedual oil change" (4); "haircut" → "Hecut"
- list/day words: "add cardio to day by day" → "Add cardio today by day." (7); "on saturday" → "on Saturn." (3);
  "calendar friday" → "calendar, Fred?" (4)
- timers: "start study" → "Start studying" (3); "pause work" → "Poor's work." (2); "start the work timer" → "…work time-o" (2)
- others: "standup" → "Stand up" (9); "mark cardio as done" → "Mark cardio is done." (6); "help" → "Helby", "Help her."; "I'm up" → "I'm Ab's."
- numbers, times and money: heard right. Moonshine writes "9:15", "3:30", "$6".

**whisper-small.en (app Accurate, WASM)**: far fewer, mostly names and very short commands.
- names: "Darnell" → "Donnell" (5), "John M"; "Marcus" → "Markus" (2); "call Priya" → "Callpria" (2),
  "CoolPria" (2), "cool Priya", "Cold Prayer", "PREA" (2)
- "standup" → "Stand up" (9); "pick up dry cleaning" → "pickup" (3); "gym" → "Jim" (4)
- timers: "start study" → "Start studying." (3); "start the work timer" → "Start the work time-o." (3), "…time here.";
  "stop all timers" → "Stop Alzheimer's.", "Stop old-timers!"; "pause work" → "Polar's work"
- "mark cardio as done" → "Mark cardio is done." / "Mark Cardio has done." / "Marc Cardio is done." (9 in all)
- "calendar friday" → "calendar, Fred?" (2), "Frank?", "frame?"; "help" → "Help it." (3), "Help with" (2), "Help me."
- numbers and times: right words, wrong format: "at three thirty" → "at 3.30." (8), "nine fifteen" → "9.15." (9),
  "four thirty" → "4.30" (9), once "330". Money: all right.

**whisper-base.en / whisper-tiny.en**: the same as small plus more names ("Don L.", "Chivon", "Chavon")
and "Doctor" → "Dr." (7). whisper-tiny writes "330" and "915" with no separator (9 each), which no cleaner
can safely read as a time. **Moonshine tiny** returns nothing at all for 60 clips, mostly the
one- and two-word commands ("undo" 0%, "I'm up" 22%, "help" 22%).

**distil-small.en**: "add cardio to day by day" → "Add cardio today by day." (6), "Meale prep" (5),
"Hair cut", "Dentists", "Donnell", "430".

## Parakeet CTC 0.6B: loads, but the decoding is broken

`onnx-community/parakeet-ctc-0.6b-ONNX` (q8) downloaded and loaded (613 MB, 2.2 s), but
Transformers.js 4.3.2 logs `Unknown tokenizer class "ParakeetTokenizer", attempting to
construct from base class` and the output repeats pieces of words: "add milkk to groceries",
"add e eggs and breadad to groroceries", "yogoga tomorrow", "tomorrrow"; 48 of 363 transcripts
were empty. So its 31% WER measures this library's tokenizer fallback, not the model. It is
not usable in the app with this library version. No model failed to load.

The other run (`REPORT-kokoro-js.md`) found the cause: the pipeline passes the per-frame
argmax to the tokenizer without merging repeated frames. With a greedy CTC decode added
(`parakeet-ctc-0.6b-ctcfix` in `transcribe.mjs`, from that run; not run on these clips) it
measured 17.7% WER and about 68% command accuracy on its clips, still well behind Moonshine
base and Whisper there, and a 613 MB download.

## What heardClean and the level raise are worth

- **heardClean**: +3.2 points for Moonshine base (69.4% → 72.6%) and +4.2 for whisper-small.en
  Accurate WASM (72.6% → 76.8%), mostly number words and "a.m.". Moonshine already writes
  digits and colons, so it gains less.
- **Level raise** (`voiceLevel`): within a few clips either way. Moonshine base: 72.6% with,
  72.2% without (729 clips; quiet 72.4% vs 72.0%). whisper-small.en, same 363 clips: 73.8%
  with, 73.3% without strict (85.7% vs 83.7% ignoring case); on the quiet clips it was 72.7%
  with vs 75.2% without (88 vs 91 of 121). Both models handle a clean signal at −30 dBFS on
  their own (they normalize the features), so this test cannot show the raise helping. A real
  quiet microphone (with its own noise floor) may behave differently.

## Fixes in the app's code: the words were right, the action was wrong

These transcripts (from all models; `summary.json` → `heardRightParsedWrong` has the full
list with the expected and produced actions) had every word right, but `heardClean` +
`quickParse` still made the wrong action:

1. **Times with a dot** (Whisper's habit): "Call with Priya at 4.30.", "Remind me to pick up
   Mateo at 3.30.", "Dinner with Mom Sunday at 6.30.", "Stand up tomorrow at 9.15." → title
   "Call with Priya.30", start 16:00 instead of 16:30. `heardClean` should read `H.MM` as
   `H:MM` (when H ≤ 12 and MM < 60, and not money). Measured on these transcripts, with just
   that change in front of `heardClean`: whisper-small.en Accurate WASM 76.8% → **78.9%**
   strict, 87.1% → **90.4%** ignoring case; WebGPU 76.0% → 78.1% / 89.8%; whisper-base.en
   73.4% → 75.2%.
2. **Capitals in task names and titles**: "Cardio takes 30 minutes." → task "Cardio",
   "Laundry is done." → "Laundry", "Add Return Library Books to errands." → task "Return Library
   Books", "Piano Lesson Tomorrow from 4 to 5" → title "Piano Lesson", "Check off Call Priya."
   → "Call Priya". This is the gap between "command right" and "ignoring case": 61 commands
   for Moonshine base, 75 for whisper-small.en. Check whether the task matcher (estimate,
   check-off, uncheck) already ignores case. For new task and event titles the transcript
   cannot say which capitals were meant, so consider lowercasing the sentence-start capital
   and Title Case runs that Whisper adds (but not names like "Priya").
3. **"to-morrow" / "to-day"** (Moonshine's spelling): "Remind me to call Priya to-morrow",
   "What's on my calendar to-morrow?", "What's left to-day" → no date. Joining these in
   `heardClean` takes Moonshine base from 72.6% to 73.7% (WebGPU dtype 73.3% → 74.3%).
4. **"Stop all-timers"** (hyphen) → no action (in several Whisper runs). Treat
   "all-timers" as "all timers".
5. **A comma after "Add"**: "Add, submit the grant report to deadlines." and "Add, return,
   library books to errands." → no action. Commas inside a command could be dropped before
   parsing.
6. **"Add pick-up dry cleaning to errands."** → task "pick-up dry cleaning" (3); and many
   misheard-looking ones are near misses the parser could accept: "Mark cardio is done."
   (Moonshine base 6, whisper-small.en 9 in its variants), "Start studying" for the Study timer, "Stand up" for "standup".

## Recommendation

**Fast (phone): Moonshine base, as now.** Among the small models it has the best balance:
5.6% WER and 80.9–81.6% of commands right ignoring case, at 0.14–0.22 s per clip on this
CPU and a 127 MB (WASM dtype) or 157 MB (WebGPU dtype) download. whisper-base.en matches its
command accuracy (80.8–81.1%) but is 3–5× slower here (0.59–0.72 s), worse on LibriSpeech
(8.6–9.4% vs 8.2%) and bigger with q4; whisper-tiny.en is 2–4× slower and less accurate
(8.0% WER); Moonshine tiny drops short commands. Keep both of its dtypes; the WebGPU dtype
(q4 decoder) was slightly *faster* on this CPU (0.14 vs 0.22 s) with the same accuracy, so
it could also serve WASM if 30 MB more download is fine.

**Accurate (computer): whisper-small.en, as now, but consider q8/q8 everywhere.** It is the
most accurate model by a clear margin (3.5% WER; 87.1% ignoring case; 93% of new tasks right
vs 75% for Moonshine; best on LibriSpeech at 5.4%). Its two dtypes scored the same (76.8% vs
76.0% strict, 3.5% WER both), but the WASM one (encoder q8) is **252 MB vs 589 MB** and was
faster on CPU (1.40 vs 1.47 s per clip). The fp32 encoder only matters if q8 is slow on
WebGPU, which this CPU-only run cannot show: try q8/q8 on WebGPU in a browser before
switching. distil-small.en is worse (7.2% WER, 65.6%) and not faster here; whisper-base.en
is not more accurate than Moonshine base on these commands.

**And fix the text handling** (time with a dot, capitals, "to-morrow"): for whisper-small.en
that is worth more than any model change measured here (76.8% → 90.4% if the matcher
ignores case and dot times are read). Done since: see "After the cleaner fixes".

## How to run it

In a scratch folder outside the repo:

```sh
npm i @huggingface/transformers@4.3.2
cp <repo>/tests/voice-eval/{common.mjs,transcribe.mjs,score.mjs} .
uv venv -p 3.12 venv && VIRTUAL_ENV=$PWD/venv uv pip install kokoro soundfile scipy numpy datasets
VIRTUAL_ENV=$PWD/venv uv pip uninstall spacy-curated-transformers curated-transformers curated-tokenizers   # break on current torch
venv/bin/python <repo>/tests/voice-eval/make_clips.py <repo>/tests/voice-eval/commands.json clips   # 729 TTS clips + 25 LibriSpeech
export FOCUS_ROOT=<repo>   # plus NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=… behind a proxy
for k in moonshine-base-wasm moonshine-base-webgpu moonshine-tiny whisper-tiny.en whisper-base.en whisper-base.en-q4 \
         whisper-small.en-app-wasm whisper-small.en-app-webgpu; do
  node transcribe.mjs $k clips tr --prefetch; node transcribe.mjs $k clips tr; done
for k in whisper-small.en distil-small.en parakeet-ctc-0.6b; do node transcribe.mjs $k clips tr --voices=af_heart,bm_george; done
node transcribe.mjs moonshine-base-wasm clips tr --no-level
node transcribe.mjs whisper-small.en-app-wasm clips tr --no-level --voices=af_heart,bm_george
node score.mjs clips tr out      # out/results.json, out/summary.json, a table on stdout
```

Run one model at a time: the timings assume the CPU is not shared.

## Files

- `results.json`: one line per clip: id, voice, condition, reference, typed form, and per run
  `[transcript, heardClean(transcript), command right 1/0 (null for LibriSpeech), seconds]`.
- `summary.json`: per run: dtype, files and bytes, load time, per-condition and per-voice
  WER and accuracy, the 40 most common mistakes; plus `heardRightParsedWrong`.
- `commands.json`, `common.mjs`, `make_clips.py`, `transcribe.mjs`, `score.mjs`: the harness.
  `score.mjs` also writes `cmdAccWithFixes` (dot times read as H:MM, case ignored), from the
  other run.
- `REPORT-kokoro-js.md`, `results-kokoro-js.json`, `make_clips.mjs`, `librispeech_clips.py`: the
  other run (kokoro-js clips).
- `rescore.mjs`: re-scores either run's saved transcripts with the app's cleaner and quick
  commands as they are now (`node tests/voice-eval/rescore.mjs [results-kokoro-js.json] [model]`),
  in a second, with no model run. Use it after changing `js/assistheard.js` or
  `js/assistparse.js`.
