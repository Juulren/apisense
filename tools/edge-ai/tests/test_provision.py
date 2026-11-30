import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from apisense_audio.provision import (  # noqa: E402
    Board,
    BoardError,
    configure,
    key_problem,
    password_problem,
    ssid_problem,
    url_problem,
)

URL = "https://abc.supabase.co/functions/v1/node-uplink"
KEY = "0123456789abcdef" * 4
ID = "246f28fffeaabbcc"


class FakeBoard:
    """Answers like the sketch; time passes one second per line read."""

    def __init__(self, refuse=(), silent=False, boot_lines=3):
        self.now = 0.0
        self.out = ["BOOT apisense_node modo=campo"] * boot_lines
        self.sent = []
        self.refuse = set(refuse)
        self.silent = silent
        self.saved = {}
        self.tried = {}  # the network given only to be tried
        self.air = [("Mi red", -50, "clave")]  # what SCAN hears
        self.joins = ["NET prueba ok rssi=-50 hora=si"]  # one answer per PRUEBA; the last one repeats

    def clock(self):
        return self.now

    def readline(self):
        self.now += 1.0
        return (self.out.pop(0) + "\n").encode() if self.out else b""

    def write(self, data):
        text = data.decode("utf-8")
        assert text.endswith("\n")
        line = text.strip("\n")
        self.sent.append(line)
        if self.silent:
            return
        if line == "ID":
            self.out.append(f"INFO id={ID}")
        elif line == "PAUSA":
            self.out += ["WINDOW estado=1 alarma=0", "INFO pausa"]
        elif line.startswith("PRUEBA "):
            name, _, value = line[7:].partition(" ")
            self.tried[name] = value
            self.out.append(f"INFO prueba guardada {name}")
        elif line == "SCAN":
            self.out += ["WINDOW estado=1 alarma=0",
                         *[f"RED {signal} {kind} {name.encode().hex() if isinstance(name, str) else name.hex()}"
                           for name, signal, kind in self.air],
                         f"INFO redes fin n={len(self.air)}"]
        elif line == "PRUEBA":
            self.out += ["WINDOW estado=1 alarma=0", self.joins.pop(0) if len(self.joins) > 1 else self.joins[0]]
        elif line == "CFG show":
            self.out.append(f"INFO cfg modo=wifi ssid=si pass=si url={URL} key=si")
        elif line == "CFG clear":
            self.out.append("INFO cfg borrada")
        elif line.startswith("CFG "):
            name, _, value = line[4:].partition(" ")
            self.out.append("WINDOW estado=1 alarma=0")  # other lines arrive in between
            if name in self.refuse:
                self.out.append("ERROR cfg valor no valido")
            else:
                self.saved[name] = value
                self.out.append(f"INFO cfg guardado {name}")
        elif line == "LOG":
            self.out += ["LOG uno", "WINDOW x", "LOG dos tres", "INFO fin del registro"]


def board(fake):
    return Board(fake, clock=fake.clock)


def answers(*values):
    left = list(values)
    return lambda prompt: left.pop(0)


class Rules(unittest.TestCase):
    def test_network_name_and_password(self):
        self.assertIsNone(ssid_problem("Casa de campo"))
        for bad in ("", "x" * 33, "ñ" * 17, "a\tb"):
            self.assertIsNotNone(ssid_problem(bad), bad)
        self.assertIsNone(password_problem(""))
        self.assertIsNone(password_problem(" con espacios "))
        for bad in ("corta", "x" * 64, "pegada\x16mal"):
            self.assertIsNotNone(password_problem(bad), bad)

    def test_only_the_node_function_over_https(self):
        self.assertIsNone(url_problem(URL))
        for bad in ("http://abc.supabase.co/functions/v1/node-uplink",
                    "https://abc.supabase.co/functions/v1/lora-uplink",
                    "https://user@evil.test/functions/v1/node-uplink",
                    URL + "?x=1", "https:///functions/v1/node-uplink"):
            self.assertIsNotNone(url_problem(bad), bad)

    def test_the_key_has_the_form_node_keys_prints(self):
        self.assertIsNone(key_problem(KEY))
        for bad in ("", KEY[:-1], KEY + "0", KEY.upper(), "\x16" + KEY):
            self.assertIsNotNone(key_problem(bad), repr(bad))


class Configuring(unittest.TestCase):
    def test_saves_the_four_values_and_never_prints_the_secrets(self):
        fake, said = FakeBoard(), []
        configure(board(fake), URL, answers("Mi red"), answers("secreta 123", f"  {KEY} "), said.append)
        self.assertEqual(fake.saved, {"ssid": "Mi red", "pass": "secreta 123", "url": URL, "key": KEY})
        printed = "\n".join(said)
        self.assertNotIn("secreta 123", printed)
        self.assertNotIn(KEY, printed)
        self.assertIn(ID, printed)

    def test_an_open_network_sends_no_password_value(self):
        fake = FakeBoard()
        configure(board(fake), URL, answers("Libre"), answers("", KEY), lambda _: None)
        self.assertIn("CFG pass", fake.sent)
        self.assertEqual(fake.saved["pass"], "")

    def test_changes_nothing_until_every_value_is_good(self):
        fake = FakeBoard()
        with self.assertRaises(BoardError):
            configure(board(fake), URL, answers("Mi red"), answers("secreta 123", "mala", "mala", "mala"),
                      lambda _: None)
        self.assertEqual([line for line in fake.sent if line.startswith("CFG")], [])

    def test_asks_again_after_a_bad_value(self):
        fake, said = FakeBoard(), []
        configure(board(fake), URL, answers("", "Mi red"), answers("corta", "secreta 123", KEY), said.append)
        self.assertEqual(fake.saved["ssid"], "Mi red")
        self.assertTrue(any(re.search("8 a 63", s) for s in said))

    def test_stops_and_says_which_value_the_board_refused(self):
        fake = FakeBoard(refuse={"url"})
        with self.assertRaisesRegex(BoardError, "url"):
            configure(board(fake), URL, answers("Mi red"), answers("secreta 123", KEY), lambda _: None)
        self.assertNotIn("key", fake.saved)

    def test_a_wrong_address_does_not_touch_the_board(self):
        fake = FakeBoard()
        with self.assertRaises(BoardError):
            configure(board(fake), "https://abc.supabase.co/otra", answers(), answers(), lambda _: None)
        self.assertEqual(fake.sent, [])


class StartingBoard(FakeBoard):
    """What the real board did: it prints its start (with an id line and its settings) and loses what is
    typed before the start ends."""

    def __init__(self):
        super().__init__(boot_lines=0)
        self.out = ["BOOT apisense_node modo=rapido", f"INFO id={ID} arranque=3",
                    "INFO cfg modo=usb ssid=no pass=no url=no key=no", "CANAL izquierdo=1.0",
                    "INFO modo=rapido estado=0"]

    def write(self, data):
        if self.out:  # still starting
            self.sent.append("(perdido) " + data.decode().strip())
            return
        super().write(data)


class Talking(unittest.TestCase):
    def test_nothing_is_typed_until_the_start_is_over(self):
        fake = StartingBoard()
        talking = board(fake)
        self.assertEqual(talking.node_id(), ID)
        talking.clear()  # it used to be lost: the start's id line was taken for the answer
        self.assertEqual(fake.sent, ["ID", "CFG clear"])

    def test_every_command_closes_a_half_line_first(self):
        fake = FakeBoard()
        written = []
        inner = fake.write
        fake.write = lambda data: (written.append(data), inner(data))
        board(fake).clear()
        self.assertEqual(written, [b"\nCFG clear\n"])

    def test_lists_each_network_once_strongest_first_and_leaves_out_unusable_names(self):
        fake = FakeBoard()
        fake.air = [("Casa", -80, "clave"), ("Café ñ", -40, "abierta"), ("Casa", -55, "clave"),
                    (bytes([255, 254]), -30, "clave"), ("", -20, "clave")]
        self.assertEqual(board(fake).networks(), [("Café ñ", -40, "abierta"), ("Casa", -55, "clave")])

    def test_several_searches_are_put_together(self):
        class Patchy(FakeBoard):
            heard = [[("Casa", -80, "clave")], [], [("Mi red", -55, "clave"), ("Casa", -70, "clave")]]

            def write(self, data):
                if data.strip() == b"SCAN":
                    self.air = self.heard.pop(0)
                super().write(data)

        self.assertEqual(board(Patchy()).networks(3), [("Mi red", -55, "clave"), ("Casa", -70, "clave")])

    def test_a_cut_search_or_an_old_program_is_said(self):
        fake = FakeBoard(silent=True)
        with self.assertRaisesRegex(BoardError, "no terminó"):
            board(fake).networks()
        for command in ("networks", "wifi_test"):
            fake = FakeBoard(silent=True)
            fake.out = ["ERROR orden desconocida"]
            with self.assertRaisesRegex(BoardError, "programa anterior"):
                getattr(board(fake), command)()

    def test_a_network_to_try_is_not_saved(self):
        fake = FakeBoard()
        talking = board(fake)
        talking.pause()
        talking.trial("ssid", "Ana’s iPhone")
        talking.trial("pass", "")
        self.assertEqual(fake.tried, {"ssid": "Ana’s iPhone", "pass": ""})
        self.assertEqual(fake.saved, {})

    def test_reads_how_the_try_went(self):
        for line, result in (("NET prueba ok rssi=-61 hora=si", (True, 0, 0)),
                             ("NET prueba ok rssi=-61 hora=no", (False, -1, -1)),
                             ("NET prueba fallo motivo=15 primero=2", (False, 15, 2))):
            fake = FakeBoard()
            fake.joins = [line]
            self.assertEqual(board(fake).wifi_test(), result, line)

    def test_a_silent_board_is_reported_instead_of_waiting_for_ever(self):
        fake = FakeBoard(silent=True)
        with self.assertRaisesRegex(BoardError, "no respondió"):
            board(fake).node_id()
        self.assertLess(fake.now, 60)

    def test_reads_the_diagnostic_log_among_other_lines(self):
        self.assertEqual(board(FakeBoard()).diagnostic_log(), ["uno", "dos tres"])

    def test_a_cut_log_is_not_passed_off_as_whole(self):
        fake = FakeBoard(silent=True)
        fake.out = ["LOG uno"]
        with self.assertRaisesRegex(BoardError, "incompleto"):
            board(fake).diagnostic_log()


if __name__ == "__main__":
    unittest.main()
