# Hermosillo Verde

Simulador de reforestación urbana para Hermosillo. **Demo en línea:** https://jesusantonioaguilardev.github.io/hermosillo-verde-ai/ (con `?verano` abre en el escenario de julio).

Muestra en un mapa las 280 colonias de la ciudad, estima qué tan expuesta está cada una al calor y sugiere cuántos árboles nativos plantar y de qué especies.

## Cómo correrlo

1. Copia `js/config.example.js` como `js/config.js` y pon tu clave de OpenWeatherMap.
2. Abre `index.html` en el navegador. No necesita servidor ni instalación.

Sin clave, el mapa funciona igual con una temperatura fija de 40 °C.

Para abrir directo en el escenario de verano, agrega `?verano` a la dirección (por ejemplo `index.html?verano`).

## Pitch en 1 minuto

**Problema.** En los días más calurosos del verano Hermosillo pasa de 45 °C, y las colonias más densas y con menos sombra son las que más se calientan. Con árboles y agua limitados, la pregunta es dónde plantar primero.

**Solución.** Hermosillo Verde junta en un solo mapa la temperatura del día, la población y la densidad de cada colonia (Censo 2020, por AGEB) y el terreno donde se puede plantar. Para cada colonia dice:
- qué tan grave es su isla de calor (crítica, alta o moderada),
- cuántos árboles caben en su terreno utilizable,
- qué especies nativas usar (mezquite, palo verde, palo fierro, palo brea),
- y descarga el diagnóstico para entregarlo al comité vecinal o al municipio.

**Demo (30 segundos).**
1. Abre el mapa: cada color es una colonia según su riesgo de calor.
2. Pulsa **"Ver una tarde de julio"** para ver el mapa en pleno verano.
3. Toca una colonia roja: población, terreno utilizable, árboles a plantar y especies.
4. Pulsa **"Descargar diagnóstico"**.

**Siguiente paso.** Registrar cada jornada de plantación como un sitio y contar los árboles que siguen vivos, no solo los plantados.

## Datos y cálculos

| Dato | Fuente |
|---|---|
| Colonias, población, viviendas y densidad | Censo 2020 de INEGI, agregado por AGEB (`data/colonias_hermosillo.js`) |
| Temperatura del día | OpenWeatherMap (temperatura del aire, se actualiza cada 10 minutos) |
| Mapa base | OpenStreetMap |

- **Temperatura por colonia** = temperatura del día + ajuste por densidad (de −1 a +3.5 °C). Es una estimación, no una medición por colonia.
- **Severidad:** crítica arriba de 44 °C, alta de 41 a 44 °C y moderada debajo de 41 °C.
- **Árboles** = terreno utilizable × fracción plantable (20 %, 14 % u 8 % según la severidad) ÷ 28.27 m² de copa por árbol.
- **Escenario de verano:** usa 43 °C como temperatura base de una tarde de julio.

## Estructura

```
index.html                 página
css/style.css              estilos
js/app.js                  mapa, cálculos y diagnóstico
js/config.example.js       plantilla de la clave de la API
data/colonias_hermosillo.js  colonias en GeoJSON
```
