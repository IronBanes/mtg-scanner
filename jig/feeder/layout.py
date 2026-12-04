"""Auto-feeder layout: every part, where it sits, and what holds it. The one source of truth.

Nothing else holds a dimension. These all read this file:
  build_feeder.py   the Blender model and the STLs
  check_layout.py   the mechanical check (interference, clearances, shafts, bearings, motors, belts, card path)
  make_docs.py      SCHEMATIC.svg and firmware/feeder/layout.h

Change a number here, then run  python jig/feeder/make_docs.py  (it runs the check first) and rebuild the model.
Plain Python, no Blender, no numpy.

World frame (mm): z = 0 is the table, z up. Cards travel along +x. y is across the machine; +y is the motor side.
The scan station centre is x = y = 0. A card lies with its 63 mm side along x and its 88 mm side along y.
"""
import math
import os

# Printer variant. 'a1' (default): Bambu A1, 256 mm bed: every part in one piece. 'a1mini': Bambu A1 mini, 180 mm bed:
# the base plate, frame and phone deck print in two pieces each (pegged and glued) and the sorter is 7 mm shorter.
# Pick it with the environment variable FEEDER_PRINTER=a1mini (make_docs.py, check_layout.py, build_feeder.py).
PRINTER = os.environ.get('FEEDER_PRINTER', 'a1')
if PRINTER not in ('a1', 'a1mini'):
    raise ValueError('FEEDER_PRINTER must be a1 or a1mini, not %r' % PRINTER)
MINI = PRINTER == 'a1mini'
PRINTER_NAME = 'Bambu A1 mini (180 mm bed)' if MINI else 'Bambu A1 (256 mm bed)'
PRINT_MAX = (176.0, 176.0, 176.0) if MINI else (220.0, 220.0, 250.0)   # usable size, with a margin for the brim
SUFFIX = '_a1mini' if MINI else ''    # SCHEMATIC<suffix>.svg, stl<suffix>/

# ---------------------------------------------------------------------------------------------- primitives
# Pure data. Every shape is solid; a part is (its 'add' shapes) minus (its 'sub' shapes).
def box(x0, x1, y0, y1, z0, z1):
    return ('box', x0, x1, y0, y1, z0, z1)


def cy(x, z, r, y0, y1):          # cylinder along y
    return ('cyl', 'y', x, z, r, y0, y1)


def cz(x, y, r, z0, z1):          # cylinder along z
    return ('cyl', 'z', x, y, r, z0, z1)


def cx(y, z, r, x0, x1):          # cylinder along x
    return ('cyl', 'x', y, z, r, x0, x1)


def tear(x, z, r, y0, y1):        # teardrop hole along y, its point toward -z (the frame prints upside down)
    return ('tear', x, z, r, y0, y1)


def torus(x, z, y, R, r, a0=0.0, a1=360.0):
    """Ring of tube radius r round a y-axis at (x, z), centre-line radius R, in the plane y. Angles in the x-z plane,
    0 = +x, 90 = +z; a0..a1 keeps only that arc."""
    return ('torus', x, z, y, R, r, a0, a1)


PARTS = []


def part(name, kind, mat, add, sub=(), *, group=None, pose=None, swing=None, slide=None, stl=None, label=None,
         desc='', buy=''):
    """kind: 'printed', 'bought', 'ref' (checked, not made: cards, the phone), 'marker' (drawing aid, not checked).
    group: parts that turn together (a shaft and what is fixed to it). pose: (px, pz, deg), the part is turned deg
    about the +y axis through (px, pz) (Blender's rotation sense). swing: angles (deg) it moves through.
    slide: (dx, dy, dz) a drawer travels to come right out."""
    p = dict(name=name, kind=kind, mat=mat, add=list(add), sub=list(sub), group=group, pose=pose, swing=swing,
             slide=slide, stl=stl, label=label, desc=desc, buy=buy)
    PARTS.append(p)
    return p


def get(name):
    for p in PARTS:
        if p['name'] == name:
            return p
    raise KeyError(name)


# ---------------------------------------------------------------------------------------------- key numbers
BED = 85.0                     # top of the card bed. High enough that the drawers under the sorter hold the cards
CARD_W, CARD_L, CARD_T = 63.0, 88.0, 0.31   # unsleeved card: x, y, thickness
HY = CARD_L / 2 + 1.0          # card guide inner face: 1 mm clear each side
LENS_H = 66.0                  # lens above the card (Auto lens, as in the jig)
GATE = 0.45                    # hopper exit gap over the feed roller: one card (0.31), not two (0.62)

CORD = 3.0                     # O-ring cord: belts and roller tyres
HUB_R, FLANGE_R = 14.0, 16.0   # wheel groove bottom, pulley flange
WHEEL_R = HUB_R + CORD         # 17: outside of the O-ring
PITCH_R = HUB_R + CORD / 2     # 15.5: where the belt / tyre surface speed is set
SHAFT_R = 2.5                  # 5 mm steel shafts
BRG_R, BRG_W = 8.0, 5.0        # 625ZZ bearing: 5 bore, 16 outside, 5 wide
POCKET_R = 8.05                # printed pocket: press fit (ream if tight)
COLLAR_R, COLLAR_W = 5.0, 5.0  # 5 mm shaft collar
COUPLER_R, COUPLER_L = 9.5, 25.0   # 5-to-5 mm flexible coupler, 19 x 25

WALL_IN, WALL_OUT = 46.0, 53.0 # frame side walls (both sides), |y|
POCKET_Y0 = WALL_OUT - BRG_W   # 48: bearing pocket floor (the shoulder the bearing sits on)
X0, X1 = -127.5, 80.0          # frame ends
SLAB = 4.0
Z_SLAB0 = BED - SLAB           # 81: underside of the bed

X_GATE = -60.0                 # hopper exit (gate blade's upstream face)
X_ROLL = X_GATE - 2.0          # feed roller axis: its top touches the bottom card right at the gate
X_TAIL, X_HEAD = -40.0, 60.0   # belt pulleys: tail (idler) and head (driven: it pulls the top run)
Z_BELT = BED + 0.5             # belt top: 0.5 mm proud of the bed
Z_PUL = Z_BELT - WHEEL_R       # 68.5: pulley shafts
Z_ROLL = BED + 0.3 - WHEEL_R   # 68.3: feed roller shaft (tyre 0.3 mm proud of the hopper floor)
Y_BELT = 25.0                  # belts at y = +-25
X_STOP = CARD_W / 2            # stop finger face: the card stops centred under the camera
X_SENS, Y_SENS = 26.0, -10.0   # IR card sensor: sees the card only once it is within ~8 mm of the finger
PIV_X, PIV_Z = -22.0, BED - 12.0   # stop-finger servo shaft
FINGER_DOWN = 8.0              # degrees the finger turns from UP (holds the card) to DOWN (below the bed)

HINGE_X = 159.0                # sorter flap hinge, between the two drawers
FLAP_RAMP, FLAP_WALL = 28.0, 90.0   # flap angle above level
FLAP_GOOD, FLAP_PROBLEM = FLAP_RAMP, FLAP_WALL   # rest = ramp: cards slide to the far drawer (GOOD). Bad card:
#                                                  it lifts to a wall and the card drops into the near drawer (PROBLEM)
FLAP_HUB_R, FLAP_T = 4.0, 2.5
_t = math.radians(FLAP_RAMP)
# the ramp's high corner sits 2.5 mm past the bed's end and 1.5 mm under it, so a card leaving the bed lands on it
FLAP_L = math.ceil((HINGE_X + FLAP_HUB_R * math.sin(_t) - (X1 + 2.5)) / math.cos(_t) * 2) / 2
HINGE_Z = round((BED - 1.5) - (FLAP_L * math.sin(_t) + FLAP_HUB_R * math.cos(_t)), 2)
SW0, SW1 = 49.0, 51.5          # sorter side walls, |y|: 0.5 mm outside the drawers
SFLOOR = 3.0                   # sorter floor; both drawers ride on it
SORTER_X1 = 255.0 if MINI else 262.0   # far end of the sorter (open: the GOOD drawer slides out here)
DRAWER_TRAVEL = dict(good=SORTER_X1 - HINGE_X + 2, problem=102.0)   # how far each drawer slides to come right out
BASE_Y = 87.0 if MINI else 95.0  # base plate half-width
# where the A1 mini pieces split, and how they join
SPLIT_BASE_X, SPLIT_FRAME_X, SPLIT_DECK_Y = -20.0, 10.0, 40.0

# light boxes (each side of the station; numbers are for the +y box, the -y one is the same turned round)
LB_X = 43.5                    # half-length along x: clears the motor brackets (x >= 44)
LB_Y0, LB_Y1 = 77.0, 91.0      # open front (toward the card) .. outside of the back wall
LB_DIF0, LB_DIF1 = 78.0, 79.2  # diffuser panel, in grooves near the front
LB_WIN0 = BED + 17.0           # bottom of the lit window (102): its top is the lid
LB_TOP = BED + 55.0            # top of the box (140): under the phone deck (142.8)
LB_LED_Z, LB_LED_L = BED + 36.0, 75.0   # strip centre height (121, 35.5 mm over the card) and length

PILLAR_X, PILLAR_Y = 36.0, 66.0   # pillars clear the shaft ends (|y| <= 58.5)
DT = BED + 0.8 + LENS_H - 5.0  # top of the phone deck (the phone's back; the lens sits ~5 mm inside the case)
ROLLER_TOP_AT_GATE = Z_ROLL + math.sqrt(WHEEL_R ** 2 - (X_GATE - X_ROLL) ** 2)
GATE_Z = round(ROLLER_TOP_AT_GATE + GATE, 3)   # bottom of the gate blade

Y_COUP0 = WALL_OUT + COLLAR_W + 1.0            # 59: coupler starts 1 mm past the collar
Y_COUP1 = Y_COUP0 + COUPLER_L                  # 84
Y_PLATE0 = Y_COUP1 + 0.5                       # 84.5: motor bracket face plate
Y_MOTOR = Y_PLATE0 + 3.0                       # 87.5: motor face (its ears) bolts to the plate's outer side
MOTOR_SHAFT_L = 8.5                            # 28BYJ-48: 5 mm shaft with flats, past a 1.5 mm boss
MOTOR_OFF = 8.0                                # its shaft is 8 mm off the body's centre

# 28BYJ-48 (half-step 4076 steps per output turn at 5 V); both on the +y side, so they turn the same way
STEPS_PER_REV = 4076
MM_PER_STEP = 2 * math.pi * PITCH_R / STEPS_PER_REV
STEP_US = 1200                 # half-step period: ~12 RPM, ~20 mm/s at the belt and tyre surface
MM_PER_S = MM_PER_STEP * 1e6 / STEP_US

# card moves (mm of belt / tyre travel); the firmware gets these through layout.h
CARD_START_X = X_GATE - 1 - CARD_W             # tail of the bottom card in the hopper
FEED_MM = round((X_GATE + 2) - CARD_START_X + 1, 1)      # roller runs until the card's tail is 2 mm out of the gate
SEEK_MM = 60.0                 # belts run at most this far after the roller stops, looking for the card
SETTLE_MM = 14.0               # after the sensor sees the card: carry it onto the finger (belts then slip under it)
EJECT_MM = round((X_HEAD + 2) - (X_STOP - CARD_W) + 8, 1)   # from the finger until the card's tail clears the head
RESULT_TIMEOUT_MS = 12000

PINS = dict(FEED=(13, 12, 14, 27), BELT=(26, 25, 33, 32), STOP_SERVO=18, FLAP_SERVO=19, CARD_SENSOR=34,
            PATCH_GOOD=35, PATCH_PROBLEM=36, BUZZER=23, BUTTON=0)
SERVO_US_PER_DEG = 10.6        # SG90: about 500-2400 us over 180 deg
STOP_UP_US = 1500
STOP_DOWN_US = round(STOP_UP_US + FINGER_DOWN * SERVO_US_PER_DEG)


def roller_motor_x(): return X_ROLL - MOTOR_OFF   # body centre, behind the shaft (toward the hopper)
def head_motor_x(): return X_HEAD + MOTOR_OFF


SHAFTS = {}   # name -> dict(x, z, y0, y1, bearings, fixed (parts clamped to it), motor, coupler)


def _shaft_assembly(key, title, x, z, driven, wheel_names, label):
    y0 = -(WALL_OUT + COLLAR_W + 0.5)
    y1 = (Y_COUP0 + COUPLER_L / 2) if driven else (WALL_OUT + COLLAR_W + 0.5)
    part('Shaft %s' % key, 'bought', 'metal', [cy(x, z, SHAFT_R, y0, y1)], group=key, label=label,
         desc='%s shaft: 5 mm steel, %.0f mm long' % (title, y1 - y0),
         buy='5 mm steel rod (D-shaft or ground), cut to %.0f mm' % (y1 - y0))
    brg = []
    for s in (1, -1):
        a, b = sorted((s * POCKET_Y0, s * WALL_OUT))
        n = 'Bearing %s %s' % (key, '+y' if s > 0 else '-y')
        part(n, 'bought', 'metal', [cy(x, z, BRG_R, a, b)], [cy(x, z, SHAFT_R, a - 0.1, b + 0.1)], label='B',
             desc='625ZZ ball bearing, pressed into the %s frame wall' % ('+y' if s > 0 else '-y'),
             buy='625ZZ bearing (5 x 16 x 5 mm)')
        brg.append(n)
    col = []
    for s in (1, -1):
        a, b = sorted((s * WALL_OUT, s * (WALL_OUT + COLLAR_W)))
        n = 'Collar %s %s' % (key, '+y' if s > 0 else '-y')
        part(n, 'bought', 'metal', [cy(x, z, COLLAR_R, a, b)], [cy(x, z, SHAFT_R, a - 0.1, b + 0.1)], group=key,
             label='C', desc='5 mm shaft collar against the bearing\'s inner ring: stops the shaft sliding',
             buy='5 mm shaft collar with set screw')
        col.append(n)
    SHAFTS[key] = dict(title=title, x=x, z=z, y0=y0, y1=y1, bearings=brg, fixed=list(wheel_names) + col,
                       driven=driven)


# ---------------------------------------------------------------------------------------------- the parts
def _build():
    PARTS.clear()
    SHAFTS.clear()
    motors = (('feed', X_ROLL, Z_ROLL, -1, 'M1'), ('head', X_HEAD, Z_PUL, 1, 'M2'))

    # ---------- BASE PLATE: on the table; pegs locate the frame; pillars hold the phone deck
    add = [box(-130, 83, -BASE_Y, BASE_Y, 0, 4)]
    for x in (-110, 40):
        for s in (1, -1):
            add.append(cz(x, s * 49.5, 1.9, 4, 9))
    for sx in (1, -1):
        for sy in (1, -1):
            add.append(box(sx * PILLAR_X - 5, sx * PILLAR_X + 5, sy * PILLAR_Y - 5, sy * PILLAR_Y + 5, 4, DT - 4))
            add.append(cz(sx * PILLAR_X, sy * PILLAR_Y, 2.5, DT - 4, DT - 0.5))
    sub = [cz(px, s * (LB_Y0 + LB_Y1) / 2, 2.1, 1.0, 4.1) for px in (-30, 30) for s in (1, -1)]   # light-box pegs
    part('Base_plate', 'printed', 'black', add, sub, stl='base_plate.stl', label=1,
         desc='Sits on the table. 4 pegs locate the frame; 4 pillars with pins carry the phone deck; 4 holes take the '
              'light-box pegs')

    # ---------- FRAME: bed, hopper floor, side walls with the 6 bearing pockets. Prints upside down (bed face down)
    add = [box(X0, X1, -WALL_OUT, WALL_OUT, Z_SLAB0, BED),
           box(X0, X1, WALL_IN, WALL_OUT, 4, BED), box(X0, X1, -WALL_OUT, -WALL_IN, 4, BED),
           box(X0, X0 + 4, -WALL_IN, WALL_IN, 4, Z_SLAB0),            # back cross wall
           box(72, X1, -WALL_IN, WALL_IN, 4, 30),                     # front cross beam, under the belts' return run
           box(-52.5, X1, HY, HY + 2.5, BED, BED + 5), box(-52.5, X1, -HY - 2.5, -HY, BED, BED + 5),  # card guides
           box(-35, 1, -0.3, 2.2, BED - 22, Z_SLAB0),                 # stop-finger servo plate
           box(-2, 4, -13, -7, BED - 11, Z_SLAB0)]                    # card-sensor post
    sub = []
    for x, z in ((X_ROLL, Z_ROLL), (X_TAIL, Z_PUL), (X_HEAD, Z_PUL)):
        for s in (1, -1):
            a, b = sorted((s * POCKET_Y0, s * (WALL_OUT + 0.1)))
            sub.append(tear(x, z, POCKET_R, a, b))                     # bearing pocket, open to the outside
            a, b = sorted((s * (WALL_IN - 0.1), s * (POCKET_Y0 + 0.05)))
            sub.append(cy(x, z, 5.0, a, b))                            # shoulder: holds the outer ring, clears the inner
    sub += [box(X_ROLL - 13, X_ROLL + 13, -16.5, 16.5, Z_SLAB0 - 0.1, BED + 0.1),     # feed roller window
            box(X_TAIL - 13, X_HEAD + 13, 20, 30, Z_SLAB0 - 0.1, BED + 0.1),          # belt slots
            box(X_TAIL - 13, X_HEAD + 13, -30, -20, Z_SLAB0 - 0.1, BED + 0.1),
            box(X_SENS - 3.4, X_SENS + 3.4, Y_SENS - 5.6, Y_SENS + 5.6, Z_SLAB0 - 0.1, BED + 0.1),  # sensor window
            box(X_STOP - 1, X_STOP + 6, -8, 8, Z_SLAB0 - 0.1, BED + 0.1),            # stop-finger slot
            box(-20, -5, WALL_IN - 0.1, WALL_OUT + 0.1, 3.9, 14),                    # cable notch (+y wall)
            cz(1, -10, 1.5, BED - 11.1, BED - 6)]                                    # sensor screw pilot
    for s in (1, -1):
        sub.append(cz(-100, s * 47, 2.1, BED - 3.1, BED + 0.1))                     # hopper pegs
        for x in (-110, 40):
            sub.append(cz(x, s * 49.5, 2.1, 3.9, 9.1))                              # base-plate pegs
    for key, x, z, d, _ in motors:
        for bx, bz in ((x - 9, z - 15), (x + 9, z - 15), (x - 12, z + 7.5), (x + 12, z + 7.5)):
            sub.append(cy(bx, bz, 1.7, WALL_IN - 0.1, WALL_OUT + 0.1))             # motor-bracket bolts
    sx0 = PIV_X + 5.2
    for hx in (sx0 - 13.75, sx0 + 13.75):
        sub.append(cy(hx, PIV_Z, 1.0, -0.4, 2.3))                                   # servo screw pilots
    sub.append(box(PIV_X - 6.4, PIV_X + 16.8, -0.4, 2.3, PIV_Z - 6.4, PIV_Z + 6.4))  # servo body passes through
    part('Feeder_frame', 'printed', 'black', add, sub, stl='feeder_frame.stl', label=2,
         desc='The bed the cards slide on, the hopper floor, and both side walls with the 6 bearing pockets. '
              'Print it upside down (bed face on the plate): the pockets are teardrops so they need no supports')

    # ---------- HOPPER, gate blade, stack weight
    add = [box(X0, X0 + 2.5, -49, 49, BED, BED + 50),
           box(X0, -52.5, HY, 49, BED, BED + 50), box(X0, -52.5, -49, -HY, BED, BED + 50)]
    sub = []
    for s in (1, -1):
        add.append(cz(-100, s * 47, 1.9, BED - 3, BED))
        a, b = sorted((s * (HY - 0.1), s * 46.6))
        sub.append(box(X_GATE - 0.1, X_GATE + 2.6, a, b, BED - 0.1, BED + 50.1))     # blade grooves
    part('Hopper', 'printed', 'grey', add, sub, stl='hopper.stl', label=3,
         desc='Walls round the stack (holds 100 cards). Two pegs locate it on the frame; grooves hold the blade')
    part('Gate_blade', 'printed', 'grey',
         [box(X_GATE, X_GATE + 2.5, -46.4, 46.4, GATE_Z, BED + 50),
          box(X_GATE - 1, X_GATE + 3.5, -49, 49, BED + 50, BED + 53)], stl='gate_blade.stl', label=4,
         desc='Slides down the grooves and hangs on the hopper walls. Leaves %.2f mm over the roller: one card. '
              'Paper shims under the hanger raise it; file the edge to lower it' % GATE)
    part('Stack_weight', 'printed', 'grey', [box(X0 + 4.5, X_GATE - 2, -43, 43, BED + 31.3, BED + 43.3)],
         stl='stack_weight.stl', label=5, desc='Sits on the stack and presses the bottom card onto the roller')
    part('Card stack (100)', 'ref', 'card', [box(X0 + 3.5, X_GATE - 1, -CARD_L / 2, CARD_L / 2, BED + 0.3, BED + 31.3)])

    # ---------- FEED ROLLER (shaft 'feed', motor M1)
    add = [cy(X_ROLL, Z_ROLL, HUB_R, -15, 15), cy(X_ROLL, Z_ROLL, PITCH_R, -15, -11.5),
           cy(X_ROLL, Z_ROLL, PITCH_R, -8.5, 8.5), cy(X_ROLL, Z_ROLL, PITCH_R, 11.5, 15)]
    part('Feed_roller', 'printed', 'grey', add, [cy(X_ROLL, Z_ROLL, SHAFT_R, -15.1, 15.1)], group='feed',
         stl='feed_roller.stl', label=6, desc='Hub with two tyre grooves, fixed on the feed shaft. Its tyres stand '
         '0.3 mm above the hopper floor and push the bottom card out under the gate')
    for s in (1, -1):
        part('Tyre %s' % ('+y' if s > 0 else '-y'), 'bought', 'rubber', [torus(X_ROLL, Z_ROLL, s * 10, PITCH_R, 1.5)],
             group='feed', label=7, desc='O-ring tyre in the roller groove', buy='O-ring 26 x 3 mm (ID x cord), NBR')
    _shaft_assembly('feed', 'Feed roller', X_ROLL, Z_ROLL, True, ['Feed_roller', 'Tyre +y', 'Tyre -y'], 8)

    # ---------- BELT CONVEYOR (shafts 'tail' and 'head', motor M2 on 'head')
    for key, x in (('tail', X_TAIL), ('head', X_HEAD)):
        names = []
        for s in (1, -1):
            y = s * Y_BELT
            n = 'Pulley %s %s' % (key, '+y' if s > 0 else '-y')
            part(n, 'printed', 'grey', [cy(x, Z_PUL, HUB_R, y - 4, y + 4), cy(x, Z_PUL, FLANGE_R, y - 4, y - 1.5),
                                        cy(x, Z_PUL, FLANGE_R, y + 1.5, y + 4)],
                 [cy(x, Z_PUL, SHAFT_R, y - 4.1, y + 4.1)], group=key, stl='pulley_x4.stl', label=9,
                 desc='Belt pulley, fixed on the %s shaft' % key)
            names.append(n)
        _shaft_assembly(key, 'Belt %s' % ('idler (tail)' if key == 'tail' else 'drive (head)'), x, Z_PUL,
                        key == 'head', names, 10 if key == 'tail' else 11)
    for s in (1, -1):
        y = s * Y_BELT
        part('Belt %s' % ('+y' if s > 0 else '-y'), 'bought', 'belt',
             [torus(X_TAIL, Z_PUL, y, PITCH_R, 1.5, 90, 270), torus(X_HEAD, Z_PUL, y, PITCH_R, 1.5, -90, 90),
              cx(y, Z_PUL + PITCH_R, 1.5, X_TAIL, X_HEAD), cx(y, Z_PUL - PITCH_R, 1.5, X_TAIL, X_HEAD)],
             group='belt', label=12, desc='O-ring belt round a tail and a head pulley; its top run carries the card',
             buy='O-ring 85 x 3 mm (ID x cord), NBR')

    # ---------- MOTORS M1 (feed) and M2 (belts), on brackets bolted outside the +y wall
    for key, x, z, d, mname in motors:
        bxc = x + d * MOTOR_OFF                              # motor body centre
        xa, xb = min(x - 16, bxc - 6), max(x + 16, bxc + 6)
        add = [box(xa, xb, WALL_OUT, WALL_OUT + 3, z - 24.5, z + 24.5),            # flange on the wall
               box(xa, xb, WALL_OUT + 3, Y_PLATE0, z + 21.5, z + 24.5),            # top arm
               box(xa, xb, WALL_OUT + 3, Y_PLATE0, z - 24.5, z - 21.5),            # bottom arm
               box(xa, xb, Y_PLATE0, Y_MOTOR, z - 24.5, z + 24.5)]                 # face plate
        sub = [cy(x, z, 7.0, WALL_OUT - 0.1, WALL_OUT + 3.1),                      # the shaft + collar pass through
               cy(x, z, 5.0, Y_PLATE0 - 0.1, Y_MOTOR + 0.1)]                       # the motor's boss
        for ex in (x - MOTOR_OFF, x + MOTOR_OFF):     # ear holes both sides of the shaft: one bracket fits M1 and M2
            for ez in (z - 17.5, z + 17.5):
                sub.append(cy(ex, ez, 1.7, Y_PLATE0 - 0.1, Y_MOTOR + 0.1))
        bolts = ((x - 9, z - 15), (x + 9, z - 15), (x - 12, z + 7.5), (x + 12, z + 7.5))
        for bx, bz in bolts:
            sub.append(cy(bx, bz, 1.7, WALL_OUT - 0.1, WALL_OUT + 3.1))
        part('Motor_bracket %s' % mname, 'printed', 'grey', add, sub, stl='motor_bracket_x2.stl', label=13,
             desc='Holds %s on the outside of the +y wall, square to the %s shaft. Print it standing on the face '
                  'plate' % (mname, key))
        for i, (bx, bz) in enumerate(bolts):
            part('Bolt %s %d' % (mname, i + 1), 'bought', 'metal',
                 [cy(bx, bz, 2.75, WALL_IN - 2.5, WALL_IN), cy(bx, bz, 1.5, WALL_IN, WALL_OUT + 5.4),
                  cy(bx, bz, 3.2, WALL_OUT + 3, WALL_OUT + 5.4)], label='S',
                 desc='M3 x 12 bolt (head inside the frame) and nut: bracket to wall', buy='M3 x 12 bolt + M3 nut')
        add = [cy(bxc, z, 14, Y_MOTOR, Y_MOTOR + 19), box(bxc - 3.5, bxc + 3.5, Y_MOTOR, Y_MOTOR + 1, z - 21, z + 21),
               cy(x, z, 4.5, Y_MOTOR - 1.5, Y_MOTOR), cy(x, z, SHAFT_R, Y_MOTOR - 1.5 - MOTOR_SHAFT_L, Y_MOTOR - 1.5),
               box(bxc + d * 13, bxc + d * 19, Y_MOTOR + 1.5, Y_MOTOR + 17.5, z - 8.5, z + 8.5)]
        if d < 0:
            add[-1] = box(bxc - 19, bxc - 13, Y_MOTOR + 1.5, Y_MOTOR + 17.5, z - 8.5, z + 8.5)
        part('Motor %s' % mname, 'bought', 'motor', add,
             [cy(bxc, ez, 2.1, Y_MOTOR - 0.1, Y_MOTOR + 1.1) for ez in (z - 17.5, z + 17.5)], label=mname,
             desc='28BYJ-48 5 V stepper (%s). Its shaft is 8 mm off the body centre; the body sits %s of it' %
                  ('feed roller' if key == 'feed' else 'belts', 'behind' if d < 0 else 'ahead'),
             buy='28BYJ-48 5 V stepper + ULN2003 board')
        for i, ez in enumerate((z - 17.5, z + 17.5)):
            part('Screw %s ear %d' % (mname, i + 1), 'bought', 'metal',
                 [cy(bxc, ez, 2.75, Y_MOTOR + 1, Y_MOTOR + 3), cy(bxc, ez, 1.5, Y_PLATE0 - 2.4, Y_MOTOR + 1),
                  cy(bxc, ez, 3.2, Y_PLATE0 - 2.4, Y_PLATE0)], label='S',
                 desc='M3 x 8 screw and nut: motor ear to the bracket', buy='M3 x 8 screw + M3 nut')
        part('Coupler %s' % mname, 'bought', 'metal', [cy(x, z, COUPLER_R, Y_COUP0, Y_COUP1)],
             [cy(x, z, SHAFT_R, Y_COUP0 - 1, Y_COUP1 + 1)], group=key, label='K',
             desc='Flexible coupler: %s motor shaft to the %s shaft (set screws on the motor shaft\'s flats)' %
                  (mname, key), buy='5 to 5 mm flexible shaft coupler, 19 x 25 mm')
        SHAFTS[key].update(motor='Motor %s' % mname, coupler='Coupler %s' % mname, motor_name=mname)
        SHAFTS[key]['fixed'].append('Coupler %s' % mname)

    # ---------- STATION: stop finger on its servo, card sensor
    sx0 = PIV_X + 5.2
    part('Servo stop', 'bought', 'servo',
         [box(PIV_X - 5.9, PIV_X + 16.3, -13.7, 9, PIV_Z - 5.9, PIV_Z + 5.9),
          box(PIV_X - 10.9, PIV_X + 21.3, 2.2, 4.7, PIV_Z - 5.9, PIV_Z + 5.9),
          cy(PIV_X, PIV_Z, 2.4, 9, 12.5)],
         [cy(hx, PIV_Z, 1.1, 2.1, 4.8) for hx in (sx0 - 13.75, sx0 + 13.75)], label='SV1',
         desc='SG90 servo: turns the stop finger. Through the frame\'s servo plate, 2 tab screws',
         buy='SG90 micro servo (with horns and screws)')
    for i, hx in enumerate((sx0 - 13.75, sx0 + 13.75)):
        part('Screw stop servo %d' % (i + 1), 'bought', 'metal',
             [cy(hx, PIV_Z, 1.0, -0.3, 4.7), cy(hx, PIV_Z, 2.0, 4.7, 6.2)], label='S',
             desc='M2 self-tapping screw (comes with the servo)')
    part('Horn stop', 'bought', 'servo',
         [cy(PIV_X, PIV_Z, 3.5, 9.5, 13), box(PIV_X, PIV_X + 16, 11.5, 13, PIV_Z - 2.5, PIV_Z + 2.5)],
         [cy(PIV_X, PIV_Z, 2.4, 8.5, 14)], group='finger', pose=(PIV_X, PIV_Z, 0.0), swing=[0, FINGER_DOWN],
         label='SV1',
         desc='The servo\'s one-arm horn: the finger lever screws to it')
    part('Stop_finger', 'printed', 'red',
         [box(PIV_X - 4, X_STOP + 3, 13, 17, PIV_Z - 2, PIV_Z + 2),                    # lever
          box(X_STOP, X_STOP + 3, 7, 13, PIV_Z - 2, PIV_Z + 2),                        # cross piece
          box(X_STOP, X_STOP + 3, -7, 7, PIV_Z - 2, BED + 6)],                         # blade
         group='finger', pose=(PIV_X, PIV_Z, 0.0), swing=[0, FINGER_DOWN], stl='stop_finger.stl', label=14,
         desc='Lever on the servo horn. UP (drawn): the blade stands 6 mm over the bed and stops the card. '
              'DOWN: the servo turns it %.0f deg and the blade drops 1.5 mm under the bed' % FINGER_DOWN)
    part('Card sensor TCRT5000', 'bought', 'pcb',
         [box(X_SENS - 2.9, X_SENS + 2.9, Y_SENS - 5.1, Y_SENS + 5.1, BED - 11, Z_SLAB0),
          box(-3, X_SENS + 3, -17, -3, BED - 12.6, BED - 11)],
         [cz(1, -10, 1.6, BED - 12.7, BED - 10.9)], label=15,
         desc='IR reflective sensor looking up through its window: it sees the card when it is at the finger',
         buy='TCRT5000 IR sensor module')
    part('Screw sensor', 'bought', 'metal', [cz(1, -10, 2.75, BED - 15, BED - 12.6), cz(1, -10, 1.5, BED - 12.6, BED - 6)],
         label='S', desc='M3 x 8 screw: sensor board to its post', buy='M3 x 8 screw')
    part('Card at station', 'ref', 'card', [box(-CARD_W / 2, CARD_W / 2, -CARD_L / 2, CARD_L / 2, Z_BELT, Z_BELT + CARD_T)])

    # ---------- PHONE DECK, phone, light-patch clip, light boxes
    add = [box(-55, 55, -70, -27, DT - 4, DT), box(-55, 55, 24, 145, DT - 4, DT),
           box(-55, -24, -27, 24, DT - 4, DT), box(24, 55, -27, 24, DT - 4, DT),
           box(-45, 45, -33, -29, DT, DT + 6), box(41, 45, -29, 30, DT, DT + 4)]
    sub = [cz(sx * PILLAR_X, sy * PILLAR_Y, 2.7, DT - 4.1, DT + 0.1) for sx in (1, -1) for sy in (1, -1)]
    part('Phone_deck', 'printed', 'black', add, sub, stl='phone_deck.stl', label=16,
         desc='Holds the phone camera-down %.0f mm over the card; drops onto the 4 pillar pins. The 48 x 51 mm '
              'window under the phone\'s top end clears all three lenses' % LENS_H)
    part('Phone 17 Pro Max + case', 'ref', 'phone', [box(-41, 41, -29, 138, DT, DT + 12)])
    for i, (x, y) in enumerate([(6, -8), (6, 12), (-11, 2)]):
        part('Lens %d' % i, 'marker', 'phone', [cz(x, y, 7, DT - 0.5, DT + 1)])
    part('Screen', 'marker', 'screen', [box(-38, 38, -26, 135, DT + 12, DT + 12.2)])
    part('Patch GOOD', 'marker', 'green', [box(-30, -16, 112, 126, DT + 12.2, DT + 12.4)])
    part('Patch PROBLEM', 'marker', 'red', [box(16, 30, 112, 126, DT + 12.2, DT + 12.4)])
    part('Sensor_clip', 'printed', 'grey', [box(-50, 50, 108, 130, DT + 13, DT + 18), box(-55, -46, 108, 130, DT, DT + 18),
                                            box(46, 55, 108, 130, DT, DT + 18)], stl='sensor_clip.stl', label=17,
         desc='Holds the two light sensors on the screen patches; black so room light can\'t reach them')
    # Light boxes, one each side of the station: a U channel standing on the base plate (2 pegs), a 75 mm piece of
    # the jig's 8 mm 5 V COB LED strip stuck to the back wall, and a white diffuser that slides down grooves in the
    # end walls. Only the window from LB_WIN0 up to the lid (17..55 mm over the card) is lit: the floor plate masks the
    # rest, as in the jig, so low grazing light doesn't make the near edge of the card brighter than the middle.
    for s in (1, -1):
        def ys(a, b):
            return sorted((s * a, s * b))
        add = [box(-LB_X, LB_X, *ys(LB_Y1 - 2, LB_Y1), 4, LB_TOP),                 # back wall (the strip is on it)
               box(-LB_X, -LB_X + 2, *ys(LB_Y0, LB_Y1), 4, LB_TOP),               # end walls
               box(LB_X - 2, LB_X, *ys(LB_Y0, LB_Y1), 4, LB_TOP),
               box(-LB_X, LB_X, *ys(LB_Y0, LB_Y1), 4, 6),                          # foot
               box(-LB_X, LB_X, *ys(LB_Y0, LB_Y1 - 2), LB_WIN0 - 2, LB_WIN0),     # floor plate: masks below the window
               box(-LB_X, LB_X, *ys(LB_DIF1 + 0.3, LB_Y1), LB_TOP - 2, LB_TOP)]   # lid (behind the diffuser slot)
        add += [cz(px, s * (LB_Y0 + LB_Y1) / 2, 1.9, 1.2, 4) for px in (-30, 30)]  # pegs into the base plate
        sub = [box(-LB_X + 1.1, -LB_X + 2.1, *ys(LB_DIF0 - 0.3, LB_DIF1 + 0.3), LB_WIN0, LB_TOP + 0.1),  # diffuser
               box(LB_X - 2.1, LB_X - 1.1, *ys(LB_DIF0 - 0.3, LB_DIF1 + 0.3), LB_WIN0, LB_TOP + 0.1),   # grooves
               box(-LB_X - 0.1, -LB_X + 2.1, *ys(LB_Y1 - 6, LB_Y1 - 2), LB_LED_Z - 4, LB_LED_Z + 4),  # strip lead out,
               box(LB_X - 2.1, LB_X + 0.1, *ys(LB_Y1 - 6, LB_Y1 - 2), LB_LED_Z - 4, LB_LED_Z + 4)]    # either end
        tag = '+y' if s > 0 else '-y'
        part('Light_box %s' % tag, 'printed', 'white', add, sub, stl='light_box_x2.stl', label=18,
             desc='LED box: stands on the base plate (2 pegs), open toward the card. Print it lying on its back wall')
        part('Diffuser %s' % tag, 'printed', 'white',
             [box(-LB_X + 1.4, LB_X - 1.4, *ys(LB_DIF0, LB_DIF1), LB_WIN0, LB_TOP)], stl='diffuser_x2.stl', label=25,
             desc='White diffuser, 1.2 mm: slides down the light box grooves and sits on its floor plate. Print it '
                  'flat, 100 %% infill')
        part('Light_box LED strip %s' % tag, 'bought', 'led',
             [box(-LB_LED_L / 2, LB_LED_L / 2, *ys(LB_Y1 - 3.5, LB_Y1 - 2), LB_LED_Z - 4, LB_LED_Z + 4)], label='L',
             desc='75 mm of 8 mm 5 V COB LED strip, stuck to the back wall, its lead out through an end-wall notch',
             buy='LED strip: 75 mm of 8 mm 5 V COB strip (jig BOM, items 3, 4, 4a)')

    # ---------- SORTER: frame (floor, side walls, flap + servo) and two slide-out drawers.
    # Near drawer (under the ramp) = PROBLEM, slides out the -y side. Far drawer = GOOD, slides out the far end.
    # The flap and its servo stay in the frame: the drawers come out with the flap in either position.
    hz, hx = HINGE_Z, HINGE_X
    F = SFLOOR
    PX0, PX1 = 83.5, hx - 5.0          # PROBLEM drawer, x
    GX0, GX1 = hx, SORTER_X1 - 1       # GOOD drawer, x
    WY0 = PX1 + 0.3                    # the -y wall starts past the PROBLEM drawer (which slides out under nothing)
    add = [box(83, SORTER_X1, -53, 70, 0, F),                                   # floor
           box(83, SORTER_X1, SW0, SW1, 0, BED - 10),                           # +y wall: flap hub + servo side
           box(WY0, SORTER_X1, -SW1, -SW0, 0, BED - 10),                        # -y wall: flap pivot screw
           box(WY0, GX0 - 0.3, -SW0, SW0, F, F + 4),                            # rib between the drawers
           box(hx - 14, hx + 14, SW1 + 15.8, SW1 + 18.3, 0, hz + 14)]           # flap-servo plate
    tz0 = hz - 5.2
    sub = [cy(hx, hz, FLAP_HUB_R + 0.5, SW0 - 0.1, SW1 + 0.1),                  # flap hub turns in this hole
           cy(hx, hz, 1.7, -SW1 - 0.1, -SW0 + 0.1),                             # pivot screw hole
           box(hx - 6.4, hx + 6.4, SW1 + 15.7, SW1 + 18.4, hz - 16.8, hz + 6.4)]  # servo body passes through
    sub += [cy(hx, tz, 1.0, SW1 + 15.7, SW1 + 18.4) for tz in (tz0 - 13.75, tz0 + 13.75)]
    part('Feeder_sorter', 'printed', 'black', add, sub, stl='feeder_sorter.stl', label=19,
         desc='Butts on the base plate after the bed. Holds the flap (servo on the +y wall, pivot screw in the -y '
              'wall) and the two drawers. Prints floor down, no supports')
    # PROBLEM drawer: open top, low near wall so a card tipping off the bed falls in; finger notch in its front
    add = [box(PX0, PX1, -48.5, 48.5, F, F + 2),
           box(PX0, PX0 + 1.5, -48.5, 48.5, F, F + 9),                          # near wall (low)
           box(PX1 - 1.5, PX1, -48.5, 48.5, F, 32),                             # far wall, under the flap's hub
           box(PX0, PX1, 46.5, 48.5, F, 32),                                    # back (+y)
           box(PX0, PX1, -SW1, -46.5, F, 32)]                                   # front (-y): fills the open side
    part('Drawer_problem', 'printed', 'red', add, [box(108, 129, -SW1 - 0.1, -48.5, 22, 32.1)],
         slide=(0, -DRAWER_TRAVEL['problem'], 0), stl='drawer_problem.stl', label=23,
         desc='PROBLEM drawer (near, under the ramp). Pull it out the -y side by the notch in its front')
    add = [box(GX0, GX1, -48.5, 48.5, F, F + 2),
           box(GX0, GX0 + 2, -48.5, 48.5, F, F + 13),                           # near wall: low, under the hub
           box(GX0, GX1, 46.5, 48.5, F, F + 13), box(GX0, GX1, -48.5, -46.5, F, F + 13),
           box(hx + FLAP_HUB_R + 1, GX1, 46.5, 48.5, F + 13, 60),               # tall sides past the flap's sweep
           box(hx + FLAP_HUB_R + 1, GX1, -48.5, -46.5, F + 13, 60),
           box(GX1 - 5, GX1, -48.5, 48.5, F, 60)]                               # far wall
    part('Drawer_good', 'printed', 'green', add, [box(GX1 - 2, GX1 + 0.1, -15, 15, 46, 60.1)],
         slide=(DRAWER_TRAVEL['good'], 0, 0), stl='drawer_good.stl', label=24,
         desc='GOOD drawer (far end). Pull it straight out the end by the notch in its far wall')
    t = FLAP_RAMP
    sw = [FLAP_RAMP, FLAP_WALL]
    part('Sorter_flap', 'printed', 'blue',
         [box(hx - FLAP_L, hx, -CARD_L / 2, CARD_L / 2, hz + FLAP_HUB_R - FLAP_T, hz + FLAP_HUB_R),
          cy(hx, hz, FLAP_HUB_R, -CARD_L / 2, SW1 + 3)],
         [cy(hx, hz, 1.5, -CARD_L / 2 - 0.1, -CARD_L / 2 + 4)], group='flap', pose=(hx, hz, t),
         swing=sw, stl='sorter_flap.stl', label=20,
         desc='%.0f deg (drawn, rest): a ramp from just past the bed down over the PROBLEM drawer: cards slide into '
              'the GOOD drawer. %.0f deg (bad card only): a wall: the card drops into the PROBLEM drawer'
              % (FLAP_RAMP, FLAP_WALL))
    part('Horn flap', 'bought', 'servo', [cy(hx, hz, 10, SW1 + 3, SW1 + 4.5), cy(hx, hz, 3.5, SW1 + 4.5, SW1 + 7)],
         [cy(hx, hz, 2.4, SW1 + 2.5, SW1 + 7.5)], group='flap', pose=(hx, hz, t), swing=sw,
         label='SV2', desc='The servo\'s round horn, screwed to the end of the flap\'s hub')
    part('Screw flap pivot', 'bought', 'metal', [cy(hx, hz, 2.75, -SW1 - 3, -SW1), cy(hx, hz, 1.5, -SW1, -CARD_L / 2 + 4)],
         group='flap', pose=(hx, hz, t), swing=sw, label='S',
         desc='M3 x 10 screw, threaded into the flap hub: its plain shank turns in the -y wall', buy='M3 x 10 screw')
    part('Servo flap', 'bought', 'servo',
         [cy(hx, hz, 2.4, SW1 + 5, SW1 + 9), box(hx - 5.9, hx + 5.9, SW1 + 9, SW1 + 31.7, hz - 16.3, hz + 5.9),
          box(hx - 5.9, hx + 5.9, SW1 + 13.3, SW1 + 15.8, hz - 21.3, hz + 10.9)],
         [cy(hx, tz, 1.1, SW1 + 13.2, SW1 + 15.9) for tz in (tz0 - 13.75, tz0 + 13.75)], label='SV2',
         desc='SG90 servo: turns the flap. Its body goes through the sorter\'s servo plate', buy='SG90 micro servo')
    for i, tz in enumerate((tz0 - 13.75, tz0 + 13.75)):
        part('Screw flap servo %d' % (i + 1), 'bought', 'metal',
             [cy(hx, tz, 2.0, SW1 + 11.8, SW1 + 13.3), cy(hx, tz, 1.0, SW1 + 13.3, SW1 + 18.3)],
             label='S', desc='M2 self-tapping screw (comes with the servo)')
    part('Good pile', 'marker', 'card', [box(GX0 + 3, GX1 - 6, -CARD_L / 2, CARD_L / 2, F + 2, F + 14)])
    part('Problem pile', 'marker', 'cardb', [box(PX0 + 2.5, PX1 - 2.5, -CARD_L / 2, CARD_L / 2, F + 2, F + 5)])

    # ---------- ELECTRONICS, on the base plate under the frame (below the belts' return run)
    part('ESP32 DevKit', 'bought', 'pcb', [box(-115, -60, -14, 14, 4, 17)], label=21,
         desc='Controller: runs both steppers, both servos and the sensors', buy='ESP32 DevKit V1 (38-pin)')
    part('ULN2003 M1', 'bought', 'pcb', [box(-40, -5, 10, 42, 4, 19)], label=22, desc='Driver board for M1')
    part('ULN2003 M2', 'bought', 'pcb', [box(-40, -5, -42, -10, 4, 19)], label=22, desc='Driver board for M2')


_AX = dict(x=(1, 2), y=(3, 4), z=(5, 6))


def _centre(q, axis):
    """Centre of a cylinder primitive along an axis."""
    k, ax, a, b = q[0], q[1], q[2], q[3]
    if ax == 'y':
        return dict(x=a, z=b, y=(q[5] + q[6]) / 2)[axis]
    if ax == 'z':
        return dict(x=a, y=b, z=(q[5] + q[6]) / 2)[axis]
    return dict(y=a, z=b, x=(q[5] + q[6]) / 2)[axis]


def _split(name, axis, cut, stls, lap=None, pins=(), holes=()):
    """Split a part in two across axis = cut (A below, B above), for a small printer. lap = (z0, zm, z1, ov): the box
    spanning the cut with z0..z1 becomes a half-lap joint ov either side of the cut (A keeps z0..zm, B zm..z1).
    pins: added to A; holes: cut from B (pins sit in them). Both halves keep every hole of the original."""
    p = get(name)
    i0, i1 = _AX[axis]
    A, B = [], []
    for q in p['add']:
        if q[0] == 'box':
            spans = q[i0] < cut < q[i1]
            if lap and spans and (q[5], q[6]) == (lap[0], lap[2]):
                z0, zm, z1, ov = lap
                for lst, lo, hi, za, zb in ((A, q[i0], cut - ov, z0, z1), (A, cut - ov, cut + ov, z0, zm),
                                            (B, cut - ov, cut + ov, zm, z1), (B, cut + ov, q[i1], z0, z1)):
                    r = list(q)
                    r[i0], r[i1], r[5], r[6] = lo, hi, za, zb
                    lst.append(tuple(r))
                continue
            if q[i0] < cut:
                r = list(q)
                r[i1] = min(q[i1], cut)
                A.append(tuple(r))
            if q[i1] > cut:
                r = list(q)
                r[i0] = max(q[i0], cut)
                B.append(tuple(r))
        else:
            (A if _centre(q, axis) < cut else B).append(q)
    a = dict(p, add=A + list(pins), sub=list(p['sub']), stl=stls[0],
             desc=p['desc'] + '. A1 mini: piece A of 2 (split at %s = %.0f)' % (axis, cut))
    b = dict(p, name=name + ' B', add=B, sub=list(p['sub']) + list(holes), stl=stls[1],
             desc=p['desc'] + '. A1 mini: piece B of 2, pegged and glued to piece A')
    k = PARTS.index(p)
    PARTS[k:k + 1] = [a, b]


def _split_for_mini():
    x = SPLIT_BASE_X
    _split('Base_plate', 'x', x, ('base_plate_a.stl', 'base_plate_b.stl'), lap=(0, 2, 4, 7.5),
           pins=[cz(x, y, 1.9, 2, 4) for y in (-40, 40)], holes=[cz(x, y, 2.1, 1.95, 4.1) for y in (-40, 40)])
    x = SPLIT_FRAME_X
    _split('Feeder_frame', 'x', x, ('feeder_frame_a.stl', 'feeder_frame_b.stl'),
           pins=[cx(y, z, 1.9, x, x + 6) for y in (-49.5, 49.5) for z in (20, 65)],
           holes=[cx(y, z, 2.1, x - 0.1, x + 6.4) for y in (-49.5, 49.5) for z in (20, 65)])
    y = SPLIT_DECK_Y
    _split('Phone_deck', 'y', y, ('phone_deck_a.stl', 'phone_deck_b.stl'), lap=(DT - 4, DT - 2, DT, 10),
           pins=[cz(x, y, 1.9, DT - 2, DT) for x in (-25, 25)],
           holes=[cz(x, y, 2.1, DT - 2.05, DT + 0.1) for x in (-25, 25)])


_build()
if MINI:
    _split_for_mini()


def summary():
    return dict(FLAP_L=FLAP_L, HINGE_Z=HINGE_Z, HINGE_X=HINGE_X, GATE_Z=GATE_Z, MM_PER_S=round(MM_PER_S, 1), FEED_MM=FEED_MM,
                EJECT_MM=EJECT_MM, DT=DT)


if __name__ == '__main__':
    print(summary())
    print(len(PARTS), 'parts')
