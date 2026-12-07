# Visual identity

**The idea: el cartel.** A colectivo announces itself with the line-number sign in its windshield: a bright plate,
dark numerals in a narrow face, readable from half a block away. just transit borrows that sign and little else. Yellow
marks the brand and the one action that matters on each screen; everything around it stays in cool greys, because
the colors that carry meaning belong to the map, the lines and the comparison.

<img src="brand/logo.svg" width="64" alt="just transit logo: a yellow plate with a route that has a stop on the way">

The mark is a trip with a stop on the way: origin, a via stop (hollow), destination. That is what the planner does,
with 0 to N stops in between.

## Color

All colors are CSS variables in [`apps/web/src/routes/layout.css`](../apps/web/src/routes/layout.css), exposed to
Tailwind as `bg-*`, `text-*` and `border-*` utilities. Never hard-code a chrome color in a component.

| Token | Light | Dark | Use |
|---|---|---|---|
| `signal` | `#ffc72c` | `#ffc72c` | Brand plate and the primary action (Search). One per screen. Always with `signal-fg` text. |
| `signal-fg` / `ink` | `#1e2433` | `#1e2433` / `#e9ecf1` | Text on signal; `ink` is the strong neutral for selected tabs. |
| `bg` | `#eef1f4` | `#151922` | Page background. Cool grey, next to the Positron basemap. |
| `surface` / `surface-2` | `#ffffff` / `#e6eaef` | `#1c212c` / `#262c39` | Panels and cards / hover and quiet fills. |
| `fg` / `muted` / `line` | `#1e2433` / `#586170` / `#d6dbe1` | `#e9ecf1` / `#9aa3b2` / `#333a48` | Text, secondary text, borders. |
| `accent` | `#0b6b57` | `#45c4a6` | Selection, links, and "best of the compared routes" marks. |
| `via` | `#b45309` | `#f59e0b` | Intermediate stops, on the form and on the map. |
| `paint` | `#7c3aed` | `#a78bfa` | The route the user paints. |
| `warn-*` | | | Demo data, unavailable services, errors. |

**Colors the identity does not touch:** line colors come from the GTFS data (a subte line is its own color);
the compare view uses Matplotlib's tab10 in rank order (#1 blue, #2 orange, #3 green, …); map overlays use their own
fixed colors so they read on the basemap. The chrome stays neutral so none of these compete with it.

## Type

Both families are self-hosted: bundled from npm ([Fontsource](https://fontsource.org)) and served by the app itself.
No font CDN, no third-party requests.

| Family | Role | Why |
|---|---|---|
| [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) (variable) | Everything you read: forms, lists, help. | Designed by the Braille Institute for low-vision readers: `I`, `l` and `1` differ, and `0` is slashed so it never reads as `O`. Good for reading on a moving bus. |
| [Barlow Condensed](https://github.com/jpt/barlow) 600/700 | The wordmark, `h1`/`h2`, line numbers and departure–arrival times. | Grotesk modelled on road and transit signage. Narrow, so `19:33 – 20:11` and `152 › D` fit in a card. |

`h1` and `h2` pick up the display face automatically (`@layer base` in `layout.css`); use `font-display` for
anything else that should read like a sign (`LinePill`, itinerary times). Body text stays in the sans; don't set
paragraphs in the condensed face.

## Principles

1. **The map is the loudest thing.** Chrome is grey, flat and thin-bordered. If something on the panel competes with
   a line color, it should lose.
2. **Yellow means "go".** The plate and one primary button per screen. Selected tabs use `ink`, not yellow; positive
   marks use `accent`.
3. **Numbers are signs.** Times and line numbers use the display face, so a list of options scans like a departures board.
4. **Same name, same thing.** "Search" searches and the button says "Searching…" while it works; "Compare" adds to the
   comparison and the tab is "Compare (n)".
5. **Quality floor:** visible keyboard focus (`accent` outline), `prefers-reduced-motion` respected, light and dark from
   the same tokens, usable down to a 360 px phone.
