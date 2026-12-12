#include "air_profile.h"
// Matter Builder generic firmware: what is connected (relay, LED, button,
// contact, motion sensor, SHT4x) is set on the settings page, not built in.

#include <cstdlib>
#include <string>
#include <vector>

#include "sdkconfig.h"
#include <platform/CHIPDeviceLayer.h>
#if CONFIG_OPENTHREAD_ENABLED
#include <platform/ESP32/OpenthreadLauncher.h>
#endif
#if CONFIG_ENABLE_CHIPOBLE
#include <platform/internal/BLEManager.h>
#endif

#include "ble_device.h"
#include "boot_guard.h"
#include "commands.h"
#include "config_mode.h"
#include "esp_log.h"
#include "esp_system.h"
#include "http_api.h"
#include "io.h"
#include "measurements.h"
#include "air_sensors.h"
#include "display.h"
#include "extra_types.h"
#include "led_strip.h"
#include "rules.h"
#include "matter_device.h"
#include "matter_info.h"
#include "mb_core.h"
#include "net.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "program_access.h"
#if CONFIG_OPENTHREAD_ENABLED
#include "thread_dataset.h"
#endif

// The settings page (web/index.html, embedded at build time)
extern const char page_start[] asm("_binary_generic_html_gz_start");
extern const char page_end[] asm("_binary_generic_html_gz_end");

// A device generated from a spec (tools/mb_generate.py) has its name,
// factory connections and the spec itself built in
#if __has_include("spec_defaults.h")
#include <cstring>

#include "spec_defaults.h"
extern const char spec_start[] asm("_binary_spec_yaml_start");
extern const char spec_end[] asm("_binary_spec_yaml_end");
#define HAS_SPEC 1
#endif

namespace {

std::string cmd_matter(const std::vector<std::string>& args) {
    if (args.size() == 2 && args[1] == "open") {
        return matter_info::open_commissioning_window();
    }
    // A one-time code for another app, and ending it early
    if (args.size() == 2 && args[1] == "share") {
        return matter_info::share_window();
    }
    if (args.size() == 2 && args[1] == "close") {
        return matter_info::close_window();
    }
    if (args.size() == 2 && args[1] == "fabrics") {
        return matter_info::fabrics_text();
    }
    if (args.size() == 2 && args[1] == "endpoints") {
        return matter_device::endpoints_text();
    }
    if (args.size() == 3 && args[1] == "remove") {
        return matter_info::remove_fabric(static_cast<unsigned>(std::strtoul(args[2].c_str(), nullptr, 10)));
    }
    return matter_info::matter_json();
}

std::string cmd_json(const std::vector<std::string>&) { return io::state_json(); }

// Pairing over Bluetooth: a phone pairs the device directly, without the
// setup network, and gives it the Thread network. Off by default: Bluetooth
// then stays free (and only runs for connections that listen to it), which
// leaves about 30 KB more memory and the whole radio to Thread.
bool ble_pairing_enabled() {
#if CONFIG_ENABLE_CHIPOBLE
    uint8_t value = 0;
    nvs_handle_t nvs;
    if (nvs_open("io", NVS_READONLY, &nvs) == ESP_OK) {
        nvs_get_u8(nvs, "blepair", &value);
        nvs_close(nvs);
    }
    return value != 0;
#else
    return false;
#endif
}

std::string cmd_pairing(const std::vector<std::string>& args) {
    if (args.size() == 3 && args[1] == "ble" && (args[2] == "on" || args[2] == "off")) {
#if CONFIG_ENABLE_CHIPOBLE
        nvs_handle_t nvs;
        if (nvs_open("io", NVS_READWRITE, &nvs) != ESP_OK) return "storing failed\n";
        nvs_set_u8(nvs, "blepair", args[2] == "on" ? 1 : 0);
        nvs_commit(nvs);
        nvs_close(nvs);
        return "ok, after the next restart\n";
#else
        return "this firmware has no pairing over Bluetooth\n";
#endif
    }
    return std::string("pairing over Bluetooth: ") + (ble_pairing_enabled() ? "on" : "off") + "\n";
}

#ifdef HAS_SPEC
void load_spec_factory() {
    io::Slot slots[io::SLOTS] = {};
    for (int i = 0; i < SPEC_CONNECTION_COUNT; ++i) {
        const SpecConnection& c = SPEC_CONNECTIONS[i];
        if (c.slot < 0 || c.slot >= io::SLOTS) continue;
        io::Slot& s = slots[c.slot];
        s.type = io::type_named(c.type);  // built-in or from a component (registered first)
        if (c.code[0]) io::parse_code(c.code, s.data);
        if (c.mac[0]) io::parse_mac(c.mac, s.data);
        if (!c.code[0] && !c.mac[0]) {
            s.data[0] = c.number & 0xFF;
            s.data[1] = (c.number >> 8) & 0xFF;
            s.data[2] = c.number2 & 0xFF;  // a second setting (extra_types.cpp)
            s.data[3] = (c.number2 >> 8) & 0xFF;
        }
        s.pin = static_cast<uint8_t>(c.pin);
        s.pin2 = static_cast<uint8_t>(c.scl);
        s.flags = static_cast<uint8_t>((c.inverted ? io::INVERTED : 0) | ((c.group & 7) << io::GROUP_SHIFT));
        // The options' bytes (io.cpp): power-on, off after, the output it switches
        if (c.power > 0) s.data[4] = static_cast<uint8_t>(c.power);
        if (c.off_after > 0) {
            s.data[5] = c.off_after & 0xFF;
            s.data[6] = (c.off_after >> 8) & 0xFF;
        }
        if (c.controls >= 0) s.data[7] = static_cast<uint8_t>(c.controls + 1);
        std::strncpy(s.name, c.name, sizeof(s.name) - 1);
    }
    io::set_factory(slots, SPEC_NAME);
}
#endif

// The recipe installed with the firmware: the add-on writes it into the new
// board's NVS ("mbprov"/"script", one console line per line, see
// ha-addon/matter_builder/server.py). It runs once, at the first start,
// through the same commands as the page, so the device starts as the recipe
// without Home Assistant. Only lines a recipe sets are run. The script is
// erased before it runs, so a line that crashes cannot repeat; the result
// stays for the add-on ("provision").
constexpr const char* PROVISION_NS = "mbprov";
constexpr size_t PROVISION_MAX = 32 * 1024;

bool provision_line_allowed(const std::string& line) {
    static const char* const allowed[] = {"io set ", "io clear ", "io group ", "name ", "model ", "rule set ", "rule clear ",
                                          "rule enable ", "bledev "};
    for (const char* prefix : allowed) {
        if (line.rfind(prefix, 0) == 0) return true;
    }
    return false;
}

void store_provision_result(const std::string& text) {
    nvs_handle_t nvs;
    if (nvs_open(PROVISION_NS, NVS_READWRITE, &nvs) != ESP_OK) return;
    nvs_set_str(nvs, "result", text.substr(0, 200).c_str());
    nvs_commit(nvs);
    nvs_close(nvs);
}

void run_provisioning() {
    nvs_handle_t nvs;
    if (nvs_open(PROVISION_NS, NVS_READWRITE, &nvs) != ESP_OK) return;
    size_t size = 0;
    if (nvs_get_blob(nvs, "script", nullptr, &size) != ESP_OK || size == 0) {
        nvs_close(nvs);
        return;
    }
    std::string script(size, '\0');
    const bool read = size <= PROVISION_MAX && nvs_get_blob(nvs, "script", script.data(), &size) == ESP_OK;
    nvs_erase_key(nvs, "script");
    nvs_commit(nvs);
    nvs_close(nvs);
    if (!read) {
        store_provision_result("error: the installed recipe could not be read");
        return;
    }
    int done = 0, failed = 0;
    bool connections = false;
    std::string first_error;
    size_t start = 0;
    while (start < script.size()) {
        size_t end = script.find('\n', start);
        if (end == std::string::npos) end = script.size();
        const std::string line = script.substr(start, end - start);
        start = end + 1;
        if (line.empty()) continue;
        const std::string reply = provision_line_allowed(line) ? run_command(line) : "not a recipe line\n";
        if (reply.rfind("ok", 0) == 0) {
            ++done;
            connections = connections || line.rfind("io ", 0) == 0;
        } else {
            ++failed;
            ESP_LOGE("main", "Installed recipe: '%s': %s", line.c_str(), reply.c_str());
            if (first_error.empty()) first_error = line + ": " + reply.substr(0, reply.find('\n'));
        }
    }
    if (connections && !io::keep_draft()) {
        ++failed;
        if (first_error.empty()) first_error = "storing the connections failed";
    }
    ESP_LOGI("main", "Installed recipe: %d lines set, %d failed", done, failed);
    store_provision_result(failed == 0 ? "ok, " + std::to_string(done) + " lines"
                                       : "error: " + std::to_string(failed) + " failed, first " + first_error);
}

// "provision": what became of the recipe installed with the firmware
std::string provision_command(const std::vector<std::string>&) {
    nvs_handle_t nvs;
    char text[208] = {};
    size_t size = sizeof(text);
    if (nvs_open(PROVISION_NS, NVS_READONLY, &nvs) != ESP_OK) return "none\n";
    const bool have = nvs_get_str(nvs, "result", text, &size) == ESP_OK;
    nvs_close(nvs);
    return have ? std::string(text) + "\n" : "none\n";
}

// BOOT menu or six quick power-ons: forget the page password and open the setup access
// point, so the owner can choose a new one with the device in hand
void recovery() {
    http_api::reset_password();
    config_mode::request(15, true);
    esp_restart();
}

}  // namespace

extern "C" void app_main() {
    // Never erase NVS here: it holds the Matter fabrics and the connections
    esp_err_t err = nvs_flash_init();
    if (err != ESP_OK) {
        ESP_LOGE("main", "NVS unavailable (%s)", esp_err_to_name(err));
    }

    ble_device::register_type();  // "ble_command", like a component type
    led_strip::register_types();  // "led_strip" and "led_strip_rgbw": LED strips as colour lights
    measurements::register_types();
    extra_types::register_types();  // leak, rain, freeze, light, weather, soil, blinds, fans, valves, thermostats
    air_sensors::register_types();  // SenseAir S8, PMS5003, SGP41, external watchdog
    display::register_types();      // an OLED with the readings
    io::register_components();  // component types, before the connections or the spec load
    ble_device::load();

    mb_core::App app = {};
    app.vendor_name = "Matter Builder";
    app.product_name = "Matter Builder device";
    app.hostname = "matter-builder";
#ifdef HAS_SPEC
    app.hostname = SPEC_SLUG;
    app.spec_start = spec_start;
    app.spec_end = spec_end;
    load_spec_factory();
#endif
    app.ap_prefix = "Matter-Builder";
    app.page_gz_start = page_start;
    app.page_gz_end = page_end;
    app.http_token_fallback = "";
    app.thread_dataset_fallback = "";
    app.stop = io::stop_outputs;
    app.config_mode_start = io::start;  // the connections work without Matter
    app.state_json = io::state_json;
    app.ble_pairing = ble_pairing_enabled;
    app.status_led_pin_ok = io::pin_free_for_led;
    mb_core::init(app);
    // Also in configuration mode
    add_command("io", "io [json|set|clear|test|simulate|apply|confirm|cancel]  connections\n", io::command);
    add_command("rule", "rule [json|set <n> ...|clear <n>|enable <n> on|off|run <n>]  rules on the device\n",
                rules::command);
    add_command("bledev", "bledev [json|target|service|characteristic|cmd|send|...]  a Bluetooth device to send commands to\n",
                ble_device::command);
    add_command("air", "air [settings]   AirGradient ONE profile\n", air_profile::command);
    add_command("co2", "co2 calibrate|abc [hours]                SenseAir S8: calibrate to 400 ppm, automatic baseline\n",
                air_sensors::command);
    add_command("time", "time [set <unix>|zone <POSIX TZ>]       the device's clock, for time rules\n",
                rules::time_command);
    add_command("name", "name [<text>]                           the device's name\n", io::name_command);
    add_command("model", "model [<text>]                          what the device is (Model in Apple Home)\n", io::model_command);
    add_command("json", "json                                    state for the settings page\n", cmd_json);
    add_command("provision", "provision                               the recipe installed with the firmware: its result\n",
                provision_command);
    run_provisioning();  // before io::start() and rules::load(): they start with what it set

    boot_guard::early();
    program_access::start(recovery);  // the BOOT button, also in configuration mode
    // One boot on Wi-Fi for fast updates and setup, asked for on the page
    if (config_mode::requested()) {
        config_mode::run();
    }
    io::start();
#ifdef HAS_SPEC
    rules::set_factory(SPEC_RULES, SPEC_RULE_COUNT);
#endif
    rules::load();  // before Matter: which rules are switches there

#if CONFIG_OPENTHREAD_ENABLED
    esp_openthread_platform_config_t thread_config = {};
    thread_config.radio_config.radio_mode = RADIO_MODE_NATIVE;
    thread_config.host_config.host_connection_mode = HOST_CONNECTION_MODE_NONE;
    thread_config.port_config.storage_partition_name = "nvs";
    thread_config.port_config.netif_queue_size = 10;
    thread_config.port_config.task_queue_size = 10;
    set_openthread_platform_config(&thread_config);
#endif

    matter_device::start();
    rules::start();  // the rules run from here on, also without a controller
    // Matter starts its Bluetooth layer; without pairing over Bluetooth it lets
    // go of it again, and the connections that listen start their own
    const bool pairing = ble_pairing_enabled();
    io::set_ble_pairing(pairing);
#if CONFIG_ENABLE_CHIPOBLE
    if (!pairing) {
        (void) chip::DeviceLayer::PlatformMgr().ScheduleWork(
            [](intptr_t) { chip::DeviceLayer::Internal::BLEMgr().Shutdown(); });
    }
#endif
    io::start_bluetooth(pairing);
    net::start();
    add_command("wifi", "wifi [ssid <name>|password <pw>|clear|config [minutes]]  Wi-Fi for configuration mode\n",
                config_mode::command);
#if CONFIG_OPENTHREAD_ENABLED
    add_command("thread", "thread [dataset <hex>|clear|json]        Thread network, joined at the next start\n",
                thread_dataset::command);
#endif
    add_command("access", "access [json|revoke <n>]                programs with a token of their own\n",
                program_access::command);
    add_command("pairing", "pairing [ble on|off]                    pairing over Bluetooth (after a restart)\n",
                cmd_pairing);
    add_command("matter", "matter [open|fabrics|remove <n>|json]   pairing codes, pairing window, controllers\n",
                cmd_matter);
    add_command("cover", "cover <n> open|close|stop|<0-100 % open>  move a blind or curtain\n",
                matter_device::cover_command);
    add_command("setpoint", "setpoint <n> <°C>|off|heat             a thermostat's temperature and mode\n",
                matter_device::setpoint_command);
    console_start();
    ESP_LOGI("main", "Matter Builder device running; type 'help'");
}
