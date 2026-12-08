// Air quality sensors on a serial port, and an external watchdog
// (registered like a component's, mb_driver.h):
//
//   senseair_s8      CO2 (ppm) from a SenseAir S8 over UART (Modbus), as the
//                    SCD4x: a CO2 sensor in Matter. pin: the ESP32's TX (to
//                    the sensor's RX), pin2: its RX (from the sensor's TX)
//   pms5003          particulate matter from a Plantower PMS5003 (or PMS7003)
//                    over UART: PM2.5 and PM10 in µg/m³. Pins as above
//   hw_watchdog      a pulse on a pin every minute, for boards with a
//                    hardware watchdog that resets the ESP32 when not fed
//                    (the AirGradient ONE on GPIO2)
//   sgp41            VOC and NOx index from a Sensirion SGP41 over I2C (pin
//                    SDA, pin2 SCL, shared with other I2C connections),
//                    compensated with the temperature and humidity of
//                    another connection when there is one
//
// Each serial sensor takes a UART of its own; the ESP32-C3 has two, which is
// why its console is on USB there (sdkconfig.defaults.esp32c3).

#include "air_sensors.h"

#include "air_parse.h"

#include <cstring>

#include "driver/gpio.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "driver/i2c_master.h"
#include "io.h"
#include "measurements.h"
#include "sdkconfig.h"
#include "third_party/sensirion_gas_index/sensirion_gas_index_algorithm.h"
#include "soc/soc_caps.h"

#ifndef SOC_UART_HP_NUM
#define SOC_UART_HP_NUM SOC_UART_NUM
#endif

namespace air_sensors {
namespace {

const char* TAG = "air";
constexpr int64_t MS = 1000;
constexpr int64_t SECOND = 1000 * MS;

// ---------------------------------------------------------------- UART

// A free UART for a sensor, from the top down, never the console's
int uart_of[io::SLOTS] = {-1, -1, -1, -1, -1, -1, -1, -1};

int open_uart(int slot, const io::Slot& s) {
    for (int port = SOC_UART_HP_NUM - 1; port >= 0; --port) {
#if CONFIG_ESP_CONSOLE_UART
        if (port == CONFIG_ESP_CONSOLE_UART_NUM) continue;
#endif
        if (uart_is_driver_installed(static_cast<uart_port_t>(port))) continue;
        uart_config_t config = {};
        config.baud_rate = 9600;
        config.data_bits = UART_DATA_8_BITS;
        config.parity = UART_PARITY_DISABLE;
        config.stop_bits = UART_STOP_BITS_1;
        config.flow_ctrl = UART_HW_FLOWCTRL_DISABLE;
        config.source_clk = UART_SCLK_DEFAULT;
        const auto p = static_cast<uart_port_t>(port);
        if (uart_driver_install(p, 256, 0, 0, nullptr, 0) != ESP_OK) continue;
        if (uart_param_config(p, &config) != ESP_OK ||
            uart_set_pin(p, s.pin, s.pin2, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE) != ESP_OK) {
            uart_driver_delete(p);
            return -1;
        }
        ESP_LOGI(TAG, "Connection %d on UART%d (TX %d, RX %d)", slot, port, s.pin, s.pin2);
        uart_of[slot] = port;
        return port;
    }
    ESP_LOGE(TAG, "Connection %d: no free UART", slot);
    return -1;
}

// ---------------------------------------------------------------- SenseAir S8

// Every 5 s: ask for input register 3 (CO2), read the answer 200 ms later.
// Three missed answers in a row: no value (Matter shows unknown).
struct S8 {
    bool asked = false;
    int64_t next = 0;
    uint8_t failures = 0;
};
S8 s8[io::SLOTS];

bool setup_s8(int slot, const io::Slot& s) {
    if (open_uart(slot, s) < 0) return false;
    s8[slot] = S8();
    s8[slot].next = esp_timer_get_time() + 2 * SECOND;  // the sensor warms up
    return true;
}

void poll_s8(int slot, const io::Slot&, int64_t now) {
    S8& st = s8[slot];
    const int port = uart_of[slot];
    if (port < 0 || now < st.next) return;
    const auto p = static_cast<uart_port_t>(port);
    if (!st.asked) {
        uart_flush_input(p);
        uart_write_bytes(p, air_parse::S8_READ_CO2, sizeof(air_parse::S8_READ_CO2));
        st.asked = true;
        st.next = now + 200 * MS;
        return;
    }
    st.asked = false;
    st.next = now + 5 * SECOND;
    uint8_t answer[7] = {};
    const int got = uart_read_bytes(p, answer, sizeof(answer), 0);
    const int ppm = air_parse::s8_ppm(answer, got);
    if (ppm < 0) {
        if (++st.failures == 3) io::report_measurement(slot, 0, -1);
        return;
    }
    st.failures = 0;
    io::report_measurement(slot, 0, ppm);
}

// ---------------------------------------------------------------- PMS5003

// The sensor sends a frame about every second (active mode; air_parse.h).
// Averaged and sent every 30 s; no frame for 30 s: no value.
struct Pms {
    air_parse::PmsReader reader;
    uint32_t pm25_sum = 0, pm10_sum = 0;
    uint16_t samples = 0;
    int64_t next = 0;
};
Pms pms[io::SLOTS];

bool setup_pms(int slot, const io::Slot& s) {
    if (open_uart(slot, s) < 0) return false;
    pms[slot] = Pms();
    pms[slot].next = esp_timer_get_time() + 30 * SECOND;
    return true;
}

void poll_pms(int slot, const io::Slot&, int64_t now) {
    Pms& st = pms[slot];
    const int port = uart_of[slot];
    if (port < 0) return;
    uint8_t buffer[64];
    const int got = uart_read_bytes(static_cast<uart_port_t>(port), buffer, sizeof(buffer), 0);
    for (int i = 0; i < got; ++i) {
        if (!st.reader.feed(buffer[i])) continue;
        st.pm25_sum += st.reader.pm25;
        st.pm10_sum += st.reader.pm10;
        ++st.samples;
    }
    if (now < st.next) return;
    st.next = now + 30 * SECOND;
    if (st.samples == 0) {
        io::report_measurement(slot, 0, -1);
        io::report_measurement(slot, 1, -1);
        return;
    }
    io::report_measurement(slot, 0, (st.pm25_sum + st.samples / 2) / st.samples);  // µg/m³
    io::report_measurement(slot, 1, (st.pm10_sum + st.samples / 2) / st.samples);
    st.pm25_sum = st.pm10_sum = 0;
    st.samples = 0;
}

// ---------------------------------------------------------------- watchdog

// High for 20 ms (one poll) every minute; the AirGradient ONE's watchdog
// resets the board after about five minutes without a pulse
int64_t watchdog_next[io::SLOTS] = {};
bool watchdog_high[io::SLOTS] = {};

bool setup_watchdog(int slot, const io::Slot& s) {
    const auto p = static_cast<gpio_num_t>(s.pin);
    gpio_reset_pin(p);
    if (gpio_set_direction(p, GPIO_MODE_OUTPUT) != ESP_OK) return false;
    gpio_set_level(p, 0);
    watchdog_next[slot] = 0;  // the first pulse right away
    return true;
}

void poll_watchdog(int slot, const io::Slot& s, int64_t now) {
    const auto p = static_cast<gpio_num_t>(s.pin);
    if (watchdog_high[slot]) {
        gpio_set_level(p, 0);
        watchdog_high[slot] = false;
    } else if (now >= watchdog_next[slot]) {
        gpio_set_level(p, 1);
        watchdog_high[slot] = true;
        watchdog_next[slot] = now + 60 * SECOND;
    }
}

// ---------------------------------------------------------------- SGP41

// Every second: the raw VOC and NOx signals (measure_raw_signals 0x2619, with
// humidity and temperature), read 50 ms later, through Sensirion's gas index
// algorithm. The first 10 s are conditioning (0x2612), which the NOx pixel
// needs. VOC index to channel 0, NOx index to channel 1, every 10 s; both
// stay 0 (learning) for the first minute or so.
constexpr uint8_t SGP41_ADDRESS = 0x59;
struct Sgp {
    i2c_master_dev_handle_t device = nullptr;
    GasIndexAlgorithmParams voc, nox;
    int64_t next = 0, report = 0, conditioning_until = 0;
    bool asked = false;
    uint8_t failures = 0;
    int32_t voc_index = 0, nox_index = 0;
};
Sgp* sgp[io::SLOTS] = {};  // only for SGP41 connections (the algorithm state is 300 bytes)

bool setup_sgp41(int slot, const io::Slot& s) {
    if (sgp[slot] == nullptr) sgp[slot] = new Sgp();
    Sgp& g = *sgp[slot];
    g.device = measurements::i2c_device(s.pin, s.pin2, SGP41_ADDRESS);
    if (g.device == nullptr) return false;
    GasIndexAlgorithm_init(&g.voc, GasIndexAlgorithm_ALGORITHM_TYPE_VOC);
    GasIndexAlgorithm_init(&g.nox, GasIndexAlgorithm_ALGORITHM_TYPE_NOX);
    const int64_t now = esp_timer_get_time();
    g.next = now + SECOND;
    g.conditioning_until = now + 11 * SECOND;
    g.report = now + 10 * SECOND;
    return true;
}

// Humidity and temperature for the compensation: of the first other
// connection that measures them, else the sensor's defaults (50 %, 25 °C)
void compensation(int self, long& centi_percent, long& centi_celsius) {
    centi_percent = 5000, centi_celsius = 2500;
    for (int i = 0; i < io::SLOTS; ++i) {
        int16_t c = 0;
        uint16_t p = 0;
        if (i != self && io::climate(i, c, p) && p <= 10000) {
            centi_percent = p, centi_celsius = c;
            return;
        }
    }
}

void poll_sgp41(int slot, const io::Slot&, int64_t now) {
    if (sgp[slot] == nullptr) return;
    Sgp& g = *sgp[slot];
    if (g.device == nullptr || now < g.next) return;
    const bool conditioning = now < g.conditioning_until;
    if (!g.asked) {
        long rh, t;
        compensation(slot, rh, t);
        uint8_t command[8];
        air_parse::sgp41_command(conditioning ? 0x2612 : 0x2619, rh, t, command);
        g.asked = i2c_master_transmit(g.device, command, sizeof(command), 50) == ESP_OK;
        g.next = now + 50 * MS;
        if (!g.asked) g.next = now + SECOND;
        return;
    }
    g.asked = false;
    g.next += SECOND - 50 * MS;
    uint8_t data[6] = {};
    uint16_t words[2] = {};
    const int count = conditioning ? 1 : 2;
    if (i2c_master_receive(g.device, data, 3 * count, 50) != ESP_OK || !air_parse::sensirion_words(data, count, words)) {
        if (++g.failures == 5) {
            io::report_measurement(slot, 0, -1);
            io::report_measurement(slot, 1, -1);
        }
        return;
    }
    g.failures = 0;
    if (conditioning) return;
    GasIndexAlgorithm_process(&g.voc, words[0], &g.voc_index);
    GasIndexAlgorithm_process(&g.nox, words[1], &g.nox_index);
    if (now >= g.report) {
        g.report = now + 10 * SECOND;
        io::report_measurement(slot, 0, g.voc_index);
        io::report_measurement(slot, 1, g.nox_index);
    }
}

}  // namespace

void register_types() {
    using io::Matter;
    io::Driver d = {};
    d.pins = 2;
    d.type = "senseair_s8", d.title = "SenseAir S8 CO2 sensor", d.matter = Matter::air_quality;
    d.setup = setup_s8, d.poll = poll_s8;
    io::register_driver(d);
    d.type = "pms5003", d.title = "Particulate matter sensor (PMS5003)", d.matter = Matter::particulate;
    d.setup = setup_pms, d.poll = poll_pms;
    io::register_driver(d);

    d = {};
    d.pins = 1;
    d.type = "hw_watchdog", d.title = "External watchdog (pulse)", d.matter = Matter::hidden;
    d.setup = setup_watchdog, d.poll = poll_watchdog;
    io::register_driver(d);

    d = {};
    d.pins = 2;
    d.i2c = true;
    d.type = "sgp41", d.title = "VOC and NOx sensor (SGP41)", d.matter = Matter::voc;
    d.setup = setup_sgp41, d.poll = poll_sgp41;
    io::register_driver(d);
}

}  // namespace air_sensors
