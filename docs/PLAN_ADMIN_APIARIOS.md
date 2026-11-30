# Plan: administración (superadministrador y administradores)

**Estado (26 nov): aprobado, con el requisito de abajo sobre la colmena. Fase 1 programada y probada en local; la migración `202611260001_admin_roles.sql` está aplicada en el Supabase real y comprobada allí en solo lectura (permisos, disparadores, una fila `user` por cuenta y los mismos conteos de datos). `delete-account` está publicada con la comprobación (versión 3; responde igual a peticiones sin sesión, **no** se probó el borrado con una cuenta real). El superadministrador **está asignado** y comprobado en el servidor real en solo lectura: hay exactamente uno, está protegido y las funciones de lectura responden. **Las fases 2 y 3 están programadas (27 nov); la migración de nodos ya está aplicada en el Supabase real y falta el APK** (abajo, «Estado de las fases 2 y 3»).**

## Lo que se pidió
- Cada persona que se registra queda como **usuario normal**.
- Un **superadministrador** nombra administradores y edita sus permisos. No se puede destruir a sí mismo.
- Desde administración se ven, por usuario, sus apiarios y colmenas, y ahí se configura la sincronización del nodo de cada colmena (micrófono y ESP32).
- El superadministrador se asigna a una cuenta concreta **sin escribirla en el código**. Los roles viven en tablas de Supabase.
- El cliente no ve nada técnico.

## La colmena en administración (requisito al aprobar)
El superadministrador (y un administrador con permiso) entra a **cualquier usuario → apiario → colmena**, y **dentro de la colmena** edita sus datos y hace todo lo necesario para conectar su micrófono y asignarlo, como en la primera configuración del ESP32:

| Paso | La primera vez | En administración |
|---|---|---|
| 1. Registrar el nodo | SQL a mano en `lora_nodes` (DevEUI y hash del código) | Se escribe el **DevEUI**; si es nuevo, el servidor lo registra. Ya no hace falta código de vinculación: quien vincula es un admin (el servidor guarda un código al azar para que nadie lo reclame) |
| 2. Asignarlo | Pantalla «Micrófonos IoT» de la colmena | «Vincular a esta colmena»; si estaba en otra, pregunta y lo mueve |
| 3. Computadora | Escribir `UPLINK_URL` y `DEV_EUI` en `tools/edge-ai/data/nodo.cmd` y abrir `conectar_nodo.cmd` | La colmena muestra esas **dos líneas con un botón «Copiar»** |
| 4. Clave del envío | Se escribe en la ventana de la computadora | **Igual. La clave (`LORA_UPLINK_SECRET`) nunca se escribe, se guarda ni se muestra en la app ni en las tablas** |
| 5. Comprobar | Ver el mensaje en la app | «Esperando el primer mensaje» → último mensaje, estado, temperatura y avisos; se desliza para actualizar |

También se ve de cada micrófono su identificador, firmware y frecuencia de muestreo. El nombre de la colmena se edita ahí mismo (permiso «Editar»).

## Roles y permisos
| Rol | Puede |
|---|---|
| Usuario | Solo lo suyo, como hoy |
| Administrador | Lo que el superadministrador le encienda: **Ver usuarios y apiarios**, **Editar y eliminar apiarios y colmenas**, **Configurar nodos**. Sin «Ver», los otros dos no sirven. Ve los correos ocultos en parte (`j•••@correo.com`) |
| Superadministrador | Todo, ve los correos completos y es el único que cambia roles y permisos. Uno solo |

## Base de datos
**Tabla `app_roles`**: `user_id` (clave, referencia a `auth.users` con borrado en cascada), `role` (`user`, `admin`, `superadmin`; por omisión `user`), `can_view`, `can_manage_apiaries`, `can_manage_nodes`, `updated_at`, `updated_by` (`on delete set null`). RLS activada; la app solo puede **leer su propia fila**; ninguna escritura directa. No entra en las tablas que sincroniza el teléfono.

**Registro:** un disparador propio en `auth.users` crea la fila `user`. No lee metadatos del registro (los controla el cliente) y nunca impide registrarse (bloque `exception` propio, `on conflict do nothing`). Las cuentas existentes se rellenan **antes** de crear el índice que permite un solo superadministrador.

**Protección del superadministrador:**
- No se puede borrar su fila (ni por cascada al borrar el usuario), **ni vaciar la tabla** (`before truncate`: un `truncate` no dispara los de fila).
- Desde la app o la API no se le puede bajar de rol, ni él mismo. Una vez asignado, una restricción diferida exige que siga habiendo exactamente uno. Traspasarlo solo se puede desde el editor SQL de Supabase, en una sola transacción.
- **«Borrar mi cuenta»** hoy borra primero los archivos, luego los datos y al final el usuario. La comprobación va en el servidor **antes de borrar nada** (función `delete-account`, antes de los archivos; y de nuevo dentro de `delete_account_data`), con un mensaje propio, no «inténtalo más tarde». La app oculta el botón.
- **Límite conocido:** quien tenga el panel de Supabase o la **clave de servicio** del proyecto todavía puede bloquear esa cuenta, desactivarla o cambiarle el correo o la contraseña (eso no pasa por `app_roles`). No se ponen disparadores sobre esos cambios en `auth.users` porque un fallo ahí impediría iniciar sesión. Esa clave equivale a ser dueño del proyecto: la usa solo el servidor y nunca la app.

**Asignación (una sola vez, no se guarda en el repositorio).** En el editor SQL, cambiando `<correo>`; falla si no cambia exactamente una cuenta:
```sql
do $$
declare changed integer;
begin
  update public.app_roles set role = 'superadmin', updated_at = now()
   where user_id = (select id from auth.users where lower(email) = lower('<correo>') and email_confirmed_at is not null);
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'No se asignó: cuentas cambiadas = %', changed; end if;
end $$;
```

## Acceso de los administradores
- Solo por **funciones del servidor** (`security definer`, `search_path` vacío). Cada una **vuelve a leer `app_roles`** en cada llamada (nunca el JWT).
- Supabase da por omisión permiso de ejecutar a `authenticated`: se revoca expresamente a `public`, `anon` y `authenticated` en disparadores y auxiliares, y se concede solo a las funciones que la app llama.
- **Sin políticas RLS de «el admin ve todo»**: la sincronización descarga todo lo visible y el teléfono del admin se llenaría con datos ajenos.
- Solo con conexión; en el teléfono no se guarda nada de otras personas. No se muestran notas ni bitácoras de nadie.
- Auditoría `admin_actions` (quién, qué, cuándo, valores anteriores en `jsonb`), **sin claves foráneas** para no impedir borrar cuentas o colmenas.

Funciones: `admin_list_users` (exige «Ver»), `admin_user_detail`, `admin_set_access` (solo superadministrador; no toca su propia fila ni concede `superadmin`), editar y eliminar apiario o colmena, y registrar, vincular y desvincular nodos.

## Que la sincronización no se atasque
El teléfono sube **la fila entera**. Si un disparador **rechaza** una edición hecha sin conexión, esa edición se reintenta para siempre y la app queda en error. Por eso:
- Para quien no es admin, el servidor **conserva en silencio** `deleted_at`, `dev_eui` y `hive_id` en vez de rechazar; el teléfono recibe la versión del servidor al sincronizar. Hay que probar el caso del microfono movido, por el índice único del DevEUI.
- Bajo un apiario o colmena eliminados no puede nacer nada nuevo visible: las filas hijas llegan ya marcadas como eliminadas (las políticas actuales no miran `deleted_at`).
- Eliminar = marcar `deleted_at`, con la cascada completa en el servidor y en una transacción.

## Nodos
- Hoy `guard_dev_eui` exige que el dueño del nodo sea **quien llama**: bloquearía la vinculación hecha por un admin. Pasa a comparar con el **dueño de la colmena**, y solo lo salta la función que ya comprobó «Configurar nodos».
- Al mover un nodo se quita primero el DevEUI del micrófono anterior; los veredictos antiguos se quedan donde ocurrieron.
- **Hardware (referencia, no se configura desde la app; está fijado en el firmware):** el micrófono INMP441 va por **I2S** (SCK GPIO14, WS GPIO15, SD GPIO32, 3V3, GND). **SPI** sería la radio LoRa (SX1262 o SX1276), **que todavía no se tiene**; el NRF24L01 comprado usa SPI pero no es LoRa. Hoy el nodo envía por USB desde una computadora (`bridge.py`).
- Desde la app se podrá: registrar un nodo (DevEUI y código; solo se guarda el hash), vincularlo o desvincularlo de una colmena y ver su último mensaje, estado, temperatura y avisos.

## Estado de las fases 2 y 3 (27 nov)
**Fase 2 (pantallas):** «Administración» en Ajustes (solo superadministrador o admin con «Ver»), lista de cuentas con búsqueda, cuenta con permisos y sus apiarios y colmenas. Solo con conexión y sin guardar nada ajeno en el teléfono. El superadministrador ya no ve «Borrar mi cuenta».

**Fase 3 (nodos):** migración `202611260002_admin_nodes.sql` (**aplicada el 27 nov**) con `admin_link_node`, `admin_unlink_node` y `admin_rename_hive`, y la pantalla de colmena con los pasos. Diferencias con la maqueta: en vez de «Copiar», las dos líneas se pueden seleccionar y hay «Compartir» (no hay librería de portapapeles). El renombrado de colmenas se adelantó de la fase 4.

**Cambio en la protección del DevEUI** (necesario para que un admin vincule y para no atascar la sincronización):
- Limita solo lo que escribe la app con una sesión (se sabe por el rol que ejecuta la consulta, no por una marca): el nodo tiene que ser de quien escribe, en una colmena suya.
- Lo que no se permite ya no se rechaza: el servidor conserva su valor y el teléfono lo descarga.
- Un DevEUI que aún tiene otro micrófono del mismo dueño sí se rechaza (índice único), porque el reintento puede salir bien cuando llegue la baja anterior.
- En el teléfono, al descargar un micrófono gana el servidor aunque el reloj del teléfono vaya adelantado, y su DevEUI se quita de cualquier otra fila (sin esto, mover un nodo rompía todas las descargas siguientes). **Hay que instalar el APK nuevo antes de mover nodos de teléfonos en uso.**

**Probado:** pruebas locales de base de datos y de la app; en el emulador, con **datos de ejemplo temporales** en la demo (ya retirados del código): lista, permisos, cuenta protegida, DevEUI mal escrito, vincular, cambiar con confirmación, desvincular, renombrar y regresar. **Sin probar:** las pantallas contra el Supabase real, compartir las líneas, texto grande y la conexión de un ESP32 con un nodo vinculado desde administración.

**Antes de aplicar**, comprobar en solo lectura que ningún micrófono dado de baja conserve un DevEUI ni lo tenga una colmena de otra cuenta que su dueño (con datos antiguos así, una vinculación de ese dueño se reintentaría sin fin):
```text
select count(*) filter (where m.deleted_at is not null) as bajas_con_deveui,
       count(*) filter (where n.owner is distinct from a.user_id) as dueno_distinto
from public.iot_microphones m
join public.hives h on h.id = m.hive_id join public.apiaries a on a.id = h.apiary_id
left join public.lora_nodes n on n.dev_eui = m.dev_eui
where m.dev_eui is not null;
```

**Al aplicarla** la comprobación previa salió limpia y la protección publicada era idéntica a la del repositorio. Verificado después en el servidor, sin cambiar filas: permisos como en las pruebas, protección activa, el dueño reconoce su nodo y en otra colmena no, y los mismos conteos de datos; la app del emulador siguió sincronizando sin aviso de error. **No** se probó en el servidor real vincular, desvincular ni renombrar, ni un envío del ESP32.

**Falta:** subir los cambios y generar el APK, y probarlo con la cuenta real y el ESP32. Después, fases 4 (editar y eliminar) y 5 (sacar la vinculación de la app del apicultor).

## Fases
| Fase | Contenido | Listo cuando |
|---|---|---|
| 1 | Migración: roles, protección del superadministrador, cambio en `delete-account`, funciones de lectura y `admin_set_access` | Pruebas locales: usuario y anónimo rechazados en todas; el superadministrador no se puede borrar por ninguna vía; el registro sigue funcionando |
| 2 | Pantallas: Administración, usuarios, usuario con permisos y colmenas (la parte visual) | Probado en el emulador |
| 3 | Nodos: registrar, vincular y desvincular | Pruebas de permisos y DevEUI liberado |
| 4 | Editar y eliminar apiarios y colmenas, con las reglas de sincronización | Probado «el admin borra lo que el dueño editó sin conexión»: sigue borrado y la cola se vacía |
| 5 | La vinculación sale de la app del apicultor: `claim_lora_node` y `dev_eui`/`hive_id` solo para admins | Un usuario no puede vincular ni por la API. **Hasta aquí todavía puede** |

## Cómo se prueba sin tocar producción
- Las pruebas de `supabase/tests` usan una base en memoria: falta añadir `email` a su `auth.users` y las migraciones nuevas (y la `202611250001`, que no está en la lista).
- Las pruebas `supabase/live` **crean y borran usuarios en el proyecto de `.env`**: las de administración solo deben correr contra una base local y negarse con cualquier otra dirección.
- Aplicar la migración, publicar `delete-account` y asignar el superadministrador cambian el Supabase real: **cada paso se confirma antes**.

## Por confirmar
- Aprobados los tres permisos y los correos ocultos en parte; la asignación ya se hizo, con permiso, desde un archivo temporal.
- La demo no tiene administración.

**28 nov:** con el APK 0.3.3 y la cuenta real (en el emulador), la lista de usuarios, el usuario y la colmena cargaron del Supabase real. Solo se miró: no se probó guardar, cambiar ni desvincular el nodo.
