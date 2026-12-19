# Auto-feeder (concept demo)

Load up to about 100 unsleeved cards into the hopper and press start. The feeder:
1. takes cards one at a time off the bottom of the stack;
2. carries each card under the phone and holds it there;
3. waits for the app to read it;
4. slides it into the **GOOD** drawer, or drops it into the **PROBLEM** drawer if the app couldn't identify it.

Both drawers pull out to empty them, without touching the flap, its servo or any wiring.

**Status: a design demo, not a tested build.** The design passes its own mechanical check (below), and the STLs
and firmware are complete enough to print and wire. The feed gap, servo angles and sensor thresholds will still
need tuning on real parts. The app also needs a **Feeder mode**, which doesn't exist yet (see "What the app needs").

![overview](renders/01_feeder_overview.png)
![card path, lid off](renders/02_card_path_lid_off.png)
![side](renders/03_side.png)
![drive train: shafts, bearings, pulleys, belts, couplers, motors](renders/04_drive_train.png)
![deck camera window, phone lifted off](renders/05_deck_camera_window.png)
![sorter with both drawers part way out](renders/06_sorter_drawers.png)

## One source of truth

Every dimension lives in **`layout.py`**. Nothing else holds a number:

| File | Made from layout.py by | What it is |
|---|---|---|
| `SCHEMATIC.svg` | `make_docs.py` | The schematic: side, top and three shaft cross-sections, the station and sorter close-ups, what holds each moving part, the sequence, wiring, parts list and check results. Every shape is a true cut through the parts |
| `firmware/feeder/layout.h` | `make_docs.py` | Pins, distances and servo settings for the firmware |
| `mtg_scan_feeder.blend`, `stl/`, `renders/` | `build_feeder.py` (in Blender) | The 3D model and the print files |
| (pass / fail) | `check_layout.py` | The mechanical check |

So the schematic, the model and the firmware can't drift apart. Don't edit `SCHEMATIC.svg` or `layout.h` by hand.

### The mechanical check

`python jig/feeder/check_layout.py` (needs numpy) checks:

| Rule | What it checks |
|---|---|
| overlap | No two parts share material (sampled every 0.4 mm or finer) |
| spin | Everything that turns clears every fixed part by 0.5 mm; only its own bearings touch it |
| swing | The stop finger and the sorter flap clear everything over their whole travel |
| shafts | Each shaft runs through both walls in two 625ZZ bearings, press-fitted in pockets and seated on shoulders that clear the inner ring, with a collar on each end. Its wheels sit on its axis with a 5 mm bore. A drive shaft reaches its motor through a coupler with at least 10 mm of grip on the shaft and 6 mm on the motor's shaft, coaxial, not touching inside |
| mounts | Each motor sits flat on its bracket and each bracket flat on the wall; every bolt passes through both parts |
| belts | Nothing but the shafts passes through a belt loop (otherwise the belt couldn't be fitted); belt and tyre stretch is 4–12 % |
| card path | The path over the belts is clear with the finger down; the gate gap, measured from the blade's actual edge, passes one card and not two; the finger stands up to stop the card and drops under the bed; the sensor sees the card at the finger; the ramp starts just past the bed and ends over the GOOD drawer; as a wall, the flap leaves the PROBLEM drawer room for a card |
| drawers | Each drawer slides its whole way out clear of everything (0.15 mm), with the flap at rest and as a wall |
| grounded | Every part touches something that leads to the table (nothing floats) |
| printable | Every printed part fits a 220 × 220 × 250 printer |
| up to date | `SCHEMATIC.svg` and `layout.h` were generated from this exact `layout.py` |

CI runs it on every push and pull request. It was also tested by breaking the design on purpose. It caught each
fault: a shaft cut too short for the coupler, a motor 1.5 mm off axis, a missing bearing pocket, a pulley off
its shaft, a pulley rubbing a wall, a gate blade 0.3 mm high, a bracket 2 mm off the wall,
a GOOD drawer whose sides reach under the flap's hub, a PROBLEM drawer wall tall enough to hit the ramp, and a drawer
that can't slide far enough to come out.

## How it works

See **[SCHEMATIC.svg](SCHEMATIC.svg)**. The card travels along +x:

```
 hopper ──feed roller──► 2 O-ring belts ──► stop finger (phone 66 mm above) ──► sorter flap ─┬─► ramp (rest) ─► GOOD drawer (far)
 (100 cards, weighted)   M1                 M2               SV1                SV2          └─► wall (bad card) ─► PROBLEM drawer (near)
```

- **Hopper.** The stack sits on the bed with a printed weight on top. The feed roller's two O-ring tyres stand
  0.3 mm above the floor right at the gate. They push the bottom card out under the **gate blade**, which leaves
  0.45 mm over the tyres: room for one card (0.31 mm), not two.
- **Same speed.** The tyres and the belts are both 15.5 mm in radius at their surface, and both motors step at the
  same rate. So the roller and the belts move the card together at about 20 mm/s, and nothing pulls against the
  stack. The roller keeps pushing until the card is fully out of the hopper (67 mm), then stops.
- **Belts.** Two 85 × 3 O-rings run on 4 printed pulleys on two shafts, 100 mm apart. The head (drive) shaft,
  nearest the sorter, pulls the top run.
- **Stop finger.** An SG90 turns a 55 mm lever. UP, its blade stands 6 mm above the bed and stops the card
  centred under the camera. 8° DOWN, the blade drops 1.6 mm below the bed.
- **Card sensor.** A TCRT5000 looks up through a window just before the finger. It sees the card only once the
  card is within about 8 mm of the finger. The belts then run 14 mm more, so the card squares up on the finger.
- **Sorter.** A flap on an SG90 is hinged between two drawers:
  - **at rest** it is a 28° ramp from just past the end of the bed down over the near drawer, so the card slides into
    the far drawer: **GOOD**. Good cards never move the servo;
  - **for a bad card only** it stands up to 90° as a wall, so the card drops off the end of the bed into the near
    drawer: **PROBLEM**. Then it goes straight back to the ramp.
- **Drawers.** Both ride on the sorter's floor, under the flap's whole swing:
  - the GOOD drawer (95 mm long inside, 57 mm walls) pulls straight out of the far end. Under the ramp's end there
    is 34 mm of stack height, about 109 cards lying flat, and cards pile further along the drawer too. Empty it every
    100 or so;
  - the PROBLEM drawer (68 mm inside) pulls out of the −y side, away from the motors and the flap servo.
  Each has a finger notch at the top of its outer wall. Nothing else holds them, so they lift right out.

### What holds each moving part

All three shafts are 5 mm steel. Each turns in two **625ZZ** bearings, pressed into pockets in the two frame
walls. Each bearing sits on a shoulder that holds its outer ring and clears its inner ring. A **shaft collar** on
each end, against the inner ring, stops the shaft sliding.

- **Feed roller shaft** (130 mm): carries the roller and its two tyres. Its +y end goes into a **5-to-5 mm
  flexible coupler**: 12.5 mm on the shaft, 6.5 mm on the 28BYJ-48's flatted shaft. Motor **M1** bolts to a
  printed bracket (2 × M3), which bolts to the outside of the wall (4 × M3).
- **Belt idler shaft** (117 mm): carries two pulleys; the belts turn it.
- **Belt drive shaft** (130 mm): two pulleys, coupled to **M2** the same way as M1.
- **Stop finger:** a lever screwed to the SG90's horn. The servo passes through a plate under the bed and is held
  by its two tab screws.
- **Sorter flap:** its 8 mm hub turns in a 9 mm hole in the +y wall of the sorter. The SG90's round horn is screwed to the end
  of the hub there. The −y end turns on the plain shank of an M3 screw through the −y wall.

### How the phone and the feeder talk

iOS Safari has no Web Bluetooth or Web Serial, and an https page can't call a plain-http device on the local
network. So the link is **light**: in Feeder mode the app draws two small patches at the bottom of its screen,
and two phototransistors in a clip on the phone deck read them.

| Left patch | Right patch | Meaning |
|---|---|---|
| lit | lit | **READY**: the app is waiting for a card |
| dark | dark | **BUSY**: a card is in view and being read |
| lit | dark | **GOOD**: identified and added |
| dark | lit | **PROBLEM**: no match, glare, or nothing read within the time limit |

The app holds GOOD or PROBLEM until the card has left the view, then shows READY again. If nothing arrives
within 12 s, the firmware counts the card as a PROBLEM, so a stuck app never jams the run. OLED screens dim by
flickering, so each light sensor gets a 1 µF capacitor across its 10 kΩ resistor. The firmware also averages
its readings and never waits more than 1 s for a steady signal.

## What the app needs (follow-up, not done)

A **Feeder mode** in the app, next to the Jig toggle from PR #23:
- draws the two patches (fixed position: the clip sits over the screen's bottom 30 mm, in the two corners)
  and drives them from the scan state above;
- treats "no card read in N seconds" as PROBLEM;
- adds every GOOD card (Multi), including repeats, since each card is physically new;
- keeps the screen awake for the whole run.

Until then the hardware can be tested by hand: show a black screen with white rectangles in the patch spots.

## Parts

Printed: PLA, 0.2 mm layers, 3 walls, 15–20 % infill, **no supports**. Each STL is already turned to its print
orientation.

| STL | Qty | Notes |
|---|---|---|
| `base_plate.stl` | 1 | Matte black. 4 pegs locate the frame; 4 pillars with pins carry the deck |
| `feeder_frame.stl` | 1 | Matte black. The bed, the hopper floor and both walls with the 6 bearing pockets. It prints upside down (bed face down); the pockets are teardrops, so they need no supports. Test a bearing in a pocket first: ream it if it's tight |
| `hopper.stl` | 1 | Pegs into the bed; grooves hold the blade |
| `gate_blade.stl` | 1 | Paper shims under its hanger raise it; filing the edge lowers it |
| `stack_weight.stl` | 1 | Add coins if feeding is weak |
| `feed_roller.stl` | 1 | Two O-ring grooves |
| `pulley_x4.stl` | 4 | |
| `motor_bracket_x2.stl` | 2 | Prints standing on its face plate. Print the same file twice: it has motor-ear holes on both sides of the shaft, so it fits M1 (ears behind) and M2 (ears ahead) |
| `stop_finger.stl` | 1 | Screws to the servo horn |
| `phone_deck.stl` | 1 | Matte black. A 48 × 51 mm camera window under the phone's top end clears all three lenses |
| `sensor_clip.stl` | 1 | Black, so room light doesn't reach the light sensors |
| `light_box_x2.stl` | 2 | White. One each side of the station. Print it lying on its back wall, open side up, as the file is turned |
| `diffuser_x2.stl` | 2 | White, **100 % infill**, flat. 1.2 mm thick: light passes through it evenly. Tracing paper or frosted plastic cut to 84 × 38 mm works too |
| `feeder_sorter.stl` | 1 | Matte black. Floor, side walls and the flap servo plate. Prints floor down |
| `drawer_good.stl` | 1 | The GOOD drawer (green in the renders) |
| `drawer_problem.stl` | 1 | The PROBLEM drawer (red in the renders) |
| `sorter_flap.stl` | 1 | |

Bought (prices are typical, **not checked**: look them up before you order):

| Item | Qty | Typical price |
|---|---|---|
| ESP32 DevKit V1 (38-pin) | 1 | $6–10 |
| 28BYJ-48 5 V stepper + ULN2003 board | 2 | $8–12 for a 5-pack |
| SG90 micro servo (with horns and screws) | 2 | $8–10 for a 5–10 pack |
| 625ZZ bearing (5 × 16 × 5) | 6 | $6–8 for 10 |
| 5 mm steel rod, cut to 130, 117 and 130 mm (377 mm, plus a few mm per cut) | 1 × 400 mm, or 2 × 300 mm | $5–10 |
| 5 mm shaft collar with set screw | 6 | $6–8 for 10 |
| 5-to-5 mm flexible coupler, 19 × 25 | 2 | $6–8 for 2–4 |
| O-ring 85 × 3 mm NBR (belts) and 26 × 3 mm (tyres) | 2 + 2 | $8 for an assortment |
| M3 × 12 bolt + nut (brackets) | 8 | $8 for an M3 kit |
| M3 × 8 screw + nut (motor ears, sensor) | 5 | (same kit) |
| M3 × 10 screw (flap pivot) | 1 | (same kit) |
| TCRT5000 IR sensor module | 1 | $5–8 for 5–10 |
| Phototransistor (PT334-6C or TEPT5600) + 10 kΩ + 1 µF | 2 each | $5 |
| Piezo buzzer (optional) | 1 | $1 |
| 5 V 3 A supply, jumper wires | 1 | $10–15 |
| LED strip: 8 mm 5 V COB, cut into two 75 mm pieces, plus 2 strip connectors and some 2-core wire | the jig's [BOM.md](../BOM.md), items 3, 4 and 4a | about $25 |

About **$105–135** in all, plus filament.

### Printing on an A1 mini (180 mm bed)

The table above is for a 256 mm bed (Bambu A1): `stl/`, `SCHEMATIC.svg`, `mtg_scan_feeder.blend`. A second
version fits a 180 mm bed (Bambu A1 mini): `stl_a1mini/`, `SCHEMATIC_a1mini.svg`, `mtg_scan_feeder_a1mini.blend`.
Make it with `FEEDER_PRINTER=a1mini` set for `check_layout.py`, `make_docs.py` and `build_feeder.py`; the
checker's printable rule then holds every part to 176 mm.

What changes:

- **Three parts print in two pieces**, glued together (CA or epoxy). Pegs on piece A fit holes in piece B.
  - `base_plate_a` + `base_plate_b`: split across x, with a half-lap and 2 pegs. The plate is also 174 mm wide.
    **`base_plate_b` is the one part that needs supports:** its half of the lap is a 15 mm ledge 2 mm above the
    bed. Turn on supports set to *on build plate only* (Bambu Studio finds the ledge by itself). It can't be
    printed upside down, because the deck pillars stand on it.
  - `feeder_frame_a` + `feeder_frame_b`: split across the bed, with 4 pegs through the side walls. Sand the seam
    in the bed flush, since the cards slide over it.
  - `phone_deck_a` + `phone_deck_b`: split across y, with a half-lap and 2 pegs. `phone_deck_b` prints top face
    down, as the file is turned, so its half of the lap lies on the bed.
- **The sorter is 7 mm shorter** (172 mm), so the GOOD drawer is 88 mm inside. It still holds about 100 cards.

Everything else is the same parts, the same firmware settings and the same bought parts.

## Assembly

1. **Bearings.** Press a 625ZZ into each of the 6 wall pockets from outside, until it sits on the shoulder.
2. **Shafts.** Put the O-rings on the pulleys first: once the shafts are in, the belts can't be fitted. Then slide
   each shaft in through one bearing, thread on its pulleys or roller in order, and push it out through the other
   bearing. Set the wheels' screws (or glue them) at the positions in the schematic. Fit a collar on each end
   against the bearing's inner ring, leaving the shaft free to turn with no end play.
3. **Motors.** Bolt each 28BYJ-48 to its bracket (ears on the outside), put a coupler on its shaft (set screw on
   the flat), then bolt the bracket to the +y wall with the coupler sliding onto the shaft. Tighten the coupler last.
4. **Finger and sensor.** Push the stop servo through the plate under the bed, screw its tabs, and fit the finger
   on the horn with the blade UP. Screw the TCRT5000 board to its post, sensor looking up through its window.
5. **Frame onto the base plate** (4 pegs), **hopper** onto the bed (2 pegs), **blade** into its grooves.
6. **Sorter.** Fit the flap: its hub goes through the +y wall hole, then the M3 pivot screw goes through the −y
   wall into the hub. Screw the round horn to the hub end, push the servo's spline into it, and screw the servo's
   tabs to its plate. Butt the sorter against the base plate, then slide in both drawers.
7. **Light boxes.** Stick a 75 mm LED strip along each box's back wall, level with the end-wall notches, and lead
   its wire out through a notch. Slide a diffuser down the grooves until it sits on the ledge. Push each box's two
   pegs into the base plate, one each side of the station, open side facing the card.
8. **Deck** onto the pillar pins, **phone** on the deck, **sensor clip** over the screen's bottom end.

## Wiring

| ESP32 pin | Goes to |
|---|---|
| 13, 12, 14, 27 | ULN2003 #1 IN1–IN4 (M1, feed roller) |
| 26, 25, 33, 32 | ULN2003 #2 IN1–IN4 (M2, belts) |
| 18 | SV1 stop-finger servo signal |
| 19 | SV2 flap servo signal |
| 34 | TCRT5000 A0 (module VCC on **3.3 V**, so A0 can't go above the pin's limit) |
| 35 | GOOD phototransistor (emitter to GND via 10 kΩ ‖ 1 µF, read at the emitter) |
| 36 (VP) | PROBLEM phototransistor (same) |
| 23 | Piezo + (optional) |
| 0 (BOOT button) | Start / stop |

Power the steppers, the servos and both LED strips from the 5 V supply directly, not from the ESP32's 3.3 V pin, and join all the
grounds. The TCRT5000 module's VCC and the phototransistor collectors go to the ESP32's 3.3 V, never 5 V: the
ESP32's pins aren't 5 V tolerant, and the module's A0 output can swing up to its own supply. The motor cables enter
the frame through the notch at the bottom of the +y wall. The ESP32 and the driver boards sit on the base plate
under the belts.

## Running it

To try the firmware before building anything, run it in the free Wokwi simulator: see [wokwi/README.md](wokwi/README.md).

1. Flash `firmware/feeder/feeder.ino` with the Arduino IDE (ESP32 core 3.x, library **ESP32Servo**).
   `layout.h` must be in the same folder.
2. Put the phone on the deck and the app in Feeder mode, showing READY.
3. Load the hopper face-up, name end toward the station, and put the weight on top.
4. Press **BOOT**. It calibrates the sensors (station empty, patches lit), beeps once, and starts.
5. It stops with two beeps when no card reaches the finger (hopper empty or jammed), and prints the totals on the
   serial monitor (115200). Three beeps means the app wasn't READY.

First-run checks:
- if a motor turns backwards, set its `FEED_DIR` or `BELT_DIR` to −1 in `layout.py` and re-run `make_docs.py`;
- the finger should stand up at `STOP_UP_US` and drop at `STOP_DOWN_US`. If the servo was mounted the other way,
  swap them;
- mount the flap's horn so that `write(28)` gives the ramp and `write(90)` the wall.

## Limits and what to tune

- **Unsleeved cards only.** Sleeves are about 0.5 mm thick and slippery: they need a bigger `GATE` and grippier tyres.
- **Double feeds** are the main risk. If two cards come through, lower the blade a little or add weight. Curled
  cards double-feed more: flatten them first.
- **Foils** curl and shine: expect more PROBLEM cards.
- **Lighting**: the deck's pillars stand between the light boxes and the card, so the card's corners get a little
  less light than its middle. If scans show dark corners, put a strip of white tape on the
  pillars' inner faces.
- About 13 s a card (5 s feeding, about 3 s for the app to read, 5 s ejecting): a 100-card run takes about
  20–25 minutes.
- Speed: `STEP_US` in `layout.py`. The 28BYJ-48 tops out at about 15 RPM, so for more speed use bigger wheels
  (`HUB_R`), which also raises the bed.

## Changing the design

1. Edit `layout.py`.
2. `python jig/feeder/make_docs.py`. It runs the check, and writes `SCHEMATIC.svg`, `layout.h` and
   `wokwi/diagram.json` only if the design passes. Fix anything it reports.
3. Open `mtg_scan_feeder.blend` (a saved file: the snapshot below needs one), then in Blender's Python console:

```python
g = {"__name__": "feeder", "JIG_DIR": r"<repo>/jig"}
exec(open(r"<repo>/jig/feeder/build_feeder.py").read(), g)
g["build"](); g["setup_render"](); g["render_previews"](); g["export_stls"]()
```

   This writes `renders/` and `stl/`. **For the A1 mini**, start Blender with `FEEDER_PRINTER=a1mini` set, open
   `mtg_scan_feeder_a1mini.blend` instead, and run the same lines: they write `renders_a1mini/` and `stl_a1mini/`.
   `build()` refuses the other printer's .blend, and the exports refuse the other printer's folders, so the two
   print sets can't get mixed.

`build()` first saves a numbered copy of the open .blend to `versions/` (see `versions/LOG.txt`), so every
earlier design is kept. That only works on a saved file with something in it: in a new, unsaved file there is
nothing to copy, so save before rebuilding into one.
