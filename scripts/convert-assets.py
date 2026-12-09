"""Converts GGG's sprite sheets in raw/assets to compact WebP files in src/games/poe1/assets.
Usage: python3 scripts/convert-assets.py   (needs Pillow)"""
import os
from PIL import Image

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = os.path.join(root, 'raw', 'assets')
dst = os.path.join(root, 'src', 'games', 'poe1', 'assets')
os.makedirs(dst, exist_ok=True)
for name in sorted(os.listdir(src)):
    base, ext = os.path.splitext(name)
    out = os.path.join(dst, base + '.webp')
    if ext == '.webp':  # already compact: copy as is
        with open(os.path.join(src, name), 'rb') as f, open(out, 'wb') as g:
            g.write(f.read())
        continue
    im = Image.open(os.path.join(src, name))
    if im.mode not in ('RGB', 'RGBA'):
        im = im.convert('RGBA')
    im.save(out, 'WEBP', quality=88, method=6)
    print(f'{name}: {os.path.getsize(os.path.join(src, name)) // 1024} KB -> {os.path.getsize(out) // 1024} KB')
