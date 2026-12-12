# Contributing to Matter Builder

For a board report, include the chip, module, flash size, network, firmware and
add-on versions, controller and what happened. Remove addresses, QR codes,
passwords, network datasets, tokens and pairing codes from logs and screenshots.

## Local development

Run `sh standalone/run.sh` and open [localhost](http://localhost:8099).
Set `MB_DATA` to an empty directory for a fresh test installation.
The add-on uses the same server and web files. There is no frontend build step.

- Edit the interface in `ha-addon/matter_builder/www`. The HTML lists scripts
  in dependency order. Register new public files in `WEB_ASSETS` in `server.py`.
- Keep English keys in `en.js` and Dutch translations in `nl.js`. Match
  function parameters and keep YAML and firmware protocol values unchanged.
- Storage and network diagnostics live in `mb_storage.py` and `mb_health.py`.
  Include new Python modules in the add-on Dockerfile.
- Edit the generator and examples at the repository root. Synchronize their
  add-on copies with `tools/addon_sync.sh` and review the diff before committing.

## Checks before a pull request

Use Python 3, Node.js and a C++17 compiler with sanitizer support.

```sh
set -e
test/host/run.sh
python3 tools/validate.py
for file in test/addon/test_*.py; do python3 "$file"; done
node test/addon/test_locale.cjs
node test/addon/test_workflows.cjs
for file in ha-addon/matter_builder/www/{app,catalog,core,editor,en,installer,nl,workflows}.js; do node --check "$file"; done
```

For interface changes, try both languages, narrow screens and keyboard
navigation. Save an LED recipe, change its GPIO, restore a previous version,
and verify that the latest edit is still available. Describe which checks
ran on hardware, which used simulations and any untested combinations.
Include a regression test for bug fixes. Use a branch and open a pull request
with the expected user-visible change. Keep release tags for maintainers.
