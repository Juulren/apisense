"""Sets up the node over USB so it can send by itself over Wi-Fi. Run it yourself, in your own terminal:
the Wi-Fi password and the node's key are typed here, sent to the board and kept nowhere on this PC.

    python -m apisense_audio.provision id                      the node's id (to link it and make its key)
    python -m apisense_audio.provision configurar --url https://<ref>.supabase.co/functions/v1/node-uplink
    python -m apisense_audio.provision mostrar                 what is saved (never the password or the key)
    python -m apisense_audio.provision registro --out data/diag.txt
    python -m apisense_audio.provision borrar                  back to sending through the USB bridge

The network needs WPA2 or newer (or none): the board does not join WPA1 ones.
Add --port COM4 if the board is not found alone. Opening the port restarts the board. Close the bridge
first. Before plugging in USB, disconnect the 5 V of the solar system. Flash firmware/apisense_node first.
"""
from __future__ import annotations

import argparse
import getpass
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

from .bridge import board_ports, secret_problem

BOOT_WAIT_S = 30
BOOT_SETTLE_S = 8  # a start takes about 2 s; a board that did not restart says nothing about it
# The board answers between blocks of audio, or after a Wi-Fi attempt that is already under way.
REPLY_WAIT_S = 60
PAUSE_WAIT_S = 180  # a send already under way finishes first
NODE_PATH = "/functions/v1/node-uplink"
OLD_PROGRAM = "la placa tiene un programa anterior: carga la versión nueva de firmware/apisense_node"


class BoardError(Exception):
    pass


class Board:
    """Lines to and from the board. `port` needs readline() and write(), like a pyserial port with a timeout."""

    def __init__(self, port, clock=time.monotonic):
        self.port = port
        self.clock = clock

    def lines(self, seconds: float):
        until = self.clock() + seconds
        while self.clock() < until:
            line = self.port.readline().decode("utf-8", "replace").strip()
            if line:
                yield line

    def send(self, text: str) -> None:
        # The first newline closes whatever half line the board may be holding; it ignores empty ones.
        self.port.write(("\n" + text + "\n").encode("utf-8"))

    def wait_for(self, pattern: str, seconds: float) -> re.Match:
        for line in self.lines(seconds):
            found = re.match(pattern, line)
            if found:
                return found
        raise BoardError("la placa no respondió; ¿tiene el programa apisense_node de esta versión?")

    def node_id(self) -> str:
        """Waits until the board takes commands, and asks its id.

        Call it before anything else. Opening the port restarts the board, and what is typed while it
        starts can be lost or stay as half a line in front of the next command. So first its start is
        let through (it ends with its status line). The id it prints while starting does not count:
        only the answer to our question, which has nothing after the id, shows it is listening.
        """
        for line in self.lines(BOOT_SETTLE_S):
            if line.startswith("INFO modo="):
                break
        until = self.clock() + BOOT_WAIT_S
        while self.clock() < until:
            self.send("ID")
            try:
                return self.wait_for(r"INFO id=([0-9a-f]{16})$", 3).group(1)
            except BoardError:
                pass
        raise BoardError("la placa no respondió; ¿tiene el programa apisense_node de esta versión?")

    def set(self, name: str, value: str) -> None:
        self.send(f"CFG {name} {value}" if value else f"CFG {name}")
        answer = self.wait_for(r"(INFO cfg guardado \w+|ERROR cfg.*|ERROR linea.*)$", REPLY_WAIT_S).group(1)
        if answer != f"INFO cfg guardado {name}":
            raise BoardError(f"la placa no guardó «{name}»: {answer}")

    def show(self) -> str:
        self.send("CFG show")
        return self.wait_for(r"INFO cfg (modo=.*)$", REPLY_WAIT_S).group(1)

    def clear(self) -> None:
        self.send("CFG clear")
        if self.wait_for(r"(INFO cfg borrada|ERROR cfg.*)$", REPLY_WAIT_S).group(1) != "INFO cfg borrada":
            raise BoardError("la placa no pudo borrar la configuración")

    def pause(self) -> None:
        """The node stops sending by itself until it is configured again or restarted."""
        self.send("PAUSA")
        if self.wait_for(r"(INFO pausa|ERROR orden desconocida)$", PAUSE_WAIT_S).group(1) != "INFO pausa":
            raise BoardError(OLD_PROGRAM)

    def trial(self, name: str, value: str) -> None:
        """The network to try: the board keeps it in memory only, so its saved setup stays as it was."""
        self.send(f"PRUEBA {name} {value}" if value else f"PRUEBA {name}")
        answer = self.wait_for(r"(INFO prueba guardada \w+|ERROR prueba.*|ERROR linea.*|ERROR orden desconocida)$",
                               REPLY_WAIT_S).group(1)
        if answer != f"INFO prueba guardada {name}":
            raise BoardError(f"la placa no aceptó «{name}»: {answer}")

    def networks(self, searches: int = 1) -> list[tuple[str, int, str]]:
        """The networks the board hears, as (name, signal in dBm, security), the strongest first.
        One search can miss a network that is there, so several can be put together."""
        best: dict[str, tuple[int, str]] = {}
        for _ in range(searches):
            self._search(best)
        return sorted(((n, s, k) for n, (s, k) in best.items()), key=lambda found: -found[1])

    def _search(self, best: dict[str, tuple[int, str]]) -> None:
        self.send("SCAN")
        for line in self.lines(REPLY_WAIT_S):
            if line.startswith("INFO redes fin"):
                return
            if line == "ERROR orden desconocida":
                raise BoardError(OLD_PROGRAM)
            if line.startswith("ERROR redes"):
                raise BoardError("la placa no pudo buscar redes: desconéctala, conéctala y repite")
            found = re.match(r"RED (-?\d+) (\w+) ((?:[0-9a-f]{2})+)$", line)  # a hidden one has no name
            if not found:
                continue
            try:
                name = bytes.fromhex(found.group(3)).decode("utf-8")
            except UnicodeDecodeError:
                continue  # it could not be typed to the board either
            signal = int(found.group(1))
            if not ssid_problem(name) and (name not in best or signal > best[name][0]):
                best[name] = (signal, found.group(2))
        raise BoardError("la búsqueda de redes no terminó; repite el asistente")

    def wifi_test(self) -> tuple[bool, int, int]:
        """Joins the network given with trial() (or else the saved one) and asks the internet for the time: (joined with time, reason, first reason).
        A network joined without internet gives (False, -1, -1)."""
        self.send("PRUEBA")
        found = self.wait_for(r"(NET prueba ok .*hora=(?:si|no)|NET prueba fallo motivo=\d+ primero=\d+|"
                              r"ERROR prueba.*|ERROR orden desconocida)$", REPLY_WAIT_S).group(1)
        if found == "ERROR orden desconocida":
            raise BoardError(OLD_PROGRAM)
        if found.startswith("ERROR"):
            raise BoardError(f"la placa no pudo probar la red: {found}")
        if found.startswith("NET prueba ok"):
            return (True, 0, 0) if found.endswith("hora=si") else (False, -1, -1)
        reason, first = (int(n) for n in re.findall(r"=(\d+)", found))
        return False, reason, first

    def diagnostic_log(self) -> list[str]:
        self.send("LOG")
        found: list[str] = []
        for line in self.lines(REPLY_WAIT_S):
            if line == "INFO fin del registro":
                return found
            if line.startswith("LOG "):
                found.append(line[4:])
        raise BoardError("el registro llegó incompleto; repite el comando")


def ssid_problem(value: str) -> str | None:
    if not 1 <= len(value.encode("utf-8")) <= 32 or any(ord(c) < 32 for c in value):
        return "el nombre de la red debe tener de 1 a 32 caracteres"
    return None


def password_problem(value: str) -> str | None:
    if value == "":
        return None  # an open network
    if any(ord(c) < 32 for c in value):
        return secret_problem(value)
    if not 8 <= len(value.encode("utf-8")) <= 63:
        return "la contraseña de una red tiene de 8 a 63 caracteres (déjala vacía solo si la red es abierta)"
    return None


def url_problem(value: str) -> str | None:
    parts = urlsplit(value)
    if (parts.scheme != "https" or not parts.hostname or "@" in parts.netloc or " " in value
            or parts.path != NODE_PATH or parts.query or parts.fragment or len(value) > 160):
        return f"la dirección debe ser https://<tu proyecto>{NODE_PATH}"
    return None


def key_problem(value: str) -> str | None:
    if secret_problem(value):
        return secret_problem(value)
    if not re.fullmatch(r"[0-9a-f]{64}", value):
        return "la clave del nodo son 64 caracteres (0-9, a-f), como la mostró node-keys.mjs"
    return None


def ask(read, problem, say, tries: int = 3) -> str:
    for _ in range(tries):
        value = read()
        found = problem(value)
        if not found:
            return value
        say(found)
    raise BoardError("no se configuró nada")


def configure(board: Board, url: str, ask_text, ask_hidden, say) -> None:
    found = url_problem(url)
    if found:
        raise BoardError(found)
    say(f"nodo {board.node_id()}")
    # Everything is asked and checked before anything is changed on the board.
    ssid = ask(lambda: ask_text("Nombre de la red Wi-Fi: "), ssid_problem, say)
    password = ask(lambda: ask_hidden("Contraseña del Wi-Fi (no se muestra; pega con clic derecho): "),
                   password_problem, say)
    key = ask(lambda: ask_hidden("Clave del nodo (no se muestra; pega con clic derecho): ").strip(), key_problem, say)
    for name, value in (("ssid", ssid), ("pass", password), ("url", url), ("key", key)):
        board.set(name, value)
    say(board.show())


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["id", "configurar", "mostrar", "registro", "borrar"])
    ap.add_argument("--port", default="auto")
    ap.add_argument("--url", help="node-uplink address (configurar)")
    ap.add_argument("--out", help="file for the diagnostic log (registro)")
    a = ap.parse_args(argv)
    if a.command == "configurar":
        if not a.url:
            print("configurar necesita --url")
            return 2
        if not sys.stdin.isatty():
            print("configurar pide contraseñas: ejecútalo tú en una terminal")
            return 2

    import serial  # pip install pyserial

    port = a.port
    if port == "auto":
        from serial.tools import list_ports

        found = board_ports(list_ports.comports())
        if len(found) != 1:
            print("no se encontró una sola placa: conéctala o usa --port")
            return 1
        port = found[0]
    try:
        with serial.Serial(port, 921600, timeout=1) as ser:
            board = Board(ser)
            if a.command == "id":
                print(board.node_id())
                return 0
            if a.command == "configurar":
                configure(board, a.url, input, getpass.getpass, print)
                return 0
            board.node_id()  # wait until it is up
            if a.command == "mostrar":
                print(board.show())
            elif a.command == "borrar":
                board.clear()
                print("configuración borrada: el nodo vuelve a enviar por el puente USB")
            else:
                lines = board.diagnostic_log()
                if a.out:
                    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
                    Path(a.out).write_text("\n".join(lines) + "\n", encoding="utf-8")
                    print(f"{len(lines)} líneas en {a.out}")
                else:
                    print("\n".join(lines))
            return 0
    except (BoardError, serial.SerialException) as e:
        print(e)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("cancelado")
        return 1


if __name__ == "__main__":
    sys.exit(main())
