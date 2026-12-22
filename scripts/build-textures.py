#!/usr/bin/env python3
"""
Подготовка карт поверхностей из открытых данных NASA, USGS, ESA и авторов, указанных в src/data/credits.ts.

Вход:  каталог с исходниками (по умолчанию ~/.cache/raw, подкаталоги sss, usgs, misc).
Выход: src/data/textures/<id>.avif          цвет поверхности, 0° долготы в центре, восток справа;
       src/data/textures/<id>_low.webp      предварительная версия 1024×512;
       src/data/textures/<id>_normal.avif   уклоны (R — восток, G — север) и затенение впадин (B);
       src/data/heights/<id>.bin            высоты, int16, дельта-код и deflate;
       src/data/textures/manifest.json      размеры, средняя яркость, доля снятой поверхности.

Запуск: python3 scripts/build-textures.py [--raw КАТАЛОГ] [тело ...]
Зависимости: numpy, scipy, pillow (с AVIF), rasterio.
"""
import argparse, json, os, sys, time, zlib
import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from scipy.ndimage import distance_transform_edt, gaussian_filter, zoom

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEX = os.path.join(ROOT, 'src/data/textures')
HGT = os.path.join(ROOT, 'src/data/heights')
RAW = os.path.expanduser('~/.cache/raw')
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
manifest = {}


# ─── Чтение ──────────────────────────────────────────────────────────────────
def raster(path, w, h, resampling=Resampling.average):
    """Уменьшенное чтение растра USGS: (массив h×w×каналы, маска снятых областей)."""
    with rasterio.open(os.path.join(RAW, path)) as d:
        a = d.read(out_shape=(d.count, h, w), resampling=resampling).astype(np.float32)
        nodata = d.nodata
    mask = np.ones((h, w), bool)
    if nodata is not None:
        mask = ~np.all(np.isclose(a, nodata) | ~np.isfinite(a) | (a < -1e30), axis=0)
    a[~np.isfinite(a) | (a < -1e30)] = 0
    return np.moveaxis(a, 0, 2), mask


def picture(path, w, h, crop=None, compact=False):
    """Чтение изображения с экономным декодированием JPEG; compact оставляет 8 бит на канал."""
    im = Image.open(os.path.join(RAW, path))
    im.draft('RGB', (w, h))
    if crop:
        im = im.crop(tuple(int(round(c * s)) for c, s in zip(crop, (im.width, im.height) * 2)))
    im = im.convert('RGB').resize((w, h), Image.LANCZOS)
    return np.asarray(im) if compact else np.asarray(im, np.float32)


def by_rows(a, function, step=256):
    """Поэлементная обработка карты 8K полосами: полный массив float32 не помещается в память."""
    out = np.empty(a.shape, np.uint8)
    for y in range(0, a.shape[0], step):
        out[y:y + step] = np.clip(function(a[y:y + step].astype(np.float32)) + 0.5, 0, 255)
    return out


def half(a):
    """Сдвиг на 180° долготы: 0° слева → 0° в центре."""
    return np.roll(a, a.shape[1] // 2, axis=1)


# ─── Обработка ───────────────────────────────────────────────────────────────
def smooth(a, sigma):
    """Гауссово сглаживание с замыканием по долготе; большие радиусы считаются на уменьшенной сетке."""
    k = max(1, int(sigma // 6))
    if k > 1:
        k = 2 ** int(np.log2(k))
        h, w = a.shape[:2]
        small = a[:h // k * k, :w // k * k].reshape(h // k, k, w // k, k, *a.shape[2:]).mean((1, 3))
        small = smooth(small, sigma / k)
        z = (k, k) + (1,) * (a.ndim - 2)
        pad = np.concatenate([small[:, -2:], small, small[:, :2]], 1)
        up = zoom(pad, z, order=1, mode='nearest', grid_mode=True)
        return up[:, 2 * k:-2 * k].astype(np.float32)
    s = (sigma, sigma) + (0,) * (a.ndim - 2)
    return gaussian_filter(a, s, mode=('nearest', 'wrap') + ('nearest',) * (a.ndim - 2)).astype(np.float32)


def luma(a):
    return a @ LUMA if a.ndim == 3 and a.shape[2] == 3 else a.reshape(a.shape[:2])


def sphere_grid(h, w):
    lat = (0.5 - (np.arange(h, dtype=np.float32) + 0.5) / h) * np.pi
    lon = ((np.arange(w, dtype=np.float32) + 0.5) / w - 0.5) * 2 * np.pi
    return np.stack([np.cos(lat)[:, None] * np.cos(lon)[None], np.cos(lat)[:, None] * np.sin(lon)[None],
                     np.repeat(np.sin(lat)[:, None], w, 1)], 2).astype(np.float32)


def rotations(count, rng):
    """Случайные повороты сферы (равномерно распределённые кватернионы)."""
    q = rng.normal(size=(count, 4)); q /= np.linalg.norm(q, axis=1, keepdims=True)
    for x, y, z, w in q:
        yield np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]], np.float32)


def fill(a, mask, feather=24, detail=0.7, patches=26):
    """
    Заполнение неснятых областей: средняя яркость плавно продолжается от границы снимков, а рельеф
    составляется из снятых участков, повёрнутых на сфере, — кратеры остаются круглыми, швов и рядов нет.
    Доля снятой поверхности попадает в manifest и показывается в карточке тела.
    """
    if mask.all():
        return a
    h, w = mask.shape
    if w > 2048:
        # Заполнение не несёт реальных деталей: синтез идёт на половинной сетке, снимки остаются в полном разрешении.
        small = a.reshape(h // 2, 2, w // 2, 2, -1).mean((1, 3)); keep = mask.reshape(h // 2, 2, w // 2, 2).all((1, 3))
        rough = fill(small, keep, feather / 2, detail, patches)
        inside = distance_transform_edt(np.concatenate([mask, mask, mask], 1))[:, w:2 * w].astype(np.float32)
        t = np.clip(inside / feather, 0, 1); t = t * t * (3 - 2 * t)
        for c in range(a.shape[2]):
            up = np.asarray(Image.fromarray(rough[..., c].astype(np.float32)).resize((w, h), Image.BICUBIC))
            a[..., c] = a[..., c] * t + up * (1 - t)
        return a
    m = mask.astype(np.float32)
    base = np.zeros_like(a); weight = np.zeros((h, w), np.float32)
    for sigma in (w / 256, w / 64, w / 20, w / 7, w / 3):
        ws = smooth(m, sigma)
        cs = smooth(a * m[..., None], sigma) / np.maximum(ws, 1e-6)[..., None]
        take = (np.clip(ws * 4, 0, 1) * (1 - weight))
        base += cs * take[..., None]; weight += take
    base /= np.maximum(weight, 1e-6)[..., None]
    inside = distance_transform_edt(np.concatenate([mask, mask, mask], 1))[:, w:2 * w].astype(np.float32)
    broad = smooth(a * m[..., None], w / 40) / np.maximum(smooth(m, w / 40), 1e-3)[..., None]
    fine = (a - broad) * m[..., None]
    ys, xs = np.nonzero(inside < feather)
    if detail > 0:
        p = sphere_grid(h, w)[ys, xs]
        total = np.zeros((len(ys), a.shape[2]), np.float32); power = np.full(len(ys), 1e-6, np.float32)
        rng = np.random.default_rng(20190715)
        for r in rotations(patches, rng):
            q = p @ r.T
            iy = np.clip(((0.5 - np.arcsin(np.clip(q[:, 2], -1, 1)) / np.pi) * h).astype(np.int32), 0, h - 1)
            ix = ((np.arctan2(q[:, 1], q[:, 0]) / (2 * np.pi) + 0.5) * w).astype(np.int32) % w
            good = np.clip(inside[iy, ix] / (w / 60), 0, 1)
            # Каждый участок действует в своём пятне: одновременно видны один-два слоя.
            axis = rng.normal(size=(3, 3)).astype(np.float32) * 2.6; phase = rng.uniform(0, 6.28, 3)
            spot = np.sin(p @ axis[0] + phase[0]) * np.sin(p @ axis[1] + phase[1]) + 0.5 * np.sin(p @ axis[2] * 2 + phase[2])
            k = good * np.clip(spot, 0, 1) ** 3 + good * 0.004
            total += fine[iy, ix] * k[:, None]; power += k * k
        texture = np.zeros_like(a); texture[ys, xs] = total / np.sqrt(power)[:, None]
        base = base + texture * detail
    t = np.clip(inside / feather, 0, 1)[..., None]
    t = t * t * (3 - 2 * t)
    return a * t + base * (1 - t)


def polar_smooth(z):
    """Сглаживание по долготе у полюсов, где соседние столбцы карты почти совпадают на местности."""
    h, w = z.shape[:2]
    out = z.copy()
    for y in range(h):
        c = np.sin((y + 0.5) / h * np.pi)
        if c < 0.3:
            out[y] = gaussian_filter(z[y], (min(0.45 / c, w / 8),) + (0,) * (z.ndim - 2), mode='wrap')
    return out


def level(a):
    """Убирает освещение мозаик, снятых при низком Солнце: выравнивает средний тон и контраст по широте."""
    l = luma(a); w = l.shape[1]
    mean = smooth(l, w / 48)
    std = np.sqrt(np.maximum(smooth((l - mean) ** 2, w / 48), 1e-3))
    h = l.shape[0]; belt = slice(h // 4, 3 * h // 4)
    rows = smooth(np.repeat(mean.mean(1, keepdims=True), 32, 1), h / 24)[:, :1]
    target = np.median(std[belt])
    # Крупные тени кратеров у полюсов ослабляются так же, как мелкие.
    swing = smooth(np.repeat(((mean - rows) ** 2).mean(1, keepdims=True), 32, 1), h / 24)[:, :1] ** 0.5
    wide = np.minimum(1, np.median(swing[belt]) * 1.1 / swing)
    out = l[belt].mean() + (mean - rows) * wide + (l - mean) * np.minimum(1, target * 1.15 / std)
    return np.maximum(out, 0)[..., None]


def chroma(mono, colour, saturation, sigma=6):
    """Яркость подробной чёрно-белой мозаики и цветность менее подробной цветной карты."""
    c = smooth(colour, sigma)
    ratio = c / np.maximum(luma(c), 1)[..., None]
    return mono[..., None] * (1 + (ratio - 1) * saturation)


def desaturate(a, saturation, tint=(1, 1, 1)):
    l = luma(a)[..., None]
    return (l + (a - l) * saturation) * np.array(tint, np.float32)


def levels(a, low=0.2, high=99.8):
    return np.percentile(luma(a[::4, ::4].astype(np.float32)), (low, high))


def stretch(a, low=0.2, high=99.8, top=242, bottom=0):
    """Линейное растяжение яркости по процентилям (одинаковое для всех каналов)."""
    p, q = levels(a, low, high)
    return (a - p) / max(q - p, 1e-6) * (top - bottom) + bottom


# ─── Запись ──────────────────────────────────────────────────────────────────
def linear(a):
    a = a / 255
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def save(name, a, quality=62, coverage=1.0, low=True, subsampling='4:2:0', record=True):
    u8 = a if a.dtype == np.uint8 else (np.clip(a, 0, 255) + 0.5).astype(np.uint8)
    if u8.ndim == 2:
        u8 = np.repeat(u8[..., None], 3, 2)
    im = Image.fromarray(u8)
    path = os.path.join(TEX, f'{name}.avif')
    im.save(path, 'AVIF', quality=quality, speed=6, subsampling=subsampling, max_threads=2)
    if low:
        im.resize((1024, 512), Image.LANCZOS).save(os.path.join(TEX, f'{name}_low.webp'), 'WEBP', quality=74, method=6)
    if record:
        s = linear(u8[::4, ::4].astype(np.float32))
        lat = (np.arange(s.shape[0]) + 0.5) / s.shape[0] * np.pi
        wgt = np.sin(lat)[:, None] / (np.sin(lat).sum() * s.shape[1])
        mean = (s * wgt[..., None]).sum((0, 1))
        manifest[name] = {'width': im.width, 'height': im.height, 'mean': [round(float(v), 4) for v in mean],
                          'coverage': round(float(coverage), 3)}
    print(f'  {name}.avif {im.width}×{im.height} {os.path.getsize(path) / 1e6:.2f} МБ', flush=True)


def covered(mask):
    lat = (np.arange(mask.shape[0]) + 0.5) / mask.shape[0] * np.pi
    return float((mask.mean(1) * np.sin(lat)).sum() / np.sin(lat).sum())


def fill_height(z, mask):
    if mask.all():
        return z
    return fill(z[..., None], mask, feather=10, detail=0.6)[..., 0]


def relief(name, z, radius_m, quality=72, gain=None, height_size=(2048, 1024), extra=None):
    """Карта уклонов и затенения впадин + карта высот. z — высоты в метрах, 0° долготы в центре."""
    h, w = z.shape
    z = polar_smooth(z)
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
    dx = 2 * np.pi * radius_m * np.maximum(np.cos(lat), 0.02) / w
    dy = np.pi * radius_m / h
    ex = (np.roll(z, -1, 1) - np.roll(z, 1, 1)) / (2 * dx[:, None])
    ny = np.empty_like(z)
    ny[1:-1] = (z[:-2] - z[2:]) / (2 * dy); ny[0] = ny[1]; ny[-1] = ny[-2]
    slope = np.percentile(np.hypot(ex, ny)[::3, ::3], 99.7)
    gain = gain or float(0.95 / max(slope, 1e-4))
    r = np.clip(ex * gain * 0.5 + 0.5, 0, 1); g = np.clip(ny * gain * 0.5 + 0.5, 0, 1)
    cavity = z - smooth(z, w / 340)
    scale = np.percentile(np.abs(cavity)[::3, ::3], 98)
    b = np.clip(0.78 + 0.35 * cavity / max(scale, 1e-3), 0, 1)
    save(f'{name}_normal', np.stack([r, g, b], 2) * 255, quality, low=False, subsampling='4:4:4', record=False)
    hw, hh = height_size
    small = np.asarray(Image.fromarray(z.astype(np.float32)).resize((hw, hh), Image.BOX))
    lo, hi = float(small.min()), float(small.max())
    step = max((hi - lo) / 65000, 0.25)
    q = np.round((small - lo) / step).astype(np.uint16)
    delta = np.diff(q.astype(np.int32), axis=1, prepend=0).astype(np.uint16)
    planes = np.concatenate([(delta >> 8).astype(np.uint8).ravel(), (delta & 255).astype(np.uint8).ravel()])
    data = zlib.compress(planes.tobytes(), 9)
    with open(os.path.join(HGT, f'{name}.bin'), 'wb') as f:
        f.write(np.array([hw, hh], '<u4').tobytes() + np.array([lo, step], '<f4').tobytes() + data)
    manifest[f'{name}_normal'] = {'width': w, 'height': h, 'gain': round(gain, 5), 'min': round(lo, 1), 'max': round(hi, 1)}
    print(f'  {name}.bin {hw}×{hh} {len(data) / 1e6:.2f} МБ, высоты {lo:.0f}…{hi:.0f} м, усиление уклонов {gain:.2f}', flush=True)


# ─── Тела ────────────────────────────────────────────────────────────────────
def orient(a, reference):
    """Сдвигает карту a по долготе до наилучшего совпадения с эталоном USGS (0° в центре)."""
    def key(v):
        k = max(1, v.shape[0] // 720)
        l = np.asarray(Image.fromarray(luma(v[::k, ::k].astype(np.float32)).astype(np.float32)).resize((720, 360), Image.BOX))[50:310]
        l = l - smooth(l, 14)
        return (l - l.mean()) / (l.std() + 1e-6)
    p, q = key(a), key(reference)
    c = np.fft.irfft(np.fft.rfft(q, axis=1) * np.conj(np.fft.rfft(p, axis=1)), axis=1).sum(0)
    s = int(np.argmax(c)); peak = c[s] / (p.size)
    print(f'  сдвиг {s / 2:.1f}°, корреляция {peak:.2f}', flush=True)
    return np.roll(a, round(s / 720 * a.shape[1]), 1)


def mercury():
    ref, _ = raster('usgs/Mercury_MESSENGER_ClrMosaic_global_665m_v3.tif', 1440, 720, Resampling.nearest)
    a = orient(picture('sss/8k_mercury.jpg', 8192, 4096, compact=True), ref)
    lo, hi = levels(a, 0.05, 99.95)
    save('mercury', by_rows(a, lambda v: (desaturate(v, 0.6, (1.03, 1.0, 0.95)) - lo) / (hi - lo) * 248), 60)
    del a
    z, m = raster('usgs/Mercury_Messenger_USGS_DEM_Global_665m_v2.tif', 4096, 2048)
    relief('mercury', fill_height(half(z[..., 0]) * 0.5, half(m)), 2439400)


def venus():
    # Редкие пропуски радарной съёмки (менее 2 %) закрываются на уменьшенной копии.
    small, m = raster('usgs/Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m.tif', 2048, 1024)
    patch = np.asarray(Image.fromarray(np.clip(fill(small, m, feather=4), 0, 255).astype(np.uint8)).resize((8192, 4096), Image.BICUBIC))
    with rasterio.open(os.path.join(RAW, 'usgs/Venus_Magellan_C3-MDIR_Colorized_Global_Mosaic_4641m.tif')) as d:
        a = np.moveaxis(d.read(), 0, 2)
    empty = (a == 0).all(2)
    a[empty] = patch[empty]
    save('venus_surface', a, 54, covered(~empty))
    del a, patch
    save('venus', picture('sss/4k_venus_atmosphere.jpg', 4096, 2048), 62)
    z, m = raster('usgs/Venus_Magellan_Topography_Global_4641m_v02.tif', 4096, 2048)
    relief('venus', fill_height(z[..., 0], m), 6051800)


def earth():
    save('earth', picture('misc/bmng_july.jpg', 8192, 4096, compact=True), 62)
    save('earth_night', picture('sss/8k_earth_nightmap.jpg', 8192, 4096, compact=True), 56)
    c = Image.open(os.path.join(RAW, 'sss/8k_earth_clouds.jpg')).convert('L').resize((8192, 4096), Image.LANCZOS)
    save('earth_clouds', np.asarray(c), 54)
    del c
    z, _ = raster('misc/etopo/ETOPO1_Ice_g_geotiff.tif', 4096, 2048)
    z = z[..., 0]
    water = np.asarray(Image.open(os.path.join(RAW, 'sss/8k_earth_specular_map.tif')).convert('L').resize((4096, 2048), Image.BOX), np.float32)
    save('earth_water', water, 60, low=False)
    relief('earth', np.maximum(z, 0) * (1 - water / 255 * (z < 50)), 6371000)


def moon():
    save('moon', picture('misc/lroc_color_8k.tif', 8192, 4096, compact=True), 68)
    z = np.fromfile(os.path.join(RAW, 'misc/ldem_16.img'), '<i2').reshape(2880, 5760).astype(np.float32) * 0.5
    z = np.asarray(Image.fromarray(half(z)).resize((4096, 2048), Image.BOX))
    relief('moon', z, 1737400)


def mars():
    ref, _ = raster('usgs/Mars_Viking_ClrMosaic_global_925m.tif', 1440, 720, Resampling.nearest)
    a = orient(picture('sss/8k_mars.jpg', 8192, 4096, compact=True), ref)
    save('mars', by_rows(a, lambda v: desaturate(v, 0.52, (1.0, 1.02, 0.93))), 60)
    del a
    z = np.fromfile(os.path.join(RAW, 'misc/megt90n000eb.img'), '>i2').reshape(2880, 5760).astype(np.float32)
    z = np.asarray(Image.fromarray(half(z)).resize((4096, 2048), Image.BOX))
    relief('mars', z, 3389500)


def ellipsoid_radius(h, w, axes):
    lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi; lon = ((np.arange(w) + 0.5) / w - 0.5) * 2 * np.pi
    x = np.cos(lat)[:, None] * np.cos(lon)[None]; y = np.cos(lat)[:, None] * np.sin(lon)[None]; z = np.sin(lat)[:, None]
    return (1 / np.sqrt((x / axes[0]) ** 2 + (y / axes[1]) ** 2 + (z / axes[2]) ** 2)).astype(np.float32)


def phobos():
    a, m = raster('usgs/Phobos_Viking_Mosaic_40ppd_DLRcontrol.tif', 4096, 2048)
    save('phobos', stretch(fill(a, m), 0.1, 99.9, 235, 20) * np.array([1.0, 0.95, 0.9]), 66, covered(m))
    z, m = raster('usgs/Phobos_ME_HRSC_DEM_Global_2ppd.tif', 699, 349, Resampling.nearest)
    z = fill_height(z[..., 0], m)
    z = np.asarray(Image.fromarray(z).resize((2048, 1024), Image.BICUBIC))
    print('  радиусы/высоты Фобоса', z.min(), z.max())
    r = z if z.min() > 5000 else z + 11100
    relief('phobos', r - ellipsoid_radius(1024, 2048, (13000, 11400, 9100)), 11080, height_size=(1024, 512))


def deimos():
    save('deimos', stretch(picture('misc/deimos_askaniy.png', 4096, 2048), 0.1, 99.9, 235, 20) * np.array([1.0, 0.95, 0.89]), 70)


def jupiter():
    save('jupiter', picture('misc/jupiter_css_juno.jpg', 8192, 4096, compact=True), 64)


def io():
    a, m = raster('usgs/Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif', 4096, 2048)
    save('io', desaturate(fill(a, m), 0.62, (1.05, 1.0, 0.95)), 58, covered(m))


def europa():
    ref, _ = raster('usgs/Europa_Voyager_GalileoSSI_global_mosaic_500m.tif', 1440, 720, Resampling.nearest)
    a = orient(picture('misc/europa_20k.jpg', 4096, 2048, (0, 0, 1, 10000 / 10400)), half(ref))
    save('europa', a, 60)


def ganymede():
    a, m = raster('usgs/Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif', 4096, 2048)
    a, m = half(a), half(m)
    c = orient(picture('misc/bjj_ganymede.jpg', 4096, 2048), a)
    l = luma(a); k = l[m].mean() / luma(c)[m].mean()
    # Небольшие пробелы мозаики USGS у полюсов закрыты картой Б. Йонссона по тем же снимкам.
    t = np.clip(distance_transform_edt(m) / 16, 0, 1)
    save('ganymede', chroma(l * t + luma(c) * k * (1 - t), c, 0.9), 58)


def callisto():
    a, m = raster('usgs/Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif', 4096, 2048)
    a, m = half(a[..., 0]), half(m)
    c = orient(picture('misc/bjj_callisto.jpg', 4096, 2048), a)
    k = a[m].mean() / luma(c)[m].mean()
    t = np.clip(distance_transform_edt(m) / 16, 0, 1)
    save('callisto', stretch(chroma(a * t + luma(c) * k * (1 - t), c, 0.7), 0.05, 99.95, 245), 58)


def saturn():
    save('saturn', picture('sss/8k_saturn.jpg', 4096, 2048), 64)


def titan():
    a, m = raster('usgs/Titan_ISS_P19658_Mosaic_Global_4km.tif', 4096, 2048, Resampling.bilinear)
    a, m = half(a), half(m)
    save('titan', stretch(fill(a, m), 0.2, 99.8, 235, 25) * np.array([1.0, 0.8, 0.52]), 58, covered(m))


def icy(name, picture_id, usgs, saturation, tint, w=4096, invert=False):
    a = picture(f'misc/{picture_id}.jpg', w, w // 2)
    if usgs:
        ref, _ = raster(f'usgs/{usgs}.tif', 1440, 720, Resampling.nearest)
        a = orient(a, half(ref) if invert else ref)
    else:
        a = half(a)
    save(name, stretch(desaturate(a, saturation, tint), 0.05, 99.9, 246, 10), 64)


def enceladus(): icy('enceladus', 'PIA18435', None, 0.3, (0.985, 1.0, 1.01))
def rhea(): icy('rhea', 'PIA18438', 'Rhea_Cassini_Voyager_mosaic_global_417m', 0.2, (1.01, 1.0, 0.97))
def dione(): icy('dione', 'PIA18434', 'Dione_Cassini_Voyager_mosaic_global_154m', 0.2, (1.01, 1.0, 0.97))
def tethys(): icy('tethys', 'PIA18439', 'Tethys_Cassini_mosaic_global_293m', 0.2, (1.0, 1.0, 0.98))
def iapetus(): icy('iapetus', 'PIA18436', 'Iapetus_Cassini_Voyager_mosaic_global_783m', 0.5, (1.03, 1.0, 0.93))
def mimas(): icy('mimas', 'PIA18437', None, 0.2, (1.0, 1.0, 0.98))


def uranus():
    save('uranus', picture('sss/2k_uranus.jpg', 2048, 1024), 74)


def neptune():
    save('neptune', desaturate(picture('misc/bjj_neptune.jpg', 2048, 1024), 0.95, (0.93, 1.02, 1.0)), 74)


def uranian(name, tint):
    a = picture(f'misc/n3d_{name}.tif', 2048, 1024)
    l = luma(a)
    # Тёмная кайма у терминатора — тень, а не цвет поверхности.
    m = smooth(l, 3) > 0.42 * np.median(l[l > 6])
    m = distance_transform_edt(np.concatenate([m] * 3, 1))[:, 2048:4096] > 9
    save(name, stretch(fill(a, m, feather=20, detail=0.75), 0.1, 99.9, 238, 14) * np.array(tint), 74, covered(m))


def titania(): uranian('titania', (1.0, 0.95, 0.9))
def oberon(): uranian('oberon', (1.0, 0.92, 0.86))
def ariel(): uranian('ariel', (1.0, 0.98, 0.95))
def umbriel(): uranian('umbriel', (1.0, 0.98, 0.96))
def miranda(): uranian('miranda', (1.0, 0.99, 0.97))


def triton():
    a, m = raster('usgs/Triton_Voyager2_ClrMosaic_GlobalFill_600m.tif', 4096, 2048)
    a = desaturate(fill(a, m, feather=60, detail=0.8), 0.08, (1.05, 0.98, 0.93))
    save('triton', stretch(a, 0.1, 99.95, 246, 8), 58, covered(m))


def pluto():
    a, m = raster('usgs/Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif', 4096, 2048)
    c = picture('misc/PIA11707.jpg', 4096, 2048)
    cm = luma(c) > 4
    c = fill(c, cm, detail=0)
    # Юг Плутона во время пролёта был в полярной ночи: заполнение отмечено в карточке тела.
    a = chroma(fill(a, m, feather=70, detail=0.45)[..., 0], c, 0.85, 5)
    save('pluto', half(a), 66, covered(m))
    z, m = raster('usgs/Pluto_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif', 4096, 2048)
    relief('pluto', half(fill_height(z[..., 0], m)), 1188300, height_size=(1024, 512))


def charon():
    a, m = raster('usgs/Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif', 4096, 2048)
    a = fill(a, m, feather=60, detail=0.45)[..., 0]
    lat = (0.5 - (np.arange(2048) + 0.5) / 2048) * 180
    t = np.clip((lat - 58) / 22, 0, 1)[:, None, None]; t = t * t * (3 - 2 * t)
    tint = np.array([1.02, 1.0, 0.97]) * (1 - t) + np.array([1.18, 0.96, 0.78]) * t
    save('charon', stretch(a[..., None] * tint, 0.2, 99.8, 240, 12), 56, covered(m))
    z, m = raster('usgs/Charon_NewHorizons_Global_DEM_300m_Jul2017_16bit.tif', 4096, 2048)
    relief('charon', fill_height(z[..., 0], m), 606000, height_size=(1024, 512))


def ceres():
    a, m = raster('usgs/Ceres_Dawn_FC_DLR_global_59ppd_Feb2016.cub', 4096, 2048)
    m &= a[..., 0] > 4
    save('ceres', stretch(level(fill(a, m)), 0.1, 99.97, 246, 8) * np.array([1.0, 0.98, 0.95]), 64, covered(m))
    z, m = raster('usgs/Ceres_Dawn_FC_HAMO_DTM_DLR_Global_60ppd_Oct2016.tif', 4096, 2048)
    print('  высоты Цереры', z[..., 0][m].min(), z[..., 0][m].max())
    r = half(fill_height(z[..., 0], m)) + 470000
    relief('ceres', r - ellipsoid_radius(2048, 4096, (487300, 487300, 446000)), 469700, height_size=(1024, 512))


def vesta():
    a, m = raster('usgs/Vesta_Dawn_FC_HAMO_Mosaic_Global_74ppd.tif', 4096, 2048)
    m &= a[..., 0] > 7
    save('vesta', stretch(level(fill(a, m)), 0.1, 99.95, 244, 8) * np.array([1.0, 0.96, 0.89]), 64, covered(m))
    z, m = raster('usgs/Vesta_Dawn_HAMO_DTM_DLR_Global_48ppd.tif', 4096, 2048)
    z = fill_height(z[..., 0], m)
    print('  высоты Весты', z.min(), z.max())
    r = z if z.min() > 150000 else (z * 1000 if z.max() < 400 else z + 255000)
    relief('vesta', r - ellipsoid_radius(2048, 4096, (289000, 280000, 229000)), 262700, height_size=(1024, 512))


def sun():
    save('sun', picture('sss/8k_sun.jpg', 4096, 2048), 52)


def sky():
    """Панорама Млечного Пути (NASA SVS 4851): экваториальные координаты, 0ч в центре, восхождение растёт влево."""
    import OpenEXR
    channels = OpenEXR.File(os.path.join(RAW, 'misc/milkyway_2020_8k.exr')).channels()
    a = np.asarray(channels['RGB'].pixels, np.float32)
    a = a.reshape(2048, 2, 4096, 2, 3).mean((1, 3))
    # Кодирование с корнем сохраняет слабые облака звёзд; шейдер возводит значение обратно.
    save('sky', np.sqrt(np.clip(a / 0.35, 0, 1)) * 255, 72, record=True)


BODIES = [mercury, venus, earth, moon, mars, phobos, deimos, jupiter, io, europa, ganymede, callisto, saturn, mimas, enceladus,
          tethys, dione, rhea, titan, iapetus, uranus, miranda, ariel, umbriel, titania, oberon, neptune, triton, pluto, charon,
          ceres, vesta, sun, sky]

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--raw', default=RAW)
    parser.add_argument('bodies', nargs='*')
    args = parser.parse_args()
    RAW = os.path.expanduser(args.raw)
    os.makedirs(TEX, exist_ok=True); os.makedirs(HGT, exist_ok=True)
    path = os.path.join(TEX, 'manifest.json')
    if os.path.exists(path):
        manifest.update(json.load(open(path)))
    failed = []
    for f in BODIES:
        if args.bodies and f.__name__ not in args.bodies:
            continue
        started = time.time(); print(f.__name__, flush=True)
        try:
            f()
        except Exception as error:  # одна ошибка не должна прерывать подготовку остальных тел
            failed.append(f.__name__); print('  ОШИБКА:', repr(error), flush=True)
        json.dump(dict(sorted(manifest.items())), open(path, 'w'), indent=1, ensure_ascii=False)
        print(f'  {time.time() - started:.0f} с', flush=True)
    if failed:
        sys.exit('Не обработаны: ' + ', '.join(failed))
