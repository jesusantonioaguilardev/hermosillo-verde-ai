# Programas que generan el mapa

Descargan datos oficiales y escriben `data/colonias_hermosillo.js`. Hace falta Python 3.11 o más reciente, internet y unos 100 MB libres. No piden claves ni cuentas.

```
cd herramientas
pip install -r requirements.txt
python 1_descargar.py
python 2_satelite.py 2026
python 3_colonias.py 2026
```

| Programa | Qué hace | Fuente |
|---|---|---|
| `1_descargar.py` | Baja colonias, manzanas y Censo | CONAPO e INEGI |
| `2_satelite.py` | Mide vegetación (mayo y junio) y temperatura de superficie (junio a agosto) | Sentinel-2, Landsat 8 y 9 |
| `3_colonias.py` | Une todo por colonia y escribe el mapa | |

**Para actualizarlo cada año,** corre los dos últimos con el año nuevo, desde septiembre. Después corre las pruebas de `tests/`, revisa el mapa en el navegador y actualiza las fechas y cifras de `metodologia.html`.

Las fórmulas, sus fuentes y sus límites están en [metodologia.html](../metodologia.html). El número de árboles y la reducción se calculan en la página, en `js/app.js`.

Las descargas quedan en `herramientas/datos/`, que no se sube al repositorio.
