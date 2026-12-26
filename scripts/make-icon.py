# -*- coding: utf-8 -*-
"""Aurora Player 原创图标：极光棱镜 + 播放核心（纯 Pillow 绘制，2048 超采样）。"""
import os, math, struct, sys
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)
S = 2048
PAD = 132
R = 380  # corner radius at 2048


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


def vgrad(size, top, bottom):
    w, h = size
    img = Image.new("RGB", (1, h))
    px = img.load()
    for y in range(h):
        px[0, y] = lerp(top, bottom, y / max(1, h - 1))
    return img.resize((w, h))


def radial_glow(size, center, radius, color, strength=255):
    w, h = size
    layer = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(layer)
    cx, cy = center
    steps = 48
    for i in range(steps, 0, -1):
        t = i / steps
        r = radius * t
        a = int(strength * (1 - t) ** 2.2)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=max(0, a))
    solid = Image.new("RGBA", (w, h), color + (0,))
    solid.putalpha(layer.filter(ImageFilter.GaussianBlur(38)))
    return solid


def rounded_mask(size, pad, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([pad, pad, size[0] - pad, size[1] - pad], radius=radius, fill=255)
    return m


def make_base():
    # 深邃石墨蓝渐变底
    bg = vgrad((S, S), (8, 15, 28), (13, 30, 54)).convert("RGBA")
    # 极光光晕：左下青、右上紫
    bg = Image.alpha_composite(bg, radial_glow((S, S), (S * 0.22, S * 0.84), S * 0.62, (34, 211, 238), 190))
    bg = Image.alpha_composite(bg, radial_glow((S, S), (S * 0.82, S * 0.16), S * 0.58, (124, 58, 237), 170))
    # 细网格（科技感坐标底纹）
    grid = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    step = 118
    for i in range(step, S, step):
        a = 16 if i % (step * 2) else 26
        gd.line([(0, i), (S, i)], fill=(120, 190, 255, a), width=2)
        gd.line([(i, 0), (i, S)], fill=(120, 190, 255, a), width=2)
    bg = Image.alpha_composite(bg, grid)
    return bg


def make_icon():
    base = make_base()

    # 玻璃质感内描边 + 外圈极光弧
    deco = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(deco)
    cx = cy = S // 2

    # 外层 HUD 环（缺口弧段）
    for start, end, col, wd in [
        (196, 326, (34, 211, 238, 205), 18),
        (338, 352, (34, 211, 238, 120), 18),
        (18, 132, (139, 92, 246, 200), 18),
        (146, 160, (139, 92, 246, 120), 18),
    ]:
        r = 812
        d.arc([cx - r, cy - r, cx + r, cy + r], start=start, end=end, fill=col, width=wd)

    # 主极光弧：由青到紫的渐变弧（逐段绘制）
    r = 706
    steps = 150
    a0, a1 = 208, 332
    for i in range(steps):
        t0 = i / steps
        t1 = (i + 1.6) / steps
        ang0 = a0 + (a1 - a0) * t0
        ang1 = a0 + (a1 - a0) * min(1, t1)
        col = lerp((34, 211, 238), (168, 85, 247), t0)
        d.arc([cx - r, cy - r, cx + r, cy + r], start=ang0, end=ang1, fill=col + (235,), width=34)

    # 第二层细弧（下方紫）
    r2 = 706
    for i in range(60):
        t0 = i / 60
        ang0 = 30 + 96 * t0
        ang1 = 30 + 96 * min(1, t0 + 0.03)
        col = lerp((99, 102, 241), (34, 211, 238), t0 * 0.4)
        d.arc([cx - r2, cy - r2, cx + r2, cy + r2], start=ang0, end=ang1, fill=col + (110,), width=12)

    # 刻度点
    for k in range(24):
        ang = math.radians(k * 15 + 7.5)
        rr = 760
        x = cx + rr * math.cos(ang)
        y = cy + rr * math.sin(ang)
        big = k % 3 == 0
        d.ellipse([x - (6 if big else 4), y - (6 if big else 4), x + (6 if big else 4), y + (6 if big else 4)],
                  fill=(125, 211, 252, 150 if big else 70))
    deco = deco.filter(ImageFilter.GaussianBlur(1.2))

    # 中心玻璃圆盘
    disc = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    dd = ImageDraw.Draw(disc)
    rd = 520
    dd.ellipse([cx - rd, cy - rd, cx + rd, cy + rd], fill=(10, 22, 40, 214))
    dd.ellipse([cx - rd, cy - rd, cx + rd, cy + rd], outline=(96, 190, 240, 120), width=6)
    rd2 = 468
    dd.ellipse([cx - rd2, cy - rd2, cx + rd2, cy + rd2], outline=(34, 211, 238, 70), width=3)

    base = Image.alpha_composite(base, deco)
    base = Image.alpha_composite(base, disc)
    return base


def add_play(img):
    S2 = img.size[0]
    cx, cy = S2 // 2, S2 // 2
    # 播放三角形（圆角）略偏右使视觉居中
    ox = 44
    pts = [(cx - 168 + ox, cy - 258), (cx - 168 + ox, cy + 258), (cx + 268 + ox, cy)]
    mask = Image.new("L", (S2, S2), 0)
    md = ImageDraw.Draw(mask)
    md.polygon(pts, fill=255)
    md.line(pts + [pts[0]], fill=255, width=86, joint="curve")
    for p in pts:
        md.ellipse([p[0] - 43, p[1] - 43, p[0] + 43, p[1] + 43], fill=255)

    # 三角渐变：白青 → 青 → 紫
    grad = Image.new("RGBA", (S2, S2), (0, 0, 0, 0))
    gp = grad.load()
    for y in range(S2):
        for x in range(0, S2, 2):
            t = max(0.0, min(1.0, ((x - 700) / 620.0 + (y - 760) / 1500.0) * 0.62))
            if t < 0.45:
                col = lerp((236, 254, 255), (34, 211, 238), t / 0.45)
            else:
                col = lerp((34, 211, 238), (139, 92, 246), (t - 0.45) / 0.55)
            grad.putpixel((x, y), col + (255,))
            grad.putpixel((x + 1, y), col + (255,))

    # 发光
    glow = Image.new("RGBA", (S2, S2), (0, 0, 0, 0))
    glow.paste((34, 211, 238, 255), (0, 0), mask.filter(ImageFilter.GaussianBlur(46)))
    glow.putalpha(glow.getchannel("A").point(lambda a: int(a * 0.62)))
    img = Image.alpha_composite(img, glow)
    tri = Image.new("RGBA", (S2, S2), (0, 0, 0, 0))
    tri.paste(grad, (0, 0), mask)
    img = Image.alpha_composite(img, tri)

    # 高光内缘
    d = ImageDraw.Draw(img)
    d.line([(870, 862), (870, 1178)], fill=(255, 255, 255, 70), width=10)

    # 底部极光透镜光带
    streak = Image.new("RGBA", (S2, S2), (0, 0, 0, 0))
    sd = ImageDraw.Draw(streak)
    sd.arc([900, 420, 1700, 1620], start=52, end=118, fill=(34, 211, 238, 90), width=10)
    streak = streak.filter(ImageFilter.GaussianBlur(6))
    return Image.alpha_composite(img, streak)


def build():
    img = make_icon()
    img = add_play(img)
    # 圆角裁切 + 细描边
    mask = rounded_mask((S, S), PAD, R)
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    d = ImageDraw.Draw(out)
    d.rounded_rectangle([PAD, PAD, S - PAD, S - PAD], radius=R, outline=(125, 211, 252, 120), width=8)
    # 外阴影
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 190), (0, 0), mask.filter(ImageFilter.GaussianBlur(10)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(36))
    final = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    final = Image.alpha_composite(final, shadow)
    final = Image.alpha_composite(final, out)
    return final


def save_ico(master, path):
    sizes = [16, 24, 32, 48, 64, 128, 256]
    imgs = [master.resize((sz, sz), Image.LANCZOS) for sz in sizes]
    # 手工写入 ICO，保留 PNG 压缩帧
    import io
    frames = []
    for im in imgs:
        b = io.BytesIO()
        im.save(b, format="PNG", optimize=True)
        frames.append(b.getvalue())
    header = struct.pack("<HHH", 0, 1, len(frames))
    entries, offset = [], 6 + 16 * len(frames)
    for im, data in zip(imgs, frames):
        w = 0 if im.width >= 256 else im.width
        h = 0 if im.height >= 256 else im.height
        entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(data), offset))
        offset += len(data)
    with open(path, "wb") as f:
        f.write(header + b"".join(entries) + b"".join(frames))


if __name__ == "__main__":
    master = build()
    master.resize((512, 512), Image.LANCZOS).save(os.path.join(ASSETS, "icon.png"))
    master.resize((256, 256), Image.LANCZOS).save(os.path.join(ASSETS, "icon-256.png"))
    save_ico(master, os.path.join(ASSETS, "icon.ico"))
    # 预览：浅色/深色底上展示小尺寸
    prev = Image.new("RGBA", (720, 300), (10, 14, 24, 255))
    x = 24
    for sz in [256, 128, 64, 48, 32, 16]:
        im = master.resize((sz, sz), Image.LANCZOS)
        prev.alpha_composite(im, (x, 22 if sz == 256 else 22 + (256 - sz) // 2))
        x += sz + 22
    prev.save(os.path.join(os.path.dirname(ROOT), "AuroraPlayerData", "tmp", "icon_preview.png"))
    print("icon done")
