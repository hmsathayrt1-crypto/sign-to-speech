# Design

The interface is a waiting-room call board: what the camera understands is
"called" as one large amber line on a black panel, readable from across a
counter. Direction and rationale: `.impeccable/surfaces/web-index-html.md`.

## Scene
A phone propped on a table at arm's length, glanced at between signs, in
waiting rooms and at counters with uneven light. Dark ground so the camera
image and the amber line carry, and so the screen does not glare.

## Color (`web/src/style.css` `:root`)
| Token | Value | Role |
|---|---|---|
| `--ground` | `#0b0b0c` | page |
| `--panel` | `#121214` | camera stage |
| `--metal` / `--metal-hi` | `#3a3a3e` / `#5c5c62` | 1px frames and their top highlight |
| `--amber` | `#ffb020` | the only emissive color: board line, hands, primary action |
| `--amber-dim` | `#5a3f0e` | unlit LED segments |
| `--paper` / `--paper-2` | `#f4efe6` / `#b9b2a6` | text / secondary text |
| `--signal` | `#ff4d3d` | errors only, replaces amber on the board |

## Type
Alexandria (variable, self-hosted via `@fontsource-variable/alexandria`).
Board line at weight 800, `clamp(2.25rem, 9vw, 4.5rem)` (up to 6rem on wide
screens). UI at 400–700. No other faces.

## Components
- **Call board**: black panel with a fine LED-pitch dot texture; one line plus
  one secondary line. A new line flips in from the top (260ms ease-out), the
  visible counterpart of a spoken word. Reduced motion: no flip.
- **Hand meters**: five LED segments per hand flanking the stage, lighting
  bottom-up when that hand is tracked. The signer's right hand is on the
  screen's right (video mirrored).
- **Stage**: mirrored camera with landmarks drawn over it: hands in amber with
  dots, upper body and face features (brows, eyes, lips) in faint warm white.
- **Primary button**: full width, 64px tall, amber fill when idle, amber
  outline while running.

- **Dictionary (القاموس)**: full-screen view over the app (#guide, back
  button closes it). How-to steps on a black panel with amber step
  numbers; amber note on the vocabulary limit; search field; category pills
  (amber fill when pressed); grid of black LED tiles, each a looping
  skeleton of the sign over the dot texture with the word beneath. Tile
  detail: large skeleton, word at board-line scale, example sentence,
  amber "try with the camera" action, hear and slow-motion toggles.
- **Sign skeleton**: head ring, neck, shoulders and arms in faint warm
  white; the signer's right hand amber, left hand warm white; mirror view
  (right hand on screen right), fitted to the sign's own movement.

- **Mode switch**: three pills under the header (إشارات سهلة / حروف / كلمات),
  same pill style as dictionary categories; the dictionary repeats them and
  both stay in sync.
- **Hold bar**: 4px amber row under the board's second line that fills
  while a handshape is held still; hidden otherwise.
- **Gesture cards**: black panel, emoji on a 72px stage tile, phrase in amber
  at 800, how-to in paper-2, pill actions (hear, change meaning).
- **Letter tiles**: same LED tiles as signs, one static amber hand (soft palm
  fill, warm-white fingertips) and the letter large beneath.

## Layout
Phone: header, stage, board, button stacked. Wide screens (≥900px, landscape):
stage on the start side, board and button on the other, so the person across
the table reads a large board.
