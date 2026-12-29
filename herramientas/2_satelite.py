"""Mide vegetación (Sentinel-2) y temperatura de superficie (Landsat 8 y 9) de un año.

Uso: python 2_satelite.py 2026
"""
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.windows import Window, from_bounds

from comun import DATOS, UTM, ZONA, cuadricula, guardar_capa

os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='2')

SENTINEL = 'https://earth-search.aws.element84.com/v1/search'
LANDSAT = 'https://planetarycomputer.microsoft.com/api/stac/v1/search'
PERMISO_LANDSAT = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/landsat-c2-l2'

# Límites del NDVI ajustados para reproducir a López González y col. (2021) con su misma escena, del 14 de junio de 2017.
NDVI_SUELO = -0.22
NDVI_VEGETACION = 0.873

# Clases de Sentinel-2 que se descartan: sin dato, saturado, sombra de nube, nubes y nieve.
CLASES_MALAS = (0, 1, 3, 8, 9, 10, 11)
# Bits de Landsat: nube dilatada, cirros, nube, sombra y nieve.
BITS_MALOS = 0b111110


def pedir_json(url, cuerpo=None):
    datos = json.dumps(cuerpo).encode() if cuerpo else None
    peticion = urllib.request.Request(url, datos, {'content-type': 'application/json'})
    return json.load(urllib.request.urlopen(peticion, timeout=60))


def leer_banda(url, remuestreo=Resampling.nearest):
    """Lee de la escena solo el recorte de la ciudad y lo lleva a nuestra cuadrícula."""
    destino, ancho, alto = cuadricula()
    oeste, norte = destino.c, destino.f
    limites = (oeste - 60, norte - alto * 10 - 60, oeste + ancho * 10 + 60, norte + 60)
    with rasterio.open(url) as escena:
        ventana = from_bounds(*transform_bounds(UTM, escena.crs, *limites), escena.transform).round_offsets().round_lengths()
        ventana = ventana.intersection(Window(0, 0, escena.width, escena.height))
        origen = escena.read(1, window=ventana).astype('float32')
        origen[origen == 0] = np.nan
        resultado = np.full((alto, ancho), np.nan, 'float32')
        reproject(origen, resultado, src_transform=escena.window_transform(ventana), src_crs=escena.crs, dst_transform=destino,
                  dst_crs=UTM, src_nodata=np.nan, dst_nodata=np.nan, resampling=remuestreo)
    return resultado


def ndvi(escena):
    recursos = escena['assets']
    ajuste = (recursos['red'].get('raster:bands') or [{}])[0]
    desfase = 0 if escena['properties'].get('earthsearch:boa_offset_applied') else ajuste.get('offset', 0)
    rojo, infrarrojo = (leer_banda(recursos[b]['href']) * ajuste.get('scale', 1e-4) + desfase for b in ('red', 'nir'))
    valores = (infrarrojo - rojo) / (infrarrojo + rojo)
    valores[np.isin(leer_banda(recursos['scl']['href']), CLASES_MALAS)] = np.nan
    return valores


def medir_vegetacion(anio):
    # Mayo y junio: temporada seca, cuando casi todo lo verde de la ciudad son árboles.
    escenas = pedir_json(SENTINEL, {
        'collections': ['sentinel-2-l2a'], 'bbox': ZONA, 'datetime': f'{anio}-05-01T00:00:00Z/{anio}-06-25T00:00:00Z',
        'query': {'eo:cloud_cover': {'lt': 10}}, 'limit': 100})['features']
    with ThreadPoolExecutor(6) as hilos:
        mediana = np.nanmedian(np.stack(list(hilos.map(ndvi, escenas))), 0)
    fraccion = np.clip((mediana - NDVI_SUELO) / (NDVI_VEGETACION - NDVI_SUELO), 0, 1) ** 2
    guardar_capa(f'vegetacion_{anio}.tif', fraccion)
    return sorted(e['id'] for e in escenas)


def medir_temperatura(anio):
    escenas = pedir_json(LANDSAT, {
        'collections': ['landsat-c2-l2'], 'bbox': ZONA, 'datetime': f'{anio}-06-01T00:00:00Z/{anio}-08-31T00:00:00Z',
        'query': {'eo:cloud_cover': {'lt': 20}, 'platform': {'in': ['landsat-8', 'landsat-9']}}, 'limit': 100})['features']
    permiso = pedir_json(PERMISO_LANDSAT)['token']

    def grados(escena):
        recursos = escena['assets']
        valores = leer_banda(f"{recursos['lwir11']['href']}?{permiso}", Resampling.bilinear) * 0.00341802 + 149 - 273.15
        calidad = np.nan_to_num(leer_banda(f"{recursos['qa_pixel']['href']}?{permiso}")).astype('uint16')
        valores[(calidad & BITS_MALOS) > 0] = np.nan
        valores[(valores < 10) | (valores > 80)] = np.nan
        return valores

    with ThreadPoolExecutor(6) as hilos:
        capas = dict(zip((e['id'] for e in escenas), hilos.map(grados, escenas)))
    # Una pasada que cubre poca ciudad sesgaría el promedio de esa parte.
    completas = {i: c for i, c in capas.items() if np.isfinite(c).mean() > 0.6}
    guardar_capa(f'superficie_{anio}.tif', np.nanmean(np.stack(list(completas.values())), 0))
    return sorted(completas)


if __name__ == '__main__':
    anio = int(sys.argv[1])
    DATOS.mkdir(exist_ok=True)
    usadas = {'sentinel': medir_vegetacion(anio), 'landsat': medir_temperatura(anio)}
    (DATOS / f'escenas_{anio}.json').write_text(json.dumps(usadas, indent=2))
    print(json.dumps(usadas, indent=2))
