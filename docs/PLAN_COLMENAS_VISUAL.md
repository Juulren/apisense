# Plan: Colmenas en cuadros (29 nov 2026)

**Estado (29 nov): pasos 1 a 3 hechos en la 0.3.5** (aprobado para antes de la presentación). Falta el paso 4 (encabezado y «Sin datos» en la pantalla de la colmena), correr Maestro y probar TalkBack. Pedido: cambiar el listado de «Colmenas» por cuadros con icono, nombre y estado de revisión; al tocar uno, ver sus datos, notas y los 14 días de sonido. Revisado con Opus contra el código.

## Icono (elegido el 29 nov)
**Colmena de cajas en un solo color, sin círculo detrás** (pedido del usuario: «la colmena sintética, sin el círculo amarillo»). `colmena.svg`, en un cuadro de 24 como los iconos de la app; café miel en el tema claro y amarillo en el oscuro. Las asas y la piquera son huecos, así que sirve sobre cualquier fondo. En el cuadro mide 48 (con 72 se veía muy grande) y el cuadro mide 156 × 148.

Para Figma (`docs/diseno/colmenas/`): `colmena.svg`, `cuadros-estados.svg`, `cuadros-estados-oscuro.svg`, `pantalla-colmenas-ejemplo.svg` (nombres y estados **de ejemplo**) y los signos `estado-*.svg`. Los `icono-*` y `opciones-*` son las alternativas descartadas.

Tarjetas cercanas a las actuales: contorno de 2, radio 24 y el estado en una etiqueta con signo y palabra.

## Los cuatro estados
Una sola regla para **Colmenas, Inicio y la pantalla de la colmena**, para que nunca se contradigan. Se aplica **el primero que se cumpla**:

| Orden | Estado | Cuándo, con datos que la app ya tiene |
|---|---|---|
| 1 | 🔴 **Alerta** · triángulo | El nodo avisó de un «sonido diferente» y nadie lo ha revisado |
| 2 | ⚪ **Sin sincronizar** · punteado | El teléfono no sincroniza hace horas: no se puede afirmar cómo está el nodo |
| 3 | 🟡 **Pendiente** · reloj | El nodo dejó de reportar (línea «Sin reportar»), **o** ya venció el plazo desde la última revisión |
| 4 | ⚪ **Sin revisar** · punteado | Nunca se ha anotado ni revisado un aviso |
| 5 | 🟢 **Revisada** · palomita | La última revisión está dentro del plazo |

- **Revisión** = una nota **o** haber revisado un aviso del nodo. Así, al revisar una alerta el cuadro lo refleja.
- **Plazo** según el recordatorio del apiario: diario = hoy; semanal = 7 días. Con «No»: 7 días y, vencido, vuelve a «Sin revisar», no a «Pendiente» (hoy la función `checkinDue` con «No» nunca vence y la app no la usa: necesita regla propia).
- **«Revisada» no significa «sana».** La app no diagnostica.
- Nodo recién vinculado que aún no envía: sigue las reglas de revisión y muestra «Esperando al nodo». Sin nodo: igual, sin esa línea.
- Falla de micrófono o batería baja: una línea de aviso, sin cambiar el color.
- **No hay un dato de «colmena con problemas»:** el rojo es la alerta sin revisar. Un botón «Marcar con problema» sería después (campo nuevo en el teléfono y en Supabase).

**Textos que cambian para no chocar:**
- La tarjeta del nodo dice hoy «Revisada» cuando solo se revisó una alerta (`NodeStatus.ts`): pasa a **«Alerta atendida»**.
- Inicio dice «Por revisar» (ámbar) para una alerta: pasa a **«Alerta»** en rojo. Su conteo de colmenas «con patrón estable» es otra cosa y no cambia.

## La pantalla, de arriba a abajo
| Parte | Pieza | Cambio |
|---|---|---|
| Barra, temporada, apiario y búsqueda | `AppScreen`, `SeasonBrief`, `Segmented`, `Field` | igual |
| «Colmenas · Mapa» | `Segmented` | «Lista» pasa a «Colmenas» |
| Conteo («1 alerta · 2 sin revisar») | `Label` | nuevo; solo los estados que haya |
| Rejilla | **`HiveTile`** (sustituye a `HiveRow`) con **`HiveIcon`** | nuevo |
| Vacío y «Añadir colmena» | `Empty`, `Button` | igual |

Orden por nombre, contando los números como números (1, 2, 10, Uno): cada colmena queda siempre en el mismo sitio.

## Al tocar un cuadro
La pantalla actual ya tiene el estado del nodo, avisos de temporada, el botón para revisar o anotar, los 14 días de sonido y las notas. **No se reordena.** Cambios:
1. Arriba, el mismo icono, nombre y estado del cuadro.
2. Los 14 días hoy **desaparecen** si la colmena no tiene mensajes: pasarán a decir «Sin datos de sonido en 14 días» (o «Sin nodo»). La lista muestra a la vista los 5 días más recientes **con mensajes**.

## Accesibilidad
- **Nunca solo color:** color, signo de forma distinta y palabra.
- Contraste medido, claro / oscuro: contornos 3.2 a 5.5 / 7.7 a 11.3 (mínimo 3); palabras 4.8 a 7.1 / 7.7 a 11.3 (mínimo 4.5). El verde y el ámbar actuales (2.5 y 2.1 sobre blanco) no alcanzan para contornos. Falta medir la etiqueta con su fondo teñido.
- Todo el cuadro es el botón. Lector de pantalla: etiqueta **«Abrir Uno»** (como hoy, para no romper las pruebas Maestro) y el estado como pista («Alerta por revisar»).
- Dos columnas; con letra grande o pantalla angosta, una. El nombre no se corta.

## Pasos
1. Regla de estados en `src/services/HiveStatus.ts`, con pruebas (incluye sin sincronizar y revisión de avisos).
2. `HiveIcon`, `HiveTile`, rejilla y conteo.
3. Usar la regla y los textos en Inicio y en la tarjeta del nodo.
4. Encabezado y «Sin datos» en la pantalla de la colmena.
5. Comprobar: tipos y pruebas, revisión por otro agente, emulador (claro, oscuro, letra grande, búsqueda), APK 0.3.5 y flujos Maestro que toquen esos textos.

**Tiempo estimado (sin medir):** 3 a 4 horas completo.
**Si se quiere antes de la presentación:** pasos 1 a 3 y comprobación en el emulador, unas 2 a 3 horas; el 4 y los flujos Maestro, después. La **0.3.4 se conserva** como respaldo. TalkBack en un teléfono real queda sin probar si no hay uno.

## Por decidir
1. ¿Revisar una alerta cuenta como revisión (propuesto)?
2. ¿Se hace antes de la presentación?

Ojo: en modo de prueba el nodo marca «diferente» con ruidos comunes, y «Uno» tiene avisos de prueba sin revisar: saldría en rojo hasta revisarlos.

## Resultado de la 0.3.5 (29 nov)
- Tipos bien y 521 pruebas en 48 archivos (dos corridas seguidas; una corrida anterior omitió un archivo sin avisar). Opus encontró un fallo del cambio: las alertas viejas revisadas podían sacar del límite de 500 una pendiente. Corregido, con prueba.
- En el emulador, con la cuenta del usuario y sin guardar nada: cuadros, Inicio y tarjeta del nodo en rojo para la alerta; tema claro y oscuro; letra a 1.5 (una columna, sin cortes) arrancando la app; búsqueda. Sin cierres. Solo había dos colmenas (una «Alerta», una «Sin revisar»): **ámbar, verde y «Sin sincronizar» no se vieron en pantalla** (los cubren las pruebas de la regla).
- **Fallo encontrado:** al cambiar el tamaño de letra del sistema **con la app abierta** aparece la pantalla de entrada con «No se pudieron abrir los datos de este teléfono». Cerrar la app y abrirla la recupera con la cuenta intacta. El cambio de hoy no toca la apertura de datos; no se comprobó en la 0.3.4.

