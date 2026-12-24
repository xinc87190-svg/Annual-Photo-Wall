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
    box("oak_floor", "oak", (0, 0, -.04), (LENGTH, WIDTH, .08), only=3, density=1.34)
    box("ceiling", "plaster", (0, 0, HEIGHT + .04), (LENGTH, WIDTH, .08), only=-3, density=.65)
    for s in (-1, 1):
        wall = (0, s * (SIDE + .05), HEIGHT / 2)
        box("walls", "plaster", wall, (LENGTH, .1, HEIGHT), only=-2 * s)
        collider("wall_" + ("left" if s == 1 else "right"), wall, (LENGTH, .1, HEIGHT))
        box("skirting", "walnut", (0, s * (SIDE - .018), .077), (LENGTH, .036, .154), density=.56)
        box("inlay", "brass", (0, s * (SIDE - .039), .137), (LENGTH, .008, .009), density=.36)
        box("coving", "porcelain", (0, s * (SIDE - .06), HEIGHT - .08), (LENGTH, .12, .16), density=.4)
        box("cove_glow", "amber", (0, s * (SIDE - .076), HEIGHT - .167), (LENGTH, .027, .014), density=.22)
        collider("end_" + ("window" if s == 1 else "entry"),
                 (s * (END + .05), 0, HEIGHT / 2), (.1, WIDTH, HEIGHT))

    box("walls", "plaster", (-END - .05, 0, HEIGHT / 2), (.1, WIDTH, HEIGHT), only=1)
    box("skirting", "walnut", (-END + .016, 0, .077), (.032, WIDTH, .154), density=.44)
    for j in range(-12, 13):
        box("entry_slats", "walnut", (-END + .025, j * .116, HEIGHT / 2),
            (.05, .076, HEIGHT), front=1, density=.46)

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


def illumination():
    # 低角度阳光在地面产生窗格斜影。灯光对象只参与烘焙。
    light("sunrise", "SUN", (END + 1, 0, 3), (END, -.32, 2.69), 11.2, (1, .84, .64), .55)
    light("sky", "AREA", (END + .18, 0, 1.81), (0, 0, .95), 170, (.78, .89, 1), 4.2)
    for i in (-1, 0, 1):
        x = i * LENGTH / 3.2
        light(f"fill_{i}", "AREA", (x, 0, HEIGHT - .06), (x, 0, 0), 103, (.94, .96, 1), 3.8)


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
