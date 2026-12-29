# Hermosillo Verde

Simulador de reforestación urbana para Hermosillo. **Demo en línea:** https://hermosillo-verde-ai.vercel.app/ (con `?verano` abre en el escenario de julio).

Muestra en un mapa las 280 colonias de la ciudad, estima qué tan expuesta está cada una al calor y sugiere cuántos árboles nativos plantar y de qué especies.

## Cómo correrlo

1. La clave de OpenWeatherMap está en `js/config.js`. Para usar otra, cámbiala ahí.
2. Abre `index.html` en el navegador. No necesita servidor ni instalación.

Si la clave falla, el mapa funciona igual con una temperatura fija de 40 °C.

Para abrir directo en el escenario de verano, agrega `?verano` a la dirección (por ejemplo `index.html?verano`).

Para guardar sitios y reportes hay que conectar Supabase: sigue [supabase/README.md](supabase/README.md). Sin eso, el mapa de colonias funciona igual.

## Pitch en 1 minuto

**Problema.** En los días más calurosos del verano Hermosillo pasa de 45 °C, y las colonias más densas y con menos sombra son las que más se calientan. Con árboles y agua limitados, la pregunta es dónde plantar primero.

**Solución.** Hermosillo Verde junta en un solo mapa la temperatura del día, la población y la densidad de cada colonia (Censo 2020, por AGEB) y el terreno donde se puede plantar. Para cada colonia dice:
- qué tan grave es su isla de calor (crítica, alta o moderada),
- cuántos árboles caben en su terreno utilizable,
- qué especies nativas usar (mezquite, palo verde, palo fierro, torote),
- y descarga el diagnóstico para entregarlo al comité vecinal o al municipio.

**Demo (30 segundos).**
1. Abre el mapa: cada color es una colonia según su riesgo de calor.
2. Pulsa **"Ver una tarde de julio"** para ver el mapa en pleno verano.
3. Toca una colonia roja: población, terreno utilizable, árboles a plantar y especies.
4. Pulsa **"Descargar diagnóstico"**.

**Seguimiento.** En la pestaña **Sitios**, cada jornada de plantación se registra como un sitio. El comité cuenta los árboles vivos cada tres meses y los vecinos reportan cómo está el sitio con una foto.

**Siguiente paso.** Priorizar las colonias con temperatura de superficie, cobertura vegetal y vulnerabilidad social.

## Datos y cálculos

| Dato | Fuente |
|---|---|
| Colonias, población, viviendas y densidad | Censo 2020 de INEGI, agregado por AGEB (`data/colonias_hermosillo.js`) |
| Temperatura del día | OpenWeatherMap (temperatura del aire, se actualiza cada 10 minutos) |
| Mapa base | OpenStreetMap |

- **Temperatura por colonia** = temperatura del día + ajuste por densidad (de −1 a +3.5 °C). Es una estimación, no una medición por colonia.
- **Severidad:** crítica arriba de 44 °C, alta de 41 a 44 °C y moderada debajo de 41 °C.
- **Árboles** = terreno utilizable × fracción plantable (20 %, 14 % u 8 % según la severidad) ÷ 28.27 m² de copa por árbol.
- **Reducción estimada** = puntos de cobertura que suman los árboles (copa total ÷ área de la colonia) × 0.11 °C. Se basa en López González y col. (2021): en Hermosillo, 10 % más de vegetación se asocia con 1.1 °C menos de temperatura superficial. Es una asociación, no un efecto garantizado, y no habla de la temperatura del aire.
- **Supervivencia de un sitio** = vivos en el último conteo ÷ plantados. La cifra general usa solo los sitios de la muestra que ya tienen conteo.
- **Escenario de verano:** usa 43 °C como temperatura base de una tarde de julio.

## Estructura

```
index.html                 página
css/style.css              estilos
js/app.js                  mapa, cálculos y diagnóstico
js/sitios.js               sitios, conteos y reportes vecinales
js/perfil.js               perfil, equipo y contraseña inicial
js/datos.js                descarga de datos abiertos
js/config.js               claves de OpenWeatherMap y Supabase
js/redirigir.js            manda la dirección vieja de GitHub Pages a la de Vercel
supabase/schema.sql        tablas y permisos
metodologia.html           fórmulas, fuentes y límites
privacidad.html            aviso de privacidad
img/google.svg             logotipo del botón de Google
vendor/                    Leaflet, Font Awesome y cliente de Supabase, con su versión en el nombre
vercel.json                cabeceras de seguridad de la página publicada
data/colonias_hermosillo.js  colonias en GeoJSON
```

## Pruebas

```
cd tests
npm install
npm test
```

Corren `supabase/schema.sql` en un Postgres en memoria y comprueban qué puede hacer cada rol. GitHub las ejecuta en cada pull request.
## Licencia

- **Código:** [MIT](LICENSE).
- **Datos** de sitios y conteos, y diagnósticos por colonia: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es). Se pueden usar citando a Hermosillo Verde.
- La población y las viviendas vienen del Censo 2020 de INEGI y siguen sus [términos de libre uso](https://www.inegi.org.mx/inegi/terminos.html). El mapa base es de OpenStreetMap.
- Las fotos de los reportes no están incluidas en la licencia.
