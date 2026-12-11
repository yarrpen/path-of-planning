# Packs ascendancy art frames (JSON list on stdin: key, file, x, y, w, h) at
# half size into one webp sheet (argv[1]); prints {w, h, coords} as JSON.
# Coordinates are in the packed sheet; the planner sizes the art to the bubble.
import json, sys
from PIL import Image
frames = json.load(sys.stdin)
S = 750
cols = 6
rows = (len(frames) + cols - 1) // cols
sheet = Image.new('RGBA', (cols * S, rows * S), (0, 0, 0, 0))
open_files = {}
coords = {}
for k, f in enumerate(frames):
    im = open_files.get(f['file']) or open_files.setdefault(f['file'], Image.open(f['file']).convert('RGBA'))
    part = im.crop((f['x'], f['y'], f['x'] + f['w'], f['y'] + f['h'])).resize((S, S), Image.LANCZOS)
    x, y = (k % cols) * S, (k // cols) * S
    sheet.paste(part, (x, y))
    coords[f['key']] = [x, y, S, S]
sheet.save(sys.argv[1], 'WEBP', quality=80, method=6)
print(json.dumps({'w': sheet.width, 'h': sheet.height, 'coords': coords}))
