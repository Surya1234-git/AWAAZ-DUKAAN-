# Evaluation data

Nothing in this folder is bundled with the app: real artisan voice notes and product photos have to come from you.

**Use the kit**: `eval/kit/README.md` explains the whole process, and `npm run eval:init` creates the folders, the recording script and `dataset.json`.

```
eval/
  dataset.json            what the harness reads (created by `npm run eval:init`)
  kit/                    protocol, recording script, consent text, results template
  voice/n01.webm, n01.jpg 30 scripted + ~20 natural voice notes, each with a product photo
  craft/<craft>/{handmade,machine,borderline,unusable}/   labelled photos
  CONSENT_LOG.csv         who agreed to what
```

`dataset.json` format (the original fields still work; the extra ones are optional):

```json
{
  "voice": [
    {
      "id": "n01", "set": "scripted",
      "audio": "voice/n01.webm", "image": "voice/n01.jpg",
      "reference": "यह हाथ से बनी चिकनकारी कुर्ती है, कीमत अठारह सौ रुपये",
      "price": 1800,
      "craft": "Chikankari embroidery", "district": "Lucknow",
      "speaker": "S1", "environment": "quiet", "dialect": ""
    }
  ],
  "craft": [
    { "image": "craft/chikankari/handmade/01.jpg", "craft": "Chikankari embroidery", "handmade": true,  "labelledBy": "Name, Cooperative" },
    { "image": "craft/chikankari/machine/01.jpg",  "craft": "Chikankari embroidery", "handmade": false, "labelledBy": "Name, Cooperative" },
    { "image": "craft/chikankari/borderline/01.jpg", "craft": "Chikankari embroidery", "label": "borderline", "labelledBy": "Name, Cooperative" }
  ]
}
```

- `set`: `scripted` or `natural`. They are reported separately; quote the natural one.
- `reference` is the exact words spoken, typed by a human. `"TODO"` (not transcribed yet) is skipped.
- `price` is the price spoken: a number, or `null` when none was said (the app must then return 0). Leave out or `"TODO"` to skip price scoring.
- Craft photos need `labelledBy` (a cooperative member) or they are skipped. `handmade: true/false` count toward accuracy; `label: "borderline"` and `"unusable"` are reported separately.
- Items whose files do not exist yet are skipped, so you can run on partial data.

```bash
npm run dev                  # with real API keys
npm run eval:check           # what is still missing
npm run eval                 # the run (writes eval/results-<time>.json)
```
