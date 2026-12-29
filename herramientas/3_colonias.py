"""Une colonias, Censo y satélite, y escribe data/colonias_hermosillo.js.

Uso: python 3_colonias.py 2026
"""
import csv
import json
import re
import sys
import unicodedata
from collections import defaultdict

import numpy as np
import pyogrio
import shapely
from pyproj import Transformer
from rasterio.features import rasterize
from shapely.geometry import mapping, shape
from shapely.ops import transform, unary_union

from comun import A_GRADOS, A_UTM, DATOS, SALIDA, UTM, cuadricula, leer_capa

TOLERANCIA_M = 3           # cuánto se puede mover un borde al simplificarlo
CERCA_M = 400              # una manzana sin colonia se une a la más cercana hasta esta distancia
MINIMO_PARA_EDADES = 30    # con menos personas el porcentaje no dice nada
GRADOS_MARGINACION = {'Muy bajo': 1, 'Bajo': 2, 'Medio': 3, 'Alto': 4, 'Muy alto': 5}
ACENTOS = {
    'Seccion': 'Sección', 'Secc': 'Sección', 'Lopez': 'López', 'Garcia': 'García', 'Jesus': 'Jesús', 'Jose': 'José', 'Maria': 'María',
    'Alvaro': 'Álvaro', 'Obregon': 'Obregón', 'Rio': 'Río', 'Union': 'Unión', 'Mision': 'Misión', 'Ampliacion': 'Ampliación',
    'Hipico': 'Hípico', 'Jardin': 'Jardín', 'Rincon': 'Rincón', 'Heroes': 'Héroes', 'Martires': 'Mártires', 'Cordoba': 'Córdoba',
    'Porton': 'Portón', 'Paraiso': 'Paraíso', 'Baldio': 'Baldío', 'Canada': 'Cañada', 'Angel': 'Ángel', 'Angeles': 'Ángeles',
    'Revolucion': 'Revolución', 'Constitucion': 'Constitución', 'Ilusion': 'Ilusión', 'Cafe': 'Café', 'Galvez': 'Gálvez',
    'Juarez': 'Juárez', 'Ramon': 'Ramón', 'Leon': 'León', 'Cortes': 'Cortés', 'Dominguez': 'Domínguez', 'Gomez': 'Gómez',
    'Hernandez': 'Hernández', 'Prolongacion': 'Prolongación', 'Argangel': 'Arcángel', 'Burocrata': 'Burócrata', 'Alamos': 'Álamos', 'Aragon': 'Aragón', 'Monica': 'Mónica', 'Guayacan': 'Guayacán', 'Arandanos': 'Arándanos',
    'Malecon': 'Malecón', 'Torreon': 'Torreón', 'Irrigacion': 'Irrigación', 'Panteon': 'Panteón',
    # Palabras que la fuente trae abreviadas o con una letra perdida
    'Rdcial': 'Residencial', 'Nuevacreacion': 'Nueva Creación', 'Resid': 'Residencial', 'Fracc': 'Fraccionamiento', 'Ngel': 'Ángel', 'Invasin': 'Invasión', 'Seccin': 'Sección',
}


def nombre_legible(texto):
    palabras = [ACENTOS.get(p, p) for p in re.sub(r'\s+', ' ', texto).strip().split(' ')]
    return ' '.join(p.upper() if re.fullmatch(r'(?i)i{1,3}|iv|vi{0,3}|ix|xi{0,3}', p) else p for p in palabras)


def entero(valor):
    """INEGI escribe * donde ocultó el dato para proteger a las personas."""
    try:
        return int(valor)
    except (TypeError, ValueError):
        return None


def solo_poligonos(forma):
    """Reparar o recortar una forma puede dejar líneas o puntos sueltos."""
    return unary_union([p for p in shapely.get_parts(shapely.make_valid(forma)) if p.geom_type in ('Polygon', 'MultiPolygon')])


def leer_colonias():
    ruta = next((DATOS / 'colonias').rglob('*.shp'))
    meta, _, formas, columnas = pyogrio.raw.read(ruta, where="CVE_MUN = '26030'", columns=['CVE_MUN', 'COLONIA', 'CP', 'GM_2020', 'IMN_2020'])
    a_utm = Transformer.from_crs(meta['crs'], UTM, always_xy=True).transform
    datos = dict(zip(meta['fields'], columnas))
    return [{
        'nombre': nombre_legible(datos['COLONIA'][i] or 'Sin Nombre'), 'cp': datos['CP'][i] or '', 'marginacion': datos['GM_2020'][i],
        'indice': float(datos['IMN_2020'][i]), 'forma': solo_poligonos(transform(a_utm, shapely.from_wkb(formas[i]))),
        'manzanas': [], 'pedazos': []
    } for i in range(len(formas))]


def leer_manzanas():
    censo = next((DATOS / 'censo').rglob('conjunto_de_datos_*.csv'))
    edades = {}
    with open(censo, encoding='utf-8-sig', newline='') as archivo:
        for fila in csv.DictReader(archivo):
            if fila['MUN'].zfill(3) == '030' and fila['LOC'].zfill(4) == '0001':
                clave = f"26030{fila['LOC'].zfill(4)}{fila['AGEB'].zfill(4)}{fila['MZA'].zfill(3)}"
                edades[clave] = [entero(fila[c]) for c in ('POBTOT', 'POB0_14', 'POB65_MAS')]
    manzanas = []
    for m in json.loads((DATOS / 'manzanas.json').read_text(encoding='utf-8'))['features']:
        if m['geometry']:
            p = m['properties']
            manzanas.append({'forma': shapely.make_valid(transform(A_UTM, shape(m['geometry']))), 'edades': edades.get(p['cvegeo']),
                             'poblacion': entero(p.get('pob_total')) or 0, 'viviendas': entero(p.get('total_viviendas_habitadas')) or 0})
    return manzanas


def repartir(manzanas, colonias):
    """Cada manzana va a la colonia que la contiene; si ninguna, a la más cercana, que crece para incluirla."""
    arbol = shapely.STRtree([c['forma'] for c in colonias])
    lejanas = 0
    for m in manzanas:
        punto = m['forma'].representative_point()
        dentro = [i for i in arbol.query(punto) if colonias[i]['forma'].contains(punto)]
        if dentro:
            colonias[dentro[0]]['manzanas'].append(m)
            continue
        cercana = arbol.nearest(m['forma'])
        if colonias[cercana]['forma'].distance(m['forma']) > CERCA_M:
            lejanas += m['poblacion']
            continue
        colonias[cercana]['manzanas'].append(m)
        colonias[cercana]['pedazos'].append(m['forma'])
    ocupado = unary_union([c['forma'] for c in colonias])
    for c in colonias:
        if c['pedazos']:
            nuevo = unary_union(c['pedazos']).difference(ocupado)
            c['forma'] = solo_poligonos(unary_union([c['forma'], nuevo]))
    return lejanas


def nombres_unicos(colonias):
    """Dos colonias con el mismo nombre se distinguen por código postal y, si hace falta, por número."""
    grupos = defaultdict(list)
    for c in colonias:
        grupos[c['nombre']].append(c)
    for nombre, iguales in grupos.items():
        if len(iguales) == 1 and nombre != 'Sin Nombre':
            continue
        vistos = defaultdict(int)
        for c in sorted(iguales, key=lambda c: -c['forma'].area):
            etiqueta = f"{nombre if nombre != 'Sin Nombre' else 'Zona sin nombre'} (CP {c['cp']})" if c['cp'] else nombre
            vistos[etiqueta] += 1
            c['nombre'] = etiqueta if vistos[etiqueta] == 1 else f'{etiqueta[:-1]}, zona {vistos[etiqueta]})'


def promedio(celdas, capa, cuantas):
    validas = (celdas > 0) & np.isfinite(capa)
    suma = np.bincount(celdas[validas], capa[validas], cuantas + 1)
    total = np.bincount(celdas[validas], minlength=cuantas + 1)
    with np.errstate(invalid='ignore', divide='ignore'):
        return (suma / total)[1:]


def vegetacion_pct(fraccion):
    """Ecuación 1 de López González y col. (2021), hecha para Hermosillo."""
    return np.minimum(145.609 * fraccion ** 1.0121, 100)


def main(anio):
    colonias = leer_colonias()
    manzanas = leer_manzanas()
    lejanas = repartir(manzanas, colonias)
    colonias = [c for c in colonias if c['manzanas'] and c['forma'].area > 1000]
    nombres_unicos(colonias)

    transformacion, ancho, alto = cuadricula()
    celdas = rasterize(((c['forma'], i + 1) for i, c in enumerate(colonias)), (alto, ancho), transform=transformacion, dtype='int32')
    fraccion, superficie = leer_capa(f'vegetacion_{anio}.tif'), leer_capa(f'superficie_{anio}.tif')
    verdes = vegetacion_pct(promedio(celdas, fraccion, len(colonias)))
    calores = promedio(celdas, superficie, len(colonias))

    formas = shapely.coverage_simplify([c['forma'] for c in colonias], TOLERANCIA_M)
    rasgos = []
    for c, forma, verde, calor in zip(colonias, formas, verdes, calores):
        if not np.isfinite(calor) or not np.isfinite(verde):
            print('sin medición de satélite:', c['nombre'])
            continue
        suma = lambda campo: sum(m[campo] for m in c['manzanas'])
        edades = [m['edades'] for m in c['manzanas'] if m['edades'] and None not in m['edades']]
        personas, ninos, mayores = (sum(e[i] for e in edades) for i in range(3))
        porcentaje = lambda n: round(100 * n / personas, 1) if personas >= MINIMO_PARA_EDADES else None
        area = c['forma'].area
        rasgos.append({'type': 'Feature', 'geometry': mapping(shapely.set_precision(transform(A_GRADOS, forma), 1e-5)), 'properties': {
            'nombre': c['nombre'], 'poblacion': suma('poblacion'), 'viviendas': suma('viviendas'), 'manzanas': len(c['manzanas']),
            'area_ha': round(area / 10000, 2), 'densidad_hab_km2': round(suma('poblacion') / (area / 1e6)),
            'menores_15_pct': porcentaje(ninos), 'mayores_65_pct': porcentaje(mayores), 'marginacion': c['marginacion'],
            'indice_marginacion': round(c['indice'], 4),
            'vegetacion_pct': round(float(verde), 1), 'temp_superficie_c': round(float(calor), 1),
            'banqueta_m': round(sum(m['forma'].length for m in c['manzanas']))}})
    rasgos.sort(key=lambda r: unicodedata.normalize('NFD', r['properties']['nombre']))

    dentro = celdas > 0
    salida = {'type': 'FeatureCollection', 'ciudad': {
        'temp_superficie_c': round(float(np.nanmean(superficie[dentro])), 1),
        'vegetacion_pct': round(float(vegetacion_pct(np.nanmean(fraccion[dentro]))), 1), 'periodo': f'verano de {anio}'}, 'features': rasgos}
    SALIDA.write_text('const COLONIAS_HERMOSILLO=' + json.dumps(salida, ensure_ascii=False, separators=(',', ':')) + ';\n',
                      encoding='utf-8', newline='\n')
    total = sum(r['properties']['poblacion'] for r in rasgos)
    print(f"{len(rasgos)} colonias, {total:,} habitantes ({lejanas:,} viven a más de {CERCA_M} m de una colonia)")
    print('ciudad:', salida['ciudad'])


if __name__ == '__main__':
    main(int(sys.argv[1]))
