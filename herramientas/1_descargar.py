"""Descarga las fuentes oficiales a herramientas/datos/. Lo que ya está no se vuelve a bajar."""
import urllib.request
import zipfile

from comun import DATOS

INEGI = 'https://www.inegi.org.mx/contenidos'
CONAPO = 'https://conapo.segob.gob.mx/work/models/CONAPO/Datos_Abiertos'
FUENTES = {
    'manzanas.json': 'https://gaia.inegi.org.mx/wscatgeo/v2/geo/mza/26/030/0001',
    'censo.zip': f'{INEGI}/programas/ccpv/2020/datosabiertos/ageb_manzana/ageb_mza_urbana_26_cpv2020_csv.zip',
    'colonias.zip': f'{CONAPO}/Colonia/imc2020_shp.zip',
}

DATOS.mkdir(exist_ok=True)
for nombre, url in FUENTES.items():
    destino = DATOS / nombre
    if destino.exists():
        print('ya estaba ', nombre)
        continue
    print('descargando', nombre)
    parcial = destino.with_suffix('.parcial')
    with urllib.request.urlopen(url, timeout=120) as respuesta, open(parcial, 'wb') as archivo:
        while bloque := respuesta.read(1 << 20):
            archivo.write(bloque)
    parcial.rename(destino)
    if destino.suffix == '.zip':
        with zipfile.ZipFile(destino) as comprimido:
            comprimido.extractall(DATOS / destino.stem)
