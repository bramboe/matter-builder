"""The add-on's page offers the firmware's own types before a device lists
them (FIRMWARE_DRIVERS in www/index.html): they must be the generator's."""
import importlib.util
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("mb_generate", ROOT / "tools" / "mb_generate.py")
generate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generate)

page = (ROOT / "ha-addon" / "matter_builder" / "www" / "index.html").read_text()
listed = json.loads(re.search(r"^const FIRMWARE_DRIVERS = (\[.*\]);$", page, re.M).group(1))
expected = list(generate.EXTRA_DRIVERS.values()) + list(generate.AIR_DRIVERS.values())
assert listed == expected, "FIRMWARE_DRIVERS in www/index.html differs from mb_generate.py: copy it again"
print("firmware drivers: ok")
