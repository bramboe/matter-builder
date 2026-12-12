#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace air_profile {
// Persistent v1 format. Offsets in tenths, hours in device local time.
struct Settings {
    int16_t temperature = 0, humidity = 0, start = 0, end = 0;
    int16_t indicator = 0, threshold = 1000, brightness = 30;
    bool valid() const {
        return temperature >= -100 && temperature <= 100 && humidity >= -200 && humidity <= 200 &&
               start >= 0 && start <= 23 && end >= 0 && end <= 23 && indicator >= 0 && indicator <= 2 &&
               threshold >= 1 && threshold <= 10000 && brightness >= 1 && brightness <= 100;
    }
    bool dark(int hour) const {
        return start < end ? hour >= start && hour < end : start > end && (hour >= start || hour < end);
    }
};
Settings get();
bool night(Settings settings);
void load();
std::string command(const std::vector<std::string>& args);
}  // namespace air_profile
