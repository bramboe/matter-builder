// What a component sees of the generic firmware: a connection (Slot) and
// the interface to add a connection type of its own (Driver). Header only;
// the generic firmware (firmware/generic/main/io.cpp) implements it.
//
// A component (components/<type> with a component.yaml) calls
// io::register_driver() from its mb_register_<type>() function, which the
// generated main/components_registry.cpp calls at start.

#pragma once

#include <cstdint>

namespace io {

enum class Type : uint8_t { none, relay, led, button, contact, motion, sht4x, ir_send, ir_receive, ble_sensor, ble_presence };

struct Slot {
    Type type;
    uint8_t pin;    // the only pin, or SDA for the SHT4x; none for Bluetooth
    uint8_t pin2;   // SCL for the SHT4x
    uint8_t flags;  // INVERTED
    char name[24];
    uint8_t data[8];  // IR: protocol (1 = NEC), address, command (little endian); Bluetooth: MAC
};
constexpr uint8_t INVERTED = 1;  // relay active low, or input active high/low swapped
constexpr uint8_t IR_NEC = 1;

// What a connection of this type is in Matter (and so in Home Assistant).
// color: an Extended Color Light (on/off, level, hue and saturation, xy and
// color temperature), e.g. an addressable LED strip.
// leak, rain, freeze: an input shown as a water leak, rain or freeze detector
// (report_input). light: illuminance in lux, weather: temperature, humidity
// and air pressure, soil: soil moisture in % (report_measurement, channel 0:
// lux, tenths of a hPa, %). cover: a blind or curtain on two outputs (move).
// fan: on/off and speed (output, level 1-254 is the speed). valve: a water
// valve (output). thermostat: a heater output switched by the device itself
// from another connection's temperature (output). particulate: PM2.5, PM10
// and PM1.0 in µg/m³ (report_measurement, channel 0, 1 and 2). hidden: no
// endpoint in Matter at all (a driver that only does something on the board). voc:
// a VOC index (channel 0) and a NOx index (channel 1), 1-500, 0 while learning.
enum class Matter : uint8_t { on_off, dimmable, button, contact, occupancy, climate, color, air_quality, electrical,
                              leak, rain, freeze, light, weather, soil, cover, fan, valve, thermostat,
                              particulate, hidden, voc };

// The colour a controller set, as Matter keeps it: the mode says which of the
// values counts (the others are what they were before)
struct Color {
    enum Mode : uint8_t { hue_saturation = 0, xy = 1, temperature = 2 };
    uint8_t mode;
    uint8_t hue;         // 0-254 is 0-360 degrees
    uint8_t saturation;  // 0-254
    uint16_t x, y;       // CIE 1931, 0-65279 is 0-0.996
    uint16_t mireds;     // colour temperature: 1 000 000 / kelvin
};

struct Driver {
    const char* type;          // as in YAML and on the page, e.g. "pulse_relay"
    const char* title;         // shown in the editors
    Matter matter;
    uint8_t pins;              // 0, 1 or 2 (the second is "pin2")
    const char* number_label;  // one setting (0-65535) in data[0..1], or nullptr
    bool (*setup)(int slot, const Slot& s);                           // false: not usable
    void (*poll)(int slot, const Slot& s, int64_t now_us);            // every 20 ms, or nullptr
    void (*output)(int slot, const Slot& s, bool on, uint8_t level);  // on_off, dimmable and color
    void (*color)(int slot, const Slot& s, const Color& c);           // color only, or nullptr
    // From here on optional (older components leave them out)
    void (*move)(int slot, const Slot& s, int direction);  // cover: -1 opens (up), 1 closes (down), 0 stops
    const char* number2_label;  // a second setting (0-65535) in data[2..3], or nullptr
    bool analog;                // the pin is read as an analog input (ADC1 pins only)
    bool i2c;                   // pins are SDA and SCL: may share them with other I2C connections
};

void register_driver(const Driver& driver);

// A driver tells Matter what happened (from its poll or its own task)
void report_input(int slot, bool active);         // contact closed, occupancy
void report_press(int slot);                      // a short press of a button
void report_climate(int slot, int16_t centi_celsius, uint16_t centi_percent);
void report_measurement(int slot, unsigned channel, int64_t value);
void report_output(int slot, bool on);            // an output that changed by itself

uint16_t number_of(const Slot& s);                // the setting
uint16_t number2_of(const Slot& s);               // the second setting

}  // namespace io
