# Scan jig

A 3D-printed stand that holds the iPhone camera-down over a card bed, so every scan has the same height,
centring and lighting. The whole jig leans back 30°. Lay a card on the chute and it slides down onto the
stack and stops on the back wall, so you never take a card out between scans.

- Model: `mtg_scan_jig.blend`, rebuilt by `build_jig.py`. Change a number in `P` or `TILT`, then run it in Blender.
- Renders: `renders/`.
- **Building one?** [DESIGN.md](DESIGN.md) has print settings for each part, fits, assembly and LED wiring,
  and [BOM.md](BOM.md) has the shopping list with prices and links.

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
| `stl/light_box_x2.stl` | **2** | white | Sits on the base outside each diffuser and holds an LED strip; its lid laps over the panel top |
| `stl/centring_shims_kit.stl` | 1 | any | Side shims (77 mm long, 4 mm tall), and end shims in pairs (25 mm long, one each side of the cable): 1, 2, 4, 8, 12 mm |

Everything fits a 220 × 220 mm bed.

**Print settings:**
- 0.2 mm layers, 3 walls, 15–20 % infill, no supports.
- No brim, except on the base if its corners lift.
- Print the base and deck in **matte** black so the bed doesn't reflect. Don't use ironing on the base: a slightly
  rough floor is less shiny.
- Print the diffusers in plain white at 100 % infill, so they light evenly.
- Print the light boxes in white too, lying on their outer wall (open side up).
- Print the chute top-face-up and leave its floor as printed. If cards drag, a light sanding along the slide
  direction helps.

**Fits:**
- Card well and chute: 67 mm between the rails; sleeved cards are about 66 × 91.
- Pins and pegs: Ø5.0 in Ø5.4 holes.
- Chute tenons: 4.0 mm in 4.4 mm mortises.
- Diffuser panels: 1.2 mm in 1.6 mm grooves.

If your printer runs tight, ream the holes with a 5.5 mm drill by hand. Don't scale whole parts: that moves the
holes off the pins. The rail-to-wall joint
at the chute lip must be flush: file off any step there, or cards catch on it.

## Assembly

1. Push the two wedges into the tie bars' slots (halving joints), long sloping edge up.
2. Set the base on the wedges: the four pegs go into the sockets under the pillars. The open end (no back wall)
   goes at the **high** end.
3. Push the chute's tenons into the base's uphill end.
4. Slide a diffuser panel down into the grooves on each side.
5. Stick an LED strip (see Lighting) along the inside of each light box's outer wall, at the height of the cable
   notches, and lead the wire out through a notch. Stand each box on the base behind its panel, between the
   pillar and the post, with the lid over the panel's top edge.
6. Put one **4 mm** spacer on each pillar pin (that's the nominal height).
7. Drop the deck onto the pins, fences up, with the cable-gap fence at the **low** end.
8. Put the two **12 mm end shims** against the bottom fence, one each side of the cable gap. Put the **12 mm
   side shim** against the side fence.
9. Lay the phone screen-up, camera end uphill, resting on the end shims and against the side shim. Gravity holds
   it down there.
   - The screen stays free to tap, and the cable fits through the gap.
   - The side fence and shims are only 4 mm tall, so they sit under the side buttons. They also close the gap
     beside the phone, so no room light gets through the camera window.

## Using it

1. In the app, open Scan, tap the lens chip and pick **Auto**.
2. Choose Multi, then Start auto-scan.
3. Lay a card face-up on the chute with its **name end uphill** (it slides in bottom edge first) and let go. It
   slides into the well and stops on the back wall. The picture's top is the phone's top, which points uphill.
4. When it beeps, lay the next one on the chute. Your hand blocks the view for a moment, so the app sees a gap
   and will even add two copies of the same card in a row.

The well holds about 5 mm of cards (about 10 sleeved or 15 unsleeved). Lift the stack out from the open middle of the
well (the side guides are only at the ends) when it gets there; the chute lip is set just above that height. The jig is calibrated for the middle of the stack,
so the card is about ±4 % of the guide size from empty to full. The app's edge-finding retry covers that.

If unsleeved cards stick on the chute, rebuild with `TILT = 35` (the camera geometry doesn't change).

## Lighting

The phone and the black deck roof over the card, so room light barely reaches it. The jig brings its own light:
an LED strip in a white box behind each diffuser panel.

![phone's view, LEDs on](renders/05_phone_view_leds_on.png)

*What the phone sees with only the LEDs on (render; the phone is hidden because the camera is inside it).*

**What to buy:** a **5 V USB COB LED strip**, 8–10 mm wide, neutral white (4000–5000 K) with high CRI (90+). An
inline USB dimmer/switch helps. Cut two pieces about 75 mm long at the strip's cut marks, and wire them in
parallel to one USB lead (or use two short USB strips). Power them from a USB charger or power bank. COB strips
give a continuous line of light with no dots.

**Why it's laid out like this:**
- **No glare.** The lit panels sit 64 mm to each side. A flat card or sleeve mirrors a light into the lens only if
  the mirror point lands on the card. Seen from the lens 66 mm up, a light 64 mm out and 20–49 mm up mirrors at
  37–49 mm from centre, past the card's 33 mm half-width. So sleeves and foils don't show a hot-spot.
- **The deck stays black.** A shiny sleeve mirrors whatever is right above the card, which is the deck's underside.
  Black there means no veil of glare.
- **Only the top part of each panel is lit** (the box's floor masks the panel below 25 mm). Light from low down
  skims the card and makes its near edge much brighter than its middle. Lit from 20–49 mm up, the card's edges
  are about 1.4× as bright as its centre, which OCR copes with. A fully lit panel would be about 2×.
- **The well has no side walls in the middle,** so they don't shade the card's edges.
- **The phone's torch isn't used** (the app doesn't turn it on). It sits right beside the lens and would put a
  hot-spot in the middle of every sleeved card.

No LEDs to hand? A desk lamp beside the jig, shining at a panel, works too.

## Calibrating

The camera position on a 17 Pro Max in a case isn't published, so the lens offset is estimated. That's what the
shims are for.

1. **Centring.** Put a card in the well and look at the preview.
   - Card sits toward the **chute** end of the guide: add the same thickness to **both end** shims. That
     moves the phone uphill. Card toward the back wall: take thickness out.
   - Card toward the **side-fence** side: take thickness out of the **side** shim. Toward the other side: add it.
   - Each mm of shim moves the card about 1 mm. Combine the 1/2/4/8/12 mm shims to get 0–27 mm.
   - If you end up with less than 5 mm of end shim, the top edge of the deck's camera window can show past the
     phone. Put a strip of black tape over that edge.
2. **Height.** With the card centred, check it against the guide outline.
   - Card **bigger** than the guide: the phone is too low. Add spacers (1 mm is about 1.5 % of the size).
   - Card **smaller** than the guide: take spacers away (4 → 2 + 1, and so on).
   - Use the same stack on all four pillars. Range: 0–7 mm of spacers (the kit has four each of 1, 2 and 4 mm), so −4 to +3 mm from nominal. More than
     7 mm leaves too little of the 9 mm pins in the deck.
3. Scan a few cards in Multi. The name should read first time, with no red "glare" outline.

## If Auto won't focus

On some iOS versions the browser may hold Auto on the main camera instead of switching to macro. Then pick
**Ultra wide (0.5×)** and set Settings → **Card guide size → Small 50 %** (app release 24, PR #23). At this same
66 mm height the ultra wide frame is 66.3 × 34.6 / 13 = 176 mm long, so the card fills 50 % of it. No change
to the jig is needed.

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

## App support

PR #23, "Scan jig support (release 24)", adds a **Jig** toggle:
- it uses the Auto lens, keeps the torch off and starts Multi auto-scan;
- **Calibrate** turns the card's edges into shim and spacer changes, in mm;
- it has guide sizes for the Ultra wide fallback;
- it gives a jig-specific glare hint.

It assumes this jig's 66 mm height and orientation (the picture's top is the chute end).
