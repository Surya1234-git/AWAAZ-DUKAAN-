# Photo protocol (craft check)

## Who labels

A **cooperative member or master artisan** decides whether each photo shows genuine handmade work of that craft. Not us, not the model, not the person taking the photo alone. They write their name in `eval/craft/<craft>/labelled-by.txt` (first line, e.g. `Name, Cooperative, 2026-12-12`). Where two members disagree on a piece, move it to `borderline/`.

## Where the photos come from

- **Take them yourselves** at the cooperative or workshops, with the owner's permission (see `CONSENT.md`). Do not scrape the web: web photos raise copyright and consent problems, and many are stock images the model may have seen.
- Machine-made look-alikes: buy or borrow real ones (printed or machine-embroidered "chikan", cast brassware, factory glass, screen-printed fabric). Photograph them the same way as the handmade pieces.

## Folders

```
eval/craft/<craft>/handmade/     genuine handmade work, labelled by the cooperative member
eval/craft/<craft>/machine/      machine-made look-alikes
eval/craft/<craft>/borderline/   hybrid or disputed pieces (reported separately, never counted in accuracy)
eval/craft/<craft>/unusable/     too dark, blurry, or not showing a product (the app should flag these)
```

Craft folders: `chikankari banarasi brassware glassware pottery carpet attar woodcarving locks leather blackpottery terracotta`.

## How many

- **At least 30 handmade and 30 machine-made overall**, spread over **at least 3 crafts**. More handmade is better: the false-flag rate is the fairness number and it needs data.
- 5+ `unusable` and 5+ `borderline` photos.
- No two photos of the same object from nearly the same angle counting as separate samples: vary the piece, not just the angle.

## Make the handmade set realistic, not flattering

The people who will use the app take photos on cheap phones in poor light. A model that only accepts studio-quality handmade photos is **unfair to the artisans who need it most**. So for handmade photos deliberately include:

- Dim indoor light, window glare, mixed backgrounds (floor, cot, cloth).
- A phone with a scratched lens or older camera, held by the artisan themselves.
- Close-ups and whole-piece shots.

Take the machine-made photos under the same conditions, otherwise the model may learn "good photo = machine-made" or the reverse.

## Do not

- Do not edit, filter, or crop photos to make them "better".
- Do not include faces or personal documents in frame.
- Do not let anyone see the model's verdict before labelling.
