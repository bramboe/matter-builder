"""Start the real HTTP handler on loopback with isolated data and no discovery."""
import http.server
import json
import os
import re
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "ha-addon/matter_builder"))
workspace = tempfile.TemporaryDirectory()
os.environ.update(MB_DATA=workspace.name, MB_STANDALONE="1")
import server

RECIPE = """device:
  name: Desk
  app: generic

connections:
  - slot: 0
    type: led
    pin: 4
    name: LED
"""


class Web(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{httpd.server_port}"
        cls.addClassCleanup(httpd.server_close)
        cls.addClassCleanup(httpd.shutdown)

    def test_public_assets(self):
        with urllib.request.urlopen(self.base) as response:
            html = response.read().decode()
        names = re.findall(r'(?:src|href)="([a-z-]+\.(?:css|js))', html)
        self.assertIn("app.js", names)
        for name in names:
            with urllib.request.urlopen(self.base + "/" + name) as response:
                self.assertIn("css" if name.endswith(".css") else "javascript", response.headers["Content-Type"])
        for path in ["/api/specs/desk/history", "/api/release-notes"]:
            with self.assertRaises(urllib.error.HTTPError) as err:
                urllib.request.urlopen(self.base + path)
            self.assertEqual(err.exception.code, 401)

    def test_recipe_rollback(self):
        token = server.new_session()

        def request(path="", **data):
            body = json.dumps(data).encode() if data else None
            req = urllib.request.Request(self.base + "/api/specs" + path, body, {"Cookie": "mb_session=" + token})
            with urllib.request.urlopen(req) as response:
                return json.load(response)

        request(text=RECIPE)
        changed = RECIPE.replace("pin: 4", "pin: 5")
        preview = request(text=changed, check_only=True, review=True)
        self.assertIn("+    pin: 5", preview["diff"])
        request(text=changed, expected=preview["expected"], slug="desk")
        history = request("/desk/history")
        old = history["versions"][0]
        self.assertIn("+    pin: 4", old["diff"])
        restore = dict(text=old["text"], slug="desk", expected=history["current"])
        request(**restore)
        self.assertEqual(request("/desk")["text"], RECIPE)
        with self.assertRaises(urllib.error.HTTPError) as err:
            request(**restore)
        self.assertEqual(err.exception.code, 409)
        request("/desk/delete", delete=True)
        self.assertFalse(server.mb_storage.revisions(server.SPECS / "desk.yaml"))


if __name__ == "__main__":
    unittest.main()
