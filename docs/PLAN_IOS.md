# Plan: Apisense para iPhone (estilo Cupertino) en menos de 6 horas

Escrito el 30 nov 2026, partiendo de la app 0.4.3.

**Estado (30 nov): fases 0 a 5 hechas en la rama `ios/cupertino`.** Diseño Cupertino y ajustes aplicados; el recorrido de demostración pasa en el simulador, con capturas de las pantallas en claro y oscuro (mapa incluido); la app real abre en el simulador; el `.ipa` sin firmar se genera y pasa sus comprobaciones. En esa vuelta, el trabajo de la app real quedó en rojo por un error de la comprobación (ya corregido, **sin volver a ejecutar**). **Falta la fase 6:** instalar en el iPhone y probar. Decisiones tomadas: iPhone real, sin Mac ni Apple Developer (ruta B).

## 1. Objetivo

1. La misma app, con las mismas funciones y el mismo servidor.
2. En iPhone se ve y se comporta como una app de iOS (Cupertino). **Android no cambia.**
3. Compilada y comprobada dentro del plazo.

## 2. Lo que ya está a favor y lo que no

| Dato | Efecto |
|---|---|
| El proyecto ya declara iOS (`app.json`) y hay un trabajo de GitHub que compila para el simulador (`.github/workflows/native-demo.yml`, trabajo `ios`) | No se empieza de cero |
| Ese trabajo salió bien una vez, el 27 oct, en 9 min | Fue con una app más vieja: **no garantiza que la de hoy compile**. A favor: después se quitaron las librerías más difíciles (ONNX, Bluetooth, mapas, MQTT, NativeWind) |
| Revisado por Opus el 30 nov: `package-lock.json` ya trae lo que una Mac necesita; el mapa, la base local y los recordatorios no tienen código que solo sirva en Android | Menos sorpresas; sigue **sin probarse** en iOS |
| El repositorio es público | Las Mac de GitHub no cuestan |
| GitHub ya tiene la dirección y la clave pública del proyecto como variables | La versión real puede compilarse allí sin ajustes nuevos |
| Casi toda la interfaz pasa por `src/components/ui/` | El estilo se cambia en pocos archivos, sin rehacer pantallas |
| Esta PC es Windows | No hay simulador ni Xcode: cada prueba es una compilación en GitHub (15 a 25 min, estimado) |
| No se subió nada de lo hecho desde el 28 nov (sin commit) | GitHub no puede compilar la app actual hasta que se suba |

## 3. Cómo llegar a un iPhone

| Ruta | Qué entrega | Qué necesita | En 6 h |
|---|---|---|---|
| **A. Simulador** | La app corriendo en un iPhone simulado; capturas y video del recorrido | Solo GitHub | Sí, es la base |
| **B. Tu iPhone con Apple ID gratis** | A + la app instalada en tu teléfono desde Windows con Sideloadly (programa de terceros) | iPhone, cable, «Modo de desarrollador», tu Apple ID (lo escribes solo tú; mejor uno secundario). Caduca a los **7 días** | Probable, sin garantía |
| C. Mac prestada o propia | Instalar con Xcode en el iPhone con Apple ID gratis | Mac con Xcode reciente | Sí, si la Mac ya está lista |
| D. Apple Developer de pago | TestFlight o instalación ad hoc | Cuenta **ya activa**. Darse de alta puede tardar de días a semanas; registrar un iPhone nuevo, hasta 24–72 h | Solo si ya la tienes |
| ~~Expo Go~~ | — | La app **no guarda datos sin SQLCipher** (`src/db/openRepository.ts`), y Expo Go no trae esa parte nativa (según su configuración; no se probó). Usarlo obligaría a quitar el cifrado | Descartado |

**Recomendación: B, con A como entrega asegurada.** La ruta A se construye primero; B es un paso más sobre lo mismo.

**Lo que la ruta B pide de ti** (puedes adelantarlo mientras trabajo):

- Instalar en la PC **iTunes desde el sitio de Apple** (no el de Microsoft Store; Sideloadly usa sus controladores) y **Sideloadly**. Unos 15 min.
- El «Modo de desarrollador» del iPhone aparece **después del primer intento** de instalar y pide reiniciar el teléfono.
- Una cuenta gratis permite 3 apps instaladas así y 10 identificadores cada 7 días. Si el nombre `com.apisense.app` no está libre, se deja que Sideloadly lo cambie.

## 4. Qué funcionará y qué no en iPhone

| Función | En iPhone |
|---|---|
| Entrar, datos sin señal cifrados, sincronización, colmenas, notas, estado manual, reportes, administración, clima | Se espera que funcione igual; **sin probar** |
| Mapa de la ubicación | Se espera que funcione; hay que comprobar que iOS envíe el nombre de la app a OpenStreetMap (si no, lo bloquea) |
| Enlace de confirmación del correo (`apisense://`) | Se espera que funcione en la app instalada (rutas B, C, D) |
| Recordatorios del teléfono | Se espera que funcionen |
| **Alertas del nodo con la app cerrada** | **No.** Requieren Apple Developer de pago, clave de Apple (APNs) en Firebase y cambios en la app y el servidor. Las alertas se ven **dentro de la app**. La notificación se demuestra con el teléfono Android |

## 5. Diseño Cupertino (solo iOS)

| Elemento | Hoy | En iPhone | Dónde |
|---|---|---|---|
| Barra inferior | Estilo Material, con píldora | Barra de pestañas de iOS: 49 pt, icono y texto, línea fina, color de marca en la activa. Se conservan los `testID` `nav-…` que usan las pruebas | `ui/BottomNav.tsx` |
| Encabezado | Barra con título y flecha | Título grande en Inicio, Colmenas y Ajustes; en las demás, título centrado y «‹ Atrás» (la etiqueta para lectores y pruebas sigue siendo «Volver») | `ui/Screen.tsx` |
| Cambio de pantalla | Deslizar o desvanecer | Transición nativa y gesto de volver **solo al entrar en un detalle**; en Inicio, Colmenas y Ajustes el gesto se apaga (si no, salta a la pestaña anterior) | `app/_layout.tsx` |
| Letra | Plus Jakarta | Letra del sistema (San Francisco), con sus pesos. Está escrita en 4 puntos de `ui/index.tsx`; el `monospace` de `admin/hive.tsx` pasa a `Menlo` | `ui/index.tsx` |
| Colores de fondo | Crema y tarjetas con borde | Fondo agrupado de iOS, bloques sin borde; se conserva el color miel | `ui/theme.tsx` |
| Filas de Ajustes | Tarjetas separadas | Lista agrupada con separadores y flecha | `LinkRow.tsx`, `ui/index.tsx` |
| Selector (Claro/Oscuro, estado) | Botones sueltos | Control segmentado de iOS | `ui/index.tsx` |
| Menú de tres puntos | Menú flotante propio | Hoja de acciones nativa (`ActionSheetIOS`), «Quitar» en rojo | `ui/OverflowMenu.tsx` |
| Iconos de navegación y menú | Material | Estilo iOS con Ionicons (ya incluido, sin librería nueva) | `ui/index.tsx` |
| Interruptores, avisos, deslizar para actualizar | Nativos | Ya son los de iOS | — |

Regla: las variantes van **dentro de los componentes compartidos** (`Platform.OS === "ios"` o archivos `.ios.tsx`). Las pantallas no se duplican.

## 6. Fases y horario

Hora 0 = cuando respondas las decisiones del punto 9 y des permiso para subir el código.

| Fase | Horas | Trabajo | Se da por terminada cuando |
|---|---|---|---|
| 0. Preparar | 0:00–0:20 | Rama nueva; quitar datos personales de lo que se publicará (nombre del iPhone en `tools/edge-ai/tests/test_provision.py`, identificador del nodo en `docs/PLAN_NODO_SOLAR.md`); dejar fuera los documentos internos y revisar que no entre `.claude/`; buscar claves; commit y subida | La rama está en GitHub y la revisión sale limpia |
| 1. Primera compilación | 0:20–1:10 | **La app tal como está** (demo, simulador). Se lanza con `gh workflow run native-demo.yml --ref <rama> -f field_app=false -f platform=ios`. Primer paso del trabajo: comprobar que la Mac de GitHub aún trae Xcode 26.2; si no, cambiarlo | La app abre en el simulador y pasa el recorrido de demostración |
| 2. Base Cupertino | 1:10–2:40 | Colores, letra, barra de pestañas, encabezados, transiciones, listas, selector, menú, iconos. Pruebas y tipos aquí mismo, en la PC | Pruebas y tipos bien; lo de Android no cambia |
| 3. Ajustes de función | 2:40–3:10 | Texto «alertas con la app cerrada solo en Android»; los reportes dirán `iOS <versión>` (hoy solo «ios»); textos que hablan del «Atrás» de Android; **plugin local solo para iOS, el último de `app.json`, que borra `aps-environment`** (Expo lo agrega solo porque `expo-notifications` está instalado) y comprobación del archivo de permisos generado | Sin textos de Android en iPhone y sin el permiso de notificaciones de pago |
| 4. Comprobar en simulador | 3:10–4:30 | Recorrido automático con una captura por pantalla, claro y oscuro (hasta 3 vueltas). **Además, compilar la app real para el simulador** (trabajo propio con `EXPO_PUBLIC_DEMO_ONLY=0`, las variables del repositorio y el esquema `Apisense`): así entrar y sincronizar no se prueban por primera vez en tu teléfono | Todas las pantallas revisadas; la app real abre en el simulador; video guardado |
| 5. Archivo para iPhone (ruta B) | 4:30–5:15 | Trabajo nuevo **dentro de `native-demo.yml`** (un archivo de flujo nuevo no se puede lanzar desde una rama): app real, para dispositivo, sin firmar (`.ipa`). El permiso `aps-environment` se comprueba en el archivo generado antes de compilar: en un `.ipa` sin firmar su ausencia no prueba nada | El `.ipa` se descarga y no lleva ninguna clave privada |
| 6. En tu iPhone y entrega | 5:15–6:00 | Tú instalas con Sideloadly; probamos entrar, **cerrar y abrir sin señal** (confirma el llavero), colmenas, mapa, estado manual y reporte | Lista de lo comprobado y de lo que no |

**Cortes para no pasarnos:**

- Si a la **1:30** no compila, se detiene el diseño y solo se arregla la compilación.
- Si a las **3:15** falta diseño, quedan barra de pestañas, encabezados, letra y menú; lo demás se anota.
- Si a las **5:30** no se instala en el iPhone, se entrega la ruta A: capturas, video y la app de simulador.

## 7. Cómo se comprueba

- En la PC: `npm run typecheck` y las 577 pruebas.
- En GitHub (Mac): compilación, `scripts/verify-native-policy.py ios` (transporte seguro, sin micrófono ni Bluetooth), recorrido Maestro `.maestro/demo.yaml` ampliado con capturas, y que el archivo de permisos no traiga `aps-environment`.
- Las compilaciones se lanzan **de una en una**: el flujo cancela la anterior de la misma rama.
- En el iPhone (ruta B): entrar con tu cuenta, cerrar y abrir sin señal, abrir una colmena, mapa y coordenadas, enviar un reporte.
- Android: no se entrega otro APK; la 0.4.3 instalada no se toca.

## 8. Riesgos

| Riesgo | Qué se hace |
|---|---|
| La app de hoy no compila en iOS o la Mac de GitHub cambió de Xcode | Fase 1 antes que el diseño |
| Cada prueba tarda 15 a 25 min y puede haber fila en GitHub | Agrupar cambios; como máximo unas 6 compilaciones en el plazo |
| La firma gratis rechaza el permiso de notificaciones que Expo agrega solo | Plugin que lo borra en iOS (fase 3) |
| Sideloadly pide tu Apple ID y es de terceros | Lo descargas y usas solo tú; usa un Apple ID secundario. Si no quieres, ruta A |
| El repositorio es público: lo que se suba lo puede ver cualquiera, y los archivos compilados los puede bajar quien tenga cuenta de GitHub | Revisión de secretos y datos personales en la fase 0. El `.ipa` lleva lo mismo que el APK: dirección y clave **pública** |
| La app en iPhone no se puede depurar desde Windows | El simulador cubre casi todo; en el iPhone se prueba una lista corta |

## 9. Lo que necesito de ti antes de empezar

1. **¿Qué se va a evaluar?** La app en un iPhone real, o basta con verla funcionando en el simulador (capturas y video).
2. **¿Tienes una Mac a mano o una cuenta de Apple Developer de pago ya activa?**
3. **¿Me das permiso para hacer commit y subir una rama a tu repositorio público de GitHub?** Antes quito el nombre de tu iPhone y el identificador del nodo y te muestro la revisión. No se mezcla con `main`.
4. Para la ruta B: modelo de tu iPhone y versión de iOS, y si tienes el cable para conectarlo a esta PC.

## 10. Fuera de alcance en estas 6 horas

Publicar en App Store o TestFlight; alertas con la app cerrada en iPhone; diseño propio para iPad (la app abrirá, sin adaptar); cambios en Supabase; cambios en el nodo.

## Fuentes

- [Expo Go para SDK 57 e inicio de sesión](https://expo.dev/changelog/expo-go-57-login)
- [Distribución interna con EAS (requisitos de Apple)](https://docs.expo.dev/build/internal-distribution/)
- [expo-sqlite y SQLCipher](https://docs.expo.dev/versions/v57.0.0/sdk/sqlite/)
- [Sideloadly: preguntas frecuentes (caducidad y límites)](https://sideloadly.io/faq)
- [Foro de Apple sobre tiempos de alta](https://developer.apple.com/forums/thread/822540)
