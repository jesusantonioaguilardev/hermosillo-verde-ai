Vas a pasar los datos, las cuentas y las fotos de Hermosillo Verde de Supabase a AWS Amplify Gen 3. La página ya está publicada en AWS; falta lo demás. No tienes contexto previo: todo lo necesario está en este repositorio.

Lee completos, en este orden:
1. .kiro/steering/proyecto.md
2. .kiro/specs/mudanza-aws/requirements.md
3. .kiro/specs/mudanza-aws/design.md
4. .kiro/specs/mudanza-aws/tasks.md

La especificación ya está aprobada: no la vuelvas a generar ni la reemplaces. Si encuentras un error en ella, dime cuál es y qué propones antes de cambiarla.

Haz las fases de tasks.md en orden y marca cada tarea al terminarla. En esta sesión haz solo las fases 1 y 2, y detente cuando abras el primer pull request.

Reglas que no puedes romper:
- Usa Amplify Gen 3 (comandos "aws amplifygen3"). No uses Gen 2, amplify.yml, AppSync ni DynamoDB. Ante la duda, consulta la documentación oficial que enlaza design.md; no adivines comandos.
- No hagas push a master ni fusiones nada sin que yo lo apruebe. Trabaja en la rama aws-datos.
- No crees, cambies ni borres nada en AWS, Supabase o Vercel sin mostrarme antes el comando y esperar mi aprobación. Las fases 1 y 2 se hacen solo en mi computadora y en GitHub.
- Nunca me pidas contraseñas ni claves secretas en el chat. Si hace falta una, dime dónde escribirla yo.
- No debilites permisos para que algo funcione: ni apagar RLS, ni usar service_role como atajo, ni abrir la CSP.
- No borres ni subas las carpetas hermosillo-verde-ai-colonias/ y promocion/.

Mi computadora usa Windows 11 con PowerShell. Se trabaja en WSL (Node 22, Docker y GitHub CLI); el AWS CLI se instala allí. Cuando algo me toque a mí (tareas marcadas [PERSONA]), detente y dame los pasos uno por uno, en español sencillo.

Antes de cambiar archivos, responde con:
1. Un resumen de lo que entendiste, en máximo 8 líneas.
2. Lo que necesitas de mí para empezar.
3. Cualquier contradicción o riesgo que veas entre el plan y el código.

Espera mi respuesta y luego empieza. Al terminar cada fase dime qué cambió, qué probaste con su resultado y qué no pudiste probar.
