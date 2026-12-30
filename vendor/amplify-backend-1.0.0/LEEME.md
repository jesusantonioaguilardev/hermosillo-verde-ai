# SDK del navegador para el backend de Amplify

Es `@aws-amplifygen3/backend-client-js` **1.0.0** (licencia Apache-2.0, ver `LICENSE` y `NOTICE`), empaquetado en un solo archivo que define la variable global `AmplifyBackend.createClient`. Con él la página llama a la Data API y a las cuentas del backend.

Se generó una sola vez, fuera del repositorio, con esbuild 0.28.2:

```
mkdir sdk && cd sdk && npm init -y
npm install @aws-amplifygen3/backend-client-js@1.0.0 esbuild@0.28.2
echo "export { createClient } from '@aws-amplifygen3/backend-client-js';" > entrada.mjs
npx esbuild entrada.mjs --bundle --minify --format=iife --platform=browser --global-name=AmplifyBackend --target=es2020 --legal-comments=none --outfile=amplify-backend.js
```

Se comprobó que el resultado no contiene `eval` ni `new Function`, así que funciona con la CSP estricta de la página.

SHA-256 de `amplify-backend.js`: `4ae5eb4670601ad3f24d255e4868dc1270311c44a4fd7a3f300abe029e2476c6`

Para actualizarlo, repite los pasos con otra versión y crea una carpeta nueva (`amplify-backend-<versión>`).
