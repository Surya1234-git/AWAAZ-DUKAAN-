# Evaluation kit

Goal: produce **measured** numbers for the deck (Hindi accuracy, spoken-price accuracy, speed, cost, craft-check fairness), honestly labelled. Nothing in this folder contains real recordings or photos: those have to come from you, with consent.

## Two cautions that shape everything

1. **Scripted speech is an upper bound.** Reading a sentence aloud is far easier for a speech model than an artisan speaking naturally in a workshop. The harness reports **scripted** and **natural** results separately. Quote the **natural** number as the headline; show scripted only as a best case, labelled that way.
2. **Craft labels must come from a cooperative member, not from us.** Whether a piece is handmade is a judgement for someone who knows the craft. Every handmade/machine-made label needs a `labelledBy` name; the harness refuses to score photos without one.

## Steps (about a day with a cooperative)

```bash
npm run eval:init            # creates eval/voice, eval/craft/<craft>/..., the recording script, dataset.json
```

1. **Consent.** Read `CONSENT.md` to every person recorded or photographed; log each in `eval/CONSENT_LOG.csv`.
2. **Record scripted notes.** Follow `RECORDING_SCRIPT.md` Part A (30 sentences, prices spoken as words, a no-price case, numbers that are *not* prices, mixed Hindi-English words).
3. **Record natural notes.** Part B: show a prompt, let the artisan answer in their own words holding the product. A second person then types `reference` (exact words) and `price` into `eval/dataset.json`. Aim for 20; below 10 the number is too noisy to quote.
4. **Photos.** Follow `PHOTO_PROTOCOL.md`. Drop files into `eval/craft/<craft>/{handmade,machine,borderline,unusable}/`, and write the labeller's name in `eval/craft/<craft>/labelled-by.txt`.
5. `npm run eval:scan` (builds the craft list from the folders) then `npm run eval:check` (lists exactly what is missing).
6. Start the app with **real keys** (`npm run dev`), then `npm run eval`. Optionally set `PRICE_IN_PER_MTOK_INR` / `PRICE_OUT_PER_MTOK_INR` for cost per listing.
7. **Check the in-app photo coach on the same photos:** `npm run eval:coach` shows how often it nags photos the cooperative labelled usable (false alarms) and how many unusable ones it catches, with a blur-threshold sweep. For a quick look at your own phone photos: `node --experimental-strip-types scripts/photo-coach-report.mjs --dir <folder>`. Its thresholds were only tuned on synthetic images.
8. Fill `RESULTS_TEMPLATE.md` from the printed report (it is also saved as `eval/results-<time>.json`).

The harness warns loudly if the server has no real keys, because results from the fallback path mean nothing.

## What gets measured

| Metric | How | Why it matters |
|---|---|---|
| WER (raw) | words wrong / words spoken, against the human reference | headline accuracy |
| WER (numbers masked) | same, but "1800" and "अठारह सौ" count as equal | stops digit-vs-word formatting from hiding real errors |
| **Price accuracy** | listing price equals the price spoken (and `0` when none was spoken) | a wrong price is the costliest mistake an artisan can make |
| Time, tokens, cost per listing | from the server's own metrics | feasibility |
| **False-flag rate on genuine handmade** | handmade photos sent to review / handmade photos | each one is a real artisan wrongly doubted |
| Machine-made catch rate | machine-made photos flagged / machine-made photos | does it do its job |
| Threshold sweep | the same two rates at flag thresholds 40…80 | calibrates the 60 cut-off from data instead of guessing |
| By format / environment / craft | breakdowns | shows where it breaks (OGG vs WebM, noisy workshops, one craft treated unfairly) |

Proportions come with 95% Wilson intervals. With 30 handmade photos, a 10% false-flag rate has an interval of roughly 3% to 26%: say so on the slide rather than quoting a bare percentage.

## Limits to state honestly

- Small samples and a handful of speakers do not represent all artisans.
- The craft check judges whether a photo *looks consistent with* the craft. A good photo of a machine-made piece, or a poor photo of a handmade one, is hard for any photo-based check. Keep a human review step.
- Prices in the scripted sentences were verified against the app's own number parser (`tests/evalkit.test.ts`) so the ground truth is correct, but that does not make the audio easy or hard.
