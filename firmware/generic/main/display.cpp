// An OLED display on I2C (SH1106 or SSD1306, 128 x 64) that shows the
// readings of the other connections (registered like a component's):
//
//   oled    pin SDA, pin2 SCL (shared with the sensors on the same pins).
//           Setting 1: the controller, 0 SH1106 (the AirGradient ONE),
//           1 SSD1306. Setting 2: 1 turns the picture upside down.
//
// Four lines, each from the first connection that has the value: CO2 (ppm),
// PM2.5 (µg/m³), temperature and humidity, VOC and NOx index; "-" while a
// value is missing. Redrawn every 5 s. No Matter endpoint.

#include "display.h"

#include <cstdio>
#include <cstring>

#include "driver/i2c_master.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "io.h"
#include "measurements.h"

namespace display {
namespace {

const char* TAG = "display";
constexpr int64_t SECOND = 1000000;
constexpr int WIDTH = 128, PAGES = 8;

// A 5 x 7 font with only the characters the display shows ('*' is the degree
// sign); each glyph is five columns, bit 0 at the top
const char FONT_CHARS[] = " %*-./0123456789CMNOPVgmpux";
const uint8_t FONT[][5] = {
    {0x00, 0x00, 0x00, 0x00, 0x00},  // ' '
    {0x23, 0x13, 0x08, 0x64, 0x62},  // '%'
    {0x06, 0x09, 0x09, 0x06, 0x00},  // '*'
    {0x08, 0x08, 0x08, 0x08, 0x08},  // '-'
    {0x00, 0x60, 0x60, 0x00, 0x00},  // '.'
    {0x20, 0x10, 0x08, 0x04, 0x02},  // '/'
    {0x3E, 0x51, 0x49, 0x45, 0x3E},  // '0'
    {0x00, 0x42, 0x7F, 0x40, 0x00},  // '1'
    {0x42, 0x61, 0x51, 0x49, 0x46},  // '2'
    {0x21, 0x41, 0x45, 0x4B, 0x31},  // '3'
    {0x18, 0x14, 0x12, 0x7F, 0x10},  // '4'
    {0x27, 0x45, 0x45, 0x45, 0x39},  // '5'
    {0x3C, 0x4A, 0x49, 0x49, 0x30},  // '6'
    {0x01, 0x71, 0x09, 0x05, 0x03},  // '7'
    {0x36, 0x49, 0x49, 0x49, 0x36},  // '8'
    {0x06, 0x49, 0x49, 0x29, 0x1E},  // '9'
    {0x3E, 0x41, 0x41, 0x41, 0x22},  // 'C'
    {0x7F, 0x02, 0x0C, 0x02, 0x7F},  // 'M'
    {0x7F, 0x04, 0x08, 0x10, 0x7F},  // 'N'
    {0x3E, 0x41, 0x41, 0x41, 0x3E},  // 'O'
    {0x7F, 0x09, 0x09, 0x09, 0x06},  // 'P'
    {0x1F, 0x20, 0x40, 0x20, 0x1F},  // 'V'
    {0x08, 0x54, 0x54, 0x54, 0x3C},  // 'g'
    {0x7C, 0x04, 0x18, 0x04, 0x78},  // 'm'
    {0x7C, 0x14, 0x14, 0x14, 0x08},  // 'p'
    {0x3C, 0x40, 0x40, 0x20, 0x7C},  // 'u'
    {0x44, 0x28, 0x10, 0x28, 0x44},  // 'x'
};

struct Screen {
    i2c_master_dev_handle_t device = nullptr;
    bool sh1106 = true;
    int64_t next = 0;
    uint8_t buffer[PAGES][WIDTH];
};
Screen* screen = nullptr;  // one display

bool commands(const uint8_t* list, size_t length) {
    uint8_t data[32] = {0x00};  // control byte: commands follow
    if (length > sizeof(data) - 1) return false;
    std::memcpy(data + 1, list, length);
    return i2c_master_transmit(screen->device, data, length + 1, 100) == ESP_OK;
}

void glyph(int x, int y, char c, int scale) {
    const char* at = std::strchr(FONT_CHARS, c);
    if (at == nullptr || c == 0) return;
    const uint8_t* g = FONT[at - FONT_CHARS];
    for (int col = 0; col < 5; ++col) {
        for (int row = 0; row < 7; ++row) {
            if (!(g[col] & (1 << row))) continue;
            for (int dx = 0; dx < scale; ++dx) {
                for (int dy = 0; dy < scale; ++dy) {
                    const int px = x + col * scale + dx, py = y + row * scale + dy;
                    if (px >= 0 && px < WIDTH && py >= 0 && py < PAGES * 8) {
                        screen->buffer[py / 8][px] |= static_cast<uint8_t>(1 << (py % 8));
                    }
                }
            }
        }
    }
}

// Text from x; returns the x after it
int text(int x, int y, const char* s, int scale) {
    for (; *s; ++s, x += 6 * scale) glyph(x, y, *s, scale);
    return x;
}

// The first connection of a kind and its value on a channel, or -1
long first(io::Matter kind, unsigned channel) {
    for (int i = 0; i < io::SLOTS; ++i) {
        if (io::matter_of(i) == static_cast<int>(kind)) return static_cast<long>(io::measurement(i, channel));
    }
    return -1;
}

void number(char* out, size_t size, long value) {
    if (value < 0) std::snprintf(out, size, "-");
    else std::snprintf(out, size, "%ld", value);
}

void draw() {
    std::memset(screen->buffer, 0, sizeof(screen->buffer));
    char v[16];
    // CO2
    text(0, 4, "CO2", 1);
    number(v, sizeof(v), first(io::Matter::air_quality, 0));
    text(text(28, 0, v, 2) + 4, 7, "ppm", 1);
    // PM2.5
    text(0, 20, "PM2.5", 1);
    number(v, sizeof(v), first(io::Matter::particulate, 0));
    text(text(34, 16, v, 2) + 4, 23, "ug/m3", 1);
    // Temperature and humidity
    bool climate = false;
    for (int i = 0; i < io::SLOTS && !climate; ++i) {
        int16_t c = 0;
        uint16_t p = 0;
        if (!io::climate(i, c, p)) continue;
        climate = true;
        std::snprintf(v, sizeof(v), "%d.%d*C", c / 100, (c < 0 ? -c : c) % 100 / 10);
        const int x = text(0, 32, v, 2);
        if (p <= 10000) {
            std::snprintf(v, sizeof(v), "%u%%", (p + 50) / 100);
            text(x + 8, 32, v, 2);
        }
    }
    if (!climate) text(0, 32, "-*C", 2);
    // VOC and NOx index (0: still learning)
    text(0, 52, "VOC", 1);
    const long voc = first(io::Matter::voc, 0), nox = first(io::Matter::voc, 1);
    number(v, sizeof(v), voc > 0 ? voc : -1);
    const int x = text(22, 48, v, 2);
    text(x + 6, 52, "NOx", 1);
    number(v, sizeof(v), nox > 0 ? nox : -1);
    text(x + 26, 48, v, 2);
}

void send() {
    uint8_t data[WIDTH + 1];
    data[0] = 0x40;  // control byte: display data follows
    const int offset = screen->sh1106 ? 2 : 0;  // the SH1106 has 132 columns, the panel sits at 2-129
    for (int page = 0; page < PAGES; ++page) {
        const uint8_t at[] = {static_cast<uint8_t>(0xB0 | page), static_cast<uint8_t>(offset & 0x0F),
                              static_cast<uint8_t>(0x10 | (offset >> 4))};
        if (!commands(at, sizeof(at))) return;
        std::memcpy(data + 1, screen->buffer[page], WIDTH);
        if (i2c_master_transmit(screen->device, data, sizeof(data), 100) != ESP_OK) return;
    }
}

bool setup_oled(int, const io::Slot& s) {
    if (screen == nullptr) screen = new Screen();
    screen->sh1106 = io::number_of(s) != 1;
    const bool flipped = io::number2_of(s) == 1;
    for (const uint8_t address : {0x3C, 0x3D}) {
        if (i2c_master_probe(measurements::i2c_bus(s.pin, s.pin2), address, 50) != ESP_OK) continue;
        screen->device = measurements::i2c_device(s.pin, s.pin2, address, 400000);
        break;
    }
    if (screen->device == nullptr) {
        ESP_LOGE(TAG, "No display answers on SDA %d / SCL %d", s.pin, s.pin2);
        return false;
    }
    const uint8_t init[] = {
        0xAE,                                     // off while setting up
        0xD5, 0x80,                               // clock
        0xA8, 0x3F,                               // 64 rows
        0xD3, 0x00,                               // no vertical offset
        0x40,                                     // start line 0
        static_cast<uint8_t>(screen->sh1106 ? 0xAD : 0x8D),
        static_cast<uint8_t>(screen->sh1106 ? 0x8B : 0x14),  // charge pump on
        static_cast<uint8_t>(flipped ? 0xA0 : 0xA1),          // columns
        static_cast<uint8_t>(flipped ? 0xC0 : 0xC8),          // rows
        0xDA, 0x12,                               // COM pins
        0x81, 0x80,                               // contrast
        0xD9, 0x22,                               // precharge
        0xDB, 0x35,                               // VCOM level
        0xA4, 0xA6,                               // show RAM, not inverted
    };
    std::memset(screen->buffer, 0, sizeof(screen->buffer));
    if (!commands(init, sizeof(init))) return false;
    send();
    const uint8_t on[] = {0xAF};
    screen->next = esp_timer_get_time() + 2 * SECOND;
    return commands(on, sizeof(on));
}

void poll_oled(int, const io::Slot&, int64_t now) {
    if (screen == nullptr || screen->device == nullptr || now < screen->next) return;
    screen->next = now + 5 * SECOND;
    draw();
    send();
}

}  // namespace

void register_types() {
    io::Driver d = {};
    d.pins = 2;
    d.i2c = true;
    d.type = "oled", d.title = "Display (OLED, SH1106 or SSD1306)", d.matter = io::Matter::hidden;
    d.number_label = "Controller (0 SH1106, 1 SSD1306)", d.number2_label = "Upside down (1)";
    d.setup = setup_oled, d.poll = poll_oled;
    io::register_driver(d);
}

}  // namespace display
