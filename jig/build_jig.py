"""Builds the MTG Scanner scan jig in Blender (units: mm, scene unit scale 0.001).

Run inside Blender:  exec(open(r"<path>/jig/build_jig.py").read())
Then call export_stls(<jig folder>) and/or render_previews(<folder>).

Frames: every jig part is modelled in the "base frame" (origin = card-well centre on the bottom of the base plate,
+Y = uphill / chute end, card camera axis = +Z). The parts are parented to the empty "Tilt", which leans the
whole jig back by TILT degrees so cards slide down the chute and stop on the well's back wall. The wedge stands
and tie bars sit on the table under it.
"""
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

TILT = 30.0  # degrees: card-on-card needs > ~22 deg to slide; 30 leaves margin for unsleeved cards

P = dict(
    plate=(-75.0, 75.0, -150.0, 55.0, 0.0, 3.0),
    well_w=67.0, well_l=92.0, wall=2.4, wall_top=12.0,       # 66 x 91 sleeved + 0.5
    lip_z=8.5, mouth_y=46.0,                                  # chute lip height: just above a 5 mm stack
    pillar_top=59.0, pin_d=5.0, pin_h=9.0, hole_d=5.4,
    px=64.0, py_back=-140.0, py_front=44.0, post_y=-52.0, post_top=54.0,
    groove_w=1.6, groove_d=3.0, panel_t=1.2,
    spacer_nom=4.0, deck_t=4.0,
    chute_end=115.0, tenon=4.0, tenon_x=20.0, tenon_len=8.0,
    wedge_t=6.0, peg_d=5.0, peg_h=5.5, stand_hole_h=6.0,
)


# ------------------------------------------------------------------ helpers
def _coll(name):
    sc = bpy.context.scene
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in [x.name for x in sc.collection.children]:
        sc.collection.children.link(c)
    return c


def _move(o, c):
    for cc in list(o.users_collection):
        cc.objects.unlink(o)
    c.objects.link(o)


def box(name, x0, x1, y0, y1, z0, z1, c):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.active_object
    o.name = name
    o.scale = (x1 - x0, y1 - y0, z1 - z0)
    o.location = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=True)
    _move(o, c)
    return o


def cyl(name, x, y, z0, z1, r, c, verts=48):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=z1 - z0, vertices=verts, location=(x, y, (z0 + z1) / 2))
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.transform_apply(location=True)
    _move(o, c)
    return o


def prism_yz(name, pts, x0, x1, c):
    """Extrude a polygon given in (y, z) between x0 and x1."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    a = [bm.verts.new((x0, y, z)) for y, z in pts]
    b = [bm.verts.new((x1, y, z)) for y, z in pts]
    bm.faces.new(a[::-1])
    bm.faces.new(b)
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    c.objects.link(o)
    return o


def boolean(target, tools, op):
    for t in tools:
        m = target.modifiers.new('b', 'BOOLEAN')
        m.operation = op
        m.object = t
        m.solver = 'EXACT'
        bpy.context.view_layer.objects.active = target
        bpy.ops.object.select_all(action='DESELECT')
        target.select_set(True)
        bpy.ops.object.modifier_apply(modifier=m.name)
        bpy.data.objects.remove(t, do_unlink=True)
    return target


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    return objs[0]


def mat(name, rgb, rough=0.8, trans=0.0, emit=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    if trans:
        b.inputs['Transmission Weight'].default_value = trans
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = 1.0
    return m


def setmat(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)


# ------------------------------------------------------------------ build
# ------------------------------------------------------------------ keep old versions
def snapshot(note=""):
    """Saves a numbered copy of the open .blend to versions/ beside it, before a rebuild changes it.

    versions/<name>_v001.blend, _v002 ... (plus a line in versions/LOG.txt). Does nothing if the open file has
    never been saved or is empty. build() calls this first, so every rebuild keeps the design it replaced.
    """
    import datetime, re
    path = bpy.data.filepath
    if not path or not bpy.data.objects:
        return None
    folder = os.path.join(os.path.dirname(path), 'versions')
    os.makedirs(folder, exist_ok=True)
    stem = os.path.splitext(os.path.basename(path))[0]
    nums = [int(m.group(1)) for f in os.listdir(folder) for m in [re.match(re.escape(stem) + r'_v(\d+)\.blend$', f)] if m]
    out = os.path.join(folder, '%s_v%03d.blend' % (stem, max(nums, default=0) + 1))
    bpy.ops.wm.save_as_mainfile(filepath=out, copy=True)  # the open file stays the working copy
    with open(os.path.join(folder, 'LOG.txt'), 'a', encoding='utf-8') as log:
        log.write('%s  %s  %s\n' % (datetime.datetime.now().strftime('%Y-%m-%d %H:%M'), os.path.basename(out), note))
    return out


def build():
    snapshot("before build()")
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    sc.unit_settings.system = 'METRIC'
    sc.unit_settings.scale_length = 0.001
    sc.unit_settings.length_unit = 'MILLIMETERS'

    CP = _coll('Printable')
    CR = _coll('Reference (not printed)')
    CK = _coll('Print kits (layout)')

    M = dict(
        black=mat('Matte black PLA', (0.02, 0.02, 0.022), 0.85),
        white=mat('White PLA diffuser', (0.9, 0.9, 0.88), 0.6, trans=0.5),
        grey=mat('Grey PLA', (0.35, 0.35, 0.37), 0.7),
        orange=mat('Orange PLA', (0.9, 0.35, 0.05), 0.6),
        blue=mat('Blue PLA', (0.1, 0.25, 0.55), 0.6),
        phone=mat('Phone case', (0.05, 0.07, 0.12), 0.5),
        screen=mat('Screen', (0.01, 0.01, 0.01), 0.1, emit=(0.15, 0.35, 0.6)),
        card=mat('Card face', (0.55, 0.15, 0.08), 0.5),
        card2=mat('Card face 2', (0.1, 0.35, 0.15), 0.5),
        cardedge=mat('Card back', (0.08, 0.05, 0.03), 0.6),
        lens=mat('Lens', (0, 0, 0), 0.05),
        table=mat('Table', (0.55, 0.45, 0.35), 0.8),
        led=mat('LED', (1, 1, 1), 0.3, emit=(1.0, 0.95, 0.85)),
    )
    M['led'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 30.0

    x0, x1, y0, y1, _, z0 = P['plate']
    hw, hl, w = P['well_w'] / 2, P['well_l'] / 2, P['wall']
    my, lip = P['mouth_y'], P['lip_z']

    # ---------- tilt empty: base frame -> world (toe of the base on the table at the world origin)
    tilt = bpy.data.objects.new('Tilt', None)
    sc.collection.objects.link(tilt)
    th = math.radians(TILT)
    tilt.matrix_world = Matrix.Rotation(th, 4, 'X') @ Matrix.Translation((0, -y0, 0))

    def child(o):
        o.parent = tilt
        o.matrix_parent_inverse = Matrix.Identity(4)
        return o

    # ---------- BASE
    base = box('Base', x0, x1, y0, y1, 0, z0, CP)
    adds = [
        box('wb', -hw - w, hw + w, -hl - w, -hl, z0, P['wall_top'], CP),   # back wall: the card stop
        # side guides only at the ends: the open middle (y -28..28) lets the side light reach the card's edges
        # and is where your fingers lift the stack out
        box('wl1', -hw - w, -hw, -hl, -28, z0, P['wall_top'], CP),
        box('wl2', -hw - w, -hw, 28, y1, z0, P['wall_top'], CP),
        box('wr1', hw, hw + w, -hl, -28, z0, P['wall_top'], CP),
        box('wr2', hw, hw + w, 28, y1, z0, P['wall_top'], CP),
        box('mouth', -hw, hw, my, y1, z0, lip, CP),                        # lip the chute lands on
    ]
    for x in (-P['px'], P['px']):
        for y in (P['py_back'], P['py_front']):
            adds.append(box('pil', x - 6, x + 6, y - 6, y + 6, z0, P['pillar_top'], CP))
            adds.append(cyl('pin', x, y, P['pillar_top'] - 0.5, P['pillar_top'] + P['pin_h'], P['pin_d'] / 2, CP))
        adds.append(box('post', x - 4, x + 4, P['post_y'] - 4, P['post_y'] + 4, z0, P['post_top'], CP))
    boolean(base, adds, 'UNION')

    cuts = []
    # 45 deg chamfer on the lip's downhill edge so a sliding card drops cleanly onto the stack
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, my, lip), rotation=(math.pi / 4, 0, 0))
    ch = bpy.context.active_object
    ch.scale = (2 * hw + 1, 3.5, 3.5)
    _move(ch, CP)
    cuts.append(ch)
    t, tl = P['tenon'], P['tenon_len']
    for s in (-1, 1):  # mortises for the chute's tenons, opening on the base's uphill end
        cuts.append(box('mort', s * P['tenon_x'] - t / 2 - 0.2, s * P['tenon_x'] + t / 2 + 0.2,
                        y1 - tl - 0.4, y1 + 0.1, z0 - 0.01, z0 + t + 0.4, CP))
    gw, gd = P['groove_w'], P['groove_d']
    for x in (-P['px'], P['px']):
        cuts.append(box('g1', x - gw / 2, x + gw / 2, P['py_front'] - 6 - 0.01, P['py_front'] - 6 + gd, z0 - 1, P['post_top'] + 1, CP))
        cuts.append(box('g2', x - gw / 2, x + gw / 2, P['post_y'] + 4 - gd, P['post_y'] + 4 + 0.01, z0 - 1, P['post_top'] + 1, CP))
        cuts.append(box('g3', x - gw / 2, x + gw / 2, P['post_y'] + 4 - gd, P['py_front'] - 6 + gd, z0 - 1, z0 + 0.01, CP))
        for y in (P['py_back'], P['py_front']):  # sockets for the stand pegs (under the pillars)
            cuts.append(cyl('sock', x, y, -0.1, P['stand_hole_h'], P['hole_d'] / 2, CP))
    boolean(base, cuts, 'DIFFERENCE')
    setmat(child(base), M['black'])

    # ---------- CHUTE (separate part, two square tenons into the base)
    cy0, cy1 = y1 + 0.2, P['chute_end']
    chute = box('Chute', -hw - w - 1, hw + w + 1, cy0, cy1, z0, lip, CP)
    ca = []
    for s in (-1, 1):
        ca.append(box('ten', s * P['tenon_x'] - t / 2, s * P['tenon_x'] + t / 2, y1 - tl, cy0 + 0.01, z0, z0 + t, CP))
        # straight rails, inner face flush with the well walls
        ca.append(box('rail', s * hw if s > 0 else -hw - w - 1, hw + w + 1 if s > 0 else -hw, cy0, cy1 - 15, lip - 0.01, lip + 7, CP))
        # flared rail end: opens 8 mm per side over the last 15 mm
        L = math.hypot(8, 15)
        ang = math.atan2(8, 15)
        xin = s * (hw + (w + 1) / 2)
        bpy.ops.mesh.primitive_cube_add(size=1)
        f = bpy.context.active_object
        f.scale = (w + 1, L, 7.01)
        f.location = (0, 0, lip + 3.5 - 0.005)
        bpy.ops.object.transform_apply(location=True, scale=True)
        f.matrix_world = Matrix.Translation((xin, cy1 - 15, 0)) @ Matrix.Rotation(-s * ang, 4, 'Z') @ Matrix.Translation((0, L / 2, 0))
        _move(f, CP)
        ca.append(f)
    boolean(chute, ca, 'UNION')
    trim = box('trim', -200, 200, cy1, cy1 + 50, -10, 50, CP)
    boolean(chute, [trim], 'DIFFERENCE')
    setmat(child(chute), M['blue'])

    # ---------- DECK (phone cradle): phone slides downhill onto the bottom fence
    dz = P['pillar_top'] + P['spacer_nom']
    dt = dz + P['deck_t']
    deck = box('Deck', -72, 72, -160, 52, dz, dt, CP)
    fence_x, fence_y = 37.0, -150.0   # inner faces, with the nominal 12 mm shims the lens cluster is over the card
    # side fence: low (4 mm, under the side buttons) and long, so it and the side shims close the gap beside the
    # phone over the whole camera window, however far the shims push the phone
    fen = [box('fs', fence_x, fence_x + 4, -36, 41, dt, dt + 4, CP),
           box('fb1', -62, -28, fence_y - 4, fence_y, dt, dt + 8, CP),     # gap -28..-4 for the USB-C cable
           box('fb2', -4, fence_x + 4, fence_y - 4, fence_y, dt, dt + 8, CP)]
    boolean(deck, fen, 'UNION')
    # camera window: any lens position the shims allow (+-12 mm) plus the lens radius; the phone always covers it
    # (with end shims under 5 mm, its top 5 mm can show past the phone's top edge: tape over it)
    dc = [box('win', -25, 25, -32, 22, dz - 1, dt + 1, CP)]
    for x in (-P['px'], P['px']):
        for y in (P['py_back'], P['py_front']):
            dc.append(cyl('h', x, y, dz - 1, dt + 1, P['hole_d'] / 2, CP))
    boolean(deck, dc, 'DIFFERENCE')
    setmat(child(deck), M['black'])

    # ---------- DIFFUSER PANELS
    py0, py1 = P['post_y'] + 4 - gd + 0.3, P['py_front'] - 6 + gd - 0.3
    for x in (-P['px'], P['px']):
        d = box('Diffuser_' + ('L' if x < 0 else 'R'), x - P['panel_t'] / 2, x + P['panel_t'] / 2, py0, py1, z0 - 0.8, P['post_top'] - 0.5, CP)
        setmat(child(d), M['white'])

    # ---------- LIGHT BOXES: hold a 5 V COB LED strip behind each diffuser panel. Only the panel's upper part
    # (z 25-54) is lit: low, grazing light would make the near edge of the card much brighter than the middle.
    lb_y0, lb_y1 = P['post_y'] + 4 + 0.2, P['py_front'] - 6 - 0.2
    for s in (-1, 1):
        def sb(name, a, b, ya, yb, za, zb):
            xa, xb = sorted((s * a, s * b))
            return box(name, xa, xb, ya, yb, za, zb, CP)
        lb = sb('Lightbox_' + ('L' if s < 0 else 'R'), 73, 75, lb_y0, lb_y1, z0, 56)          # outer wall
        parts = [sb('top', 63, 75, lb_y0, lb_y1, 54, 56),                                     # lid, laps over the panel top
                 sb('floor', 65, 75, lb_y0, lb_y1, 23, 25),                                   # masks the panel below z 25
                 sb('end1', 65, 75, lb_y0, lb_y0 + 2, z0, 56),
                 sb('end2', 65, 75, lb_y1 - 2, lb_y1, z0, 56)]
        boolean(lb, parts, 'UNION')
        notches = [sb('n1', 69, 73.01, lb_y0 - 0.1, lb_y0 + 2.1, 30, 36),                    # strip lead out, either end
                   sb('n2', 69, 73.01, lb_y1 - 2.1, lb_y1 + 0.1, 30, 36)]
        boolean(lb, notches, 'DIFFERENCE')
        setmat(child(lb), M['white'])
        led = sb('LED strip (ref) ' + ('L' if s < 0 else 'R'), 72, 73, lb_y0 + 4, lb_y1 - 4, 36, 44)
        _move(led, CR)
        setmat(child(led), M['led'])

    # ---------- SPACERS in place (nominal 4 mm) and SHIMS in place (nominal 12 mm)
    for x in (-P['px'], P['px']):
        for y in (P['py_back'], P['py_front']):
            s = box('Spacer4', x - 6, x + 6, y - 6, y + 6, P['pillar_top'], dz, CP)
            boolean(s, [cyl('h', x, y, P['pillar_top'] - 1, dz + 1, P['hole_d'] / 2, CP)], 'DIFFERENCE')
            setmat(child(s), M['grey'])
    for o in (box('Shim_side_12 (in place)', 25, 37, -36, 41, dt, dt + 4, CP),
              box('Shim_end_12 (in place)', -56, -31, fence_y, fence_y + 12, dt, dt + 8, CP),
              box('Shim_end_12 (in place).b', -1, 24, fence_y, fence_y + 12, dt, dt + 8, CP)):
        setmat(child(o), M['orange'])

    # ---------- STAND: two wedges (pegs into the pillar sockets) + two tie bars on the table
    L = y1 - y0
    apex = (y0 + L * math.cos(th) ** 2, -L * math.sin(th) * math.cos(th))   # base-frame point on the table below the top end
    tri = [(y0, 0.0), (y1, 0.0), apex]
    # lightening cut-out: the triangle shrunk towards its centroid
    cy_, cz_ = sum(p[0] for p in tri) / 3, sum(p[1] for p in tri) / 3
    inner = [(cy_ + (py - cy_) * 0.55, cz_ + (pz - cz_) * 0.55) for py, pz in tri]
    wedges = []
    for s in (-1, 1):
        xa, xb = s * P['px'] - P['wedge_t'] / 2, s * P['px'] + P['wedge_t'] / 2
        wd = prism_yz('Stand_wedge_' + ('L' if s < 0 else 'R'), tri, xa, xb, CP)
        child(wd)
        hole = prism_yz('cut', inner, xa - 1, xb + 1, CP)
        child(hole)
        pegs = []
        for y in (P['py_back'], P['py_front']):
            pg = cyl('peg', s * P['px'], y, -0.5, P['peg_h'], P['peg_d'] / 2, CP)
            child(pg)
            pegs.append(pg)
        bpy.context.view_layer.update()
        boolean(wd, pegs, 'UNION')
        boolean(wd, [hole], 'DIFFERENCE')
        wedges.append(wd)
    # tie bars (world frame, on the table) with halving slots; matching slots cut into the wedges' bottom edges
    ties = []
    for i, yw in enumerate((25.0, 150.0)):
        tb = box('Stand_tie_%d' % (i + 1), -P['px'] - 12, P['px'] + 12, yw - 5, yw + 5, 0, 12, CP)
        slots = [box('slot', s * P['px'] - P['wedge_t'] / 2 - 0.2, s * P['px'] + P['wedge_t'] / 2 + 0.2, yw - 6, yw + 6, 6, 13, CP) for s in (-1, 1)]
        boolean(tb, slots, 'DIFFERENCE')
        for wd in wedges:
            bpy.context.view_layer.update()
            cut = box('wslot', -200, 200, yw - 5.2, yw + 5.2, -1, 6.2, CP)
            boolean(wd, [cut], 'DIFFERENCE')
        setmat(tb, M['grey'])
        ties.append(tb)
    for wd in wedges:
        setmat(wd, M['grey'])

    # ---------- reference: phone, card stack, a card on the chute, table
    ph = box('Phone 17 Pro Max + case (ref)', -57, 25, -138, 29, dt, dt + 12, CR)
    bv = ph.modifiers.new('bevel', 'BEVEL')
    bv.width = 6
    bv.segments = 6
    bv.limit_method = 'ANGLE'
    setmat(child(ph), M['phone'])
    setmat(child(box('Screen (ref)', -54, 22, -135, 26, dt + 12, dt + 12.2, CR)), M['screen'])
    for i, (x, y) in enumerate([(-6, 8), (-6, -12), (11, -2)]):
        setmat(child(cyl('Lens %d (ref, approx)' % i, x, y, dt - 0.2, dt + 1.5, 7, CR)), M['lens'])
    for i in range(5):
        c = box('Card %d (ref)' % i, -33, 33, -hl, hl - 1, z0 + i * 0.5, z0 + i * 0.5 + 0.48, CR)
        setmat(child(c), M['card'] if i == 4 else M['cardedge'])
    c = box('Card on chute (ref)', -33, 33, 62, 153, lip + 0.05, lip + 0.55, CR)
    setmat(child(c), M['card2'])
    bpy.ops.mesh.primitive_plane_add(size=3000, location=(0, 80, -0.05))
    tbl = bpy.context.active_object
    tbl.name = 'Table (ref)'
    _move(tbl, CR)
    setmat(tbl, M['table'])

    # ---------- print kits (laid out flat, off to the side)
    def holed(name, x, y, th_):
        o = box(name, x - 6, x + 6, y - 6, y + 6, 0, th_, CK)
        return boolean(o, [cyl('h', x, y, -1, th_ + 1, P['hole_d'] / 2, CK)], 'DIFFERENCE')
    sp = [holed('sp', 300 + k * 16, -100 + j * 16, tt) for j, tt in enumerate((1, 2, 4)) for k in range(4)]
    setmat(join(sp, 'Kit_spacers (4x 1,2,4 mm)'), M['grey'])
    sh = []
    for j, tt in enumerate((1, 2, 4, 8, 12)):
        sh.append(box('s', 220, 297, -20 + j * 12, -20 + j * 12 + 4, 0, tt, CK))          # side shim 77 long, 4 tall
        sh.append(box('e', 340, 365, -20 + j * 12, -20 + j * 12 + 8, 0, tt, CK))          # end shims 25 long, x2
        sh.append(box('e', 370, 395, -20 + j * 12, -20 + j * 12 + 8, 0, tt, CK))
    setmat(join(sh, 'Kit_shims (side 1-12, end 2x 1-12 mm)'), M['orange'])
    CK.hide_render = True

    bpy.context.view_layer.update()
    return {o.name: [round(v, 1) for v in o.dimensions] for o in CP.objects}


# ------------------------------------------------------------------ checks, renders, export
def check():
    out = {}
    for o in bpy.data.collections['Printable'].objects:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        out[o.name] = sum(1 for e in bm.edges if not e.is_manifold)
        bm.free()
    return out


def setup_render():
    sc = bpy.context.scene
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            sc.render.engine = eng
            break
        except Exception:
            pass
    sc.render.resolution_x, sc.render.resolution_y = 1400, 1050
    w = sc.world or bpy.data.worlds.new('World')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (0.75, 0.77, 0.8, 1)
    bg.inputs[1].default_value = 0.6

    def look(o, target):
        o.rotation_euler = (Vector(target) - o.location).to_track_quat('-Z', 'Y').to_euler()

    for kind, name, loc, e, size in (('AREA', 'Key', (300, -250, 500), 4.8e5, 300), ('AREA', 'Fill', (-400, 300, 300), 2.4e5, 400)):
        d = bpy.data.lights.new(name, kind)
        d.energy = e
        d.size = size
        o = bpy.data.objects.new(name, d)
        sc.collection.objects.link(o)
        o.location = loc
        look(o, (0, 80, 0))
    d = bpy.data.lights.new('Sun', 'SUN')
    d.energy = 2.5
    s = bpy.data.objects.new('Sun', d)
    sc.collection.objects.link(s)
    s.rotation_euler = (math.radians(40), 0, math.radians(30))

    def cam(name, loc, target, lens=45, ortho=None):
        d = bpy.data.cameras.new(name)
        d.lens = lens
        d.clip_start, d.clip_end = 1, 10000
        if ortho:
            d.type = 'ORTHO'
            d.ortho_scale = ortho
        o = bpy.data.objects.new(name, d)
        sc.collection.objects.link(o)
        o.location = loc
        look(o, target)
    cam('Cam_assembly', (420, 430, 330), (0, 90, 60))
    cam('Cam_chute', (260, 380, 260), (0, 110, 50), lens=50)
    cam('Cam_side', (700, 90, 90), (0, 90, 90), ortho=330)
    cam('Cam_parts', (380, 470, 330), (0, 90, 40))


def render_previews(folder):
    sc = bpy.context.scene
    os.makedirs(folder, exist_ok=True)
    shots = [('Cam_assembly', '01_assembly.png', ()),
             ('Cam_chute', '02_chute_and_bed.png', ('Deck', 'Phone', 'Screen', 'Lens', 'Shim', 'Spacer')),
             ('Cam_side', '03_side.png', ()),
             ('Cam_parts', '04_stand_and_base.png', ('Deck', 'Phone', 'Screen', 'Lens', 'Shim', 'Spacer', 'Diffuser', 'Card'))]
    for cam, fn, hidden in shots:
        for o in bpy.data.objects:
            o.hide_render = any(o.name.startswith(h) for h in hidden)
        sc.camera = bpy.data.objects[cam]
        sc.render.filepath = os.path.join(folder, fn)
        bpy.ops.render.render(write_still=True)
    for o in bpy.data.objects:
        o.hide_render = False


def render_phone_view(folder):
    """What the phone sees: the LED boxes on, room lights dimmed, a camera at the lens with the 24 mm-equivalent
    field of view (34.6 mm 4:3 'sensor' long side), portrait 3:4 like the app's viewfinder."""
    sc = bpy.context.scene
    for o in [o for o in bpy.data.objects if o.name.startswith(('LED light', 'Cam_phone'))]:
        bpy.data.objects.remove(o, do_unlink=True)   # left over from an older run
    tilt = bpy.data.objects['Tilt']
    d = bpy.data.cameras.new('Cam_phone')
    d.lens, d.sensor_fit, d.sensor_width = 24.0, 'AUTO', 34.6
    d.clip_start, d.clip_end = 1, 1000
    cam = bpy.data.objects.new('Cam_phone', d)
    sc.collection.objects.link(cam)
    cam.parent = tilt
    cam.location = (0, 0, 72.0)           # estimated entrance pupil, base frame; looks down -Z, image up = +Y
    lights = []
    for s in (-1, 1):                     # each lit diffuser window modelled as an area light facing the card
        ld = bpy.data.lights.new('LED light', 'AREA')
        ld.shape, ld.size, ld.size_y, ld.energy = 'RECTANGLE', 29, 85, 40000.0   # scene units are mm
        lo = bpy.data.objects.new('LED light', ld)
        sc.collection.objects.link(lo)
        lo.parent = tilt
        lo.location = (s * 63.0, -5, 39.5)             # just inside the panel, over its lit part (z 25-54)
        lo.rotation_euler = (0, s * math.pi / 2, 0)    # emits along -s X, towards the card
        lights.append(lo)
    saved = {n: bpy.data.objects[n].hide_render for n in ('Key', 'Fill', 'Sun')}
    for n in saved:
        bpy.data.objects[n].hide_render = True
    bg = sc.world.node_tree.nodes['Background'].inputs[1]
    old_bg, bg.default_value = bg.default_value, 0.05
    rx, ry = sc.render.resolution_x, sc.render.resolution_y
    sc.render.resolution_x, sc.render.resolution_y = 900, 1200
    for o in bpy.data.objects:   # the phone itself is hidden (the camera is inside it); room lights stay off
        o.hide_render = o.name.startswith(('Phone', 'Screen', 'Lens', 'Card on chute', 'Key', 'Fill', 'Sun'))
    sc.camera = cam
    sc.render.filepath = os.path.join(folder, '05_phone_view_leds_on.png')
    bpy.ops.render.render(write_still=True)
    for o in bpy.data.objects:
        o.hide_render = False
    for n, v in saved.items():
        bpy.data.objects[n].hide_render = v
    bg.default_value = old_bg
    sc.render.resolution_x, sc.render.resolution_y = rx, ry
    for o in [cam] + lights:   # remove the temporary camera and lights, so a later call starts clean
        data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        (bpy.data.cameras if o is cam else bpy.data.lights).remove(data)
    bpy.data.collections['Print kits (layout)'].hide_render = True


# (object, file, rotation that lays it flat for printing)
EXPORTS = [
    ('Base', 'base.stl', (0, 0, 0)),
    ('Chute', 'chute.stl', (0, 0, 0)),
    ('Deck', 'deck_phone_cradle.stl', (0, 0, 0)),
    ('Diffuser_L', 'diffuser_panel_x2.stl', (0, 90, 0)),
    ('Lightbox_R', 'light_box_x2.stl', (0, 90, 0)),
    ('Stand_wedge_L', 'stand_wedge_x2.stl', (0, 90, 0)),
    ('Stand_tie_1', 'stand_tie_bar_x2.stl', (0, 0, 0)),
    ('Kit_spacers (4x 1,2,4 mm)', 'height_spacers_kit.stl', (0, 0, 0)),
    ('Kit_shims (side 1-12, end 2x 1-12 mm)', 'centring_shims_kit.stl', (0, 0, 0)),
]


def export_stls(folder):
    os.makedirs(folder, exist_ok=True)
    out = {}
    for name, fn, rot in EXPORTS:
        src = bpy.data.objects[name]
        o = bpy.data.objects.new('exp', src.data.copy())
        bpy.context.scene.collection.objects.link(o)
        o.matrix_world = Matrix.Rotation(math.radians(rot[1]), 4, 'Y')   # mesh data is in the base frame
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        vs = [v.co for v in o.data.vertices]
        mn = [min(v[i] for v in vs) for i in range(3)]
        mx = [max(v[i] for v in vs) for i in range(3)]
        o.data.transform(Matrix.Translation((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2])))
        bpy.ops.wm.stl_export(filepath=os.path.join(folder, fn), export_selected_objects=True, apply_modifiers=True, global_scale=1.0)
        out[fn] = [round(mx[i] - mn[i], 1) for i in range(3)]
        bpy.data.objects.remove(o, do_unlink=True)
    return out
