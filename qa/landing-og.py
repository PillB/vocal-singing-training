#!/usr/bin/env python3
"""Draw the preview image a shared link to the voice-type pages shows (voz/og.png, voice/og.png).

WhatsApp, Facebook, Telegram, X and LinkedIn read og:image from the page and draw it beside the title; none of
them runs the page's scripts, so the picture has to exist as a file. 1200 x 630 is the size all of them crop to
without cutting (Facebook's documented size; X's summary_large_image is 2:1 and centres it). The words on it
are the page's own h1 and its 4-minute claim, which tests/node/voice-landing.test.mjs holds to the finder's copy.

Run from the repository root:  python3 qa/landing-og.py
Needs Pillow and the Inter font (fonts-inter on Debian/Ubuntu). The output is committed; CI does not redraw it.
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
BG = (12, 17, 24)  # --bg
CARD = (26, 36, 51)  # --bg-card
TEXT = (245, 248, 253)  # --text
MUTED = (197, 210, 228)  # --text-muted
ACCENT = (110, 180, 232)  # --accent
ACCENT2 = (155, 143, 245)  # --accent-2

FONT_DIR = "/usr/share/fonts/opentype/inter"

PAGES = {
    "voz": {
        "title": "¿Qué tipo de voz tienes?",
        "sub": "Descúbrelo en 4 minutos cantando con tu micrófono.",
        "types": "soprano · mezzosoprano · contralto · tenor · barítono · bajo",
        "brand": "Estudio Vocal · gratis, sin cuenta",
    },
    "voice": {
        "title": "What's your voice type?",
        "sub": "Find out in 4 minutes by singing into your mic.",
        "types": "soprano · mezzo-soprano · contralto · tenor · baritone · bass",
        "brand": "Vocal Studio · free, no account",
    },
}


def font(name, size):
    path = os.path.join(FONT_DIR, name)
    if not os.path.exists(path):
        sys.exit(f"landing-og: font missing: {path} (install fonts-inter)")
    return ImageFont.truetype(path, size)


def keyboard(draw, x0, y0, width, height, lit):
    """Two octaves of white keys with the comfortable band (lit, white-key indexes) filled."""
    keys = 15
    kw = width / keys
    for i in range(keys):
        x = x0 + i * kw
        fill = ACCENT if lit[0] <= i <= lit[1] else (232, 238, 246)
        draw.rounded_rectangle([x + 2, y0, x + kw - 2, y0 + height], radius=6, fill=fill)
    # black keys after white keys 0,1,3,4,5 of each octave
    for octave in range(2):
        for j in (0, 1, 3, 4, 5):
            i = octave * 7 + j
            x = x0 + (i + 1) * kw - kw * 0.3
            draw.rounded_rectangle([x, y0, x + kw * 0.6, y0 + height * 0.6], radius=4, fill=(20, 26, 36))


def draw_page(key, words):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # a soft band of the two accents across the top
    for x in range(W):
        t = x / (W - 1)
        c = tuple(int(ACCENT[k] * (1 - t) + ACCENT2[k] * t) for k in range(3))
        d.line([(x, 0), (x, 10)], fill=c)
    d.rounded_rectangle([60, 60, W - 60, H - 60], radius=28, fill=CARD)
    d.text((110, 110), words["title"], font=font("Inter-Bold.otf", 68), fill=TEXT)
    d.text((110, 208), words["sub"], font=font("Inter-Medium.otf", 36), fill=MUTED)
    keyboard(d, 110, 290, 980, 150, (3, 10))
    d.text((110, 470), words["types"], font=font("Inter-SemiBold.otf", 30), fill=ACCENT)
    d.text((110, 515), words["brand"], font=font("Inter-Medium.otf", 26), fill=MUTED)
    out = os.path.join(key, "og.png")
    img.save(out, optimize=True)
    print(f"landing-og: wrote {out} ({os.path.getsize(out)} bytes)")


def main():
    if not os.path.exists("index.html"):
        sys.exit("landing-og: run from the repository root")
    for key, words in PAGES.items():
        os.makedirs(key, exist_ok=True)
        draw_page(key, words)


if __name__ == "__main__":
    main()
