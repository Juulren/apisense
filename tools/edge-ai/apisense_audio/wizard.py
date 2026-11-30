"""One step to make the node independent of the PC (configurar_nodo_wifi.cmd runs it).

You pick your network from the ones the board hears and type its password. The board tries it at once
and, when it fails, this says why and lets you try again. Only then, and after you say yes, a new key
is made: its fingerprint goes to your Supabase and the key itself goes straight to the board over USB.
The key is never shown, and neither it nor the password is kept on this PC. Then it waits for the
first send and says how it went.
"""
from __future__ import annotations

import getpass
import hashlib
import re
import secrets
import subprocess
import sys
from pathlib import Path

from .bridge import board_ports
from .provision import NODE_PATH, Board, BoardError, ask, password_problem, ssid_problem, url_problem

REPO = Path(__file__).resolve().parents[3]
WATCH_S = 240
YES = ("si", "sí", "s")
WIFI_TRIES = 5
LISTED = 15
SEARCHES = 3  # on the real board a single search missed networks that were there, 7 times out of 8
# wifi_err_reason_t of ESP-IDF.
WRONG_PASSWORD = {14, 15, 202, 204}
NOT_FOUND = {201}
OTHER_SECURITY = {210, 211}
WEAK = {200, 212}


def why_not(reason: int, first: int) -> str:
    """In words, why the board did not get onto the network."""
    if reason == -1:
        return "Entró a la red, pero no hay internet en ella (no obtuvo la hora)."
    seen = {reason, first}
    code = f" (motivo {reason}, primero {first})"
    if seen & WRONG_PASSWORD:
        return "La red no aceptó la contraseña. Revisa mayúsculas, minúsculas y caracteres parecidos (0 y O)." + code
    if seen & OTHER_SECURITY:
        return "La seguridad de esa red no la admite la placa: debe ser WPA2 o más nueva." + code
    if seen & NOT_FOUND:
        return "La placa no encontró esa red: revisa el nombre, que sea de 2.4 GHz y que esté cerca." + code
    if seen & WEAK:
        return "La señal es demasiado débil o se corta: acerca la placa al módem o al teléfono." + code
    if 2 in seen:
        return "La red no completó la conexión: suele ser la contraseña o una señal débil." + code
    return "No se pudo entrar a la red. Anota estos números para revisarlo." + code


def signal_words(dbm: int) -> str:
    return "señal buena" if dbm >= -65 else "señal media" if dbm >= -78 else "señal débil"


def pick_network(board: Board, ask_text, say) -> tuple[str, str]:
    """(name, security) of the network chosen; security is "" for a name typed by hand."""
    for _ in range(10):
        say("\nBuscando redes de 2.4 GHz desde la placa…  (iPhone: activa «Maximizar compatibilidad» y deja abierta\n"
            "la pantalla «Compartir internet».)")
        found = board.networks(SEARCHES)[:LISTED]
        for number, (name, signal, security) in enumerate(found, 1):
            note = {"abierta": ", sin contraseña", "vieja": ", seguridad antigua: no sirve",
                    "empresa": ", de empresa: no sirve"}.get(security, "")
            say(f"  {number}. {name}   ({signal_words(signal)}{note})")
        if not found:
            say("La placa no ve ninguna red. Acércala al módem o enciende el punto de acceso en 2.4 GHz.")
        else:
            say("Si tu red no sale, pulsa Intro para buscar otra vez. Si sigue sin salir: es solo de 5 GHz, está\n"
                "lejos, o algo tapa la antena (la punta de la placa opuesta al USB).")
        choice = ask_text("Número de tu red (Intro: buscar otra vez; m: escribir el nombre; salir): ").strip()
        if choice.lower() == "salir":
            break
        if choice.lower() == "m":
            return ask(lambda: ask_text("Nombre de la red, tal cual: "), ssid_problem, say), ""
        if choice.isdecimal() and 1 <= int(choice) <= len(found):
            name, _, security = found[int(choice) - 1]
            if security not in ("vieja", "empresa"):
                return name, security
            say("La placa no puede entrar a esa red.")
        elif choice:
            say("Escribe uno de los números de la lista.")
    raise BoardError("cancelado: no se cambió nada en Supabase")


def read_password(ask_text, ask_hidden, say, security: str) -> str:
    """"" only for an open network. A pasted text that did not arrive must not pass as one."""
    if security == "abierta":
        return ""
    visible = ask_text("¿Quieres ver la contraseña al escribirla? (s = sí; Intro = no): ").strip().lower() in YES
    read = ask_text if visible else ask_hidden
    hint = "" if visible else " (no se ve al escribir; para pegar: clic derecho)"
    for _ in range(5):
        value = read(f"Contraseña del Wi-Fi{hint}: ")
        if value == "":
            if security == "" and ask_text("¿Esa red no tiene contraseña? Escribe si: ").strip().lower() in YES:
                return ""
            say("No llegó ninguna contraseña. Escríbela, o pégala con clic derecho.")
            continue
        found = password_problem(value)
        if found:
            say(found)
            continue
        if value != value.strip() and ask_text(
                "Empieza o termina con un espacio. ¿Es así? Escribe si: ").strip().lower() not in YES:
            continue
        say(f"Recibí {len(value)} caracteres.")
        return value
    raise BoardError("no se recibió una contraseña válida; no se cambió nada en Supabase")


def connect_wifi(board: Board, ask_text, ask_hidden, say) -> tuple[str, str]:
    """Asks until the board really gets onto a network with internet."""
    for attempt in range(1, WIFI_TRIES + 1):
        ssid, security = pick_network(board, ask_text, say)
        password = read_password(ask_text, ask_hidden, say, security)
        board.trial("ssid", ssid)
        board.trial("pass", password)
        say("Probando la conexión (hasta 30 segundos)…")
        joined, reason, first = board.wifi_test()
        if joined:
            say("✔ La placa entró a la red y tiene internet.")
            return ssid, password
        say(f"✖ {why_not(reason, first)}")
        if attempt < WIFI_TRIES:
            say("Vamos a intentarlo de nuevo.")
    raise BoardError("no se logró conectar; no se cambió nada en Supabase. Copia los mensajes ✖ para revisarlos.")


def project_url(repo: Path = REPO) -> str:
    """The node function of the linked Supabase project (the Supabase CLI keeps its reference there)."""
    try:
        ref = (repo / "supabase" / ".temp" / "project-ref").read_text(encoding="utf-8").strip()
    except OSError:
        raise BoardError("esta carpeta no está enlazada con tu proyecto de Supabase") from None
    url = f"https://{ref}.supabase.co{NODE_PATH}"
    if url_problem(url) or not ref.isalnum():
        raise BoardError("la referencia del proyecto de Supabase no es válida")
    return url


def save_fingerprint(node_id: str, fingerprint: str, run=subprocess.run, repo: Path = REPO) -> tuple[bool, str]:
    """Through scripts/node-keys.mjs, which uses the already linked Supabase CLI."""
    try:
        r = run(["node", str(repo / "scripts" / "node-keys.mjs"), "guardar-huella", node_id, fingerprint,
                 "--yes-change-real-supabase"], cwd=repo, capture_output=True, text=True, encoding="utf-8",
                errors="replace", timeout=180)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)
    return r.returncode == 0, f"{r.stdout}{r.stderr}".strip()


def answer_after_last_send(log: list[str]) -> str:
    """What the server said to the latest send; the board only notes it when it was not a plain success."""
    sends = [i for i, line in enumerate(log) if " NET envio " in f" {line}"]
    if not sends:
        return ""
    following = log[sends[-1] + 1:sends[-1] + 2]
    return following[0] if following and "NET respuesta" in following[0] else ""


def first_send(board: Board, say, seconds: float = WATCH_S) -> bool:
    """Waits for the first thing that happens on the network and explains it."""
    say("Esperando el primer envío (unos minutos como mucho: se conecta y escucha 60 s)…")
    connected = False
    for line in board.lines(seconds):
        if line.startswith("NET hora ok") and not connected:
            connected = True
            say("✔ El Wi-Fi y el internet funcionan. Falta que escuche y envíe…")
            continue
        if line.startswith("NET sin Wi-Fi"):
            codes = re.search(r"motivo=(\d+) primero=(\d+)", line)
            detail = why_not(int(codes.group(1)), int(codes.group(2))) if codes else ""
            say(f"✖ No se conectó al Wi-Fi. {detail}\nEl nodo lo reintenta solo; si sigue igual, repite este "
                "asistente.")
            return False
        if line.startswith("NET sin hora"):
            say("✖ Se conectó al Wi-Fi, pero no obtuvo la hora: parece que esa red no tiene internet.")
            return False
        if line.startswith("NET envio "):
            code = line.rsplit("codigo=", 1)[-1].strip()
            if code == "200":
                answer = answer_after_last_send(board.diagnostic_log())
                if "unknown_device" in answer:
                    say("△ Wi-Fi, hora, servidor y clave funcionan, pero el nodo todavía no está vinculado a "
                        "una colmena. Vincúlalo en la app; lo que mide desde entonces se guardará.")
                    return True
                if "ignored" in answer:
                    say("△ La conexión funciona, pero la colmena de este nodo está eliminada.")
                    return True
                if "rejected" in answer:
                    say("△ La conexión funciona, pero el servidor rechazó una medición: guarda el registro.")
                    return True
                say("✔ El servidor guardó el primer mensaje. El nodo ya no necesita la PC.")
                return True
            if code == "401":
                say("✖ El servidor no reconoció la clave. Repite este asistente.")
            elif code.startswith("-"):
                say("✖ Se conectó al Wi-Fi, pero no hubo respuesta segura del servidor. El nodo lo reintenta solo.")
            else:
                say(f"✖ El servidor respondió {code}. El nodo guarda el mensaje y lo reintenta solo.")
            return False
    say("△ Todavía no hubo ningún envío. Déjalo encendido y revisa después en la app.")
    return False


def run_wizard(board: Board, url: str, ask_text, ask_hidden, save, say, make_key=lambda: secrets.token_hex(32),
               watch_seconds: float = WATCH_S) -> bool:
    node_id = board.node_id()
    say(f"\nIdentificador de este nodo:  {node_id}")
    say("En la app: Ajustes → Administración → tu usuario → la colmena → asignar el nodo con ese "
        "identificador.\nHazlo antes de seguir: si el nodo se vincula después a otra cuenta, la clave nueva "
        "deja de servir y hay que repetir este asistente.\n")
    board.pause()  # nothing is sent, and the saved setup is not touched, until you say yes
    ssid, password = connect_wifi(board, ask_text, ask_hidden, say)
    say("\nSe va a guardar en tu Supabase la huella de una clave nueva para este nodo (reemplaza la "
        "anterior, si había).")
    if ask_text("Escribe si y pulsa Intro para continuar: ").strip().lower() not in YES:
        raise BoardError("cancelado: no se cambió nada en Supabase")
    key = make_key()
    saved, detail = save(node_id, hashlib.sha256(key.encode()).hexdigest())
    if not saved:
        raise BoardError(f"no se pudo guardar en Supabase; la clave de la placa no cambió.\n{detail}")
    try:
        # From empty: with an earlier setup half replaced, the board would try the new network with the old
        # password and report a failure that is not the new password's fault. It is complete only with the key.
        board.clear()
        for name, value in (("ssid", ssid), ("pass", password), ("url", url), ("key", key)):
            board.set(name, value)
        say(board.show())
    except BoardError as e:
        raise BoardError(f"{e}\nLa clave anterior ya no sirve: repite el asistente hasta que termine.") from None
    return first_send(board, say, watch_seconds)


def main() -> int:
    if not sys.stdin.isatty():
        print("este asistente pide tu contraseña: ábrelo tú, con doble clic en configurar_nodo_wifi.cmd")
        return 2
    try:
        import serial
        from serial.tools import list_ports
    except ImportError:
        print("falta una pieza de Python: abre una terminal y escribe  pip install pyserial")
        return 1

    found = board_ports(list_ports.comports())
    if len(found) != 1:
        print("no se encontró el ESP32 (o hay varias placas): conecta solo una por USB")
        return 1
    try:
        url = project_url()
        with serial.Serial(found[0], 921600, timeout=1) as ser:
            ok = run_wizard(Board(ser), url, input, getpass.getpass, save_fingerprint, print)
        if ok:
            print("\nYa puedes desconectarlo de la PC y darle corriente con un cargador de teléfono "
                  "donde llegue tu Wi-Fi.")
        return 0 if ok else 1
    except serial.SerialException as e:
        print(f"no se pudo usar el puerto: {e}\nCierra el puente y cualquier monitor serie.")
    except BoardError as e:
        print(e)
    except (KeyboardInterrupt, EOFError):
        print("cancelado")
    return 1


if __name__ == "__main__":
    sys.exit(main())
