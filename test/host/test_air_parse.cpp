#include <cstring>
// The SenseAir S8 and PMS5003 parsing of the generic firmware (air_parse.h)
#include <cassert>
#include <cstdio>
#include <vector>

#include "air_parse.h"

using air_parse::PmsReader;

static std::vector<uint8_t> pms_frame(uint16_t pm25, uint16_t pm10) {
    std::vector<uint8_t> f(32, 0);
    f[0] = 0x42, f[1] = 0x4D, f[2] = 0, f[3] = 28;
    f[4] = 0, f[5] = 9;                // PM1.0 CF=1, not used
    f[6] = 0, f[7] = 11;               // PM2.5 CF=1
    f[10] = 0, f[11] = 7;              // PM1.0 atmospheric
    f[12] = pm25 >> 8, f[13] = pm25 & 0xFF;
    f[14] = pm10 >> 8, f[15] = pm10 & 0xFF;
    f[16] = 0x04, f[17] = 0xD2;        // 1234 particles of 0.3 µm and up per 0.1 L
    uint16_t sum = 0;
    for (int i = 0; i < 30; ++i) sum += f[i];
    f[30] = sum >> 8, f[31] = sum & 0xFF;
    return f;
}

static void test_s8_requests() {
    uint8_t f[8];
    air_parse::s8_request(0x06, 0x0000, 0x0000, f);  // clear the acknowledgement register
    const uint8_t clear[] = {0xFE, 0x06, 0x00, 0x00, 0x00, 0x00, 0x9D, 0xC5};
    assert(std::memcmp(f, clear, 8) == 0);
    air_parse::s8_request(0x06, 0x0001, 0x7C06, f);  // background calibration
    const uint8_t calibrate[] = {0xFE, 0x06, 0x00, 0x01, 0x7C, 0x06, 0x6C, 0xC7};
    assert(std::memcmp(f, calibrate, 8) == 0);
    air_parse::s8_request(0x03, 0x001F, 1, f);  // read the ABC period
    const uint8_t abc[] = {0xFE, 0x03, 0x00, 0x1F, 0x00, 0x01, 0xA1, 0xC3};
    assert(std::memcmp(f, abc, 8) == 0);
    uint8_t answer[7] = {0xFE, 0x03, 0x02, 0x00, 0xB4, 0, 0};  // 180 h
    const uint16_t crc = air_parse::modbus_crc(answer, 5);
    answer[5] = crc & 0xFF, answer[6] = crc >> 8;
    assert(air_parse::s8_register(answer, 7) == 180);
    answer[6] ^= 1;
    assert(air_parse::s8_register(answer, 7) == -1);
}

int main() {
    test_s8_requests();
    // The request's CRC is what the S8 manual prints (D5 C5)
    const uint16_t crc = air_parse::modbus_crc(air_parse::S8_READ_CO2, 6);
    assert(air_parse::S8_READ_CO2[6] == (crc & 0xFF) && air_parse::S8_READ_CO2[7] == (crc >> 8));

    // An answer of 0x01C3 = 451 ppm, with its CRC
    uint8_t answer[7] = {0xFE, 0x04, 0x02, 0x01, 0xC3, 0, 0};
    const uint16_t a = air_parse::modbus_crc(answer, 5);
    answer[5] = a & 0xFF, answer[6] = a >> 8;
    assert(air_parse::s8_ppm(answer, 7) == 451);
    assert(air_parse::s8_ppm(answer, 6) == -1);      // short
    answer[4] ^= 1;
    assert(air_parse::s8_ppm(answer, 7) == -1);      // corrupted
    answer[4] ^= 1;
    answer[1] = 0x84;
    assert(air_parse::s8_ppm(answer, 7) == -1);      // a Modbus error

    // A good frame, with noise before it and between two frames
    PmsReader r;
    int good = 0;
    std::vector<uint8_t> bytes = {0x00, 0x42};  // noise, a lone start byte
    for (uint8_t b : pms_frame(12, 25)) bytes.push_back(b);
    for (uint8_t b : {0x13, 0x42, 0x4D, 0x00, 0x1C}) bytes.push_back(b);  // a cut-off frame
    for (uint8_t b : pms_frame(300, 410)) bytes.push_back(b);
    for (uint8_t b : bytes) {
        if (r.feed(b)) {
            ++good;
            if (good == 1) assert(r.pm1 == 7 && r.pm25 == 12 && r.pm10 == 25 && r.pm25_cf1 == 11 && r.count03 == 1234);
        }
    }
    // The cut-off frame swallows the start of the next one: only the first counts
    assert(good == 1);

    // Two clean frames back to back, one with a wrong sum in between
    PmsReader r2;
    good = 0;
    auto bad = pms_frame(5, 5);
    bad[31] ^= 0xFF;
    std::vector<uint8_t> clean;
    for (auto f : {pms_frame(7, 8), bad, pms_frame(300, 410)}) clean.insert(clean.end(), f.begin(), f.end());
    for (uint8_t b : clean) good += r2.feed(b);
    assert(good == 2 && r2.pm25 == 300 && r2.pm10 == 410);

    // Air quality levels (Matter's AirQualityEnum)
    assert(air_parse::co2_level(-1) == 0 && air_parse::co2_level(450) == 1 && air_parse::co2_level(800) == 1);
    assert(air_parse::co2_level(801) == 2 && air_parse::co2_level(1200) == 3 && air_parse::co2_level(1800) == 4);
    assert(air_parse::co2_level(3000) == 5 && air_parse::co2_level(6000) == 6);
    // the EEA's revised bands (2024): 5, 15, 50, 90, 140
    assert(air_parse::pm25_level(-1) == 0 && air_parse::pm25_level(5) == 1 && air_parse::pm25_level(6) == 2);
    assert(air_parse::pm25_level(15) == 2 && air_parse::pm25_level(16) == 3 && air_parse::pm25_level(50) == 3);
    assert(air_parse::pm25_level(90) == 4 && air_parse::pm25_level(140) == 5 && air_parse::pm25_level(141) == 6);
    // the US AQI of PM2.5 (EPA 2024 breakpoints)
    assert(air_parse::us_aqi_pm25(-1) == -1 && air_parse::us_aqi_pm25(0) == 0 && air_parse::us_aqi_pm25(9) == 50);
    assert(air_parse::us_aqi_pm25(10) == 51 && air_parse::us_aqi_pm25(35) == 100 && air_parse::us_aqi_pm25(55) == 150);
    assert(air_parse::us_aqi_pm25(125) == 200 && air_parse::us_aqi_pm25(225) == 300 && air_parse::us_aqi_pm25(400) == 500);
    // the EPA's 2021 correction: its pieces, and where they meet
    assert(air_parse::pm25_epa2021(20, 50) == 12 && air_parse::pm25_epa2021(100, 50) == 80);
    assert(air_parse::pm25_epa2021(300, 50) == 290 && air_parse::pm25_epa2021(0, 90) == 0);
    for (double edge : {30.0, 50.0, 210.0, 260.0}) {
        const long below = air_parse::pm25_epa2021(edge - 0.001, 40), at = air_parse::pm25_epa2021(edge, 40);
        assert(below - at <= 1 && at - below <= 1);
    }

    // Sensirion: the datasheet's example, CRC of 0xBEEF is 0x92
    assert(air_parse::sensirion_crc(0xBE, 0xEF) == 0x92);
    // SGP41 defaults: 50 %RH is 0x8000 (CRC 0xA2), 25 °C is 0x6666 (CRC 0x93)
    uint8_t cmd[8];
    air_parse::sgp41_command(0x2619, 5000, 2500, cmd);
    assert(cmd[0] == 0x26 && cmd[1] == 0x19);
    assert(((cmd[2] << 8) | cmd[3]) == 0x7FFF || ((cmd[2] << 8) | cmd[3]) == 0x8000);
    assert(cmd[4] == air_parse::sensirion_crc(cmd[2], cmd[3]));
    assert(((cmd[5] << 8) | cmd[6]) == 0x6666 && cmd[7] == 0x93);
    uint8_t words[6] = {0xBE, 0xEF, 0x92, 0x12, 0x34, 0};
    words[5] = air_parse::sensirion_crc(0x12, 0x34);
    uint16_t out[2];
    assert(air_parse::sensirion_words(words, 2, out) && out[0] == 0xBEEF && out[1] == 0x1234);
    words[2] ^= 1;
    assert(!air_parse::sensirion_words(words, 2, out));
    // VOC and NOx levels
    assert(air_parse::voc_level(0) == 0 && air_parse::voc_level(100) == 1 && air_parse::voc_level(180) == 3);
    assert(air_parse::voc_level(500) == 6 && air_parse::nox_level(1) == 1 && air_parse::nox_level(60) == 3);

    std::puts("air parse: ok");
    return 0;
}
