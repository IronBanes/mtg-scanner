"""Auto-feeder and sorter for the MTG Scanner jig: builds the Blender model (mm) from layout.py.

Run inside Blender:
    g = {"__name__": "feeder", "JIG_DIR": r"<repo>/jig"}
    exec(open(r"<repo>/jig/feeder/build_feeder.py").read(), g)
    g["build"](); g["setup_render"](); g["render_previews"](); g["export_stls"]()

With no folder given, renders and STLs go to this printer's folders: renders/ and stl/, or renders_a1mini/ and
stl_a1mini/ when FEEDER_PRINTER=a1mini. Build the A1 mini in mtg_scan_feeder_a1mini.blend: build() refuses the other
variant's .blend.

There are no dimensions in this file. Every part is made from the shapes listed in layout.py (adds joined, holes cut
with an exact boolean), so the model, the STLs, SCHEMATIC.svg and the mechanical check (check_layout.py) all describe
the same machine. To change the design, edit layout.py, run make_docs.py (it checks it), then build() again.
"""
import bpy, bmesh, math, os, sys
from mathutils import Matrix, Vector

_here = os.path.dirname(os.path.abspath(__file__)) if '__file__' in globals() else os.path.join(JIG_DIR, 'feeder')  # noqa: F821
H = {}
exec(open(os.path.join(os.path.dirname(_here), 'build_jig.py'), encoding='utf-8').read(), H)
_coll, _move, mat, setmat, snapshot = H['_coll'], H['_move'], H['mat'], H['setmat'], H['snapshot']
if _here not in sys.path:
    sys.path.insert(0, _here)
import importlib  # noqa: E402
import layout as L  # noqa: E402
importlib.reload(L)

MATS = dict(black=((0.02, 0.02, 0.022), 0.85), grey=((0.35, 0.35, 0.37), 0.7), blue=((0.1, 0.25, 0.55), 0.6),
            green=((0.1, 0.5, 0.2), 0.6), red=((0.7, 0.1, 0.08), 0.6), white=((0.9, 0.9, 0.88), 0.6),
            rubber=((0.03, 0.03, 0.03), 0.9), belt=((0.25, 0.12, 0.04), 0.9), metal=((0.6, 0.6, 0.62), 0.3),
            pcb=((0.05, 0.3, 0.12), 0.5), motor=((0.75, 0.75, 0.78), 0.4), servo=((0.1, 0.2, 0.7), 0.5),
            phone=((0.05, 0.07, 0.12), 0.5), screen=((0.01, 0.01, 0.01), 0.1), card=((0.55, 0.15, 0.08), 0.5),
            cardb=((0.25, 0.15, 0.08), 0.6), led=((1.0, 0.92, 0.6), 0.3))

# print orientation for each STL: rotation about an axis, applied before it is laid on the plate
PRINT_ROT = {'feeder_frame.stl': ('X', 180),        # bed face down: everything under the bed grows upward
             'feeder_frame_a.stl': ('X', 180), 'feeder_frame_b.stl': ('X', 180),   # A1 mini pieces, the same way
             'phone_deck_b.stl': ('X', 180),        # A1 mini: top face down, so its half-lap tongue sits on the bed
             'motor_bracket_x2.stl': ('X', -90),    # standing on its face plate
             'stop_finger.stl': ('Y', 90),          # on the blade's back face
             'pulley_x4.stl': ('X', 90), 'feed_roller.stl': ('X', 90),
             'gate_blade.stl': ('Y', 90), 'sorter_flap.stl': ('X', 0),
             'light_box_x2.stl': ('X', -90),        # lying on its back wall: open side up
             'diffuser_x2.stl': ('X', 90)}          # flat


# ------------------------------------------------------------------------------------------ meshes
def _prism(name, ax, pts, t0, t1):
    """Extrude a polygon pts (in the plane square to axis ax) from t0 to t1 along ax."""
    def P(u, v, t):
        return (t, u, v) if ax == 'x' else (u, t, v) if ax == 'y' else (u, v, t)
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    a = [bm.verts.new(P(u, v, t0)) for u, v in pts]
    b = [bm.verts.new(P(u, v, t1)) for u, v in pts]
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return me


def _circle(a, b, r, n=48):
    return [(a + r * math.cos(2 * math.pi * i / n), b + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def _torus(name, x, z, y, R, r, a0, a1):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    full = a1 - a0 >= 360
    nu = max(8, int((a1 - a0) / 7.5))
    nv = 16
    rings = []
    for i in range(nu + (0 if full else 1)):
        a = math.radians(a0 + (a1 - a0) * i / nu)
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(nv):
            b = 2 * math.pi * j / nv
            rr = R + r * math.cos(b)
            ring.append(bm.verts.new((x + rr * ca, y + r * math.sin(b), z + rr * sa)))
        rings.append(ring)
    m = len(rings)
    for i in range(m if full else m - 1):
        p, q = rings[i], rings[(i + 1) % m]
        for j in range(nv):
            k = (j + 1) % nv
            bm.faces.new((p[j], p[k], q[k], q[j]))
    if not full:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    return me


def prim_mesh(name, p):
    k = p[0]
    if k == 'box':
        _, x0, x1, y0, y1, z0, z1 = p
        return _prism(name, 'z', [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1)
    if k == 'cyl':
        _, ax, a, b, r, t0, t1 = p
        n = 48 if r > 4 else 24
        return _prism(name, ax, _circle(a, b, r, n), t0, t1)
    if k == 'tear':
        _, x, z, r, y0, y1 = p
        pts = [(x + r * math.cos(math.radians(a)), z + r * math.sin(math.radians(a))) for a in range(-45, 226, 9)]
        pts.append((x, z - r * math.sqrt(2)))
        return _prism(name, 'y', pts, y0, y1)
    if k == 'torus':
        _, x, z, y, R, r, a0, a1 = p
        return _torus(name, x, z, y, R, r, a0, a1)
    raise ValueError(k)


def make_part(p, coll):
    objs = []
    for i, q in enumerate(p['add']):
        o = bpy.data.objects.new('%s.%d' % (p['name'], i), prim_mesh(p['name'], q))
        coll.objects.link(o)
        objs.append(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = objs[0]
    o.name = p['name']
    o.data.name = p['name']
    if p['sub']:
        cutters = []
        for i, q in enumerate(p['sub']):
            c = bpy.data.objects.new('cut', prim_mesh('cut', q))
            coll.objects.link(c)
            cutters.append(c)
        # one boolean against all the cutters joined: much faster than one per hole
        bpy.ops.object.select_all(action='DESELECT')
        for c in cutters:
            c.select_set(True)
        bpy.context.view_layer.objects.active = cutters[0]
        if len(cutters) > 1:
            bpy.ops.object.join()
        cut = cutters[0]
        m = o.modifiers.new('holes', 'BOOLEAN')
        m.operation, m.object, m.solver = 'DIFFERENCE', cut, 'EXACT'
        m.use_self = True
        m.use_hole_tolerant = True
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.ops.object.modifier_apply(modifier=m.name)
        bpy.data.objects.remove(cut, do_unlink=True)
    if p['pose'] and abs(p['pose'][2]) > 1e-9:
        px, pz, deg = p['pose']
        o.matrix_world = (Matrix.Translation((px, 0, pz)) @ Matrix.Rotation(math.radians(deg), 4, 'Y') @
                          Matrix.Translation((-px, 0, -pz)))
    rgb, rough = MATS[p['mat']]
    setmat(o, mat(p['mat'].capitalize() + ' (feeder)', rgb, rough))
    return o


def _variant_dir(folder, stem):
    """The output folder for this printer variant (stl/ or stl_a1mini/, renders/ or renders_a1mini/). A folder named
    for the other variant is refused, so one printer's parts never overwrite or mix into the other's set."""
    want = stem + L.SUFFIX
    if folder is None:
        return os.path.join(_here, want)
    got = os.path.basename(os.path.normpath(folder))
    if got == stem + _OTHER_SUFFIX:
        raise ValueError('FEEDER_PRINTER is %s, so this goes to %s/, not %s/' % (L.PRINTER, want, got))
    return folder


_OTHER_SUFFIX = '' if L.MINI else '_a1mini'   # the other printer variant's file and folder suffix


def build():
    blend = os.path.basename(bpy.data.filepath)
    if blend == 'mtg_scan_feeder%s.blend' % _OTHER_SUFFIX:
        raise ValueError('FEEDER_PRINTER is %s: open mtg_scan_feeder%s.blend, not %s' % (L.PRINTER, L.SUFFIX, blend))
    snapshot("before build()")  # keeps the design this rebuild replaces: versions/<name>_vNNN.blend
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    for me in list(bpy.data.meshes):
        if me.users == 0:
            bpy.data.meshes.remove(me)
    sc.unit_settings.system, sc.unit_settings.scale_length, sc.unit_settings.length_unit = 'METRIC', 0.001, 'MILLIMETERS'
    colls = {'printed': _coll('Printed'), 'bought': _coll('Bought (motors, bearings, shafts, screws)'),
             'ref': _coll('Reference (cards, phone)'), 'marker': _coll('Reference (cards, phone)')}
    out = {}
    for p in L.PARTS:
        o = make_part(p, colls[p['kind']])
        out[p['name']] = [round(v, 1) for v in o.dimensions]
    # the flap's other position (the wall, for a bad card), as a wire ghost (not exported, hidden in renders)
    flap = bpy.data.objects['Sorter_flap']
    g = flap.copy()
    g.data = flap.data.copy()
    g.name = 'Sorter_flap PROBLEM position (ref)'
    px, pz = L.HINGE_X, L.HINGE_Z
    g.matrix_world = (Matrix.Translation((px, 0, pz)) @ Matrix.Rotation(math.radians(L.FLAP_WALL), 4, 'Y') @
                      Matrix.Translation((-px, 0, -pz)))
    g.display_type = 'WIRE'
    colls['ref'].objects.link(g)
    for c in g.users_collection:
        if c is not colls['ref']:
            c.objects.unlink(g)
    bpy.ops.mesh.primitive_plane_add(size=3000, location=(0, 0, -0.05))
    t = bpy.context.active_object
    t.name = 'Table (ref)'
    _move(t, colls['ref'])
    setmat(t, mat('Table', (0.55, 0.45, 0.35), 0.8))
    bpy.context.view_layer.update()
    return dict(parts=len(L.PARTS), summary=L.summary())


# ------------------------------------------------------------------------------------------ renders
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
        from mathutils import Vector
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
    cam('Cam_overview', (420, -560, 470), (40, 0, 60))
    cam('Cam_path', (360, -460, 340), (20, 0, 60))
    cam('Cam_side', (65, -900, 75), (65, 0, 75), ortho=440)
    cam('Cam_sorter', (330, -300, 230), (175, 0, 30), lens=45)
    cam('Cam_drive', (260, 330, 330), (0, 10, 60), lens=40)
    cam('Cam_top', (40, 0, 900), (40, 0, 0), ortho=420)


def render_previews(folder=None):
    sc = bpy.context.scene
    folder = _variant_dir(folder, 'renders')
    os.makedirs(folder, exist_ok=True)
    phone = ('Phone 17', 'Screen', 'Patch', 'Sensor_clip', 'Lens')
    lid = phone + ('Phone_deck', 'Light_box', 'Diffuser')
    shots = [('Cam_overview', '01_feeder_overview.png', ()),
             ('Cam_path', '02_card_path_lid_off.png', lid),
             ('Cam_side', '03_side.png', ('Light_box -y', 'Diffuser -y')),
             # the drive train alone: shafts in their bearings, pulleys, belts, couplers, motors on their brackets
             ('Cam_drive', '04_drive_train.png', lid + ('Feeder_frame', 'Hopper', 'Gate_blade', 'Stack_weight',
                                                       'Card', 'Base_plate', 'Feeder_sorter', 'Sorter_flap', 'Horn flap',
                                                       'Servo flap', 'Screw flap', 'ESP32', 'ULN2003', 'Good pile',
                                                       'Problem pile', 'Drawer')),
             ('Cam_top', '05_deck_camera_window.png', phone),
             # both drawers part way out: they slide past the flap and its servo
             ('Cam_sorter', '06_sorter_drawers.png', lid)]
    pull = {'Drawer_good': (55, 0, 0), 'Drawer_problem': (0, -55, 0), 'Good pile': (55, 0, 0),
            'Problem pile': (0, -55, 0)}
    try:
        for cam, fn, hidden in shots:
            for o in bpy.data.objects:
                o.hide_render = any(o.name.startswith(h) for h in hidden + ('Sorter_flap PROBLEM',))
            moved = []
            try:
                if fn.startswith('06'):
                    for n, d in pull.items():
                        o = bpy.data.objects[n]
                        moved.append((o, o.location.copy()))
                        o.location = o.location + Vector(d)
                sc.camera = bpy.data.objects[cam]
                sc.render.filepath = os.path.join(folder, fn)
                bpy.ops.render.render(write_still=True)
            finally:            # a failed render must not leave the drawers pulled out
                for o, loc in moved:
                    o.location = loc
    finally:
        for o in bpy.data.objects:
            o.hide_render = False


def export_stls(folder=None):
    folder = _variant_dir(folder, 'stl')
    os.makedirs(folder, exist_ok=True)
    out = {}
    for p in L.PARTS:
        fn = p['stl']
        if p['kind'] != 'printed' or not fn or fn in out:
            continue
        src = bpy.data.objects[p['name']]
        o = bpy.data.objects.new('exp', src.data.copy())      # the mesh as built: un-posed (the flap lies flat)
        bpy.context.scene.collection.objects.link(o)
        ax, deg = PRINT_ROT.get(fn, ('X', 0))
        o.data.transform(Matrix.Rotation(math.radians(deg), 4, ax))
        vs = [v.co for v in o.data.vertices]
        mn = [min(v[i] for v in vs) for i in range(3)]
        mx = [max(v[i] for v in vs) for i in range(3)]
        o.data.transform(Matrix.Translation((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2])))
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.wm.stl_export(filepath=os.path.join(folder, fn), export_selected_objects=True, global_scale=1.0)
        out[fn] = [round(mx[i] - mn[i], 1) for i in range(3)]
        bpy.data.objects.remove(o, do_unlink=True)
    return out
