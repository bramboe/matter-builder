#pragma once

// What the serial air quality sensors send, without any ESP-IDF: the
// drivers in air_sensors.cpp use it, test/host/test_air_parse.cpp tests it.

#include <cstddef>
#include <cstdint>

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

// The S8's answer (FE 04 02 <hi> <lo> <crc lo> <crc hi>): CO2 in ppm, or -1
inline int s8_ppm(const uint8_t* answer, int length) {
    if (length != 7 || answer[0] != 0xFE || answer[1] != 0x04 || answer[2] != 2) return -1;
    if (modbus_crc(answer, 5) != (answer[5] | (answer[6] << 8))) return -1;
    return (answer[3] << 8) | answer[4];
}

// PMS5003 / PMS7003 frames, fed byte by byte: 0x42 0x4D, length 28, thirteen
// 16-bit values, a 16-bit sum of the 30 bytes before it. Values 4 and 5
// (bytes 12-15) are PM2.5 and PM10 under atmospheric conditions.
struct PmsReader {
    uint8_t frame[32] = {};
    uint8_t have = 0;
    uint16_t pm25 = 0, pm10 = 0;  // of the last good frame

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

// From PM2.5 in µg/m³ (the European Air Quality Index bands)
inline uint8_t pm25_level(long ugm3) {
    if (ugm3 < 0) return 0;
    static const long upper[] = {10, 20, 25, 50, 75};
    for (int i = 0; i < 5; ++i) {
        if (ugm3 <= upper[i]) return static_cast<uint8_t>(i + 1);
    }
    return 6;
}

}  // namespace air_parse
