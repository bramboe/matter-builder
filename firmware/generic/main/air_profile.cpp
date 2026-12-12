#include "air_profile.h"
#include <cstdlib>
#include <ctime>
#include <mutex>
#include "io.h"
#include "nvs.h"

namespace air_profile {
namespace {
Settings current;
std::mutex mutex;
bool matches() {
    return io::slot(0).type == io::type_named("senseair_s8") && io::slot(1).type == io::type_named("pms5003") &&
           io::slot(2).type == io::Type::sht4x && io::slot(3).type == io::type_named("led_strip") &&
           io::slot(4).type == io::type_named("hw_watchdog") && io::slot(4).pin == 2 &&
           io::slot(0).pin == 1 && io::slot(0).pin2 == 0 && io::slot(1).pin == 21 && io::slot(1).pin2 == 20 &&
           io::slot(2).pin == 7 && io::slot(2).pin2 == 6 && io::slot(3).pin == 10;
}
}
Settings get() {
    std::lock_guard<std::mutex> guard(mutex);
    return current;
}
bool night(Settings settings) {
    if (settings.start == settings.end) return false;
    const time_t now = time(nullptr);
    struct tm local = {};
    return now >= 1704067200 && localtime_r(&now, &local) && settings.dark(local.tm_hour);
}
void load() {
    nvs_handle_t handle;
    if (!matches() || nvs_open("io", NVS_READONLY, &handle) != ESP_OK) return;
    Settings saved;
    size_t size = sizeof(saved);
    if (nvs_get_blob(handle, "air_v1", &saved, &size) == ESP_OK && size == sizeof(saved) && saved.valid()) {
        std::lock_guard<std::mutex> guard(mutex);
        current = saved;
    }
    nvs_close(handle);
}
std::string command(const std::vector<std::string>& args) {
    if (!matches()) return "profile unavailable\n";
    std::lock_guard<std::mutex> guard(mutex);
    Settings s = current;
    int16_t* fields[] = {&s.temperature, &s.humidity, &s.start, &s.end, &s.indicator, &s.threshold, &s.brightness};
    if (args.size() == 1) {
        std::string result;
        for (auto field : fields) result += (result.empty() ? "[" : ",") + std::to_string(*field);
        return result + "]\n";
    }
    if (args.size() != 8) return "invalid profile\n";
    for (int i = 0; i < 7; ++i) {
        char* end = nullptr;
        long n = std::strtol(args[i + 1].c_str(), &end, 10);
        if (args[i + 1].empty() || *end || n < -200 || n > 10000) return "invalid number\n";
        *fields[i] = n;
    }
    if (!s.valid()) return "invalid range\n";
    nvs_handle_t handle;
    if (nvs_open("io", NVS_READWRITE, &handle) != ESP_OK) return "storage error\n";
    bool saved = nvs_set_blob(handle, "air_v1", &s, sizeof(s)) == ESP_OK && nvs_commit(handle) == ESP_OK;
    nvs_close(handle);
    if (!saved) return "storage error\n";
    current = s;
    return "ok\n";
}
}  // namespace air_profile
