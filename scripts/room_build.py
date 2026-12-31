#!/usr/bin/env python3
"""Build the mesh gallery room assets for the Janisour site.

Outputs:
  models/gallery.glb        optimised Richard's Art Gallery (art removed, west doorway cut)
  models/gallery_annex.glb  Sculta-generated ring hallways + connectors
  models/annex.sculta       the Sculta-Pipe source for the annex (for editing)
  data/rooms.json           rooms config with the single 'richards' gallery + wall slots

Input: the Sketchfab GLB (Richard's Art Gallery - Audio Tour by shinymagic, CC-BY 4.0).
Usage: python3 scripts/room_build.py /path/to/richards_art_gallery.glb
Requires: sculta binary (SCULTA_BIN env or /home/service/development/sculta/target/release/sculta)
          and npx gltf-transform (installed in gallery/).
"""
import json, math, os, struct, subprocess, sys, numpy as np

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else "/home/service/.hermes/profiles/robertbrucepollockjr_gmail_com/attachments/richards_art_gallery_-_audio_tour-2.glb"
SCULTA = os.environ.get("SCULTA_BIN", "/home/service/development/sculta/target/release/sculta")
MODELS = os.path.join(BASE, "models")
os.makedirs(MODELS, exist_ok=True)

# ------------------------------------------------------------------ GLB helpers
def read_glb(path):
    data = bytearray(open(path, "rb").read())
    clen, _ = struct.unpack_from("<II", data, 12)
    js = json.loads(bytes(data[20:20 + clen]))
    return data, js, 20 + clen + 8

def write_glb(path, js, bin_chunk_and_header):
    jb = json.dumps(js, separators=(",", ":")).encode("utf-8")
    jb += b" " * ((4 - len(jb) % 4) % 4)
    out = bytearray(b"glTF" + struct.pack("<II", 2, 12 + 8 + len(jb) + len(bin_chunk_and_header)))
    out += struct.pack("<II", len(jb), 0x4E4F534A) + jb + bin_chunk_and_header
    open(path, "wb").write(out)

def node_matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"], dtype=float).reshape(4, 4).T
    m = np.eye(4)
    t = n.get("translation", [0, 0, 0]); q = n.get("rotation", [0, 0, 0, 1]); s = n.get("scale", [1, 1, 1])
    x, y, z, w = q
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    m[:3, :3] = R @ np.diag(s); m[:3, 3] = t
    return m

def edit_base(src, work):
    data, js, bin_start = read_glb(src)
    nodes, meshes, mats = js["nodes"], js["meshes"], js["materials"]
    world = {}
    def walk(i, pm):
        m = pm @ node_matrix(nodes[i]); world[i] = m
        for c in nodes[i].get("children", []): walk(c, m)
    for r in js["scenes"][js.get("scene", 0)]["nodes"]: walk(r, np.eye(4))
    # 1. drop the original pencil-drawing artworks + the closed east door leaf
    art_mats = {m["name"] for m in mats if any(k in m["name"].lower() for k in ("manual_bake", "manuel_bake", "manual bake", "jake_manua"))}
    remove = {i for i, n in enumerate(nodes) if "mesh" in n and mats[meshes[n["mesh"]]["primitives"][0]["material"]]["name"] in art_mats}
    for n in nodes:
        if "children" in n: n["children"] = [c for c in n["children"] if c not in remove]
    for sc in js["scenes"]:
        sc["nodes"] = [c for c in sc.get("nodes", []) if c not in remove]
    # 2. drop animation (5.8 MB of subtle idle motion, not needed for the gallery)
    js["animations"] = []
    # 3. cut a doorway in Building C's west wall (x ~ -12.7, z +-0.85, y 0..2.4)
    tgt = next(i for i, n in enumerate(nodes) if n.get("name") == "Building C_Walls_0")
    pr = meshes[nodes[tgt]["mesh"]]["primitives"][0]
    def acc(i):
        a = js["accessors"][i]; bv = js["bufferViews"][a["bufferView"]]
        comp = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}[a["componentType"]]
        ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
        dt = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]]
        off = bin_start + bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        return a, off, dt, ncomp
    pa, o_pos, dt_pos, nc = acc(pr["attributes"]["POSITION"])
    pos = np.frombuffer(data, dtype=dt_pos, count=pa["count"] * nc, offset=o_pos).reshape(-1, 3)
    Pw = (np.c_[pos, np.ones(len(pos))] @ world[tgt].T)[:, :3]
    ia, o_idx, dt_idx, _ = acc(pr["indices"])
    idx = np.frombuffer(data, dtype=dt_idx, count=ia["count"], offset=o_idx).reshape(-1, 3)
    T = Pw[idx]
    cent = T.mean(axis=1)
    inside = (cent[:, 0] < -12.25) & (np.abs(cent[:, 2]) < 0.86) & (cent[:, 1] < 2.36)
    anyv = ((T[:, :, 0] < -12.3) & (np.abs(T[:, :, 2]) < 0.80) & (T[:, :, 1] < 2.28)).any(axis=1)
    idx2 = idx[~(inside | anyv)]
    nb = idx2.astype(dt_idx).tobytes()
    data[o_idx:o_idx + len(nb)] = nb
    ia["count"] = len(idx2) * 3
    write_glb(work, js, bytes(data[20 + struct.unpack_from("<II", data, 12)[0]:]))

# ------------------------------------------------------------------ annex layout (world: x east, z south, y up)
H = 3.0; T = 0.14
XW, XE, ZN, ZS = -16.0, 32.0, -11.0, 11.0
half = 1.3
ox0, ox1 = XW - half, XE + half
oz0, oz1 = ZN - half, ZS + half
ix0, ix1 = XW + half, XE - half
iz0, iz1 = ZN + half, ZS - half
CW = 0.85

def build_annex():
    parts = []
    def box(name, x0, x1, y0, y1, z0, z1, mat):
        parts.append((name, x0, x1, y0, y1, z0, z1, mat))
    for nm, x0, x1, z0, z1 in [
        ("floor_n", ox0, ox1, oz0, iz0), ("floor_s", ox0, ox1, iz1, oz1),
        ("floor_w", ox0, ix0, iz0, iz1), ("floor_e", ix1, ox1, iz0, iz1),
        ("floor_ce", 16.40, ix1, -CW, CW), ("floor_cw", ix0, -12.50, -CW, CW)]:
        box(nm, x0, x1, -0.10, 0.0, z0, z1, "annex_floor")
        box("ceil_" + nm[6:], x0, x1, H, H + 0.10, z0, z1, "annex_ceiling")
    box("wall_o_n", ox0 - T, ox1 + T, 0, H, oz0 - T, oz0, "annex_wall")
    box("wall_o_s", ox0 - T, ox1 + T, 0, H, oz1, oz1 + T, "annex_wall")
    box("wall_o_w", ox0 - T, ox0, 0, H, oz0 - T, oz1 + T, "annex_wall")
    box("wall_o_e", ox1, ox1 + T, 0, H, oz0 - T, oz1 + T, "annex_wall")
    box("wall_i_n", ix0, ix1, 0, H, iz0 - T, iz0, "annex_wall")
    box("wall_i_s", ix0, ix1, 0, H, iz1, iz1 + T, "annex_wall")
    box("wall_i_w_n", ix0 - T, ix0, 0, H, iz0, -CW, "annex_wall")
    box("wall_i_w_s", ix0 - T, ix0, 0, H, CW, iz1, "annex_wall")
    box("wall_i_w_top", ix0 - T, ix0, 2.4, H, -CW, CW, "annex_wall")
    box("wall_i_e_n", ix1, ix1 + T, 0, H, iz0, -CW, "annex_wall")
    box("wall_i_e_s", ix1, ix1 + T, 0, H, CW, iz1, "annex_wall")
    box("wall_i_e_top", ix1, ix1 + T, 2.4, H, -CW, CW, "annex_wall")
    box("wall_ce_n", 16.40, ix1, 0, H, -CW - T, -CW, "annex_wall")
    box("wall_ce_s", 16.40, ix1, 0, H, CW, CW + T, "annex_wall")
    box("wall_cw_n", ix0, -12.50, 0, H, -CW - T, -CW, "annex_wall")
    box("wall_cw_s", ix0, -12.50, 0, H, CW, CW + T, "annex_wall")
    # door collars (seal the cut in room C & frame room A's existing east door)
    box("collar_w_jn", -13.05, -12.35, 0, 2.4, -1.02, -CW, "annex_wall")
    box("collar_w_js", -13.05, -12.35, 0, 2.4, CW, 1.02, "annex_wall")
    box("collar_w_top", -13.05, -12.35, 2.4, H, -1.02, 1.02, "annex_wall")
    box("collar_e_jn", 16.28, 16.55, 0, 2.34, -1.00, -0.86, "annex_wall")
    box("collar_e_js", 16.28, 16.55, 0, 2.34, 0.86, 1.00, "annex_wall")
    box("collar_e_top", 16.28, 16.55, 2.34, H, -1.00, 1.00, "annex_wall")
    box("thr_w", -13.05, -12.35, 0.0, 0.02, -CW, CW, "annex_trim")
    box("thr_e", 16.28, 16.55, 0.0, 0.02, -CW, CW, "annex_trim")
    box("thr_rw", ix0 - T, ix0, 0.0, 0.02, -CW, CW, "annex_trim")
    box("thr_re", ix1, ix1 + T, 0.0, 0.02, -CW, CW, "annex_trim")
    SK, SH = 0.035, 0.13
    for nm, x0, x1, z0, z1 in [
        ("sk_o_n", ox0, ox1, oz0, oz0 + SK), ("sk_o_s", ox0, ox1, oz1 - SK, oz1),
        ("sk_o_w", ox0, ox0 + SK, oz0, oz1), ("sk_o_e", ox1 - SK, ox1, oz0, oz1),
        ("sk_i_n", ix0, ix1, iz0 - SK, iz0), ("sk_i_s", ix0, ix1, iz1, iz1 + SK),
        ("sk_i_w_n", ix0 - SK, ix0, iz0, -CW), ("sk_i_w_s", ix0 - SK, ix0, CW, iz1),
        ("sk_i_e_n", ix1, ix1 + SK, iz0, -CW), ("sk_i_e_s", ix1, ix1 + SK, CW, iz1),
        ("sk_ce_n", 16.40, ix1, -CW, -CW + SK), ("sk_ce_s", 16.40, ix1, CW - SK, CW),
        ("sk_cw_n", ix0, -12.5, -CW, -CW + SK), ("sk_cw_s", ix0, -12.5, CW - SK, CW)]:
        box(nm, x0, x1, 0, SH, z0, z1, "annex_trim")
    def lights(prefix, x0, x1, z0, z1, axis, step=3.2, w=0.16, l=0.6):
        if axis == "x":
            c = (z0 + z1) / 2; n = max(1, int((x1 - x0 - 1) / step) + 1)
            for i in range(n):
                cx = x0 + (x1 - x0) * (i + 0.5) / n
                box("light_%s_%d" % (prefix, i), cx - l / 2, cx + l / 2, H - 0.02, H, c - w / 2, c + w / 2, "annex_light")
        else:
            c = (x0 + x1) / 2; n = max(1, int((z1 - z0 - 1) / step) + 1)
            for i in range(n):
                cz = z0 + (z1 - z0) * (i + 0.5) / n
                box("light_%s_%d" % (prefix, i), c - w / 2, c + w / 2, H - 0.02, H, cz - l / 2, cz + l / 2, "annex_light")
    lights("ring_n", ox0 + 1.2, ox1 - 1.2, oz0, iz0, "x")
    lights("ring_s", ox0 + 1.2, ox1 - 1.2, iz1, oz1, "x")
    lights("ring_w", ox0, ix0, iz0 + 1, iz1 - 1, "z")
    lights("ring_e", ix1, ox1, iz0 + 1, iz1 - 1, "z")
    lights("ce", 17.4, ix1 - 0.4, -CW, CW, "x", step=2.6)
    lights("cw", ix0 + 0.3, -13.0, -CW, CW, "x", step=2.0)
    colors = {"annex_wall": (0.93, 0.92, 0.89), "annex_floor": (0.23, 0.17, 0.14),
              "annex_ceiling": (0.96, 0.96, 0.95), "annex_trim": (0.12, 0.10, 0.09), "annex_light": (1.0, 0.95, 0.85)}
    lines = []
    for name, x0, x1, y0, y1, z0, z1, mat in parts:
        sx, sy, sz = x1 - x0, z1 - z0, y1 - y0
        cx, cy_s, cz_s = (x0 + x1) / 2, -(z0 + z1) / 2, (y0 + y1) / 2
        r, g, b = colors[mat]
        emit = ", emissive=(1.0,0.95,0.85)" if mat == "annex_light" else ""
        lines.append('%s = box(%.3f, %.3f, %.3f) | move(%.3f, %.3f, %.3f) | mat("%s", color=(%s,%s,%s), roughness=0.9%s)'
                     % (name, sx, sy, sz, cx, cy_s, cz_s, mat, r, g, b, emit))
    open(os.path.join(MODELS, "annex.sculta"), "w").write("\n".join(lines) + "\n")
    subprocess.run([SCULTA, "eval", "--strict", "--scene", "--out", os.path.join(MODELS, "gallery_annex.glb"),
                    os.path.join(MODELS, "annex.sculta")], check=True)

# ------------------------------------------------------------------ slots
def wall_defs():
    """Valid, prop-free wall space in the gallery (identified offline from the geometry).
    line: a -> b (direction), inward normal n, y band, pad at both ends.
    arc: centre c, radius r, angles a0 -> a1 (degrees, +x toward +z), inward radial normal."""
    walls = []
    # Room A (true circle centre/radius; arcs exclude the east door, west corridor opening,
    # the curtain + spotlights at ~90-122 deg and the plant at ~190-215 deg)
    A = [12.37, -0.102]
    for idx, (a0, a1) in enumerate([(25, 84), (126, 166), (226, 336)], 1):
        walls.append({"id": "roomA_%d" % idx, "type": "arc", "c": A, "r": 3.972, "a0": a0, "a1": a1,
                      "y0": 0.55, "y1": 2.45, "pad": 0.35, "kind": "room"})
    # Original corridor walls (measured surfaces z=-0.981 and z=+0.788; north wall split around a projection piece)
    walls.append({"id": "corr_s", "type": "line", "a": [8.0, 0.788], "b": [-4.3, 0.788], "n": [0, -1],
                  "y0": 0.55, "y1": 2.45, "pad": 0.65, "kind": "corridor"})
    walls.append({"id": "corr_n1", "type": "line", "a": [8.0, -0.981], "b": [2.55, -0.981], "n": [0, 1],
                  "y0": 0.55, "y1": 2.45, "pad": 0.65, "kind": "corridor"})
    walls.append({"id": "corr_n2", "type": "line", "a": [-0.05, -0.981], "b": [-4.3, -0.981], "n": [0, 1],
                  "y0": 0.55, "y1": 2.45, "pad": 0.65, "kind": "corridor"})
    # Room C (true circle; arcs exclude the east opening, fern plant at ~5-30 deg and curtain at ~52-82 deg)
    C = [-8.796, -0.082]
    for idx, (a0, a1) in enumerate([(32, 48), (84, 342)], 1):
        walls.append({"id": "roomC_%d" % idx, "type": "arc", "c": C, "r": 3.948, "a0": a0, "a1": a1,
                      "y0": 0.55, "y1": 2.45, "pad": 0.35, "kind": "room"})
    # Annex (Sculta ring + connectors) in walking order from Room C's west door:
    def ln(_id, a, b, n, pad=0.55):
        walls.append({"id": _id, "type": "line", "a": a, "b": b, "n": n, "y0": 0.48, "y1": 2.52, "pad": pad, "kind": "annex"})
    ln("conn_w_n", [-14.7, -0.85], [-12.5, -0.85], [0, 1])
    ln("conn_w_s", [-14.7, 0.85], [-12.5, 0.85], [0, -1])
    ln("ring_inner_w_n", [-14.7, -0.85], [-14.7, -9.7], [-1, 0])
    ln("ring_inner_w_s", [-14.7, 0.85], [-14.7, 9.7], [-1, 0])
    ln("ring_outer_w", [-17.3, -12.3], [-17.3, 12.3], [1, 0])
    ln("ring_inner_n", [-14.7, -9.7], [30.7, -9.7], [0, -1])
    ln("ring_outer_n", [-17.3, -12.3], [33.3, -12.3], [0, 1])
    ln("ring_inner_e_n", [30.7, -9.7], [30.7, -0.85], [1, 0])
    ln("ring_inner_e_s", [30.7, 0.85], [30.7, 9.7], [1, 0])
    ln("ring_outer_e", [33.3, -12.3], [33.3, 12.3], [-1, 0])
    ln("ring_inner_s", [-14.7, 9.7], [30.7, 9.7], [0, 1])
    ln("ring_outer_s", [-17.3, 12.3], [33.3, 12.3], [0, -1])
    ln("conn_e_n", [16.4, -0.85], [30.7, -0.85], [0, 1])
    ln("conn_e_s", [16.4, 0.85], [30.7, 0.85], [0, -1])
    return walls


def wall_length(w):
    if w["type"] == "arc":
        return w["r"] * math.radians(w["a1"] - w["a0"])
    return math.hypot(w["b"][0] - w["a"][0], w["b"][1] - w["a"][1])


def wall_point(w, t, y):
    if w["type"] == "arc":
        a = math.radians(w["a0"]) + t / w["r"]
        return [w["c"][0] + w["r"] * math.cos(a), y, w["c"][1] + w["r"] * math.sin(a)], [-math.cos(a), 0, -math.sin(a)]
    dx, dz = w["b"][0] - w["a"][0], w["b"][1] - w["a"][1]
    L = math.hypot(dx, dz) or 1
    return [w["a"][0] + dx / L * t, y, w["a"][1] + dz / L * t], [w["n"][0], 0, w["n"][1]]


def build_slots():
    """Optimise slot placement over the valid wall space: fill each wall band with
    evenly spaced rows at a comfortable pitch, starting from the entrance route."""
    walls = wall_defs()
    maxw = {"room": 1.15, "corridor": 1.15, "annex": 1.18}
    maxh = {"room": 0.95, "corridor": 0.95, "annex": 0.86}
    pitch = {"room": 1.32, "corridor": 1.32, "annex": 1.30}
    out = []
    for w in walls:
        kind = w["kind"]
        W, Hh = maxw[kind], maxh[kind]
        L = wall_length(w)
        pad = w["pad"]
        lo = pad + W / 2
        hi = L - pad - W / 2
        if hi < lo - 1e-6:
            if L < W + 2 * pad:
                continue
            lo = hi = L / 2
        p = pitch[kind]
        n = int(math.floor((hi - lo) / p)) + 1 if hi > lo + 0.01 else 1
        ts = [lo + (hi - lo) * (i / (n - 1) if n > 1 else 0.5) for i in range(n)]
        ylo = w["y0"] + Hh / 2
        yhi = w["y1"] - Hh / 2
        if yhi < ylo:
            continue
        nrows = 2 if (yhi - ylo) >= Hh + 0.18 else 1
        rows = [ylo + (yhi - ylo) * ((r + 0.5) / nrows) for r in range(nrows)]
        for y in rows:
            for t in ts:
                pos, normal = wall_point(w, t, y)
                out.append({"pos": [round(pos[0], 3), round(y, 3), round(pos[2], 3)],
                            "normal": [round(normal[0], 5), 0, round(normal[2], 5)],
                            "w": W, "h": Hh})
    slots = []
    for i, s in enumerate(out, 1):
        slots.append({"id": "S%03d" % i, "pos": s["pos"], "normal": s["normal"], "w": s["w"], "h": s["h"]})
    return walls, slots

if __name__ == "__main__":
    work = os.path.join(BASE, "gallery", "work.glb")
    edit_base(SRC, work)
    opt = os.path.join(MODELS, "gallery.glb")
    subprocess.run(["npx", "gltf-transform", "optimize", work, opt, "--compress", "quantize",
                    "--texture-size", "1024", "--texture-compress", "webp", "--simplify", "false",
                    "--palette", "false", "--join", "true", "--flatten", "true", "--instance", "true",
                    "--prune", "true"], cwd=os.path.join(BASE, "gallery"), check=True)
    build_annex()
    walls, slots = build_slots()
    gallery = {
        "id": "richards", "name": "Richard's Art Gallery", "engine": "mesh",
        "attribution": {"title": "Richard's Art Gallery - Audio Tour", "author": "shinymagic",
                        "license": "CC BY 4.0", "url": "https://sketchfab.com/3d-models/richards-art-gallery-audio-tour-0e3e19faa6474fd5974e6a7ed1b221d8"},
        "scene": {"modelUrl": "/models/gallery.glb", "annexUrl": "/models/gallery_annex.glb"},
        "initial": {"position": [15.35, 1.6, 0.35], "target": [9.8, 1.42, 0.0], "fov": 75},
        "views": [
            {"name": "Entrance", "pivot": [10.4, 1.42, 0.0], "position": [15.35, 1.6, 0.35], "target": [9.8, 1.42, 0.0], "fov": 75},
            {"name": "Room C", "pivot": [-10.4, 1.42, 0.0], "position": [-5.0, 1.6, 0.35], "target": [-10.4, 1.42, 0.0], "fov": 75},
            {"name": "Corridor", "pivot": [-4.0, 1.45, 0.0], "position": [7.8, 1.55, 0.05], "target": [-4.2, 1.45, 0.0], "fov": 78},
            {"name": "East hall", "pivot": [26.0, 1.5, 0.0], "position": [17.4, 1.6, 0.0], "target": [26.0, 1.5, 0.0], "fov": 78},
            {"name": "Ring north", "pivot": [-2.0, 1.5, -11.0], "position": [-13.0, 1.6, -11.0], "target": [-2.0, 1.5, -11.0], "fov": 78},
            {"name": "Ring south", "pivot": [12.0, 1.5, 11.0], "position": [22.5, 1.6, 11.0], "target": [12.0, 1.5, 11.0], "fov": 78},
            {"name": "Ring west", "pivot": [-16.0, 1.5, -4.0], "position": [-16.0, 1.6, 6.5], "target": [-16.0, 1.5, -4.0], "fov": 78},
            {"name": "Ring east", "pivot": [32.0, 1.5, -2.0], "position": [32.0, 1.6, 8.0], "target": [32.0, 1.5, -2.0], "fov": 78},
        ],
        "walls": walls,
        "slots": slots,
    }
    rooms = {"version": 1, "default": "richards", "galleries": [gallery]}
    open(os.path.join(BASE, "data", "rooms.json"), "w").write(json.dumps(rooms, separators=(",", ":")))
    print("walls:", len(walls), "slots:", len(slots))
