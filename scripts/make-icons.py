from PIL import Image, ImageDraw
import math
def icon(size, pad):
    s = size * 4
    im = Image.new('RGB', (s, s), (20, 20, 22))
    d = ImageDraw.Draw(im)
    inner = s * pad
    box = (inner, inner, s - inner, s - inner)
    w = int(s * 0.11)
    d.arc(box, 40, 320, fill=(207, 51, 71), width=w)
    r = (s - 2 * inner) / 2
    cx = cy = s / 2
    for a in (40, 320):
        x = cx + (r - w / 2) * math.cos(math.radians(a)); y = cy + (r - w / 2) * math.sin(math.radians(a))
        d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), fill=(207, 51, 71))
    d.ellipse((cx - s * 0.06, cy - s * 0.06, cx + s * 0.06, cy + s * 0.06), fill=(255, 122, 134))
    return im.resize((size, size), Image.LANCZOS)
icon(192, 0.2).save('public/icons/icon-192.png')
icon(512, 0.2).save('public/icons/icon-512.png')
icon(512, 0.3).save('public/icons/maskable-512.png')
icon(64, 0.18).save('app/icon.png')
