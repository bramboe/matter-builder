"""Regression tests for unattended updates and concurrent edits. No hardware needed."""
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "ha-addon/matter_builder"))
workspace = tempfile.TemporaryDirectory()
os.environ["MB_DATA"] = workspace.name
import server
import mb_storage as storage


def running(version):
    return 200, f"running: ota_0 @0x10000: mb_generic {version} (build)\n"


class Updates(unittest.TestCase):
    def setUp(self):
        self.devices = [dict(name=name, app="mb_generic", auto_update=True) for name in ("A", "B")]
        server.FIRMWARE.mkdir(exist_ok=True, parents=True)
        (server.FIRMWARE / "mb_generic-1.0.10.bin").touch()
        self.enter(patch.object(server, "load_proxies", return_value=self.devices))
        self.command = self.enter(patch.object(server, "command"))
        self.info = self.enter(patch.object(server, "device_info"))
        self.enter(patch.object(server, "log"))

    def enter(self, mock):
        self.addCleanup(mock.stop)
        return mock.start()

    def test_unknown_version_stops_batch(self):
        for response in [(503, ""), (200, ""), running("unknown"), (200, "ota: wrong 0.1.1")]:
            self.command.return_value = response
            self.assertFalse(server.update_all())
            self.assertEqual(server.job["counts"], dict(updated=0, failed=1, skipped=1))
        self.info.assert_not_called()

    def test_version_changes_before_upload(self):
        self.command.side_effect = [running("1.0.9"), running("1.0.11")]
        self.assertFalse(server.update_all())
        self.info.assert_not_called()
        self.assertEqual(self.command.call_count, 2)

    def test_night_continues_after_failure(self):
        self.command.return_value = running("1.0.9")
        with patch.object(server, "update_proxy", side_effect=[OSError(), True]) as upload:
            self.assertFalse(server.night_updates())
            self.assertEqual(upload.call_count, 2)
            self.assertTrue(upload.call_args.kwargs["automatic"])
            self.assertEqual(server.job["counts"], dict(updated=1, failed=1, skipped=0))

    def test_all_failed(self):
        self.command.return_value = running("1.0.9")
        with patch.object(server, "update_proxy", return_value=False):
            self.assertFalse(server.night_updates())
        self.assertEqual(server.job["counts"]["failed"], 2)

    def test_current_or_disabled(self):
        self.devices[0]["auto_update"] = False
        self.command.return_value = running("1.0.10")
        self.assertTrue(server.night_updates())
        self.assertEqual(server.job["counts"], dict(updated=0, failed=0, skipped=1))
        self.command.assert_called_once()

    def test_user_change_during_release_check(self):
        with storage.edit_settings(server.SETTINGS) as settings:
            settings.update(night_hour=server.time.localtime().tm_hour, editor_mode="visual")

        def change():
            with storage.edit_settings(server.SETTINGS) as settings:
                settings["editor_mode"] = "yaml"

        with patch.object(server, "check_releases", change), patch.object(server, "start_job", return_value=True), \
                patch.object(server.time, "sleep", side_effect=[None, StopIteration]):
            self.assertRaises(StopIteration, server.night_loop)
        self.assertEqual(server.load_settings()["editor_mode"], "yaml")
        self.assertIn("night_done", server.load_settings())


class Storage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "lamp.yaml"

    def test_concurrent_settings(self):
        def change(i):
            with storage.edit_settings(self.path) as settings:
                settings[str(i)] = i
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(change, range(16)))
        with storage.edit_settings(self.path) as settings:
            self.assertEqual(len(settings), 16)

    def test_invalid_settings_preserved(self):
        self.path.write_text("invalid")
        with self.assertRaises(ValueError), storage.edit_settings(self.path):
            self.fail()
        self.assertEqual(self.path.read_text(), "invalid")

    def test_deleted_during_listing(self):
        folder = self.path.parent
        self.path.write_text("invalid")
        other = folder / "second.yaml"
        other.write_text("invalid")

        def validate(text):
            storage.delete_recipe(other)
            return None, "invalid recipe"

        with patch.object(server, "SPECS", folder), patch.object(server, "check_spec", validate):
            self.assertEqual([item["slug"] for item in server.list_specs()], ["lamp"])

    def test_history(self):
        for i in range(25):
            storage.save_recipe(self.path, str(i))
        storage.save_recipe(self.path, "24")
        history = storage.history(self.path)
        self.assertEqual(len(history["versions"]), 20)
        self.assertIn("+23", history["versions"][0]["diff"])
        storage.save_recipe(self.path, "23", expected=history["current"])
        self.assertEqual(storage.history(self.path)["versions"][0]["text"], "24")
        with self.assertRaises(FileExistsError):
            storage.save_recipe(self.path, "22", expected=history["current"])
        with self.assertRaises(FileExistsError):
            storage.save_recipe(self.path, "22", create_only=True)
        storage.delete_recipe(self.path)
        self.assertFalse(storage.revisions(self.path))
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main()
