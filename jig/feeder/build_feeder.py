"""Auto-feeder and sorter for the MTG Scanner jig: a concept demo, modelled in Blender (mm).

Run inside Blender:
    g = {"__name__": "feeder"}; exec(open(r"<repo>/jig/feeder/build_feeder.py").read(), g)
    g["build"](); g["setup_render"](); g["render_previews"](r"<repo>/jig/feeder/renders"); g["export_stls"](r"<repo>/jig/feeder/stl")

Card path, along +X: hopper (100 cards, bottom feed) -> two-belt conveyor -> scan station under the phone (a servo
finger stops the card there) -> sorter flap -> GOOD bin (flap up: the card tips off the belts into the near bin)
or PROBLEM bin (flap down as a ramp: the card slides over the divider into the far bin).
World frame: z = 0 is the table; the card bed is at z = BED; the station centre is x = y = 0. The card travels
sideways (along its 63 mm width), so its 88 mm length lies along Y, which is the phone's long axis.

Parts made of several boxes are joined, not booleaned. Slicers merge overlapping shells in one object, but run
"repair" on the STL if your slicer complains.
"""
import bpy, math, os
from mathutils import Matrix, Vector

_here = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else None
H = {}
exec(open(os.path.join(os.path.dirname(_here) if _here else JIG_DIR, 'build_jig.py'), encoding='utf-8').read(), H)  # noqa: F821
box, cyl, join, mat, setmat, _coll, _move = H['box'], H['cyl'], H['join'], H['mat'], H['setmat'], H['_coll'], H['_move']
snapshot = H['snapshot']

BED = 75.0            # card bed (top of the deck plate); belts stand 0.5 mm proud. High, so the bins below the
                      # flap hold 100 cards
CARD = (63.0, 88.0)   # unsleeved card, X x Y in the machine
LENS_H = 66.0         # lens above the card, as in the jig
GATE = 0.45           # hopper exit gap: more than one card (0.31), less than two (0.62)
FLAP_DOWN = 25.0      # PROBLEM: the flap lies as a ramp this steep, from the belt end down over the divider
FLAP_L = 76.0         # flap length: hinge on the divider top to just past the belt end
HINGE = (126.0, 42.0) # flap hinge (x, z): on top of the divider. GOOD: the flap stands up here as a wall


def build():
    snapshot("before build()")  # keeps the design this rebuild replaces: versions/<name>_vNNN.blend
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    sc.unit_settings.system, sc.unit_settings.scale_length, sc.unit_settings.length_unit = 'METRIC', 0.001, 'MILLIMETERS'
    CP, CR, CE = _coll('Printable'), _coll('Reference (not printed)'), _coll('Electronics (bought)')
    M = dict(
        black=mat('Matte black PLA', (0.02, 0.02, 0.022), 0.85),
        grey=mat('Grey PLA', (0.35, 0.35, 0.37), 0.7),
        blue=mat('Blue PLA', (0.1, 0.25, 0.55), 0.6),
        green=mat('Green PLA', (0.1, 0.5, 0.2), 0.6),
        red=mat('Red PLA', (0.7, 0.1, 0.08), 0.6),
        white=mat('White PLA', (0.9, 0.9, 0.88), 0.6, trans=0.4),
        rubber=mat('Rubber', (0.05, 0.05, 0.05), 0.9),
        metal=mat('Steel', (0.6, 0.6, 0.62), 0.3),
        pcb=mat('PCB', (0.05, 0.3, 0.12), 0.5),
        motor=mat('Motor', (0.75, 0.75, 0.78), 0.4),
        servo=mat('Servo', (0.1, 0.2, 0.7), 0.5),
        phone=mat('Phone case', (0.05, 0.07, 0.12), 0.5),
        screen=mat('Screen', (0.01, 0.01, 0.01), 0.1, emit=(0.15, 0.35, 0.6)),
        card=mat('Card face', (0.55, 0.15, 0.08), 0.5),
        cardb=mat('Card back', (0.25, 0.15, 0.08), 0.6),
        table=mat('Table', (0.55, 0.45, 0.35), 0.8),
    )
    cw, cl = CARD
    hy = cl / 2 + 1.0           # guide inner face (1 mm clearance per side)

    def part(name, pieces, m, c=CP):
        o = join(pieces, name) if len(pieces) > 1 else pieces[0]
        o.name = name
        setmat(o, m)
        return o

    pupil = BED + 0.8 + LENS_H     # lens entrance pupil, 66 mm over the card
    dt = pupil - 5.0               # top of the phone deck = the phone's back (lens ~5 mm inside the case lip)
    rx = -158.0 + cw + 2.0 - 14    # feed roller axis x (14 mm behind the hopper exit)
    bz = BED - 3.5                 # underside of the bed

    # ---------- BASE A: plate, raised bed, card guides, pillars for the phone deck. Every piece touches the next.
    pa = [box('a', -162, 55, -95, 95, 0, 4, CP),
          box('a', -160, 55, -50, -47, 4, BED, CP), box('a', -160, 55, 47, 50, 4, BED, CP),       # bed side walls
          # hopper floor: solid, with a hole for the feed roller
          box('a', -160, rx - 11, -50, 50, bz, BED, CP), box('a', rx + 11, -82, -50, 50, bz, BED, CP),
          box('a', rx - 11, rx + 11, -50, -16, bz, BED, CP), box('a', rx - 11, rx + 11, 16, 50, bz, BED, CP),
          # conveyor bed, x -82..55: belt slots at y +-25; outer strips hang on the side walls
          box('a', -82, 55, -50, -28, bz, BED, CP), box('a', -82, 55, 28, 50, bz, BED, CP),
          # middle strip, joined to the hopper floor at x -82, with a window for the card sensor (x, y +-5) and a
          # slot for the stop finger (x 31.5..36, y +-8); two posts hold it up from the plate
          box('a', -82, -5, -22, 22, bz, BED, CP), box('a', -5, 5, -22, -5, bz, BED, CP),
          box('a', -5, 5, 5, 22, bz, BED, CP), box('a', 5, 31.5, -22, 22, bz, BED, CP),
          box('a', 31.5, 36, -22, -8, bz, BED, CP), box('a', 31.5, 36, 8, 22, bz, BED, CP),
          box('a', 36, 55, -22, 22, bz, BED, CP),
          box('a', -42, -38, -6, 6, 4, bz, CP), box('a', 42, 46, -6, 6, 4, bz, CP)]
    for s in (-1, 1):                                                                              # card guides
        pa.append(box('a', -88, 55, s * hy if s > 0 else -hy - 2.5, s * hy + 2.5 if s > 0 else -hy, BED, BED + 5, CP))
    for x in (-45, 45):
        for y in (-62, 62):
            pa.append(box('a', x - 5, x + 5, y - 5, y + 5, 4, dt - 4, CP))                       # deck pillars, up to the deck
    base_a = part('Feeder_base_A', pa, M['black'])

    # ---------- HOPPER (bottom feed) and its gate blade
    hx0, hx1 = -158.0, -158.0 + cw + 2.0
    hp = [box('h', hx0 - 2.5, hx1 + 2.5, -hy - 2.5, -hy, BED, BED + 50, CP),
          box('h', hx0 - 2.5, hx1 + 2.5, hy, hy + 2.5, BED, BED + 50, CP),
          box('h', hx0 - 2.5, hx0, -hy, hy, BED, BED + 50, CP)]
    hopper = part('Hopper', hp, M['grey'])
    gate = part('Hopper_gate_blade', [box('g', hx1, hx1 + 2.5, -hy, hy, BED + 0.5 + GATE, BED + 50, CP),
                                      box('g', hx1 - 1, hx1 + 2.5, -hy - 2.5, hy + 2.5, BED + 50, BED + 53, CP),  # hangs on the walls
                                      box('g', hx1 + 2.5, hx1 + 8, -10, 10, BED + 45, BED + 53, CP)], M['grey'])
    weight = part('Stack_weight', [box('w', hx0 + 2, hx1 - 2, -hy + 2, hy - 2, BED + 30, BED + 42, CP)], M['grey'])
    for i in range(30):   # a stack of cards in the hopper
        c = box('Card stack (ref) %d' % i, hx0 + 1, hx1 - 1, -cl / 2, cl / 2, BED + i * 1.0, BED + (i + 1) * 1.0, CR)  # on the hopper floor, no gaps
        setmat(c, M['cardb'] if i % 2 else M['card'])
    # feed roller (bought tyre on a printed hub), under the hopper floor, near the exit
    fr = cyl('Feed roller (ref)', 0, 0, -15, 15, 10, CE)
    fr.rotation_euler = (math.pi / 2, 0, 0)
    fr.location = (rx, 0, BED + 0.3 - 10)
    setmat(fr, M['rubber'])
    rs = cyl('Shaft 5 mm: feed roller (ref)', 0, 0, -50, 50, 2.5, CE)
    rs.rotation_euler = (math.pi / 2, 0, 0)
    rs.location = (rx, 0, BED + 0.3 - 10)
    setmat(rs, M['metal'])

    # ---------- CONVEYOR: two O-ring belts over printed pulleys
    for x in (-75.0, 52.0):
        sh = cyl('Shaft 5 mm (ref)', 0, 0, -50, 50, 2.5, CE)
        sh.rotation_euler = (math.pi / 2, 0, 0)
        sh.location = (x, 0, BED - 7)
        setmat(sh, M['metal'])
        for y in (-25, 25):
            p = cyl('Pulley', 0, 0, -3, 3, 6.5, CP)
            p.rotation_euler = (math.pi / 2, 0, 0)
            p.location = (x, y, BED - 7)
            setmat(p, M['grey'])
    for y in (-25, 25):
        b = box('Belt top run (ref)', -75, 52, y - 1, y + 1, BED - 0.5, BED + 0.5, CE)
        setmat(b, M['rubber'])

    # ---------- STATION: card being scanned, stop finger (servo), card sensor
    card = box('Card at station (ref)', -cw / 2, cw / 2, -cl / 2, cl / 2, BED + 0.5, BED + 0.8, CR)
    setmat(card, M['card'])
    # finger rises through its slot in the bed; its arm runs back to the servo, which hangs under the bed
    finger = part('Stop_finger', [box('f', cw / 2 + 1, cw / 2 + 4, -7, 7, bz - 12, BED + 6, CP),
                                  box('f', 24, cw / 2 + 4, -4, 4, bz - 12, bz - 9, CP)], M['red'])
    sv1 = box('Servo SG90: stop finger (ref)', 4, 27, -6, 6, bz - 22, bz, CE)
    setmat(sv1, M['servo'])
    tc = box('TCRT5000 card sensor (ref)', -5, 5, -5, 5, bz - 8.5, bz, CE)     # looks up through its window
    setmat(tc, M['pcb'])

    # ---------- PHONE DECK and phone, lens 66 mm over the card
    # camera window x +-24, y -27..24: the lens cluster sits 21-41 mm from the phone's top edge (y -29), so this
    # clears every lens, and the phone body covers the window so no room light gets in
    deck = part('Phone_deck', [box('d', -55, 55, -70, -27, dt - 4, dt, CP), box('d', -55, 55, 24, 145, dt - 4, dt, CP),
                               box('d', -55, -24, -27, 24, dt - 4, dt, CP), box('d', 24, 55, -27, 24, dt - 4, dt, CP),
                               box('d', -45, 45, -33, -29, dt, dt + 6, CP),        # top-end fence
                               box('d', 41, 45, -29, 30, dt, dt + 4, CP)], M['black'])
    ph = box('Phone 17 Pro Max + case (ref)', -41, 41, -29, 138, dt, dt + 12, CR)
    bv = ph.modifiers.new('bevel', 'BEVEL')
    bv.width, bv.segments, bv.limit_method = 6, 6, 'ANGLE'
    setmat(ph, M['phone'])
    for i, (x, y) in enumerate([(6, -8), (6, 12), (-11, 2)]):   # approximate lens positions (as in the jig)
        setmat(cyl('Lens %d (ref, approx)' % i, x, y, dt - 0.5, dt + 1, 7, CR), M['phone'])
    setmat(box('Screen (ref)', -38, 38, -26, 135, dt + 12, dt + 12.2, CR), M['screen'])
    # result patches the app shows (feeder mode) and the light-sensor clip that reads them
    setmat(box('Patch GOOD (ref)', -30, -16, 112, 126, dt + 12.2, dt + 12.4, CR), M['green'])
    setmat(box('Patch PROBLEM (ref)', 16, 30, 112, 126, dt + 12.2, dt + 12.4, CR), M['red'])
    clip = part('Sensor_clip', [box('k', -50, 50, 108, 130, dt + 13, dt + 18, CP),
                                box('k', -55, -46, 108, 130, dt, dt + 18, CP),
                                box('k', 46, 55, 108, 130, dt, dt + 18, CP)], M['grey'])

    # ---------- LIGHTS: light boxes along both long sides of the card (glare-free at 80 mm out)
    for s in (-1, 1):
        y0, y1 = sorted((s * 78, s * 90))
        lb = part('Light_box_' + ('N' if s > 0 else 'S'), [box('l', -42, 42, y0, y1, 4, BED + 54, CP)], M['white'])
        dif = box('Diffuser (lit part) %s' % s, -40, 40, s * 77.5 - 0.6, s * 77.5 + 0.6, BED + 20, BED + 49, CP)
        setmat(dif, M['white'])

    # ---------- BASE B: sorter. Near bin = GOOD, far bin = PROBLEM; the flap is hinged on top of the divider.
    hinge, (hx, hz) = 57.0, HINGE
    pb = [box('b', 55, 200, -95, 95, 0, 4, CP),
          box('b', 55, hinge, -hy - 2.5, hy + 2.5, 4, BED - 2, CP),        # good bin back wall, under the hinge
          box('b', hx - 2, hx + 2, -hy - 2.5, hy + 2.5, 4, hz - 3, CP),       # divider between the bins
          box('b', 194, 198, -hy - 2.5, hy + 2.5, 4, BED - 15, CP)]         # far end wall
    for s in (-1, 1):
        y0, y1 = sorted((s * hy, s * (hy + 2.5)))
        pb.append(box('b', hinge, 198, y0, y1, 4, BED - 15, CP))
    sorter = part('Feeder_sorter_B', pb, M['black'])
    # The flap pivots on the divider top and reaches back toward the belts.
    # PROBLEM (drawn solid): lowered FLAP_DOWN deg to a ramp whose high end sits just under the belt end, so the card
    #   leaves the belts onto it and slides over the divider into the far bin.
    # GOOD (wireframe): swung up to stand on the divider like a wall. Nothing holds the card at the belt end, so it
    #   tips off into the near bin, and the wall stops it carrying on into the far bin.
    flap = box('Sorter_flap', -FLAP_L, 0, -hy + 1, hy - 1, -2.5, 0, CP)
    flap.matrix_world = Matrix.Translation((hx, 0, hz)) @ Matrix.Rotation(math.radians(FLAP_DOWN), 4, 'Y')
    setmat(flap, M['blue'])
    ghost = box('Sorter_flap GOOD position (ref)', -FLAP_L, 0, -hy + 1, hy - 1, -2.5, 0, CR)
    ghost.matrix_world = Matrix.Translation((hx, 0, hz)) @ Matrix.Rotation(math.radians(90), 4, 'Y')
    setmat(ghost, M['blue'])
    ghost.display_type = 'WIRE'
    sv2 = box('Servo SG90: flap (ref)', hx - 6, hx + 6, hy + 2.5, hy + 25.5, hz - 12, hz + 10, CE)  # on the side wall
    setmat(sv2, M['servo'])
    for i in range(6):
        setmat(box('Good pile (ref) %d' % i, 60, hx - 3, -cl / 2, cl / 2, 4 + i, 5 + i, CR), M['card'])
    for i in range(3):
        setmat(box('Problem pile (ref) %d' % i, hx + 3, 192, -cl / 2, cl / 2, 4 + i, 5 + i, CR), M['cardb'])

    # ---------- motors and electronics (bought)
    m1 = cyl('28BYJ-48: feed roller (ref)', 0, 0, 0, 19, 14, CE)
    m1.rotation_euler = (math.pi / 2, 0, 0)
    m1.location = (rx, 69, BED + 0.3 - 10)      # on the outside of the bed wall, on the roller shaft
    m2 = cyl('28BYJ-48: conveyor (ref)', 0, 0, 0, 19, 14, CE)
    m2.rotation_euler = (math.pi / 2, 0, 0)
    m2.location = (-75, -50, BED - 7)           # on the outside of the bed wall, on the pulley shaft
    for m in (m1, m2):
        setmat(m, M['motor'])
    setmat(box('ESP32 DevKit (ref)', -150, -100, -88, -62, 4, 16, CE), M['pcb'])
    setmat(box('ULN2003 driver 1 (ref)', -95, -60, -88, -62, 4, 14, CE), M['pcb'])
    setmat(box('ULN2003 driver 2 (ref)', -150, -115, 62, 88, 4, 14, CE), M['pcb'])

    bpy.ops.mesh.primitive_plane_add(size=3000, location=(0, 0, -0.05))
    t = bpy.context.active_object
    t.name = 'Table (ref)'
    _move(t, CR)
    setmat(t, M['table'])
    bpy.context.view_layer.update()
    return {o.name: [round(v, 1) for v in o.dimensions] for o in CP.objects}


def setup_render():
    sc = bpy.context.scene
    try:
        sc.render.engine = 'BLENDER_EEVEE'
    except Exception:
        sc.render.engine = 'BLENDER_EEVEE_NEXT'
    sc.render.resolution_x, sc.render.resolution_y = 1400, 1050
    w = sc.world or bpy.data.worlds.new('World')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (0.75, 0.77, 0.8, 1)
    bg.inputs[1].default_value = 0.6

    def look(o, target):
        o.rotation_euler = (Vector(target) - o.location).to_track_quat('-Z', 'Y').to_euler()
    for name, loc, e, size in (('Key', (300, -400, 600), 6e5, 400), ('Fill', (-500, 300, 400), 3e5, 500)):
        d = bpy.data.lights.new(name, 'AREA')
        d.energy, d.size = e, size
        o = bpy.data.objects.new(name, d)
        sc.collection.objects.link(o)
        o.location = loc
        look(o, (0, 0, 0))
    d = bpy.data.lights.new('Sun', 'SUN')
    d.energy = 2.5
    s = bpy.data.objects.new('Sun', d)
    sc.collection.objects.link(s)
    s.rotation_euler = (math.radians(40), 0, math.radians(30))

    def cam(name, loc, target, lens=40, ortho=None):
        d = bpy.data.cameras.new(name)
        d.lens, d.clip_start, d.clip_end = lens, 1, 10000
        if ortho:
            d.type, d.ortho_scale = 'ORTHO', ortho
        o = bpy.data.objects.new(name, d)
        sc.collection.objects.link(o)
        o.location = loc
        look(o, target)
    cam('Cam_overview', (380, -520, 420), (10, 0, 40))
    cam('Cam_path', (330, -430, 300), (0, 0, 45), lens=40)
    cam('Cam_side', (20, -900, 60), (20, 0, 60), ortho=420)
    cam('Cam_top', (20, 0, 900), (20, 0, 0), ortho=420)


def render_previews(folder):
    sc = bpy.context.scene
    os.makedirs(folder, exist_ok=True)
    see_inside = ('Phone', 'Screen', 'Patch', 'Sensor_clip', 'Light_box', 'Diffuser', 'Phone_deck', 'Lens')
    shots = [('Cam_overview', '01_feeder_overview.png', ()),
             ('Cam_path', '02_card_path_lid_off.png', see_inside),
             ('Cam_side', '03_side.png', ('Light_box_S', 'Diffuser (lit part) -1')),
             ('Cam_top', '04_top_phone_off.png', ('Phone', 'Screen', 'Patch', 'Sensor_clip', 'Phone_deck')),
             # the deck with the phone lifted off: the camera window, and the card under it
             ('Cam_top', '05_deck_camera_window.png', ('Phone 17', 'Screen', 'Patch', 'Sensor_clip', 'Lens'))]
    for cam, fn, hidden in shots:
        for o in bpy.data.objects:
            o.hide_render = any(o.name.startswith(h) for h in hidden + ('Sorter_flap GOOD',))  # one flap position only
        sc.camera = bpy.data.objects[cam]
        sc.render.filepath = os.path.join(folder, fn)
        bpy.ops.render.render(write_still=True)
    for o in bpy.data.objects:
        o.hide_render = False


EXPORTS = ['Feeder_base_A', 'Feeder_sorter_B', 'Hopper', 'Hopper_gate_blade', 'Stack_weight', 'Phone_deck',
           'Stop_finger', 'Sorter_flap', 'Sensor_clip', 'Light_box_N']


def export_stls(folder):
    os.makedirs(folder, exist_ok=True)
    out = {}
    for name in EXPORTS:
        src = bpy.data.objects[name]
        o = bpy.data.objects.new('exp', src.data.copy())
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.update()
        vs = [v.co for v in o.data.vertices]
        mn = [min(v[i] for v in vs) for i in range(3)]
        mx = [max(v[i] for v in vs) for i in range(3)]
        o.data.transform(Matrix.Translation((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2])))
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        fn = name.lower() + '.stl'
        bpy.ops.wm.stl_export(filepath=os.path.join(folder, fn), export_selected_objects=True, global_scale=1.0)
        out[fn] = [round(mx[i] - mn[i], 1) for i in range(3)]
        bpy.data.objects.remove(o, do_unlink=True)
    return out
