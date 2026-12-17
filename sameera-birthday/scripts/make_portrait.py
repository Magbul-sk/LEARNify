"""
Turn one photo into drone-show portrait formations.

    python3 scripts/make_portrait.py photo.jpg src/lib/portraitData.js [preview.png]

Why offline? The site then ships only a few thousand coloured dots, never the photo
itself, and every threshold can be checked by eye against this exact picture.

Pipeline (adapted from the approach described in github.com/aiwithaarzoo/drone-show):
  1. crop scanner footer, downscale to 360 px wide
  2. background removal: k-means on border colours + flood fill from the edges
  3. face + skin detection in YCbCr colour space
  4. exposure normalisation inside the subject
  5. drone placement, in priority order:
       a) silhouette edge         (drones traced along the outline)
       b) skin fill on a hex grid (eyes/brows/nostrils/mouth-line left as GAPS)
       c) hair & clothes as LINES (strongest brightness gradients only)
       d) hidden "eyelid" drones  (only light up when the portrait blinks)
  6. LED colours: brightened, saturated version of the photo colour
"""
import json
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

SRC, OUT = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None
rng = np.random.default_rng(23)

# ── 1. load, crop the scanner's white top margin + footer, downscale ─────────
im = Image.open(SRC).convert("RGB")
a = np.asarray(im).astype(np.float32)
row_mean = a.mean(axis=(1, 2))
top_cut = next(y for y in range(a.shape[0]) if row_mean[y] < 240)
cut = next((y for y in range(int(a.shape[0] * 0.8), a.shape[0]) if row_mean[y] > 228), a.shape[0])
im = im.crop((0, top_cut + 2, im.width, cut - 4))
W = 360
H = round(im.height * W / im.width)
img = np.asarray(im.resize((W, H), Image.LANCZOS)).astype(np.float32)
r, g, b = img[..., 0], img[..., 1], img[..., 2]
L = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
yy, xx = np.mgrid[0:H, 0:W]


def oval(cx, cy, rx, ry):
    return ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2 <= 1


# ── 2+3. segmentation + face, tuned for THIS photo ───────────────────────────
# Measured on the photo (see README): wood panel r-g ~ 11-17, r-b ~ 20-31;
# face/neck r-g ~ 36-39, r-b ~ 53-62. Plain YCbCr skin tests accept brown wood
# as "skin", so we use these chroma differences instead. Hair and clothes are the
# only things darker than L 0.26. A head-and-shoulders envelope rules out stray
# dark wood grain. Face oval measured on the 360 px working copy.
FACE = dict(cx=177, cy=191, rx=85, ry=104)
chroma_skin = (r - g > 24) & (r - b > 40) & (L > 0.33)
dark = L < 0.26
env = oval(182, 165, 118, 158) | (yy > H * 0.62)
subject = (dark | chroma_skin) & env
subject = ndimage.binary_closing(subject, structure=np.ones((3, 3)), iterations=4)
subject = ndimage.binary_fill_holes(subject) & env
subject = ndimage.binary_opening(subject, iterations=2)
lbl, n = ndimage.label(subject)
subject = lbl == (np.argmax(ndimage.sum(subject, lbl, range(1, n + 1))) + 1)
subject = ndimage.binary_fill_holes(subject)

fcx, fcy, fw, fh = FACE["cx"], FACE["cy"], FACE["rx"] * 2, FACE["ry"] * 2
face_oval = oval(fcx, fcy, FACE["rx"], FACE["ry"]) & subject
print(f"photo {W}x{H}, subject {subject.mean():.0%} of frame")

# Head-and-neck only (no dress): cut just above where the dupatta meets the shoulders,
# with a gentle downward curve in the middle so the neck ends softly.
# CUT_Y measured on the 360 px working copy (the clothes start at about y = 325).
CUT_Y = 318
dxn = (xx - fcx) / (W / 2)
subject &= yy < CUT_Y + 14 * np.exp(-(dxn * 3.2) ** 2)
# below the chin only skin survives (drops dark dupatta edges around the neck)
subject &= (yy < fcy + FACE["ry"] * 0.9) | chroma_skin
lbl, n = ndimage.label(subject)
subject = lbl == (np.argmax(ndimage.sum(subject, lbl, range(1, n + 1))) + 1)

# ── 4. exposure normalisation ────────────────────────────────────────────────
lo, hi = np.percentile(L[subject], [2, 98.5])
Ln = np.clip((L - lo) / max(hi - lo, 1e-3), 0, 1)
face_core = oval(fcx, fcy, fw / 4, fh / 4)
gamma = np.log(0.66) / np.log(max(np.percentile(Ln[face_core], 60), 1e-3))
Ln = Ln ** gamma
ratio = (Ln / np.maximum(L, 1e-3))[..., None]
img_n = np.clip(img * ratio, 0, 255)
L = Ln

# ── 5. skin map ──────────────────────────────────────────────────────────────
face_col = img_n[face_core].mean(0)
FACE_L = max(0.3, float(L[face_core].mean()))
skin = subject & (((np.sqrt(((img_n - face_col) ** 2).sum(-1)) < 62) & (L > 0.6 * FACE_L)) | chroma_skin)
# local brightness (17x17 box) for feature gaps
local = ndimage.uniform_filter(L, 17)
dark = L < FACE_L * 0.38
dark_frac = ndimage.uniform_filter(dark.astype(np.float32), 5)
# lips: reddish and saturated -> keep as drones (coloured), not gaps
mx, mn = img_n.max(-1), img_n.min(-1)
sat = (mx - mn) / np.maximum(mx, 1)
hue = np.degrees(np.arctan2(np.sqrt(3) * (img_n[..., 1] - img_n[..., 2]),
                            2 * img_n[..., 0] - img_n[..., 1] - img_n[..., 2])) % 360
lips = ((hue < 15) | (hue > 335)) & (sat > 0.3)
edge = subject & ~ndimage.binary_erosion(subject, iterations=1)
edge &= yy < CUT_Y - 6  # not along the cut at the neck
dist_in = ndimage.distance_transform_edt(subject)
blurL = ndimage.uniform_filter(L, 3)
gy, gx = np.gradient(blurL)
grad = np.hypot(gx, gy)
eye_band = face_oval & (yy > fcy - fh * 0.18) & (yy < fcy - fh * 0.06)  # eyes only, not brows


def led_colour(c, kind, l):
    """Photo colour -> LED colour: brighter, more saturated, max channel 255."""
    t = np.array([c[0] * 1.35 + 30, c[1] * 1.35 + 20, c[2] * 1.35 + 25])
    t = np.maximum(t.mean() + (t - t.mean()) * 1.45, 0)
    t = t * 255 / max(t.max(), 1)
    if kind == "line":
        return t * 0.62 + 255 * 0.3
    return t * min(1.0, 0.5 + 0.7 * l ** 0.9)


def generate(sp):
    rad = max(1, round(sp * 0.4))
    cell = sp * 0.5
    grid = {}
    pts = []  # (x, y, kind)

    def near(x, y, d):
        cx, cy = int(x // cell), int(y // cell)
        k = int(np.ceil(d / cell))
        for i in range(cx - k, cx + k + 1):
            for j in range(cy - k, cy + k + 1):
                for (px, py) in grid.get((i, j), ()):
                    if (px - x) ** 2 + (py - y) ** 2 < d * d:
                        return True
        return False

    def add(x, y, kind):
        pts.append((x, y, kind))
        grid.setdefault((int(x // cell), int(y // cell)), []).append((x, y))

    def is_gap(x, y):
        xi, yi = int(x), int(y)
        if not face_oval[yi, xi]:
            return False
        if lips[yi, xi] and L[yi, xi] > FACE_L * 0.3:
            return False
        if yi > fcy + fh * 0.31:
            # below the mouth line, soft shading (e.g. under the lower lip) must not
            # become a hole that reads as an open mouth: only truly dark spots are gaps
            return dark_frac[yi, xi] > 0.3
        # tuned for this photo: 0.8/0.6 (reference values) turned soft shadows into holes
        return dark_frac[yi, xi] > 0.3 or L[yi, xi] < 0.74 * local[yi, xi] or L[yi, xi] < FACE_L * 0.5

    # a) silhouette
    ey, ex = np.nonzero(edge)
    for i in rng.permutation(len(ex)):
        x, y = ex[i] + 0.5, ey[i] + 0.5
        if not near(x, y, 0.92 * sp):
            add(x, y, "edge")
    # b) skin fill (hex grid) + eyelid drones in the gaps
    eyelids = []
    row = 0
    y = sp * 0.5
    while y < H:
        x = (sp * 0.5 if row % 2 else 0) + sp * 0.5
        while x < W:
            xi, yi = int(x), int(y)
            if subject[yi, xi]:
                y0, y1, x0, x1 = max(0, yi - rad), yi + rad + 1, max(0, xi - rad), xi + rad + 1
                skin_patch = skin[y0:y1, x0:x1].mean() > 0.5
                if (face_oval[yi, xi] or skin_patch) and not near(x, y, 0.62 * sp):
                    if is_gap(x, y):
                        if eye_band[yi, xi]:
                            eyelids.append((x, y))
                    else:
                        add(x, y, "skin")
            x += sp
        y += sp * 0.866
        row += 1
    # c) hair & clothes as lines (strongest 38% of gradients, strongest first)
    # hair inside the face oval (her fringe) counts too, but only above the brows,
    # so eyes and brows stay as clean gaps rather than getting outlined
    fringe = face_oval & ~skin & (yy < fcy - fh * 0.24)
    cand = subject & ~skin & (~face_oval | fringe) & (dist_in > 1)
    thr = np.percentile(grad[cand], 62)
    cy_, cx_ = np.nonzero(cand & (grad > thr))
    order = np.argsort(-grad[cy_, cx_])
    for i in order:
        x, y = cx_[i] + 0.5, cy_[i] + 0.5
        if not near(x, y, 0.98 * sp):
            add(x, y, "line")
    for (x, y) in eyelids:
        pts.append((x, y, "eyelid"))
    return pts, rad


def colours(pts, rad):
    out = []
    for (x, y, kind) in pts:
        xi, yi = int(x), int(y)
        if kind == "edge":
            # sample a little inside the edge so the rim isn't a bright halo
            yy0, xx0 = np.nonzero(subject[max(0, yi - 3 * rad):yi + 3 * rad + 1, max(0, xi - 3 * rad):xi + 3 * rad + 1]
                                  & (dist_in[max(0, yi - 3 * rad):yi + 3 * rad + 1, max(0, xi - 3 * rad):xi + 3 * rad + 1] >= 2.2 * rad))
            if len(yy0):
                c = img_n[max(0, yi - 3 * rad) + yy0, max(0, xi - 3 * rad) + xx0].mean(0)
            else:
                c = img_n[yi, xi]
            col = led_colour(c, "line" if not skin[yi, xi] else "skin", L[yi, xi])
        elif kind == "eyelid":
            col = led_colour(face_col, "skin", FACE_L)
        else:
            patch = img_n[max(0, yi - rad):yi + rad + 1, max(0, xi - rad):xi + rad + 1].reshape(-1, 3).mean(0)
            col = led_colour(patch, kind, L[yi, xi])
        # fade the neck out toward the cut, so it dissolves instead of ending in a line
        fade = np.clip((CUT_Y + 10 - y) / 46, 0.12, 1) ** 0.9
        out.append(np.clip(col * fade, 0, 255))
    return out


def build(target):
    lo_, hi_ = 2.0, 30.0
    best_ = None
    for _ in range(14):
        sp = (lo_ + hi_) / 2
        pts, rad = generate(sp)
        visible = sum(1 for p in pts if p[2] != "eyelid")
        if len(pts) > target:
            lo_ = sp
        else:
            hi_ = sp
            best_ = (pts, rad, sp)
        if best_ and abs(len(best_[0]) - target) < target * 0.02:
            break
    pts, rad, sp = best_
    cols = colours(pts, rad)
    # normalise: portrait height = 1, x centred on the face, y = 0 at the top
    sub_ys = np.nonzero(subject)[0]
    top, bot = sub_ys.min(), sub_ys.max()
    hgt = bot - top
    kinds = {"skin": 0, "edge": 1, "line": 2, "eyelid": 3}
    data = []
    for (x, y, kind), c in zip(pts, cols):
        data += [round((x - fcx) / hgt * 1000), round((y - top) / hgt * 1000),
                 int(c[0]), int(c[1]), int(c[2]), kinds[kind]]
    print(f"target {target}: {len(pts)} drones (sp={sp:.2f}px, "
          f"{sum(p[2]=='eyelid' for p in pts)} eyelids)")
    return {"count": len(pts), "spacing": sp / hgt, "data": data, "pts": pts, "cols": cols, "sp": sp}


tiers = {t: build(t) for t in (980, 1560, 2740)}

with open(OUT, "w") as f:
    f.write("// Generated by scripts/make_portrait.py — drone positions + LED colours only (no photo).\n")
    f.write("// Each drone: x, y (portrait height = 1000, x centred on the face), r, g, b, kind\n")
    f.write("// kind: 0 skin, 1 silhouette, 2 hair/clothes line, 3 eyelid (lit only while blinking)\n")
    f.write("export const PORTRAIT = ")
    json.dump({str(t): {"count": v["count"], "spacing": v["spacing"], "data": v["data"]} for t, v in tiers.items()},
              f, separators=(",", ":"))
    f.write(";\n")

if PREVIEW:
    from PIL import ImageDraw
    v = tiers[2740]
    S = 3
    pv = Image.new("RGB", (W * S, H * S), (3, 4, 12))
    d = ImageDraw.Draw(pv)
    rr = max(1.4, v["sp"] * 0.25) * S
    for (x, y, kind), c in zip(v["pts"], v["cols"]):
        if kind == "eyelid":
            continue
        col = tuple(int(q) for q in c)
        d.ellipse([x * S - rr, y * S - rr, x * S + rr, y * S + rr], fill=col)
    pv.save(PREVIEW)
    print("preview ->", PREVIEW)
