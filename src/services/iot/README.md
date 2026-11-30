# Contrato IoT v1

El nodo envía por internet a la función `node-uplink` (o por USB con el puente a `lora-uplink`). Ver `docs/PLAN_NODO_SOLAR.md`. La app ya no usa Bluetooth ni MQTT.

TelemetryFrame en protocol.ts es el contrato de las capturas de audio que aún usan la demo, la validación de seguridad y `npm run iot:validate -- captura.ndjson` (revisa capturas sin conexión ni escrituras): UUIDs de muestra/dispositivo/colmena, fecha ISO, Hz, dBFS, batería, duración, tasa de muestreo y 13 MFCC. WAV opcional PCM16 mono, máximo 1MiB. JsonLineFramer separa las líneas de esas capturas y limita la memoria. El offset de calibración es relativo, no un SPL certificado.

Simulator produce WAVs reproducibles y cuatro patrones solicitados. Las familias de frecuencias se solapan: no son diagnóstico biológico. MFCC iniciales del simulador son sintéticos; el motor de IA puede recalcularlos desde el PCM. Toda muestra conserva source=simulator/ble/mqtt y classifier_version para no mezclar evidencias. `InlineClipStore`, utilizado por Android e iOS, conserva clips base64 dentro de la base SQLCipher; no escribe WAV permanentes sin cifrar en documentos de la app. Las muestras repetidas por UUID se deduplican.

Contrato anterior, matriz de aceptación física y recursos faltantes: [IOT_MODEL_ACCEPTANCE.md](../../../docs/IOT_MODEL_ACCEPTANCE.md).
