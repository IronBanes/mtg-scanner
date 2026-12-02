# Auto-feeder (concept demo)

Load up to about 100 unsleeved cards into the hopper and press start. The feeder:
1. takes cards one at a time off the bottom of the stack;
2. carries each card under the phone and holds it there;
3. waits for the app to read it;
4. drops it into the **GOOD** bin, or the **PROBLEM** bin if the app couldn't identify it.

**Status: a design demo, not a tested build.** The model, STLs and firmware are complete enough to print and
wire. The feed gap, servo angles and sensor thresholds will need tuning on real parts. The app also needs a
**Feeder mode**, which doesn't exist yet (see "What the app needs").

- Model: `mtg_scan_feeder.blend`, rebuilt by `build_feeder.py`. It reuses the helpers in `../build_jig.py`.
- STLs: `stl/`. Renders: `renders/`. Firmware: `firmware/feeder/feeder.ino` (ESP32, Arduino).

![overview](renders/01_feeder_overview.png)
![card path, lid off](renders/02_card_path_lid_off.png)
![side](renders/03_side.png)
![deck camera window, phone lifted off](renders/05_deck_camera_window.png)

## How it works

**[SCHEMATIC.svg](SCHEMATIC.svg)** labels every part, the card path and the wiring. In the renders, **blue** marks the
moving parts: the sorter flap, the stop finger and their two servos.

```
 hopper ──feed roller──► belts ──► scan station (stop finger) ──► sorter flap ─┬─► GOOD bin (near)
 (100 cards, weighted)   2 O-rings   phone 66 mm above, LEDs       SG90 servo   └─► PROBLEM bin (far)
```

- **Hopper.** The stack sits on the bed with a printed weight on top. A rubber feed roller under the stack
  pushes the bottom card forward under a **gate blade** that leaves a 0.45 mm gap: room for one unsleeved card
  (about 0.3 mm), not two.
- **Conveyor.** Two O-ring belts (one under each long edge of the card) carry it to the scan station. The
  firmware stops the feed roller as soon as the belts have the card, so it can't pull a second one.
- **Scan station.** A servo **stop finger** holds the card centred under the phone. The phone sits camera-down
  66 mm above the card: the same height, lens (Auto) and lighting as the scan jig. A TCRT5000 IR sensor under
  the bed sees when a card has arrived.
- **Sorter.** Past the station there are two bins with a wall between them. A servo flap is hinged on top of that
  wall:
  - flap **up**: it stands on the wall. The card tips off the end of the belts and drops into the near bin,
    **GOOD**; the raised flap stops it going any further;
  - flap **down** (a 25° ramp from the belt end down over the wall): the card slides over the wall into the far
    bin, **PROBLEM**.
- **Controller.** An ESP32 runs both steppers (28BYJ-48 on ULN2003 boards), both servos and the sensors.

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
within 12 s, the firmware counts the card as a PROBLEM, so a stuck app never jams the run.

## What the app needs (follow-up, not done)

A **Feeder mode** in the app, next to the Jig toggle from PR #23:
- draws the two patches (fixed position: the clip sits over the screen's bottom 30 mm, in the two corners)
  and drives them from the scan state above;
- treats "no card read in N seconds" as PROBLEM;
- adds every GOOD card (Multi), including repeats, since each card is physically new;
- keeps the screen awake for the whole run.

Until then the hardware can be tested by hand: show a black screen with white rectangles in the patch spots.

## Parts

| STL | Qty | Colour | Notes |
|---|---|---|---|
| `feeder_base_a.stl` | 1 | matte black | The bed: hopper floor, belt slots, station, pillars. Fits 220 × 220 |
| `feeder_sorter_b.stl` | 1 | any | Bolts on after the station: flap hinge, two bins and the divider |
| `hopper.stl` | 1 | any | Walls round the stack |
| `hopper_gate_blade.stl` | 1 | any | Slides in a slot: shim or file it to set the 0.45 mm gap |
| `stack_weight.stl` | 1 | any | Sits on top of the stack. Add coins or washers if feeding is weak |
| `phone_deck.stl` | 1 | matte black | Holds the phone camera-down over the station, 66 mm up. A 48 × 51 mm camera window under the phone's top end clears all three lenses; the phone covers it |
| `stop_finger.stl` | 1 | any | Press-fits on a servo horn |
| `sorter_flap.stl` | 1 | any | Press-fits on a servo horn |
| `sensor_clip.stl` | 1 | black | Holds the two phototransistors against the screen; black so room light doesn't reach them |
| `light_box_n.stl` | 2 | white | The jig's LED boxes, one each side of the station |

Print settings as for the jig ([../DESIGN.md](../DESIGN.md)): PLA, 0.2 mm layers, 3 walls, 15–20 % infill, no
supports.

## Electronics

Prices are typical, **not checked** for this demo (look them up before you order). All 5 V, no mains wiring.

| Item | Qty | Typical price |
|---|---|---|
| ESP32 DevKit V1 (38-pin) | 1 | $6–10 |
| 28BYJ-48 5 V stepper + ULN2003 driver board | 2 | $8–12 for a 5-pack |
| SG90 micro servo | 2 | $8–10 for a 5–10 pack |
| TCRT5000 IR reflective sensor module | 1 | $5–8 for a 5–10 pack |
| Phototransistor (e.g. PT334-6C or TEPT5600) + 10 kΩ resistor | 2 | $5 for a pack |
| O-rings, Ø50–60 × 2–3 mm, nitrile (belts; size them to the pulleys) | 2 + spares | $8 for an assortment |
| Rubber feed tyre or O-ring for the roller | 1 | (from the assortment) |
| Piezo buzzer (optional) | 1 | $1 |
| 5 V 3 A USB-C or barrel supply, and a breadboard or perfboard with jumper wires | 1 | $10–15 |
| LED strip for the light boxes | as in the jig's [BOM.md](../BOM.md) | |

About **$50–70** for the electronics, plus the jig's LED parts and filament.

### Wiring

| ESP32 pin | Goes to |
|---|---|
| 13, 12, 14, 27 | ULN2003 #1 IN1–IN4 (feed roller) |
| 26, 25, 33, 32 | ULN2003 #2 IN1–IN4 (belts) |
| 18 | Stop finger servo signal |
| 19 | Sorter flap servo signal |
| 34 | TCRT5000 A0 |
| 35 | GOOD phototransistor (emitter to GND via 10 kΩ, read at the emitter) |
| 36 (VP) | PROBLEM phototransistor (same) |
| 23 | Piezo + (optional) |
| 0 (BOOT button) | Start / stop |

Power the steppers and servos from the 5 V supply directly, not from the ESP32's 3.3 V pin, and join all the
grounds. The phototransistor collectors go to 3.3 V (the ESP32's pins aren't 5 V tolerant).

## Running it

1. Flash `firmware/feeder/feeder.ino` with the Arduino IDE (ESP32 core 3.x, library **ESP32Servo**).
2. Put the phone on the deck and the app in Feeder mode, showing READY.
3. Load the hopper face-up, name end toward the station, and put the weight on top.
4. Press **BOOT**. It calibrates the sensors (station empty, patches lit), beeps once, and starts.
5. It stops with two beeps when the hopper is empty, and prints the totals on the serial monitor (115200).
   Three beeps means the app wasn't READY.

## Limits and what to tune

- **Unsleeved cards only.** Sleeves are about 0.5 mm thick and slippery: they need a bigger gate gap and a
  grippier roller. Change `GATE` in `build_feeder.py` or file the blade.
- **Double feeds** are the main risk. If two cards come through, lower the gap a little or add weight. Curled
  cards double-feed more: flatten them first.
- **Foils** curl and shine: expect more PROBLEM cards.
- Throughput is about 4–6 s per card, mostly the app's reading time: a 100-card run takes 7–10 minutes.
- Tune in `feeder.ino`: `STOP_UP`/`STOP_DOWN`, `FLAP_GOOD`/`FLAP_PROBLEM` (servo angles), `STEP_US` (speed),
  `SETTLE_MS`, `RESULT_TIMEOUT_MS`.

## Rebuilding the model

In Blender's Python console:

```python
g = {"__name__": "feeder", "JIG_DIR": r"<repo>/jig"}
exec(open(r"<repo>/jig/feeder/build_feeder.py").read(), g)
g["build"](); g["setup_render"](); g["render_previews"](r"<repo>/jig/feeder/renders")
g["export_stls"](r"<repo>/jig/feeder/stl")
```

`build()` first saves a numbered copy of the open .blend to `versions/` (see `versions/LOG.txt`), so every
earlier design is kept.
