"""Lo que comparten los programas: carpetas, proyección y cuadrícula de Hermosillo."""
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import transform_bounds

RAIZ = Path(__file__).resolve().parent
DATOS = RAIZ / 'datos'
SALIDA = RAIZ.parent / 'data' / 'colonias_hermosillo.js'

UTM = 32612  # UTM zona 12 norte: permite medir en metros
A_UTM = Transformer.from_crs(4326, UTM, always_xy=True).transform
A_GRADOS = Transformer.from_crs(UTM, 4326, always_xy=True).transform

ZONA = (-111.12, 28.97, -110.86, 29.20)  # oeste, sur, este, norte
METROS_POR_CELDA = 10


def cuadricula():
    """Cuadrícula de 10 m que cubre la ciudad, igual para todas las capas."""
    x0, y0, x1, y1 = (round(v / 30) * 30 for v in transform_bounds(4326, UTM, *ZONA))
    ancho = int((x1 - x0) / METROS_POR_CELDA)
    alto = int((y1 - y0) / METROS_POR_CELDA)
    return from_origin(x0, y1, METROS_POR_CELDA, METROS_POR_CELDA), ancho, alto


def guardar_capa(nombre, valores):
    transformacion, ancho, alto = cuadricula()
    with rasterio.open(DATOS / nombre, 'w', driver='GTiff', width=ancho, height=alto, count=1, dtype='float32',
                       crs=UTM, transform=transformacion, nodata=np.nan, compress='deflate') as archivo:
        archivo.write(valores.astype('float32'), 1)


def leer_capa(nombre):
    with rasterio.open(DATOS / nombre) as archivo:
        return archivo.read(1)
