# Plan de implementación: nodo con panel solar, sin USB

**Estado (27 nov): plan aprobado. La fase 1 está publicada en el Supabase real. El firmware de la fase 2 está cargado en la placa y probado sin red; falta probarlo con un Wi-Fi real (28 nov).** Nada tiene commit (abajo, el estado de cada fase). No hay nada comprado. Siguen pendientes los datos de la fase 0. Los consumos, tamaños y tiempos son **estimaciones sin medir**.

**Objetivo:** el ESP32 escucha cada cierto tiempo, decide «habitual / diferente», envía a Supabase sin PC y funciona día y noche con panel y batería.

Complementa a `PLAN_EDGE_AI_ESP32.md`. Una prueba en campo **no demuestra que el detector acierte**: eso sigue dependiendo de grabaciones propias.

## Antes de conectar o comprar
1. **No conectes el panel a nada** sin saber su voltaje. Uno llamado «de 12 V» puede dar 18 a 22 V sin carga y quemar un cargador pequeño.
2. **No conectes una batería LiFePO4 directo al pin 3V3.** Llena llega a unos 3.65 V y el ESP32 aguanta 3.6 V.
3. **Desconecta los 5 V del sistema solar antes de conectar el USB.** En muchos DevKit pueden regresar corriente hacia la PC.

## Lo que hay hoy
| Parte | Estado |
|---|---|
| Escucha | La versión de campo toma **60 s cada 10 min** y aprende 7 días |
| Entre mediciones | **No duerme** |
| Envío | Solo por USB; la PC (`conectar_nodo.cmd`) le da la hora y reenvía |
| Hora del mensaje | El puente ya manda la hora en que lo oyó; el servidor usa la suya si falta o viene más de 10 min en el futuro |
| Sin hora | El nodo no aprende ni juzga |
| Lo aprendido | Se guarda en la flash cada 12 ventanas aprendidas |
| Batería y temperatura | El mensaje tiene los campos, pero no hay sensores |
| Servidor | `lora-uplink` acepta mensajes con **una clave general** |
| Hardware | ESP32 DevKit V1 e INMP441. El NRF24L01 no sirve para Wi-Fi ni LoRa |

## Decisión 1: cómo llega a internet
Define las compras. En el apiario **no hay Wi-Fi** y el módem de casa está a varios kilómetros.

| Camino | A favor | En contra |
|---|---|---|
| **A. Módem 4G en el apiario** | Usa el Wi-Fi del ESP32 | Necesita señal celular y chip con datos. **El módem puede gastar mucho más que el nodo** y necesitar su propio panel y batería grandes |
| **B. Módulo celular LTE en el nodo** | Un solo equipo | Señal, chip, picos de corriente altos y más programación. Hay que confirmar que el módulo sirva con las bandas de la compañía |
| **C. LoRa y puerta de enlace en casa** | Gasta poco en el apiario y no usa chip; la puerta de enlace se conecta a la corriente | **Esa distancia no está comprobada.** Hay que comprar y probar. A larga distancia puede haber que enviar menos seguido para respetar el uso justo de la red |

Un módem que gaste de 2 a 8 W todo el día consume de **48 a 192 Wh/día**; el nodo con reposo, unos 3 (estimado).

**Recomendación:** programar el envío como una pieza que se pueda cambiar y probarlo **primero con el Wi-Fi de casa**, sin comprar nada de radio. En paralelo, medir la señal celular en el apiario. Con señal, A sirve para un piloto; para dejarlo fijo, comparar B contra C con el consumo y el alcance medidos.

## Decisión 2: cómo duerme
Usar **reposo ligero** (*light sleep*), no profundo.
- Al salir del reposo profundo, el programa **se reinicia**. Hoy están solo en la memoria temporal el conteo de ventanas del día, el turno de aprendizaje, las últimas 4 decisiones y el contador. Usado tal cual, **nunca completaría un día de aprendizaje** y la regla «3 de 4» no funcionaría.
- El reposo ligero conserva esa memoria y el programa continúa donde iba.
- En un DevKit, el regulador, el chip USB y la luz de encendido siguen gastando; por eso el reposo profundo probablemente ahorraría poco más. Se confirma midiendo.

## Reglas del envío
1. **Hora:** al encender, conectar y pedir la hora de internet **antes** de enviar. Se corrige en cada conexión.
2. **Cada mensaje lleva la hora en que se midió.** La app muestra esa hora, no la de lectura. A un mensaje guardado **nunca** se le pone la hora del servidor.
3. **Sin internet:** guardar los pendientes en la flash, unos 10 días (cerca de 1,440), y enviarlos en orden al volver, **por lotes** de hasta 50 en una conexión. Sobreviven a un reinicio. Sin hora no se guardan.
4. **Sin duplicados:** un contador de arranques guardado en la flash y un número de mensaje que solo sube, ambos **fuera** del mensaje de 8 bytes (su contador solo cuenta hasta 15). Cada pendiente conserva los suyos.
5. **HTTPS comprobado:** con el paquete de certificados raíz del ESP32, sin fijar uno solo y sin desactivar la validación. Comprueba la cadena y el nombre del servidor; **no las fechas** del certificado (así viene el núcleo 4.0.0).
6. **Avisos atrasados:** hoy un «diferente» viejo crearía un aviso como si acabara de ocurrir. Si la medición tiene más de 2 horas, se guarda sin notificar.
7. **Vaciar la cola antes de mover un nodo** a otra colmena; si no, sus mensajes viejos quedan en la nueva.

## Claves
- **No guardar `LORA_UPLINK_SECRET` en el nodo.** Quien tuviera la placa podría falsificar mensajes de cualquier nodo.
- Cada nodo usa **su propia clave**, válida solo para él y que se pueda anular. En Supabase se guarda solo su huella.
- La red Wi-Fi, su contraseña y la clave del nodo se escriben **una vez por USB desde tu PC**. No van en el código, el repositorio, la app ni el chat.
- Se guardan **aparte de lo aprendido**. Hoy reiniciar el aprendizaje, o cambiar de versión, borra todo el espacio `apisense`; si la clave estuviera ahí, se perdería.
- La flash no va cifrada en esta etapa: si se pierde un nodo, se anula su clave y se cambia la contraseña de esa red.

## Fases
Cada fase tiene una **puerta**: si no se cumple, no se pasa a la siguiente. Aplicar migraciones, publicar funciones y guardar datos en tu Supabase real **se te confirma antes**.

### Fase 0 · Datos y decisiones (sin programar)
- Medir en el apiario la señal celular (compañía, barras y una prueba de velocidad) a la altura de la colmena.
- Fotos de la placa, la antena, el panel y la batería, con sus etiquetas.
- Anotar el voltaje del panel **sin carga (Voc)** de su etiqueta y comprobarlo con un multímetro a pleno sol.
- Ver cuánto sol y sombra hay y cada cuánto puedes visitar el apiario.

**Puerta:** camino de internet elegido para el piloto, lista de lo que ya tienes y Voc del panel conocido.

### Fase 1 · Servidor: una clave por nodo
- Función nueva `node-uplink`, sin sesión de usuario (`verify_jwt = false`): autentica con la clave del nodo. `lora-uplink` se conserva.
- Guarda los mensajes como origen **`lora`**. Hoy los avisos, el «sin reportar» y la app solo cuentan ese origen.
- Identificador del nodo de **16 caracteres hexadecimales** (se puede derivar de su dirección MAC), igual que pide la vinculación actual.
- La huella de la clave va junto al nodo (`lora_nodes`) o en una tabla aparte, visible solo para el servidor. Crear una clave **no cambia** el dueño ni el código de vinculación. Anular la clave no desvincula, y desvincular no la anula.
- Anti duplicados por nodo, arranque y número de mensaje.
- Acepta lotes y horas pasadas de hasta unos 10 días, nunca más de 10 min en el futuro. El límite de frecuencia se lleva en la base de datos y no frena los pendientes.
- Con clave válida y nodo sin vincular, responde que no lo conoce y el nodo descarta ese mensaje. Por eso se vincula **antes** de probar.
- Los avisos ignoran mediciones de más de 2 horas.
- Herramienta en tu PC para crear, cambiar y anular claves, y una consulta que liste los números de mensaje faltantes.

**Puerta:** pruebas locales: clave mala o anulada se rechaza; la clave de un nodo no escribe en otro; un reintento no duplica; un mensaje viejo no notifica; un mensaje nuevo aparece en la app. Después, con tu permiso, publicar y probar.

#### Estado de la fase 1 (27 nov)
Se adelantó, a petición tuya, para el camino con Wi-Fi y antes de cerrar la fase 0. Si al final se elige LoRa, de esto solo se usa el filtro de avisos atrasados.

- **Migración** `202611270001_node_keys.sql` (**aplicada el 27 nov**): tabla `node_keys` (solo huellas), límite de envío y avisos que ignoran mediciones de más de 2 horas. Ese filtro vale también para el puente USB.
- **Función** `node-uplink` (**publicada, v1**). El formato y qué debe hacer el nodo con cada respuesta están al inicio de `_shared/nodeUplinkHandler.ts`.
- **Límites:** hasta 50 mensajes por envío, 60 envíos cada 10 minutos y 5,000 mensajes cada 24 horas por nodo. Se aceptan mediciones de hasta 11 días atrás y hasta 10 minutos adelante.
- **Anti duplicados:** nodo, arranque, número y hora medida; la hora evita que un nodo con la memoria borrada choque con sus mensajes viejos.
- **Herramienta** `scripts/node-keys.mjs`, para ejecutarla tú en tu terminal: `id <MAC>`, `crear`, `cambiar`, `anular` y `faltantes`. Los tres cambios exigen `--yes-change-real-supabase`; la clave solo se muestra en una terminal y una sola vez.
- **Probado:** 45 pruebas nuevas sobre las migraciones reales en una base local; en total pasan 520 y la revisión de tipos. Al quitar el filtro de atrasados o la comparación de la clave, las pruebas fallan. Revisado por Opus, sin fallos que impidan publicar.
- **Sin probar:** en Supabase, guardar un mensaje real (con una clave válida), la herramienta de claves contra el proyecto y un nodo de verdad.
- **Limitaciones:** si mueves un nodo con mensajes pendientes, quedan en la colmena nueva. La consulta de faltantes no ve lo perdido después del último mensaje de cada arranque y solo mira 29 días.

**Publicación (27 nov, con permiso):** antes, solo faltaba esa migración y la función de avisos del servidor era idéntica a la del repositorio. Después, nadie con sesión o sin ella puede leer las claves ni gastar el límite, el servidor sí, el filtro de avisos quedó activo y no cambiaron los conteos de apiarios, colmenas, micrófonos, nodos, mensajes y avisos; hay 0 claves. Se publicó solo `node-uplink`; las otras funciones conservan su versión. En vivo: sin clave, con clave mal formada y con nodo y clave inventados responde 401 (el último caso confirma que puede leer la tabla), y GET responde 405.

La clave real conviene crearla cuando exista el firmware de la fase 2.

### Fase 2 · Firmware con Wi-Fi, en casa y con USB como corriente
- Separar el envío en dos opciones: puente USB (la actual) y Wi-Fi.
- Configuración inicial por USB; hora de internet; cola en LittleFS (no en el espacio pequeño de ajustes).
- Tiempo límite de conexión y reintentos cada vez más espaciados cuando no hay red.
- **Registro de diagnóstico en la flash**, sin claves: ventanas, audio perdido, estado del micrófono, días contados, memoria mínima durante HTTPS, arranques, causa de cada reinicio y cuánto se corrigió la hora. Se descarga después por USB (abrir el puerto reinicia la placa).
- Botón **BOOT** mantenido **de 5 a 15 segundos y soltado**, con el equipo ya encendido, para reiniciar el aprendizaje sin borrar la configuración.

**Puerta:** 48 h en casa con los números de mensaje completos o cada hueco explicado. Con el internet apagado 1 hora, los pendientes llegan con su hora y sin duplicarse. Al cortar la corriente recupera la hora y conserva la configuración y lo guardado. Reiniciar el aprendizaje no borra la clave ni el Wi-Fi. La memoria durante HTTPS deja margen y no hay reinicios por falta de ella.

#### Estado de la fase 2 (27 nov)
**Programado:** sin nada configurado, el nodo sigue enviando por el puente USB como antes. Con Wi-Fi configurado toma la hora de internet, guarda cada mensaje en la flash hasta que `node-uplink` responde y escribe `COLA` en vez de `UPLINK`, para que el puente no lo duplique. El Wi-Fi está apagado mientras escucha.
- `edge_outbox.h` y `edge_net.h`: cola, lotes, reintentos, ajustes y botón, sin depender de Arduino.
- `edge_wifi.h`: memoria, registro de diagnóstico, hora y HTTPS.
- `apisense_audio/provision.py`: `id`, `configurar`, `mostrar`, `registro` y `borrar`. La contraseña y la clave se escriben ocultas, solo en una terminal.
- El botón exige soltarlo entre 5 y 15 s porque algunos programas de puerto serie dejan BOOT apretado por USB.
- Lo aprendido (unos 50 KB) pasó a la memoria que se reserva al arrancar: con Wi-Fi ya no cabía en la fija. La tarea principal tiene ahora 12 KB de pila.

**Probado:** 243 comprobaciones de la lógica en C++, ejecutadas en el emulador (`firmware/host_test/run_on_emulator.py`); el servidor acepta un lote creado por ese código; 64 pruebas de Python; las 521 de la app y el servidor y la revisión de tipos. Compilan el nodo en sus tres modos, `learn_test`, `parity_test` y `capture_inmp441`. Opus encontró un fallo grave, ya corregido y recompilado: el identificador del nodo salía de memoria sin inicializar.

**Probado en la placa (28 nov, modo rápido):**
- La primera carga **no arrancaba**: pedía unos 55 KB antes de que el chip liberara esa memoria. Ahora se piden al inicio de `setup()`.
- Arranca, conserva lo aprendido (512 ventanas, umbral 4.209) y el identificador `<id-del-nodo>` coincide con su MAC.
- Libre: 164 KB sin Wi-Fi y 113 KB con él (bloque mayor 55 KB); pila libre 8.5 KB de 12. Micrófono bien, 3 ms perdidos por minuto.
- Con una red inventada: guarda la configuración sin mostrar secretos, rechaza HTTP y líneas largas, avisa que no hay Wi-Fi, reintenta a los 30 y 60 s, y la cola sobrevive a dos reinicios. Todo lo de prueba se borró; quedó en modo USB.
- El asistente (abajo) funcionó de punta a punta en la placa, sin tocar Supabase. Se corrigió un fallo que solo se veía en la placa: la herramienta escribía mientras arrancaba.

Pasan además 78 pruebas de Python y 247 comprobaciones en C++.

**Sin probar:** conectarse a un Wi-Fi real, la hora de internet, HTTPS y la memoria durante el envío, y el botón BOOT. El registro anota en cada envío `pila_libre` (revisar si baja de 1,500 bytes) y `bloque_mayor` (si baja de 20,000 en 48 h, la memoria se está fragmentando).

**Primeros intentos con un Wi-Fi real (28 nov): ninguno conectó.**
- En el primero había contraseña y la placa no registraba el motivo. En el segundo la contraseña quedó **vacía** sin que el asistente avisara.
- Cambios, cargados en la placa (el programa ocupa el 96 %, lo aprendido se conserva): órdenes `SCAN` y `PRUEBA`, y el motivo del fallo en cada intento. El asistente elige la red de la lista que oye la placa (junta 3 búsquedas), permite ver la contraseña, no acepta una vacía salvo en redes abiertas y **prueba el Wi-Fi antes de cambiar nada en Supabase**. 89 pruebas de Python.
- **Búsquedas vacías (28 nov):** en las pruebas la placa pasó de oír la red de casa a no oír ninguna. El usuario avisó después que estaba **en el apiario**, donde no hay redes: coincide con el traslado, así que no indica una falla de la placa (no se midió al llegar con una red conocida cerca).
- **Pausa durante la configuración (revisión de Opus):** mientras corre el asistente la placa no envía sola y prueba la red sin guardarla. En la placa se comprobó que contesta la pausa y recibe la red de prueba; la prueba se cortó al perderse el USB, antes de ver el resultado y el silencio de envíos. 90 pruebas de Python.
- **Prueba que lo decide:** un punto de acceso de 2.4 GHz a menos de 1 m (en iPhone, «Maximizar compatibilidad» y la pantalla «Compartir internet» abierta). Si la placa no lo encuentra una y otra vez, revisar la antena o la placa.
- El nombre de un iPhone suele llevar el apóstrofo curvo (’): escrito a mano no coincide; se elige de la lista.

**Primer envío real (28 nov, 9:32 hora del centro; visto el 29):** el servidor guardó **1 mensaje** del nodo (arranque 65, número 0, «sonido habitual», confianza 0.58) en la colmena Uno, y la app lo descargó. Corrige lo de arriba: la placa sí llegó a conectar. No llegó ningún otro. Falta leer el registro de la placa para saber qué pasó después y con el panel.
- **En la app no se veía:** con avisos antiguos sin revisar, la tarjeta de la colmena muestra «Por revisar» y oculta el último mensaje. En la 0.3.3 aparece en «Ver mensajes» de «Últimos 14 días». **Desde la 0.3.4** (29 nov, pedido del usuario) ese botón no existe: la colmena muestra los 5 días más recientes con mensajes, del último hacia atrás y con la hora del último de cada día; los demás quedan plegados en «Días anteriores» (ventana de 14 días).

**29 nov: la placa ya no arranca** (conectada por USB después de usarla con el panel; no se sabe qué quedó conectado a sus pines).
- Diario recuperado leyendo solo la zona de archivos: arranque 65, prueba de Wi-Fi correcta (señal -71 dBm) y primer envío (9:32:50). El 66 consiguió la hora a las 9:32:59 y no llegó a la primera ventana. Del 67 al 79 no hay **ninguna** línea después del arranque (ni ventana ni fallo de Wi-Fi, que sale a los ~21 s): se reiniciaban antes. Causas anotadas: 1 (encendido), 3 (por programa), 6 (watchdog de tareas), 7 (otro watchdog); faltan los números 69, 72 y 76. Ningún 9 (bajón detectado).
- Ahora entra en bucle en el arranque del chip (`RTCWDT_RTC_RESET`): lee mal el cargador de arranque. `esptool` conecta, ve la flash de 4 MB y los 23 536 bytes del cargador son **idénticos** a los compilados. Apunta a alimentación, cableado o daño físico; sin confirmar.
- Siguiente paso: la placa sola, sin ningún cable en los pines, con otro cable y puerto USB. **No conectar el panel a esta ni a otra placa** sin medir antes lo que entrega.
- Copia de la zona de archivos: `C:\apisense\.tools\esp32-respaldo\2026-11-29-no-arranca\`.

**29 nov, placa recuperada** (sola, sin cables). Seguía en bucle; programa, tabla y cargador coincidían con lo compilado. Bajar a 40 MHz no bastó (mismo error, mismos números); **con el cargador en modo DOUT a 40 MHz arranca**. En más de 3 min: 1 solo arranque, Wi-Fi encendido 3 veces sin reiniciarse (motivo 201: sin la red cerca), 512 ventanas y umbral 4.209, configuración y clave conservadas; micrófono en falla por estar desconectado.
- ⚠️ **Cargar el programa vuelve a poner el cargador en DIO a 80 MHz y la placa dejaría de arrancar.** Después de cada carga, repetir: `esptool --chip esp32 --port COM3 --baud 115200 write-flash --flash-mode dout --flash-freq 40m --flash-size keep 0x1000 apisense_node.ino.bootloader.bin`.
- Es un rodeo, no una reparación: no se sabe por qué dejó de leer en DIO. El estado de la memoria es raro (`0x7afc`, sin lectura anterior para comparar; no modificarlo). No confiarle una colmena sin pruebas largas.
- Para volver al cargador anterior: `arranque-0x1000-original.bin` en la carpeta de respaldo.

**29 nov, cadena completa comprobada tras la recuperación** (USB como corriente, micrófono bien, punto de acceso del iPhone con «Maximizar compatibilidad»): conexión y hora en 4 s, envíos con respuesta 200, mensajes en el servidor y en la app 0.3.4 («29/11 15:02 · sonido habitual · 5 mensajes»), también sin ningún programa leyendo la placa. **Falta:** probarla sin la PC (cargador de teléfono), las 48 h y, aparte, la alimentación solar con su voltaje medido. Sigue en modo rápido.

**29 nov, ensayo sin internet en la placa:** con la hora ya obtenida se quitó el punto de acceso; **BOOT funcionó** (primera prueba en la placa; cada pulsación vuelve a empezar), aprendió sin red y guardó los mensajes. Al volver la red (16:01:59) envió 9 de una vez (200) y en el servidor conservan la hora de medición (15:52–16:01). La app pide la hora de medición, no la de llegada. Para la presentación (entrega en menos de 24 h desde el 29 nov por la tarde): sin panel, con cargador o batería USB.

**Antes de cargarlo:**
- El programa ocupa el 96 %. **No cambiar el esquema de particiones:** se perderían lo aprendido, la cola y el registro.
- Cargar el mismo modo que ya tiene la placa conserva lo aprendido; otro modo lo borra.
- La red debe ser WPA2 o más nueva, o abierta.

**Para dejarlo sin PC** (el paso 1 ya está hecho: el 28 nov, a pedido del usuario, se vinculó desde el emulador a la colmena Uno en lugar de `70B3D57ED0000001`, que quedó libre; se comprobó reabriendo la app):
1. Instalar el APK 0.3.3 en el teléfono y **vincular `<id-del-nodo>` a una colmena** (Ajustes → Administración → usuario → colmena). Si la colmena ya tiene otro nodo, la app pide confirmar el cambio.
2. Doble clic en `tools/edge-ai/configurar_nodo_wifi.cmd` con el ESP32 por USB. Muestra las redes que oye la placa, pide la contraseña y prueba la conexión; solo cuando funciona, y con un «si», crea la clave, guarda su huella en Supabase, la graba en la placa sin mostrarla y espera el primer envío. La red debe ser de 2.4 GHz con WPA2 o más nueva, o abierta.
3. Desconectar de la PC y darle corriente con un cargador de teléfono donde llegue ese Wi-Fi. Para probar fuera sirve el punto de acceso de un teléfono en 2.4 GHz.

La placa está en **modo rápido** (una medición por minuto, con el modelo de los datasets): sirve para probar la cadena, **no para vigilar una colmena**. El modo de campo (cada 10 min, 7 días de aprendizaje) borra lo aprendido al cargarlo.

### Fase 3 · Reposo y medición del consumo
Sin cambiar la ventana de 60 s ni el intervalo de 10 min:
- Antes de dormir: detener el micrófono (`i2s.end()`), apagar el Wi-Fi y vaciar la salida serie.
- Al despertar: reiniciar el micrófono **sin volver a detectar el canal** (solo al encender, porque con la colmena callada podría cambiar), reiniciar el filtro y descartar el audio de arranque.
- Programar el despertador con el tiempo que falta para el siguiente ciclo y permitir que BOOT también despierte la placa. El USB no la despierta.
- El Wi-Fi permanece apagado mientras escucha.
- **Reloj:** durante el reposo puede desviarse varios minutos al día. Con internet se corrige en cada conexión; sin él, las horas y las franjas se desvían. Si las correcciones medidas son grandes, agregar un reloj con pila (DS3231).
- Medir la energía **acumulada en 24 h**, con y sin reposo, incluida al menos 1 h con el internet apagado. Usar un probador USB que acumule mWh, alimentado con un cargador (no con la PC); comprobar que registre corrientes bajas, de unos 10 mA.

**Puerta:**
- Al menos 142 de 144 ventanas en 24 h y ningún hueco mayor de 11 min.
- Micrófono correcto en todas y audio perdido de 10 ms o menos por ventana (hoy se midieron 4 ms en la versión sin pausas).
- Al cruzar la medianoche, el aprendizaje cuenta exactamente un día más.
- Ningún reinicio no provocado.
- Con la misma fuente de sonido constante y en el mismo lugar, el nivel medio cambia 1 dB o menos con y sin reposo.
- Consumo anotado.

**Referencia antes de medir (a 5 V):**
| | Corriente media | Energía al día |
|---|---|---|
| Sin reposo, sin contar Wi-Fi | 60–80 mA | 7–10 Wh |
| Con reposo en DevKit y envío | 15–25 mA | 2–3 Wh |

Si la medida sale muy por encima, evaluar una placa de bajo consumo antes de comprar un panel más grande.

### Fase 4 · Energía, en la mesa
`panel → cargador solar → batería con protección → convertidor a 5 V → ESP32`

El **fusible** (1 a 2 A) va pegado al positivo de la batería, para proteger tanto la línea del cargador como la del equipo. Agregar protección contra polaridad invertida.

- **Batería:** **una celda LiFePO4** (3.2 V). Tolera mejor el calor que la de ion de litio, pero necesita protección. Una batería de 12 V requeriría cambiar el diseño y el mensaje, que solo puede informar hasta 4.54 V.
- **Cargador:** hecho para **entrada solar** y para **LiFePO4**, que admita al menos el **Voc del panel más 20 %** y mida la temperatura con un sensor pegado a la celda. No usar un cargador USB simple.
- **Convertidor:** al menos 1 A a 5 V, que **no se apague solo con poco consumo** (muchas baterías portátiles lo hacen). Poner un capacitor de 470 a 1,000 µF de baja resistencia junto a la entrada de 5 V, por los picos del Wi-Fi.
- **Medir la batería:** dos resistencias iguales hacia una entrada **ADC1**, por ejemplo GPIO34 (el otro grupo no sirve con Wi-Fi). Calibrar contra el multímetro.
- **Batería baja:** el voltaje de una LiFePO4 cambia poco durante casi toda la carga; no sirve como porcentaje. Valores iniciales, en reposo y con el Wi-Fi apagado: «baja» 3.0 V; crítica 2.9 V (guardar y dejar de transmitir); reanudar solo por encima de 3.2 V. Ajustarlos con la celda real, para que no entre en un ciclo de reinicios al amanecer.
- **Calor:** muchas celdas solo admiten carga entre 0 y 45 °C (revisar la hoja de la tuya). El cargador debe cortarla fuera de ese rango.

**Tamaño** (se recalcula con la fase 3):
- Energía desde la batería = consumo medido a 5 V ÷ 0.85 (convertidor). Con 3 Wh salen unos 3.5 Wh/día.
- Batería = esa energía × 3 días sin sol ÷ 0.7 de margen: unos **15 Wh**. Una celda 32700 de 6,000 mAh tiene unos 19 Wh nominales.
- Mínimo teórico del panel = energía diaria ÷ (4.5 h de sol pleno × 0.5): cerca de **1.6 W**. Se propone **5 a 6 W**, con mucha holgura para recargar tras días nublados.
- **No incluye el módem 4G**, que se calcula aparte, ni vale si no hay reposo.

**Puerta:** empezando llena, 72 h solo con batería, anotando los Wh usados (se esperan unos 11) y terminando con al menos 3.2 V en reposo. Luego, 7 días con panel en casa, sin reinicios y con el cargador llegando a «lleno» cada día soleado.

### Fase 5 · Montaje y piloto en el apiario (una colmena)
- Caja contra lluvia, clara, a la sombra y con salida de calor protegida; pasacables. Una caja cerrada puede pasar de 60 °C: poner dentro un termómetro que guarde máxima y mínima.
- **Batería y electrónica fuera de la colmena.**
- Micrófono protegido de humedad y propóleo, dejando pasar el sonido; anotar su posición y no moverlo.
- Panel limpio, orientado y sin sombra; cables protegidos de animales.
- Antes de instalar: vincular el nodo desde administración (necesita el APK nuevo).
- Reiniciar el aprendizaje **ya instalado**: lo aprendido en casa no sirve para la colmena.

**Puerta:** 14 días (7 de aprendizaje y 7 juzgando), al menos 95 % de mensajes recibidos según sus números, sin quedarse sin energía, la caja seca y la temperatura dentro de lo que admiten las piezas.

## Si se elige LoRa
Las fases 3 a 5 sirven igual. La fase 2 cambia el envío por el módulo de radio y su biblioteca LoRaWAN, y la hora llega por la red o por un reloj con pila. De la fase 1 no hace falta la clave propia, porque LoRaWAN ya usa claves por nodo, **pero sí no notificar mensajes viejos**. Antes de comprar el equipo final, **probar el alcance desde el apiario**.

## Tiempo aproximado (camino con Wi-Fi)
| Fase | Trabajo | Espera de pruebas |
|---|---|---|
| 0 | Una visita | — |
| 1 | 1 a 2 días | — |
| 2 | 2 a 3 días | 48 h |
| 3 | 1 a 2 días | 2 a 3 días |
| 4 | Armado: 1 día, con las piezas en mano | 10 días |
| 5 | Montaje: 1 día | 14 días |

En total, calcula **unas 6 semanas** si nada falla, sin contar la entrega de piezas. El camino B o C requiere volver a calcular.

## Fuera de este plan
Actualizar el firmware a distancia, reiniciar el aprendizaje desde la app, subir audio, cifrar la flash y diseñar una placa propia.
