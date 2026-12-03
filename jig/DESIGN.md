# Scan jig: design and build guide

This is the build-ready reference: what each part does, how to print it, the fits, assembly and the LED wiring.
- [README.md](README.md): the overview (why Auto, the height maths, lighting, calibration).
- [BOM.md](BOM.md): what to buy, with prices and links.

![assembly](renders/01_assembly.png)

## 1. Design summary

| | |
|---|---|
| Phone | iPhone 17 Pro Max in a case (about 82 × 167 × 12 mm), screen up, camera down |
| Lens | **Auto (all lenses)** in the app: 1× framing with macro focus |
| Lens height | 66 mm above the card, measured square to the card |
| Frame at the card | 95.7 × 71.7 mm, so an 88 mm card fills 92 % of the frame height (the app's full guide) |
| Card well | 67 × 92 mm (sleeved cards are 66 × 91); holds a stack about 5 mm high |
| Feed | The jig leans back 30°. A card laid on the chute slides onto the stack and stops on the back wall |
| Light | Two 5 V COB LED strips in white boxes behind white diffuser panels, 64 mm either side of the card, lit 20–49 mm above it |
| Adjustment | Height spacers −4 to +3 mm (0–7 mm of spacers); centring shims 0–27 mm on each axis |
| Fasteners | None: printed pins, tenons and halving joints |
| Size, assembled | About 150 mm wide, 265 mm deep, 160 mm tall |

**App side.** PR #23, "Scan jig support (release 24)", adds a **Jig** toggle that uses the same numbers:
- It picks the Auto lens, keeps the torch off and starts Multi auto-scan.
- **Calibrate** reads the card's edges and tells you, in mm, how much end shim, side shim and spacer to change
  (it uses the 66 mm height).
- Its **Small 50 %** guide size lets the Ultra wide lens work at this same height:
  66.3 × 34.6 / 13 = 176 mm of frame, and 88 / 176 = 50 %.

## 2. Parts and print settings

Everything is PLA, 1.75 mm, 0.4 mm nozzle, 0.2 mm layers. **No supports on any part.** No brim, except on the base
if its corners lift. Each STL is already laid in its print orientation and centred.

| Part (STL) | Qty | Colour | Orientation (as exported) | Walls / infill | Notes |
|---|---|---|---|---|---|
| Base (`base.stl`) | 1 | matte black | Plate down, pillars up | 3 / 20 % gyroid | 150 × 205 × 68 mm, the longest print. No ironing: a slightly rough floor is less shiny. Matte filament matters here, because the bed is what the camera sees round the card |
| Deck (`deck_phone_cradle.stl`) | 1 | matte black | Flat, fences up | 3 / 15 % | 144 × 212 mm. Its underside must be black: it's what a glossy sleeve mirrors |
| Chute (`chute.stl`) | 1 | any | Floor down, rails up | 3 / 15 % | The tenons print flat on the bed. Don't sand across the slide direction |
| Diffuser panel (`diffuser_panel_x2.stl`) | **2** | white | Flat | 100 % solid, 0.2 mm layers | 1.2 mm thick. Print both at once. Use the same filament for both, so they light the same |
| Light box (`light_box_x2.stl`) | **2** | white | On its outer wall, open side up | 3 / 15 % | The same part is used on both sides (turn it end for end). Cable notches at both ends |
| Stand wedge (`stand_wedge_x2.stl`) | **2** | any | Flat | 3 / 20 % | 205 × 94 mm, with the pegs lying flat |
| Stand tie bar (`stand_tie_bar_x2.stl`) | **2** | any | Flat, slots up | 3 / 20 % | |
| Height spacers (`height_spacers_kit.stl`) | 1 | any | Flat | 100 % | 4 each of 1, 2 and 4 mm |
| Centring shims (`centring_shims_kit.stl`) | 1 | any | Flat | 100 % | Side shims 77 × 4 mm; end shims 25 × 8 mm, two of each. All in 1, 2, 4, 8 and 12 mm thicknesses |

**Print order:**
1. The spacers kit: small, and it shows whether your Ø5.4 holes come out right.
2. The base. Test the spacers on its pins.
3. The deck.
4. Everything else.

## 3. Tolerances and fits

| Joint | Male | Female | Clearance | If it's too tight |
|---|---|---|---|---|
| Pillar pin → spacer / deck hole | Ø5.0 pin | Ø5.4 hole | 0.4 mm on the diameter | Run a 5.5 mm drill through the hole by hand |
| Stand peg → base socket | Ø5.0 × 5.5 mm | Ø5.4 × 6 mm | 0.4 mm on the diameter, 0.5 mm deep | Same |
| Chute tenon → base mortise | 4.0 × 4.0 × 8 mm | 4.4 × 4.4 × 8.4 mm | 0.2 mm per side | Sand the tenons |
| Diffuser → groove | 1.2 mm panel | 1.6 mm groove | 0.2 mm per side | Sand the panel's edges |
| Wedge → tie-bar slot | 6.0 mm wedge | 6.4 mm slot | 0.2 mm per side | File the slot |
| Card → well and chute | 66 × 91 sleeved | 67 × 92 | 0.5 mm overall | (Fixed: card size) |
| Chute rail → well guide | Inner faces flush at x = ±33.5 | | 0 | **File off any step**, or cards catch on it |
| Light box → panel and pillar | | | 0.4 mm to the panel, 0.2 mm to the pillar and post | |

These assume a printer that prints holes about 0.1–0.2 mm undersize, which is common. If yours runs tight, ream
the individual holes (a 5.5 mm drill by hand). **Don't scale whole parts:** scaling the deck or stand moves the
holes and pegs apart, and they no longer line up with the base's pins and sockets.

## 4. Assembly

Lay out the parts and check every joint by hand before you go on.

1. **Stand.** Slide the two wedges into the tie bars' slots (halving joints), long sloping edge up. Stick a
   rubber foot under each wedge's bottom edge near each end (4 feet), so the jig doesn't creep when you feed cards.
2. **Base.** Lower the base onto the wedges: the four pegs go into the sockets under the pillars. The open end of
   the card well (no back wall) goes at the **high** end.
3. **Chute.** Push its two square tenons into the slots in the base's high end until it seats. Run a card down it
   and check it drops cleanly onto the floor of the well.
4. **Diffusers.** Slide a white panel down into the grooves between each front pillar and the post behind it.
5. **LEDs.** Fit the strips into the light boxes (section 5), then stand each box on the base behind its panel,
   between the pillar and the post, with the lid lying over the panel's top edge. Lead the wires out through a
   cable notch and under the deck.
6. **Spacers.** Put one **4 mm** spacer on each of the four pins.
7. **Deck.** Drop the deck onto the pins, fences up, with the fence that has the cable gap at the **low** end.
8. **Shims.** Put the two **12 mm end shims** against the bottom fence, one each side of the cable gap. Put the
   **12 mm side shim** against the long side fence.
9. **Phone.** Lay it screen-up, camera end uphill, sitting on the end shims and against the side shim. Plug in
   the charger through the gap if you like.

Then calibrate (README, "Calibrating", or the app's **Calibrate** button) and scan.

## 5. LED wiring

```
USB charger ──USB plug── strip piece A (75 mm, right box)
                         │ its cut end: strip-to-wire connector #1
                         │ + (red) ──────────┐
                         │ − (black) ────┐   │      under the deck, about 15 cm
                         │               │   │
                         strip piece B (75 mm, left box)
                         its start: strip-to-wire connector #2
                         + (red) ────────┼───┘  (join + to +)
                         − (black) ──────┘      (join − to −)
```

The two pieces are wired **in parallel**: each gets the full 5 V.

1. **Cut.** From the USB end of the strip, cut **piece A** at the cut mark nearest 75 mm (it keeps the USB lead).
   Cut **piece B**, the next 75 mm (three 25 mm segments on most 5 V COB strips). Cut straight through the middle
   of the copper pads. Check BOM.md, "Check before you cut", first.
2. **Mark polarity.** The pads are printed **+5V** and **GND** (or + and −). Put connector #1 on piece A's cut
   end, and connector #2 on piece B's start (the end that had the + / − markings facing piece A). Press the strip
   fully into each connector so both pads sit under the contacts. Close the lid, or tighten the screws on the
   HitLights type.
3. **Join.** Join red to red and black to black: two lever nuts, or solder and heat-shrink, or twist and tape.
4. **Test.** Plug in the USB before you stick anything down. Both pieces should light evenly. If piece B stays
   dark, its connector is backwards (+ to −) or not pressed home.
5. **Mount.** Peel the strip's backing. Stick each piece on the inside of a light box's **outer wall**, centred
   along its length, about halfway up the cavity (level with the cable notches, about 20 mm below the lid), with
   the LEDs facing the open side.
6. **Route.** Bring the USB lead out of one box's notch at the low end and down the back of the stand.
   Bring the join wire across under the deck, between the low pillars, clear of the camera's view of the card.
7. **Power.** Any USB charger or power bank works: about 1.2 W, 0.25 A. With the optional dimmer, plug it between
   the charger and the strip.

**Safety:** it's 5 V USB, so there's no mains wiring. Keep the bare cut ends inside the connectors.

## 6. Checks before first use

- [ ] A sleeved card slides from the top of the chute to the back wall on its own (if not: sand the chute floor, or
      rebuild with `TILT = 35` in `build_jig.py`).
- [ ] Ten cards stack without the top card catching on the chute lip.
- [ ] With the LEDs on and the room dark, the app shows the card evenly lit, with no bright spot on a sleeved card.
- [ ] Calibrate shows "Ends ✓ / Sides ✓ / Height ✓" (or adjust the shims and spacers as it says).
- [ ] In Multi with Jig on, two copies of the same card slid in one after the other are both added.

## 7. Changing the design

`build_jig.py` rebuilds everything from the numbers at its top (`P`, `TILT`). Open `mtg_scan_jig.blend` (or save
the file first), then in Blender's Python console:

```python
g = {"__name__": "jig"}; exec(open(r"<repo>/jig/build_jig.py").read(), g)
g["build"](); g["setup_render"](); g["render_previews"](r"<repo>/jig/renders")
g["render_phone_view"](r"<repo>/jig/renders"); g["export_stls"](r"<repo>/jig/stl")
```

**Old versions are kept.** `build()` first saves a numbered copy of the open .blend to `versions/`
(`mtg_scan_jig_v001.blend`, `_v002` ...) and adds a line to `versions/LOG.txt`, so a rebuild keeps the design it
replaces. This needs a saved file with at least one object: an unsaved or empty file has nothing to copy, and
`build()` skips the snapshot. `v001` is the first flat jig; `v002` is the tilted jig with the chute and LED boxes.

Common changes:
- a different phone: the side fence (`fence_x`), bottom fence (`fence_y`) and window in `build()`;
- a different lens: `pillar_top` (the height);
- unsleeved-only cards: `well_w` / `well_l` (64 × 89);
- slower sliding cards: `TILT`.
