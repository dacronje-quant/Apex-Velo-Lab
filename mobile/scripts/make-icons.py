"""Builds the Android launcher icons from ../apex-velo-icon.png (run once after changing the artwork:
python3 scripts/make-icons.py). The artwork is transparent and dark, so it sits on a teal glow that lifts it off the
background; the launch screen shows the same foreground (values/styles.xml). The monochrome layer is the artwork's
outline, which Android 13+ tints for themed icons."""
import os
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res')
GLOW, EDGE = (31, 92, 99), (12, 14, 16)  # centre and rim; the same colours as drawable/ic_launcher_glow.xml
art = Image.open(os.path.join(HERE, '..', '..', 'apex-velo-icon.png')).convert('RGBA')
art = art.crop(art.getbbox())

def glow(size):
    """The radial background, drawn small and scaled up."""
    n = 96
    img = Image.new('RGBA', (n, n))
    for y in range(n):
        for x in range(n):
            t = min(1.0, (((x - n / 2) ** 2 + (y - n / 2) ** 2) ** 0.5) / (n * 0.62))
            img.putpixel((x, y), tuple(round(g + (e - g) * t) for g, e in zip(GLOW, EDGE)) + (255,))
    return img.resize(size, Image.LANCZOS)

def place(size, scale, bg=False, mask=None):
    canvas = glow(size) if bg else Image.new('RGBA', size, (0, 0, 0, 0))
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
