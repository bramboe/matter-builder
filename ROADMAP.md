# Matter Builder roadmap

This is a proposed order of work. Release dates and numbers remain open.

| Area | In this branch | Next acceptance check |
|---|---|---|
| Updates | Verify firmware and wait for boot confirmation before updating the next device | Interrupt a real update on Wi-Fi and Thread and verify restart and recovery |
| Configuration | Compare and restore saved recipes, clone to a new name, replace a board | Test a replacement from the last saved recipe with two Matter controllers |
| Editor | GPIO selection, ONE V9 wiring, OLED preview and tab-local drafts | Verify physical layouts for individual development boards before drawing their pinouts |
| Languages | Dutch beta with English fallback | Translate remaining dialogs, hardware-specific help and server messages |
| Maintenance | Separate storage, diagnostics, styles, editors, catalog and installer | Extract the remaining HTTP routes with integration tests |
| Stable release | Existing recipe validator and host tests | Record pairing, update and rollback results for every supported board |

[Device checks and migration policy](DEVICE-TESTING.md)

[Contribute a test result or patch](CONTRIBUTING.md)
