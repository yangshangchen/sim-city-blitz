# -*- coding: utf-8 -*-
"""Procedurally generates every texture used by 模拟城市大作战.

No external image assets are downloaded or embedded: all visuals are painted here
with numpy + Pillow so the project stays self-contained and reproducible.
"""
from __future__ import annotations

import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "textures"
OUT.mkdir(parents=True, exist_ok=True)

FONT_BOLD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_REG = r"C:\Windows\Fonts\msyh.ttc"
FONT_LATIN_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"


def font(size: int, bold: bool = True, latin: bool = False) -> ImageFont.FreeTypeFont:
    path = FONT_LATIN_BOLD if latin else (FONT_BOLD if bold else FONT_REG)
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


def rgba(c, a=255):
    return (int(c[0]), int(c[1]), int(c[2]), int(a))


def seamless_noise(w: int, h: int, cells: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    grid = rng.random((cells, cells)).astype(np.float32)
    xs = np.linspace(0, cells, w, endpoint=False)
    ys = np.linspace(0, cells, h, endpoint=False)
    x0 = np.floor(xs).astype(int) % cells
    y0 = np.floor(ys).astype(int) % cells
    x1 = (x0 + 1) % cells
    y1 = (y0 + 1) % cells
    tx = (xs - np.floor(xs)).astype(np.float32)
    ty = (ys - np.floor(ys)).astype(np.float32)
    sx = tx * tx * (3 - 2 * tx)
    sy = ty * ty * (3 - 2 * ty)
    g00 = grid[np.ix_(y0, x0)]
    g10 = grid[np.ix_(y0, x1)]
    g01 = grid[np.ix_(y1, x0)]
    g11 = grid[np.ix_(y1, x1)]
    a = g00 * (1 - sx)[None, :] + g10 * sx[None, :]
    b = g01 * (1 - sx)[None, :] + g11 * sx[None, :]
    return a * (1 - sy)[:, None] + b * sy[:, None]


def fbm(w: int, h: int, seed: int, cells: int = 4, octaves: int = 4) -> np.ndarray:
    result = np.zeros((h, w), dtype=np.float32)
    amplitude = 1.0
    total = 0.0
    c = cells
    for i in range(octaves):
        result += seamless_noise(w, h, c, seed + i * 17) * amplitude
        total += amplitude
        amplitude *= 0.52
        c = min(64, c * 2)
    return result / total


def noise_rgb(base, w, h, seed, strength=24, cells=6, octaves=4) -> Image.Image:
    n = fbm(w, h, seed, cells, octaves)
    n2 = seamless_noise(w, h, 64, seed + 791)
    arr = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(3):
        arr[..., i] = base[i] + (n - 0.5) * strength * 2.0 + (n2 - 0.5) * strength * 0.6
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def save(img: Image.Image, name: str):
    path = OUT / name
    img.save(path, optimize=True)
    print(f"  {name:34s} {img.size[0]}x{img.size[1]}")


# ---------------------------------------------------------------------------
# Terrain / urban ground
# ---------------------------------------------------------------------------

def gen_grass():
    w = h = 512
    img = noise_rgb((66, 154, 48), w, h, 11, strength=26, cells=5, octaves=5)
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(42)
    for _ in range(5200):
        x, y = rng.randrange(w), rng.randrange(h)
        ln = rng.randint(2, 7)
        c = rng.choice([(124, 202, 73), (86, 186, 60), (42, 121, 45), (161, 222, 94), (54, 144, 40)])
        d.line([(x, y), (x + rng.randint(-2, 2), y - ln)], fill=rgba(c, rng.randint(90, 180)), width=1)
    for _ in range(26):
        x, y = rng.randrange(w), rng.randrange(h)
        r = rng.randint(18, 44)
        d.ellipse([x - r, y - r * 0.5, x + r, y + r * 0.5], fill=(196, 235, 112, 22))
    save(img.filter(ImageFilter.SMOOTH), "grass.png")


def gen_sidewalk():
    w = h = 512
    img = noise_rgb((176, 178, 171), w, h, 31, strength=10, cells=8, octaves=4)
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(7)
    step = 128
    for x in range(0, w + 1, step):
        d.line([(x, 0), (x, h)], fill=(104, 106, 102, 150), width=3)
        d.line([(x + 3, 0), (x + 3, h)], fill=(226, 228, 222, 70), width=1)
    for y in range(0, h + 1, step):
        d.line([(0, y), (w, y)], fill=(104, 106, 102, 150), width=3)
        d.line([(0, y + 3), (w, y + 3)], fill=(226, 228, 222, 70), width=1)
    for _ in range(40):
        x, y = rng.randrange(w), rng.randrange(h)
        r = rng.randint(6, 22)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(70, 72, 68, rng.randint(4, 16)))
    for _ in range(16):
        x, y = rng.randrange(w), rng.randrange(h)
        d.line([(x, y), (x + rng.randint(-30, 30), y + rng.randint(8, 30))], fill=(88, 88, 82, 36), width=1)
    save(img, "sidewalk.png")


def gen_concrete():
    w = h = 256
    img = noise_rgb((150, 153, 150), w, h, 51, strength=14, cells=8, octaves=4)
    d = ImageDraw.Draw(img, "RGBA")
    for i in range(0, 256, 64):
        d.line([(i, 0), (i, 256)], fill=(96, 99, 96, 90), width=2)
        d.line([(0, i), (256, i)], fill=(96, 99, 96, 90), width=2)
    for _ in range(30):
        x, y = random.randrange(256), random.randrange(256)
        d.line([(x, y), (x + random.randint(-10, 10), y + random.randint(10, 34))], fill=(80, 84, 82, 30), width=1)
    save(img, "concrete.png")


def asphalt_base(w=512, h=512, seed=101, tint=(58, 63, 69)):
    n = fbm(w, h, seed, 6, 5)
    speck = seamless_noise(w, h, 64, seed + 99)
    arr = np.zeros((h, w, 3), dtype=np.float32)
    for i in range(3):
        arr[..., i] = tint[i] + (n - 0.5) * 30 + (speck - 0.5) * 34
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")


def draw_street_lines(img, express=False):
    w, h = img.size
    d = ImageDraw.Draw(img, "RGBA")
    # tire wear bands
    for cy in (int(h * 0.24), int(h * 0.40), int(h * 0.60), int(h * 0.76)):
        d.rectangle([0, cy - 14, w, cy + 14], fill=(24, 26, 30, 28))
    if express:
        # 4 lanes + hard shoulders; road runs along U (length) and width is V.
        for y in (22, h - 28):
            d.rectangle([0, y - 5, w, y + 5], fill=(235, 235, 225, 225))
        for y in (h // 2 - 9, h // 2 + 4):
            d.rectangle([0, y, w, y + 7], fill=(246, 193, 44, 235))
        for y in (int(h * 0.27), int(h * 0.73)):
            for x in range(-20, w, 150):
                d.rectangle([x, y - 4, x + 86, y + 4], fill=(242, 242, 236, 225))
        # red-white curb hints at edges
        for y in (5, h - 16):
            for x in range(0, w, 64):
                col = (222, 66, 52, 230) if (x // 64) % 2 == 0 else (242, 242, 236, 230)
                d.rectangle([x, y, x + 64, y + 10], fill=col)
    else:
        # 12m wide city street: 4 lanes, double yellow, dashed white dividers.
        for y in (26, h - 32):
            d.rectangle([0, y, w, y + 8], fill=(236, 236, 226, 215))
        for y in (h // 2 - 8, h // 2 + 2):
            d.rectangle([0, y, w, y + 6], fill=(248, 191, 42, 240))
        for y in (int(h * 0.265), int(h * 0.735)):
            for x in range(12, w, 176):
                d.rectangle([x, y - 4, x + 104, y + 4], fill=(242, 242, 236, 210))
    # faint asphalt patches
    rng = random.Random(105 if express else 103)
    for _ in range(14):
        x, y = rng.randrange(w), rng.randrange(h)
        rx, ry = rng.randint(20, 70), rng.randint(8, 26)
        d.ellipse([x - rx, y - ry, x + rx, y + ry], fill=(20, 22, 25, rng.randint(10, 24)))


def gen_roads():
    img = asphalt_base(512, 512, 101)
    draw_street_lines(img, False)
    save(img, "road_street.png")

    img = asphalt_base(512, 512, 131)
    d = ImageDraw.Draw(img, "RGBA")
    # zebra crossings on all four approaches of a 12 x 12 m junction
    for i in range(6):
        x = 36 + i * 76
        d.rectangle([x, 18, x + 40, 98], fill=(238, 238, 230, 220))
        d.rectangle([x, 414, x + 40, 494], fill=(238, 238, 230, 220))
    for i in range(6):
        y = 36 + i * 76
        d.rectangle([18, y, 98, y + 40], fill=(238, 238, 230, 220))
        d.rectangle([414, y, 494, y + 40], fill=(238, 238, 230, 220))
    # worn center
    d.ellipse([150, 150, 362, 362], fill=(36, 39, 44, 50))
    save(img, "road_intersection.png")

    img = asphalt_base(512, 640, 151)
    draw_street_lines(img, True)
    save(img, "road_expressway.png")

    save(asphalt_base(512, 512, 165, tint=(64, 67, 72)), "asphalt_plain.png")

    img = asphalt_base(512, 512, 171)
    d = ImageDraw.Draw(img, "RGBA")
    for y in (150, 350):
        for x in range(0, 512, 128):
            d.rectangle([x + 10, y - 5, x + 88, y + 5], fill=(238, 238, 230, 190))
    for y in (28, 478):
        d.rectangle([0, y, 512, y + 7], fill=(235, 235, 226, 180))
    # center divider with faint yellow
    d.rectangle([0, 250, 512, 260], fill=(240, 188, 42, 160))
    save(img, "road_overpass.png")

    # scorched / cracked states shared by every road segment
    img = asphalt_base(512, 512, 181, tint=(44, 46, 50))
    d = ImageDraw.Draw(img, "RGBA")
    cx, cy = 256, 256
    for r in range(230, 0, -6):
        a = int(190 * (r / 230) ** 1.8)
        d.ellipse([cx - r, cy - r, cx - r * 0.72, cy + r], fill=(12, 10, 9, min(40, a // 5)))
        d.ellipse([cx - r * 0.8, cy - r, cx + r, cy + r * 0.8], fill=(10, 9, 8, min(40, a // 5)))
    d.ellipse([cx - 150, cy - 150, cx + 150, cy + 150], fill=(9, 8, 7, 165))
    d.ellipse([cx - 82, cy - 82, cx + 82, cy + 82], fill=(4, 4, 4, 210))
    save(img, "road_scorched.png")

    img = asphalt_base(512, 512, 191, tint=(48, 50, 53))
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(77)
    d.ellipse([160, 170, 352, 350], fill=(18, 18, 18, 170))
    for i in range(22):
        ang = rng.uniform(0, math.tau)
        r0 = rng.uniform(10, 50)
        r1 = rng.uniform(90, 250)
        x0, y0 = 256 + math.cos(ang) * r0, 256 + math.sin(ang) * r0
        x1, y1 = 256 + math.cos(ang) * r1, 256 + math.sin(ang) * r1
        mx = 256 + math.cos(ang + rng.uniform(-0.4, 0.4)) * (r1 * 0.55)
        my = 256 + math.sin(ang + rng.uniform(-0.4, 0.4)) * (r1 * 0.55)
        d.line([(x0, y0), (mx, my), (x1, y1)], fill=(6, 6, 7, 230), width=rng.randint(2, 7))
    for _ in range(18):
        x, y = rng.randint(150, 362), rng.randint(150, 362)
        s = rng.randint(8, 22)
        pts = [(x + rng.randint(-s, s), y + rng.randint(-s, s)) for _ in range(4)]
        d.polygon(pts, fill=(92, 94, 96, 150), outline=(20, 20, 22, 200))
    save(img, "road_cracked.png")

    # crater decal (circular, opaque)
    size = 512
    img = noise_rgb((47, 40, 34), size, size, 211, strength=25, cells=9, octaves=4).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")
    arr = np.zeros((size, size, 4), dtype=np.uint8)
    yy, xx = np.mgrid[0:size, 0:size]
    rr = np.sqrt((xx - 256) ** 2 + (yy - 256) ** 2) / 256.0
    ang = np.arctan2(yy - 256, xx - 256)
    edge = 0.82 + 0.10 * np.sin(ang * 7 + 0.7) + 0.05 * np.sin(ang * 13)
    alpha = np.clip((edge - rr) * 22, 0, 1)
    base = np.asarray(img).astype(np.float32)
    # darken inside
    shade = np.clip(0.15 + rr * 1.1, 0.08, 1.0)
    for i in range(3):
        base[..., i] = np.where(rr < 0.82, 28 + (1 - rr) * 90 * shade, base[..., i])
    base[..., 3] = (alpha * 255).astype(np.float32)
    img = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGBA")
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(9)
    for i in range(26):
        a = rng.uniform(0, math.tau)
        rad = rng.uniform(150, 230)
        x, y = 256 + math.cos(a) * rad, 256 + math.sin(a) * rad
        s = rng.randint(10, 28)
        pts = [(x + rng.randint(-s, s), y + rng.randint(-s, s)) for _ in range(5)]
        d.polygon(pts, fill=(rng.randint(48, 92), rng.randint(44, 82), rng.randint(38, 68), 235),
                  outline=(18, 14, 12, 220))
    save(img, "crater.png")


# ---------------------------------------------------------------------------
# Roofs
# ---------------------------------------------------------------------------

def gen_roofs():
    w = h = 512
    img = noise_rgb((165, 74, 54), w, h, 301, strength=18, cells=8, octaves=4)
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(13)
    th = 44
    for row in range(0, h // th + 2):
        y = row * th
        offset = 0 if row % 2 == 0 else 36
        for col in range(-1, w // 72 + 2):
            x = col * 72 + offset
            shade = rng.randint(-18, 18)
            colr = (168 + shade, 78 + shade // 2, 54 + shade // 3)
            d.rounded_rectangle([x, y, x + 68, y + th - 4], radius=10, fill=rgba(colr, 255),
                                outline=(102, 43, 32, 255), width=3)
            d.line([(x + 6, y + 6), (x + 62, y + 6)], fill=(232, 148, 114, 110), width=2)
        d.line([(0, y + th - 4), (w, y + th - 4)], fill=(74, 32, 25, 180), width=4)
    save(img, "roof_tile.png")

    img = noise_rgb((118, 121, 120), 256, 256, 321, strength=14, cells=6, octaves=4)
    d = ImageDraw.Draw(img, "RGBA")
    for i in (64, 128, 192):
        d.line([(i, 0), (i, 256)], fill=(69, 72, 71, 150), width=3)
        d.line([(0, i), (256, i)], fill=(69, 72, 71, 150), width=3)
    for _ in range(20):
        x, y = random.randrange(256), random.randrange(256)
        d.ellipse([x, y, x + random.randint(20, 60), y + random.randint(8, 24)], fill=(40, 43, 42, 25))
    save(img, "roof_flat.png")


# ---------------------------------------------------------------------------
# Building facades (one texture = one storey)
# ---------------------------------------------------------------------------

def wall_base(w, h, color, seed, strength=13, cells=8):
    return noise_rgb(color, w, h, seed, strength=strength, cells=cells, octaves=5)


def draw_glass(d, x, y, w, h, lit=False, frame=None, arch=False, reflect=True):
    frame = frame or (238, 235, 224)
    d.rectangle([x - 5, y - 5, x + w + 5, y + h + 5], fill=rgba(frame, 255))
    top = (247, 214, 133) if lit else (143, 208, 239)
    bot = (228, 151, 58) if lit else (32, 75, 112)
    for i in range(h):
        c = lerp(top, bot, i / max(1, h - 1))
        d.line([(x, y + i), (x + w, y + i)], fill=rgba(c, 255))
    if reflect:
        gloss = Image.new("RGBA", (w + 1, h + 1), (0, 0, 0, 0))
        gd = ImageDraw.Draw(gloss)
        gd.polygon([(0, int(h * 0.68)), (int(w * 0.72), 0), (w, 0), (0, h)], fill=(255, 255, 255, 46))
        gd.polygon([(int(w * 0.35), h), (w, int(h * 0.25)), (w, int(h * 0.48)), (int(w * 0.6), h)],
                   fill=(255, 255, 255, 24))
        return gloss
    return None


def paste_glass(img, x, y, w, h, lit=False, frame=None, bars=True):
    overlay = draw_glass(ImageDraw.Draw(img, "RGBA"), x, y, w, h, lit=lit, frame=frame)
    if overlay is not None:
        img.paste(overlay, (x, y), overlay)
    d = ImageDraw.Draw(img, "RGBA")
    frame = frame or (238, 235, 224)
    if bars:
        d.line([(x + w // 2, y), (x + w // 2, y + h)], fill=rgba(frame, 255), width=4)
        d.line([(x, y + int(h * 0.42)), (x + w, y + int(h * 0.42))], fill=rgba(frame, 255), width=4)
    d.rectangle([x - 9, y + h + 5, x + w + 9, y + h + 13], fill=(224, 219, 204, 255))
    d.rectangle([x - 9, y + h + 13, x + w + 9, y + h + 16], fill=(92, 84, 70, 90))


def grime(img, seed=1, rows=14):
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(seed)
    for _ in range(rows):
        x = rng.randrange(img.size[0])
        y = rng.randrange(0, max(1, img.size[1] - 40))
        d.line([(x, y), (x + rng.randint(-4, 4), y + rng.randint(20, 56))], fill=(46, 42, 34, rng.randint(8, 24)), width=rng.randint(1, 4))


def facade_house(style: str):
    brick = style == "brick"
    wall = (156, 78, 58) if brick else (224, 205, 168)
    seed = 401 if brick else 411
    for ground in (True, False):
        img = wall_base(512, 256, wall, seed + (0 if ground else 7), strength=13 if not brick else 18)
        if brick:
            d = ImageDraw.Draw(img, "RGBA")
            bh, bw = 22, 46
            rng = random.Random(23)
            for r in range(0, 256, bh):
                off = 0 if (r // bh) % 2 == 0 else bw // 2
                for c in range(-1, 14):
                    x = c * bw + off
                    sh = rng.randint(-14, 14)
                    col = (160 + sh, 78 + sh // 2, 56 + sh // 3)
                    d.rectangle([x, r, x + bw - 3, r + bh - 3], fill=rgba(col, 255), outline=(112, 52, 39, 120))
        d = ImageDraw.Draw(img, "RGBA")
        # base moulding + eave shadow
        d.rectangle([0, 244, 512, 256], fill=(104, 98, 86, 190))
        d.rectangle([0, 0, 512, 10], fill=(58, 53, 46, 70))
        trim = (245, 240, 226) if not brick else (232, 221, 202)
        if ground:
            paste_glass(img, 58, 92, 106, 126, lit=False, frame=trim, bars=True)
            # wooden front door
            dx, dy, dw, dh = 224, 82, 82, 166
            d.rectangle([dx - 10, dy - 10, dx + dw + 10, dy + dh], fill=rgba(trim, 255))
            for i in range(dh):
                d.line([(dx, dy + i), (dx + dw, dy + i)], fill=rgba(lerp((98, 56, 32), (56, 31, 18), i / dh), 255))
            d.rectangle([dx + 56, dy + 84, dx + 66, dy + 96], fill=(238, 196, 82, 255))
            d.rectangle([dx + 12, dy + 14, dx + dw - 12, dy + 68], outline=(42, 24, 14, 200), width=4)
            d.rectangle([dx + 12, dy + 86, dx + dw - 12, dy + dh - 14], outline=(42, 24, 14, 200), width=4)
            paste_glass(img, 360, 94, 100, 124, lit=False, frame=trim, bars=True)
            # little porch lamp
            d.ellipse([316, 112, 330, 132], fill=(255, 220, 130, 255))
            d.ellipse([312, 108, 334, 136], outline=(60, 52, 40, 220), width=3)
        else:
            for x in (48, 206, 364):
                paste_glass(img, x, 66, 100, 126, lit=(x == 364 and style == "beige"), frame=trim, bars=True)
            # window flower box
            d.rectangle([58, 200, 148, 214], fill=(107, 68, 41, 255))
            for fx in range(64, 146, 14):
                d.ellipse([fx, 190, fx + 12, 204], fill=random.Random(fx).choice([(244, 108, 142, 255), (255, 190, 72, 255), (230, 82, 78, 255)]))
        grime(img, seed=seed + (3 if ground else 17), rows=10)
        # top-bottom shadow strips give the storey a readable silhouette
        d.rectangle([0, 0, 512, 5], fill=(30, 27, 24, 80))
        d.rectangle([0, 251, 512, 256], fill=(30, 27, 24, 100))
        save(img, f"facade_house_{style}_{'ground' if ground else 'upper'}.png")


def facade_cafe():
    for ground in (True, False):
        img = wall_base(512, 256, (239, 214, 166), 501 + (0 if ground else 5), strength=14, cells=6)
        d = ImageDraw.Draw(img, "RGBA")
        # timber framing
        wood, wood_dark = (95, 55, 31), (62, 33, 17)
        for x in (0, 122, 256, 390, 502):
            d.rectangle([x, 0, x + 10, 256], fill=rgba(wood, 255))
            d.line([(x + 1, 0), (x + 1, 256)], fill=rgba(wood_dark, 190), width=2)
        d.rectangle([0, 0, 512, 18], fill=rgba(wood, 255))
        d.rectangle([0, 238, 512, 256], fill=rgba(wood, 255))
        if ground:
            # large panoramic cafe windows
            for x, w in ((20, 190), (144, 104), (270, 110), (400, 96)):
                pass
            paste_glass(img, 14, 60, 98, 162, lit=True, frame=wood_dark, bars=True)
            paste_glass(img, 128, 60, 114, 162, lit=True, frame=wood_dark, bars=True)
            # central glazed door
            d.rectangle([262, 54, 382, 246], fill=rgba(wood_dark, 255))
            paste_glass(img, 270, 62, 104, 176, lit=True, frame=(118, 74, 42), bars=False)
            d.line([(322, 62), (322, 238)], fill=(86, 51, 28, 255), width=5)
            d.rectangle([358, 146, 366, 162], fill=(242, 201, 92, 255))
            paste_glass(img, 398, 60, 98, 162, lit=True, frame=wood_dark, bars=True)
        else:
            for x in (18, 134, 264, 398):
                paste_glass(img, x, 58, 96, 132, lit=(x in (264, 398)), frame=wood_dark, bars=True)
                # flower boxes
                d.rectangle([x - 4, 198, x + 100, 214], fill=(112, 68, 38, 255))
                for fxx in range(x + 4, x + 100, 15):
                    col = random.Random(fxx + x).choice([(246, 116, 146, 255), (255, 196, 74, 255), (242, 92, 82, 255)])
                    d.ellipse([fxx - 2, 188, fxx + 12, 202], fill=col)
                    d.ellipse([fxx + 1, 192, fxx + 6, 197], fill=(255, 238, 156, 255))
        # warm festoon bulbs under the eave
        if ground:
            for bx in range(24, 500, 42):
                d.ellipse([bx - 5, 24, bx + 5, 36], fill=(255, 219, 126, 255))
        grime(img, seed=503 + (1 if ground else 2), rows=8)
        save(img, f"facade_cafe_{'ground' if ground else 'upper'}.png")


def facade_store():
    img = wall_base(512, 256, (222, 234, 230), 601, strength=10, cells=8)
    d = ImageDraw.Draw(img, "RGBA")
    # top fascia band
    d.rectangle([0, 0, 512, 40], fill=(34, 158, 92, 255))
    d.rectangle([0, 34, 512, 42], fill=(247, 150, 38, 255))
    # giant glass windows with a hint of shelves
    for x, w in ((18, 226), (300, 196)):
        d.rectangle([x - 8, 66, x + w + 8, 244], fill=(44, 53, 54, 255))
    # shelves / products behind the first window
    rng = random.Random(61)
    for row in range(4):
        y = 112 + row * 31
        d.rectangle([24, y + 22, 238, y + 28], fill=(214, 220, 216, 255))
        for xx in range(28, 232, 12):
            col = rng.choice([(242, 96, 78), (252, 204, 64), (76, 174, 234), (110, 206, 126), (246, 142, 190), (255, 255, 255)])
            d.rectangle([xx, y + rng.randint(2, 8), xx + 8, y + 22], fill=rgba(col, 255))
    # door in the middle
    d.rectangle([252, 62, 296, 246], fill=(36, 44, 46, 255))
    d.rectangle([260, 70, 288, 240], fill=(84, 148, 170, 255))
    d.line([(274, 70), (274, 240)], fill=(48, 61, 64, 255), width=3)
    # second window with reflections
    for i in range(188):
        d.line([(300, 68 + i), (496, 68 + i)], fill=rgba(lerp((152, 210, 232), (38, 86, 112), i / 188), 255))
    gloss = Image.new("RGBA", (197, 177), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.polygon([(0, 130), (120, 0), (175, 0), (0, 175)], fill=(255, 255, 255, 48))
    img.paste(gloss, (300, 68), gloss)
    d = ImageDraw.Draw(img, "RGBA")
    d.line([(398, 68), (398, 244)], fill=(40, 48, 50, 255), width=5)
    d.rectangle([0, 244, 512, 256], fill=(54, 62, 62, 220))
    # poster stickers on the glass
    for x, c in ((320, (247, 150, 38)), (430, (34, 158, 92))):
        d.rounded_rectangle([x, 176, x + 48, 220], radius=6, fill=rgba(c, 230), outline=(255, 255, 255, 220), width=2)
    grime(img, seed=607, rows=8)
    save(img, "facade_store.png")


def facade_office():
    w, h = 512, 256
    img = noise_rgb((34, 62, 86), w, h, 701, strength=8, cells=6)
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(77)
    cols, rows = 8, 2
    cw, ch = 64, 122
    for r in range(rows):
        for c in range(cols):
            x, y = c * cw + 3, r * (ch + 8) + 6
            lit = rng.random() < 0.14
            top = (250, 220, 142) if lit else (118, 184, 224)
            bot = (238, 176, 86) if lit else (24, 66, 104)
            for i in range(ch - 10):
                d.line([(x, y + i), (x + cw - 8, y + i)], fill=rgba(lerp(top, bot, i / (ch - 10)), 255))
            # reflection streak
            d.polygon([(x, y + 74), (x + 34, y), (x + 50, y), (x, y + 102)], fill=(255, 255, 255, 34))
            d.rectangle([x, y, x + cw - 8, y + ch - 10], outline=(182, 202, 214, 255), width=3)
    # mullions and spandrels
    for c in range(cols + 1):
        d.rectangle([c * cw - 2, 0, c * cw + 2, 256], fill=(150, 170, 184, 255))
    for r in range(rows + 1):
        y = r * (ch + 8) - 2
        d.rectangle([0, y, 512, y + 8], fill=(186, 198, 204, 255))
    d.rectangle([0, 250, 512, 256], fill=(74, 88, 96, 255))
    save(img, "facade_office.png")


def facade_tower():
    img = wall_base(512, 256, (226, 234, 224), 801, strength=10, cells=8)
    d = ImageDraw.Draw(img, "RGBA")
    # teal accent band + balcony slab
    d.rectangle([0, 0, 512, 14], fill=(214, 226, 222, 255))
    d.rectangle([0, 232, 512, 256], fill=(208, 218, 216, 255))
    d.rectangle([0, 226, 512, 234], fill=(70, 102, 108, 170))
    for i, x in enumerate((24, 146, 268, 390)):
        paste_glass(img, x, 62, 98, 138, lit=(i == 2), frame=(228, 234, 230), bars=True)
        # balcony rail in front
        for ry in (170, 186):
            d.line([(x - 14, ry), (x + 112, ry)], fill=(74, 96, 98, 220), width=4)
        for rx in range(x - 14, x + 113, 21):
            d.line([(rx, 166), (rx, 208)], fill=(74, 96, 98, 180), width=2)
        d.rectangle([x - 16, 204, x + 114, 212], fill=(188, 198, 194, 255))
    # teal vertical fins between bays
    for x in (0, 122, 244, 366, 488):
        d.rectangle([x, 14, x + 8, 232], fill=(48, 126, 136, 160))
    grime(img, seed=809, rows=8)
    save(img, "facade_tower.png")


def facade_apartment():
    img = wall_base(512, 256, (197, 188, 172), 901, strength=14, cells=6)
    d = ImageDraw.Draw(img, "RGBA")
    d.rectangle([0, 0, 512, 12], fill=(132, 123, 110, 220))
    d.rectangle([0, 238, 512, 250], fill=(132, 123, 110, 170))
    for x in (46, 206, 366):
        paste_glass(img, x, 60, 100, 132, lit=(x == 206), frame=(232, 226, 212), bars=True)
    for x in (142, 302):
        d.rectangle([x, 14, x + 14, 238], fill=(156, 146, 130, 170))
    grime(img, seed=907, rows=12)
    save(img, "facade_apartment.png")


def facade_midrise():
    img = wall_base(512, 256, (208, 202, 190), 1001, strength=12, cells=8)
    d = ImageDraw.Draw(img, "RGBA")
    d.rectangle([0, 0, 512, 22], fill=(122, 126, 128, 255))
    d.rectangle([0, 232, 512, 256], fill=(124, 128, 130, 255))
    # alternating ribbon windows
    for i, x in enumerate((18, 132, 246, 360)):
        paste_glass(img, x, 52, 96, 140, lit=(i == 1), frame=(72, 78, 84), bars=True)
    # orange accent panel
    d.rectangle([470, 34, 506, 226], fill=(228, 128, 54, 220))
    grime(img, seed=1009, rows=8)
    save(img, "facade_midrise.png")


# ---------------------------------------------------------------------------
# Signs
# ---------------------------------------------------------------------------

def fit_text(draw, xy, text, fnt, fill, anchor="mm", stroke=0, stroke_fill=None):
    draw.text(xy, text, font=fnt, fill=fill, anchor=anchor, stroke_width=stroke, stroke_fill=stroke_fill)


def make_sign(name, title, subtitle, bg, accent, size=(640, 180), title_size=76, sub_size=26,
              title_color=(255, 248, 228), border=None, rounded=22, icon=None):
    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    d.rounded_rectangle([2, 2, w - 3, h - 3], radius=rounded, fill=rgba(bg, 255),
                        outline=rgba(border or accent, 255), width=6)
    d.rounded_rectangle([12, 12, w - 13, h - 13], radius=max(4, rounded - 8), outline=rgba(accent, 180), width=2)
    # subtle top gloss band
    gloss = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(gloss)
    gd.rounded_rectangle([8, 8, w - 9, int(h * 0.46)], radius=rounded, fill=(255, 255, 255, 18))
    img = Image.alpha_composite(img, gloss)
    d = ImageDraw.Draw(img, "RGBA")
    tx = w // 2
    if icon:
        d.ellipse([34, h // 2 - 38, 110, h // 2 + 38], fill=rgba(icon, 255), outline=(255, 255, 255, 210), width=4)
        tx = w // 2 + 34
    title_font = font(title_size, True)
    fit_text(d, (tx, int(h * 0.43)), title, title_font, rgba(title_color, 255), anchor="mm",
             stroke=2, stroke_fill=(0, 0, 0, 70))
    sub_font = font(sub_size, False, latin=True) if all(ord(c) < 128 for c in subtitle) else font(sub_size, False)
    fit_text(d, (tx, int(h * 0.77)), subtitle, sub_font, rgba(accent, 255), anchor="mm")
    save(img, name)


def gen_signs():
    cafe_bg = (18, 56, 52)
    make_sign("sign_cafe.png", "暖阳咖啡", "SUNNY CAFE  ·  COFFEE & BAKERY", cafe_bg, (247, 190, 86),
              size=(680, 190), title_size=84, sub_size=25, border=(247, 190, 86), icon=(224, 116, 62))
    make_sign("sign_store.png", "24H 便利店", "FRESH MART  ·  鲜选每日", (20, 132, 76), (255, 172, 56),
              size=(680, 170), title_size=82, sub_size=26, border=(250, 245, 228), icon=(255, 172, 56))
    make_sign("sign_office.png", "晴翠中心", "QINGCUI CENTER  ·  OFFICE TOWER", (18, 46, 72), (118, 214, 255),
              size=(620, 190), title_size=84, sub_size=24, border=(118, 214, 255))
    make_sign("sign_tower.png", "云栖公寓", "YUNQI RESIDENCE", (30, 76, 78), (255, 212, 122),
              size=(560, 180), title_size=86, sub_size=27, border=(255, 212, 122))
    make_sign("sign_sky.png", "天穹大厦", "SKY DOME TOWER", (38, 58, 104), (255, 154, 82),
              size=(560, 180), title_size=86, sub_size=27, border=(255, 154, 82))
    make_sign("sign_galaxy.png", "星河写字楼", "GALAXY OFFICES", (64, 54, 82), (255, 196, 112),
              size=(600, 180), title_size=80, sub_size=27, border=(255, 196, 112))
    make_sign("sign_expressway.png", "环城高速", "EXPRESSWAY  ·  机场 / 市中心  ↑", (22, 102, 66), (245, 244, 230),
              size=(640, 250), title_size=96, sub_size=30, border=(245, 244, 230), rounded=16)
    make_sign("sign_mall.png", "晴翠商厦", "QINGCUI ARCADE", (86, 42, 54), (255, 198, 96),
              size=(560, 176), title_size=84, sub_size=26, border=(255, 198, 96))


# ---------------------------------------------------------------------------
# Decals, particles and billboard maps
# ---------------------------------------------------------------------------

def radial_image(size, core, edge, stops=None, power=1.0):
    arr = np.zeros((size, size, 4), dtype=np.float32)
    yy, xx = np.mgrid[0:size, 0:size]
    r = np.sqrt((xx - size / 2) ** 2 + (yy - size / 2) ** 2) / (size / 2)
    for i in range(3):
        arr[..., i] = core[i] + (edge[i] - core[i]) * np.clip(r, 0, 1) ** power
    arr[..., 3] = np.clip(1 - r, 0, 1) ** power * 255
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")


def gen_particles():
    # soft glow / fire
    size = 128
    arr = np.zeros((size, size, 4), dtype=np.float32)
    yy, xx = np.mgrid[0:size, 0:size]
    r = np.sqrt((xx - size / 2) ** 2 + (yy - size / 2) ** 2) / (size / 2)
    a = np.clip(1 - r, 0, 1) ** 1.7
    arr[..., 0] = 255
    arr[..., 1] = 238 - 40 * np.clip(r, 0, 1)
    arr[..., 2] = 204 - 140 * np.clip(r, 0, 1)
    arr[..., 3] = a * 255
    save(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA"), "glow.png")

    # fire: noisy additive blob
    n = seamless_noise(size, size, 8, 1201)
    a = np.clip((1 - r) * 1.55 + (n - 0.5) * 0.7, 0, 1) ** 1.3
    arr[..., 0] = 255
    arr[..., 1] = np.clip(110 + 145 * a, 0, 255)
    arr[..., 2] = np.clip(24 + 150 * a ** 2, 0, 255)
    arr[..., 3] = a * 255
    save(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA"), "fire.png")

    # smoke: puffy white noise, tinted in engine
    size = 160
    yy, xx = np.mgrid[0:size, 0:size]
    r = np.sqrt((xx - size / 2) ** 2 + (yy - size / 2) ** 2) / (size / 2)
    n1 = seamless_noise(size, size, 5, 1231)
    n2 = seamless_noise(size, size, 11, 1241)
    a = np.clip((1 - r * 1.03) * 1.5 + (n1 - 0.5) * 0.95 + (n2 - 0.5) * 0.35, 0, 1)
    a = np.clip((a - 0.08) * 1.25, 0, 1)
    arr = np.zeros((size, size, 4), dtype=np.float32)
    shade = 205 + (n1 - 0.5) * 80
    arr[..., 0] = shade
    arr[..., 1] = shade
    arr[..., 2] = shade
    arr[..., 3] = a * 255
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA").filter(ImageFilter.GaussianBlur(1.1))
    save(img, "smoke.png")

    # spark streak
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    for i in range(20, 0, -1):
        a = int(255 * (1 - i / 20))
        d.line([(size / 2, size / 2 - i * 1.3), (size / 2, size / 2 + i * 1.3)], fill=(255, 234, 170, a), width=max(1, i // 4))
    d.ellipse([26, 26, 38, 38], fill=(255, 255, 240, 255))
    save(img.filter(ImageFilter.GaussianBlur(1.2)), "spark.png")

    # shockwave ring billboard
    size = 256
    yy, xx = np.mgrid[0:size, 0:size]
    r = np.sqrt((xx - size / 2) ** 2 + (yy - size / 2) ** 2) / (size / 2)
    a = np.clip(1 - np.abs(r - 0.82) / 0.09, 0, 1) ** 1.5
    arr = np.zeros((size, size, 4), dtype=np.float32)
    arr[..., 0] = 255
    arr[..., 1] = 244
    arr[..., 2] = 220
    arr[..., 3] = a * 255
    save(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA"), "ring.png")

    # muzzle flash: star burst
    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    cx = cy = size // 2
    rng = random.Random(1311)
    for i in range(16):
        ang = i / 16 * math.tau + rng.uniform(-0.1, 0.1)
        length = rng.uniform(70, 126)
        width = rng.uniform(8, 20)
        pts = [(cx + math.cos(ang) * 12, cy + math.sin(ang) * 12),
               (cx + math.cos(ang + 0.22) * length * 0.55, cy + math.sin(ang + 0.22) * length * 0.55),
               (cx + math.cos(ang) * length, cy + math.sin(ang) * length),
               (cx + math.cos(ang - 0.22) * length * 0.55, cy + math.sin(ang - 0.22) * length * 0.55)]
        d.polygon(pts, fill=(255, rng.randint(196, 235), rng.randint(86, 142), 220))
    for rad in range(60, 4, -4):
        a = int(255 * (1 - rad / 60))
        d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=(255, 255, 236, min(255, a + 90)))
    save(img.filter(ImageFilter.GaussianBlur(1.5)), "muzzle.png")

    # leaf sprite
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    d.polygon([(32, 4), (52, 18), (58, 40), (36, 60), (10, 42), (8, 20)], fill=(102, 186, 62, 255))
    d.polygon([(32, 5), (45, 22), (36, 58), (25, 26)], fill=(154, 218, 88, 235))
    d.line([(33, 8), (32, 58)], fill=(43, 108, 38, 220), width=2)
    d.line([(32, 30), (48, 22)], fill=(43, 108, 38, 170), width=1)
    d.line([(32, 38), (16, 30)], fill=(43, 108, 38, 170), width=1)
    save(img, "leaf.png")

    # petals
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    d.ellipse([14, 8, 50, 56], fill=(255, 156, 182, 255))
    d.ellipse([22, 14, 42, 46], fill=(255, 214, 226, 230))
    d.line([(32, 14), (32, 50)], fill=(242, 104, 140, 190), width=2)
    save(img, "petal.png")

    # water droplet
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    d.ellipse([18, 14, 46, 52], fill=(166, 230, 255, 235), outline=(236, 252, 255, 255), width=2)
    d.ellipse([24, 22, 34, 34], fill=(255, 255, 255, 235))
    save(img.filter(ImageFilter.GaussianBlur(0.6)), "water.png")

    # fire ember / tiny dot
    save(radial_image(32, (255, 240, 190), (255, 120, 20), power=1.4), "ember.png")


def gen_cloud():
    w, h = 512, 256
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(1411)
    # layered soft ellipses
    for i in range(28):
        cx = rng.gauss(w * 0.5, w * 0.2)
        cy = h * 0.56 + rng.gauss(0, h * 0.10)
        rx = rng.uniform(34, 92)
        ry = rng.uniform(22, 52)
        a = rng.randint(70, 135)
        d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=(255, 255, 255, a))
    img = img.filter(ImageFilter.GaussianBlur(14))
    # mask out hard edges with a soft elliptical falloff
    arr = np.asarray(img).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w]
    rr = ((xx - w / 2) / (w * 0.49)) ** 2 + ((yy - h * 0.56) / (h * 0.38)) ** 2
    mask = np.clip(1 - rr, 0, 1) ** 0.7
    arr[..., 3] *= mask
    save(Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA"), "cloud.png")


def gen_decals():
    # scorch splat decal
    size = 256
    yy, xx = np.mgrid[0:size, 0:size]
    r = np.sqrt((xx - size / 2) ** 2 + (yy - size / 2) ** 2) / (size / 2)
    ang = np.arctan2(yy - size / 2, xx - size / 2)
    n = seamless_noise(size, size, 7, 1511)
    edge = 0.72 + 0.16 * np.sin(ang * 5 + 0.6) + 0.10 * np.sin(ang * 11 + 1.1) + (n - 0.5) * 0.35
    alpha = np.clip((edge - r) * 5.5, 0, 1) ** 1.2
    arr = np.zeros((size, size, 4), dtype=np.float32)
    arr[..., 0] = 20
    arr[..., 1] = 15
    arr[..., 2] = 11
    arr[..., 3] = alpha * 230
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA").filter(ImageFilter.GaussianBlur(1.2))
    save(img, "scorch.png")

    # cracks decal
    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(1521)
    cx = cy = size / 2
    for branch in range(11):
        ang = branch / 11 * math.tau + rng.uniform(-0.18, 0.18)
        x, y = cx + rng.uniform(0, 12) * math.cos(ang), cy + rng.uniform(0, 12) * math.sin(ang)
        length = rng.uniform(62, 116)
        pts = [(x, y)]
        for _ in range(int(length // 13)):
            ang += rng.uniform(-0.42, 0.42)
            x += math.cos(ang) * 13
            y += math.sin(ang) * 13
            pts.append((x, y))
            if rng.random() < 0.22:
                bx, by = x, y
                ba = ang + rng.choice([-1, 1]) * rng.uniform(0.5, 0.9)
                d.line([(bx, by), (bx + math.cos(ba) * rng.uniform(12, 28), by + math.sin(ba) * rng.uniform(12, 28))],
                       fill=(8, 7, 7, 195), width=rng.randint(1, 3))
        d.line(pts, fill=(6, 5, 5, 225), width=rng.randint(2, 5))
    # faint dust halo
    halo = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    hd.ellipse([62, 62, 194, 194], fill=(35, 28, 22, 38))
    img = Image.alpha_composite(halo.filter(ImageFilter.GaussianBlur(10)), img)
    save(img, "crack.png")


def gen_barrel():
    w = h = 512
    img = noise_rgb((186, 38, 34), w, h, 1601, strength=18, cells=8, octaves=4)
    d = ImageDraw.Draw(img, "RGBA")
    # black/yellow hazard band
    y0, y1 = 196, 280
    d.rectangle([0, y0, w, y1], fill=(28, 28, 28, 255))
    for i in range(-1, 10):
        x = i * 72
        d.polygon([(x, y1), (x + 38, y0), (x + 74, y0), (x + 36, y1)], fill=(250, 198, 44, 255))
    # metal rib rings
    for y in (24, 100, 332, 412, 488):
        d.rectangle([0, y, w, y + 14], fill=(118, 22, 22, 200))
        d.rectangle([0, y + 2, w, y + 6], fill=(255, 116, 90, 90))
    # scuffs & highlights
    rng = random.Random(87)
    for _ in range(28):
        x, y = rng.randrange(w), rng.randrange(h)
        d.line([(x, y), (x + rng.randint(10, 70), y + rng.randint(-6, 6))], fill=(255, 190, 160, rng.randint(18, 56)), width=1)
    for _ in range(12):
        x, y = rng.randrange(w), rng.randrange(h)
        d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=(60, 14, 12, 80))
    # top/bottom dark rims
    d.rectangle([0, 0, w, 16], fill=(54, 12, 12, 255))
    d.rectangle([0, h - 18, w, h], fill=(54, 12, 12, 255))
    # small warning triangle
    for cx in (128, 384):
        d.polygon([(cx, 116), (cx - 26, 160), (cx + 26, 160)], fill=(250, 204, 54, 255), outline=(24, 24, 24, 255))
        d.line([(cx, 128), (cx, 146)], fill=(24, 24, 24, 255), width=5)
        d.ellipse([cx - 3, 151, cx + 2, 156], fill=(24, 24, 24, 255))
    save(img, "barrel_red.png")

    # striped cafe awning
    w, h = 512, 128
    img = Image.new("RGB", (w, h), (247, 232, 204))
    d = ImageDraw.Draw(img, "RGBA")
    for i in range(0, w + 64, 64):
        d.rectangle([i, 0, i + 32, h], fill=(226, 104, 58, 255))
    d.rectangle([0, 0, w, 12], fill=(126, 58, 34, 190))
    d.rectangle([0, h - 18, w, h], fill=(126, 58, 34, 210))
    for i in range(0, w, 64):
        d.arc([i + 6, h - 18, i + 58, h + 22], 0, 180, fill=(126, 58, 34, 255), width=6)
    save(img, "awning_stripes.png")


def gen_backdrop_facade():
    w = h = 256
    img = noise_rgb((205, 216, 224), w, h, 1801, strength=10, cells=8, octaves=3)
    d = ImageDraw.Draw(img, "RGBA")
    rng = random.Random(1811)
    cols, rows = 8, 8
    for r in range(rows):
        for c in range(cols):
            x = 7 + c * 31
            y = 8 + r * 31
            ww, hh = 21, 19
            if rng.random() < 0.13:
                col = (252, 224, 150)
            else:
                col = rng.choice([(86, 118, 141), (102, 136, 158), (74, 104, 126), (118, 150, 170)])
            d.rectangle([x, y, x + ww, y + hh], fill=rgba(col, 255))
            d.rectangle([x, y, x + ww, y + hh], outline=(235, 241, 244, 220), width=2)
            d.line([(x + ww // 2, y), (x + ww // 2, y + hh)], fill=(230, 238, 243, 180), width=1)
            d.line([(x + 2, y + 3), (x + ww - 3, y + 3)], fill=(255, 255, 255, 70), width=1)
    # floor bands
    for r in range(rows + 1):
        y = 4 + r * 31
        d.rectangle([0, y, w, y + 3], fill=(170, 186, 197, 140))
    for c in range(cols + 1):
        x = 3 + c * 31
        d.rectangle([x, 0, x + 2, h], fill=(179, 194, 204, 120))
    save(img, "backdrop_facade.png")


def gen_gun_textures():
    # subtle brushed metal and olive stripes, used on the view-model
    img = noise_rgb((92, 100, 86), 256, 256, 1701, strength=12, cells=16, octaves=3)
    d = ImageDraw.Draw(img, "RGBA")
    for x in range(0, 256, 6):
        d.line([(0, x), (256, x + 12)], fill=(255, 255, 255, 10), width=1)
    for i in range(0, 256, 84):
        d.rectangle([0, i, 256, i + 10], fill=(36, 42, 34, 80))
    save(img, "gun_olive.png")

    img = noise_rgb((48, 52, 56), 256, 256, 1711, strength=10, cells=20, octaves=3)
    d = ImageDraw.Draw(img, "RGBA")
    for x in range(0, 256, 4):
        d.line([(x, 0), (x + 20, 256)], fill=(255, 255, 255, 8), width=1)
    save(img, "gun_metal.png")


def main():
    print("Generating textures ->", OUT)
    gen_grass()
    gen_sidewalk()
    gen_concrete()
    gen_roads()
    gen_roofs()
    facade_house("beige")
    facade_house("brick")
    facade_cafe()
    facade_store()
    facade_office()
    facade_tower()
    facade_apartment()
    facade_midrise()
    gen_signs()
    gen_particles()
    gen_cloud()
    gen_decals()
    gen_barrel()
    gen_backdrop_facade()
    gen_gun_textures()
    print("Done:", len(list(OUT.glob("*.png"))), "PNG textures")


if __name__ == "__main__":
    main()
