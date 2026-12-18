# Voice input: speech-to-text model eval (run 2: kokoro-js clips)

*A second session ran the same harness at the same time with clips from `kokoro-js` (this
page, kept as it landed in 0965ec4/bfa9b6f). Its per-clip results are `results-kokoro-js.json`.
The main report, with clips from Python Kokoro and the app's two Accurate dtypes, is
`REPORT.md`.*

Measured on 2026-12-18 in a cloud container (4 CPU cores, Node 22.23.5, Transformers.js
4.3.2 on onnxruntime-node, CPU). Every number below came from the scripts in this folder.
Per-clip transcripts and timings are in `results-kokoro-js.json`.

## Recommendation

- **Computer: switch to `onnx-community/whisper-small.en` with dtype
  `{ encoder_model: 'q8', decoder_model_merged: 'q8' }` (252 MB).** It had the lowest error
  rate on every condition: 3.4–4.3% WER on commands against 5.9–6.9% for the current
  moonshine-base, and 5.4% against 8.2% on real LibriSpeech speech. It also got the most
  names right (Siobhan 17/18 against 9/18; "day by day" 9/9 against 2/9). With the two
  small cleaner fixes below, it read 89.7% of commands correctly against 82.4% for
  moonshine-base. That is about 40% fewer wrong commands. The cost is speed: 1.20 s per
  command clip on this CPU against 0.17 s (about 7× slower), and a 252 MB download against
  127 MB. Its q8 encoder scored the same as the fp32 encoder (512 MB), so the full-size
  file isn't worth twice the download.
- **Phone: keep `onnx-community/moonshine-base-ONNX`.** Use the current WASM dtype
  `{ encoder_model: 'fp32', decoder_model_merged: 'q8' }`, 127 MB. No smaller or faster
  model beat it: moonshine-tiny and whisper-tiny.en had higher WER. whisper-base.en matched
  it (6.0–6.4% WER against 5.9–6.5%) but ran 2.8–3.4× slower. whisper-small.en would mean
  several seconds per command on a phone's WASM, which I did not measure.
  whisper-tiny.en is the one to try if names matter more than speed. It got more names
  right than moonshine-base (Siobhan 13/18 against 9/18; Priya 24/27 against 17/27), but
  its WER is higher and it ran 2.3× slower here.
- **Whatever the model, fix the cleaner first.** The same few cleaner/parser gaps cost every
  model about 8–15 points of command accuracy (see "Why command accuracy tops out at ~76%").
  Fixing them helps more than any model switch except whisper-small. (Done: see "After the
  cleaner fixes" below.)

**The app's new "Accurate" option** (b696152, which landed while this ran) uses
whisper-small.en. Its WASM dtype `{ encoder_model: 'q8', decoder_model_merged: 'q8' }` is
exactly the config measured here. Its WebGPU dtype `{ encoder_model: 'fp32',
decoder_model_merged: 'q4' }` (about 0.6 GB) was **not** measured. The fp32 encoder scored
the same as q8 on CPU (3.4% against 3.6% clean WER). On whisper-base, the q4 decoder was
about the same as q8 (6.3% against 6.1% WER on commands). So the WebGPU config is likely
similar, but that is an inference, not a measurement. Its "Fast" option is the moonshine-base
row.

This CPU is not a phone or a browser. Speeds are relative, for comparing models with each
other, not what a user will see. WebGPU was not tested, because Node has none here. The
voices are TTS, not people (see "Limits").

## After the cleaner fixes

*This run is the one the fixes were written from. `REPORT.md` re-scores the other run, which
was held out.*

The fixes the section "Why command accuracy tops out at ~76%" asks for are now in
`js/assistheard.js` and `js/assistparse.js`. `rescore.mjs results-kokoro-js.json` re-scored
the same saved transcripts with them (no model re-run). Wrong commands fell by two thirds on Accurate
(11.9% → 4.0%) and by half on Fast (15.9% → 8.1%):

| Model config | Strict, before → after | Case ignored, before → after | As the app, before → after |
|---|---|---|---|
| **whisper-small.en, q8 encoder (Accurate on the processor)** | 75.6% → 89.8% | 86.7% → 95.6% | 88.1% → 96.0% |
| whisper-small.en, fp32 encoder | 75.9% → 90.4% | 86.6% → 95.7% | 87.7% → 95.9% |
| whisper-tiny.en | 69.7% → 83.8% | 83.0% → 91.9% | 84.8% → 92.9% |
| **moonshine-base (Fast on the processor)** | 73.4% → 89.3% | 82.4% → 91.5% | 84.1% → 91.9% |
| moonshine-base, WebGPU dtype | 72.7% → 88.3% | 81.8% → 90.5% | 83.4% → 90.9% |
| whisper-base.en, q4 decoder | 75.0% → 86.7% | 81.3% → 90.9% | 83.0% → 91.4% |
| whisper-base.en | 72.6% → 85.2% | 81.1% → 91.2% | 82.6% → 91.6% |
| distil-small.en | 70.2% → 82.2% | 79.8% → 87.9% | 82.7% → 89.6% |
| moonshine-tiny | 66.7% → 80.5% | 74.6% → 81.9% | 76.8% → 83.1% |
| parakeet-ctc-0.6b, CTC decode fixed | 67.9% → 69.8% | 69.8% → 72.0% | 71.3% → 72.8% |

729 command clips per row. The "before" strict and case-ignored columns are the same numbers
as in Results, which checks the re-scorer. **As the app** ignores letter case and counts a task
name that the app would still find the task with (`bestMatch`, the way `js/assistdo.js` finds
one). For example, "Check off CoolPrayer" still finds "call Priya". Across the 9 models
(parakeet aside), no clip went from right to wrong on any of the three counts. Clips that went
from wrong to right: 908 strict, 583 with case ignored, 512 as the app.

What changed, each fix taken from the transcripts above:

- **Times:** "at 3.30", "at 330" and "from 4.30 to 530" are read as 3:30-style times, but
  only next to a time word or am/pm. Money stays money ("spent 3.50", "$3.30"). "3.30
  dollars", read as "3.$30" before, is now $3.30.
- **Capitals:** the capital the model gives the first word goes ("Cardio takes 30 minutes").
  "I" and all-caps words keep theirs.
- **Day by Day:** "today by day", and "add cardio day by day" with the "to" lost, mean "to day
  by day". "to-morrow" and "to-day" are joined up.
- **Misheard words:**
  - "add by a …" is "add buy a …"; "and buy …" is "add buy …"; "ads" is "add".
  - "pickup" and "pick-up" become "pick up"; "Dr. appointment" becomes "doctor appointment";
    "choose day" becomes Tuesday.
  - "mark/Marc X is/was/has done" means "mark X as done".
  - "Jim" first, before a day or time, is the gym. Jim the person, anywhere else, stays.
  - "Undoed" is undo, "Help it" is help, "A done laundry" is "done laundry".
- **Lead-ins:** a leading "and", "also", "then" or "by the way" before a command goes.
  "And add milk to groceries" read as "add add milk" before. An "and" before a verb with "to
  a list" after it stays the misheard "add" ("and book flights to deadlines", whisper-tiny).
  So does a comma after "Add" ("Add, submit the grant report…").
- **Spending:** "spent about 3.50 on lunch" stays money, not a time. "spent about $12 on
  lunch" is titled "lunch"; typed or spoken, it was "about on lunch" before.
- **Timers:**
  - "the work time here", "time-o" and "time-own" after start/pause/reset mean "timer".
  - "studying" matches Study, and "working" matches Work. A word plus "ing", "ies", "ers" or
    "ed" now counts as the word.
  - "old-timers" and "all-timers" mean all timers, and "Poor's work" means "pause work".

What's left is mostly real mishearings, many of them names:

- Siobhan, Darnell, Marcus and Priya spelled some other way in a new event or task.
- "renewed passport", "male the package", "Cole with Priya".
- "I'm an opposite" for "I'm up", and "And you?" for "undo". Mapping that one to undo
  would undo things by surprise, so it stays unread.
- "Stand up" for "Standup": the event is still made, at the right time.

**This is not a held-out test.** The rules were written from these transcripts, mostly from
whisper-small q8's and moonshine-base's misses. The models nobody looked at gained about as
much: whisper-tiny +8.1 points, whisper-base +9.0, distil-small +6.9 (as the app). So the
rules aren't one model's quirks. But these are the same 81 sentences, and new ways of saying
things will hit misses these don't cover. The other run, held out, gained about as much (see
`REPORT.md`). Section 2c of `tests/test_assistant.js` now runs this re-score and fails below
95.5% (Accurate) or 91.5% (Fast) on this run, so a later change can't quietly undo the gain.

**What the app does now:** a computer starts with Accurate (whisper-small.en), a phone with
Fast (moonshine-base). A device that has already downloaded one keeps it until you choose the
other in Settings → Assistant.

## How it was measured

- **Test set:** 81 commands like the app's (`commands.json`). Each has a spoken form for
  TTS ("spent twelve dollars on lunch") and the typed form whose parse is the right answer
  ("spent $12 on lunch"). It covers tasks on Groceries/Errands/Deadlines/Morning/day by day,
  reminders, timed events, spending, timers (Productivity Timer/Study/Work), estimates,
  questions, check-offs, removes, undo/help/open/"I'm up", and one two-part command. Names
  include Priya, Siobhan, Marcus, Darnell and Mateo.
- **Audio** (`make_clips.mjs`): Kokoro-82M via `kokoro-js` 1.2.1
  (`onnx-community/Kokoro-82M-v1.0-ONNX`, q8). Voices are af_heart (US F), am_michael
  (US M), bf_emma (UK F) and bm_george (UK M). Each command is spoken by 3 of the 4, with
  the one left out rotating, which makes 243 recordings. They are resampled 24 → 16 kHz with
  0.25 s of quiet in front. There are 3 conditions:
  - clean;
  - noisy: white plus brown noise at 15 dB SNR against the speech RMS;
  - quiet: scaled to −30 dBFS peak (0.032).

  That gives 729 command clips. Clean peaks are 0.37–0.94 (median 0.545), and 82 of the 243
  are under 0.5, so the level raise touches those too. Also included: 25 real clips from
  `hf-internal-testing/librispeech_asr_dummy` (`librispeech_clips.py`), read audiobook
  speech, 754 clips in all.
- **Running each model** (`transcribe.mjs`) copies `js/assistvoice.js`:
  - 0.3 s of quiet added after, at least 1 s;
  - `voiceLevel` (copied from the app: a peak under 0.5 is raised toward 0.9, at most 20×);
  - `pipeline('automatic-speech-recognition', repo, { dtype, device: 'cpu' })`, warmed up on
    1 s of silence;
  - `max_new_tokens = max(16, ceil(secs·8)+8)` for the seq2seq models.

  Time is the wall-clock time of each call, run one model at a time.
- **Scoring** (`score.mjs`):
  - **WER** after normalizing both sides: lowercase; number words to digits; `$12` →
    "12 dollars"; "9:15", "9.15" and "9 15" made the same; "a.m." → "am"; hyphens to spaces;
    punctuation dropped.
  - **Command accuracy:** `quickParse(heardClean(transcript), ctx)` JSON-equal to
    `quickParse(typed, ctx)`, using the real `js/assistheard.js` and `js/assistparse.js`.
    ctx: now = 2026-12-17 15:40; lists Groceries, Errands, Deadlines, Morning (daily); timers
    Productivity Timer, Study, Work. All 81 typed forms parse, and `heardClean` turns all 81
    spoken forms into the same actions. So a perfect transcript scores 100%.
  - Two extra columns: accuracy **ignoring letter case**, and accuracy **with 2 cleaner
    fixes**. The fixes, which are not in the app: a time written with a dot ("3.30") read as
    3:30, and case ignored.

## Results

WER and command accuracy per condition (243 command clips each; LibriSpeech 25 clips). Speed
is mean seconds per clip; command clips average 3.05 s of audio as given to the model (padding included) and LibriSpeech clips 8.54 s.
Download is the bytes the config actually fetched into an empty cache (model plus tokenizer
and config files).

| Model config | WER clean | WER noisy | WER quiet | WER LibriSpeech | Cmd clean | Cmd noisy | Cmd quiet | Cmd, case ignored | Cmd, +2 cleaner fixes | s/clip commands | s/clip LibriSpeech | Download |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| moonshine-tiny | 10.6% | 9.4% | 10.6% | 10.0% | 65.0% | 69.5% | 65.4% | 74.6% | 74.6% | 0.09 | 0.29 | 55 MB |
| **moonshine-base (app, WASM dtype)** | 6.5% | 5.9% | 6.5% | 8.2% | 72.8% | 74.9% | 72.4% | 82.4% | 82.4% | 0.17 | 0.43 | 127 MB |
| moonshine-base (app, WebGPU dtype) | 6.7% | 6.1% | 6.9% | 8.4% | 71.6% | 74.9% | 71.6% | 81.8% | 81.8% | 0.12 | 0.31 | 157 MB |
| whisper-tiny.en | 7.1% | 7.1% | 7.1% | 8.6% | 68.7% | 72.0% | 68.3% | 83.0% | 84.2% | 0.39 | 0.64 | 66 MB |
| whisper-base.en | 6.0% | 6.4% | 5.9% | 9.4% | 72.8% | 71.6% | 73.3% | 81.1% | 83.8% | 0.57 | 0.83 | 139 MB |
| whisper-base.en, q4 decoder | 6.4% | 6.4% | 6.3% | 8.6% | 75.7% | 73.7% | 75.7% | 81.3% | 83.0% | 0.47 | 0.58 | 209 MB |
| **whisper-small.en, q8 encoder** | 3.6% | 4.3% | 3.5% | 5.4% | 75.3% | 75.7% | 75.7% | 86.7% | 89.7% | 1.20 | 1.95 | 252 MB |
| whisper-small.en, fp32 encoder | 3.4% | 4.3% | 3.4% | 6.4% | 76.1% | 75.7% | 75.7% | 86.6% | 89.7% | 1.28 | 2.13 | 512 MB |
| distil-small.en | 7.1% | 6.6% | 7.4% | 6.8% | 70.4% | 70.0% | 70.4% | 79.8% | 81.3% | 1.15 | 1.57 | 435 MB |
| parakeet-ctc-0.6b (pipeline as shipped) | 28.1% | 27.8% | 27.6% | 14.4% | 41.2% | 41.6% | 40.3% | 41.2% | 41.2% | 0.19 | 0.42 | 613 MB |
| parakeet-ctc-0.6b (CTC decode fixed) | 17.7% | 17.8% | 17.8% | 6.4% | 68.3% | 67.1% | 68.3% | 69.8% | 69.8% | 0.20 | 0.45 | 613 MB |

Repos and dtypes that loaded (all 10 loaded with no errors; load time is from a warm cache,
warm-up included):

| Config | Repo | dtype | ONNX files fetched | Load |
|---|---|---|---|---|
| moonshine-tiny | onnx-community/moonshine-tiny-ONNX | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 0.6 s |
| moonshine-base WASM | onnx-community/moonshine-base-ONNX | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 0.9 s |
| moonshine-base WebGPU | onnx-community/moonshine-base-ONNX | enc fp32, dec q4 | encoder_model, decoder_model_merged_q4 | 1.1 s |
| whisper-tiny.en | onnx-community/whisper-tiny.en | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 0.9 s |
| whisper-base.en | onnx-community/whisper-base.en | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 1.2 s |
| whisper-base.en q4 | onnx-community/whisper-base.en | enc fp32, dec q4 | encoder_model, decoder_model_merged_q4 | 1.9 s |
| whisper-small.en q8 | onnx-community/whisper-small.en | enc q8, dec q8 | encoder_model_quantized, decoder_model_merged_quantized | 2.4 s |
| whisper-small.en | onnx-community/whisper-small.en | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 2.8 s |
| distil-small.en | onnx-community/distil-small.en | enc fp32, dec q8 | encoder_model, decoder_model_merged_quantized | 2.7 s |
| parakeet-ctc-0.6b | onnx-community/parakeet-ctc-0.6b-ONNX | q8 | model_quantized.onnx + .onnx_data | 1.0 s |

Not tested: parakeet-ctc fp16/fp32 (1.2/2.4 GB, over the 1 GB limit);
`parakeet-tdt-0.6b-v2-ONNX` (TDT, not `parakeet_ctc`); whisper-small.en with a q4 decoder;
whisper medium/large (over the limit or not English-only).

### The level raise (`voiceLevel`), best two models

WER and command accuracy with the raise (as the app does) and without it. No-level runs used
the command clips only.

| Model | Condition | WER with | WER without | Cmd with | Cmd without | Cmd case-ignored with | without |
|---|---|---|---|---|---|---|---|
| moonshine-base WASM | clean | 6.5% | 6.7% | 72.8% | 72.4% | 82.3% | 81.9% |
| moonshine-base WASM | noisy | 5.9% | 5.8% | 74.9% | 75.3% | 83.1% | 83.5% |
| moonshine-base WASM | quiet (−30 dBFS) | 6.5% | 6.8% | 72.4% | 72.4% | 81.9% | 81.5% |
| whisper-small.en q8 | clean | 3.6% | 3.5% | 75.3% | 75.3% | 86.8% | 86.8% |
| whisper-small.en q8 | noisy | 4.3% | 4.4% | 75.7% | 75.7% | 86.0% | 85.6% |
| whisper-small.en q8 | quiet (−30 dBFS) | 3.5% | 3.8% | 75.7% | 75.7% | 87.2% | 86.0% |

The raise makes almost no difference: at most 0.3 points of WER and 1.2 points of command
accuracy, in either direction. Both models already normalize their input. Moonshine-base at
peak 0.032 scored within 0.3 points of the clean run. Note that the 20× cap lifts these
clips only to a 0.63 peak. Quiet audio here is clean speech turned down, with no noise
floor. A quiet *and* noisy room was not tested. The raise is harmless, but it is not where
the "low quality" comes from.

Noise at 15 dB SNR barely moved any model either (at most +0.9 WER points, and moonshine
scored slightly better on noisy than clean). TTS speech is cleaner and more regular than a
person's, so expect real noise to hurt more.

## Names and numbers

Clips where the word came out right in the transcript (case ignored), across all 3
conditions:

| Word | moonshine-tiny | moonshine-base | whisper-tiny.en | whisper-base.en | whisper-small.en q8 | whisper-small.en | distil-small.en | parakeet (fixed) |
|---|---|---|---|---|---|---|---|---|
| groceries | 63/63 | 63/63 | 63/63 | 63/63 | 63/63 | 63/63 | 63/63 | 60/63 |
| errands | 25/27 | 27/27 | 23/27 | 26/27 | 27/27 | 27/27 | 25/27 | 4/27 |
| deadlines | 45/45 | 45/45 | 45/45 | 45/45 | 45/45 | 45/45 | 45/45 | 37/45 |
| morning | 27/27 | 27/27 | 27/27 | 25/27 | 27/27 | 27/27 | 27/27 | 19/27 |
| productivity | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 36/36 | 26/36 |
| study | 21/27 | 24/27 | 27/27 | 27/27 | 24/27 | 24/27 | 24/27 | 17/27 |
| work | 22/27 | 27/27 | 27/27 | 27/27 | 27/27 | 27/27 | 27/27 | 27/27 |
| cardio | 28/36 | 36/36 | 33/36 | 36/36 | 36/36 | 36/36 | 36/36 | 22/36 |
| day by day | 0/9 | 2/9 | 3/9 | 3/9 | 9/9 | 9/9 | 3/9 | 3/9 |
| Priya | 15/27 | 17/27 | 24/27 | 20/27 | 18/27 | 21/27 | 14/27 | 1/27 |
| Siobhan | 0/18 | 9/18 | 13/18 | 0/18 | 17/18 | 16/18 | 0/18 | 0/18 |
| Marcus | 4/9 | 6/9 | 9/9 | 7/9 | 6/9 | 5/9 | 9/9 | 9/9 |
| Darnell | 9/18 | 9/18 | 9/18 | 8/18 | 12/18 | 12/18 | 12/18 | 6/18 |
| Mateo | 9/9 | 9/9 | 9/9 | 6/9 | 9/9 | 9/9 | 6/9 | 0/9 |

"study" misses are all "Start studying" (3 per model). Even with "work" heard right,
whisper-small wrote "start the work time here" 4× for "start the work timer", which the
parser then can't read. Moonshine writes "today by day" for "to day by
day", so the task goes in with the wrong text.

Numbers: every model wrote "twelve dollars", "forty five", "ninety" and "one hundred twenty"
in a form `heardClean` turns into the right amount or length. All spending commands came out
right on moonshine-base and whisper-small. Times are the exception (next section).

## Why command accuracy tops out at ~76%

The same commands fail for nearly every model, and the transcript is usually right. Counts
are out of 9 clips per command (3 voices × 3 conditions):

1. **A capital letter ends up in the task name.** Sentence-case output gives "Cardio takes 30
   minutes" → `{task: "Cardio"}`. The same happens with "Laundry is done", "Uncheck Cardio",
   "Add Return Library books…" and "Check off Call Priya". This is 6–8 commands in every
   model, worth 8–13 points ("case ignored" column). Whether "Cardio" vs "cardio" breaks
   anything depends on how assistdo.js matches tasks (its `bestMatch` may already ignore
   case). Lowercasing the first word in `heardClean` would make it certain.
2. **Whisper writes times with a dot:** "at 3.30", "9.15", "4.30", "6.30". `heardClean` leaves
   them, so the parser reads 3:00 and the title becomes "Pick up Mateo.30". This hits every
   Whisper and distil model on 4 commands (up to 36 clips); whisper-tiny/distil also write
   "330" and "915". Reading `(\d{1,2})\.(\d{2})` as a time when it isn't money accounts for
   +1 to +3 points on Whisper models, which is the gap between the last two columns.
3. **"mark cardio as done" heard as "mark cardio is done"** gives the task "cardio is". All
   models, 4–9 clips each. `heardClean` could treat "is done" after "mark X" as "as done".
4. **Standup / pickup / haircut:** "Stand up tomorrow at 9:15" gives the title "Stand up", not
   "Standup". "pickup"/"pick-up" for "pick up", and "Hair cut" (distil), change the task text.
   These are honest transcript differences, but the task is still usable. A looser
   comparison would count them right.
5. **Real mishearings:** "buy a birthday card" → "by a birthday card" (all except
   whisper-small); "gym" → "Jim"; "to day by day" → "today by day" (moonshine); Siobhan →
   Shivorn/Chivon/Shavorn; Darnell → "Don El"/"Donnell"; "undo" → "" (moonshine-tiny, 9/9);
   "start study" → "Start studying"; "I'm up" → "I'm an opposite" (whisper-small, 3×).

Most common mistakes per model, reference → transcript (count of 9):

- **moonshine-base (app):** "add pick up dry cleaning to errands" → "Add pickup dry cleaning
  to errands" 9×; "add cardio to day by day" → "Add cardio today by day" 6×; "add buy a
  birthday card for Darnell" → "Add by a birthday card…" 6×; "standup tomorrow at nine
  fifteen" → "Stand up tomorrow at 9:15" 7×; "mark cardio as done" → "Mark cardio is done"
  9×; "gym tomorrow at six a.m." → "Jim tomorrow at 6 am" 4×; plus the capitals in (1).
- **moonshine-tiny:** "undo" → "" 9×; "add cardio to day by day" → "Add cardio today by day"
  8×; "remind me to email Siobhan on friday" → "…email Shivorn…" 8×; "lunch with Darnell" →
  "Lunch with Don El" 6×; 54 of 754 clips came back empty.
- **whisper-tiny.en:** "…pick up Mateo at three thirty" → "…at 330" 7×; "standup tomorrow at
  nine fifteen" → "Stand up tomorrow at 915" 6×; "add renew passport…" → "Add Renew
  Passport…" 9×.
- **whisper-base.en:** times as "9.15"/"4.30"/"6.30"/"3.30" (6–9× each); "doctor appointment"
  → "Dr. Appointment" 8×; Siobhan → "Chivon" 7×; Darnell → "Don L." 6×.
- **whisper-small.en (q8 and fp32):** times as "9.15"/"6.30"/"3.30"/"4.30" (6–9× each); "add
  cardio to day by day" → "Add cardio day by day" 5–6× (drops "to", so no list); "pick up" →
  "pick-up" 4–5×; Marcus → "Markus" 4× (fp32).
- **distil-small.en:** "haircut" → "Hair cut" 9×; "dentist" → "Dentists" 7×; "meal prep" →
  "Meale prep" 9×; Siobhan → "Chivorn" 5×.
- **parakeet-ctc-0.6b:** see below.

## Parakeet in Transformers.js 4.3.2

- **The pipeline's CTC decoding is broken for this model.**
  `AutomaticSpeechRecognitionPipeline._call_wav2vec2` takes the argmax of each frame and
  passes it to `tokenizer.decode`, but this tokenizer never merges repeated frames. Words
  come out stuttered: "add eggss and breadad to groceries", "grorocereries". A correct greedy
  CTC decode (merge repeats, then drop blank id 1024; `ctcFix` in `transcribe.mjs`) brought
  WER from 28% down to 18% on commands and from 14.4% to 6.4% on LibriSpeech.
- **It still returned nothing for 97 of 754 clips** with either decode. The failures have the
  same median length as the clips it got (2.8 s against 2.9 s) and include all 4 voices, so
  something else in the Transformers.js Parakeet path fails. I did not investigate further.
- Its output is lowercase with no punctuation, numbers stay as words, and it misses names
  (Priya 1/27, Mateo 0/9).

At 613 MB it isn't a candidate for the app as things stand.

## Limits

- **TTS, not people.** Kokoro speaks clearly and evenly. Real users mumble, pause and speak
  in rooms. The LibriSpeech column is the only real-speech check (25 clips, read audiobook
  English), and it ranks the models the same way: whisper-small best (5.4%), moonshine-base
  8.2%, moonshine-tiny 10.0%.
- **Speed:** onnxruntime-node on 4 server CPU cores, not a browser. The app's WASM path is
  slower, and WebGPU is often faster. The ratios between models are the useful part: per
  command clip, moonshine-base is 0.17 s, whisper-base 0.57 s and whisper-small 1.20 s.
- **Strict command matching:** the main command-accuracy column counts "Cardio" ≠ "cardio"
  and "Stand up" ≠ "Standup" as wrong, even where the app might do the right thing.
- One run per configuration. With greedy decoding the transcripts should not change between
  runs, so only the timings would vary.

## Reproducing

In a scratch folder outside the repo, with Hugging Face reachable:

```sh
npm i @huggingface/transformers@4.3.2 kokoro-js@1.2.1
cp <repo>/tests/voice-eval/*.mjs .
node make_clips.mjs <repo>/tests/voice-eval/commands.json clips      # 729 TTS clips, ~5 min
python3 -I <repo>/tests/voice-eval/librispeech_clips.py clips        # + 25 LibriSpeech (pyarrow, soundfile, numpy)
export FOCUS_ROOT=<repo>   # behind a proxy also: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=…
for k in moonshine-tiny moonshine-base-wasm moonshine-base-webgpu whisper-tiny.en whisper-base.en whisper-base.en-q4 \
         whisper-small.en-q8 whisper-small.en distil-small.en parakeet-ctc-0.6b parakeet-ctc-0.6b-ctcfix; do
  node transcribe.mjs $k clips tr; done
node transcribe.mjs moonshine-base-wasm clips tr --no-level --only=clean,noisy,quiet
node transcribe.mjs whisper-small.en-q8 clips tr --no-level --only=clean,noisy,quiet
node score.mjs clips tr out     # out/results.json (= results-kokoro-js.json here), out/summary.json
```

The whole run took about 2 hours of CPU here, most of it on whisper-small.en and
distil-small.en (about 15 minutes each per full pass). `kokoro-js` installs its own
Transformers.js 3.8.1 next to 4.3.2. The PyPI `kokoro` package did not install on Python
3.13 (spacy build failure), so the clips are made in Node.
