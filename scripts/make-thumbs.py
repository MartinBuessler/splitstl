"""Tool pictures for the hub, the menu cards and the home page: public/thumbs/<name>.webp, 800 x 600.
Museum edition: renders of scripts/render-tool-thumbs.mjs (real tool output on a #f4f3ef stage) cropped to their
subject; image -> 3D as an input -> result pair (the SMK photograph as a matted print, then the reconstruction), the lithophane with
its backlit view.
usage: python scripts/make-thumbs.py [names…]   (any Python with Pillow and numpy, e.g. gpu/.venv)"""
import sys
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

SRC, DST = "node_modules/.cache/thumb-renders", "public/thumbs"
W, H = 800, 600
BG = (244, 243, 239)  # stage colour of the renders
INK = (29, 63, 114)   # --accent


def load(path: str, inset: int = 8) -> Image.Image:
    """A stage screenshot without its 1 px rounded border."""
    im = Image.open(path).convert("RGB")
    return im.crop((inset, inset, im.width - inset, im.height - inset))


def subject_box(im: Image.Image, threshold: int = 14):
    a = np.asarray(im.convert("RGB")).astype(np.int16)
    diff = np.abs(a - np.array(BG, dtype=np.int16)).max(axis=2)
    ys, xs = np.nonzero(diff > threshold)
    if not len(xs):
        return (0, 0, im.width, im.height)
    return (xs.min(), ys.min(), xs.max(), ys.max())


def framed(im: Image.Image, pad: float = 0.1, threshold: int = 14, size=(W, H)) -> Image.Image:
    """Crop to the subject with a margin, at the size's aspect; outside the render, fill with the stage colour."""
    tw, th = size
    l, t, r, b = subject_box(im, threshold)
    p = int(pad * max(r - l, b - t))
    l, t, r, b = l - p, t - p, r + p, b + p
    w, h = r - l, b - t
    if w / h < tw / th:
        nw = int(h * tw / th); l -= (nw - w) // 2; r = l + nw
    else:
        nh = int(w * th / tw); t -= (nh - h) // 2; b = t + nh
    canvas = Image.new("RGB", (r - l, b - t), BG)
    canvas.paste(im, (-l, -t))
    return canvas.resize((tw, th), Image.LANCZOS)


def print_card(img: Image.Image, height: int, mat: int = 10) -> Image.Image:
    """The input as a matted print: white mat, hairline edge, soft shadow (RGBA, with room for the shadow)."""
    img = img.convert("RGB")
    w = int(img.width * height / img.height)
    img = img.resize((w, height), Image.LANCZOS)
    fw, fh = w + 2 * mat, height + 2 * mat
    m = 24
    out = Image.new("RGBA", (fw + 2 * m, fh + 2 * m), (0, 0, 0, 0))
    shadow = Image.new("L", out.size, 0)
    ImageDraw.Draw(shadow).rectangle((m + 4, m + 10, m + fw + 4, m + fh + 10), fill=60)
    shadow = shadow.filter(ImageFilter.GaussianBlur(11))
    out.paste((40, 36, 30, 255), (0, 0), shadow)
    frame = Image.new("RGBA", (fw, fh), (255, 255, 255, 255))
    ImageDraw.Draw(frame).rectangle((0, 0, fw - 1, fh - 1), outline=(214, 210, 200, 255))
    frame.paste(img, (mat, mat))
    out.paste(frame, (m, m), frame)
    return out


def arrow(d: ImageDraw.ImageDraw, x0: int, x1: int, y: int):
    d.line((x0, y, x1, y), fill=INK, width=3)
    d.polygon([(x1 + 12, y), (x1 - 2, y - 8), (x1 - 2, y + 8)], fill=INK)


def pair(src: str, result: str, card_h: int = 400) -> Image.Image:
    """Input on the left as a print, the 3D result on the right, a thin ink arrow between."""
    canvas = Image.new("RGB", (W, H), BG)
    c = print_card(Image.open(src), card_h)
    cx = 22
    canvas.paste(c, (cx, (H - c.height) // 2 + 4), c)
    left = cx + c.width - 10
    rw = W - left - 40
    res = framed(load(result), 0.1, size=(rw, H))
    canvas.paste(res, (left + 40, 0))
    arrow(ImageDraw.Draw(canvas), left - 4, left + 30, H // 2)
    return canvas


def lithophane() -> Image.Image:
    """The curved panel as the tool shows it, and the tool's backlit view as a small print."""
    canvas = framed(load(f"{SRC}/lithophane.png"), 0.08)
    try:
        lit = Image.open(f"{SRC}/lithophane-light.png").convert("RGB")
        lit = lit.crop((16, 46, lit.width - 16, lit.height - 16))  # inside the black frame, below the "Backlit" label
    except FileNotFoundError:
        return canvas
    c = print_card(lit, 250, 8)
    canvas.paste(c, (W - c.width - 6, H - c.height - 4), c)
    return canvas


JOBS = {
    **{n: lambda n=n: framed(load(f"{SRC}/{n}.png"), 0.1) for n in ("gridfinity", "logo", "parts", "quote", "viewer", "text", "tolerance", "gift", "relief", "openscad")},
    "hollow": lambda: framed(load(f"{SRC}/hollow.png"), 0.08),
    "split": lambda: framed(load(f"{SRC}/split.png"), 0.06, 60),
    "natural": lambda: framed(load(f"{SRC}/natural.png"), 0.06, 60),
    "lithophane": lithophane,
    "image3d": lambda: pair("public/museum/recon-photo.webp", f"{SRC}/image3d-result.png"),
    "scan": lambda: pair("public/showcase/scan-buddha.webp", f"{SRC}/scan-result.png", 330),
    "text3d": lambda: framed(load(f"{SRC}/text3d-result.png"), 0.1),
    "texture": lambda: framed(load(f"{SRC}/texture.png"), 0.08),
    "qrcode": lambda: framed(load(f"{SRC}/qrcode.png"), 0.1),
    "gcode": lambda: framed(load(f"{SRC}/gcode.png"), 0.08),
}

names = sys.argv[1:]
for name, make in JOBS.items():
    if names and name not in names:
        continue
    try:
        img = make()
    except FileNotFoundError as e:
        print("skip", name, e)
        continue
    img.save(f"{DST}/{name}.webp", "WEBP", quality=82, method=6)
    print(name, img.size)
