#pragma once

#include <string>
#include <vector>

// SenseAir S8 (CO2) and PMS5003 (particulate matter) over UART, and an
// external watchdog pulse (air_sensors.cpp)
namespace air_sensors {

void register_types();

// The co2 command: calibrate the first SenseAir S8, or read or set its ABC period
std::string command(const std::vector<std::string>& args);

// Particles of 0.3 µm and up per 0.1 litre from the first PMS5003 (its last
// 30 s average), -1 when there is none: for the display, not in Matter
long pm03_count();

}  // namespace air_sensors
