# Packs sprite frames (JSON list on stdin: key, file, x, y, w, h and the size
# to draw them at, ow, oh) into one webp sheet (argv[1]), in rows; prints
# {w, h, coords} as JSON, coords[key] = [x, y, w, h] in the packed sheet.
import json, sys
from PIL import Image
frames = json.load(sys.stdin)
W = 1024
x = y = row = 0
placed = []
for f in sorted(frames, key=lambda f: -f['oh']):
    if x + f['ow'] > W:
        x, y, row = 0, y + row, 0
    placed.append((f, x, y))
    x += f['ow']
    row = max(row, f['oh'])
sheet = Image.new('RGBA', (W, y + row), (0, 0, 0, 0))
open_files = {}
coords = {}
for f, px, py in placed:
    im = open_files.get(f['file']) or open_files.setdefault(f['file'], Image.open(f['file']).convert('RGBA'))
    part = im.crop((f['x'], f['y'], f['x'] + f['w'], f['y'] + f['h']))
    if (f['w'], f['h']) != (f['ow'], f['oh']):
        part = part.resize((f['ow'], f['oh']), Image.LANCZOS)
    sheet.paste(part, (px, py))
    coords[f['key']] = [px, py, f['ow'], f['oh']]
sheet.save(sys.argv[1], 'WEBP', quality=90, method=6)
print(json.dumps({'w': sheet.width, 'h': sheet.height, 'coords': coords}))
