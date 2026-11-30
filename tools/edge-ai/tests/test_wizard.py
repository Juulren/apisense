import hashlib
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from apisense_audio.provision import BoardError  # noqa: E402
from apisense_audio.wizard import (  # noqa: E402
    answer_after_last_send,
    first_send,
    pick_network,
    project_url,
    read_password,
    run_wizard,
    save_fingerprint,
    why_not,
)
from test_provision import ID, URL, FakeBoard, answers, board  # noqa: E402

KEY = "fedcba9876543210" * 4


class Sends(FakeBoard):
    """After the four settings are shown, the sketch prints what happens on the network."""

    def __init__(self, network, log=(), **kwargs):
        super().__init__(**kwargs)
        self.network = list(network)
        self.log = list(log)

    def write(self, data):
        if data.strip() == b"LOG":
            self.sent.append("LOG")
            self.out += [f"LOG {line}" for line in self.log] + ["INFO fin del registro"]
            return
        super().write(data)
        if data.strip() == b"CFG show":
            self.out += ["WINDOW estado=2 alarma=0", *self.network]


class Wizard(unittest.TestCase):
    def run_it(self, fake, texts=("1", "", "si"), saved=(True, ""), hidden=("secreta 123",)):
        said, stored = [], []

        def save(node_id, fingerprint):
            stored.append((node_id, fingerprint))
            return saved

        result = run_wizard(board(fake), URL, answers(*texts), answers(*hidden), save, said.append,
                            make_key=lambda: KEY, watch_seconds=60)
        return result, "\n".join(said), stored

    def test_saves_only_the_fingerprint_and_gives_the_key_to_the_board(self):
        fake = Sends(["NET envio n=1 codigo=200"], log=["100 NET envio n=1 codigo=200"])
        result, said, stored = self.run_it(fake)
        self.assertTrue(result)
        self.assertEqual(stored, [(ID, hashlib.sha256(KEY.encode()).hexdigest())])
        self.assertEqual(fake.saved["key"], KEY)
        self.assertEqual(fake.saved["url"], URL)
        self.assertNotIn(KEY, said)
        self.assertNotIn("secreta 123", said)
        self.assertIn("✔", said)

    def test_tries_the_network_first_then_starts_empty_and_gives_the_key_last(self):
        fake = Sends(["NET hora ok", "NET envio n=1 codigo=200"], log=["1 NET envio n=1 codigo=200"])
        result, said, _ = self.run_it(fake)
        commands = [" ".join(line.split()[:2])
                    for line in fake.sent if line.split()[0] in ("CFG", "SCAN", "PRUEBA", "PAUSA")]
        self.assertEqual(commands, ["PAUSA", "SCAN", "SCAN", "SCAN", "PRUEBA ssid", "PRUEBA pass", "PRUEBA",
                                    "CFG clear", "CFG ssid", "CFG pass", "CFG url", "CFG key", "CFG show"])
        self.assertTrue(result)
        self.assertIn("internet funcionan", said)

    def test_a_failure_after_saving_says_the_old_key_is_gone(self):
        with self.assertRaisesRegex(BoardError, "clave anterior ya no sirve"):
            self.run_it(Sends([], refuse={"url"}))

    def test_without_a_yes_there_is_no_new_key_anywhere(self):
        fake = Sends([])
        with self.assertRaisesRegex(BoardError, "no se cambió nada en Supabase"):
            self.run_it(fake, texts=("1", "", "no"))
        self.assertEqual(fake.saved, {})
        self.assertNotIn("CFG clear", fake.sent)

    def test_after_a_rejected_password_it_says_so_and_asks_again_before_touching_supabase(self):
        fake = Sends(["NET envio n=1 codigo=200"], log=["1 NET envio n=1 codigo=200"])
        fake.joins = ["NET prueba fallo motivo=15 primero=2", "NET prueba ok rssi=-50 hora=si"]
        result, said, stored = self.run_it(fake, texts=("1", "", "1", "", "si"), hidden=("mala 1234", "buena 1234"))
        self.assertTrue(result)
        self.assertIn("no aceptó la contraseña", said)
        self.assertEqual(fake.saved["pass"], "buena 1234")
        self.assertEqual(len(stored), 1)

    def test_a_network_that_never_works_saves_nothing_in_supabase(self):
        fake = Sends([])
        fake.joins = ["NET prueba fallo motivo=201 primero=201"]
        stored = []
        with self.assertRaisesRegex(BoardError, "no se cambió nada en Supabase"):
            run_wizard(board(fake), URL, answers(*["1", ""] * 5), answers(*["secreta 123"] * 5),
                       lambda *args: stored.append(args), lambda _: None)
        self.assertEqual(stored, [])

    def test_the_board_is_not_touched_if_the_fingerprint_was_not_saved(self):
        fake = Sends([])
        with self.assertRaisesRegex(BoardError, "la clave de la placa no cambió"):
            self.run_it(fake, saved=(False, "sin conexión"))
        self.assertNotIn("key", fake.saved)

    def test_says_when_the_node_is_not_linked_yet(self):
        fake = Sends(["NET envio n=1 codigo=200"],
                     log=["100 NET envio n=1 codigo=200", '100 NET respuesta {"status":"unknown_device"}'])
        result, said, _ = self.run_it(fake)
        self.assertTrue(result)
        self.assertIn("todavía no está vinculado", said)
        self.assertNotIn("guardó el primer mensaje", said)


class FirstSend(unittest.TestCase):
    def outcome(self, *lines):
        fake = FakeBoard(boot_lines=0)
        fake.out = list(lines)
        said = []
        return first_send(board(fake), said.append, 60), " ".join(said)

    def test_each_failure_is_explained_and_not_called_a_success(self):
        for line, words in (("NET sin Wi-Fi con_wifi_libre=90000", "No se conectó"),
                            ("NET sin hora de internet", "no tiene internet"),
                            ("NET envio n=1 codigo=401", "no reconoció la clave"),
                            ("NET envio n=1 codigo=-1", "no hubo respuesta segura"),
                            ("NET envio n=1 codigo=500", "respondió 500")):
            ok, said = self.outcome("COLA 11", line)
            self.assertFalse(ok, line)
            self.assertIn(words, said)

    def test_a_working_network_alone_is_not_yet_a_saved_message(self):
        ok, said = self.outcome("NET hora ok")
        self.assertFalse(ok)
        self.assertIn("internet funcionan", said)
        self.assertNotIn("guardó", said)

    def test_silence_is_not_success(self):
        ok, said = self.outcome()
        self.assertFalse(ok)
        self.assertIn("ningún envío", said)

    def test_only_the_answer_of_the_latest_send_counts(self):
        old = ["1 NET envio n=1 codigo=200", '1 NET respuesta {"status":"unknown_device"}']
        self.assertEqual(answer_after_last_send(old + ["9 NET envio n=1 codigo=200"]), "")
        self.assertIn("unknown_device", answer_after_last_send(old))
        self.assertEqual(answer_after_last_send([]), "")


class Explaining(unittest.TestCase):
    def test_each_reason_is_put_in_words(self):
        for codes, words in (((15, 15), "contraseña"), ((2, 15), "contraseña"), ((201, 201), "no encontró"),
                             ((210, 210), "WPA2"), ((200, 200), "débil"), ((2, 2), "contraseña o una señal"),
                             ((-1, -1), "no hay internet"), ((0, 0), "motivo 0")):
            self.assertIn(words, why_not(*codes), codes)

    def test_a_paste_that_did_not_arrive_is_not_an_open_network(self):
        said = []
        got = read_password(answers(""), answers("", "secreta 123"), said.append, "clave")
        self.assertEqual(got, "secreta 123")
        self.assertIn("No llegó ninguna contraseña", " ".join(said))
        self.assertIn("11 caracteres", " ".join(said))
        self.assertNotIn("secreta", " ".join(said))

    def test_only_an_open_network_goes_without_a_password(self):
        self.assertEqual(read_password(answers(), answers(), lambda _: None, "abierta"), "")
        self.assertEqual(read_password(answers("", "si"), answers(""), lambda _: None, ""), "")

    def test_it_can_be_typed_in_sight_and_a_stray_space_is_pointed_out(self):
        got = read_password(answers("s", "secreta 123 ", "no", "secreta 123"), answers(), lambda _: None, "clave")
        self.assertEqual(got, "secreta 123")

    def test_picks_by_number_by_hand_or_searches_again(self):
        fake = FakeBoard()
        fake.air = [("Vieja", -30, "vieja"), ("Mi red", -70, "clave")]
        said = []
        self.assertEqual(pick_network(board(fake), answers("1", "9", "", "2"), said.append), ("Mi red", "clave"))
        self.assertEqual(fake.sent.count("SCAN"), 12)  # four lists of three searches
        self.assertEqual(pick_network(board(FakeBoard()), answers("m", "Oculta"), said.append), ("Oculta", ""))
        with self.assertRaisesRegex(BoardError, "cancelado"):
            pick_network(board(FakeBoard()), answers("salir"), said.append)


class Project(unittest.TestCase):
    def test_builds_the_address_from_the_linked_project(self):
        with tempfile.TemporaryDirectory() as folder:
            temp = Path(folder) / "supabase" / ".temp"
            temp.mkdir(parents=True)
            (temp / "project-ref").write_text("abcdefgh\n", encoding="utf-8")
            self.assertEqual(project_url(Path(folder)), "https://abcdefgh.supabase.co/functions/v1/node-uplink")
            (temp / "project-ref").write_text("evil.test/x?", encoding="utf-8")
            with self.assertRaises(BoardError):
                project_url(Path(folder))
        with tempfile.TemporaryDirectory() as empty, self.assertRaisesRegex(BoardError, "enlazada"):
            project_url(Path(empty))

    def test_saving_asks_node_keys_with_the_confirmation_and_no_key(self):
        calls = []

        class Done:
            returncode, stdout, stderr = 0, "guardada", ""

        def run(command, **kwargs):
            calls.append(command)
            return Done()

        self.assertEqual(save_fingerprint(ID, "a" * 64, run=run), (True, "guardada"))
        self.assertEqual(calls[0][2:], ["guardar-huella", ID, "a" * 64, "--yes-change-real-supabase"])

        def broken(command, **kwargs):
            raise OSError("no hay node")

        self.assertEqual(save_fingerprint(ID, "a" * 64, run=broken), (False, "no hay node"))


if __name__ == "__main__":
    unittest.main()
