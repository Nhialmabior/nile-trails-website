from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageEnhance
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
IMAGE_DIR = ROOT / "assets" / "images"
OUTPUT = ROOT / "assets" / "video" / "nile-trails-montage.mp4"
WIDTH, HEIGHT = 1280, 720

# Use the destination-specific photographs only where their filenames identify
# the place. General gallery photographs remain unlabelled.
preferred = [
    "ngonghill.webp",
    "karura-forest.webp",
    "karura.webp",
    "lake-navisha.webp",
    "naivasha.webp",
    "naivash.webp",
    "l-naivasha.webp",
]
gallery = sorted(IMAGE_DIR.glob("gallery-*.webp"))
paths = []
for name in preferred:
    p = IMAGE_DIR / name
    if p.exists() and p not in paths:
        paths.append(p)
for p in gallery:
    if p not in paths:
        paths.append(p)

if len(paths) < 3:
    raise SystemExit("Not enough suitable photographs found in assets/images.")

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
font_brand = ImageFont.truetype(FONT_BOLD, 48)
font_head = ImageFont.truetype(FONT_BOLD, 38)
font_small = ImageFont.truetype(FONT_REG, 24)

def cover(im):
    im = im.convert("RGB")
    ratio = max(WIDTH / im.width, HEIGHT / im.height)
    nw, nh = int(im.width * ratio), int(im.height * ratio)
    im = im.resize((nw, nh), Image.Resampling.LANCZOS)
    left, top = (nw - WIDTH) // 2, (nh - HEIGHT) // 2
    return im.crop((left, top, left + WIDTH, top + HEIGHT))

def add_bottom_shade(im):
    shade = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    d = ImageDraw.Draw(shade)
    for y in range(HEIGHT - 210, HEIGHT):
        alpha = int(175 * ((y - (HEIGHT - 210)) / 210))
        d.line((0, y, WIDTH, y), fill=(5, 17, 30, alpha))
    return Image.alpha_composite(im.convert("RGBA"), shade)

def make_card(source, dest, index):
    im = cover(Image.open(source))
    im = ImageEnhance.Color(im).enhance(1.08)
    im = add_bottom_shade(im)
    d = ImageDraw.Draw(im)
    d.text((64, HEIGHT - 132), "NILE TRAILS CO.", font=font_head, fill="white",
           stroke_width=1, stroke_fill=(0, 0, 0, 100))
    d.text((66, HEIGHT - 76), "Outdoor experiences. Shared memories.",
           font=font_small, fill=(242, 244, 246))
    im.convert("RGB").save(dest, quality=94)

def make_title(dest, closing=False):
    im = Image.new("RGB", (WIDTH, HEIGHT), (9, 25, 43))
    d = ImageDraw.Draw(im)
    # restrained gold accent
    d.rectangle((72, 110, 82, 610), fill=(201, 163, 74))
    if not closing:
        d.text((125, 245), "NILE TRAILS CO.", font=font_brand, fill="white")
        d.text((128, 325), "FIND YOUR OUTDOOR", font=font_head, fill=(224, 190, 112))
        d.text((128, 375), "ADVENTURE.", font=font_head, fill=(224, 190, 112))
        d.text((130, 465), "Explore. Connect. Experience.", font=font_small, fill=(225, 231, 237))
    else:
        d.text((125, 270), "NILE TRAILS CO.", font=font_brand, fill="white")
        d.text((128, 355), "Your next adventure starts here.", font=font_small, fill=(225, 231, 237))
        d.text((128, 420), "Run with Sudos · outdoor club managed by Nile Trails Co.",
               font=ImageFont.truetype(FONT_REG, 18), fill=(224, 190, 112))
    im.save(dest, quality=94)

with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    cards = []
    title = tmp / "000-title.jpg"
    make_title(title)
    cards.append(title)
    for i, p in enumerate(paths, start=1):
        out = tmp / f"{i:03d}.jpg"
        make_card(p, out, i)
        cards.append(out)
    end = tmp / "999-end.jpg"
    make_title(end, closing=True)
    cards.append(end)

    # Build short, clean segments with gentle fades, then join them.
    segments = []
    for i, card in enumerate(cards):
        segment = tmp / f"segment-{i:03d}.mp4"
        subprocess.run([
            "ffmpeg", "-y", "-loop", "1", "-i", str(card),
            "-t", "2.8", "-vf",
            "scale=1280:720,format=yuv420p,fade=t=in:st=0:d=0.35,fade=t=out:st=2.45:d=0.35",
            "-r", "25", "-an", "-c:v", "libx264", "-preset", "medium",
            "-crf", "21", str(segment)
        ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        segments.append(segment)

    listing = tmp / "segments.txt"
    listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in segments))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(listing),
        "-c", "copy", "-movflags", "+faststart", str(OUTPUT)
    ], check=True)

print(f"Created {OUTPUT}")
