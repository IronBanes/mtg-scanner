"""Mechanical check of the feeder layout (layout.py). Run:  python jig/feeder/check_layout.py   (needs numpy)

Exit code 0 = every rule passes. It checks the layout itself, so the model and the schematic (both built from it)
inherit the result:
  1 overlap      no two parts share material (sampled every 0.4 mm or finer)
  2 spin         everything that turns clears all fixed parts by 0.5 mm (only its own bearings may touch)
  3 swing        the stop finger and the sorter flap clear everything over their whole travel (0.3 mm)
  4 shafts       each shaft: two bearings, housed in the wall and seated on a shoulder; runs through both walls;
                 collars on both ends; wheels coaxial and on it; drive shafts reach their motor through a coupler
                 with enough engagement on both shafts
  5 mounts       motors bolt flat to their brackets, brackets bolt flat to the wall, bolts pass through both
  6 belts        nothing but the shafts passes through a belt loop (the belt could not be fitted); stretch 4-12 %
  7 card path    the card's path is clear, the gate gap is right, the finger stops and releases it, the sensor
                 sees it at the finger, the flap sends it into the right drawer in both positions
  8 drawers      each drawer slides right out (0.15 mm clear, the flap in either position)
  9 grounded     every part touches something that leads to the table (nothing floats)
  10 printable   every printed part fits the printer (FEEDER_PRINTER=a1: 220 x 220 x 250; a1mini: 176 cubed)
 11 up to date   SCHEMATIC.svg and firmware layout.h were generated from this exact layout.py
"""
import hashlib, math, os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import layout as L  # noqa: E402

STEP = 0.4


# ------------------------------------------------------------------------------------------ geometry
def prim_box(p, inf=0.0):
    """Local AABB of a primitive: (lo[3], hi[3])."""
    k = p[0]
    if k == 'box':
        _, x0, x1, y0, y1, z0, z1 = p
        lo, hi = [x0, y0, z0], [x1, y1, z1]
    elif k == 'cyl':
        _, ax, a, b, r, t0, t1 = p
        if ax == 'y':
            lo, hi = [a - r, t0, b - r], [a + r, t1, b + r]
        elif ax == 'z':
            lo, hi = [a - r, b - r, t0], [a + r, b + r, t1]
        else:
            lo, hi = [t0, a - r, b - r], [t1, a + r, b + r]
    elif k == 'tear':
        _, x, z, r, y0, y1 = p
        lo, hi = [x - r, y0, z - r * math.sqrt(2)], [x + r, y1, z + r]
    elif k == 'torus':
        _, x, z, y, R, r, a0, a1 = p
        lo, hi = [x - R - r, y - r, z - R - r], [x + R + r, y + r, z + R + r]
        xs, zs = [], []
        for a in list(np.linspace(a0, a1, 73)):
            xs.append(x + R * math.cos(math.radians(a)))
            zs.append(z + R * math.sin(math.radians(a)))
        lo = [min(xs) - r, y - r, min(zs) - r]
        hi = [max(xs) + r, y + r, max(zs) + r]
    else:
        raise ValueError(k)
    return np.array(lo) - inf, np.array(hi) + inf


def prim_in(p, P, inf=0.0):
    """Strictly inside primitive p (local coords P: N x 3). inf grows the shape by inf on every side."""
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    k = p[0]
    e = 1e-9
    if k == 'box':
        _, x0, x1, y0, y1, z0, z1 = p
        return ((x > x0 - inf + e) & (x < x1 + inf - e) & (y > y0 - inf + e) & (y < y1 + inf - e) &
                (z > z0 - inf + e) & (z < z1 + inf - e))
    if k == 'cyl':
        _, ax, a, b, r, t0, t1 = p
        if ax == 'y':
            u, v, t = x - a, z - b, y
        elif ax == 'z':
            u, v, t = x - a, y - b, z
        else:
            u, v, t = y - a, z - b, x
        return (u * u + v * v < (r + inf) ** 2 - e) & (t > t0 - inf + e) & (t < t1 - e + inf)
    if k == 'tear':
        _, xc, zc, r, y0, y1 = p
        r = r + inf
        dx, dz = x - xc, z - zc
        inside = (dx * dx + dz * dz < r * r - e) | ((dz <= -r / math.sqrt(2)) & (np.abs(dx) + (-dz) < r * math.sqrt(2) - e))
        return inside & (y > y0 - inf + e) & (y < y1 + inf - e)
    if k == 'torus':
        _, xc, zc, yc, R, r, a0, a1 = p
        dx, dz, dy = x - xc, z - zc, y - yc
        rho = np.sqrt(dx * dx + dz * dz)
        ok = (rho - R) ** 2 + dy * dy < (r + inf) ** 2 - e
        if a1 - a0 < 360:
            ang = np.degrees(np.arctan2(dz, dx))
            ang = (ang - a0) % 360.0
            ok &= ang <= (a1 - a0)
        return ok
    raise ValueError(k)


def pose_of(part, angle=None):
    if part['pose'] is None:
        return None
    px, pz, deg = part['pose']
    return (px, pz, deg if angle is None else angle)


def to_local(P, pose):
    if pose is None:
        return P
    px, pz, deg = pose
    t = math.radians(deg)
    c, s = math.cos(t), math.sin(t)
    u, w = P[:, 0] - px, P[:, 2] - pz
    Q = P.copy()
    Q[:, 0] = px + u * c - w * s
    Q[:, 2] = pz + u * s + w * c
    return Q


def to_world_pt(pt, pose):
    if pose is None:
        return np.array(pt, float)
    px, pz, deg = pose
    t = math.radians(deg)
    c, s = math.cos(t), math.sin(t)
    u, w = pt[0] - px, pt[2] - pz
    return np.array([px + u * c + w * s, pt[1], pz - u * s + w * c])


def part_in(part, P, angle=None, inf=0.0):
    """Points P (world) strictly inside the part (adds grown by inf; holes not shrunk)."""
    Q = to_local(P, pose_of(part, angle))
    m = np.zeros(len(P), bool)
    for p in part['add']:
        lo, hi = prim_box(p, inf)
        sel = np.all((Q > lo) & (Q < hi), axis=1) & ~m
        if sel.any():
            idx = np.nonzero(sel)[0]
            m[idx] = prim_in(p, Q[idx], inf)
    if part['sub'] and m.any():
        idx = np.nonzero(m)[0]
        cut = np.zeros(len(idx), bool)
        for p in part['sub']:
            cut |= prim_in(p, Q[idx])
        m[idx[cut]] = False
    return m


def part_box(part, angle=None, inf=0.0):
    los, his = [], []
    for p in part['add']:
        lo, hi = prim_box(p, inf)
        los.append(lo)
        his.append(hi)
    lo, hi = np.min(los, axis=0), np.max(his, axis=0)
    pose = pose_of(part, angle)
    if pose is None:
        return lo, hi
    corners = np.array([[a, b, c] for a in (lo[0], hi[0]) for b in (lo[1], hi[1]) for c in (lo[2], hi[2])])
    W = np.array([to_world_pt(c, pose) for c in corners])
    return W.min(axis=0), W.max(axis=0)


def grid(lo, hi, step=STEP):
    axes = []
    for i in range(3):
        n = max(1, int(math.ceil((hi[i] - lo[i]) / step)))
        axes.append(lo[i] + (np.arange(n) + 0.5) * (hi[i] - lo[i]) / n)
    X, Y, Z = np.meshgrid(*axes, indexing='ij')
    return np.stack([X.ravel(), Y.ravel(), Z.ravel()], axis=1)


def overlap_pts(A, B, angA=None, angB=None, infA=0.0, infB=0.0, first=False):
    """Points where A and B both have material; returns (count, example point)."""
    la, ha = part_box(A, angA, infA)
    lb, hb = part_box(B, angB, infB)
    lo, hi = np.maximum(la, lb), np.minimum(ha, hb)
    if np.any(hi - lo <= 1e-6):
        return 0, None
    P = grid(lo, hi)
    total, ex = 0, None
    for i in range(0, len(P), 400000):
        C = P[i:i + 400000]
        m = part_in(A, C, angA, infA)
        if m.any():
            m[m] = part_in(B, C[m], angB, infB)
        n = int(m.sum())
        if n:
            total += n
            if ex is None:
                ex = C[np.argmax(m)]
            if first:
                break
    return total, ex


# ------------------------------------------------------------------------------------------ rules
ERR = []
NOTES = []


def fail(rule, msg):
    ERR.append((rule, msg))


def fmt(p):
    return '(%.1f, %.1f, %.1f)' % tuple(p)


def checked():
    return [p for p in L.PARTS if p['kind'] != 'marker']


def rule_overlap():
    ps = checked()
    for i, a in enumerate(ps):
        for b in ps[i + 1:]:
            n, ex = overlap_pts(a, b)
            if n:
                fail('overlap', '%s and %s share material near %s (%d samples)' % (a['name'], b['name'], fmt(ex), n))


def own_bearings(group):
    return set(L.SHAFTS[group]['bearings']) if group in L.SHAFTS else set()


def rule_spin():
    ps = checked()
    for r in ps:
        g = r['group']
        if g not in ('feed', 'tail', 'head', 'belt'):
            continue
        for s in ps:
            if s is r or s['group'] == g:
                continue
            if s['name'] in own_bearings(g) or s['kind'] == 'ref':
                continue
            if g == 'belt' and s['name'].startswith('Pulley'):
                continue          # the belt rides on the pulleys
            if s['group'] == 'belt' and r['name'].startswith('Pulley'):
                continue
            n, ex = overlap_pts(r, s, infA=0.5)
            if n:
                fail('spin', '%s (turns) comes within 0.5 mm of %s near %s' % (r['name'], s['name'], fmt(ex)))


SWING_OK = {('Screw flap pivot', 'Feeder_sorter')}   # the screw's head bears on the wall: it is the pivot


def rule_swing():
    ps = checked()
    for g in ('finger', 'flap'):
        movers = [p for p in ps if p['group'] == g]
        a0, a1 = movers[0]['swing']
        for ang in np.linspace(a0, a1, 14):
            for m in movers:
                for s in ps:
                    if s['group'] == g or s['kind'] == 'ref' and ang != a0:
                        continue
                    if s['kind'] == 'ref':
                        continue      # the card touches the finger at UP by design
                    if (m['name'], s['name']) in SWING_OK:
                        continue
                    n, ex = overlap_pts(m, s, angA=ang, infA=0.3)
                    if n:
                        fail('swing', '%s at %.1f deg comes within 0.3 mm of %s near %s' %
                             (m['name'], ang, s['name'], fmt(ex)))


def cyl_y(p):
    """The first y-axis cylinder of a part: (x, z, r, y0, y1)."""
    for q in p['add']:
        if q[0] == 'cyl' and q[1] == 'y':
            return q[2], q[3], q[4], q[5], q[6]
    raise ValueError(p['name'])


def frame_at(x):
    """The frame (or, split for a small printer, the frame piece) that holds the walls at x."""
    for p in L.PARTS:
        if p['name'].startswith('Feeder_frame'):
            lo, hi = part_box(p)
            if lo[0] < x < hi[0]:
                return p
    raise ValueError(x)


def rule_shafts():
    for key, s in L.SHAFTS.items():
        sh = L.get('Shaft %s' % key)
        x, z, r, y0, y1 = cyl_y(sh)
        frame = frame_at(x)
        t = s['title']
        if abs(r - L.SHAFT_R) > 1e-6:
            fail('shafts', '%s shaft is not 5 mm' % t)
        if y0 > -L.WALL_OUT - L.COLLAR_W or y1 < L.WALL_OUT + L.COLLAR_W:
            fail('shafts', '%s shaft does not reach through both walls and their collars (y %.1f..%.1f)' % (t, y0, y1))
        if len(s['bearings']) != 2:
            fail('shafts', '%s shaft has %d bearings, needs 2' % (t, len(s['bearings'])))
        for bn in s['bearings']:
            b = L.get(bn)
            bx, bz, br, by0, by1 = cyl_y(b)
            if abs(bx - x) > 1e-6 or abs(bz - z) > 1e-6:
                fail('shafts', '%s is not on the %s shaft\'s axis' % (bn, t))
            if by0 < y0 or by1 > y1:
                fail('shafts', '%s hangs off the end of the %s shaft' % (bn, t))
            bore = min(q[4] for q in b['sub'])
            if abs(bore - r) > 1e-6:
                fail('shafts', '%s bore %.2f does not fit the shaft' % (bn, bore * 2))
            # housed: frame material all round, 1 mm outside the bearing, at its mid-plane
            ym = (by0 + by1) / 2
            ang = np.radians(np.arange(0, 360, 5))
            ring = np.stack([bx + (br + 1.0) * np.cos(ang), np.full(len(ang), ym), bz + (br + 1.0) * np.sin(ang)], 1)
            held = part_in(frame, ring).mean()
            if held < 0.7:
                fail('shafts', '%s is only %.0f %% surrounded by the frame wall' % (bn, held * 100))
            # pocket fit
            pk = [q for q in frame['sub'] if q[0] == 'tear' and abs(q[1] - bx) < 1e-6 and abs(q[2] - bz) < 1e-6
                  and q[4] <= ym <= q[5]]
            if not pk:
                fail('shafts', '%s has no pocket in the frame' % bn)
            elif not 0 <= pk[0][3] - br <= 0.1:
                fail('shafts', '%s pocket radius %.2f vs bearing %.2f: not a press fit' % (bn, pk[0][3], br))
            # seated on a shoulder that holds the outer ring and clears the inner ring
            sgn = 1 if ym > 0 else -1
            ysh = sgn * (L.POCKET_Y0 - 0.5)
            outer = np.stack([bx + (br - 1.0) * np.cos(ang), np.full(len(ang), ysh), bz + (br - 1.0) * np.sin(ang)], 1)
            inner = np.stack([bx + 4.0 * np.cos(ang), np.full(len(ang), ysh), bz + 4.0 * np.sin(ang)], 1)
            if part_in(frame, outer).mean() < 0.95:
                fail('shafts', '%s has no shoulder behind its outer ring' % bn)
            if part_in(frame, inner).any():
                fail('shafts', 'the shoulder behind %s touches the turning inner ring' % bn)
        for fn in s['fixed']:
            f = L.get(fn)
            fx, fz, fr, fy0, fy1 = cyl_y(f) if f['add'][0][0] == 'cyl' else (None,) * 5
            if f['add'][0][0] == 'torus':
                q = f['add'][0]
                fx, fz, fy0, fy1 = q[1], q[2], q[3], q[3]
            if abs(fx - x) > 1e-6 or abs(fz - z) > 1e-6:
                fail('shafts', '%s is not on the %s shaft\'s axis' % (fn, t))
            if f['add'][0][0] == 'cyl':
                bores = [q[4] for q in f['sub'] if q[0] == 'cyl' and q[1] == 'y' and abs(q[2] - x) < 1e-6]
                if not bores or abs(min(bores) - r) > 1e-6:
                    fail('shafts', '%s has no 5 mm bore for the %s shaft' % (fn, t))
                if not fn.startswith('Coupler') and (fy0 < y0 - 1e-6 or fy1 > y1 + 1e-6):
                    fail('shafts', '%s is not fully on the %s shaft' % (fn, t))
        collars = [c for c in s['fixed'] if c.startswith('Collar')]
        if len(collars) != 2:
            fail('shafts', '%s shaft needs a collar at each end' % t)
        if s['driven']:
            c = L.get(s['coupler'])
            cxx, czz, cr, cy0, cy1 = cyl_y(c)
            m = L.get(s['motor'])
            ms = [q for q in m['add'] if q[0] == 'cyl' and abs(q[4] - L.SHAFT_R) < 1e-6]
            if not ms:
                fail('shafts', '%s has no shaft' % s['motor'])
                continue
            _, _, mx, mz, mr, my0, my1 = ms[0]
            if abs(mx - x) > 1e-6 or abs(mz - z) > 1e-6:
                fail('shafts', '%s\'s shaft is not in line with the %s shaft' % (s['motor'], t))
            if abs(cxx - x) > 1e-6 or abs(czz - z) > 1e-6:
                fail('shafts', '%s is not in line with the %s shaft' % (s['coupler'], t))
            e1 = min(y1, cy1) - max(y0, cy0)
            e2 = min(my1, cy1) - max(my0, cy0)
            if e1 < 10:
                fail('shafts', 'only %.1f mm of the %s shaft is in its coupler (needs 10)' % (e1, t))
            if e2 < 6:
                fail('shafts', 'only %.1f mm of %s\'s shaft is in its coupler (needs 6)' % (e2, s['motor']))
            if y1 > my0 - 0.5:
                fail('shafts', 'the %s shaft and %s\'s shaft would butt inside the coupler' % (t, s['motor']))
            NOTES.append('%s: %s -> coupler (%.1f mm on the shaft, %.1f mm on the motor) -> %s' %
                         (t, ' + '.join(s['bearings']), e1, e2, s['motor']))


def rule_mounts():
    for key, s in L.SHAFTS.items():
        if not s['driven']:
            continue
        mn = s['motor_name']
        m, br = L.get('Motor %s' % mn), L.get('Motor_bracket %s' % mn)
        face = max(q[4] for q in br['add'] if q[0] == 'box')        # bracket's outermost y face
        body = [q for q in m['add'] if q[0] == 'cyl' and q[4] > 10][0]
        if abs(body[5] - face) > 1e-6:
            fail('mounts', 'Motor %s is not flat on its bracket (face %.1f vs %.1f)' % (mn, body[5], face))
        flange = min(q[3] for q in br['add'] if q[0] == 'box')
        if abs(flange - L.WALL_OUT) > 1e-6:
            fail('mounts', 'Motor_bracket %s is not flat on the frame wall' % mn)
        for p in L.PARTS:
            if p['name'].startswith('Bolt %s' % mn):
                q = [c for c in p['add'] if abs(c[4] - 1.5) < 1e-6][0]
                if q[5] > L.WALL_IN or q[6] < L.WALL_OUT + 3:
                    fail('mounts', '%s does not pass through both the wall and the bracket' % p['name'])
            if p['name'].startswith('Screw %s ear' % mn):
                q = [c for c in p['add'] if abs(c[4] - 1.5) < 1e-6][0]
                if q[5] > L.Y_PLATE0 or q[6] < L.Y_MOTOR + 1:
                    fail('mounts', '%s does not pass through the bracket and the motor ear' % p['name'])


def rule_belts():
    ps = checked()
    for bn in ('Belt +y', 'Belt -y'):
        b = L.get(bn)
        y = b['add'][0][3]
        tor = [q for q in b['add'] if q[0] == 'torus']
        for q in tor:
            pul = [p for p in ps if p['name'].startswith('Pulley') and abs(cyl_y(p)[0] - q[1]) < 1e-6 and
                   cyl_y(p)[3] < y < cyl_y(p)[4]]
            if not pul:
                fail('belts', '%s has no pulley under its bend at x %.1f' % (bn, q[1]))
        top = [q for q in b['add'] if q[0] == 'cyl' and q[3] > L.Z_PUL][0]
        if abs(top[3] + top[4] - L.Z_BELT) > 1e-6:
            fail('belts', '%s top is not at the belt height' % bn)
        # the loop's inside, in its own plane
        xs = np.arange(L.X_TAIL - L.PITCH_R + 2, L.X_HEAD + L.PITCH_R - 2, 0.5)
        zs = np.arange(L.Z_PUL - L.PITCH_R + 2, L.Z_PUL + L.PITCH_R - 2, 0.5)
        X, Z = np.meshgrid(xs, zs, indexing='ij')
        P = np.stack([X.ravel(), np.full(X.size, y), Z.ravel()], 1)
        inner = L.PITCH_R - 1.5
        dt = np.hypot(P[:, 0] - L.X_TAIL, P[:, 2] - L.Z_PUL)
        dh = np.hypot(P[:, 0] - L.X_HEAD, P[:, 2] - L.Z_PUL)
        keep = (((P[:, 0] >= L.X_TAIL) & (P[:, 0] <= L.X_HEAD) & (np.abs(P[:, 2] - L.Z_PUL) < inner)) |
                (dt < inner) | (dh < inner))
        P = P[keep]
        for p in ps:
            if p['group'] in ('tail', 'head', 'belt') or p['kind'] == 'ref':
                continue
            hit = part_in(p, P, pose_of(p) and p['pose'][2])
            if hit.any():
                fail('belts', '%s passes through the loop of %s near %s: the belt could not be fitted' %
                     (p['name'], bn, fmt(P[np.argmax(hit)])))
        # stretch
        loop = 2 * (L.X_HEAD - L.X_TAIL) + 2 * math.pi * L.PITCH_R
        free = math.pi * (85 + L.CORD)          # O-ring 85 x 3: centre-line length
        st = loop / free - 1
        if not 0.04 <= st <= 0.12:
            fail('belts', '%s stretch %.1f %% (want 4-12 %%)' % (bn, st * 100))
    tyre = math.pi * (2 * L.HUB_R + L.CORD) / (math.pi * (26 + L.CORD)) - 1
    if not 0.04 <= tyre <= 0.12:
        fail('belts', 'roller tyre stretch %.1f %% (want 4-12 %%)' % (tyre * 100))
    NOTES.append('belt O-ring 85 x 3: %.1f %% stretch; tyre O-ring 26 x 3: %.1f %%' %
                 ((2 * (L.X_HEAD - L.X_TAIL) + 2 * math.pi * L.PITCH_R) / (math.pi * 88) * 100 - 100, tyre * 100))


def rule_card():
    ps = checked()
    finger = [p for p in ps if p['group'] == 'finger']
    # a. the path over the belts, finger DOWN
    C = grid(np.array([L.X_GATE + 2.6, -L.CARD_L / 2, L.Z_BELT + 0.02]),
             np.array([L.X1, L.CARD_L / 2, L.Z_BELT + L.CARD_T + 0.5]), 0.5)
    for p in ps:
        if p['kind'] == 'ref':
            continue
        ang = L.FINGER_DOWN if p['group'] == 'finger' else None
        hit = part_in(p, C, ang)
        if hit.any():
            fail('card path', '%s blocks the card\'s path near %s' % (p['name'], fmt(C[np.argmax(hit)])))
    # b. the gate
    blade_z = min(q[5] for q in L.get('Gate_blade')['add'])          # the blade's real bottom edge
    roller = [q for q in L.get('Feed_roller')['add'] + [L.get('Tyre +y')['add'][0]] if q[0] in ('cyl', 'torus')]
    rx, rz = L.X_ROLL, L.Z_ROLL
    r_out = max((q[4] if q[0] == 'cyl' else q[4] + q[5]) for q in roller)  # tyre outside radius
    top = rz + math.sqrt(max(0.0, r_out ** 2 - (L.X_GATE - rx) ** 2))
    gap = blade_z - top
    if abs(gap - L.GATE) > 0.005:
        fail('card path', 'gate gap over the roller is %.3f, not %.2f' % (gap, L.GATE))
    if not L.CARD_T < gap < 2 * L.CARD_T:
        fail('card path', 'gate gap %.2f lets %s through' % (gap, 'no card' if gap <= L.CARD_T else 'two cards'))
    G = grid(np.array([L.X_GATE + 0.05, -L.CARD_L / 2, L.ROLLER_TOP_AT_GATE + 0.02]),
             np.array([L.X_GATE + 2.45, L.CARD_L / 2, L.GATE_Z - 0.02]), 0.3)
    for p in ps:
        if p['kind'] != 'ref' and part_in(p, G).any():
            fail('card path', '%s closes the gate gap' % p['name'])
    # c. guides
    if L.HY - L.CARD_L / 2 < 0.5:
        fail('card path', 'card guides are too tight')
    # d. stop finger
    blade = [q for q in L.get('Stop_finger')['add'] if q[6] > L.BED][0]
    if abs(blade[1] - L.X_STOP) > 1e-6:
        fail('card path', 'the finger face is not at the stop position')
    if blade[6] < L.Z_BELT + L.CARD_T + 3:
        fail('card path', 'the finger stands too low to stop the card')
    tip = to_world_pt((blade[2], 0, blade[6]), (L.PIV_X, L.PIV_Z, L.FINGER_DOWN))
    tip2 = to_world_pt((blade[1], 0, blade[6]), (L.PIV_X, L.PIV_Z, L.FINGER_DOWN))
    if max(tip[2], tip2[2]) > L.BED - 0.5:
        fail('card path', 'finger DOWN still stands %.1f mm above the bed' % (max(tip[2], tip2[2]) - L.BED))
    NOTES.append('finger: UP %.1f mm over the bed, DOWN %.1f mm under it (servo %.0f deg = %d us)' %
                 (blade[6] - L.BED, L.BED - max(tip[2], tip2[2]), L.FINGER_DOWN, L.STOP_DOWN_US - L.STOP_UP_US))
    # e. sensor: under the card at the stop, and the settle move carries the card from first sight to the finger
    if not (L.X_STOP - L.CARD_W + 3 < L.X_SENS - 3.4 and L.X_SENS + 3.4 < L.X_STOP - 1):
        fail('card path', 'the card sensor is not under the stopped card')
    need = L.X_STOP - (L.X_SENS - 3.4) + 3
    if L.SETTLE_MM < need:
        fail('card path', 'SETTLE_MM %.0f is too short: the card needs %.0f mm to reach the finger' % (L.SETTLE_MM, need))
    if L.FEED_MM < (L.X_GATE + 2) - (L.X_GATE - 1 - L.CARD_W):
        fail('card path', 'FEED_MM does not push the card fully out of the hopper')
    if L.EJECT_MM < (L.X_HEAD + 1) - (L.X_STOP - L.CARD_W):
        fail('card path', 'EJECT_MM does not carry the card off the belts')
    # f. flap and drawers. Rest = ramp: the card slides off its low end into the GOOD drawer. Bad card: the flap
    #    stands up as a wall past the bed's end and the card drops into the PROBLEM drawer under the ramp.
    flap = L.get('Sorter_flap')
    plate = flap['add'][0]
    hx, hz = L.HINGE_X, L.HINGE_Z
    ramp = (hx, hz, L.FLAP_RAMP)
    hi_corner = to_world_pt((plate[1], 0, plate[6]), ramp)
    exit_pt = to_world_pt((plate[2], 0, plate[6]), ramp)
    if not (L.X1 < hi_corner[0] < L.X1 + 4 and L.BED - 3 < hi_corner[2] < L.BED):
        fail('card path', "the ramp starts at %s, not just past and under the bed's end" % fmt(hi_corner))
    if L.FLAP_RAMP < 25:
        fail('card path', 'the ramp (%.0f deg) is too flat for a card to slide' % L.FLAP_RAMP)
    good, prob = L.get('Drawer_good'), L.get('Drawer_problem')
    g_lo, g_hi = part_box(good)
    p_lo, p_hi = part_box(prob)
    g_floor = max(q[6] for q in good['add'] if q[6] - q[5] <= 2.01 and q[2] - q[1] > 50)   # floor top
    g_near = min((q for q in good['add'] if q[2] - q[1] <= 2.01 and q[4] - q[3] > 50), key=lambda q: q[1])  # near wall
    if not (g_lo[0] < exit_pt[0] - 1 and g_near[2] < exit_pt[0] + 1):
        fail('card path', "the ramp's low end (x %.1f) is not over the GOOD drawer's near wall" % exit_pt[0])
    if g_near[6] > exit_pt[2] - 15:
        fail('card path', "the GOOD drawer's near wall stands too close under the ramp's end")
    inside = g_hi[0] - 5 - g_near[2]
    if inside < L.CARD_W + 20:
        fail('card path', 'the GOOD drawer is only %.0f mm long inside' % inside)
    lo, hi = part_box(flap, L.FLAP_WALL)
    if lo[0] < hx - L.FLAP_HUB_R - 0.6:
        fail('card path', 'the flap as a wall leans over the PROBLEM drawer')
    p_in = (p_lo[0] + 1.5, min(p_hi[0], lo[0]) - 1.5)
    if p_in[0] > L.X1 + 6 or p_in[1] - p_in[0] < L.CARD_W + 2:
        fail('card path', 'the PROBLEM drawer (x %.0f..%.0f inside) does not catch a card dropping off the bed' % p_in)
    stack = exit_pt[2] - 3 - g_floor
    NOTES.append('flap: ramp %.0f deg from x %.1f, z %.1f (bed ends x %.0f, z %.0f) to x %.1f, z %.1f; wall up to z %.0f'
                 % (L.FLAP_RAMP, hi_corner[0], hi_corner[2], L.X1, L.BED, exit_pt[0], exit_pt[2], hi[2]))
    NOTES.append("GOOD drawer: %.0f mm long inside, %.0f mm of stack under the ramp's end (%.0f cards lying flat); "
                 'PROBLEM drawer %.0f mm long inside' % (inside, stack, stack / L.CARD_T, p_in[1] - p_in[0]))


def shifted(part, d):
    """A copy of an un-posed part moved by d = (dx, dy, dz)."""
    dx, dy, dz = d

    def mv(q):
        k = q[0]
        if k == 'box':
            return ('box', q[1] + dx, q[2] + dx, q[3] + dy, q[4] + dy, q[5] + dz, q[6] + dz)
        if k == 'cyl':
            ax = q[1]
            if ax == 'y':
                return ('cyl', 'y', q[2] + dx, q[3] + dz, q[4], q[5] + dy, q[6] + dy)
            if ax == 'z':
                return ('cyl', 'z', q[2] + dx, q[3] + dy, q[4], q[5] + dz, q[6] + dz)
            return ('cyl', 'x', q[2] + dy, q[3] + dz, q[4], q[5] + dx, q[6] + dx)
        raise ValueError(k)
    return dict(part, add=[mv(q) for q in part['add']], sub=[mv(q) for q in part['sub']])


def rule_drawers():
    """Each drawer slides its whole travel clear of everything (0.15 mm; it rides 0.2 mm up, on its runners), with
    the flap at rest and as a wall, and at the end of its travel it is right out of the sorter."""
    ps = checked()
    frame = L.get('Feeder_sorter')
    f_lo, f_hi = part_box(frame)
    for d in [p for p in ps if p.get('slide')]:
        v = np.array(d['slide'], float)
        for t in np.linspace(0, 1, 11):
            q = shifted(d, v * t + np.array([0, 0, 0.2]))
            for s in ps:
                if s is d or s['kind'] == 'ref':
                    continue
                angs = [None] if s['group'] != 'flap' else [L.FLAP_RAMP, L.FLAP_WALL]
                for a in angs:
                    n, ex = overlap_pts(q, s, angB=a, infA=0.15, first=True)
                    if n:
                        fail('drawers', '%s, %.0f mm out, hits %s%s near %s' %
                             (d['name'], t * np.linalg.norm(v), s['name'],
                              '' if a is None else ' (flap at %.0f deg)' % a, fmt(ex)))
        lo, hi = part_box(shifted(d, v))
        k = int(np.argmax(np.abs(v)))
        out = lo[k] >= f_hi[k] if v[k] > 0 else hi[k] <= f_lo[k]
        if not out:
            fail('drawers', '%s does not come right out of the sorter' % d['name'])


def rule_grounded():
    ps = checked()
    n = len(ps)
    adj = {i: set() for i in range(n)}
    for i in range(n):
        for j in range(i + 1, n):
            c, _ = overlap_pts(ps[i], ps[j], infA=0.6, first=True)
            if c:
                adj[i].add(j)
                adj[j].add(i)
    # seeded by what actually stands on the table (z = 0), not by name
    seeds = [i for i, p in enumerate(ps) if p['pose'] is None and part_box(p)[0][2] <= 1e-6]
    # a part with a broad underside a hair above the table is meant to stand on it, and doesn't (side contact with a
    # neighbour would otherwise count it as grounded). Pegs sitting in blind holes are narrow, so they don't count.
    for p in ps:
        lo, hi = part_box(p)
        z0 = lo[2]
        if p['pose'] is None and 1e-6 < z0 < 2.5:
            P = grid(np.array([lo[0], lo[1], z0 + 0.1]), np.array([hi[0], hi[1], z0 + 0.3]), 1.0)
            area = part_in(p, P).sum() * (hi[0] - lo[0]) * (hi[1] - lo[1]) / max(1, len(P))
            if area > 200:
                fail('grounded', '%s hovers %.1f mm above the table' % (p['name'], z0))
    seen, todo = set(seeds), list(seeds)
    while todo:
        k = todo.pop()
        for j in adj[k]:
            if j not in seen:
                seen.add(j)
                todo.append(j)
    for i, p in enumerate(ps):
        if i not in seen:
            fail('grounded', '%s floats: it touches nothing that leads to the table' % p['name'])


def rule_printable():
    done = set()
    for p in L.PARTS:
        if p['kind'] != 'printed' or p['stl'] in done:
            continue
        done.add(p['stl'])
        lo, hi = part_box(dict(p, pose=None))
        d, bed = sorted(hi - lo), sorted(L.PRINT_MAX)
        if any(a > b for a, b in zip(d, bed)):
            fail('printable', '%s (%.0f x %.0f x %.0f) does not fit the %s (%.0f x %.0f x %.0f usable)'
                 % (p['stl'], *d, L.PRINTER_NAME, *L.PRINT_MAX))


def layout_hash():
    with open(os.path.join(HERE, 'layout.py'), 'rb') as f:
        return hashlib.sha256(f.read().replace(b'\r\n', b'\n')).hexdigest()[:16]


def rule_up_to_date():
    """The committed SCHEMATIC.svg and layout.h are exactly what make_docs.py makes now (so a change to the layout
    or to the generator itself is caught), not just stamped with this layout's hash."""
    import make_docs  # noqa: E402  (imports this module; only its pure helpers are used)
    svg, hdr = make_docs.make(list(ERR), list(NOTES))
    for rel, want in (('SCHEMATIC%s.svg' % L.SUFFIX, svg), (os.path.join('firmware', 'feeder', 'layout.h'), hdr),
                      (os.path.join('wokwi', 'diagram.json'), make_docs.wokwi_text())):
        path = os.path.join(HERE, rel)
        have = open(path, encoding='utf-8').read() if os.path.exists(path) else None
        if have != want:
            fail('up to date', '%s is not what make_docs.py makes from this layout.py: run python jig/feeder/make_docs.py'
                 % rel)
    ino = open(os.path.join(HERE, 'firmware', 'feeder', 'feeder.ino'), encoding='utf-8').read()
    if '#include "layout.h"' not in ino:
        fail('up to date', 'feeder.ino does not include layout.h')


RULES = [('overlap', rule_overlap), ('spin', rule_spin), ('swing', rule_swing), ('shafts', rule_shafts),
         ('mounts', rule_mounts), ('belts', rule_belts), ('card path', rule_card), ('drawers', rule_drawers),
         ('grounded', rule_grounded),
         ('printable', rule_printable)]


def run(include_up_to_date=True, verbose=True):
    ERR.clear()
    NOTES.clear()
    rules = RULES + ([('up to date', rule_up_to_date)] if include_up_to_date else [])
    for name, fn in rules:
        before = len(ERR)
        fn()
        if verbose:
            print('%-11s %s' % (name, 'ok' if len(ERR) == before else '%d problem(s)' % (len(ERR) - before)))
    return list(ERR), list(NOTES)


if __name__ == '__main__':
    errs, notes = run()
    for n in notes:
        print('  note:', n)
    for r, m in errs:
        print('FAIL [%s] %s' % (r, m))
    print('%d problem(s), %d parts checked' % (len(errs), len(checked())))
    sys.exit(1 if errs else 0)
