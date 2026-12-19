# Feeder in the Wokwi simulator

[Wokwi](https://wokwi.com) is a free online electronics simulator with a real ESP32 in it. You can run the feeder's
firmware there, unchanged, on the same pins, before you buy or wire anything.

`diagram.json` holds the wiring. `make_docs.py` writes it from the pin list in `layout.py`, the same list
`firmware/feeder/layout.h` comes from, and `check_layout.py` fails if it's out of date. So the simulator can't be
wired differently from the real machine.

## Open it

1. Go to <https://wokwi.com/projects/new/esp32>. You don't need an account to run it, only to save it.
2. **diagram.json** tab: replace everything with this folder's `diagram.json`.
3. **sketch.ino** tab: replace everything with `firmware/feeder/feeder.ino`.
4. Click the **▾** next to the tabs, choose **New file...**, name it `layout.h`, and paste in
   `firmware/feeder/layout.h`.
5. **Library Manager** tab: click **+** and add **ESP32Servo** (or make a `libraries.txt` file with this folder's
   `libraries.txt` in it).
6. Press the green ▶. The Serial Monitor shows `Feeder ready: ...` when it's running.

Sign in and press **Save** if you want a link to come back to.

## The controls

| In the simulator | Stands for |
|---|---|
| **M1 feed roller**, **M2 belts** | The two 28BYJ-48 motors. Wokwi has no ULN2003 board, so each stepper is wired straight to the board's 4 pins: the same half-step pattern turns it. |
| **stop finger servo**, **flap servo** | The two SG90s |
| **card at sensor** switch | The TCRT5000 under the bed. Right = a card is over it. |
| **left patch lit**, **right patch lit** switches | The two light sensors reading the phone's screen. Right = that patch is lit. |
| **BOOT (start / stop)** button | The DevKit's BOOT button |
| Buzzer | The buzzer |

The phone's signals, as switch positions:

| left | right | means |
|---|---|---|
| on | on | READY: the app is waiting for a card |
| off | off | BUSY: reading a card |
| on | off | GOOD |
| off | on | PROBLEM |

## A run

1. Start with **card at sensor** off, and turn both patch switches on (READY).
2. Press **BOOT**. The monitor shows `calibrated: ...` and the buzzer beeps once.
3. Turn **card at sensor** on: there are cards in the hopper. Both motors turn (the feed), then the belts run on until
   the card reaches the sensor. Leave it on to keep feeding cards. Turn it off to see what happens when the
   hopper runs empty.
4. With the card on the finger, the board waits up to 12 s for the phone's answer:
   - **GOOD:** turn **right patch** off. The stop finger drops, the belts run the card off, and the flap stays down
     (the ramp to the GOOD drawer). The monitor shows `card 1: GOOD`.
   - **PROBLEM:** turn **left patch** off instead. The flap rises to a wall first, then drops back after the card.
   - **No answer:** leave both on. After 12 s it counts as a problem.
5. Put both patches back on (READY) for the next card. Press **BOOT** to stop between cards.

## What it does and doesn't test

It does test the firmware itself: that it compiles on the current ESP32 core, reads its pins, steps the motors in
order, moves the servos and follows the phone's signals. (Running it here first found that the sketch didn't compile
on ESP32 core 3.x.)

It doesn't test anything physical: whether a card actually feeds, the motors' torque, real sensor levels, or power.
The servo angles Wokwi shows are a few degrees off the real ones (it maps pulse widths a little differently).
In a background browser tab, the simulation can slow to a few percent of real time.
