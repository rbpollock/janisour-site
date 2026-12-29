#!/usr/bin/env python3
"""Generate Open Graph / social share images for the Janisour gallery.

  data/og/<uid>.jpg   1200x630 card per work: blurred artwork backdrop, sharp
                      artwork, title + collection/platform caption.
  og.jpg              1200x630 default site card (collage + wordmark).

Run after scripts/catalog.py adds works:  python3 scripts/og_images.py [--force]
"""
import colorsys
import json
import os
import sys
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(BASE, "data", "catalog.json")
OUT_DIR = os.path.join(BASE, "data", "og")
W, H = 1200, 630

FONT_BOLD = "/usr/share/fonts/truetype/lato/Lato-Bold.ttf"
FONT_BLACK = "/usr/share/fonts/truetype/lato/Lato-Black.ttf"
FONT_REG = "/usr/share/fonts/truetype/lato/Lato-Regular.ttf"
FONT_LIGHT = "/usr/share/fonts/truetype/lato/Lato-Light.ttf"
FONT_SEMI = "/usr/share/fonts/truetype/lato/Lato-Semibold.ttf"
for p in (FONT_BOLD, FONT_BLACK, FONT_REG, FONT_LIGHT, FONT_SEMI):
    if not os.path.exists(p):
        raise SystemExit("Missing font: %s (install fonts-lato)" % p)


def font(path, size):
    return ImageFont.truetype(path, size)


def cover(img, w, h):
    sw, sh = img.size
    scale = max(w / sw, h / sh)
    nw, nh = max(1, int(round(sw * scale))), max(1, int(round(sh * scale)))
    im = img.resize((nw, nh), Image.LANCZOS)
    x = (nw - w) // 2
    y = (nh - h) // 2
    return im.crop((x, y, x + w, y + h))


def contain(img, max_w, max_h):
    sw, sh = img.size
    scale = min(max_w / sw, max_h / sh)
    return img.resize((max(1, int(round(sw * scale))), max(1, int(round(sh * scale)))), Image.LANCZOS)


def ellipsize(draw, text, fnt, max_w):
    text = " ".join(str(text or "").split())
    if draw.textlength(text, font=fnt) <= max_w:
        return text
    while text and draw.textlength(text + "…", font=fnt) > max_w:
        text = text[:-1]
    return (text.rstrip() + "…") if text else ""


def brighten_text_on_dark(img):
    return img


def work_card(item, src_path, out_path):
    src = Image.open(src_path).convert("RGB")
    # backdrop: cover + blur + darken
    bg = cover(src, W, H).filter(ImageFilter.GaussianBlur(26))
    bg = ImageEnhance.Brightness(bg).enhance(0.40)
    bg = ImageEnhance.Color(bg).enhance(0.75)
    # bottom scrim
    scrim = Image.new("L", (1, H), 0)
    for y in range(H):
        if y > H - 190:
            scrim.putpixel((0, y), int(225 * ((y - (H - 190)) / 190.0) ** 1.2))
    dark = Image.new("RGB", (W, H), (0, 0, 0))
    bg.paste(dark, (0, 0), scrim.resize((W, H)))
    # sharp artwork, contained in the upper 470px
    fg = contain(src, 1040, 468)
    fx = (W - fg.width) // 2
    fy = 22 + (468 - fg.height) // 2
    # subtle shadow
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rectangle([fx - 10, fy - 10, fx + fg.width + 10, fy + fg.height + 14], fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(16))
    bg = Image.alpha_composite(bg.convert("RGBA"), shadow).convert("RGB")
    bg.paste(fg, (fx, fy))
    draw = ImageDraw.Draw(bg)
    title = ellipsize(draw, item.get("name") or "Untitled", font(FONT_BOLD, 38), 1000)
    draw.text((48, H - 100), title, font=font(FONT_BOLD, 38), fill=(244, 244, 244))
    platform = "objkt.com" if item.get("platform") == "objkt" else "transient.xyz"
    sub = "%s · %s" % (item.get("collection") or "Works", platform)
    draw.text((48, H - 48), sub, font=font(FONT_REG, 20), fill=(225, 225, 225))
    brand = "JANISOUR.COM"
    bf = font(FONT_SEMI, 16)
    bw = draw.textlength(brand, font=bf)
    draw.text((W - 48 - bw, H - 46), brand, font=bf, fill=(225, 225, 225))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bg.save(out_path, "JPEG", quality=82, optimize=True, progressive=True, subsampling=1)


def color_stats(path):
    im = Image.open(path).convert("RGB").resize((48, 48))
    px = list(im.getdata())
    r = sum(p[0] for p in px) / len(px) / 255.0
    g = sum(p[1] for p in px) / len(px) / 255.0
    b = sum(p[2] for p in px) / len(px) / 255.0
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    return h, s, v


def default_card(catalog):
    items = catalog.get("items") or []
    cands = []
    for it in items:
        img = it.get("image") or {}
        rel = img.get("detail") or img.get("thumb")
        if not rel:
            continue
        p = os.path.join(BASE, rel)
        if not os.path.isfile(p):
            continue
        w, h = img.get("width") or 0, img.get("height") or 0
        if not w or not h or h < w * 1.02:
            continue  # prefer portrait works for the three tiles
        try:
            hue, sat, val = color_stats(p)
        except Exception:
            continue
        if val < 0.12:
            continue
        cands.append((sat * (0.5 + val), hue, p, it))
    cands.sort(key=lambda c: c[0], reverse=True)
    picked = []
    for score, hue, p, it in cands:
        if all(abs(((hue - ph + 0.5) % 1.0) - 0.5) > 0.11 for _, ph, _, _ in picked) and all(p != q for _, _, q, _ in picked):
            picked.append((score, hue, p, it))
        if len(picked) >= 3:
            break
    while len(picked) < 3 and cands:
        picked.append(cands.pop(0))

    canvas = Image.new("RGB", (W, H), (14, 14, 14))
    tile_w = 238
    gap = 3
    x = 0
    for _, _, p, _ in picked[:3]:
        im = Image.open(p).convert("RGB")
        canvas.paste(cover(im, tile_w, H), (x, 0))
        x += tile_w + gap
    # right panel
    draw = ImageDraw.Draw(canvas)
    left = x + 34
    max_w = W - left - 42
    draw.text((left, 74), "J A N I S O U R 3 3", font=font(FONT_SEMI, 15), fill=(190, 190, 190))
    draw.text((left - 4, 152), "Janis", font=font(FONT_BLACK, 110), fill=(244, 244, 244))
    draw.text((left, 300), "photographs", font=font(FONT_LIGHT, 38), fill=(225, 225, 225))
    draw.line([left, 396, W - 42, 396], fill=(70, 70, 70), width=1)
    works = (catalog.get("meta") or {}).get("totals", {}).get("works") or len(items)
    draw.text((left, 424), "%s works · objkt.com + transient.xyz" % works, font=font(FONT_REG, 19), fill=(190, 190, 190))
    draw.text((left, 470), "The complete photographic collection", font=font(FONT_REG, 19), fill=(150, 150, 150))
    draw.text((left, H - 78), "janisour.com", font=font(FONT_BOLD, 22), fill=(244, 244, 244))
    out = os.path.join(BASE, "og.jpg")
    canvas.save(out, "JPEG", quality=88, optimize=True, progressive=True, subsampling=1)
    return out, [it.get("uid") for _, _, _, it in picked[:3]]


def main():
    force = "--force" in sys.argv
    catalog = json.load(open(CATALOG))
    items = catalog.get("items") or []
    os.makedirs(OUT_DIR, exist_ok=True)
    made, skipped, failed, total_bytes = 0, 0, 0, 0
    for it in items:
        uid = it.get("uid")
        if not uid:
            continue
        img = it.get("image") or {}
        rel = img.get("detail") or img.get("thumb")
        out = os.path.join(OUT_DIR, uid + ".jpg")
        if os.path.isfile(out) and not force:
            skipped += 1
            total_bytes += os.path.getsize(out)
            continue
        if not rel or not os.path.isfile(os.path.join(BASE, rel)):
            failed += 1
            continue
        try:
            work_card(it, os.path.join(BASE, rel), out)
            made += 1
            total_bytes += os.path.getsize(out)
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print("FAIL", uid, str(exc)[:120])
    out, picks = default_card(catalog)
    print("work cards: %d made, %d skipped, %d failed; %.1f MB total" % (made, skipped, failed, total_bytes / 1e6))
    print("default card:", out, os.path.getsize(out), "bytes; collage works:", picks)


if __name__ == "__main__":
    main()
