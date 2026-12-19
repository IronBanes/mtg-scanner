"""Writes SCHEMATIC.svg and firmware/feeder/layout.h from layout.py, after running the mechanical check.

    python jig/feeder/make_docs.py          (needs numpy, for the check)

Every shape in the drawing is a true section through the parts in layout.py, so the drawing can't disagree with the
model or the STLs. Don't edit SCHEMATIC.svg or layout.h by hand: change layout.py and run this again.
"""
import math, os, sys
from collections import Counter, OrderedDict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import layout as L  # noqa: E402
import check_layout as CK  # noqa: E402

COL = dict(black=('#7d838c', '#2b2f35'), grey=('#c3c9d1', '#454b53'), blue=('#4f7fe0', '#1f3f80'),
           red=('#e05a5a', '#7a1f1f'), metal=('#d9dce1', '#4a4f57'), rubber=('#262626', '#000'),
           motor=('#e6e9ee', '#4a4f57'), servo=('#3466c2', '#14306b'), pcb=('#3f9b62', '#1c4f30'),
           card=('#e9cf98', '#8a6a2e'), cardb=('#c9a86a', '#6b5022'), phone=('#33405a', '#151b27'),
           white=('#f7f7f4', '#9a9a92'), screen=('#0b1730', '#000'), green=('#2fa84f', '#14532d'), led=('#ffe38a', '#a07a10'),
           belt=('#9a5b22', '#4a2a0c'))
GREEN = '#18a64a'


# ------------------------------------------------------------------------------------------ 2-D sections
def sect(p, view, c):
    """Section of one primitive by a plane. view 'xz' (cut y=c), 'yz' (cut x=c, looking -x: u=y), 'xy' (cut z=c).
    Returns shapes in (u, v) mm: ('rect', u0, u1, v0, v1) | ('circ', u, v, r) | ('path', [(u, v), ...]) |
    ('ann', u, v, r0, r1, a0, a1)."""
    k = p[0]
    out = []
    if k == 'box':
        _, x0, x1, y0, y1, z0, z1 = p
        if view == 'xz' and y0 < c < y1:
            out.append(('rect', x0, x1, z0, z1))
        elif view == 'yz' and x0 < c < x1:
            out.append(('rect', y0, y1, z0, z1))
        elif view == 'xy' and z0 < c < z1:
            out.append(('rect', x0, x1, y0, y1))
    elif k == 'cyl':
        _, ax, a, b, r, t0, t1 = p
        if ax == 'y':              # (x=a, z=b), along y
            if view == 'xz' and t0 < c < t1:
                out.append(('circ', a, b, r))
            elif view == 'yz' and abs(c - a) < r:
                h = math.sqrt(r * r - (c - a) ** 2)
                out.append(('rect', t0, t1, b - h, b + h))
            elif view == 'xy' and abs(c - b) < r:
                h = math.sqrt(r * r - (c - b) ** 2)
                out.append(('rect', a - h, a + h, t0, t1))
        elif ax == 'z':            # (x=a, y=b), along z
            if view == 'xz' and abs(c - b) < r:
                h = math.sqrt(r * r - (c - b) ** 2)
                out.append(('rect', a - h, a + h, t0, t1))
            elif view == 'yz' and abs(c - a) < r:
                h = math.sqrt(r * r - (c - a) ** 2)
                out.append(('rect', b - h, b + h, t0, t1))
            elif view == 'xy' and t0 < c < t1:
                out.append(('circ', a, b, r))
        else:                      # (y=a, z=b), along x
            if view == 'xz' and abs(c - a) < r:
                h = math.sqrt(r * r - (c - a) ** 2)
                out.append(('rect', t0, t1, b - h, b + h))
            elif view == 'yz' and t0 < c < t1:
                out.append(('circ', a, b, r))
            elif view == 'xy' and abs(c - b) < r:
                h = math.sqrt(r * r - (c - b) ** 2)
                out.append(('rect', t0, t1, a - h, a + h))
    elif k == 'tear':
        _, x, z, r, y0, y1 = p
        if view == 'xz' and y0 < c < y1:
            pts = [(x + r * math.cos(math.radians(a)), z + r * math.sin(math.radians(a))) for a in range(-45, 226, 9)]
            pts.append((x, z - r * math.sqrt(2)))
            out.append(('path', pts))
        elif view == 'yz' and abs(c - x) < r:
            dx = abs(c - x)
            top = z + math.sqrt(r * r - dx * dx)
            bot = z - (r * math.sqrt(2) - dx) if dx < r / math.sqrt(2) else z - math.sqrt(r * r - dx * dx)
            out.append(('rect', y0, y1, bot, top))
        elif view == 'xy':
            dz = c - z
            if -r / math.sqrt(2) <= dz < r:
                h = math.sqrt(r * r - dz * dz)
            else:
                h = r * math.sqrt(2) + dz if dz < 0 else 0
            if h > 0:
                out.append(('rect', x - h, x + h, y0, y1))
    elif k == 'torus':
        _, x, z, y, R, r, a0, a1 = p
        if view == 'xz' and abs(c - y) < r:
            h = math.sqrt(r * r - (c - y) ** 2)
            out.append(('ann', x, z, R - h, R + h, a0, a1))
        elif view in ('yz', 'xy'):
            for sgn in (1, -1):
                if view == 'yz':
                    q = (c - x) / R
                    if abs(q) > 1:
                        continue
                    a = math.degrees(math.acos(q)) * sgn
                    if (a - a0) % 360 > (a1 - a0) and a1 - a0 < 360:
                        continue
                    out.append(('circ', y, z + R * math.sin(math.radians(a)), r))
                else:
                    q = (c - z) / R
                    if abs(q) > 1:
                        continue
                    a = math.degrees(math.asin(q))
                    a = a if sgn > 0 else 180 - a
                    if (a - a0) % 360 > (a1 - a0) and a1 - a0 < 360:
                        continue
                    out.append(('circ', x + R * math.cos(math.radians(a)), y, r))
    return out


class Panel:
    def __init__(self, svg, x, y, w, h, u0, u1, v0, v1, title=None, flip_u=False):
        self.svg, self.x, self.y, self.w, self.h = svg, x, y, w, h
        self.s = min(w / (u1 - u0), h / (v1 - v0))
        self.u0, self.v1, self.flip = u0, v1, flip_u
        self.u1 = u1
        self.ox = x + (w - self.s * (u1 - u0)) / 2
        self.oy = y + (h - self.s * (v1 - v0)) / 2
        self.cid = svg.new_id()
        svg.out.append('<clipPath id="%s"><rect x="%.1f" y="%.1f" width="%.1f" height="%.1f"/></clipPath>' %
                       (self.cid, x, y, w, h))
        if title:
            svg.text(x, y - 10, title, size=17, bold=True)

    def P(self, u, v):
        if self.flip:
            u = self.u0 + self.u1 - u
        return self.ox + self.s * (u - self.u0), self.oy + self.s * (self.v1 - v)

    def shape(self, sh):
        k = sh[0]
        if k == 'rect':
            _, u0, u1, v0, v1 = sh
            (a, b), (c, d) = self.P(u0, v1), self.P(u1, v0)
            return '<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f"/>' % (min(a, c), min(b, d), abs(c - a), abs(d - b))
        if k == 'circ':
            _, u, v, r = sh
            a, b = self.P(u, v)
            return '<circle cx="%.2f" cy="%.2f" r="%.2f"/>' % (a, b, r * self.s)
        if k == 'path':
            pts = [self.P(u, v) for u, v in sh[1]]
            return '<path d="M%s Z"/>' % ' L'.join('%.2f %.2f' % q for q in pts)
        if k == 'ann':
            _, u, v, r0, r1, a0, a1 = sh
            n = max(8, int((a1 - a0) / 6))
            outer = [(u + r1 * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
                      v + r1 * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
            inner = [(u + r0 * math.cos(math.radians(a1 - (a1 - a0) * i / n)),
                      v + r0 * math.sin(math.radians(a1 - (a1 - a0) * i / n))) for i in range(n + 1)]
            pts = [self.P(*q) for q in outer + inner]
            return '<path d="M%s Z"/>' % ' L'.join('%.2f %.2f' % q for q in pts)
        raise ValueError(k)

    def part(self, p, view, c, angle=None, style='solid', fill=None):
        """Draw a part's true section (adds minus subs). xz views turn posed parts about their pivot."""
        pose = CK.pose_of(p, angle)
        adds = [s for q in p['add'] for s in sect(q, view, c)]
        if not adds:
            return False
        subs = [s for q in p['sub'] for s in sect(q, view, c)]
        f, st = COL[p['mat']]
        if fill:
            f = fill
        sv = self.svg
        mid, clip = sv.new_id(), sv.new_id()
        tr = ''
        if pose and view == 'xz' and abs(pose[2]) > 1e-9:
            a, b = self.P(pose[0], pose[1])
            tr = ' transform="rotate(%.3f %.2f %.2f)"' % (pose[2], a, b)
        elif pose and abs(pose[2]) > 1e-9:
            return False                 # turned parts are only drawn in side views
        o = sv.out
        o.append('<g clip-path="url(#%s)">' % self.cid)
        o.append('<g%s>' % tr)
        if subs:
            o.append('<mask id="%s" maskUnits="userSpaceOnUse" x="0" y="0" width="%d" height="%d">'
                     '<rect width="%d" height="%d" fill="#fff"/><g fill="#000">%s</g></mask>' %
                     (mid, sv.W, sv.H, sv.W, sv.H, ''.join(self.shape(s) for s in subs)))
            o.append('<clipPath id="%s">%s</clipPath>' % (clip, ''.join(self.shape(s) for s in adds)))
        dash = ' stroke-dasharray="5 3"' if style == 'ghost' else ''
        op = ' opacity="0.45"' if style == 'ghost' else (' opacity="0.55"' if style == 'behind' else '')
        o.append('<g fill="%s" stroke="%s" stroke-width="0.9"%s%s%s>%s</g>' %
                 (f if style != 'outline' else 'none', st, dash, op, ' mask="url(#%s)"' % mid if subs else '',
                  ''.join(self.shape(s) for s in adds)))
        if subs:
            o.append('<g fill="none" stroke="%s" stroke-width="0.7" clip-path="url(#%s)"%s>%s</g>' %
                     (st, clip, op, ''.join(self.shape(s) for s in subs)))
        o.append('</g></g>')
        return True

    def callout(self, text, target, at, colour=GREEN):
        tx, ty = self.P(*target)
        bx, by = self.P(*at)
        o = self.svg.out
        o.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="2"/>' % (bx, by, tx, ty, colour))
        o.append('<circle cx="%.1f" cy="%.1f" r="4" fill="%s"/>' % (tx, ty, colour))
        w = max(22, 8.2 * len(str(text)) + 10)
        o.append('<rect x="%.1f" y="%.1f" width="%.1f" height="22" rx="11" fill="#fff" stroke="%s" stroke-width="2"/>' %
                 (bx - w / 2, by - 11, w, colour))
        o.append('<text x="%.1f" y="%.1f" text-anchor="middle" font-size="13" font-weight="bold">%s</text>' %
                 (bx, by + 4.5, esc(text)))

    def dim(self, a, b, text, off=(0, 0), colour='#b0306a'):
        """Dimension line between world points a and b, shifted by off (mm), text in the middle."""
        (x1, y1), (x2, y2) = self.P(a[0] + off[0], a[1] + off[1]), self.P(b[0] + off[0], b[1] + off[1])
        ea, eb = self.P(*a), self.P(*b)
        o = self.svg.out
        for (ex, ey), (dx, dy) in ((ea, (x1, y1)), (eb, (x2, y2))):
            if abs(ex - dx) + abs(ey - dy) > 1:
                o.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="0.8" '
                         'stroke-dasharray="2 2"/>' % (ex, ey, dx, dy, colour))
        o.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="1.2" '
                 'marker-start="url(#arr)" marker-end="url(#arr)"/>' % (x1, y1, x2, y2, colour))
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        vert = abs(x2 - x1) < abs(y2 - y1)
        if vert:
            o.append('<text x="%.1f" y="%.1f" font-size="12" fill="%s" text-anchor="start" '
                     'paint-order="stroke" stroke="#fff" stroke-width="3">%s</text>' % (mx + 4, my + 4, colour, esc(text)))
        else:
            o.append('<text x="%.1f" y="%.1f" font-size="12" fill="%s" text-anchor="middle" '
                     'paint-order="stroke" stroke="#fff" stroke-width="3">%s</text>' % (mx, my - 4, colour, esc(text)))

    def note(self, u, v, text, size=12, colour='#333', anchor='start', bold=False):
        x, y = self.P(u, v)
        self.svg.text(x, y, text, size=size, colour=colour, anchor=anchor, bold=bold)

    def frame(self):
        self.svg.out.append('<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" fill="none" stroke="#ccc"/>' %
                            (self.x, self.y, self.w, self.h))


def esc(t):
    return str(t).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


class SVG:
    def __init__(self, W, H):
        self.W, self.H, self.out, self.n = W, H, [], 0

    def new_id(self):
        self.n += 1
        return 'i%d' % self.n

    def text(self, x, y, t, size=13, colour='#222', anchor='start', bold=False):
        self.out.append('<text x="%.1f" y="%.1f" font-size="%s" fill="%s" text-anchor="%s"%s>%s</text>' %
                        (x, y, size, colour, anchor, ' font-weight="bold"' if bold else '', esc(t)))

    def lines(self, x, y, rows, size=13, gap=18, colour='#222'):
        for i, r in enumerate(rows):
            bold = r.startswith('**')
            self.text(x, y + i * gap, r.strip('*'), size=size, colour=colour, bold=bold)
        return y + len(rows) * gap

    def render(self):
        head = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" '
                'font-family="Segoe UI, Helvetica, Arial, sans-serif">' % (self.W, self.H, self.W, self.H))
        defs = ('<defs><marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" '
                'orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#b0306a"/></marker>'
                '<marker id="flow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" '
                'orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#e07b00"/></marker></defs>')
        return head + defs + '<rect width="100%" height="100%" fill="#fff"/>' + '\n'.join(self.out) + '</svg>\n'


# ------------------------------------------------------------------------------------------ views
def side_cut(p):
    """Which plane (y) to cut each part at in the side view, or None to leave it out."""
    n = p['name']
    if p['kind'] == 'marker' and not n.endswith('pile'):
        return None
    if n.endswith('-y') and (n.startswith('Light_box') or n.startswith('Diffuser')):
        return None
    if n.startswith(('Light_box', 'Diffuser')):
        return 'behind'
    lo, hi = CK.part_box(dict(p, pose=None))
    if n.startswith(('Pulley', 'Belt')):
        return L.Y_BELT if lo[1] > 0 else None
    if lo[1] < 0 < hi[1]:
        return 0.0
    if n.startswith(('Bearing', 'Collar')):
        return (lo[1] + hi[1]) / 2 if hi[1] > 0 else None
    if lo[1] > 0:
        return (lo[1] + hi[1]) / 2
    return (lo[1] + hi[1]) / 2


def draw_side(sv, pan):
    ps = [p for p in L.PARTS]
    order = []
    for p in ps:
        c = side_cut(p)
        if c is None:
            continue
        behind = c == 'behind' or (p['name'].startswith(('Motor', 'Bolt', 'Screw M', 'Coupler', 'Servo flap',
                                                          'Horn flap', 'Screw flap servo')))
        if c == 'behind':
            lo, hi = CK.part_box(p)
            c = (lo[1] + hi[1]) / 2
        order.append((behind, -c if not behind else -999, p, c))
    order.sort(key=lambda t: (not t[0], t[1]))
    for behind, _, p, c in order:
        if p['name'] == 'Card stack (100)':
            pan.part(p, 'xz', c, fill='#e9cf98')
            continue
        pan.part(p, 'xz', c, style='behind' if behind else 'solid')
    # the other positions of the moving parts, as ghosts
    for n in ('Stop_finger',):
        pan.part(L.get(n), 'xz', 0.0, angle=L.FINGER_DOWN, style='ghost')
    pan.part(L.get('Sorter_flap'), 'xz', 0.0, angle=L.FLAP_WALL, style='ghost')


def draw_top(sv, pan, hide=()):
    """Plan: each part cut at its own height (most at the shaft centre line). Bed, deck, phone and hopper left off."""
    skip = ('Phone', 'Lens', 'Screen', 'Patch', 'Sensor_clip', 'Phone_deck', 'Light_box', 'Diffuser', 'Hopper',
            'Gate_blade', 'Stack_weight', 'Card stack', 'Good pile', 'Problem pile') + tuple(hide)
    items = []
    for p in L.PARTS:
        if p['name'].startswith(skip) or p['kind'] == 'marker' and 'pile' not in p['name']:
            continue
        lo, hi = CK.part_box(p)
        n = p['name']
        if n.startswith('Feeder_frame'):
            c = L.Z_PUL
        elif n == 'Feeder_sorter':
            c = 30.0
        elif n.startswith('Belt'):
            c = L.Z_PUL + L.PITCH_R
        elif n.startswith(('Shaft', 'Bearing', 'Collar', 'Coupler', 'Pulley', 'Feed_roller', 'Tyre', 'Motor')):
            c = L.Z_ROLL if ('feed' in n or 'M1' in n or n.startswith(('Feed_roller', 'Tyre'))) else L.Z_PUL
        elif n.startswith('Base_plate'):
            c = 1.0 if L.MINI else 2.0   # A1 mini: inside the lower half-lap, not on its z = 2 face
        else:
            c = (lo[2] + hi[2]) / 2
        items.append((c, p))
    items.sort(key=lambda t: t[0])
    for c, p in items:
        if p['pose'] and abs(p['pose'][2]) > 1e-9:
            lo, hi = CK.part_box(p)
            pan.svg.out.append('<g fill="none" stroke="%s" stroke-dasharray="4 3" stroke-width="1.2">%s</g>' %
                               (COL[p['mat']][1], pan.shape(('rect', lo[0], hi[0], lo[1], hi[1]))))
            continue
        pan.part(p, 'xy', c, fill='#eceef1' if p['name'].startswith('Base_plate') else None)
    # card at the station and the hopper, as outlines
    for n in ('Card at station', 'Hopper'):
        p = L.get(n)
        lo, hi = CK.part_box(p)
        pan.svg.out.append('<g fill="none" stroke="#8a6a2e" stroke-dasharray="6 4" stroke-width="1.3">%s</g>' %
                           pan.shape(('rect', lo[0], hi[0], lo[1], hi[1])))


def draw_section(sv, pan, x):
    items = []
    for p in L.PARTS:
        if p['kind'] == 'marker' or p['name'].startswith(('Phone', 'Sensor_clip', 'Screen', 'Light_box', 'Diffuser')):
            continue
        items.append(p)
    # big static parts first, then everything else (sections don't overlap, the order only matters at touches)
    items.sort(key=lambda p: (not p['name'].startswith(('Base_plate', 'Feeder_frame', 'Feeder_sorter')),
                              p['kind'] == 'bought'))
    for p in items:
        pan.part(p, 'yz', x)


# ------------------------------------------------------------------------------------------ text panels
def shaft_lines():
    rows = []
    for key in ('feed', 'tail', 'head'):
        s = L.SHAFTS[key]
        b = L.get(s['bearings'][0])
        by0, by1 = CK.cyl_y(b)[3:]
        line = ('**%s shaft** (5 x %.0f mm, axis x %.0f, z %.1f): turns in two 625ZZ bearings pressed into the '
                'wall pockets at y +-%.0f..%.0f, each sitting on a shoulder; a collar on each end (y +-%.0f..%.0f) '
                'stops it sliding.' % (s['title'], s['y1'] - s['y0'], s['x'], s['z'], abs(by0), abs(by1),
                                       L.WALL_OUT, L.WALL_OUT + L.COLLAR_W))
        rows.append(line)
        fixed = [f for f in s['fixed'] if not f.startswith(('Collar', 'Coupler'))]
        what = ', '.join(sorted(set(f.rsplit(' ', 1)[0] if f.endswith(('+y', '-y')) else f for f in fixed)))
        rows.append('    Fixed on it: %s.' % what)
        if s['driven']:
            rows.append('    Driven by %s: shaft end y %.1f inside a 19 x 25 coupler (y %.0f..%.0f, %.1f mm on this '
                        'shaft, %.1f mm on the motor\'s flatted shaft); the motor bolts to its bracket (2 x M3), the '
                        'bracket to the wall (4 x M3).' % (s['motor_name'], s['y1'], L.Y_COUP0, L.Y_COUP1,
                                                           s['y1'] - L.Y_COUP0, L.Y_COUP1 - (L.Y_MOTOR - 1.5 - L.MOTOR_SHAFT_L)))
        else:
            rows.append('    Idler: turned by the belts.')
    rows.append('**Stop finger**: lever screwed to the SG90\'s horn, on the spline at x %.0f, z %.0f. The servo goes '
                'through the plate under the bed (2 x M2 tab screws). UP holds the card; %.0f deg DOWN drops the '
                'blade under the bed.' % (L.PIV_X, L.PIV_Z, L.FINGER_DOWN))
    rows.append('**Sorter flap**: its Ø%.0f hub turns in a Ø%.0f hole in the +y wall, where the SG90\'s round horn '
                'is screwed to its end; the -y end turns on the plain shank of an M3 screw in the -y wall. It rests '
                'as a %.0f deg ramp (GOOD) and stands up to %.0f deg only for a bad card.' %
                (2 * L.FLAP_HUB_R, 2 * L.FLAP_HUB_R + 1, L.FLAP_RAMP, L.FLAP_WALL))
    rows.append('**Drawers**: both ride on the sorter floor between its side walls, 0.5 mm clear, under the flap. '
                'PROBLEM (near) pulls out the -y side, GOOD (far) out the end, by the notch at the top of each; '
                'neither touches the flap or its servo.')
    return rows


def wrap(t, n):
    out, line = [], ''
    for w in t.split(' '):
        if len(line) + len(w) + 1 > n:
            out.append(line)
            line = ' ' * (len(t) - len(t.lstrip(' '))) + w
        else:
            line = (line + ' ' + w) if line else w
    out.append(line)
    return out


def header_text(h):
    P = L.PINS
    return '\n'.join([
        '// Generated by jig/feeder/make_docs.py from layout.py (layout %s). Don\'t edit: change layout.py and' % h,
        '// run make_docs.py again. feeder.ino includes this, so the firmware moves match the model.',
        '#pragma once',
        '',
        '// pins (ESP32 DevKit V1)',
        'const int FEED_PINS[4] = {%d, %d, %d, %d};   // ULN2003 #1 IN1..IN4: feed roller (M1)' % P['FEED'],
        'const int BELT_PINS[4] = {%d, %d, %d, %d};   // ULN2003 #2 IN1..IN4: belts (M2)' % P['BELT'],
        'const int PIN_STOP_SERVO = %d;' % P['STOP_SERVO'],
        'const int PIN_FLAP_SERVO = %d;' % P['FLAP_SERVO'],
        'const int PIN_CARD_SENSOR = %d;   // TCRT5000 A0 (input-only pin)' % P['CARD_SENSOR'],
        'const int PIN_PATCH_GOOD = %d;' % P['PATCH_GOOD'],
        'const int PIN_PATCH_PROBLEM = %d;' % P['PATCH_PROBLEM'],
        'const int PIN_BUZZER = %d;' % P['BUZZER'],
        'const int PIN_BUTTON = %d;        // the DevKit\'s BOOT button' % P['BUTTON'],
        '',
        '// motion: belt and tyre surfaces both sit at %.1f mm radius, so at one step rate they move the card' % L.PITCH_R,
        '// at the same speed (%.1f mm/s)' % L.MM_PER_S,
        'const float MM_PER_STEP = %.6f;  // half-steps, %d per turn' % (L.MM_PER_STEP, L.STEPS_PER_REV),
        'const int STEP_US = %d;' % L.STEP_US,
        'const int FEED_DIR = 1, BELT_DIR = 1;  // both motors are on the +y side; flip one to -1 if it runs backwards',
        'const float FEED_MM = %.1f;    // roller + belts: the bottom card fully out of the hopper' % L.FEED_MM,
        'const float SEEK_MM = %.1f;    // belts: at most this far to reach the sensor, else hopper empty / jam' % L.SEEK_MM,
        'const float SETTLE_MM = %.1f;  // belts: from the sensor onto the finger (they slip under it after)' % L.SETTLE_MM,
        'const float EJECT_MM = %.1f;   // belts, finger down: the card off the end of the belts' % L.EJECT_MM,
        '',
        '// servos',
        'const int STOP_UP_US = %d, STOP_DOWN_US = %d;  // stop finger: %.0f deg apart' % (L.STOP_UP_US, L.STOP_DOWN_US, L.FINGER_DOWN),
        'const int FLAP_PROBLEM_DEG = %d, FLAP_GOOD_DEG = %d;  // flap angle above level: GOOD = ramp (rest), PROBLEM = wall' % (L.FLAP_PROBLEM, L.FLAP_GOOD),
        'const unsigned long RESULT_TIMEOUT_MS = %d;' % L.RESULT_TIMEOUT_MS,
        ''])


def wokwi_pin(gpio):
    """The ESP32-DevKitC V4's header name for a GPIO in Wokwi (36 and 39 are labelled VP and VN)."""
    return 'esp:' + {36: 'VP', 39: 'VN'}.get(gpio, str(gpio))


def wokwi_text():
    """wokwi/diagram.json: the feeder's electronics for the Wokwi simulator, wired to the same pins as layout.h.
    Stand-ins: each 28BYJ-48 + ULN2003 is a stepper wired straight to its 4 pins (the half-step sequence on IN1..IN4
    drives coil A on IN1/IN3 and coil B on IN2/IN4); the TCRT5000 and the two light sensors are slide switches
    (to 3.3 V = card there / patch lit, to GND = no card / patch dark); BOOT is a push button on GPIO 0."""
    import json
    P = L.PINS
    parts = [dict(type='board-esp32-devkit-c-v4', id='esp', top=0, left=0, attrs={})]
    conns = [['esp:TX', '$serialMonitor:RX', '', []], ['esp:RX', '$serialMonitor:TX', '', []]]

    def part(type_, id_, top, left, **attrs):
        parts.append(dict(type=type_, id=id_, top=top, left=left, attrs={k: str(v) for k, v in attrs.items()}))

    def wire(a, b, colour):
        conns.append([a, b, colour, []])

    def label(id_, top, left, text):
        part('wokwi-text', id_, top, left, text=text)

    for i, (key, name, left) in enumerate((('FEED', 'M1 feed roller', -420), ('BELT', 'M2 belts', -220))):
        mid = 'm%d' % (i + 1)
        part('wokwi-stepper-motor', mid, -260, left, size=8, display='steps', arrow='orange')
        label(mid + '_label', -290, left, name)
        in1, in2, in3, in4 = P[key]
        for gpio, coil, colour in ((in1, 'A+', 'orange'), (in2, 'B+', 'pink'), (in3, 'A-', 'gold'), (in4, 'B-', 'blue')):
            wire(mid + ':' + coil, wokwi_pin(gpio), colour)
    for i, (key, name, left) in enumerate((('STOP_SERVO', 'stop finger servo', 260), ('FLAP_SERVO', 'flap servo', 260))):
        sid = 'servo_%s' % ('stop' if i == 0 else 'flap')
        part('wokwi-servo', sid, -140 + 130 * i, left)
        label(sid + '_label', -165 + 130 * i, left, name)
        wire(sid + ':PWM', wokwi_pin(P[key]), 'orange')
        wire(sid + ':V+', 'esp:5V', 'red')
        wire(sid + ':GND', 'esp:GND.1', 'black')
    for i, (key, name) in enumerate((('CARD_SENSOR', 'card at sensor'), ('PATCH_GOOD', 'left patch lit'),
                                     ('PATCH_PROBLEM', 'right patch lit'))):
        wid = 'sw_' + key.lower()
        part('wokwi-slide-switch', wid, 300, -300 + 150 * i)   # starts at pin 1 (GND)
        label(wid + '_label', 345, -320 + 150 * i, name)
        wire(wid + ':2', wokwi_pin(P[key]), 'green')
        wire(wid + ':1', 'esp:GND.2', 'black')
        wire(wid + ':3', 'esp:3V3', 'red')
    part('wokwi-pushbutton', 'btn_boot', 300, 180, color='blue')
    label('btn_boot_label', 345, 175, 'BOOT (start / stop)')
    wire('btn_boot:1.l', wokwi_pin(P['BUTTON']), 'blue')
    wire('btn_boot:2.l', 'esp:GND.2', 'black')
    part('wokwi-buzzer', 'buzzer', 180, 300, volume=0.1)
    wire('buzzer:2', wokwi_pin(P['BUZZER']), 'purple')
    wire('buzzer:1', 'esp:GND.1', 'black')
    return json.dumps(dict(version=1, author='MTG Scanner feeder (written by make_docs.py from layout.py)',
                           editor='wokwi', parts=parts, connections=conns), indent=2) + '\n'


def pieces(name):
    """A part, or both pieces of it when it is split for a small printer."""
    return [p for p in L.PARTS if p['name'] in (name, name + ' B')]


def make(errs, notes):
    h = CK.layout_hash()
    W, H = 1400, 3330
    sv = SVG(W, H)
    sv.text(W / 2, 40, 'MTG Scanner auto-feeder: schematic', size=28, anchor='middle', bold=True)
    sv.text(W / 2, 66, 'Printer: %s. Generated from layout.py (layout %s) by make_docs.py. Every shape is a true cut '
                       'through the same parts the 3D model and the STLs are built from. Sizes in mm.'
            % (L.PRINTER_NAME, h),
            size=13, anchor='middle', colour='#555')
    ok = not errs
    sv.text(W / 2, 88, ('Mechanical check: PASS, 0 problems' if ok else 'Mechanical check: %d PROBLEMS' % len(errs)) +
            ' (overlap, spin clearance, swing, shafts, mounts, belts, card path, drawers, grounded, printable)',
            size=14, anchor='middle', colour='#1d7a3a' if ok else '#c0392b', bold=True)

    # ---------- 1. side view
    pan = Panel(sv, 30, 135, 1340, 560, -140, 272, -6, 165, '1. Side view, cut down the middle (y = 0; belts and '
                'pulleys cut at y = +25). Faded: parts behind the far wall. Dashed: the other position of each moving part')
    draw_side(sv, pan)
    B = L.BED
    pan.callout(1, (-120, 2), (-120, -1.5))
    pan.callout(2, (L.X0 + 2, 40), (-145 + 12, 60))
    pan.callout(3, (L.X0 + 1, B + 40), (-145 + 12, B + 40))
    pan.callout(4, (L.X_GATE + 1.2, B + 30), (L.X_GATE + 22, B + 62))
    pan.callout(5, (-95, B + 37), (-95, B + 62))
    pan.callout(6, (L.X_ROLL, L.Z_ROLL - 8), (L.X_ROLL - 30, 30))
    pan.callout(8, (L.X_ROLL, L.Z_ROLL), (L.X_ROLL - 45, L.Z_ROLL))
    pan.callout(9, (L.X_TAIL + 10, L.Z_PUL - 10), (L.X_TAIL + 8, 22))
    pan.callout(10, (L.X_TAIL, L.Z_PUL), (L.X_TAIL + 22, 38))
    pan.callout(11, (L.X_HEAD, L.Z_PUL), (L.X_HEAD - 12, 22))
    pan.callout(12, (5, L.Z_PUL + L.PITCH_R), (5, B + 30))
    pan.callout(14, (L.X_STOP + 1.5, B + 4), (L.X_STOP + 14, B + 30))
    pan.callout('SV1', (L.PIV_X + 6, L.PIV_Z - 3), (L.PIV_X + 2, 38))
    pan.callout(15, (L.X_SENS, B - 7), (L.X_SENS + 8, 38))
    pan.callout(16, (40, L.DT - 2), (75, L.DT + 6))
    rz = lambda x: L.BED - 1.5 - (x - (L.X1 + 2.5)) * math.tan(math.radians(L.FLAP_RAMP))   # ramp top at x
    pan.callout(20, (120, rz(120)), (120, 120))
    pan.callout('SV2', (L.HINGE_X + 3, L.HINGE_Z - 8), (200, 120))
    pan.callout(19, (235, 1.5), (250, 30))
    pan.callout(23, (L.HINGE_X - 6, 20), (L.HINGE_X - 20, 50))
    pan.callout(24, (L.SORTER_X1 - 3, 40), (L.SORTER_X1 - 10, 90))
    pan.callout(21, (-90, 12), (-60, 30))
    pan.callout('M1', (L.X_ROLL - 8, L.Z_ROLL + 10), (-100, B + 18))
    pan.callout('M2', (L.X_HEAD + 8, L.Z_PUL + 10), (100, B + 18))
    pan.callout(18, (0, B + 50), (-30, B + 62))
    pan.note(-5, L.DT + 15, 'phone (camera down)', colour='#fff', anchor='middle')
    pan.dim((267, 0), (267, B), 'bed %.0f' % B, off=(0, 0))
    pan.dim((0, B + 0.8), (0, B + 0.8 + L.LENS_H), 'lens %.0f' % L.LENS_H, off=(-18, 0))
    pan.dim((L.X_TAIL, L.Z_PUL), (L.X_HEAD, L.Z_PUL), 'pulleys %.0f apart' % (L.X_HEAD - L.X_TAIL), off=(0, -30))
    pan.dim((L.X_ROLL, L.Z_ROLL), (L.X_TAIL, L.Z_PUL), '%.0f' % (L.X_TAIL - L.X_ROLL), off=(0, -30))
    pan.dim((-L.CARD_W / 2, B + 1), (L.X_STOP, B + 1), 'card %.0f, stops centred' % L.CARD_W, off=(0, 12))
    pan.note(L.X_GATE + 4, B + 4, 'gate %.2f over the roller' % L.GATE, size=11, colour='#b0306a')
    pan.note(L.HINGE_X - 72, L.HINGE_Z + 2, 'GOOD (rest): ramp %.0f deg' % L.FLAP_RAMP, size=12, colour='#1d6b33', bold=True)
    pan.note(L.HINGE_X + 8, L.HINGE_Z + 70, 'PROBLEM: wall (dashed)', size=12, colour='#a3281c', bold=True)
    pan.note(118, 14, 'PROBLEM drawer', size=13, colour='#a3281c', bold=True, anchor='middle')
    pan.note(210, 24, 'GOOD drawer', size=13, colour='#1d6b33', bold=True, anchor='middle')
    (fx0, fy0), (fx1, fy1) = pan.P(-125, B + 3), pan.P(L.X1 - 3, B + 3)
    sv.out.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="#e07b00" stroke-width="2.5" '
                  'stroke-dasharray="10 6" marker-end="url(#flow)"/>' % (fx0, fy0 - 18, fx1, fy1 - 18))
    sv.text((fx0 + fx1) / 2, fy0 - 24, 'card path', size=12, colour='#e07b00', anchor='middle', bold=True)
    pan.frame()

    # ---------- 2. top view
    pan = Panel(sv, 30, 745, 1340, 660, -140, 272, -62, 112, '2. Top view, bed and phone removed. Each part cut at its '
                'own height (shafts at their centre line). Dashed: the card at the station, the hopper and the flap')
    draw_top(sv, pan)
    for key, lab in (('feed', 8), ('tail', 10), ('head', 11)):
        s = L.SHAFTS[key]
        pan.callout(lab, (s['x'], -40), (s['x'] - 8 if key != 'head' else s['x'] + 10, -58))
    pan.callout('B', (L.X_TAIL, L.WALL_OUT - 2.5), (L.X_TAIL + 14, 103))
    pan.callout('C', (L.X_TAIL, L.WALL_OUT + 2.5), (L.X_TAIL - 2, 103))
    pan.callout('K', (L.X_HEAD, L.Y_COUP0 + 12), (L.X_HEAD + 35, 70))
    pan.callout(13, (L.X_HEAD + 14, L.Y_PLATE0 + 1.5), (L.X_HEAD + 45, 96))
    pan.callout('M2', (L.X_HEAD + 8, 97), (L.X_HEAD + 52, 108))
    pan.callout('M1', (L.X_ROLL - 8, 97), (L.X_ROLL - 45, 104))
    pan.callout('S', (L.X_HEAD - 12, L.WALL_IN - 1), (L.X_HEAD - 30, 38))
    pan.callout(6, (L.X_ROLL, -5), (L.X_ROLL - 30, -20))
    pan.callout(7, (L.X_ROLL, 10), (L.X_ROLL - 30, 18))
    pan.callout(9, (L.X_TAIL, -L.Y_BELT), (L.X_TAIL + 20, -46))
    pan.callout(12, (10, L.Y_BELT), (10, 38))
    pan.callout(14, (L.X_STOP + 1.5, 15), (L.X_STOP + 18, 30))
    pan.callout('SV1', (L.PIV_X + 5, -5), (L.PIV_X - 5, -28))
    pan.callout(15, (L.X_SENS, L.Y_SENS), (L.X_SENS + 6, -34))
    pan.callout(2, (L.X0 + 2, 0), (L.X0 + 14, 26))
    pan.callout(19, (235, -L.SW0 - 1), (235, -58))
    pan.callout(23, (120, -L.SW1 + 1), (120, -58))
    pan.callout(24, (230, 0), (250, 26))
    pan.callout(20, (L.HINGE_X - 40, 0), (L.HINGE_X - 30, 26))
    pan.callout('SV2', (L.HINGE_X, 70), (L.HINGE_X + 40, 92))
    pan.callout(22, (-22, 26), (-2, 52))
    pan.callout(21, (-88, 0), (-88, 22))
    pan.dim((L.X_ROLL, -48), (L.X_TAIL, -48), '%.0f' % (L.X_TAIL - L.X_ROLL), off=(0, -6))
    pan.dim((L.X_TAIL, -48), (L.X_HEAD, -48), '%.0f' % (L.X_HEAD - L.X_TAIL), off=(0, -6))
    pan.dim((75, -L.WALL_IN), (75, L.WALL_IN), 'between walls %.0f' % (2 * L.WALL_IN), off=(0, 0))
    pan.frame()

    # ---------- 3. drive sections
    y3 = 1460
    sv.text(30, y3 - 10, '3. Cross-sections through the three shafts, looking back toward the hopper (+y, the motor '
                         'side, on the right). Each chain: wall pocket - bearing - collar - wheel - ... - coupler - motor',
            size=17, bold=True)
    secs = (('A-A: feed roller (x = %.0f)' % L.X_ROLL, L.X_ROLL, 'feed'),
            ('B-B: belt idler (x = %.0f)' % L.X_TAIL, L.X_TAIL, 'tail'),
            ('C-C: belt drive (x = %.0f)' % L.X_HEAD, L.X_HEAD, 'head'))
    for i, (title, x, key) in enumerate(secs):
        py = y3 + 14 + i * 350
        pan = Panel(sv, 30, py, 1340, 330, -68, 112, 32, 100)
        sv.text(40, py + 22, title, size=15, bold=True)
        draw_section(sv, pan, x)
        s = L.SHAFTS[key]
        z = s['z']
        pan.callout('B', (-(L.POCKET_Y0 + 2.5), z + 6), (-(L.POCKET_Y0 + 6), 95))
        pan.callout('C', (-(L.WALL_OUT + 2.5), z + 4), (-62, z + 20))
        pan.callout(2, (-(L.WALL_IN + 3.5), 40), (-62, 40))
        if key == 'feed':
            pan.callout(6, (0, z), (-14, 40))
            pan.callout(7, (10, z + 15.5), (20, 96))
        else:
            pan.callout(9, (-L.Y_BELT, z + 12), (-12, 40))
            pan.callout(12, (L.Y_BELT, z + 15.5), (20, 96))
        if s['driven']:
            pan.callout('K', (L.Y_COUP0 + 12, z + 9.5), (L.Y_COUP0 + 8, 96))
            pan.callout(13, (L.Y_PLATE0 + 1.5, z + 22), (L.Y_PLATE0 - 8, 36))
            pan.callout(s['motor_name'], (L.Y_MOTOR + 10, z), (104, 40))
            pan.dim((s['y0'], z - 18), (s['y1'], z - 18), 'shaft %.0f' % (s['y1'] - s['y0']), off=(0, -4))
        else:
            pan.dim((s['y0'], z - 18), (s['y1'], z - 18), 'shaft %.0f' % (s['y1'] - s['y0']), off=(0, -4))
        pan.dim((-L.WALL_OUT, 33), (L.WALL_OUT, 33), 'walls %.0f outside' % (2 * L.WALL_OUT))
        pan.frame()

    # ---------- 4. station detail and 5. sorter detail
    y4 = y3 + 14 + 3 * 350 + 60
    pan = Panel(sv, 30, y4, 660, 420, -40, 45, 58, 95, '4. Scan station')
    sv.text(30, y4 + 440, 'Cut at y = 0; lever and horn at y = +15; sensor at y = -10. Solid: finger UP. Dashed: DOWN.',
            size=13, colour='#555')
    for n, c in (('Pulley tail +y', L.Y_BELT), ('Belt +y', L.Y_BELT), ('Feeder_frame', 0.0), ('Card at station', 0.0),
                 ('Servo stop', 0.0), ('Card sensor TCRT5000', L.Y_SENS), ('Screw sensor', -10.0), ('Shaft tail', 0.0),
                 ('Horn stop', 12.0), ('Stop_finger', 15.0), ('Stop_finger', 0.0)):
        for q in pieces(n):
            pan.part(q, 'xz', c)
    pan.part(L.get('Stop_finger'), 'xz', 15.0, angle=L.FINGER_DOWN, style='ghost')
    pan.part(L.get('Stop_finger'), 'xz', 0.0, angle=L.FINGER_DOWN, style='ghost')
    pan.callout(14, (L.X_STOP + 1.5, L.BED + 3), (L.X_STOP + 8, 93))
    pan.callout('SV1', (L.PIV_X, L.PIV_Z), (L.PIV_X - 10, 62))
    pan.callout(15, (L.X_SENS, L.BED - 6), (L.X_SENS - 4, 62))
    pan.callout(2, (-30, L.BED - 2), (-34, 92))
    pan.dim((L.X_STOP + 3, L.BED), (L.X_STOP + 3, L.BED + 6), 'UP +6', off=(6, 0))
    pan.dim((L.PIV_X, L.PIV_Z - 4), (L.X_STOP + 1.5, L.PIV_Z - 4), 'lever %.0f' % (L.X_STOP + 1.5 - L.PIV_X), off=(0, -6))
    pan.note(L.PIV_X + 2, 92, 'card stops centred: front at x = %.1f' % L.X_STOP, size=12)
    pan.note(L.PIV_X + 2, 89.5, 'sensor sees it from x ~%.0f; belts then run %.0f mm more' % (L.X_SENS - 3, L.SETTLE_MM), size=12)
    pan.frame()

    pan = Panel(sv, 710, y4, 660, 420, 70, 272, -2, 132, '5. Sorter')
    sv.text(710, y4 + 440, 'Cut at y = 0. Solid: flap at rest, GOOD (ramp). Dashed: PROBLEM (wall). Drawers slide out: arrows.',
            size=13, colour='#555')
    for n in ('Base_plate', 'Feeder_frame', 'Feeder_sorter', 'Drawer_problem', 'Drawer_good', 'Good pile', 'Problem pile',
              'Belt +y'):
        for q in pieces(n):
            pan.part(q, 'xz', L.Y_BELT if n.startswith('Belt') else 0.0)
    pan.part(L.get('Pulley head +y'), 'xz', L.Y_BELT)
    pan.part(L.get('Servo flap'), 'xz', 70.0, style='behind')
    pan.part(L.get('Sorter_flap'), 'xz', 0.0)
    pan.part(L.get('Sorter_flap'), 'xz', 0.0, angle=L.FLAP_WALL, style='ghost')
    hx, hz = L.HINGE_X, L.HINGE_Z
    pan.callout(20, (hx - 50, hz + 25), (hx - 50, 110))
    pan.callout('SV2', (hx + 4, hz - 10), (hx + 40, hz - 10))
    pan.callout(19, (hx - 2, 5), (hx - 12, 70))
    pan.callout(23, (hx - 6, 25), (hx - 25, 50))
    pan.callout(24, (L.SORTER_X1 - 3, 50), (L.SORTER_X1 - 15, 85))
    pan.dim((hx, 0), (hx, hz), 'hinge %.1f' % hz, off=(-48, 0))
    pan.note(hx - 34, hz + 4, '%.0f deg' % L.FLAP_RAMP, size=12, colour='#1d6b33', bold=True)
    pan.note(L.X1 + 3, L.BED + 6, 'bed ends x = %.0f' % L.X1, size=12)
    pan.note(96, 12, 'PROBLEM', size=14, colour='#a3281c', bold=True)
    pan.note(190, 12, 'GOOD', size=14, colour='#1d6b33', bold=True)
    pan.note(118, -0.5, 'slides out -y (toward you)', size=11, colour='#555', anchor='middle')
    (ax0, ay0), (ax1, ay1) = pan.P(L.SORTER_X1 - 4, 30), pan.P(L.SORTER_X1 + 8, 30)
    sv.out.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="#e07b00" stroke-width="2.5" '
                  'marker-end="url(#flow)"/>' % (ax0, ay0, ax1, ay1))
    pan.frame()

    # ---------- 6. how the moving parts are held
    y6 = y4 + 490
    sv.text(30, y6, '6. What holds each moving part', size=17, bold=True)
    y = y6 + 24
    for r in shaft_lines():
        for ln in wrap(r, 175):
            sv.text(40, y, ln.strip('*') if not ln.startswith('**') else '', size=13)
            if ln.startswith('**'):
                b, rest = ln[2:].split('**', 1)
                sv.out.append('<text x="40" y="%.1f" font-size="13"><tspan font-weight="bold">%s</tspan>%s</text>' %
                              (y, esc(b), esc(rest)))
            y += 18

    # ---------- 7. sequence, 8. wiring
    y7 = y + 20
    sv.text(30, y7, '7. One card, step by step (distances are belt / tyre travel at %.0f mm/s)' % L.MM_PER_S, size=17, bold=True)
    seq = ['a. Finger UP. Roller and belts run together %.0f mm: the bottom card comes out under the gate.' % L.FEED_MM,
           'b. Roller stops. Belts run until the IR sensor sees the card (at most %.0f mm, else: hopper empty or jam).' % L.SEEK_MM,
           'c. Belts run %.0f mm more: the card stops square on the finger, centred under the camera. Belts stop.' % L.SETTLE_MM,
           'd. The app reads it and lights a patch: left = GOOD, right = PROBLEM (nothing in %.0f s = PROBLEM).' % (L.RESULT_TIMEOUT_MS / 1000),
           'e. GOOD: the flap stays a %.0f deg ramp. PROBLEM: it stands up to %.0f deg. Finger DOWN. Belts run %.0f mm: the card leaves the belts; after a PROBLEM card the flap goes back to the ramp.' % (L.FLAP_RAMP, L.FLAP_WALL, L.EJECT_MM),
           'f. Finger UP, wait for READY (both patches lit), next card. About %.0f s a card, 100 cards in about %.0f minutes.' %
           (sum((L.FEED_MM, 20, L.SETTLE_MM, L.EJECT_MM)) / L.MM_PER_S + 4, (sum((L.FEED_MM, 20, L.SETTLE_MM, L.EJECT_MM)) / L.MM_PER_S + 4) * 100 / 60)]
    sv.lines(40, y7 + 24, seq)
    y8 = y7 + 24 + len(seq) * 18 + 20
    sv.text(30, y8, '8. Wiring (motors and servos on 5 V, sensors on 3.3 V; join every ground)', size=17, bold=True)
    P = L.PINS
    wires = [('ULN2003 #1 IN1..IN4 -> M1 (feed roller)', 'GPIO %d, %d, %d, %d' % P['FEED']),
             ('ULN2003 #2 IN1..IN4 -> M2 (belts)', 'GPIO %d, %d, %d, %d' % P['BELT']),
             ('SV1 stop-finger servo signal', 'GPIO %d' % P['STOP_SERVO']),
             ('SV2 flap servo signal', 'GPIO %d' % P['FLAP_SERVO']),
             ('TCRT5000 card sensor A0 (module VCC on 3.3 V, so A0 stays under 3.3 V)', 'GPIO %d' % P['CARD_SENSOR']),
             ('Light sensor, GOOD patch (emitter + 10 kOhm to GND, 1 uF across the 10 k)', 'GPIO %d' % P['PATCH_GOOD']),
             ('Light sensor, PROBLEM patch (same)', 'GPIO %d' % P['PATCH_PROBLEM']),
             ('Piezo buzzer +', 'GPIO %d' % P['BUZZER']),
             ('Start / stop', 'BOOT button (GPIO %d)' % P['BUTTON']),
             ('5 V 3 A supply', 'ESP32 5V/VIN, both ULN2003 boards, both servos (not the 3.3 V pin)'),
             ('TCRT5000 VCC, light-sensor collectors', 'ESP32 3.3 V (its pins are not 5 V tolerant)')]
    for i, (a, b) in enumerate(wires):
        yy = y8 + 26 + i * 20
        sv.text(40, yy, a, size=13)
        sv.text(700, yy, b, size=13, bold=True)
        sv.out.append('<line x1="560" y1="%.1f" x2="690" y2="%.1f" stroke="#888" stroke-dasharray="3 3"/>' % (yy - 4, yy - 4))

    # ---------- 9. parts
    y9 = y8 + 26 + len(wires) * 20 + 24
    sv.text(30, y9, '9. Parts (numbers and letters as in the views)', size=17, bold=True)
    printed = OrderedDict()
    for p in L.PARTS:
        if p['kind'] == 'printed':
            printed.setdefault(p['stl'] or p['name'], [p, 0])[1] += 1
    bought = Counter()
    blabel = {}
    for p in L.PARTS:
        if p['kind'] == 'bought' and p['buy']:
            bought[p['buy']] += 1
            blabel.setdefault(p['buy'], p['label'])
    y = y9 + 24
    sv.text(40, y, 'Printed', size=14, bold=True)
    y += 20
    for stl, (p, q) in printed.items():
        sv.text(40, y, '%s' % p['label'], size=13, bold=True)
        sv.text(75, y, '%s  x%d' % (stl, q), size=13)
        y += 18
    y2 = y9 + 24
    sv.text(560, y2, 'Bought', size=14, bold=True)
    y2 += 20
    for b, q in sorted(bought.items(), key=lambda t: str(blabel[t[0]])):
        sv.text(560, y2, str(blabel[b]), size=13, bold=True)
        sv.text(600, y2, '%s  x%d' % (b, q), size=13)
        y2 += 18
    y = max(y, y2) + 10
    sv.text(40, y, 'Also: SG90 horn screws (supplied), 2 x 1 kOhm-10 kOhm resistors and 2 x 1 uF capacitors for the '
                   'light sensors, jumper wires, a 5 V 3 A supply, and the LED strip connectors and wire (jig BOM, items 4 and 4a).', size=13)
    y += 30

    # ---------- 10. check results
    sv.text(30, y, '10. Mechanical check (check_layout.py)', size=17, bold=True)
    y += 22
    rows = (['PASS: no part overlaps another; everything that turns clears fixed parts by 0.5 mm; the finger and the flap '
             'clear everything over their full travel; both drawers slide right out with the flap either way;',
             'every shaft runs through both walls in two seated 625ZZ bearings with collars; both motors reach their '
             'shafts through a coupler; nothing passes through a belt loop;',
             'the card path is clear; nothing floats; every printed part fits the printer.'] if ok else
            ['%s: %s' % e for e in errs[:12]])
    rows += notes
    for r in rows:
        for ln in wrap(r, 180):
            sv.text(40, y, ln, size=13, colour='#1d7a3a' if ok and r in rows[:3] else '#333')
            y += 18
    sv.H = int(y + 30)
    return sv.render(), header_text(h)


def main():
    errs, notes = CK.run(include_up_to_date=False, verbose=False)
    if errs:
        for r, m in errs:
            print('FAIL [%s] %s' % (r, m))
        print('check: %d problems; SCHEMATIC%s.svg and layout.h left unchanged' % (len(errs), L.SUFFIX))
        return 1
    svg, hdr = make(errs, notes)
    with open(os.path.join(HERE, 'SCHEMATIC%s.svg' % L.SUFFIX), 'w', encoding='utf-8', newline='\n') as f:
        f.write(svg)
    with open(os.path.join(HERE, 'firmware', 'feeder', 'layout.h'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(hdr)
    with open(os.path.join(HERE, 'wokwi', 'diagram.json'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(wokwi_text())
    print('wrote SCHEMATIC%s.svg, firmware/feeder/layout.h and wokwi/diagram.json (%s); check: PASS'
          % (L.SUFFIX, L.PRINTER_NAME))
    return 0


if __name__ == '__main__':
    sys.exit(main())
