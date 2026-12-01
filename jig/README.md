# Scan jig

A 3D-printed stand that holds the iPhone camera-down over a card bed, so every scan has the same height,
centring and lighting. The whole jig leans back 30°. Lay a card on the chute and it slides down onto the
stack and stops on the back wall, so you never take a card out between scans.

- Model: `mtg_scan_jig.blend`, rebuilt by `build_jig.py`. Change a number in `P` or `TILT`, then run it in Blender.
- Renders: `renders/`.

**Tuned for:** iPhone 17 Pro Max in a case (about 82 × 167 × 12 mm), lens picker set to **Auto (all lenses)**.

![assembly](renders/01_assembly.png)
![side](renders/03_side.png)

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

So the lens sits **66 mm** above the card (measured square to the card, so the tilt doesn't change it) and you
scan with **Auto**. If your phone stays blurry on Auto, see "If Auto won't focus" below.

Check: the short side then covers 26.0 × 66.3 / 24 = 71.7 mm, so the 63 mm card width is 88 % of it, inside the
guide's 94 % max width.

## Why it's tilted

Cards slide on cards once the slope is steeper than about 22° (card-on-card friction is roughly 0.3–0.4). At 30°:
- a card laid on the chute slides down by itself;
- it drops off the chute's lip onto the stack and stops on the well's back wall, so every card lands in the same
  spot;
- the camera tilts with the bed, so height and centring don't change.

A flat jig with a ramp would need about 16 cm of ramp to throw a card the full 92 mm into the well, and the card
would stop wherever friction left it.

## Parts (all PLA, all print without supports)

| STL | Qty | Colour | Notes |
|---|---|---|---|
| `stl/base.stl` | 1 | matte black | 150 × 205 × 68 mm. Card well, back-wall stop, chute lip, 4 pillars with Ø5 pins, diffuser grooves, stand sockets |
| `stl/chute.stl` | 1 | any | 89 × 68 mm. Two square tenons push into the base's uphill end; flared rails at the top |
| `stl/deck_phone_cradle.stl` | 1 | black | 144 × 212 mm. Phone rests screen-up on the bottom fence (gap for the USB-C cable) and the side fence |
| `stl/diffuser_panel_x2.stl` | **2** | white | 1.2 mm thick, prints flat. Slides into the grooves on each side |
| `stl/stand_wedge_x2.stl` | **2** | any | 205 × 94 mm, prints flat. 30° wedges; pegs go into the sockets under the pillars |
| `stl/stand_tie_bar_x2.stl` | **2** | any | Halving slots lock the two wedges together at the table |
| `stl/height_spacers_kit.stl` | 1 | any | 4 each of 1, 2 and 4 mm spacers (Ø5.4 holes) |
| `stl/centring_shims_kit.stl` | 1 | any | Side shims (30 mm long), and end shims in pairs (25 mm long, one each side of the cable): 1, 2, 4, 8, 12 mm |

Everything fits a 220 × 220 mm bed.

**Print settings:**
- 0.2 mm layers, 3 walls, 15–20 % infill, no supports.
- No brim, except on the base if its corners lift.
- Print the base and deck in **matte** black so the bed doesn't reflect. Don't use ironing on the base: a slightly
  rough floor is less shiny.
- Print the diffusers in plain white at 100 % infill, so they light evenly.
- Print the chute top-face-up and leave its floor as printed. If cards drag, a light sanding along the slide
  direction helps.

**Fits:**
- Card well and chute: 67 mm between the rails; sleeved cards are about 66 × 91.
- Pins and pegs: Ø5.0 in Ø5.4 holes.
- Chute tenons: 4.0 mm in 4.4 mm mortises.
- Diffuser panels: 1.2 mm in 1.6 mm grooves.

If your printer runs tight, scale the spacers and deck by 101 % in XY. Don't scale the base. The rail-to-wall joint
at the chute lip must be flush: file off any step there, or cards catch on it.

## Assembly

1. Push the two wedges into the tie bars' slots (halving joints), long sloping edge up.
2. Set the base on the wedges: the four pegs go into the sockets under the pillars. The open end (no back wall)
   goes at the **high** end.
3. Push the chute's tenons into the base's uphill end.
4. Slide a diffuser panel down into the grooves on each side.
5. Put one **4 mm** spacer on each pillar pin (that's the nominal height).
6. Drop the deck onto the pins, fences up, with the cable-gap fence at the **low** end.
7. Put the two **12 mm end shims** against the bottom fence, one each side of the cable gap. Put the **12 mm
   side shim** against the side fence.
8. Lay the phone screen-up, camera end uphill, resting on the end shims and against the side shim. Gravity holds
   it down there. The screen stays free to tap, the cable fits through the gap, and the side buttons clear the
   short fence.

## Using it

1. In the app, open Scan, tap the lens chip and pick **Auto**.
2. Choose Multi, then Start auto-scan.
3. Lay a card face-up on the chute, top edge first, and let go. It slides into the well and stops on the back wall.
4. When it beeps, lay the next one on the chute. Your hand blocks the view for a moment, so the app sees a gap
   and will even add two copies of the same card in a row.

The well holds about 5 mm of cards (about 10 sleeved or 15 unsleeved). Lift the stack out with the finger notches
when it gets there; the chute lip is set just above that height. The jig is calibrated for the middle of the stack,
so the card is about ±4 % of the guide size from empty to full. The app's edge-finding retry covers that.

If unsleeved cards stick on the chute, rebuild with `TILT = 35` (the camera geometry doesn't change).

**Light:** set the jig beside a window or a desk lamp, or stick an LED strip on the outside of each white panel.
The panels sit 64 mm off-centre, so their reflection lands outside the card. Seen from the lens 66 mm up, the
mirror point of a light 64 mm out and 0–51 mm up is 36–64 mm from centre, past the card's 33 mm half-width. That
keeps glare off sleeves and foils.

## Calibrating

The camera position on a 17 Pro Max in a case isn't published, so the lens offset is estimated. That's what the
shims are for.

1. **Centring.** Put a card in the well and look at the preview.
   - Card sits toward the **chute** end of the guide: add the same thickness to **both end** shims. That
     moves the phone uphill. Card toward the back wall: take thickness out.
   - Card toward the **side-fence** side: take thickness out of the **side** shim. Toward the other side: add it.
   - Each mm of shim moves the card about 1 mm. Combine the 1/2/4/8/12 mm shims to get 0–27 mm.
2. **Height.** With the card centred, check it against the guide outline.
   - Card **bigger** than the guide: the phone is too low. Add spacers (1 mm is about 1.5 % of the size).
   - Card **smaller** than the guide: take spacers away (4 → 2 + 1, and so on).
   - Use the same stack on all four pillars. Range: 0–11 mm of spacers, so −4 to +7 mm from nominal.
3. Scan a few cards in Multi. The name should read first time, with no red "glare" outline.

## If Auto won't focus

On some iOS versions the browser may hold Auto on the main camera instead of switching to macro. Then:
- try **Ultra wide (0.5×)**: the card will look about half size, so this needs the "guide size" follow-up below; or
- tell Claude, and the deck can be made taller for a jig-mode guide (see follow-ups).

## Model notes

- Units are millimetres (scene unit scale 0.001).
- Parts are modelled in a "base frame": the origin is the card-well centre on the underside of the base. They're
  parented to the empty `Tilt`, which leans them 30° with the base's low edge at the world origin.
- Collections:
  - **Printable**: the parts as assembled.
  - **Reference (not printed)**: phone, cards, table.
  - **Print kits (layout)**: spacer and shim plates, hidden in renders.
- Heights (base frame):
  - bed floor z = 3, and the middle-of-stack card top z = 5.5;
  - chute lip z = 8.5;
  - pillar tops z = 59, plus the 4 mm spacer;
  - deck z = 63–67;
  - estimated lens entrance pupil z ≈ 72 (deck top + ~5 mm for the case lip and lens depth), so D ≈ 66 mm.

## Possible app follow-ups (not done here)

- A **jig mode** setting that fixes the lens to Auto, keeps the screen awake and turns off the flash.
- A **guide size** option (e.g. 50 % instead of 92 %), so the plain Wide 1× or the Ultra wide can be used.
- A calibration overlay that shows how far the card's edges are from the guide (mm and %), using
  `findCardEdges`, to make shim/spacer choice one step.
