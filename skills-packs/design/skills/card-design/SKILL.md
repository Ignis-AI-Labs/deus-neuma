---
name: card-design
description: Design or redesign a company's brand cards (the images posted to X, TikTok and other feeds): a new card type, a new layout, a chart card that shows statistics or benchmark results, a tall cut for phone feeds. Use whenever the operator asks for a card redesign, a new card template, an infographic or stat card, or says the cards look plain. Works through marketing/card and render_card, never by hunting the disk.
category: design
version: 0.1.0
metadata:
  format: neuma-native
---

# CARD DESIGN — a company's cards are yours to redraw

A card is TWO FILES: an `.svg` with `{{placeholders}}` and a `.json` naming its fields. You redesign a card by editing
those two files in your own ground. You do not need to find the card system on disk, and you do not write HTML: the
platform hands you the files and draws the result.

## The loop (five acts, in this order)

1. **See what the company has.** File `marketing/card {"do": "list", "company": "<company>"}`. It answers with every card
   type, which are the company's own, which are a shared layout, which are retired, and each one's fields.
2. **Open one.** `marketing/card {"do": "open", "company": "<company>", "card": "<card>"}` writes the card's `.svg` and
   `.json` into your ground and tells you the two paths. For a NEW card type, start from an existing one:
   `{"do": "open", "company": "<company>", "card": "<new-name>", "from": "<existing card>"}`.
3. **Edit the two files** with your file tools. Change one thing at a time when you are learning a design.
4. **Keep it.** `marketing/card {"do": "keep", "company": "<company>", "card": "<card>"}`. It is checked and either stands
   at once or is refused with the exact reason. A refusal changes nothing: fix the file and keep again.
5. **Draw it and LOOK.** `render_card {"brand": "<company>", "template": "<card>", "data": {...}}`, then look at the
   picture (`review_image`). A design you have not looked at is not done. Show the operator the picture, not a description.

`{"do": "drop"}` lets a design go (undo). `{"do": "retire"}` stops the company using a shared card type.

## What a design is made of

- One `<svg>` whose size is the `.json`'s `"size"`: **wide 1600x900** for X, **tall 1080x1920** for TikTok and other phone
  feeds. Name a tall cut `<card>-tall`. On a tall card keep everything that matters between y=230 and y=1400: the app
  covers the top bar and the bottom third.
- Shapes, text, gradients, patterns, filters, clips, masks, images. No script, no outside links, no `<foreignObject>`.
- **Colours and faces come from the company's kit, never a literal:** `{{token.accent}}`, `{{token.ink}}`,
  `{{font.display}}`, `{{font.data}}`. The opened design shows which the company has. The marks are `{{mark.wordmark}}`
  and `{{mark.mask}}` in an `<image href>`.
- **Words come from fields:** `{{data.headline}}` in the `.svg`, declared in the `.json`:
  `"headline": {"required": true, "max": 21, "label": "what goes here"}`.
- SVG never wraps text. A headline of two lines is two fields (`lineOne`, `lineTwo`).

## Setting a field's max (measure, never guess)

`max` is the most characters that fit the seat you drew. Work it out: `seat width / (font-size x advance)`.

| Face | Advance per character |
| --- | --- |
| Noto Sans Condensed Black, capitals | 0.595 of the font size |
| JetBrains Mono (any weight) | 0.6 of the font size, plus the letter-spacing |
| Inter, lower case | 0.486 of the font size |
| Space Grotesk, Rajdhani | measure by drawing the longest line you allow and looking |

Example: a 1408-wide seat, headline at 112 in Noto Condensed Black: 1408 / (112 x 0.595) = 21 characters.

## CHARTS — a card that shows numbers

A chart is a field whose data is NUMBERS. You declare where it sits; the platform draws it. You never draw bars by hand.

In the `.json`:

```json
"rows": { "required": true, "label": "the ranking, best first",
  "chart": { "kind": "bars", "x": 96, "y": 384, "width": 1408, "height": 350, "max": 5, "labelMax": 19, "fontSize": 30 } }
```

In the `.svg`, where the chart goes: `{{chart.rows}}`

| kind | What it shows | The data you give render_card |
| --- | --- | --- |
| `bars` | a ranking | `[{"label": "DEUS NEUMA", "value": 71.2, "show": "71.2%", "mark": true}, ...]` (`mark` the one row that matters; `"stack": true` in the rule puts label above bar, for tall cards) |
| `line` | one figure over time | `{"points": [212, 240, 301, ...], "from": "OCT 01", "to": "NOV 24"}` (2 to 24 points, oldest first) |
| `ring` | one share of a whole | `{"value": 88, "show": "88%"}` |

Bars always start at zero and a line shows its true lowest and highest: a chart is never stretched to look better.
Wrong data is refused by name ("row 2 value is "high": a number"), and no card is drawn.

## Numbers on a card

- A figure on a card is MEASURED, and the card says where from: give every stat card a `source` field and fill it
  (the benchmark run, the file, the page). A card with a number and no source does not get posted.
- Live platform figures: call `render_card` with `{}` to see the `stat` names it can fill for you.
- A specimen made to judge a layout says SPECIMEN on the card itself.

## Making a card look like something

- One idea per card: one headline, one chart or one big figure, one source line. If it needs two charts it is two cards.
- The eye lands once: one element in the accent colour (the marked bar, the big figure), everything else in ink.
- A frame, a tag plate naming the subject, a heavy headline, mono data. Texture (grid, scanlines, tick rulers, corner
  brackets) sits BEHIND the content at low opacity.
- Make it this company's: a design 70% or more like another company's card of the same name is named in the answer.
- For a new direction, draw 2 or 3 different cuts of the SAME card as separate card types (`results-a`, `results-b`),
  render each, show the operator all of them, keep the one they pick and drop the rest.

## When something refuses

Read the refusal: it names the field, the count and the limit. Fix that one thing. Do not search the disk for the card
system, and do not rebuild the card as HTML: `marketing/card` and `render_card` are the whole road.
