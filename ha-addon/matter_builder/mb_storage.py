"""Small, single-process data stores shared by HTTP and background threads."""
import difflib
import hashlib
import json
import os
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

_settings_lock = threading.Lock()
_recipe_lock = threading.Lock()
KEEP = 20


def atomic_write(path, text, create_only=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    file = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False)
    staged = Path(file.name)
    try:
        with file:
            file.write(text)
            file.flush()
            os.fsync(file.fileno())
        if create_only:
            os.link(staged, path)
        else:
            staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)


@contextmanager
def edit_settings(path):
    # Re-read after acquiring the lock. Never overwrite unreadable settings.
    with _settings_lock:
        try:
            settings = json.loads(path.read_text())
        except FileNotFoundError:
            settings = {}
        yield settings
        atomic_write(path, json.dumps(settings))


def history_dir(path):
    return path.parent / ".history" / path.stem


def revisions(path):
    return sorted(history_dir(path).glob("[0-9]*.yaml"), reverse=True)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def review_recipe(path, text):
    with _recipe_lock:
        try:
            current = path.read_text()
        except FileNotFoundError:
            return {"create_only": True}
        diff = difflib.unified_diff(current.splitlines(), text.splitlines(),
                                    fromfile="current", tofile="draft", lineterm="")
        return {"expected": digest(current), "diff": "\n".join(diff)}


def history(path):
    with _recipe_lock:
        current = path.read_text()
        items = []
        for file in revisions(path):
            previous = file.read_text()
            diff = difflib.unified_diff(current.splitlines(), previous.splitlines(),
                                        fromfile="current", tofile="selected", lineterm="")
            items.append({"id": file.stem, "time": int(file.stem) // 10**9,
                          "diff": "\n".join(diff), "text": previous})
        return {"current": digest(current), "versions": items}


def save_recipe(path, text, create_only=False, expected=None):
    with _recipe_lock:
        if expected is not None and (not path.exists() or digest(path.read_text()) != expected):
            raise FileExistsError("Recipe changed")
        if not create_only and path.exists():
            old = path.read_text()
            if old == text:
                return
            atomic_write(history_dir(path) / f"{time.time_ns()}.yaml", old)
        atomic_write(path, text, create_only)
        for file in revisions(path)[KEEP:]:
            file.unlink()


def delete_recipe(path):
    with _recipe_lock:
        for file in revisions(path):
            file.unlink()
        path.unlink(missing_ok=True)
