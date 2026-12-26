"""Builds the Android launcher icons from ../apex-velo-icon.png (run once after changing the artwork:
python3 scripts/make-icons.py). The artwork is transparent and dark, so it stands in front of the sun; the launch screen shows the same foreground (values/styles.xml). The monochrome layer is the artwork's
outline, which Android 13+ tints for themed icons."""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res')
# The dawn sky and the sun, the same as drawable/ic_launcher_sky.xml: (share of the height, colour) and the sun's top and bottom.
SKY = [(.13, (0x1B, 0x1F, 0x48)), (.47, (0x7A, 0x3F, 0x73)), (.72, (0xE8, 0x74, 0x5F)), (.89, (0xFF, 0xC0, 0x8A))]
SUN = [(.222, (0xFF, 0xF8, 0xE6)), (.778, (0xFF, 0xC4, 0x7E))]
art = Image.open(os.path.join(HERE, '..', '..', 'apex-velo-icon.png')).convert('RGBA')
art = art.crop(art.getbbox())

def shade(stops, t):
    for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
        if t <= t1:
            k = max(0.0, (t - t0) / (t1 - t0))
            return tuple(round(a + (b - a) * k) for a, b in zip(c0, c1)) + (255,)
    return stops[-1][1] + (255,)

def sky(size):
    """The background of a square icon: four times as large, then scaled down for smooth edges. The older icons show
    all of it, an adaptive one only its middle 72 of 108, so the sun is drawn larger here."""
    n = 768
    img = Image.new('RGBA', (n, n)); d = ImageDraw.Draw(img)
    for y in range(n): d.line((0, y, n, y), fill=shade(SKY, 1 / 6 + y / n * 2 / 3))
    halo = Image.new('RGBA', (n, n), (0, 0, 0, 0)); r = n * .51
    ImageDraw.Draw(halo).ellipse((n / 2 - r, n / 2 - r, n / 2 + r, n / 2 + r), fill=(255, 241, 214, 46))
    img.alpha_composite(halo)
    disc = Image.new('RGBA', (n, n)); d = ImageDraw.Draw(disc)
    for y in range(n): d.line((0, y, n, y), fill=shade(SUN, 1 / 6 + y / n * 2 / 3))
    mask = Image.new('L', (n, n), 0); r = n * .417
    ImageDraw.Draw(mask).ellipse((n / 2 - r, n / 2 - r, n / 2 + r, n / 2 + r), fill=255)
    img.paste(disc, (0, 0), mask)
    return img.resize(size, Image.LANCZOS)

def place(size, scale, bg=False, mask=None):
    canvas = sky(size) if bg else Image.new('RGBA', size, (0, 0, 0, 0))
    side = int(min(size) * scale)
    a = art.copy(); a.thumbnail((side, side), Image.LANCZOS)
    canvas.alpha_composite(a, ((size[0] - a.width) // 2, (size[1] - a.height) // 2))
    if mask == 'circle':
        m = Image.new('L', size, 0); ImageDraw.Draw(m).ellipse((0, 0, size[0] - 1, size[1] - 1), fill=255)
        out = Image.new('RGBA', size, (0, 0, 0, 0)); out.paste(canvas, (0, 0), m); return out
    return canvas

for density, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    d = os.path.join(RES, f'mipmap-{density}')
    place((px, px), 0.84, True).save(os.path.join(d, 'ic_launcher.png'))
    place((px, px), 0.78, True, 'circle').save(os.path.join(d, 'ic_launcher_round.png'))
    fg = px * 108 // 48  # adaptive foreground is 108dp; keep the art inside the 66dp safe zone
    place((fg, fg), 0.6).save(os.path.join(d, 'ic_launcher_foreground.png'))
    mono = Image.new('RGBA', (fg, fg), (255, 255, 255, 0)); mono.putalpha(place((fg, fg), 0.6).getchannel('A'))
    mono.save(os.path.join(d, 'ic_launcher_monochrome.png'))

print('icons written')
