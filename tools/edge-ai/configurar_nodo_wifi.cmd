@echo off
rem Doble clic: conecta el nodo (ESP32 por USB) a tu Wi-Fi para que funcione sin la PC.
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
echo Antes de empezar: conecta el ESP32 por USB y cierra el puente y cualquier monitor serie.
echo Si ya usas el panel solar, desconecta sus 5 V.
python -m apisense_audio.wizard
pause
<
