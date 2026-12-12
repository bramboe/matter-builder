#include "air_profile.h"
// An OLED display on I2C (SH1106 or SSD1306, 128 x 64) that shows the
// readings of the other connections (registered like a component's):
//
//   oled    pin SDA, pin2 SCL (shared with the sensors on the same pins).
//           Setting 1: the controller, 0 SH1106 (the AirGradient ONE),
//           1 SSD1306. Setting 2: bit 0 turns the picture upside down; bits
//           1-9 and 11-13 choose what it shows (none: CO2, PM2.5, climate,
//           VOC, NOx): 1 clock, 2 date, 3 CO2, 12 PM0.3 count, 11 PM1.0,
//           4 PM2.5, 13 the US AQI of PM2.5, 5 PM10, 6 temperature,
//           7 humidity, 8 VOC index, 9 NOx index (in that order on the
//           screen). Bit 10: the temperature in °F.
//
// Each value comes from the first connection that has it ("-" while missing).
// Fewer lines get a bigger font; more than four turn pages every 5 s.
// Temperature and humidity, and VOC and NOx, share a line when both show.
// A dimmable light in Matter: on/off and the brightness (contrast).

#include "display.h"

#include <cstdio>
#include <cstring>
#include <ctime>

#include "driver/i2c_master.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "air_parse.h"
#include "air_sensors.h"
#include "io.h"
#include "measurements.h"

namespace display {
namespace {

const char* TAG = "display";
constexpr int64_t SECOND = 1000000;
constexpr int WIDTH = 128, PAGES = 8;

// A 5 x 7 font with only the characters the display shows ('*' is the degree
// sign); each glyph is five columns, bit 0 at the top
const char FONT_CHARS[] = " %*-./0123456789:CFMNOPVgmpuxAQIL";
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
    {0x00, 0x36, 0x36, 0x00, 0x00},  // ':'
    {0x3E, 0x41, 0x41, 0x41, 0x22},  // 'C'
    {0x7F, 0x09, 0x09, 0x09, 0x01},  // 'F'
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
    {0x7E, 0x11, 0x11, 0x11, 0x7E},  // 'A'
    {0x3E, 0x41, 0x51, 0x21, 0x5E},  // 'Q'
    {0x00, 0x41, 0x7F, 0x41, 0x00},  // 'I'
    {0x7F, 0x40, 0x40, 0x40, 0x40},  // 'L'
};

struct Screen {
    i2c_master_dev_handle_t device = nullptr;
    bool sh1106 = true;
    int64_t next = 0;
    uint16_t shows = 0;  // setting 2
    unsigned page = 0;   // the page shown, when there are more
    bool night = false;
    bool off = true;  // until Matter (or the power-on setting) switches it on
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

enum Item { CLOCK = 1, DATE, CO2, PM25, PM10, TEMPERATURE, HUMIDITY, VOC, NOX, FAHRENHEIT, PM1, PM03, AQI, ITEMS };
const uint8_t ORDER[] = {CLOCK, DATE, CO2, PM03, PM1, PM25, AQI, PM10, TEMPERATURE, HUMIDITY, VOC, NOX};
constexpr uint16_t DEFAULT_SHOWS = 1 << CO2 | 1 << PM25 | 1 << TEMPERATURE | 1 << HUMIDITY | 1 << VOC | 1 << NOX;

// An item's small label, value and small unit
void item(int which, char* value, size_t size, const char*& label, const char*& unit) {
    label = unit = "";
    long n = -1;
    switch (which) {
        case CLOCK:
        case DATE: {
            const time_t now = time(nullptr);
            struct tm t;
            localtime_r(&now, &t);
            if (now < 1704067200) std::snprintf(value, size, which == CLOCK ? "--:--" : "-");  // never set
            else if (which == CLOCK) std::snprintf(value, size, "%02d:%02d", t.tm_hour, t.tm_min);
            else std::snprintf(value, size, "%d-%02d-%d", t.tm_mday, t.tm_mon + 1, t.tm_year + 1900);
            return;
        }
        case TEMPERATURE:
        case HUMIDITY:
            for (int i = 0; i < io::SLOTS; ++i) {
                int16_t c = 0;
                uint16_t p = 0;
                if (!io::climate(i, c, p)) continue;
                if (which == HUMIDITY) {
                    if (p > 10000) break;
                    std::snprintf(value, size, "%u%%", (p + 50) / 100);
                } else {
                    const bool f = screen->shows & (1 << FAHRENHEIT);
                    const int t = f ? c * 9 / 5 + 3200 : c, a = t < 0 ? -t : t;
                    std::snprintf(value, size, "%s%d.%d*%c", t < 0 ? "-" : "", a / 100, a % 100 / 10, f ? 'F' : 'C');
                }
                return;
            }
            std::snprintf(value, size, which == HUMIDITY ? "-%%" : "-*");
            return;
        case CO2: label = "CO2", unit = "ppm", n = first(io::Matter::air_quality, 0); break;
        case PM25: label = "PM2.5", unit = "ug/m3", n = first(io::Matter::particulate, 0); break;
        case PM10: label = "PM10", unit = "ug/m3", n = first(io::Matter::particulate, 1); break;
        case PM1: label = "PM1", unit = "ug/m3", n = first(io::Matter::particulate, 2); break;
        case PM03: label = "PM0.3", unit = "/0.1L", n = air_sensors::pm03_count(); break;
        case AQI: label = "AQI", unit = "PM2.5", n = air_parse::us_aqi_pm25(first(io::Matter::particulate, 0)); break;
        case VOC: label = "VOC", n = first(io::Matter::voc, 0); if (n == 0) n = -1; break;  // 0: still learning
        case NOX: label = "NOx", n = first(io::Matter::voc, 1); if (n == 0) n = -1; break;
    }
    number(value, size, n);
}

// One line: one item, or two that pair up; height h from y
void line(int a, int b, int y, int h, int scale) {
    char va[40], vb[40] = "";
    const char *la, *ua, *lb = "", *ub = "";
    item(a, va, sizeof(va), la, ua);
    if (b) item(b, vb, sizeof(vb), lb, ub);
    auto width = [](const char* l, const char* v, const char* u, int sc) {
        return (*l ? 6 * static_cast<int>(std::strlen(l)) + 4 : 0) + 6 * sc * static_cast<int>(std::strlen(v)) +
               (*u ? 6 * static_cast<int>(std::strlen(u)) + 2 : 0);
    };
    while (scale > 1 && width(la, va, ua, scale) + (b ? 8 + width(lb, vb, ub, scale) : 0) > WIDTH) --scale;
    const int top = y + (h - 7 * scale) / 2, small = top + 7 * scale - 7;
    int x = 0;
    for (int k = 0; k < (b ? 2 : 1); ++k) {
        const char *l = k ? lb : la, *v = k ? vb : va, *u = k ? ub : ua;
        if (k) x += 8;
        if (*l) x = text(x, small, l, 1) + 4;
        x = text(x, top, v, scale);
        if (*u) x = text(x + 2, small, u, 1);
    }
}

void draw() {
    std::memset(screen->buffer, 0, sizeof(screen->buffer));
    constexpr uint16_t ANY = 0xFFFF & ~(1 << 0 | 1 << FAHRENHEIT);  // the bits that choose items
    const uint16_t shows = (screen->shows & ANY) ? screen->shows : DEFAULT_SHOWS;
    int lines[ITEMS][2], count = 0;
    for (size_t k = 0; k < sizeof(ORDER); ++k) {
        const int i = ORDER[k];
        if (!(shows & (1 << i))) continue;
        const bool pair = (i == TEMPERATURE || i == VOC) && (shows & (1 << (i + 1)));
        lines[count][0] = i, lines[count][1] = pair ? i + 1 : 0;
        ++count;
        if (pair) ++k;  // HUMIDITY and NOX follow their pair in ORDER
    }
    const int pages = (count + 3) / 4;
    const int page = static_cast<int>(screen->page++ % pages), from = page * 4;
    const int n = count - from < 4 ? count - from : 4;
    const int h = 64 / n, scale = n == 1 ? 4 : n == 2 ? 3 : 2;
    for (int k = 0; k < n; ++k) line(lines[from + k][0], lines[from + k][1], k * h, h, scale);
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
    screen->shows = io::number2_of(s);
    const bool flipped = io::number2_of(s) & 1;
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
    screen->off = true;  // dark until switched on: power=on in the connection lights it at start
    return true;
}

// Matter switches the screen and sets its brightness (the contrast)
void output_oled(int, const io::Slot&, bool on, uint8_t level) {
    if (screen == nullptr || screen->device == nullptr) return;
    screen->off = !on;
    screen->night = air_profile::night(air_profile::get());
    const uint8_t cmd[] = {0x81, level, static_cast<uint8_t>(on && !screen->night ? 0xAF : 0xAE)};
    commands(cmd, sizeof(cmd));
    if (on) screen->next = 0;  // draw now
}

void poll_oled(int, const io::Slot&, int64_t now) {
    if (screen == nullptr || screen->device == nullptr || screen->off || now < screen->next) return;
    screen->next = now + 5 * SECOND;
    const bool dark = air_profile::night(air_profile::get());
    if (screen->night != dark) {
        const uint8_t cmd = dark ? 0xAE : 0xAF;
        if (!commands(&cmd, 1)) return;
        screen->night = dark;
    }
    if (dark) return;
    draw();
    send();
}

}  // namespace

void register_types() {
    io::Driver d = {};
    d.pins = 2;
    d.i2c = true;
    d.type = "oled", d.title = "Display (OLED, SH1106 or SSD1306)", d.matter = io::Matter::dimmable;
    d.number_label = "Controller (0 SH1106, 1 SSD1306)", d.number2_label = "Upside down (bit 0), what it shows (bits 1-9, 11-13), °F (bit 10)";
    d.setup = setup_oled, d.poll = poll_oled, d.output = output_oled;
    io::register_driver(d);
}

}  // namespace display
