#pragma once

// What the serial air quality sensors send, without any ESP-IDF: the
// drivers in air_sensors.cpp use it, test/host/test_air_parse.cpp tests it.

#include <cstddef>
#include <cstdint>
#include <initializer_list>

namespace air_parse {

// Modbus RTU CRC-16 (polynomial 0xA001, start 0xFFFF), sent low byte first
inline uint16_t modbus_crc(const uint8_t* data, size_t length) {
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < length; ++i) {
        crc ^= data[i];
        for (int bit = 0; bit < 8; ++bit) crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
    }
    return crc;
}

// SenseAir S8: read input register 3 (CO2) from the "any address" 0xFE
constexpr uint8_t S8_READ_CO2[] = {0xFE, 0x04, 0x00, 0x03, 0x00, 0x01, 0xD5, 0xC5};

// A Modbus request to the S8 (address 0xFE): 0x03 reads holding register
// `reg` (value: how many), 0x06 writes `value` to it; 8 bytes into out
inline void s8_request(uint8_t function, uint16_t reg, uint16_t value, uint8_t out[8]) {
    out[0] = 0xFE, out[1] = function, out[2] = reg >> 8, out[3] = reg & 0xFF;
    out[4] = value >> 8, out[5] = value & 0xFF;
    const uint16_t crc = modbus_crc(out, 6);
    out[6] = crc & 0xFF, out[7] = crc >> 8;
}

// The answer to reading one holding register (FE 03 02 <hi> <lo> <crc>), or -1
inline int s8_register(const uint8_t* answer, int length) {
    if (length != 7 || answer[0] != 0xFE || answer[1] != 0x03 || answer[2] != 2) return -1;
    if (modbus_crc(answer, 5) != (answer[5] | (answer[6] << 8))) return -1;
    return (answer[3] << 8) | answer[4];
}

// The S8's answer (FE 04 02 <hi> <lo> <crc lo> <crc hi>): CO2 in ppm, or -1
inline int s8_ppm(const uint8_t* answer, int length) {
    if (length != 7 || answer[0] != 0xFE || answer[1] != 0x04 || answer[2] != 2) return -1;
    if (modbus_crc(answer, 5) != (answer[5] | (answer[6] << 8))) return -1;
    return (answer[3] << 8) | answer[4];
}

// PMS5003 / PMS7003 frames, fed byte by byte: 0x42 0x4D, length 28, thirteen
// 16-bit values, a 16-bit sum of the 30 bytes before it. Values 4 and 5
// (bytes 10-15) are PM1.0, PM2.5 and PM10 under atmospheric conditions;
// value 2 (bytes 6-7) is PM2.5 at "CF=1", what the EPA correction is made for.
struct PmsReader {
    uint8_t frame[32] = {};
    uint8_t have = 0;
    uint16_t pm1 = 0, pm25 = 0, pm10 = 0;  // of the last good frame
    uint16_t pm25_cf1 = 0;
    uint16_t count03 = 0;  // particles of 0.3 µm and up per 0.1 litre (value 7, bytes 16-17)

    // true when this byte completed a good frame (pm25 and pm10 are new)
    bool feed(uint8_t b) {
        // The start (0x42 0x4D) and the length (0, 28) before taking the rest
        if ((have == 0 && b != 0x42) || (have == 1 && b != 0x4D) || (have == 2 && b != 0) ||
            (have == 3 && b != 28)) {
            have = b == 0x42 ? 1 : 0;
            if (have) frame[0] = b;
            return false;
        }
        frame[have++] = b;
        if (have < sizeof(frame)) return false;
        have = 0;
        uint16_t sum = 0;
        for (int i = 0; i < 30; ++i) sum += frame[i];
        if (sum != ((frame[30] << 8) | frame[31])) return false;
        pm25_cf1 = (frame[6] << 8) | frame[7];
        count03 = (frame[16] << 8) | frame[17];
        pm1 = (frame[10] << 8) | frame[11];
        pm25 = (frame[12] << 8) | frame[13];
        pm10 = (frame[14] << 8) | frame[15];
        return true;
    }
};

// Air quality levels as Matter's AirQualityEnum: 0 unknown, 1 good, 2 fair,
// 3 moderate, 4 poor, 5 very poor, 6 extremely poor

// From CO2 in ppm (indoor bands: outdoor air is about 420 ppm)
inline uint8_t co2_level(long ppm) {
    if (ppm < 0) return 0;
    static const long upper[] = {800, 1000, 1500, 2000, 5000};
    for (int i = 0; i < 5; ++i) {
        if (ppm <= upper[i]) return static_cast<uint8_t>(i + 1);
    }
    return 6;
}

// PM2.5 in µg/m³ from a Plantower sensor's CF=1 PM2.5 and the relative
// humidity in %: the US EPA's 2021 correction (Barkjohn et al., extended for
// smoke above 50 µg/m³), made for these sensors, which read high in damp air
inline long pm25_epa2021(float pa, float rh) {
    float pm;
    if (pa < 30) {
        pm = 0.524f * pa - 0.0862f * rh + 5.75f;
    } else if (pa < 50) {
        const float w = pa / 20 - 1.5f;
        pm = (0.786f * w + 0.524f * (1 - w)) * pa - 0.0862f * rh + 5.75f;
    } else if (pa < 210) {
        pm = 0.786f * pa - 0.0862f * rh + 5.75f;
    } else if (pa < 260) {
        const float w = pa / 50 - 4.2f;
        pm = (0.69f * w + 0.786f * (1 - w)) * pa - 0.0862f * rh * (1 - w) + 2.966f * w + 5.75f * (1 - w) +
             8.84e-4f * pa * pa * w;
    } else {
        pm = 2.966f + 0.69f * pa + 8.84e-4f * pa * pa;
    }
    return pm <= 0 ? 0 : static_cast<long>(pm + 0.5f);
}

// The US AQI (0-500) of PM2.5 in µg/m³, with the EPA's 2024 breakpoints
// (good up to 9.0); -1 for no value
inline long us_aqi_pm25(long ugm3) {
    if (ugm3 < 0) return -1;
    static const long c[] = {0, 9, 35, 55, 125, 225, 325};  // whole µg/m³ edges
    static const long a[] = {0, 50, 100, 150, 200, 300, 500};
    if (ugm3 >= 325) return 500;
    int k = 0;
    while (ugm3 > c[k + 1]) ++k;
    const long lo = k == 0 ? 0 : c[k] + 1, alo = k == 0 ? 0 : a[k] + 1;
    return alo + ((a[k + 1] - alo) * (ugm3 - lo) + (c[k + 1] - lo) / 2) / (c[k + 1] - lo);
}

// From PM2.5 in µg/m³: the European Air Quality Index bands as the EEA
// revised them in 2024 after the WHO's 2021 guidelines (hourly values)
inline uint8_t pm25_level(long ugm3) {
    if (ugm3 < 0) return 0;
    static const long upper[] = {5, 15, 50, 90, 140};
    for (int i = 0; i < 5; ++i) {
        if (ugm3 <= upper[i]) return static_cast<uint8_t>(i + 1);
    }
    return 6;
}

// From a VOC index (Sensirion's, 1-500: 100 is the average of the last
// days, higher is worse); 0 while the algorithm is still learning
inline uint8_t voc_level(long index) {
    if (index <= 0) return 0;
    static const long upper[] = {100, 150, 200, 300, 400};
    for (int i = 0; i < 5; ++i) {
        if (index <= upper[i]) return static_cast<uint8_t>(i + 1);
    }
    return 6;
}

// From a NOx index (1-500: 1 is clean air, events push it up); 0 while learning
inline uint8_t nox_level(long index) {
    if (index <= 0) return 0;
    static const long upper[] = {20, 50, 100, 200, 300};
    for (int i = 0; i < 5; ++i) {
        if (index <= upper[i]) return static_cast<uint8_t>(i + 1);
    }
    return 6;
}

// Sensirion's CRC-8 over one 16-bit word (polynomial 0x31, start 0xFF)
inline uint8_t sensirion_crc(uint8_t hi, uint8_t lo) {
    uint8_t crc = 0xFF;
    for (uint8_t byte : {hi, lo}) {
        crc ^= byte;
        for (int bit = 0; bit < 8; ++bit) crc = (crc & 0x80) ? static_cast<uint8_t>((crc << 1) ^ 0x31) : static_cast<uint8_t>(crc << 1);
    }
    return crc;
}

// An SGP41 command with its two compensation words (relative humidity and
// temperature in the sensor's ticks), each followed by its CRC: 8 bytes
inline void sgp41_command(uint16_t command, long centi_percent, long centi_celsius, uint8_t* out) {
    if (centi_percent < 0) centi_percent = 0;
    if (centi_percent > 10000) centi_percent = 10000;
    if (centi_celsius < -4500) centi_celsius = -4500;
    if (centi_celsius > 13000) centi_celsius = 13000;
    const uint16_t rh = static_cast<uint16_t>(centi_percent * 65535 / 10000);
    const uint16_t t = static_cast<uint16_t>((centi_celsius + 4500) * 65535 / 17500);
    out[0] = command >> 8, out[1] = command & 0xFF;
    out[2] = rh >> 8, out[3] = rh & 0xFF, out[4] = sensirion_crc(out[2], out[3]);
    out[5] = t >> 8, out[6] = t & 0xFF, out[7] = sensirion_crc(out[5], out[6]);
}

// Words read from a Sensirion sensor (each 2 bytes and a CRC): false on a bad CRC
inline bool sensirion_words(const uint8_t* data, int words, uint16_t* out) {
    for (int i = 0; i < words; ++i) {
        const uint8_t* w = data + 3 * i;
        if (sensirion_crc(w[0], w[1]) != w[2]) return false;
        out[i] = static_cast<uint16_t>((w[0] << 8) | w[1]);
    }
    return true;
}

}  // namespace air_parse
