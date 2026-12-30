# Hermosillo Verde

Simulador de reforestación urbana para Hermosillo. **Demo en línea:** https://hermosilloverde.neurovectorlab.com/.

Muestra en un mapa 639 colonias de la ciudad, compara qué tan caliente está cada una y sugiere cuántos árboles nativos plantar y de qué especies.

## Cómo correrlo

1. La clave de OpenWeatherMap está en `js/config.js`. Para usar otra, cámbiala ahí.
2. Abre `index.html` en el navegador. No necesita servidor ni instalación.

Sin clave del clima, el mapa funciona igual: solo deja de mostrar la temperatura del momento.

Los sitios y reportes se guardan en AWS. Al abrir el archivo directamente no hay conexión con esa base, pero el mapa de colonias funciona igual. Para administrar cuentas y publicar, sigue [docs/administracion.md](docs/administracion.md).

## Pitch en 1 minuto

**Problema.** En los días más calurosos del verano Hermosillo pasa de 45 °C, y las colonias más densas y con menos sombra son las que más se calientan. Con árboles y agua limitados, la pregunta es dónde plantar primero.

**Solución.** Hermosillo Verde junta en un mapa la población de INEGI y lo que miden los satélites: qué tan caliente está la superficie de cada colonia y cuánta vegetación tiene. Para cada colonia dice:
- cuánto más caliente o fresca está que el resto de la ciudad,
- cuántos árboles nativos plantar para llegar a la vegetación de Tucson, y si caben en sus banquetas,
- cuánto bajaría la temperatura, según un estudio hecho en Hermosillo,
- y descarga el diagnóstico para entregarlo al comité vecinal o al municipio.

**Demo (30 segundos).**
1. Abre el mapa: en rojo, las colonias más calientes que el promedio.
2. Busca tu colonia.
3. Lee cuántos árboles necesita y por qué.
4. Pulsa **"Descargar diagnóstico"**.

**Seguimiento.** En la pestaña **Sitios plantados**, cada jornada de plantación se registra como un sitio. El comité cuenta los árboles vivos cada tres meses y los vecinos reportan cómo está el sitio con una foto.

**Siguiente paso.** Priorizar las colonias con temperatura de superficie, cobertura vegetal y vulnerabilidad social.

## Datos y cálculos

Las fórmulas, fuentes y límites están en [metodologia.html](metodologia.html), que también se abre desde la página en "Cómo se calcula".

| Dato | Fuente |
|---|---|
| Manzanas, población, viviendas y edades | INEGI: Marco Geoestadístico 2025 y Censo 2020 |
| Límites y nombres de las colonias | CONAPO, 2020 |
| Temperatura de superficie | Landsat 8 y 9, junio a agosto de 2026 |
| Vegetación | Sentinel-2, mayo y junio de 2026 |
| Temperatura del aire en vivo | OpenWeatherMap; solo informativa |
| Mapa base | OpenStreetMap |

## Estructura

```
index.html                 página
css/style.css              estilos
js/app.js                  mapa, cálculos y diagnóstico
js/sitios.js               sitios, conteos y reportes vecinales
js/perfil.js               perfil, equipo y contraseña nueva
js/datos.js                descarga de datos abiertos
js/config.js               clave de OpenWeatherMap; lee las direcciones del backend que herramientas/construir.mjs pone en index.html
js/redirigir.js            manda la dirección vieja de GitHub Pages a la actual
migrations/                tablas, permisos y reglas en el backend de Amplify
functions/                 función Lambda de fotos y borrado de cuenta, y su template.yaml
docs/administracion.md     altas del comité, publicación y respaldo
amplify.jsonc              publicación y cuentas en AWS Amplify
metodologia.html           fórmulas, fuentes y límites
privacidad.html            aviso de privacidad
img/                       icono de la página e imagen que aparece al compartir el enlace
vendor/                    Leaflet, Font Awesome y el SDK del backend de Amplify, con su versión en el nombre
vercel.json                redirige la dirección de Vercel a la actual
data/colonias_hermosillo.js  colonias en GeoJSON
herramientas/              programas que generan los datos del mapa y herramientas/construir.mjs, que compila la página para AWS
```

## Pruebas

```
cd tests
npm install
npm test
```

La función de fotos tiene las suyas, con dependencias propias:

```
cd functions
npm ci
npm test
```

Las primeras corren `migrations/` en un Postgres en memoria y comprueban qué puede hacer cada rol. GitHub las ejecuta en cada pull request.

## Licencia

- **Código:** [MIT](LICENSE).
- **Datos** de sitios y conteos, y diagnósticos por colonia: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es). Se pueden usar citando a Hermosillo Verde.
- Los límites de las colonias son de CONAPO. La población y las viviendas son de INEGI y siguen sus [términos de libre uso](https://www.inegi.org.mx/inegi/terminos.html). El mapa base es de OpenStreetMap.
- Las fotos de los reportes no están incluidas en la licencia.
