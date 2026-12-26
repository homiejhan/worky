# Voice models, round 2: the vocabulary prompt on v1, new model types, real speech

These are measured numbers only. Everything ran on one machine: 4 CPUs, onnxruntime-node through Transformers.js 4.3.2, one model at a time. The clips are the 81 v1 commands (commands.json) spoken by Python Kokoro: 4 voices × clean/noisy/quiet = 729 clips, plus 20 clips with no speech (`--silence=20`: 10 room tone, 10 noise bursts) and 25 LibriSpeech clips. Files:

- `results-v1-prompt.json` has every clip and every run. `summary-v1-prompt.json` has the aggregates, mistakes and load errors.
- `results-real.json` and `summary-real.json` are the same for real speech (SLURP).

"As the app" comes from `node tests/voice-eval/rescore.mjs v2/results-v1-prompt.json`.

## 1. The vocabulary prompt (Accurate, whisper-small.en, app WASM dtypes q8/q8)

The prompt was `--prompt=names --vocab=tests/voice-eval/vocab-v1.json`, built by `js/assistvocab.js` voicePrompt(). It is 38 tokens:

> Groceries, Errands, Deadlines, Morning, Productivity Timer, Study, Work, Priya, Siobhan, Marcus, Darnell, Mateo.

**The manual decode matches the pipeline.** I ran `--manual` (the prompt decode path with no prompt) on clean/af_heart, 60 clips. All 60 transcripts are identical to the pipeline's, character for character. Time per clip: 1.33 s manual vs 1.39 s pipeline on the same clips.

**Names transcribed right.** A name counts as right when the transcript contains it spelled exactly (case ignored). Each name is counted over every clip whose reference has it.

| Name | Clips | No prompt | Prompt | Typical miss without the prompt |
|---|---|---|---|---|
| Priya | 27 | 20 | 26 | "Check off Callpria", "Cold Prayer", "PREA" |
| Darnell | 18 | 12 | 18 | "Donnell" |
| Siobhan | 18 | 18 | 18 | |
| Marcus | 9 | 6 | 9 | "Markus" |
| Mateo | 9 | 9 | 9 | |
| **All** | **81** | **65 (80%)** | **80 (99%)** | |

The one miss left with the prompt is "Check off Cold Prayer."

**Accuracy on all 729 command clips:**

| | WER (commands) | clean | noisy | quiet | LibriSpeech WER | Strict | Case ignored | As the app |
|---|---|---|---|---|---|---|---|---|
| No prompt | 3.5% | 3.1% | 3.9% | 3.3% | 5.4% | 90.3% | 94.7% | 95.3% |
| Prompt (names) | 3.1% | 2.9% | 3.2% | 3.1% | 5.4% | 88.8% | 95.9% | 96.7% |
| Fast, moonshine-base (for scale) | 5.6% | 5.4% | 6.1% | 5.4% | 8.2% | 88.2% | 89.3% | 90.3% |

- **Strict accuracy drops but the other two rise.** The prompt is written in Title Case, and Whisper copies that style. It writes "Add Return Library Books to Errands." where it used to write "Add return library books to errands", so the task name comes out capitalized. The prompt changed 198 of 754 transcripts; in 69 of those only the letter case changed. Case ignored, and as the app, the prompt is +1.2 and +1.4 points.
- **Prompt words leaking into transcripts: none.** I counted every clip where a prompt word (a list, timer or name word) shows up more often in the transcript than in the reference: 0 clips with the prompt and 0 without. No transcript contains a run of the prompt (such as "Groceries, Errands").
- **No-speech clips that got words: 20 of 20 both ways.** Without the prompt the text was "you", "So", or "I'm going to do a little bit of a deep breath." With the prompt it was "Shh, shh, shh…" (up to 13 times) or the same "I'm going to do a little bit of a …" lines. moonshine-base wrote nothing on 20 of 20.
- **Time cost.** Seconds per clip without → with the prompt: clean 1.40 → 1.38, noisy 1.39 → 1.37, quiet 1.40 → 1.37, no-speech 1.34 → 1.65, LibriSpeech 2.23 → 2.10. The prompt adds no measurable time on commands. The no-speech clips are slower with it because of the long "Shh" runs.

## 2. New candidate models

I searched huggingface.co for ONNX speech models that Transformers.js 4.3.2 could run and that are new for this app. The searches were `?search=lite-whisper`, `cohere asr`, `cohere-transcribe`, `cohere_asr`, and `?filter=transformers.js&pipeline_tag=automatic-speech-recognition`. I read each repo's config.json and its onnx/ file sizes.

| Repo | model_type | Smallest total for a dtype | Tried | Result |
|---|---|---|---|---|
| onnx-community/cohere-transcribe-2.0-nano-ONNX | cohere_asr_v2 | 543 MB (q4/q4) | yes | **Load error:** `Unsupported model type "cohere_asr_v2" for task "automatic-speech-recognition". None of the candidate model classes support this type.` 4.3.2 knows `cohere_asr` only. |
| onnx-community/cohere-transcribe-2.0-ONNX | cohere_asr_v2 | about 2.3 GB (q4f16) | no | Too big, and the same unsupported type. |
| onnx-community/cohere-transcribe-03-2026-ONNX (and its community copies) | cohere_asr | about 1.53 GB (encoder q4f16 1435 MB + decoder q4f16 98 MB) | no | Too big: it is a ~2B-parameter model. **No cohere_asr repo fits in 700 MB.** |
| onnx-community/lite-whisper-large-v3-turbo-fast-ONNX | lite-whisper | 533 MB (bnb4/bnb4); 560 MB (q4/q4) | yes | **Every 4- or 8-bit encoder writes only dots**; details below |
| onnx-community/lite-whisper-large-v3-turbo-ONNX | lite-whisper | 597 MB (q4/q4) | yes, 2 clips | Same: dots with the q4 encoder |
| onnx-community/lite-whisper-large-v3-turbo-acc-ONNX | lite-whisper | 626 MB (q4/q4) | no | Same kind of export; not tried after the two above failed |

**lite-whisper-large-v3-turbo-fast.** First I ran the planned full run (q4 encoder, q4 decoder, clean+noisy). Every transcript was a long string of "." and nothing else, so I stopped it. Then I tested other dtypes on the first 2 to 6 clean af_heart clips:

| Encoder | Decoder | Download | Output |
|---|---|---|---|
| q4 | q4 | 538 MB | dots |
| q4 | q8 (quantized) | 668 MB | dots |
| q8 (quantized) | q4 | 662 MB | dots |
| bnb4 | q4 | 543 MB | dots |
| q4f16 | q4 | 529 MB | dots |
| fp16 | q4 | 969 MB | right ("Add eggs and bread to groceries.") |
| fp32 | q4 | 1599 MB | right |

The decoder's 4-bit and 8-bit files are fine. The encoder's 4-bit and 8-bit files are broken, in two of the three repos I tried. The smallest config that works is 969 MB, over the cap.

- **Language.** lite-whisper is multilingual. Its generation_config.json has no `is_multilingual` or `lang_to_id`, so the pipeline sends no language token. The fp16 run still transcribed every clip in English.
- **The fp16/q4 config, measured anyway** to show what a working lite-whisper would give. The run was clean+noisy for 2 voices (af_heart, bm_george: 242 clips), next to the other models on the same 242 clips:

| Model (CPU) | Download | Load | WER clean | WER noisy | Command accuracy, strict (clean / noisy) | Seconds per clip |
|---|---|---|---|---|---|---|
| lite-whisper-large-v3-turbo-fast, fp16 encoder + q4 decoder | 969 MB | 8.6 s | 6.2% | 5.8% | 83.5% / 86.8% | 4.80 |
| whisper-small.en (app WASM) | 252 MB | | 3.4% | 4.6% | 88.4% / 87.6% | 1.39 |
| whisper-small.en + prompt | 252 MB | | 2.4% | 3.4% | 88.4% / 87.6% | 1.39 |
| moonshine-base (app WASM) | 127 MB | | 6.5% | 6.8% | 86.0% / 86.8% | 0.19 |

On those 242 clips, lite-whisper's command accuracy was 85.1% strict, 87.6% case ignored and 88.0% as the app. It writes times with a dot ("6.30", "9.15"), which the app's cleaner does not read as a time. It also heard "errands" as "Aaron's" 4 times. I did not run LibriSpeech with it.

## 3. Real human speech (SLURP)

- **Dataset:** SLURP (Bastianelli et al., 2020), from the Hugging Face mirror `marcel-gohsen/slurp`, test split, file `data/test-00001-of-00002.parquet`. The mirror lists no license. The SLURP repository (github.com/pswietojanski/slurp) puts the text under CC BY 4.0 and the audio under CC BY-NC 4.0. No audio is kept in this repo, only transcripts.
- **Clips:** the headset (close-talk) recordings with a `lists_*`, `calendar_*` or `alarm_*` intent, one recording per utterance id, lowest ids first, at most 50 per domain. That gave 137 clips (50 lists, 50 calendar, 37 alarm), 2.9 s on average, 16 kHz. The reference is SLURP's transcript, which is lowercase with no punctuation. In the manifest they are cond `real`, typed null, so WER only.

| Model (CPU) | WER | Seconds per clip |
|---|---|---|
| moonshine-base (app WASM) | 19.0% | 0.21 |
| whisper-small.en (app WASM) | 14.2% | 1.40 |
| whisper-small.en + prompt (the v1 names prompt, which has nothing to do with SLURP) | 13.0% | 1.49 |
| lite-whisper-large-v3-turbo-fast fp16/q4 (969 MB, over the cap) | 21.9% | 4.88 |

## Notes

- **Rate limits.** Hugging Face returned HTTP 429 (anonymous rate limit) on the first baseline load, and once later during a download. I wrapped the runs in a prefetch that waits and retries on 429, and every run then loaded. The dataset viewer (datasets-server.huggingface.co) is blocked by this environment's network policy. I did not need it: the parquet files come straight from huggingface.co.
- **Timing.** During the first part of the step-1 baseline run, a 346 MB parquet download and the SLURP conversion (at nice 19) ran at the same time. Its seconds per clip (1.39) match the prompt run's (1.37), which had nothing beside it.
- **No changes to js/ or to the harness.** For a while I added a `--init` start-token flag to transcribe.mjs because I suspected lite-whisper's generation config. The fp16 encoder works without it, so I removed it again; it is not committed.
