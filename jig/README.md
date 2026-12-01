# Scan jig

A 3D-printed stand that holds the iPhone camera-down over a card bed, so every scan has the same height,
centring and lighting. Modelled in Blender: `mtg_scan_jig.blend`. Renders are in `renders/`.

**Tuned for:** iPhone 17 Pro Max in a case (about 82 × 167 × 12 mm), lens picker set to **Auto (all lenses)**.

![assembly](renders/01_assembly.png)

## Why "Auto" and not "Wide (1×)"

The app's guide (`style.css`: `.camera` is 3:4, `.guide` is 92 % of its height at 63:88) needs the card's
88 mm length to fill 92 % of the frame's long side. So the frame must cover 88 / 0.92 = **95.7 mm** on its long side.

A lens's "equivalent" focal length *f* is quoted against a 36 × 24 mm frame (diagonal 43.27 mm). For a 4:3 picture,
that diagonal is a 34.6 × 26.0 mm frame. At distance *D* the long side covers 34.6 · D / *f*, so:

    D = f × 95.7 / 34.6

| Lens (iPhone 17 Pro Max) | f (equiv.) | D to fill the guide | Notes |
|---|---|---|---|
| Wide 1× | 24 mm | **66 mm** | Too close: the main camera can't focus nearer than roughly 15–20 cm, so the card is blurred |
| Auto (all lenses) | 24 mm framing | **66 mm** | iOS keeps the 1× framing and switches to the ultra wide's macro focus up close |
| Ultra wide 0.5× | 13 mm | 36 mm | Sharp, but the phone sits almost on the card: no room for light, more edge distortion |
| Telephoto 4× | 100 mm | 276 mm | Tall and wobbly, and likely past its close-focus limit |

So the jig puts the lens **66 mm** above the card and you scan with **Auto**. If your phone stays blurry on Auto,
see "If Auto won't focus" below.

Check: the short side then covers 26.0 × 66.3 / 24 = 71.7 mm, so the 63 mm card width is 88 % of it, inside the
guide's 94 % max width.

## Parts (all PLA, all print without supports)

| STL | Qty | Colour | Notes |
|---|---|---|---|
| `stl/base.stl` | 1 | matte black | 150 × 205 × 68 mm. Card well, 4 pillars with Ø5 pins, diffuser grooves |
| `stl/deck_phone_cradle.stl` | 1 | black | 144 × 200 mm. Phone rests screen-up; end and side fences locate it |
| `stl/diffuser_panel_x2.stl` | **2** | white | 1.2 mm thick, prints flat. Slides into the grooves on each side |
| `stl/height_spacers_kit.stl` | 1 | any | 4 each of 1, 2 and 4 mm spacers (Ø5.4 holes) |
| `stl/centring_shims_kit.stl` | 1 | any | Side shims (30 mm long) and end shims (60 mm long), 1, 2, 4, 8 and 12 mm thick |

Everything fits a 220 × 220 mm bed.

**Print settings:** 0.2 mm layers, 3 walls, 15–20 % infill, no supports, no brim (add one for the base if it
lifts at the corners). Print the base and deck in **matte** black so the bed doesn't reflect. Don't use ironing on the base:
a slightly rough floor is less shiny. Print the diffusers in plain white at 100 % infill, so they light evenly.

**Fits:** card well 67 × 92 mm (sleeved cards are about 66 × 91); pins Ø5.0 in Ø5.4 holes; panels 1.2 mm in
1.6 mm grooves. If your printer runs tight, scale the spacers' and deck's XY by 101 %. Don't scale the base.

## Assembly

1. Slide a diffuser panel down into the grooves on each side of the base.
2. Put one **4 mm** spacer on each pillar pin (that's the nominal height).
3. Drop the deck onto the pins, fences up. The fences go at the open end of the card well.
4. Put the **12 mm side shim** against the side fence and the **12 mm end shim** against the end fence.
5. Lay the phone screen-up, camera end into the corner, pressed against both shims. The screen stays
   free to tap, and the side buttons sit clear of the short fence.

## Using it

Open Scan → lens chip → **Auto**, then Multi → Start auto-scan. Slide a card in from the open end, face up, until it
touches the back wall. Let go. When it beeps, slide the next card in **on top of** the last one. Your hand
blocks the view for a moment, so the app sees a gap and will even re-add two copies of the same card in a row.

The well holds about 5 mm of cards (about 10 sleeved or 15 unsleeved). Lift the stack out with the finger notches
when it gets there. The jig is calibrated for the middle of the stack, so the card is about ±4 % of the guide size
from empty to full. The app's edge-finding retry covers that.

**Light:** set the jig beside a window or a desk lamp, or stick an LED strip on the outside of each white panel.
The panels sit 64 mm off-centre, so their reflection lands outside the card (from the lens 66 mm up, the mirror
point of a light 64 mm out and 0–51 mm up is 36–64 mm from centre, past the card's 33 mm half-width). That keeps
glare off sleeves and foils. Both ends are open, and low light from there reflects off the card's ends too.

## Calibrating

The camera position on a 17 Pro Max in a case isn't published, so the lens offset is estimated. That's what the
shims are for.

1. **Centring.** Put a card in the well and look at the preview.
   - Card too far toward the **open end** of the well in the picture: take thickness out of the **end** shim.
     Too far toward the back wall: add thickness. Each mm of shim moves the card about 1 mm.
   - Card off toward the **side-fence** side: take thickness out of the **side** shim. Toward the other side: add
     thickness.
   Combine the 1/2/4/8/12 mm shims to get from 0 to 27 mm.
2. **Height.** With the card centred, check it against the guide outline.
   - Card **bigger** than the guide: the phone is too low. Add spacers (1 mm ≈ 1.5 % of size).
   - Card **smaller** than the guide: take spacers away (4 → 2 + 1, and so on).
   Range: 0–11 mm of spacers, so −4 to +7 mm from nominal. Use the same stack on all four pillars.
3. Scan a few cards in Multi. The name should read first time, with no red "glare" outline.

## If Auto won't focus

On some iOS versions the browser may hold Auto on the main camera instead of switching to macro. Then:
- try **Ultra wide (0.5×)**: the card will look about half size, so this needs the "smaller card" follow-up below; or
- tell Claude, and the deck can be made taller for a jig-mode guide (see follow-ups).

## Model notes

- Units are millimetres (scene unit scale 0.001). The origin is the card centre on the bed floor.
- Collections: **Printable** (the parts as assembled), **Reference (not printed)** (phone, cards, table),
  **Print kits (layout)** (spacer and shim plates, hidden in renders).
- Nominal stack: bed floor z = 3, mid-stack card top z = 5.5, pillar tops z = 59, 4 mm spacer, deck z = 63–67,
  estimated lens entrance pupil z ≈ 72 (deck top + ~5 mm for the case lip and lens depth), so D ≈ 66 mm.

## Possible app follow-ups (not done here)

- A **jig mode** setting that fixes the lens to Auto, keeps the screen awake and turns off the flash.
- A **guide size** option (e.g. 50 % instead of 92 %), so the plain Wide 1× lens can be used from ~15–20 cm,
  where it focuses.
- A calibration overlay that shows how far the card's edges are from the guide (mm and %), using
  `findCardEdges`, to make shim/spacer choice one step.
