// More connection types, registered like a component's (mb_driver.h):
//
//   water_leak, rain_sensor, freeze_alarm  an input (to ground when wet, cold) as
//                                          a water leak, rain or freeze detector
//   bh1750                                 light (lux) over I2C
//   bme280                                 temperature, humidity and air pressure over
//                                          I2C (a BMP280 too, without humidity)
//   soil_moisture                          a capacitive soil sensor on an analog pin
//   cover                                  a blind or curtain motor on two relays
//                                          (up and down), timed by its travel time
//   fan, fan_speed                         a fan on a relay, or its speed by PWM
//   valve                                  a water valve on a relay
//   thermostat                             a heater relay, switched by the device
//                                          from another connection's temperature
//
// What they are in Matter is in matter_device.cpp; the cover's position and
// the thermostat's decisions are kept there too, next to the Matter state.

#include "extra_types.h"

#include <algorithm>
#include <cstring>

#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/ledc.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "io.h"
#include "sdkconfig.h"
#include "soc/soc_caps.h"

namespace extra_types {
namespace {

const char* TAG = "types";
constexpr int64_t MS = 1000;
constexpr int64_t SECOND = 1000 * MS;

// ---------------------------------------------------------------- outputs

// A relay: on is high, unless the connection is set inverted (active low)
void relay_level(const io::Slot& s, uint8_t pin, bool on) {
    gpio_set_level(static_cast<gpio_num_t>(pin), on != ((s.flags & io::INVERTED) != 0));
}

bool setup_relay_pin(const io::Slot& s, uint8_t pin) {
    const auto p = static_cast<gpio_num_t>(pin);
    gpio_reset_pin(p);
    if (gpio_set_direction(p, GPIO_MODE_OUTPUT) != ESP_OK) return false;
    relay_level(s, pin, false);
    return true;
}

[[maybe_unused]] bool setup_relay(int, const io::Slot& s) { return setup_relay_pin(s, s.pin); }
[[maybe_unused]] void relay_output(int, const io::Slot& s, bool on, uint8_t) { relay_level(s, s.pin, on); }

// Cover: pin goes up (opens), pin2 down (closes); never both at once.
// matter_device.cpp waits between changing direction.
bool setup_cover(int, const io::Slot& s) { return setup_relay_pin(s, s.pin) && setup_relay_pin(s, s.pin2); }
void move_cover(int, const io::Slot& s, int direction) {
    relay_level(s, direction > 0 ? s.pin : s.pin2, false);  // the other one off first
    relay_level(s, s.pin, direction < 0);
    relay_level(s, s.pin2, direction > 0);
}

// Fan speed by PWM at 25 kHz (4-pin PC fans, or a MOSFET), on its own LEDC
// timer, with channels from the top down (the LEDs of io.cpp count from 0)
constexpr ledc_timer_t FAN_TIMER = LEDC_TIMER_1;
constexpr uint32_t FAN_MAX_DUTY = (1 << 10) - 1;
int fan_channel[io::SLOTS] = {-1, -1, -1, -1, -1, -1, -1, -1};
int fans = 0;

[[maybe_unused]] bool setup_fan_speed(int slot, const io::Slot& s) {
    if (fans == 0) {
        ledc_timer_config_t timer = {};
        timer.speed_mode = LEDC_LOW_SPEED_MODE;
        timer.duty_resolution = LEDC_TIMER_10_BIT;
        timer.timer_num = FAN_TIMER;
        timer.freq_hz = 25000;
        timer.clk_cfg = LEDC_AUTO_CLK;
        if (ledc_timer_config(&timer) != ESP_OK) return false;
    }
    const int channel = SOC_LEDC_CHANNEL_NUM - 1 - fans;
    if (channel < 2) return false;  // leave the low channels to the LEDs
    ledc_channel_config_t config = {};
    config.gpio_num = s.pin;
    config.speed_mode = LEDC_LOW_SPEED_MODE;
    config.channel = static_cast<ledc_channel_t>(channel);
    config.timer_sel = FAN_TIMER;
    config.duty = (s.flags & io::INVERTED) ? FAN_MAX_DUTY : 0;
    if (ledc_channel_config(&config) != ESP_OK) return false;
    fan_channel[slot] = channel;
    ++fans;
    return true;
}

[[maybe_unused]] void fan_speed_output(int slot, const io::Slot& s, bool on, uint8_t level) {
    if (fan_channel[slot] < 0) return;
    uint32_t duty = on ? static_cast<uint32_t>(level) * FAN_MAX_DUTY / 254 : 0;
    if (s.flags & io::INVERTED) duty = FAN_MAX_DUTY - duty;
    const auto channel = static_cast<ledc_channel_t>(fan_channel[slot]);
    ledc_set_duty(LEDC_LOW_SPEED_MODE, channel, duty);
    ledc_update_duty(LEDC_LOW_SPEED_MODE, channel);
}

// ---------------------------------------------------------------- inputs

// Water leak, rain and freeze: a probe, a rain module's digital output or a
// frost thermostat that pulls the pin to ground when it is wet or cold
struct Input {
    bool raw = false;
    bool active = false;
    bool known = false;
};
Input inputs[io::SLOTS];

bool input_now(const io::Slot& s) {
    const bool low = gpio_get_level(static_cast<gpio_num_t>(s.pin)) == 0;
    return low != ((s.flags & io::INVERTED) != 0);
}

bool setup_input(int slot, const io::Slot& s) {
    gpio_config_t config = {};
    config.pin_bit_mask = 1ULL << s.pin;
    config.mode = GPIO_MODE_INPUT;
    config.pull_up_en = GPIO_PULLUP_ENABLE;
    if (gpio_config(&config) != ESP_OK) return false;
    inputs[slot] = Input();
    return true;
}

// Debounced: the same reading for five polls in a row (100 ms), as water
// on a probe makes a noisy contact
void poll_input(int slot, const io::Slot& s, int64_t) {
    static uint8_t same[io::SLOTS] = {};
    Input& in = inputs[slot];
    const bool now = input_now(s);
    same[slot] = now == in.raw ? std::min<uint8_t>(same[slot] + 1, 5) : 0;
    in.raw = now;
    if (same[slot] < 5 || (in.known && now == in.active)) return;
    in.known = true;
    in.active = now;
    io::report_input(slot, now);
}

// ---------------------------------------------------------------- I2C sensors

// A bus on the two pins with the sensor at the first address that answers
i2c_master_dev_handle_t find_device(const io::Slot& s, const uint8_t* addresses, int count) {
    i2c_master_bus_config_t config = {};
    config.i2c_port = -1;
    config.sda_io_num = static_cast<gpio_num_t>(s.pin);
    config.scl_io_num = static_cast<gpio_num_t>(s.pin2);
    config.clk_source = I2C_CLK_SRC_DEFAULT;
    config.glitch_ignore_cnt = 7;
    config.flags.enable_internal_pullup = true;
    i2c_master_bus_handle_t bus = nullptr;
    if (i2c_new_master_bus(&config, &bus) != ESP_OK) return nullptr;
    for (int i = 0; i < count; ++i) {
        if (i2c_master_probe(bus, addresses[i], 50) != ESP_OK) continue;
        i2c_device_config_t device = {};
        device.dev_addr_length = I2C_ADDR_BIT_LEN_7;
        device.device_address = addresses[i];
        device.scl_speed_hz = 100000;
        i2c_master_dev_handle_t handle = nullptr;
        if (i2c_master_bus_add_device(bus, &device, &handle) == ESP_OK) {
            ESP_LOGI(TAG, "Sensor found at I2C address 0x%02x", addresses[i]);
            return handle;
        }
    }
    ESP_LOGE(TAG, "No sensor answers on SDA %d / SCL %d", s.pin, s.pin2);
    i2c_del_master_bus(bus);
    return nullptr;
}

struct Sensor {
    i2c_master_dev_handle_t device = nullptr;
    int64_t next = 0;
    uint8_t failures = 0;
    // BME280 / BMP280 calibration
    bool humidity = false;
    uint16_t t1;
    int16_t t2, t3;
    uint16_t p1;
    int16_t p2, p3, p4, p5, p6, p7, p8, p9;
    uint8_t h1, h3;
    int16_t h2, h4, h5;
    int8_t h6;
};
Sensor sensors[io::SLOTS];

bool write_reg(i2c_master_dev_handle_t device, uint8_t reg, uint8_t value) {
    const uint8_t data[] = {reg, value};
    return i2c_master_transmit(device, data, sizeof(data), 50) == ESP_OK;
}
bool read_regs(i2c_master_dev_handle_t device, uint8_t reg, uint8_t* out, size_t length) {
    return i2c_master_transmit_receive(device, &reg, 1, out, length, 50) == ESP_OK;
}

// A sensor that stops answering: after three tries no value (Matter shows unknown)
void failed(int slot, Sensor& s) {
    if (++s.failures == 3) io::report_measurement(slot, 0, -1);
}

// BH1750: continuous high resolution (1 lx), a reading every 120 ms; sent every 5 s
bool setup_bh1750(int slot, const io::Slot& s) {
    static const uint8_t addresses[] = {0x23, 0x5C};
    Sensor& sensor = sensors[slot];
    sensor.device = find_device(s, addresses, 2);
    if (sensor.device == nullptr) return false;
    const uint8_t power_on = 0x01, continuous = 0x10;
    sensor.next = esp_timer_get_time() + SECOND;
    return i2c_master_transmit(sensor.device, &power_on, 1, 50) == ESP_OK &&
           i2c_master_transmit(sensor.device, &continuous, 1, 50) == ESP_OK;
}

void poll_bh1750(int slot, const io::Slot&, int64_t now) {
    Sensor& s = sensors[slot];
    if (s.device == nullptr || now < s.next) return;
    s.next = now + 5 * SECOND;
    uint8_t data[2] = {};
    if (i2c_master_receive(s.device, data, 2, 50) != ESP_OK) return failed(slot, s);
    s.failures = 0;
    io::report_measurement(slot, 0, ((data[0] << 8) | data[1]) * 10 / 12);  // lux
}

// BME280 (0x60) and BMP280 (0x58): normal mode, one sample each, a reading
// every second; sent every 30 s. Bosch's integer compensation.
bool setup_bme280(int slot, const io::Slot& s) {
    static const uint8_t addresses[] = {0x76, 0x77};
    Sensor& b = sensors[slot];
    b.device = find_device(s, addresses, 2);
    uint8_t id = 0, c[26] = {};
    if (b.device == nullptr || !read_regs(b.device, 0xD0, &id, 1) || (id != 0x60 && id != 0x58) ||
        !read_regs(b.device, 0x88, c, 26)) {
        ESP_LOGE(TAG, "Connection %d: not a BME280 or BMP280 (id 0x%02x)", slot, id);
        return false;
    }
    auto u16 = [&](int i) { return static_cast<uint16_t>(c[i] | (c[i + 1] << 8)); };
    b.t1 = u16(0); b.t2 = u16(2); b.t3 = u16(4);
    b.p1 = u16(6); b.p2 = u16(8); b.p3 = u16(10); b.p4 = u16(12); b.p5 = u16(14);
    b.p6 = u16(16); b.p7 = u16(18); b.p8 = u16(20); b.p9 = u16(22);
    b.humidity = id == 0x60;
    if (b.humidity) {
        uint8_t h[7] = {};
        if (!read_regs(b.device, 0xE1, h, 7)) return false;
        b.h1 = c[25];
        b.h2 = static_cast<int16_t>(h[0] | (h[1] << 8));
        b.h3 = h[2];
        b.h4 = static_cast<int16_t>((static_cast<int8_t>(h[3]) << 4) | (h[4] & 0x0F));
        b.h5 = static_cast<int16_t>((static_cast<int8_t>(h[5]) << 4) | (h[4] >> 4));
        b.h6 = static_cast<int8_t>(h[6]);
        write_reg(b.device, 0xF2, 0x01);  // humidity x1, before ctrl_meas
    }
    b.next = esp_timer_get_time() + 2 * SECOND;
    return write_reg(b.device, 0xF5, 0xA0) && write_reg(b.device, 0xF4, 0x27);  // 1 s standby; x1, x1, normal
}

void poll_bme280(int slot, const io::Slot&, int64_t now) {
    Sensor& b = sensors[slot];
    if (b.device == nullptr || now < b.next) return;
    b.next = now + 30 * SECOND;
    uint8_t d[8] = {};
    if (!read_regs(b.device, 0xF7, d, 8)) return failed(slot, b);
    b.failures = 0;
    const int32_t adc_p = (d[0] << 12) | (d[1] << 4) | (d[2] >> 4);
    const int32_t adc_t = (d[3] << 12) | (d[4] << 4) | (d[5] >> 4);
    const int32_t adc_h = (d[6] << 8) | d[7];
    int32_t v1 = ((((adc_t >> 3) - (static_cast<int32_t>(b.t1) << 1))) * b.t2) >> 11;
    int32_t v2 = (((((adc_t >> 4) - b.t1) * ((adc_t >> 4) - b.t1)) >> 12) * b.t3) >> 14;
    const int32_t t_fine = v1 + v2;
    const int32_t centi_celsius = (t_fine * 5 + 128) >> 8;
    int64_t p1 = static_cast<int64_t>(t_fine) - 128000;
    int64_t p2 = p1 * p1 * b.p6;
    p2 += (p1 * b.p5) << 17;
    p2 += static_cast<int64_t>(b.p4) << 35;
    p1 = ((p1 * p1 * b.p3) >> 8) + ((p1 * b.p2) << 12);
    p1 = ((static_cast<int64_t>(1) << 47) + p1) * b.p1 >> 33;
    if (p1 == 0) return;
    int64_t p = 1048576 - adc_p;
    p = (((p << 31) - p2) * 3125) / p1;
    p1 = (static_cast<int64_t>(b.p9) * (p >> 13) * (p >> 13)) >> 25;
    p2 = (static_cast<int64_t>(b.p8) * p) >> 19;
    p = ((p + p1 + p2) >> 8) + (static_cast<int64_t>(b.p7) << 4);  // Pa * 256
    uint16_t centi_percent = 0xFFFF;  // a BMP280 has no humidity
    if (b.humidity) {
        int32_t h = t_fine - 76800;
        h = (((((adc_h << 14) - (static_cast<int32_t>(b.h4) << 20) - (b.h5 * h)) + 16384) >> 15) *
             (((((((h * b.h6) >> 10) * (((h * b.h3) >> 11) + 32768)) >> 10) + 2097152) * b.h2 + 8192) >> 14));
        h -= ((((h >> 15) * (h >> 15)) >> 7) * b.h1) >> 4;
        h = std::clamp<int32_t>(h, 0, 419430400);
        centi_percent = static_cast<uint16_t>(((h >> 12) * 100) >> 10);  // %RH * 1024 → centi %
    }
    io::report_climate(slot, static_cast<int16_t>(centi_celsius), centi_percent);
    io::report_measurement(slot, 0, p / 256 / 10);  // tenths of a hPa
}

// ---------------------------------------------------------------- analog

// Soil moisture: a capacitive sensor reads lower when wet. The two settings
// are its raw readings in dry air and in water (0: 2800 and 1200, typical for
// a v1.2 sensor at 3.3 V); 16 samples averaged every 30 s.
adc_oneshot_unit_handle_t adc = nullptr;
struct Analog {
    adc_channel_t channel;
    bool ready = false;
    int64_t next = 0;
};
Analog analog[io::SLOTS];

bool setup_soil(int slot, const io::Slot& s) {
    adc_unit_t unit;
    adc_channel_t channel;
    if (adc_oneshot_io_to_channel(s.pin, &unit, &channel) != ESP_OK || unit != ADC_UNIT_1) return false;
    if (adc == nullptr) {
        adc_oneshot_unit_init_cfg_t init = {};
        init.unit_id = ADC_UNIT_1;
        if (adc_oneshot_new_unit(&init, &adc) != ESP_OK) return false;
    }
    adc_oneshot_chan_cfg_t config = {};
    config.atten = ADC_ATTEN_DB_12;
    config.bitwidth = ADC_BITWIDTH_12;
    if (adc_oneshot_config_channel(adc, channel, &config) != ESP_OK) return false;
    analog[slot] = {channel, true, esp_timer_get_time() + SECOND};
    return true;
}

void poll_soil(int slot, const io::Slot& s, int64_t now) {
    Analog& a = analog[slot];
    if (!a.ready || now < a.next) return;
    a.next = now + 30 * SECOND;
    int total = 0, count = 0;
    for (int i = 0; i < 16; ++i) {
        int raw = 0;
        if (adc_oneshot_read(adc, a.channel, &raw) == ESP_OK) {
            total += raw;
            ++count;
        }
    }
    if (count == 0) return io::report_measurement(slot, 0, -1);
    const int raw = total / count;
    const int dry = io::number_of(s) ? io::number_of(s) : 2800;
    const int wet = io::number2_of(s) ? io::number2_of(s) : 1200;
    if (dry == wet) return;
    const int percent = std::clamp((dry - raw) * 100 / (dry - wet), 0, 100);
    ESP_LOGD(TAG, "Connection %d: soil %d (raw %d)", slot, percent, raw);
    io::report_measurement(slot, 0, percent);
}

}  // namespace

void register_types() {
    using io::Matter;
    io::Driver d = {};
    d.pins = 1;
    d.setup = setup_input;
    d.poll = poll_input;
    d.type = "water_leak", d.title = "Water leak sensor", d.matter = Matter::leak;
    io::register_driver(d);
    d.type = "rain_sensor", d.title = "Rain sensor", d.matter = Matter::rain;
    io::register_driver(d);
    d.type = "freeze_alarm", d.title = "Freeze alarm", d.matter = Matter::freeze;
    io::register_driver(d);

    d = {};
    d.pins = 2;
    d.type = "bh1750", d.title = "Light sensor (BH1750)", d.matter = Matter::light;
    d.setup = setup_bh1750, d.poll = poll_bh1750;
    io::register_driver(d);
    d.type = "bme280", d.title = "Weather sensor (BME280)", d.matter = Matter::weather;
    d.setup = setup_bme280, d.poll = poll_bme280;
    io::register_driver(d);

    d = {};
    d.pins = 1;
    d.type = "soil_moisture", d.title = "Soil moisture sensor", d.matter = Matter::soil;
    d.number_label = "Reading when dry", d.number2_label = "Reading in water", d.analog = true;
    d.setup = setup_soil, d.poll = poll_soil;
    io::register_driver(d);

    d = {};
    d.pins = 2;
    d.type = "cover", d.title = "Blind or curtain", d.matter = Matter::cover;
    d.number_label = "Travel time (s)";
    d.setup = setup_cover, d.move = move_cover;
    io::register_driver(d);

#if CONFIG_SUPPORT_FAN_CONTROL_CLUSTER && CONFIG_SUPPORT_THERMOSTAT_CLUSTER && \
    CONFIG_SUPPORT_VALVE_CONFIGURATION_AND_CONTROL_CLUSTER  // not on the ESP32-C3 (matter_device.cpp)
    d = {};
    d.pins = 1;
    d.setup = setup_relay, d.output = relay_output;
    d.type = "fan", d.title = "Fan", d.matter = Matter::fan;
    io::register_driver(d);
    d.type = "valve", d.title = "Water valve", d.matter = Matter::valve;
    io::register_driver(d);
    d.type = "thermostat", d.title = "Thermostat (heating)", d.matter = Matter::thermostat;
    d.number_label = "Temperature from connection", d.number2_label = "Margin (0.1 °C)";
    io::register_driver(d);
    d = {};
    d.pins = 1;
    d.type = "fan_speed", d.title = "Fan with speed (PWM)", d.matter = Matter::fan;
    d.setup = setup_fan_speed, d.output = fan_speed_output;
    io::register_driver(d);
#endif
}

}  // namespace extra_types
