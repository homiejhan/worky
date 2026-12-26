# Vocabulary prompt: lowercase vs Title Case

Measured numbers only. One machine, 4 CPUs, onnxruntime-node through Transformers.js 4.3.2, one run at a time. Accurate is whisper-small.en with the app's WASM dtypes (`whisper-small.en-app-wasm`). Clips are Python Kokoro, clean condition only:

- **v1:** the 81 commands of `commands.json`, each in 3 of the 4 voices af_heart, am_michael, bf_emma, bm_george (243 command clips) + 20 no-speech clips. Vocab: `vocab-v1.json`.
- **v2:** the 100 commands of `v2/commands.json` × 3 voices each (af_bella, af_nicole, am_adam, am_eric, bf_isabella, bm_lewis; 300 clips, 150 dev + 150 test). Vocab: its own `vocab`.

Files: `results-case-v1.json`, `summary-case-v1.json`, `results-case-v2.json`, `summary-case-v2.json`. "As the app" is from `rescore.mjs` (v2 with `--split=dev` / `--split=test`).

The prompts (`--prompt=names`, lowercase; `--prompt-title`, the old one):

- v1 lowercase, 33 tokens: `groceries, errands, deadlines, morning, productivity timer, study, work, Priya, Siobhan, Marcus, Darnell, Mateo.`
- v1 Title Case, 38 tokens: `Groceries, Errands, Deadlines, Morning, Productivity Timer, Study, Work, Priya, Siobhan, Marcus, Darnell, Mateo.`
- v2 lowercase and Title Case: 69 tokens each (`shopping, house, office, books, evening, deep work, reading, workout, pomodoro, Anjali, Graham, …, Aoife.`).

## Short answer

The lowercase prompt keeps the gains and stops the copying. On v1 it matches Title Case on names (27/27 vs 26/27), case-ignored (95.9% both) and as-the-app accuracy (96.7% both). Strict accuracy is 91.8% with lowercase, 88.1% with Title Case and 89.3% with no prompt. Lowercase list or timer names written in capitals mid-sentence: 0 transcripts with the lowercase prompt, 16 with Title Case. On v2, lowercase is best overall as the app (90.3% vs 89.7% Title Case, 85.0% none). On the test half, Title Case is ahead by 1.3 points (two clips).

## v1 (243 command clips)

| Run | Names heard right | WER | Strict | Case ignored | As the app | s/clip | Prompt tokens |
|---|---|---|---|---|---|---|---|
| No prompt | 20/27 (74%) | 3.5% | 89.3% | 94.2% | 95.5% | 1.80 | 0 |
| Lowercase prompt | **27/27 (100%)** | **2.8%** | **91.8%** | 95.9% | 96.7% | 1.72 | 33 |
| Title Case prompt | 26/27 (96%) | 3.1% | 88.1% | 95.9% | 96.7% | 1.47 | 38 |

Names per run (no prompt / lowercase / Title Case): Priya 5/9/8 of 9, Darnell 4/6/6 of 6, Marcus 2/3/3 of 3, Siobhan 6/6/6, Mateo 3/3/3. Title Case's miss is a Priya clip.

Seconds per clip are noisy between runs on this machine: the first run was the slowest, and the order was none, lowercase, Title Case. The earlier report found no measurable cost from the prompt on commands.

## v2 (300 command clips)

| Run | Names dev | Names test | Names all | WER dev / test / all | s/clip | Prompt tokens |
|---|---|---|---|---|---|---|
| Accurate, no prompt | 9/18 | 17/30 | 26/48 (54%) | 5.0 / 5.8 / 5.4% | 1.87 | 0 |
| Accurate, lowercase prompt | 18/18 | 23/30 | 41/48 (85%) | 3.4 / 4.5 / 3.9% | 2.08 | 69 |
| Accurate, Title Case prompt | 18/18 | 26/30 | 44/48 (92%) | 3.4 / 4.3 / 3.8% | 2.20 | 69 |
| whisper-base.en, lowercase prompt | 17/18 | 19/30 | 36/48 (75%) | 5.3 / 6.9 / 6.1% | 0.98 | 69 |
| Fast, moonshine-base (no prompt) | 8/18 | 10/30 | 18/48 (38%) | 6.9 / 7.0 / 7.0% | 0.25 | – |

Command accuracy, strict / case ignored / as the app:

| Run | Dev (150) | Test (150) | All (300) |
|---|---|---|---|
| Accurate, no prompt | 85.3 / 88.0 / 88.0 | 74.7 / 80.7 / 82.0 | 80.0 / 84.3 / 85.0 |
| Accurate, lowercase prompt | **90.7 / 92.7 / 92.7** | 77.3 / 84.7 / 88.0 | **84.0 / 88.7 / 90.3** |
| Accurate, Title Case prompt | 86.0 / 90.0 / 90.0 | 77.3 / **86.0 / 89.3** | 81.7 / 88.0 / 89.7 |
| whisper-base.en, lowercase prompt | 85.3 / 90.7 / 91.3 | 64.0 / 74.7 / 78.0 | 74.7 / 82.7 / 84.7 |
| Fast, moonshine-base | 83.3 / 84.7 / 84.7 | 74.7 / 76.0 / 77.3 | 79.0 / 80.3 / 81.0 |

On names in the test half, Title Case beat lowercase by 3 clips. Two of the three were the same name (Aoife: Title Case 3/3, lowercase 1/3, none 0/3), and the third was a Saoirse clip. Tomasz is the hardest name: 2/6 with either prompt, 0/6 without.

## Title Case copying, counted directly

**Title runs** are transcripts with two or more capitalized words in a row. Neither the first word of a sentence nor any vocab word counts, and neither do "I", "I'm" and the like, or day and month names. **Capitalized list/timer** counts transcripts where a vocab list or timer name is written with a capital letter anywhere but at the start.

| | v1 title runs | v1 capitalized list/timer | v2 title runs | v2 capitalized list/timer |
|---|---|---|---|---|
| Accurate, no prompt | 4 | 2 | 3 | 6 |
| Accurate, lowercase prompt | 3 | **0** | **0** | 3 (dev 0) |
| Accurate, Title Case prompt | 8 | 16 | 4 | 21 |
| whisper-base.en, lowercase prompt | – | – | 13 | 11 |
| moonshine-base | – | – | 3 | 6 |

Examples (v1 and v2 dev only):

- v1, Title Case prompt: "Add Return Library Books to Errands.", "Add Renew Passport to Deadlines.", "Add Pickup Dry Cleaning to Errands."
- v1, lowercase prompt: the 3 title runs are "Add Return Library books to errands.", "Add Return Library Books to errands." and "Piano Lessened Tomorrow from 4 to 5." The last one comes out the same with no prompt. With no prompt there is also "Add Submit the Grant Report to deadlines." and "Check off Cold Prayer".
- v2 dev, "hey focus, add cereal to shopping": no prompt and lowercase both give "Hey Focus, add cereal to shopping."; Title Case gives "Hey Focus, Add Serial to Shopping."
- v2 dev, "add read Dune to books": no prompt gives "Add Red Dune to books."; lowercase gives "Add red dune to books."; Title Case gives "Add Red Dune to Books."
- whisper-base.en still copies Title Case with the lowercase prompt: "Add Expense Report to Office.", "Add Order More Printer Inc." (v2 dev). whisper-small.en does not.

## No-speech clips (v1, 20 clips: 10 room tone, 10 noise bursts)

All three runs wrote words on 20 of 20.

- **No prompt:** "So" ×9, "you" ×7, "the", "I'm going to do a little bit of a deep breath." ×2, "I'm going to get a little bit of a rough look at this."
- **Lowercase prompt:** "I'm going to go to the hospital." ×13, "I'm", "Pfft!", "Hi, I'm Marcus.", "S-S-S-S-S-S-S-S-S-S-S-S-S", "I'm going to do a little bit of a quick walk.", "I'm going to be doing a little bit of a quick workout.", "I'm going to be doing a little bit of a math." ×2. Marcus is a prompt name: it shows up in one no-speech transcript.
- **Title Case prompt:** "Shh"-type runs in 13 clips (e.g. "Shh, Shh, Shh, Shh, Shh, Shh, Shh, Shh, Sh", "Shh!", "Shh, shh."), "Squeak, Squeak, …", "Swoosh", "I'm going to do a little bit of a quick look at the results." ×3, "I'm going to do a little bit of a deep breath." ×2, "I'm going to be doing a little bit of a video."

Seconds per no-speech clip: 1.40 (none), 1.61 (lowercase), 1.71 (Title Case).

## Notes

- I scored v1 for a few seconds while the first v2 run (Accurate, no prompt) was going. Every transcription run otherwise ran alone.
- Nothing failed or was blocked.
