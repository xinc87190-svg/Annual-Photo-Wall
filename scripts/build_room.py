"""年度回忆 · 静态建筑。使用 Blender 4.2+ 自带的 Python 与 numpy。

    blender -b -P scripts/build_room.py
    blender -b -P scripts/build_room.py -- --samples 32
    blender -b -P scripts/build_room.py -- --no-bake

所有长度为米。+X 朝窗，+Y 为左侧，Z 向上。三轴分别映射到 Three.js 的 +X、-Z、+Y。
程序纹理先写到临时 PNG，GLB 内嵌这些图像。第二套 UV 使用独立的
矩形图集，光照图单独保存，供 Three.js 在运行时绑定到 uv1。
"""
import argparse
import json
import math
import random
import struct
import sys
import tempfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector


# 主要尺寸。请保留足够的墙面长度以容纳六个展板。
LENGTH, WIDTH, HEIGHT = 16.0, 8.0, 3.2
BACK, DOOR_W, DOOR_H = 4.0, 2.8, 2.62
PANEL_W, PANEL_H, PANEL_T = 2.4, 2.2, 0.06
PANEL_BOTTOM, GAP, AISLE = 0.6, 0.2, 3.0
SEED, RES, PAD = 3627, 2048, 5
END, SIDE = LENGTH / 2, WIDTH / 2
WINDOW_W, WINDOW_H = WIDTH - 1.2, HEIGHT - 0.2
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "models"
RNG = random.Random(SEED)
NOISE = np.random.default_rng(SEED)
QUAD = ((0, 0), (1, 0), (1, 1), (0, 1))
TAU = math.tau


def rgb(hex_string):
    """sRGB 网页色值转换为场景线性值。"""
    x = np.array(list(bytes.fromhex(hex_string)), dtype=np.float32) / 255
    return tuple(np.where(x > .04045, ((x + .055) / 1.055) ** 2.4, x / 12.92))


def image_from_linear(name, pixels, folder):
    # 始终写 8 位 sRGB PNG。避免受用户场景的色彩变换和 16 位设置影响。
    h, w, _ = pixels.shape
    x = np.clip(pixels[::-1], 0, 1)
    srgb = np.where(x >= .0031308, 1.055 * x ** (1 / 2.4) - .055, x * 12.92)
    data = np.round(srgb * 255).astype(np.uint8)
    # PNG Sub 滤波有利于压缩连续色调。
    data[:, 1:] -= data[:, :-1]
    rows = np.ones((h, w * 3 + 1), np.uint8)
    rows[:, 1:] = data.reshape(h, w * 3)

    def chunk(tag, content):
        return struct.pack(">I", len(content)) + tag + content + struct.pack(">I", zlib.crc32(tag + content))

    filename = folder / (name + ".png")
    filename.write_bytes(b"\x89PNG\r\n\x1a\n"
                         + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                         + chunk(b"IDAT", zlib.compress(rows.tobytes(), 6)) + chunk(b"IEND", b""))
    return bpy.data.images.load(str(filename), check_existing=False)


def surfaces(folder):
    """错缝橡木长板、枫木端面、亚麻布。只创建 glTF 可识别的 PBR 节点。"""
    h, w = 1024, 2048
    y, x = np.mgrid[:h, :w]
    plank = max(16, int(h / WIDTH * .19))
    gain = np.ones((h, w), dtype=np.float32)
    for j in range(0, h, plank):
        i = RNG.randint(-230, 0)
        while i < w:
            k = i + RNG.randint(170, 325)
            region = np.s_[j:j + plank, max(0, i):k]
            u, v = x[region], y[region]
            g = RNG.uniform(.82, 1.15)
            curves = np.sin(u * .019 + i) * .65 + np.sin(u * .08 + j) * .12
            phase = (v + curves) * RNG.uniform(1.0, 1.8)
            grain = .052 * np.cos(phase) + .029 * np.sin(phase * 2.9)
            grain += .027 * np.sin(phase * 7 + u * .07)
            # 细小偏心木节
            if RNG.random() < .46:
                r = np.hypot((u - (i + k) * .5) * .22, v - j - plank * .56)
                grain -= np.exp(-r * .28) * (.17 * np.cos(r * 2.1) + .18)
            gain[region] = (g + grain) * np.where((u == i) | (v == j), .66, 1.0)
            i = k
    gain += NOISE.normal(0, .028, gain.shape)
    floor = image_from_linear("oak", gain[:, :, None] * rgb("cfa276"), folder)
    wood = image_from_linear("maple", gain[:256, :1024, None] * rgb("a06d44"), folder)
    y, x = np.mgrid[:768, :768]
    weave = (1 + .025 * np.cos(2.1 * x) + .022 * np.sin(2.15 * y)
             + NOISE.normal(0, .022, x.shape) + NOISE.normal(0, .012, (1, 768)))
    canvas = image_from_linear("linen", weave[:, :, None] * rgb("b5a995"), folder)

    def surface(name, color, rough=.78, metal=0.0, texture=None, emit=0.0):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        p = m.node_tree.nodes.get("Principled BSDF")
        p.inputs["Base Color"].default_value = (*rgb(color), 1)
        p.inputs["Metallic"].default_value = metal
        p.inputs["Roughness"].default_value = rough
        if emit:
            p.inputs["Emission Color"].default_value = (*rgb(color), 1)
            p.inputs["Emission Strength"].default_value = emit
        if texture:
            uv = m.node_tree.nodes.new("ShaderNodeUVMap")
            uv.uv_map = "UVMap"
            t = m.node_tree.nodes.new("ShaderNodeTexImage")
            t.image = texture
            m.node_tree.links.new(uv.outputs[0], t.inputs[0])
            m.node_tree.links.new(t.outputs[0], p.inputs["Base Color"])
        return m

    surface("plaster", "e8ded1")
    surface("porcelain", "f0eae0")
    surface("oak", "cfa276", .56, texture=floor)
    surface("walnut", "a06d44", .51, texture=wood)
    surface("linen", "b5a995", .9, texture=canvas)
    surface("brass", "dcac65", .39, .32)
    surface("bronze", "4d3b31", .4, .18)
    surface("rail", "443832", .41, .24)
    surface("amber", "ffdaa1", .39, emit=3.2)
    surface("window", "fff2dc", .52, emit=1.9)
    surface("seat", "b17047", .64)
# 音乐角单独使用的纹理，使用独立噪声源，不改变房间其余部分的随机序列。
    gen = np.random.default_rng(SEED + 57)
    y, x = np.mgrid[:256, :768]
    growth = y + 4.0 * np.sin(x * .014) + 1.6 * np.sin(x * .031 + y * .04)
    streaks = (1.0 + .17 * np.cos(growth * .34) + .065 * np.sin(growth * 2.8)
               + .08 * np.cos(growth * .092) + gen.normal(0, .033, growth.shape))
    mahogany = image_from_linear("mahogany", streaks[:, :, None] * rgb("743822"), folder)
    surface("mahogany", "743822", .38, texture=mahogany)
    surface("polish", "f2c270", .21, .78)
    surface("enamel", "133c37", .31, .19)
    surface("horn", "d9a453", .26, .76)
    y, x = np.mgrid[:512, :768]
    t = y / 511
    # 十二片铜板的拉丝与接缝，号口轧花，喉管渐暗，避免纯色漏斗。
    a = TAU * 12 * x / 768
    color = (.13 + .87 * np.minimum(1, (t / .81)**1.65))[:, :, None] * rgb("e4ae60")
    color *= (1 + .08 * np.cos(a) + .035 * np.sin(2*a)
              - .20 * (np.cos(a) < -.992) + gen.normal(0, .018, t.shape))[:, :, None]
    border = (np.abs(t - .941) < .003) | (np.abs(t - .979) < .002)
    border |= (np.abs(t - .96) < np.maximum(0, .008 * np.cos(4*a)))
    color[border] *= .48
    inner = image_from_linear("horn_lining", color, folder)
    surface("horn_inner", "e4ae60", .30, .69, texture=inner)

    y, x = np.mgrid[-1:1:768j, -1:1:768j]
    r, a = np.hypot(x, y), np.arctan2(y, x)
    rings = .80 + .34*np.sin(410*r) + .17*np.sin(187*r)
    rings += .65 * np.maximum(0, np.cos(2*a-.9))**12
    rings[(np.abs(r-.42)<.008)|(np.abs(r-.74)<.007)|(r>.96)] *= .41
    record = image_from_linear("shellac", rings[:, :, None] * rgb("28252a"), folder)
    surface("vinyl", "28252a", .25, .12, texture=record)
    gold = ((np.abs(r-.93)<.019) | (np.abs(r-.85)<.009) | (np.abs(r-.33)<.021)
            | ((r<.77)&(r>.44)&(np.cos(36*a)>.74)&(y>.04))
            | ((np.abs(y+.55)<.037)&(np.abs(x)<.39))
            | ((np.abs(y+.68)<.018)&(np.abs(x)<.27)))
    seal = image_from_linear("seal", np.where(gold[:, :, None], rgb("f3cd87"), rgb("9f3224")), folder)
    surface("label_print", "9f3224", .52, texture=seal)
    surface("label", "ead9b6", .62)
    surface("rug", "8f4c3a", .96)
    surface("felt", "35523f", .95)
    surface("celadon", "94ab9c", .27, .04)
    surface("trim", "c7a05c", .62, .12)
    surface("clockface", "f2e8d2", .58)
    surface("branch", "6a4a33", .82)
    surface("foliage", "7f9270", .86)
    surface("foliage2", "9cae86", .86)
    # 号角内壁、叶片背面与薄壁瓷器需要双面可见。
    for name in ("horn", "felt", "celadon", "foliage", "foliage2"):
        bpy.data.materials[name].use_backface_culling = False
    surface("hidden", "ffffff")


@dataclass
class Island:
    w: float
    h: float
    x: float = 0
    y: float = 0
    dx: float = 0
    dy: float = 0

    def project(self, u, v):
        return ((self.x + u * self.dx) / RES, (self.y + v * self.dy) / RES)


@dataclass
class Part:
    name: str
    material: str
    center: tuple = (0, 0, 0)
    bake: bool = True
    vertices: list = field(default_factory=list)
    faces: list = field(default_factory=list)
    uv: list = field(default_factory=list)
    charts: list = field(default_factory=list)
    uv_refs: list = field(default_factory=list)
    extras: dict = field(default_factory=dict)

    def chart(self, width, height):
        chart = Island(width, height)
        self.charts.append(chart)
        return chart

    def face(self, points, chart, coords=QUAD, texture=None):
        a = len(self.vertices)
        self.faces.append(tuple(range(a, a + len(points))))
        self.vertices.extend(points)
        self.uv.extend(texture if texture is not None else coords)
        self.uv_refs.extend((chart, u, v) for u, v in coords)

    def uv1(self):
        return [chart.project(u, v) for chart, u, v in self.uv_refs]


parts = {}


def part(name, material, center=(0, 0, 0), bake=True):
    if name not in parts:
        parts[name] = Part(name, material, center, bake)
    return parts[name]


def box(name, mat, center, size, *, named=False, front=None, density=1.0, only=None):
    # 按材质合并建筑细节，展板、标题和碰撞盒则保留各自的局部原点。
    p = part(name, mat, center if named else (0, 0, 0), mat != "hidden")
    for axis in range(3):
        for side in (-1, 1):
            normal = (axis + 1) * side
            if only is not None and normal != only:
                continue
            a, b = (axis + 1) % 3, (axis + 2) % 3
            points = []
            for u, v in QUAD:
                pt = list(center)
                pt[axis] += side * size[axis] / 2
                pt[a] += side * (u - .5) * size[a]
                pt[b] += (v - .5) * size[b]
                points.append(tuple(pt))
            weight = density if front is None or normal == front else .18
            p.face(points, p.chart(size[a] * weight, size[b] * weight))
    return p


def collider(name, center, size):
    box("collider_" + name, "hidden", center, size, named=True)


def tube(name, mat, start, end, r1, r2=None, sides=16, caps=True):
    """圆锥台，共用一条展开的侧面 UV 岛。"""
    p = part(name, mat)
    if r2 is None:
        r2 = r1
    a, b = Vector(start), Vector(end)
    n = (b - a).normalized()
    x = n.orthogonal().normalized()
    y = n.cross(x)
    circle = [x * math.cos(TAU * i / sides) + y * math.sin(TAU * i / sides)
              for i in range(sides)]
    low, high = [a + v * r1 for v in circle], [b + v * r2 for v in circle]
    chart = p.chart(TAU * max(r1, r2), (b - a).length)
    for i in range(sides):
        j = (i + 1) % sides
        u, v = i / sides, (i + 1) / sides
        p.face((low[i], low[j], high[j], high[i]), chart, ((u, 0), (v, 0), (v, 1), (u, 1)))
    if caps:
        uv = [(.5 + .5 * math.cos(TAU * i / sides), .5 + .5 * math.sin(TAU * i / sides))
              for i in range(sides)]
        p.face(low[::-1], p.chart(2 * r1, 2 * r1), uv[::-1])
        p.face(high, p.chart(2 * r2, 2 * r2), uv)


def architecture():
    assert LENGTH >= 6 * PANEL_W + 5 * GAP, "展板总宽超过长墙"
    assert HEIGHT > PANEL_BOTTOM + PANEL_H, "天花板过低"
    total, mid = LENGTH + BACK, -BACK / 2
    box("oak_floor", "oak", (mid, 0, -.04), (total, WIDTH, .08), only=3, density=1.34)
    box("ceiling", "plaster", (mid, 0, HEIGHT + .04), (total, WIDTH, .08), only=-3, density=.65)
    for s in (-1, 1):
        wall = (mid, s * (SIDE + .05), HEIGHT / 2)
        box("walls", "plaster", wall, (total, .1, HEIGHT), only=-2 * s)
        collider("wall_" + ("left" if s == 1 else "right"), wall, (total, .1, HEIGHT))
        box("skirting", "walnut", (mid, s * (SIDE - .018), .077), (total, .036, .154), density=.56)
        box("inlay", "brass", (mid, s * (SIDE - .039), .137), (total, .008, .009), density=.36)
        box("coving", "porcelain", (mid, s * (SIDE - .06), HEIGHT - .08), (total, .12, .16), density=.4)
        box("cove_glow", "amber", (mid, s * (SIDE - .076), HEIGHT - .167), (total, .027, .014), density=.22)
    collider("end_window", (END + .05, 0, HEIGHT / 2), (.1, WIDTH, HEIGHT))

    # 入口隔墙：中间留出门洞，通往入口后方拓展出的音乐角。
    side_w, side_y = SIDE - DOOR_W / 2, (SIDE + DOOR_W / 2) / 2
    for s in (-1, 1):
        suffix = "left" if s == 1 else "right"
        box("walls", "plaster", (-END, s * side_y, HEIGHT / 2), (.1, side_w, HEIGHT))
        collider("end_entry_" + suffix, (-END, s * side_y, HEIGHT / 2), (.1, side_w, HEIGHT))
        box("skirting", "walnut", (-END + .062, s * side_y, .077), (.036, side_w, .154), density=.44)
        box("skirting", "walnut", (-END - .062, s * side_y, .077), (.036, side_w, .154), density=.44)
        box("door_frame", "walnut", (-END, s * (DOOR_W / 2 + .035), (DOOR_H + .04) / 2),
            (.16, .07, DOOR_H + .04), density=.55)
    box("walls", "plaster", (-END, 0, (DOOR_H + HEIGHT) / 2), (.1, DOOR_W, HEIGHT - DOOR_H))
    box("door_frame", "walnut", (-END, 0, DOOR_H + .035), (.16, DOOR_W + .14, .07), density=.55)

    # 后厅：后墙延续胡桃木格栅，与门洞正对。
    back_x = -END - BACK
    box("walls", "plaster", (back_x - .05, 0, HEIGHT / 2), (.1, WIDTH, HEIGHT), only=1)
    collider("end_back", (back_x - .05, 0, HEIGHT / 2), (.1, WIDTH, HEIGHT))
    box("skirting", "walnut", (back_x + .016, 0, .077), (.032, WIDTH, .154), density=.44)
    for j in range(-12, 13):
        box("entry_slats", "walnut", (back_x + .025, j * .116, HEIGHT / 2),
            (.05, .076, HEIGHT), front=1, density=.46)
    box("coving", "porcelain", (back_x + .06, 0, HEIGHT - .08), (.12, WIDTH, .16), density=.4)
    box("cove_glow", "amber", (back_x + .076, 0, HEIGHT - .167), (.027, WIDTH, .014), density=.22)

    for s in (-1, 1):
        box("walls", "plaster", (END + .04, s * (SIDE - .30), HEIGHT / 2),
            (.08, .60, HEIGHT), front=-1)
    box("walls", "plaster", (END + .04, 0, HEIGHT - .075), (.08, WINDOW_W, .15), front=-1)
    box("sill", "walnut", (END - .035, 0, .034), (.17, WINDOW_W, .068))
    for j in range(-3, 4):
        box("window_frame", "bronze", (END - .032, j * WINDOW_W / 6, WINDOW_H / 2 + .05),
            (.105, .048, WINDOW_H), density=.62)
    for z in (.09, WINDOW_H * .8, WINDOW_H + .034):
        box("window_frame", "bronze", (END - .029, 0, z), (.115, WINDOW_W, .048), density=.62)
    # 室内朝窗观察，图像向右为 -Y。烘焙时留出窗洞，让室外光穿过窗格。
    c = (END + .03, 0, WINDOW_H / 2 + .05)
    view = part("window_view", "window", c, bake=False)
    view.face([(c[0], (.5 - u) * WINDOW_W, .05 + v * WINDOW_H) for u, v in QUAD],
              view.chart(WINDOW_W, WINDOW_H))


def exhibits():
    for s in (1, -1):
        track_y = s * (SIDE - 1.42)
        box("lighting_rail", "rail", (0, track_y, HEIGHT - .064),
            (LENGTH - .56, .069, .064), density=.45)
        for j in range(6):
            # 从入口沿左墙到窗边，转身后沿右墙返回。六月正对七月。
            month = 1 + j if s == 1 else 12 - j
            suffix = f"{month:02d}"
            x = (j - 2.5) * (PANEL_W + GAP)
            z, y = PANEL_BOTTOM + PANEL_H / 2, s * (SIDE - PANEL_T / 2)
            size = (PANEL_W, PANEL_T, PANEL_H)
            panel = box("panel_" + suffix, "linen", (x, y, z), size, named=True,
                        front=-s * 2, density=1.36)
            panel.extras["month"] = month
            collider("panel_" + suffix, (x, y, z), size)
            front_y = s * (SIDE - PANEL_T)
            title_z = PANEL_BOTTOM + PANEL_H - .125
            title = part("title_" + suffix, "porcelain", (x, front_y - s * .003, title_z))
            title.face([(x + s * (u - .5) * .60, title.center[1], title_z + (v - .5) * .18)
                        for u, v in QUAD], title.chart(.6, .18))
            for e in (-1, 1):
                box("frame_edge", "walnut", (x, front_y - s * .002, z + e * (PANEL_H/2 - .009)),
                    (PANEL_W, .013, .018), density=.5)
                box("frame_edge", "walnut", (x + e * (PANEL_W/2 - .009), front_y - s * .002, z),
                    (.018, .013, PANEL_H - .036), density=.5)
                pin = (x + e * .26, front_y - s * .004, title_z)
                tube("pins", "brass", pin, (pin[0], pin[1] - s * .003, pin[2]), .009, sides=10)

            box("track_mount", "rail", (x, track_y, HEIGHT - .052), (.18, .084, .104), density=.43)
            start = Vector((x, track_y, HEIGHT - .144))
            target = Vector((x, front_y, z + .44))
            d = (target - start).normalized()
            tube("pendants", "brass", (x, track_y, HEIGHT - .095), start, .022)
            tube("lamp_" + suffix, "rail", start, start + d * .182, .072, .083, sides=24)
            tube("reflectors", "brass", start + d * .182, start + d * .196, .083, sides=24)
            parts["lamp_" + suffix].center = tuple(start)
            tube("bulbs", "amber", start + d * .196, start + d * .205, .081, sides=24)
            light("wash_" + suffix, "SPOT", start + d * .27, target, 124, (1, .84, .67), .07)


def cushion(x, y):
    """皮革座垫，圆角边沿和滚边分配连续 UV。"""
    seat = part("leather", "seat")
    side = seat.chart(2.8, .06)
    rings = []
    for r, z in ((.026, .428), (.036, .439), (.036, .464), (.032, .476), (.019, .483)):
        ring = []
        for q, (u, v) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            for i in range(6):
                angle = (q + i / 5) * math.pi / 2
                ring.append((x + u * .429 + r * math.cos(angle), y + v * .214 + r * math.sin(angle), z))
        rings.append(ring)
    n = len(rings[0])
    length = [math.dist(rings[0][i], rings[0][(i + 1) % n]) for i in range(n)]
    distances = np.cumsum([0, *length]) / sum(length)
    for k in range(len(rings) - 1):
        for i in range(n):
            j = (i + 1) % n
            u, v = distances[i:i + 2]
            seat.face((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]),
                      side, ((u, k/4), (v, k/4), (v, (k+1)/4), (u, (k+1)/4)))
    seat.face(rings[-1], seat.chart(.9, .47),
              [(.5 + (a - x) / .9, .5 + (b - y) / .47) for a, b, _ in rings[-1]])


def bench(x, y):
    # 实木长椅，皮革座垫，细方管支架。
    collider("seat_" + ("a" if x < 0 else "b"), (x, y, .24), (2, .56, .48))
    for s in (-1, 1):
        for t in (-1, 1):
            box("legs", "bronze", (x + s * .808, y + t * .206, .185), (.055, .055, .37))
            box("feet", "brass", (x + s * .808, y + t * .206, .028), (.059, .059, .056))
        box("legs", "bronze", (x + s * .808, y, .068), (.044, .41, .046))
        box("apron", "walnut", (x, y + s * .218, .337), (1.87, .04, .078))
    box("bench_wood", "walnut", (x, y, .396), (2, .56, .065))
    for j in (-1, 1):
        cushion(x + j * .47, y)


def catmull(points, t):
    """Catmull-Rom 插值 (x, y, z, r)，t ∈ [0, len - 1]。"""
    i = min(int(t), len(points) - 2)
    u = t - i
    p0, p1, p2, p3 = points[max(i - 1, 0)], points[i], points[i + 1], points[min(i + 2, len(points) - 1)]
    out = []
    for k in range(4):
        a, b, c, d = p0[k], p1[k], p2[k], p3[k]
        out.append(.5 * ((2 * b) + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u
                         + (-a + 3 * b - 3 * c + d) * u * u * u))
    return tuple(out)


def _ring(cx, cy, cz, r, nx, ny, nz, bx, by, bz, sides, lobes=0, fold=0.0, shrink=0.0):
    """生成一圈截面顶点：(nx,ny,nz) 为面内法线，(bx,by,bz) 为副法线。"""
    ring = []
    for k in range(sides):
        angle = TAU * k / sides
        cos_a, sin_a = math.cos(angle), math.sin(angle)
        rr = r * (1 + fold * math.cos(lobes * angle)) if lobes else r
        rr = max(.002, rr - shrink)
        ring.append((cx + rr * (cos_a * nx + sin_a * bx),
                     cy + rr * (cos_a * ny + sin_a * by),
                     cz + rr * (cos_a * nz + sin_a * bz)))
    return ring


def sweep(name, mat, origin, controls, binormal=(0, 1, 0), sides=24, steps=4,
          lobes=0, flute=0.0, rim=0.0, cap_start=False, cap_end=False, inner=0.0):
    """沿样条放样的圆截面管体，单张展开 UV。

    controls 为相对 origin 的 (x, y, z, r)。lobes/flute 让截面从喉部到口部逐渐
    呈花瓣起伏（留声机喇叭），rim 在末端追加卷边截面，cap_start/cap_end 用扇形封口。
    """
    p = part(name, mat, origin)
    samples = [catmull(controls, i / steps) for i in range((len(controls) - 1) * steps + 1)]
    bx, by, bz = binormal
    rings, centers, radii = [], [], []
    inner_rings = []
    nx = ny = nz = 0.0
    tx = ty = tz = 0.0
    count = len(samples)
    fold = 0.0
    expanded = []

    def add_ring(cx, cy, cz, r, fold_now):
        outer = _ring(cx, cy, cz, r, nx, ny, nz, bx, by, bz, sides, lobes, fold_now)
        rings.append(outer)
        centers.append((cx, cy, cz))
        radii.append(r * (1 + fold_now))
        if inner > 0:
            inner_rings.append(_ring(cx, cy, cz, r, nx, ny, nz, bx, by, bz, sides, lobes, fold_now, inner))
        expanded.append((cx, cy, cz, r, fold_now))

    for i, (x, y, z, r) in enumerate(samples):
        prev, nxt = samples[max(i - 1, 0)], samples[min(i + 1, count - 1)]
        tx, ty, tz = nxt[0] - prev[0], nxt[1] - prev[1], nxt[2] - prev[2]
        length = math.hypot(tx, ty, tz) or 1
        tx, ty, tz = tx / length, ty / length, tz / length
        nx, ny, nz = ty * bz - tz * by, tz * bx - tx * bz, tx * by - ty * bx
        norm = math.hypot(nx, ny, nz) or 1
        nx, ny, nz = nx / norm, ny / norm, nz / norm
        fold = flute * (i / (count - 1)) ** 2 if lobes else 0.0
        add_ring(origin[0] + x, origin[1] + y, origin[2] + z, r, fold)
    if rim:
        last = samples[-1]
        for dist, grow in ((.004, .012), (.020, .020), (.042, .016), (.058, .004)):
            add_ring(origin[0] + last[0] + tx * dist, origin[1] + last[1] + ty * dist,
                     origin[2] + last[2] + tz * dist, last[3] + grow, fold)
    path = [0.0]
    for i in range(1, len(centers)):
        path.append(path[-1] + math.dist(centers[i], centers[i - 1]))
    total = path[-1] or 1
    chart = p.chart(TAU * max(radii), total)
    for i in range(len(rings) - 1):
        v0, v1 = path[i] / total, path[i + 1] / total
        for k in range(sides):
            j = (k + 1) % sides
            # 顶点顺序保证法线朝外，Cycles 烘焙时外表面才会受光。
            p.face((rings[i][k], rings[i + 1][k], rings[i + 1][j], rings[i][j]), chart,
                   ((k / sides, v0), (k / sides, v1), ((k + 1) / sides, v1), ((k + 1) / sides, v0)))
    if inner > 0:
        inner_chart = p.chart(TAU * max(radii), total)
        for i in range(len(inner_rings) - 1):
            v0, v1 = path[i] / total, path[i + 1] / total
            for k in range(sides):
                j = (k + 1) % sides
                # 内壁反向绕序，法线朝向喇叭空腔。
                p.face((inner_rings[i][k], inner_rings[i][j], inner_rings[i + 1][j], inner_rings[i + 1][k]),
                       inner_chart,
                       ((k / sides, v0), ((k + 1) / sides, v0), ((k + 1) / sides, v1), (k / sides, v1)))
    if cap_start or cap_end:
        cap = p.chart(2 * max(radii), 2 * max(radii))
        for k in range(sides):
            j = (k + 1) % sides
            if cap_start:
                p.face((centers[0], rings[0][k], rings[0][j]), cap,
                       ((.5, .5), (.5 + .5 * math.cos(TAU * k / sides), .5 + .5 * math.sin(TAU * k / sides)),
                        (.5 + .5 * math.cos(TAU * j / sides), .5 + .5 * math.sin(TAU * j / sides))))
            if cap_end:
                p.face((centers[-1], rings[-1][j], rings[-1][k]), cap,
                       ((.5, .5), (.5 + .5 * math.cos(TAU * j / sides), .5 + .5 * math.sin(TAU * j / sides)),
                        (.5 + .5 * math.cos(TAU * k / sides), .5 + .5 * math.sin(TAU * k / sides))))


def torus(name, mat, center, axis, R, r, sides=10, steps=44):
    """圆环体：axis 为环的法线方向（'x'/'y'/'z'）。"""
    p = part(name, mat, center)
    cx, cy, cz = center
    if axis == "x":
        e1, e2, ax = (0, 1, 0), (0, 0, 1), (1, 0, 0)
    elif axis == "y":
        e1, e2, ax = (0, 0, 1), (1, 0, 0), (0, 1, 0)
    else:
        e1, e2, ax = (1, 0, 0), (0, 1, 0), (0, 0, 1)
    chart = p.chart(TAU * R, TAU * r)
    rings = []
    for i in range(steps):
        a = TAU * i / steps
        ca, sa = math.cos(a), math.sin(a)
        dx, dy, dz = e1[0] * ca + e2[0] * sa, e1[1] * ca + e2[1] * sa, e1[2] * ca + e2[2] * sa
        ring = []
        for j in range(sides):
            b = TAU * j / sides
            rr = R + r * math.cos(b)
            off = r * math.sin(b)
            ring.append((cx + dx * rr + ax[0] * off, cy + dy * rr + ax[1] * off, cz + dz * rr + ax[2] * off))
        rings.append(ring)
    for i in range(steps):
        i2 = (i + 1) % steps
        u0, u1 = i / steps, (i + 1) / steps
        for j in range(sides):
            j2 = (j + 1) % sides
            v0, v1 = j / sides, (j + 1) / sides
            p.face((rings[i][j], rings[i2][j], rings[i2][j2], rings[i][j2]), chart,
                   ((u0, v0), (u1, v0), (u1, v1), (u0, v1)))


def rounded_horn(gx, top):
    """十二瓣铜号，先做回弯管，再放样展开的钟口。B 是弯曲平面的法向量。"""
    origin = Vector((gx - .167, -.158, top + .18))
    angle = .64
    forward = Vector((math.cos(angle), math.sin(angle), 0))
    B = Vector((-math.sin(angle), math.cos(angle), 0))
    Z = Vector((0, 0, 1))
    # 纵截面的 (进深、高度、半径、起伏量)，后段口径单调增大。
    profile = [(0, .00, .023, 0), (0, .115, .025, 0), (-.006, .204, .030, 0),
               (.013, .286, .036, 0), (.066, .35, .044, .006), (.148, .403, .057, .010),
               (.232, .437, .079, .025), (.316, .465, .113, .038),
               (.390, .49, .164, .05), (.44, .508, .23, .058)]
    count, sides, petals = 37, 144, 12
    samples = [catmull(profile, i / 4) for i in range(count)]
    outside = part("gramophone_horn", "horn", tuple(origin))
    inside = part("gramophone_bell", "horn_inner", tuple(origin))
    bright = part("gramophone_lip", "polish", tuple(origin))
    lines = part("gramophone_seams", "polish", tuple(origin))

    def join(p, rows, width, length, reverse=False, loop=False):
        ch = p.chart(width, length)
        n = len(rows) if loop else len(rows) - 1
        size = len(rows[0])
        for i in range(n):
            row, nxt = rows[i], rows[(i+1) % len(rows)]
            for k in range(size):
                l = (k+1) % size
                points = (row[k], nxt[k], nxt[l], row[l])
                uv = ((k/size, i/n), (k/size, (i+1)/n), ((k+1)/size, (i+1)/n), ((k+1)/size, i/n))
                if reverse:
                    points, uv = points[::-1], uv[::-1]
                p.face(points, ch, uv)

    outer, inner, normals = [], [], []
    for i, (s, z, radius, flute) in enumerate(samples):
        prev, nxt = samples[max(i-1, 0)], samples[min(i+1, count-1)]
        T = (forward * (nxt[0]-prev[0]) + Z * (nxt[1]-prev[1])).normalized()
        N = T.cross(B)
        center = origin + forward * s + Z * z
        row, hollow, radial = [], [], []
        for k in range(sides):
            a = TAU * k / sides
            v = N * math.cos(a) + B * math.sin(a)
            fold = math.cos(petals * a)
            rr = radius * (1 + flute * (.83*fold - .17*math.cos(2*petals*a)))
            pt = center + v * rr + T * (.008 * fold * (i/(count-1))**5)
            row.append(pt)
            hollow.append(pt - v * .0034)
            radial.append(v)
        outer.append(row)
        inner.append(hollow)
        normals.append(radial)
    join(outside, outer, 1.9, 1.06)
    join(inside, inner, 2.35, 1.38, reverse=True)
    # 真实的空心卷边和细铜筋。跨越贴图接缝仍然连续。
    lip = []
    for j in range(12):
        b = TAU * j / 12
        lip.append([pt + normals[-1][k] * (.007 * math.cos(b) - .0017)
                    + T * (.007 * math.sin(b)) for k, pt in enumerate(outer[-1])])
    join(bright, lip, 1.74, .085, loop=True)
    for rib in range(petals):
        k = (rib * 2 + 1) * sides // (2 * petals)
        for inside_face in (False, True):
            rows = inner if inside_face else outer
            wire = []
            for i in range(18, count):
                cross = (rows[i][k+1] - rows[i][k-1]).normalized()
                v = normals[i][k]
                size = .00062 + .0011*(i-18)/(count-19)
                wire.append([rows[i][k] + size*(math.cos(j*TAU/6)*v + math.sin(j*TAU/6)*cross)
                             for j in range(6)])
            join(lines, wire, .015, .5)
    # 喇叭颈部的束环，均垂直于局部切线。
    for i, width in ((2, .012), (4, .007), (8, .014), (16, .013), (18, .006), (22, .008)):
        s, z, r, _ = samples[i]
        prev, nxt = samples[i-1], samples[i+1]
        axis = (forward * (nxt[0]-prev[0]) + Z * (nxt[1]-prev[1])).normalized()
        p = origin + forward*s + Z*z
        tube("gramophone_metal", "polish", p-axis*width*.5, p+axis*width*.5, r+.004,
             sides=36, caps=False)
    return tuple(origin)


def phonograph(gx, top):
    """唱盘、机箱与拾音机构。相对于桌面建模，各旋转件共享同一轴心。"""
    def xyz(x, y, z):
        return (gx+x, y, top+z)
    names = {"mahogany": "base", "enamel": "enamel", "polish": "metal", "felt": "felt",
             "bronze": "dark", "vinyl": "record", "label_print": "label"}
    for mat, suffix in names.items():
        part("gramophone_"+suffix, mat, xyz(0, 0, .105))
    def bar(mat, x, y, z, dx, dy, dz):
        box("gramophone_"+names[mat], mat, xyz(x,y,z), (dx,dy,dz), density=1.15)
    def pin(mat, start, end, r, up=None, n=24):
        tube("gramophone_"+names[mat], mat, xyz(*start), xyz(*end), r, up, sides=n)
    def disc(mat, x, y, z, h, r, upper=None, n=32):
        pin(mat, (x,y,z), (x,y,z+h), r, upper, n)

    # 黑胡桃收边、漆面和黄铜拉线，角柱带车制束腰与铜脚。
    for z, dx, dy, h, m in [
        (.023, .452, .51, .022, "mahogany"), (.036, .445, .502, .004, "polish"),
        (.044, .432, .49, .012, "mahogany"), (.091, .409, .462, .083, "mahogany"),
        (.135, .425, .478, .006, "polish"), (.147, .45, .50, .018, "mahogany"),
        (.158, .439, .487, .004, "polish"), (.166, .429, .474, .012, "mahogany"),
        (.173, .402, .45, .003, "enamel")]:
        bar(m,0,0,z,dx,dy,h)
    for sx in (-1,1):
        for sy in (-1,1):
            x, y = .19*sx, .219*sy
            disc("polish",x,y,.001,.013,.024,.019)
            disc("polish",x,y,.049,.084,.019)
            for z in (.054,.064,.115,.124):
                disc("polish",x,y,z,.006,.023)
            disc("enamel",x,y,.069,.046,.020)
            disc("polish",.186*sx,.21*sy,.174,.002,.006)
    # 正面墨绿色珐琅徽章，细金框与旭日纹。
    bar("polish",.207,0,.091,.007,.208,.065)
    bar("enamel",.211,0,.091,.003,.198,.056)
    for sy in (-1,1):
        for z in (.072,.11):
            pin("polish",(.213,.089*sy,z),(.215,.089*sy,z),.0028,n=10)
        for j in range(3):
            bar("polish",.214,.053*sy,.086+j*.006,.002,.04-j*.005,.0016)
    for i in range(12):
        a = TAU*i/12
        pin("polish",(.214,.011*math.cos(a),.091+.011*math.sin(a)),
            (.214,.021*math.cos(a),.091+.021*math.sin(a)),.0011,n=6)
    pin("polish",(.213,0,.091),(.217,0,.091),.009,n=24)

    cx, cy = .028, -.006
    for mat,z,h,r in [("bronze",.174,.009,.165),("polish",.183,.006,.163),
                      ("felt",.189,.006,.159),("vinyl",.195,.006,.154),("label_print",.201,.001,.05)]:
        disc(mat,cx,cy,z,h,r,n=96)
    parts["gramophone_record"].center = xyz(cx,cy,.198)
    parts["gramophone_label"].center = xyz(cx,cy,.2015)
    disc("polish",cx,cy,.201,.016,.005)
    disc("polish",cx,cy,.216,.004,.006,.004)

    # 唱臂用两次弯折的空心铜管，垂直振膜与细唱针接触唱片外圈。
    ox, oy = -.143, .155
    for z,h,r,r2 in [(.174,.009,.039,.036),(.183,.011,.032,.021),(.194,.075,.019,.015),
                     (.267,.019,.027,.027),(.286,.015,.026,.018)]:
        disc("polish",ox,oy,z,h,r,r2)
    sweep("gramophone_metal","polish",xyz(ox,oy,.285),
          [(0,0,0,.014),(.03,.008,.012,.013),(.084,.004,.018,.012),
           (.156,-.043,.015,.011),(.212,-.069,.005,.011),(.234,-.072,-.014,.012),
           (.235,-.071,-.034,.013)],binormal=(0,0,1),sides=20,steps=4)
    x,y,z=.098,.084,.249
    for start,end,r,m in [(-.015,.008,.032,"polish"),(.008,.012,.027,"enamel"),
                          (.012,.016,.018,"polish"),(.016,.019,.011,"bronze")]:
        pin(m,(x+start,y,z),(x+end,y,z),r,n=40)
    torus("gramophone_metal","polish",xyz(x+.012,y,z),"x",.026,.0026,8,36)
    pin("bronze",(x,y,.221),(x+.008,y+.005,.201),.0025,.0007,n=10)
    # 侧摇柄完全位于桌面以上，木把手沿转轴方向伸出。
    pin("polish",(.03,-.231,.093),(.03,-.248,.093),.021,.016)
    pin("polish",(.03,-.248,.093),(.03,-.312,.093),.006)
    pin("polish",(.03,-.312,.093),(.092,-.312,.053),.0065)
    pin("polish",(.092,-.312,.053),(.092,-.399,.053),.005)
    pin("mahogany",(.092,-.319,.053),(.092,-.384,.053),.012,.017)
    pin("polish",(.092,-.384,.053),(.092,-.398,.053),.015,.008)
    disc("polish",-.167,-.158,.174,.014,.039,.033)
    rounded_horn(gx,top)


def gramophone():
    """音乐角中心：胡桃木边桌、精工黄铜留声机、花纹地毯与桌面小物。"""
    back_x, gx, top = -END - BACK, -END - BACK + .34, .775
    # 花纹地毯：赤陶色底、墨绿宽边与金线
    box("rug", "rug", (-10.1, 0, .011), (2.6, 1.8, .022), density=.72)
    for s in (-1, 1):
        box("rug_border", "felt", (-10.1 + s * 1.21, 0, .0255), (.10, 1.8, .007), density=.4)
        box("rug_border", "felt", (-10.1, s * .81, .0255), (2.40, .10, .007), density=.4)
        box("rug_line", "trim", (-10.1 + s * 1.13, 0, .026), (.018, 1.62, .006), density=.25)
        box("rug_line", "trim", (-10.1, s * .73, .026), (2.24, .018, .006), density=.25)

    # 边桌：台面线脚、抽屉与铜钮、车削桌腿与黄铜脚套、下层搁板
    part("console", "walnut", (gx, 0, top - .02))
    part("console_brass", "brass", (gx, 0, top - .1))
    box("console", "walnut", (gx, 0, top - .017), (.52, 1.06, .034), density=.78)
    box("console", "walnut", (gx, 0, top - .047), (.47, 1.0, .026), density=.5)
    box("console", "walnut", (gx, 0, top - .1), (.44, .94, .08), density=.55)
    box("console", "walnut", (gx + .224, 0, top - .1), (.016, .40, .058), density=.45)
    tube("console_brass", "brass", (gx + .224, 0, top - .1), (gx + .252, 0, top - .1), .016, .011, sides=14)
    for sx in (-1, 1):
        for sy in (-1, 1):
            lx, ly = gx + sx * .195, sy * .45
            tube("console", "walnut", (lx, ly, .045), (lx, ly, top - .06), .022, .034, sides=14)
            tube("console", "walnut", (lx, ly, top - .062), (lx, ly, top - .034), .040, .030, sides=14)
            tube("console_brass", "brass", (lx, ly, 0), (lx, ly, .05), .023, .026, sides=14)
    box("console", "walnut", (gx, 0, .19), (.44, .90, .028), density=.55)
    collider("console", (gx + .18, 0, .5), (1.04, 1.18, 1.0))

    phonograph(gx, top)

    # 下层搁板：旧书一摞与黄铜烛台
    box("book_a", "rug", (gx - .02, .24, .221), (.25, .19, .034), density=.52)
    box("book_a", "label", (gx - .013, .24, .221), (.244, .18, .026), density=.35)
    box("book_b", "felt", (gx - .015, .245, .254), (.23, .17, .03), density=.5)
    box("book_b", "label", (gx - .008, .245, .254), (.224, .162, .022), density=.32)
    box("book_c", "seat", (gx - .02, .25, .284), (.21, .155, .028), density=.48)
    box("book_c", "label", (gx - .013, .25, .284), (.204, .148, .02), density=.3)
    csx, csy, csz = gx + .04, -.28, .204
    tube("console_brass", "brass", (csx, csy, csz), (csx, csy, csz + .014), .042, .036, sides=22)
    tube("console_brass", "brass", (csx, csy, csz + .014), (csx, csy, csz + .07), .009, .011, sides=14)
    tube("console_brass", "brass", (csx, csy, csz + .07), (csx, csy, csz + .085), .019, sides=14)
    tube("console_brass", "brass", (csx, csy, csz + .085), (csx, csy, csz + .125), .012, .015, sides=14)
    tube("console_brass", "brass", (csx, csy, csz + .125), (csx, csy, csz + .145), .024, .028, sides=18)
    tube("candle", "label", (csx, csy, csz + .13), (csx, csy, csz + .265), .0125, sides=14)
    tube("candle_flame", "amber", (csx, csy, csz + .268), (csx, csy, csz + .298), .0075, .0015, sides=10)


def lounge():
    """音乐角周边陈设：唱片柜与黑胶木箱、丝绒矮凳、青瓷花瓶与干枝、挂钟、装饰画、壁灯与吊灯。"""
    back_x = -END - BACK
    gx = -END - BACK + .34

    # ---- 唱片柜（后墙一侧）：抽屉、铜钮、车削腿、台面黑胶木箱与旧书 ----
    cx, cy = -11.71, -2.72
    part("cabinet", "walnut", (cx, cy, .45))
    part("cabinet_brass", "brass", (cx, cy, .5))
    box("cabinet", "walnut", (cx, cy, .455), (.42, 1.0, .57), density=.62)
    box("cabinet", "walnut", (cx, cy, .757), (.46, 1.06, .036), density=.6)
    box("cabinet", "walnut", (cx, cy, .152), (.44, 1.02, .034), density=.45)
    for sx in (-1, 1):
        for sy in (-1, 1):
            lx, ly = cx + sx * .16, cy + sy * .44
            tube("cabinet", "walnut", (lx, ly, .045), (lx, ly, .15), .016, .026, sides=12)
            tube("cabinet_brass", "brass", (lx, ly, 0), (lx, ly, .05), .018, .021, sides=12)
    for dy in (-.245, .245):
        box("cabinet", "walnut", (cx + .214, cy + dy, .53), (.014, .40, .335), density=.5)
        box("cabinet", "walnut", (cx + .222, cy + dy, .53), (.012, .34, .27), density=.45)
        tube("cabinet_brass", "brass", (cx + .222, cy + dy, .56), (cx + .25, cy + dy, .56), .015, .011, sides=14)
    collider("cabinet", (cx + .02, cy, .42), (.54, 1.1, .86))

    kx, ky, kz = cx, cy + .12, .775
    box("crate", "walnut", (kx, ky, kz + .008), (.30, .34, .016), density=.5)
    for sx in (-1, 1):
        box("crate", "walnut", (kx + sx * .145, ky, kz + .12), (.014, .36, .21), density=.45)
    for sy in (-1, 1):
        box("crate", "walnut", (kx, ky + sy * .17, kz + .12), (.28, .014, .21), density=.45)
    sleeve_parts = [("sleeve_a", "seat"), ("sleeve_b", "felt"), ("sleeve_c", "label"),
                    ("sleeve_d", "rug"), ("sleeve_a", "seat"), ("sleeve_b", "felt"),
                    ("sleeve_c", "label")]
    for i, (part_name, mat) in enumerate(sleeve_parts):
        height = .285 + (i % 3) * .014
        box(part_name, mat, (kx + .085 - i * .015, ky - .075 + i * .037, kz + .012 + height / 2),
            (.011, .30 - (i % 2) * .004, height), density=.55)
    box("book_d", "seat", (cx, cy - .35, kz + .014), (.24, .17, .028), density=.45)
    box("book_b", "felt", (cx + .01, cy - .345, kz + .042), (.22, .155, .026), density=.45)

    # ---- 丝绒矮凳：圆润轮廓、滚边与黄铜底圈 ----
    px2, py2 = -10.35, 2.35
    sweep("pouf", "felt", (px2, py2, 0), [
        (0, 0, .03, .20),
        (0, 0, .06, .265),
        (0, 0, .17, .285),
        (0, 0, .30, .288),
        (0, 0, .385, .262),
        (0, 0, .43, .17),
        (0, 0, .45, .075),
        (0, 0, .456, .012),
    ], sides=40, steps=4, cap_start=True, cap_end=True)
    torus("pouf_trim", "trim", (px2, py2, .385), "z", .262, .011, sides=8, steps=48)
    tube("pouf_trim", "trim", (px2, py2, .448), (px2, py2, .462), .024, .008, sides=14)
    torus("brass_fittings", "brass", (px2, py2, .034), "z", .205, .011, sides=8, steps=40)
    collider("pouf", (px2, py2, .25), (.62, .62, .5))

    # ---- 青瓷落地花瓶与干枝 ----
    vx, vy = -11.32, 3.12
    sweep("vase", "celadon", (vx, vy, 0), [
        (0, 0, 0, .105),
        (0, 0, .02, .155),
        (0, 0, .15, .225),
        (0, 0, .33, .245),
        (0, 0, .49, .185),
        (0, 0, .57, .10),
        (0, 0, .61, .088),
        (0, 0, .648, .112),
    ], sides=36, steps=4, cap_start=True)
    torus("vase_band", "trim", (vx, vy, .335), "z", .244, .009, sides=8, steps=44)
    collider("vase", (vx, vy, .42), (.52, .52, .85))
    origin_b = (vx, vy, .60)
    spine_count = 0

    def spray(az, pairs, leaf_part):
        ca, sa = math.cos(az), math.sin(az)
        world = [(r * ca, r * sa, z, rad) for r, z, rad in pairs]
        sweep("branch", "branch", origin_b, world, binormal=(-sa, ca, 0.0), sides=8, steps=4)
        total = (len(world) - 1) * 4
        t = 1.2
        index = spine_count
        while t <= total - .25:
            x, y, z, _ = catmull(world, t)
            x2, y2, z2, _ = catmull(world, min(t + .3, total))
            tx, ty, tz = x2 - x, y2 - y, z2 - z
            ln = math.hypot(tx, ty, tz) or 1
            tx, ty, tz = tx / ln, ty / ln, tz / ln
            nxx, nyy, nzz = ty * 0 - tz * ca, tz * (-sa) - tx * 0, tx * ca - ty * (-sa)
            norm = math.hypot(nxx, nyy, nzz) or 1
            nxx, nyy, nzz = nxx / norm, nyy / norm, nzz / norm
            ang = .74 if index % 2 == 0 else -.74
            c2, s2 = math.cos(ang), math.sin(ang)
            dx, dy, dz = tx * c2 + nxx * s2, ty * c2 + nyy * s2, tz * c2 + nzz * s2
            ox, oy, oz = -tx * s2 + nxx * c2, -ty * s2 + nyy * c2, -tz * s2 + nzz * c2
            length = .09 * (1 - .28 * t / total) + .014
            width = .03
            bx_, by_, bz_ = origin_b[0] + x, origin_b[1] + y, origin_b[2] + z
            tip = (bx_ + dx * length, by_ + dy * length, bz_ + dz * length)
            mid = length * .42
            left = (bx_ + dx * mid + ox * width, by_ + dy * mid + oy * width, bz_ + dz * mid + oz * width)
            right = (bx_ + dx * mid - ox * width, by_ + dy * mid - oy * width, bz_ + dz * mid - oz * width)
            leaf = parts.get(leaf_part)
            if leaf is None:
                mat = "foliage" if leaf_part == "foliage_a" else "foliage2"
                leaf = part(leaf_part, mat, origin_b)
            ch = leaf.chart(.06, .09)
            nx_ = (left[1] - by_) * (tip[2] - bz_) - (left[2] - bz_) * (tip[1] - by_)
            ny_ = (left[2] - bz_) * (tip[0] - bx_) - (left[0] - bx_) * (tip[2] - bz_)
            nz_ = (left[0] - bx_) * (tip[1] - by_) - (left[1] - by_) * (tip[0] - bx_)
            if abs(nx_) > 1e-6:
                flip = nx_ < 0
            else:
                flip = nz_ < 0
            if flip:
                leaf.face(((bx_, by_, bz_), right, tip, left), ch, QUAD)
            else:
                leaf.face(((bx_, by_, bz_), left, tip, right), ch, QUAD)
            index += 1
            t += .72
        return index

    spine_count = spray(-0.52, [(0, 0, .010), (.02, .22, .009), (.07, .45, .008), (.13, .68, .007),
                                (.20, .86, .005), (.30, 1.02, .003)], "foliage_a")
    spine_count = spray(0.22, [(0, 0, .009), (-.03, .18, .008), (-.05, .38, .007), (-.04, .58, .006),
                               (-.01, .76, .005), (.04, .90, .004), (.11, 1.02, .003)], "foliage_b")
    spine_count = spray(0.95, [(0, 0, .008), (.02, .15, .008), (.06, .30, .007), (.13, .43, .006),
                               (.22, .52, .005), (.31, .60, .003)], "foliage_a")
    spine_count = spray(1.95, [(0, 0, .008), (-.02, .14, .007), (-.05, .27, .006), (-.10, .40, .005),
                               (-.16, .50, .004), (-.20, .58, .003)], "foliage_b")

    # ---- 复古挂钟（左侧墙面）：黄铜圈、米白钟面、刻度与指针 ----
    wy, wz = 2.72, 2.28
    torus("clock", "brass", (back_x + .024, wy, wz), "x", .225, .019, sides=10, steps=56)
    tube("clock_face", "clockface", (back_x + .01, wy, wz), (back_x + .022, wy, wz), .21, sides=48)
    tube("brass_fittings", "brass", (back_x + .026, wy, wz), (back_x + .04, wy, wz), .016, .010, sides=16)
    marks = part("clock_marks", "bronze", (back_x + .026, wy, wz))
    ch = marks.chart(.5, .5)

    def clock_quad(angle, r1, r2, half, x):
        ty_, tz_ = math.sin(angle), math.cos(angle)
        oy_, oz_ = math.cos(angle), -math.sin(angle)
        pts = []
        for rr, ss in ((r1, 1), (r2, 1), (r2, -1), (r1, -1)):
            pts.append((x, wy + ty_ * rr + oy_ * half * ss, wz + tz_ * rr + oz_ * half * ss))
        marks.face(pts, ch, QUAD)

    def clock_hand(angle, length, w0, w1, x):
        ty_, tz_ = math.sin(angle), math.cos(angle)
        oy_, oz_ = math.cos(angle), -math.sin(angle)
        pts = []
        for rr, ss in ((-.028, w0), (length, w1), (length, -w1), (-.028, -w0)):
            pts.append((x, wy + ty_ * rr + oy_ * ss, wz + tz_ * rr + oz_ * ss))
        marks.face(pts, ch, QUAD)

    for i in range(12):
        angle = TAU * i / 12
        if i % 3 == 0:
            clock_quad(angle, .162, .19, .0065, back_x + .025)
        else:
            clock_quad(angle, .173, .19, .0035, back_x + .025)
    clock_hand(TAU * (10.17 / 12), .112, .0085, .003, back_x + .0265)
    clock_hand(TAU * (10 / 60), .165, .0062, .0022, back_x + .031)

    # ---- 装饰画（右侧墙面，画芯由 Three.js 用 Canvas 绘制） ----
    for index, frame_y in enumerate((-2.55, -3.25), start=1):
        fz = 1.98
        for s in (-1, 1):
            box("poster_frames", "walnut", (back_x + .018, frame_y + s * .245, fz), (.036, .05, .70), density=.5)
            box("poster_frames", "walnut", (back_x + .018, frame_y, fz + s * .325), (.036, .44, .05), density=.5)
        frame = part("poster_%d" % index, "porcelain", (back_x + .02, frame_y, fz))
        frame.face([(back_x + .026, frame_y + (u - .5) * .45, fz + (v - .5) * .62) for u, v in QUAD],
                   frame.chart(.45, .62))

    # ---- 后墙壁灯 ----
    for sy in (-1, 1):
        y = sy * 1.25
        box("sconce_plate", "brass", (back_x + .012, y, 2.12), (.024, .09, .16), density=.5)
        tube("sconce_arm", "brass", (back_x + .02, y, 2.10), (back_x + .13, y, 2.15), .011, sides=10)
        tube("sconce_arm", "brass", (back_x + .112, y, 2.14), (back_x + .13, y, 2.158), .03, .04, sides=18)
        tube("sconce_glow", "amber", (back_x + .13, y, 2.15), (back_x + .13, y, 2.29), .036, .05, sides=20)

    # ---- 吊灯：吸顶盘、拉杆、花形灯罩与灯泡 ----
    px = gx + .30
    tube("pendant_cord", "rail", (px, 0, HEIGHT), (px, 0, HEIGHT - .33), .0075, sides=10)
    tube("brass_fittings", "brass", (px, 0, HEIGHT), (px, 0, HEIGHT - .02), .026, .064, sides=24)
    sweep("pendant_shade", "brass", (px, 0, 0), [
        (0, 0, HEIGHT - .33, .02),
        (0, 0, HEIGHT - .36, .038),
        (0, 0, HEIGHT - .40, .076),
        (0, 0, HEIGHT - .445, .112),
        (0, 0, HEIGHT - .466, .122),
    ], sides=36, steps=4)
    torus("pendant_shade", "brass", (px, 0, HEIGHT - .468), "z", .122, .008, sides=8, steps=40)
    tube("pendant_glow", "amber", (px, 0, HEIGHT - .44), (px, 0, HEIGHT - .47), .05, .04, sides=22)
    tube("pendant_glow", "amber", (px, 0, HEIGHT - .47), (px, 0, HEIGHT - .515), .04, .018, sides=22)
    tube("pendant_glow", "amber", (px, 0, HEIGHT - .515), (px, 0, HEIGHT - .528), .018, .006, sides=18)


def light(name, kind, origin, target, watts, color, size):
    data = bpy.data.lights.new(name, kind)
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = origin
    obj.rotation_euler = (Vector(target) - Vector(origin)).to_track_quat("-Z", "Y").to_euler()
    data.energy, data.color = watts, color
    if kind == "AREA":
        data.shape, data.size = "DISK", size
    elif kind == "SPOT":
        data.spot_size, data.spot_blend = math.radians(87), .85
        data.shadow_soft_size = size
    elif kind == "SUN":
        data.angle = math.radians(size)
    elif kind == "POINT":
        data.shadow_soft_size = size


def illumination():
    # 低角度阳光在地面产生窗格斜影。灯光对象只参与烘焙。
    light("sunrise", "SUN", (END + 1, 0, 3), (END, -.32, 2.69), 11.2, (1, .84, .64), .55)
    light("sky", "AREA", (END + .18, 0, 1.81), (0, 0, .95), 170, (.78, .89, 1), 4.2)
    for i in (-1, 0, 1):
        x = i * LENGTH / 3.2
        light(f"fill_{i}", "AREA", (x, 0, HEIGHT - .06), (x, 0, 0), 103, (.94, .96, 1), 3.8)
    # 音乐角：顶面补光 + 打向留声机的重点灯。
    light("back_fill", "AREA", (-END - BACK / 2, 0, HEIGHT - .06), (-END - BACK / 2, 0, 0),
          94, (.97, .9, .8), 3.2)
    light("back_accent", "SPOT", (-END - BACK + .64, 0, HEIGHT - .5), (-END - BACK + .44, 0, 1.05),
          62, (1, .82, .6), .05)
    # 两侧角落的小暖光，照亮青瓷花瓶、干枝、丝绒矮凳与唱片柜。
    light("corner_vase", "POINT", (-10.95, 2.75, 2.15), (-10.95, 2.75, 2.15), 22, (1, .85, .66), .25)
    light("corner_cabinet", "POINT", (-10.95, -2.75, 2.15), (-10.95, -2.75, 2.15), 18, (1, .85, .66), .25)


def pack():
    """按世界尺寸给各表面分配 texel，固定像素间距可防止跨岛串色。"""
    all_charts = [c for p in parts.values() if p.bake for c in p.charts]
    all_charts.sort(key=lambda i: (-i.h, -i.w))
    for scale in range(100, 8, -2):
        shelves = []
        bottom = 0
        for c in all_charts:
            w = max(3, math.ceil(c.w * scale)) + 2 * PAD
            h = max(3, math.ceil(c.h * scale)) + 2 * PAD
            if w > RES:
                break
            row = next((r for r in shelves if r[0] + w <= RES), None)
            if not row:
                row = [0, bottom]
                shelves.append(row)
                bottom += h
            if bottom > RES:
                break
            c.x, c.y = row[0] + PAD, row[1] + PAD
            c.dx, c.dy = w - 2 * PAD, h - 2 * PAD
            row[0] += w
        else:
            print(f"Atlas: {len(all_charts)} charts, {scale} px/m, {bottom} rows", flush=True)
            return
    raise ValueError("图集空间不足")


def mesh_object(name, vertices, faces, uv, uv1=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    for uv_name, coordinates in (("UVMap", uv), ("Lightmap", uv1)):
        if coordinates is not None:
            layer = mesh.uv_layers.new(name=uv_name)
            layer.data.foreach_set("uv", np.asarray(coordinates, np.float32).ravel())
    mesh.uv_layers.active_index = 0
    mesh.uv_layers[0].active_render = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def bake(samples, folder):
    """整室临时合并，一次烘焙包含所有静态表面，避免每对象重建 BVH。"""
    pack()
    vertices, faces, uv, uv1, slots, indices = [], [], [], [], [], []
    for p in parts.values():
        if not p.bake:
            continue
        if p.material not in slots:
            slots.append(p.material)
        indices.extend([slots.index(p.material)] * len(p.faces))
        offset = len(vertices)
        faces.extend(tuple(i + offset for i in f) for f in p.faces)
        vertices.extend(p.vertices)
        uv.extend(p.uv)
        uv1.extend(p.uv1())
    obj = mesh_object("bake_proxy", vertices, faces, uv, uv1)
    image = bpy.data.images.new("Irradiance", width=RES, height=RES, float_buffer=True, alpha=True)
    try:
        for name in slots:
            mat = bpy.data.materials[name].copy()
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            mat.node_tree.nodes.active = node
            obj.data.materials.append(mat)
        obj.data.polygons.foreach_set("material_index", np.array(indices, np.int32))
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        scene = bpy.context.scene
        scene.render.engine = "CYCLES"
        scene.cycles.samples = samples
        scene.cycles.seed = SEED
        scene.cycles.max_bounces = 3
        scene.cycles.diffuse_bounces = 3
        scene.cycles.use_adaptive_sampling = False
        scene.cycles.use_denoising = True
        scene.world = bpy.data.worlds.new("Dawn")
        scene.world.color = (.26, .33, .42)
        print(f"Baking {RES} x {RES} at {samples} spp", flush=True)
        status = bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"},
                                     margin=PAD, margin_type="EXTEND", uv_layer="Lightmap",
                                     use_clear=True, use_selected_to_active=False)
        if "FINISHED" not in status:
            raise RuntimeError("Cycles bake cancelled")
        data = np.empty(RES * RES * 4, np.float32)
        image.pixels.foreach_get(data)
        colors = data.reshape(RES, RES, 4)[:, :, :3].copy()
        # 小半径保边滤波，减小少量采样下的间接光噪声。
        median = np.median(colors[colors[:, :, 1] > .01, 1])
        if not np.isfinite(median) or median < .001:
            raise RuntimeError("Lightmap empty")
        for axis in (0, 1, 0, 1):
            smooth = colors.copy()
            norm = np.ones((RES, RES, 1), np.float32)
            for shift in (-1, 1):
                other = np.roll(colors, shift, axis=axis)
                weight = .9 / (1 + ((other[:, :, 1:2] - colors[:, :, 1:2]) / (.88*median)) ** 2)
                smooth += other * weight
                norm += weight
            colors = smooth / norm
        # 大面积漫反射区的第二次平滑单独逐岛执行，避免相邻表面的颜色渗入。
        for p in parts.values():
            for c in p.charts:
                if min(c.dx, c.dy) < 50:
                    continue
                patch = colors[c.y:c.y + c.dy, c.x:c.x + c.dx]
                radius = 5 if p.name == "ceiling" else 2
                for axis in (0, 1, 0, 1):
                    # 交换轴后只沿第一维计算对称窗口均值，首尾像素向外复制。
                    view = patch.swapaxes(0, axis)
                    padded = np.pad(view, ((radius+1, radius), (0, 0), (0, 0)), mode="edge")
                    sums = padded.cumsum(axis=0)
                    width = 2*radius + 1
                    blur = ((sums[width:] - sums[:-width]) / width).swapaxes(0, axis)
                    difference = (blur[:, :, 1:2] - patch[:, :, 1:2]) / (.44 * median)
                    patch += (blur - patch) / (1 + difference**4)
        # 略微中和木地板的多次反射，保留暖色光。
        colors = .67 * colors + .33 * colors[:, :, 1:2]
        peak = max(float(np.percentile(colors[:, :, 0], 99.6)), float(median) * 2)
        center = []
        for p in parts.values():
            if p.name.startswith("panel_") or p.name in {"oak_floor", "ceiling"}:
                c = max(p.charts, key=lambda item: item.w * item.h)
                values = colors[c.y:c.y + c.dy, c.x:c.x + c.dx, 1]
                print(f"{p.name} p10,50,90: {np.percentile(values, [10,50,90])}", flush=True)
                if p.name.startswith("panel_"):
                    center.append(np.median(values))
        image_from_linear("lightmap", colors / peak, OUTPUT)
        # Three.js Lambert BRDF 会再乘以 1/pi，恢复图集归一化之前的范围。
        scale = round(.85 * math.pi * peak / float(np.median(center)), 3)
        print(f"lightScale={scale}, peak={peak:.3f}, median={median:.3f}", flush=True)
        return scale
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.images.remove(image)


def export(scale):
    for p in parts.values():
        xyz = Vector(p.center)
        obj = mesh_object(p.name, [Vector(x) - xyz for x in p.vertices],
                          p.faces, p.uv, p.uv1() if scale and p.bake else None)
        # 号角由独立 UV 面片组成，按几何位置平均法线，保留接缝两侧相同的反光。
        if p.name in {"gramophone_horn", "gramophone_bell", "gramophone_lip", "gramophone_seams"}:
            mesh = obj.data
            keys = [tuple(round(x, 6) for x in v) for v in p.vertices]
            normals = {}
            for poly in mesh.polygons:
                for index in poly.vertices:
                    normals.setdefault(keys[index], Vector((0,0,0)))
                    normals[keys[index]] += poly.normal
                poly.use_smooth = True
            mesh.normals_split_custom_set_from_vertices([normals[k].normalized() for k in keys])
        obj.location = xyz
        obj.data.materials.append(bpy.data.materials[p.material])
        for name, value in p.extras.items():
            obj[name] = value
    spawn = bpy.data.objects.new("spawn", None)
    bpy.context.collection.objects.link(spawn)
    spawn.location = (-END + .65, 0, 1.60)
    spawn.rotation_euler.z = -math.pi / 2
    if scale:
        spawn["lightmap"] = "lightmap.png"
        spawn["lightScale"] = scale
    filename = OUTPUT / "room.glb"
    bpy.ops.export_scene.gltf(filepath=str(filename), export_format="GLB",
                              export_apply=True, export_yup=True, export_extras=True,
                              export_texcoords=True, export_lights=False, export_cameras=False)
    with filename.open("rb") as fp:
        fp.seek(12)
        size, kind = struct.unpack("<II", fp.read(8))
        gltf = json.loads(fp.read(size))
    triangles = sum(gltf["accessors"][p["indices"]]["count"] // 3
                    for mesh in gltf["meshes"] for p in mesh["primitives"])
    assert triangles < 150000 and filename.stat().st_size < 15000000, "导出超出复杂度或文件预算"
    nodes = {node["name"]: node for node in gltf["nodes"]}
    assert "spawn" in nodes and not gltf.get("cameras")
    for month in range(1, 13):
        key = f"panel_{month:02d}"
        assert nodes[key]["extras"]["month"] == month
        assert f"title_{month:02d}" in nodes and "collider_" + key in nodes
        prim = gltf["meshes"][nodes[key]["mesh"]]["primitives"][0]
        attrs = prim["attributes"]
        position = gltf["accessors"][attrs["POSITION"]]
        size = np.subtract(position["max"], position["min"])
        assert np.allclose(size, [PANEL_W, PANEL_H, PANEL_T]), f"{key} 导出尺寸或方向错误"
        assert scale is None or "TEXCOORD_1" in attrs, f"{key} 缺少第二套 UV"
    print(f"GLB: {filename} | {triangles} triangles | {filename.stat().st_size} bytes | "
          + ("Cycles" if scale else "realtime"), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-bake", action="store_true")
    parser.add_argument("--samples", type=int, default=48)
    options = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="annual-room-") as temp:
        folder = Path(temp)
        surfaces(folder)
        architecture()
        exhibits()
        bench(-2.6, AISLE/2 + .35)
        bench(2.6, -AISLE/2 - .35)
        gramophone()
        lounge()
        illumination()
        scale = None
        if not options.no_bake:
            try:
                scale = bake(max(1, options.samples), folder)
            except Exception as exc:
                print("Cycles bake failed, enabling realtime lights:", repr(exc), flush=True)
        export(scale)


if __name__ == "__main__":
    main()

