"""Bake shared, linear material coefficients for the historical characters.

RGB stores cloth relief (full-resolution luma). The independent lossless
alpha plane carries skin relief. Neither channel is an opacity mask.
Run with NumPy and Pillow. No source artwork or model files are required.
"""
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 4096
OUT = Path(__file__).resolve().parents[1] / 'public/shooter/characters/period-detail-4k.webp'
rng = np.random.default_rng(1944)
maps = np.empty((SIZE, SIZE, 4), dtype=np.uint8)
x = np.arange(SIZE, dtype=np.float32)[None, :]
tau = np.float32(np.pi * 2)
warp, weft = rng.normal(0, .047, (2, 1024)).astype('f')
pore_x, pore_y, depth = rng.random((3, 512, 512), dtype='f')


def wave(t):
    return np.sin(t * tau / SIZE)


# Work in strips to keep the bake independent of installed GPU memory.
for start in range(0, SIZE, 128):
    y = np.arange(start, start + 128, dtype=np.float32)[:, None]
    # Two-over-two twill. A different tension per yarn breaks the regular
    # diagonal while keeping the pattern continuous at the UV wrap.
    u = x / 4 + .12 * wave(17*y + 2*x) + .09 * wave(7*y - x)
    v = y / 4 + .16 * wave(13*x - y) + .08 * wave(9*x + 3*y)
    i = np.floor(u).astype('i') % 1024
    j = np.floor(v).astype('i') % 1024
    over = (i - j) % 4 < 2
    yarn = np.where(over, np.sin((u % 1) * np.pi) + warp[i],
                    np.sin((v % 1) * np.pi) + weft[j])
    nap = rng.standard_normal(yarn.shape, dtype='f')
    fleck = wave(45*x + 18*y + 800*wave(6*y)) * wave(7*x + 33*y)
    twill = 130 + 120*(yarn - .65) + 10*nap + 14*fleck
    maps[start:start+128, :, :3] = np.clip(twill, 8, 245).astype('B')[:, :, None]

    # Pores have a shallow raised edge and individual depths. Quantizing
    # to 32 levels keeps the alpha plane compact without a lossy alpha pass.
    a = x/8 + .26*wave(41*y + 14*x)
    b = y/8 + .22*wave(31*x - 12*y)
    grid = np.floor(b).astype('i') % 512, np.floor(a).astype('i') % 512
    dx = (a % 1) - .5 + .55*(pore_x[grid] - .5)
    dy = (b % 1) - .5 + .55*(pore_y[grid] - .5)
    radius = dx*dx + 1.24*dy*dy
    pores = (40*np.exp(-radius*29) - 142*np.exp(-radius*93)) * (.34+.66*depth[grid])
    grain = wave(144*x + 46*y + 137*wave(37*y)) + wave(105*y - 80*x)
    skin = 128 + pores + 6*grain
    maps[start:start+128, :, 3] = np.clip(np.rint(skin/8)*8, 8, 248).astype('B')

Image.fromarray(maps).save(OUT, format='WEBP', quality=89, method=5, exact=True)
print(OUT.name, SIZE, 'x', SIZE, OUT.stat().st_size, 'bytes')
