# Checking an update on an installed device

Use the OTA image for the exact running application. A factory image includes
the partition table and belongs to the USB installer. Keep a second device
on its existing version while checking the first. Save a copy of the running
recipe and check the other slot before starting.

## What changes in generic 0.1.51 and bridge 1.0.45

* The first boot of a new image needs a reachable console, at least 60 seconds
  of uptime, 4 KiB of free heap and a working Matter task. In setup mode the
  setup timer supplies the heartbeat. No paired controller is required. Check
  the first line of `system` and wait for `confirmed: yes`. The add-on stops
  the batch on failure, including scheduled batches. An unconfirmed image
  may still revert at the ten-minute deadline if a valid previous image
  from the same project exists.
* The SGP41 reports a relative VOC index and NOx index. Matter reports the
  air-quality category. The old TVOC attribute stays null. Replace automations
  that used its numeric value with category rules or read the indices via
  `json`. A learning index has no valid numeric reading yet.
* The ONE V9 controls require the wiring and slot order of
  [the example](examples/airgradient-one-v9.yaml). Set the device clock
  and time zone before testing night mode. Equal hours disable it. The strip
  must be switched on for automatic indication. Select CO₂ or PM2.5 and set
  the threshold in the new unit. The indicator turns red at the threshold.
  Offsets apply to the next SHT4x reading. When the recipe enables EPA
  correction, check both PM2.5 values and the correction flag.
* `air` returns the profile. To set it, send seven integers after `air` in
  the same order as the response. Temperature and humidity offsets use
  tenths of a degree and tenths of a percentage point. Next come start and
  end hours, indicator mode (0 manual, 1 CO₂, 2 PM2.5), threshold, and the
  brightness limit in percent. `air 0 0 0 0 0 1000 30` restores defaults.

## Configuration migration

The connection blob keeps its existing layout and its reader for V1.
New connection assignments run on trial until confirmed. The profile lives
separately in `io/air_v1` and survives a restart. Missing, invalid or
wrong-sized data falls back to defaults. A downgrade ignores this key.
Future incompatible layouts should use a new key and retain the previous
value until rollback testing passes. Profile settings belong to the device
and are separate from recipe backups.

## Acceptance checks

1. Compare application, version, slot size and device identity before upload.
   After reboot, verify the expected version, confirmation, unchanged recipe
   and Matter controller connectivity. Record any unexpected restart.
2. On the first ONE, allow the gas indices to learn. Compare the dashboard,
   OLED and device JSON. On a bench unit simulate failed reads and recovery.
   A failed sensor should clear its readings. Check the restored values,
   local time, indicator and overnight schedule after a second reboot.
3. Observe uptime, free memory, largest block, signal level and missed checks
   over a day. The add-on samples every five minutes outside install jobs.
   Compare trends with the unchanged unit. Compare like-for-like conditions
   before interpreting differences between rooms.
4. For Octo, check both configured links, acknowledgement age, signal,
   drops, last disconnect reason and PIN rejection count without moving the bed.
   Test reconnect and interrupted updates on spare hardware before release.
