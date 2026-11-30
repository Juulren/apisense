# Bioacústica

acoustics.ts implementa FFT radix-2 con ventana Hann (2048), 26 filtros Mel y DCT de 13 MFCC promediados en hasta 64 ventanas distribuidas del clip, RMS dBFS y planitud espectral. La representación es una especificación concreta: un modelo entrenado con otro preprocesamiento no es compatible sin adaptación.

La app no ejecuta ningún modelo: se quitó el adaptador ONNX y su librería (pesaba unos 35 MB y nada lo usaba). AcousticClassifier usa reglas experimentales y se abstiene en el solapamiento 400–550Hz. Estas puntuaciones no son probabilidades calibradas. El detector real corre en el nodo (`tools/edge-ai`).

No se proporcionó modelo entrenado, dataset de abejas etiquetado ni su manifiesto. La app arranca con reglas claramente identificadas. No puede confirmar reina, plagas ni enjambrazón. #8 mantiene abierta la validación científica y en hardware. El manifiesto ahora exige versión de contrato, `apisense-mfcc-v1`, tasa de muestreo y orden explícito de clases. La app se abstiene si las características del firmware no declaran ese contrato o usan otra tasa; rechaza desbordamientos float32 y manifiestos incompatibles. Ver el [contrato completo y aceptación](../../../docs/IOT_MODEL_ACCEPTANCE.md).

HiveSummaryEngine genera resúmenes en español sin red, con IDs deterministas según colmena/período/versión; ejecuciones repetidas con las mismas muestras son idempotentes. runDue respeta check_interval_minutes en primer plano. Los resúmenes de demo conservan SIMULACIÓN y no se suben.

La Edge Function valida el JWT del usuario y utiliza RLS, o acepta un secreto de cron de alta entropía que se compara por hash. verify_jwt=false es intencional: la autorización se comprueba dentro de la función para admitir cron y usuarios. El secreto solo vive en Supabase Functions y Vault, nunca en Expo. Cron dispara cada minuto; cada apiario mantiene su intervalo. La cola/paginación del #13 supera los límites iniciales; ver [evidencia Supabase](../../../docs/SUPABASE.md). Una etiqueta crítica requiere tres muestras de modelo con score >=0.8 y mayoría en la ventana; las reglas experimentales no disparan estado crítico.

El backend de desarrollo se desplegó y verificó en #13. Este bloque #8 no vuelve a desplegar migraciones/funciones ni cambia secretos, broker o modelos remotos. Los resultados del cron y las pruebas live se conservan en la evidencia Supabase; no acreditan hardware ni un modelo entrenado.
