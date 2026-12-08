#include "matter_device.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <vector>
#include <cstdio>
#include <cstring>
#include "esp_mac.h"
#include <string>
#include <optional>

#include <app/reporting/reporting.h>
#include <data_model_provider/clusters/electrical_energy_measurement/integration.h>
#include <data_model_provider/clusters/electrical_power_measurement/integration.h>

#include <app/clusters/air-quality-server/AirQualityCluster.h>
#include <app/clusters/boolean-state-server/BooleanStateCluster.h>
#include <app/clusters/illuminance-measurement-server/IlluminanceMeasurementCluster.h>
#include <app/clusters/window-covering-server/window-covering-server.h>
#include <data_model_provider/clusters/pressure_measurement/integration.h>
#include <data_model_provider/clusters/soil_measurement/integration.h>
#include <system/SystemClock.h>
#include <app/clusters/occupancy-sensor-server/OccupancySensingCluster.h>
#include <app/clusters/relative-humidity-measurement-server/CodegenIntegration.h>
#include <app/clusters/switch-server/CodegenIntegration.h>
#include <app/clusters/temperature-measurement-server/TemperatureMeasurementCluster.h>
#include <app/server/Server.h>
#include <data_model_provider/esp_matter_data_model_provider.h>
#include <esp_matter.h>
#include <esp_matter_providers.h>
#include <platform/CHIPDeviceLayer.h>
#include <platform/DeviceInfoProvider.h>
#include <platform/ESP32/ESP32Config.h>
#include <platform/internal/GenericDeviceInstanceInfoProvider.h>

#include "esp_log.h"
#include "esp_timer.h"
#include "sdkconfig.h"
#if CONFIG_SUPPORT_FAN_CONTROL_CLUSTER && CONFIG_SUPPORT_THERMOSTAT_CLUSTER && CONFIG_SUPPORT_VALVE_CONFIGURATION_AND_CONTROL_CLUSTER
#include <app/clusters/fan-control-server/CodegenIntegration.h>
#include <app/clusters/valve-configuration-and-control-server/CodegenIntegration.h>
#include <app/clusters/valve-configuration-and-control-server/ValveConfigurationAndControlCluster.h>
#endif
#include "air_parse.h"
#include "io.h"
#include "rules.h"
#include "matter_info.h"
#include "matter_thread.h"
#include "mb_core.h"
#include "setup_code.h"

using namespace esp_matter;
using namespace chip::app::Clusters;

namespace matter_device {

namespace {

const char* TAG = "matter";
constexpr char HARDWARE[] = "ESP32-C6";

node_t* node = nullptr;
uint16_t endpoint_of[io::SLOTS] = {};  // 0: none
// Groups (io.h): the first connection of a group (the lowest number) is the
// device, named after the group; the others are parts of it, endpoints under
// it without a name of their own. -1: the group is not used.
int group_head[io::GROUPS + 1] = {-1, -1, -1, -1, -1};

int group_of_slot(int i) {
    const io::Slot& s = io::slot(i);
    return s.type == io::Type::none ? 0 : io::group_of(s);
}
bool is_part(int i) {
    const int g = group_of_slot(i);
    return g > 0 && group_head[g] != i;
}
// What controllers call the device of a connection: its group's name (or,
// without one, the connection's name) for a group, else the connection's name
std::string device_label(int i) {
    const int g = group_of_slot(i);
    const std::string group = g > 0 ? io::group_name(g) : "";
    return group.empty() ? io::slot(i).name : group;
}

// In a group every connection carries its own name as a fixed label: Home
// Assistant adds "ha_entitylabel" to the device name ("Bedside Lamp",
// "Bedside Button"); Apple Home shows the parts within one accessory
class PartLabels : public chip::DeviceLayer::DeviceInfoProvider {
public:
    FixedLabelIterator* IterateFixedLabel(chip::EndpointId endpoint_id) override {
        const char* value = nullptr;
        for (int i = 0; i < io::SLOTS; ++i) {
            if (endpoint_of[i] != 0 && endpoint_of[i] == endpoint_id && group_of_slot(i) > 0) value = io::slot(i).name;
        }
        return chip::Platform::New<Labels>(value);
    }
    UserLabelIterator* IterateUserLabel(chip::EndpointId) override { return nullptr; }
    SupportedLocalesIterator* IterateSupportedLocales() override { return nullptr; }
    SupportedCalendarTypesIterator* IterateSupportedCalendarTypes() override { return nullptr; }

protected:
    CHIP_ERROR SetUserLabelLength(chip::EndpointId, size_t) override { return CHIP_ERROR_NOT_IMPLEMENTED; }
    CHIP_ERROR GetUserLabelLength(chip::EndpointId, size_t&) override { return CHIP_ERROR_NOT_IMPLEMENTED; }
    CHIP_ERROR SetUserLabelAt(chip::EndpointId, size_t, const UserLabelType&) override { return CHIP_ERROR_NOT_IMPLEMENTED; }
    CHIP_ERROR DeleteUserLabelAt(chip::EndpointId, size_t) override { return CHIP_ERROR_NOT_IMPLEMENTED; }

private:
    class Labels : public FixedLabelIterator {
    public:
        explicit Labels(const char* value) : value_(value) {}
        size_t Count() override { return value_ != nullptr ? 1 : 0; }
        bool Next(FixedLabelType& output) override {
            if (value_ == nullptr || done_) return false;
            output.label = chip::CharSpan::fromCharString("ha_entitylabel");
            output.value = chip::CharSpan::fromCharString(value_);
            done_ = true;
            return true;
        }
        void Release() override { chip::Platform::Delete(this); }

    private:
        const char* value_;
        bool done_ = false;
    };
};
PartLabels part_labels;
uint16_t rule_endpoint_of[rules::RULES] = {};  // 0: not a switch in Matter

int rule_of(uint16_t endpoint_id) {
    for (int i = 0; i < rules::RULES; ++i) {
        if (rule_endpoint_of[i] != 0 && rule_endpoint_of[i] == endpoint_id) return i;
    }
    return -1;
}

int slot_of(uint16_t endpoint_id) {
    for (int i = 0; i < io::SLOTS; ++i) {
        if (endpoint_of[i] != 0 && endpoint_of[i] == endpoint_id) return i;
    }
    return -1;
}

class DeviceInfo : public chip::DeviceLayer::Internal::GenericDeviceInstanceInfoProvider<
                       chip::DeviceLayer::Internal::ESP32Config> {
public:
    DeviceInfo() : GenericDeviceInstanceInfoProvider(chip::DeviceLayer::ConfigurationManagerImpl::GetDefaultInstance()) {}

    CHIP_ERROR GetVendorName(char* buf, size_t size) override { return copy(mb_core::app().vendor_name, buf, size); }
    // What a controller calls the device when it is added (Apple Home names
    // the bridge after it): the model ("AirGradient ONE", "Octo"), else the
    // device's own name, else the generic product name
    CHIP_ERROR GetProductName(char* buf, size_t size) override {
        const std::string name = io::name();
        const char* text = io::model()[0] ? io::model() : name.c_str();
        if (!text[0] || std::strlen(text) >= size) text = mb_core::app().product_name;
        return copy(text, buf, size);
    }
    CHIP_ERROR GetHardwareVersionString(char* buf, size_t size) override { return copy(HARDWARE, buf, size); }

private:
    static CHIP_ERROR copy(const char* text, char* buf, size_t size) {
        VerifyOrReturnError(std::strlen(text) < size, CHIP_ERROR_BUFFER_TOO_SMALL);
        std::strcpy(buf, text);
        return CHIP_NO_ERROR;
    }
};

DeviceInfo device_info;

// An IR code was sent: its switch goes back off, so the next "on" sends again
void momentary_off(chip::System::Layer*, void* arg) {
    const int i = static_cast<int>(reinterpret_cast<intptr_t>(arg));
    if (endpoint_of[i] == 0) return;
    esp_matter_attr_val_t off = esp_matter_bool(false);
    attribute::update(endpoint_of[i], OnOff::Id, OnOff::Attributes::OnOff::Id, &off);
}

// The colour Matter keeps for a colour light, with one attribute about to
// change (`changed`, `val`): the mode follows what the controller changed
io::Color stored_color(uint16_t ep, uint32_t changed = 0, const esp_matter_attr_val_t* val = nullptr) {
    auto read = [&](uint32_t id) -> esp_matter_attr_val_t {
        if (val != nullptr && id == changed) return *val;
        esp_matter_attr_val_t v = esp_matter_invalid(nullptr);
        if (attribute_t* a = attribute::get(ep, ColorControl::Id, id)) attribute::get_val(a, &v);
        return v;
    };
    namespace cc = ColorControl::Attributes;
    io::Color c = {};
    c.hue = read(cc::CurrentHue::Id).val.u8;
    c.saturation = read(cc::CurrentSaturation::Id).val.u8;
    c.x = read(cc::CurrentX::Id).val.u16;
    c.y = read(cc::CurrentY::Id).val.u16;
    c.mireds = read(cc::ColorTemperatureMireds::Id).val.u16;
    if (changed == cc::CurrentHue::Id || changed == cc::CurrentSaturation::Id) {
        c.mode = io::Color::hue_saturation;
    } else if (changed == cc::CurrentX::Id || changed == cc::CurrentY::Id) {
        c.mode = io::Color::xy;
    } else if (changed == cc::ColorTemperatureMireds::Id) {
        c.mode = io::Color::temperature;
    } else {
        const uint8_t mode = read(cc::ColorMode::Id).val.u8;
        c.mode = mode <= io::Color::temperature ? mode : static_cast<uint8_t>(io::Color::temperature);
    }
    return c;
}

bool is_color_attribute(uint32_t id) {
    namespace cc = ColorControl::Attributes;
    return id == cc::CurrentHue::Id || id == cc::CurrentSaturation::Id || id == cc::CurrentX::Id ||
           id == cc::CurrentY::Id || id == cc::ColorTemperatureMireds::Id;
}

// Until Matter has started, its own start-up writes are not commands: after a
// power cut the On/Off server applies StartUpOnOff and switched every output
// off, over the connection's own power-on setting (io). after_start() hands
// Matter the real states and then lets writes through.
bool started = false;

// More device types (below): what an output changing by itself, a new
// temperature or a write does to them
void fan_follow(int i, bool on);
void valve_follow(int i, bool on);
void thermostat_heard(int source);
void thermostat_written(int i);
bool is_thermostat(int i);

// Matter writes an output: switch the pin before the value is stored
esp_err_t on_attribute(attribute::callback_type_t type, uint16_t endpoint_id, uint32_t cluster_id,
                       uint32_t attribute_id, esp_matter_attr_val_t* val, void*) {
    const int index = slot_of(endpoint_id);
    if (type != attribute::PRE_UPDATE || !started) {
        return ESP_OK;
    }
    // A rule's switch: the controller turns the rule on or off
    if (const int rule = rule_of(endpoint_id); rule >= 0) {
        if (cluster_id == OnOff::Id && attribute_id == OnOff::Attributes::OnOff::Id) rules::set_enabled(rule, val->val.b);
        return ESP_OK;
    }
    if (index < 0) {
        return ESP_OK;
    }
    if (cluster_id == OnOff::Id && attribute_id == OnOff::Attributes::OnOff::Id) {
        io::set_output(index, val->val.b, 0);
        if (io::is_momentary(index) && val->val.b) {
            chip::DeviceLayer::SystemLayer().StartTimer(chip::System::Clock::Milliseconds32(1000), momentary_off,
                                                        reinterpret_cast<void*>(static_cast<intptr_t>(index)));
        }
    } else if (cluster_id == LevelControl::Id && attribute_id == LevelControl::Attributes::CurrentLevel::Id &&
               val->val.u8 > 0) {
        esp_matter_attr_val_t on = esp_matter_invalid(nullptr);
        attribute_t* on_off = attribute::get(endpoint_id, OnOff::Id, OnOff::Attributes::OnOff::Id);
        const bool is_on = on_off != nullptr && attribute::get_val(on_off, &on) == ESP_OK && on.val.b;
        io::set_output(index, is_on, val->val.u8);
    } else if (cluster_id == ColorControl::Id && is_color_attribute(attribute_id) && io::matter_of(index) == 6) {
        io::set_color(index, stored_color(endpoint_id, attribute_id, val));
    } else if (cluster_id == Thermostat::Id && is_thermostat(index)) {
        thermostat_written(index);  // after the value is stored
    }
    return ESP_OK;
}

esp_err_t on_identify(identification::callback_type_t, uint16_t, uint8_t, uint8_t, void*) { return ESP_OK; }

void on_event(const ChipDeviceEvent* event, intptr_t) {
    if (event->Type == chip::DeviceLayer::DeviceEventType::kCommissioningComplete) {
        ESP_LOGI(TAG, "Commissioning complete");
    }
}

// ---------------------------------------------------------------- io → Matter
// Called in the io polling task: hand the values to the Matter thread

// Occupancy is kept by the cluster itself (esp-matter 1.6): an attribute
// write is refused, the cluster's own call reports it
void set_occupancy(uint16_t ep, bool occupied) {
    auto* cluster = esp_matter::data_model::provider::get_instance().registry().Get(
        chip::app::ConcreteClusterPath(ep, OccupancySensing::Id));
    if (cluster != nullptr) static_cast<chip::app::Clusters::OccupancySensingCluster*>(cluster)->SetOccupancy(occupied);
}

// The same for these: in esp-matter 1.6 they are code-driven clusters, an
// attribute write gets err 262 and controllers never see the value
// (esp-matter does not build every cluster's lookup: the registry finds them all)
template <typename T>
T* cluster_on(uint16_t ep, chip::ClusterId id) {
    return static_cast<T*>(esp_matter::data_model::provider::get_instance().registry().Get(chip::app::ConcreteClusterPath(ep, id)));
}

// Contact, water leak, rain and freeze: all a Boolean State (true: closed, wet, cold)
bool is_boolean_state(int kind) {
    using io::Matter;
    return kind == 3 || kind == static_cast<int>(Matter::leak) || kind == static_cast<int>(Matter::rain) ||
           kind == static_cast<int>(Matter::freeze);
}

void set_contact(uint16_t ep, bool closed) {
    auto* cluster = cluster_on<BooleanStateCluster>(ep, BooleanState::Id);
    if (cluster == nullptr) {
        ESP_LOGW(TAG, "Contact on endpoint %u: no Boolean State cluster", ep);
        return;
    }
    (void) cluster->SetStateValue(closed);
}

void on_input(int index, bool active) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        const int i = static_cast<int>(arg >> 1);
        const bool on = (arg & 1) != 0;
        const uint16_t ep = endpoint_of[i];
        if (ep == 0) return;
        if (is_boolean_state(io::matter_of(i))) {
            set_contact(ep, on);
        } else {
            set_occupancy(ep, on);
        }
    }, (static_cast<intptr_t>(index) << 1) | (active ? 1 : 0));
}

void on_button(int index, io::Press press, uint8_t count) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        const int i = static_cast<int>(arg & 0xFF);
        const auto press = static_cast<io::Press>((arg >> 8) & 0xFF);
        const uint8_t count = static_cast<uint8_t>((arg >> 16) & 0xFF);
        const uint16_t ep = endpoint_of[i];
        if (ep == 0) return;
        namespace ev = cluster::switch_cluster::event;
        const bool down = press == io::Press::initial || press == io::Press::long_press;
        if (auto* cluster = Switch::FindClusterOnEndpoint(ep)) (void) cluster->SetCurrentPosition(down ? 1 : 0);
        switch (press) {
            case io::Press::initial: ev::send_initial_press(ep, 1); break;
            case io::Press::long_press: ev::send_long_press(ep, 1); break;
            case io::Press::short_release: ev::send_short_release(ep, 1); break;
            case io::Press::long_release: ev::send_long_release(ep, 1); break;
            case io::Press::multi_complete: ev::send_multi_press_complete(ep, 0, count); break;
        }
    }, static_cast<intptr_t>(index) | (static_cast<intptr_t>(press) << 8) | (static_cast<intptr_t>(count) << 16));
}

// An output that changed by itself (a component, e.g. a pulse that ended)
void on_output(int index, bool on) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        const int i = static_cast<int>(arg >> 1);
        if (endpoint_of[i] == 0) return;
        const int kind = io::matter_of(i);
        if (kind == static_cast<int>(io::Matter::fan)) return fan_follow(i, (arg & 1) != 0);
        if (kind == static_cast<int>(io::Matter::valve)) return valve_follow(i, (arg & 1) != 0);
        esp_matter_attr_val_t value = esp_matter_bool((arg & 1) != 0);
        attribute::update(endpoint_of[i], OnOff::Id, OnOff::Attributes::OnOff::Id, &value);
    }, (static_cast<intptr_t>(index) << 1) | (on ? 1 : 0));
}

void update_climate(int i) {
    int16_t centi_celsius = 0;
    uint16_t centi_percent = 0;
    if (endpoint_of[i] == 0 || !io::climate(i, centi_celsius, centi_percent)) return;
    if (auto* t = cluster_on<TemperatureMeasurementCluster>(endpoint_of[i], TemperatureMeasurement::Id)) {
        (void) t->SetMeasuredValue(chip::app::DataModel::MakeNullable(centi_celsius));
    }
    if (auto* h = RelativeHumidityMeasurement::FindClusterOnEndpoint(endpoint_of[i])) {
        // A BMP280 has no humidity: it stays unknown
        if (centi_percent <= 10000) (void) h->SetMeasuredValue(chip::app::DataModel::MakeNullable(centi_percent));
    }
}

void on_climate(int index, int16_t, uint16_t) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        update_climate(static_cast<int>(arg));
        thermostat_heard(static_cast<int>(arg));
    }, index);
}

namespace epm = ElectricalPowerMeasurement;
namespace eem = ElectricalEnergyMeasurement;
namespace co2 = CarbonDioxideConcentrationMeasurement;
namespace pm25 = Pm25ConcentrationMeasurement;
namespace pm10 = Pm10ConcentrationMeasurement;
namespace pm1 = Pm1ConcentrationMeasurement;
namespace tvoc = TotalVolatileOrganicCompoundsConcentrationMeasurement;
using chip::app::DataModel::Nullable;

constexpr int64_t MAX_POWER_MW = 360000000000LL;
constexpr int64_t MAX_ENERGY_MWH = 0x3fffffffffffffffLL;

class PulsePower : public epm::Delegate {
public:
    int slot = 0;

    epm::PowerModeEnum GetPowerMode() override { return epm::PowerModeEnum::kAc; }
    uint8_t GetNumberOfMeasurementTypes() override { return 1; }
    CHIP_ERROR StartAccuracyRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR EndAccuracyRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR GetAccuracyByIndex(uint8_t index, epm::Structs::MeasurementAccuracyStruct::Type& accuracy) override {
        if (index != 0) return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
        static const epm::Structs::MeasurementAccuracyRangeStruct::Type range = {0, MAX_POWER_MW};
        accuracy = {epm::MeasurementTypeEnum::kActivePower, false, 0, MAX_POWER_MW, {&range, 1}};
        return CHIP_NO_ERROR;
    }

    CHIP_ERROR StartRangesRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR EndRangesRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR GetRangeByIndex(uint8_t, epm::Structs::MeasurementRangeStruct::Type&) override {
        return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
    }
    CHIP_ERROR StartHarmonicCurrentsRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR EndHarmonicCurrentsRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR GetHarmonicCurrentsByIndex(uint8_t, epm::Structs::HarmonicMeasurementStruct::Type&) override {
        return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
    }
    CHIP_ERROR StartHarmonicPhasesRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR EndHarmonicPhasesRead() override { return CHIP_NO_ERROR; }
    CHIP_ERROR GetHarmonicPhasesByIndex(uint8_t, epm::Structs::HarmonicMeasurementStruct::Type&) override {
        return CHIP_ERROR_PROVIDER_LIST_EXHAUSTED;
    }

    Nullable<int64_t> GetActivePower() override {
        const auto mw = io::measurement(slot, 0);
        return mw < 0 ? Nullable<int64_t>() : Nullable<int64_t>(mw);
    }
    Nullable<int64_t> GetVoltage() override { return {}; }
    Nullable<int64_t> GetActiveCurrent() override { return {}; }
    Nullable<int64_t> GetReactiveCurrent() override { return {}; }
    Nullable<int64_t> GetApparentCurrent() override { return {}; }
    Nullable<int64_t> GetReactivePower() override { return {}; }
    Nullable<int64_t> GetApparentPower() override { return {}; }
    Nullable<int64_t> GetRMSVoltage() override { return {}; }
    Nullable<int64_t> GetRMSCurrent() override { return {}; }
    Nullable<int64_t> GetRMSPower() override { return {}; }
    Nullable<int64_t> GetFrequency() override { return {}; }
    Nullable<int64_t> GetPowerFactor() override { return {}; }
    Nullable<int64_t> GetNeutralCurrent() override { return {}; }
};

PulsePower pulse_power[io::SLOTS];
std::optional<epm::Instance> power_cluster[io::SLOTS];

// The Air Quality cluster of a CO2 or particulate sensor: a level from the
// measurement (air_parse.h), unknown without one
void set_air_quality(uint16_t ep, uint8_t level) {
    auto* c = cluster_on<AirQualityCluster>(ep, AirQuality::Id);
    if (c == nullptr) {
        ESP_LOGW(TAG, "Endpoint %u: no Air Quality cluster", ep);
        return;
    }
    const auto status = c->SetAirQuality(static_cast<AirQuality::AirQualityEnum>(level));
    if (status != chip::Protocols::InteractionModel::Status::Success) {
        ESP_LOGW(TAG, "Endpoint %u: air quality %u refused", ep, level);
    }
}

void update_measurement(int slot, unsigned channel) {
    const uint16_t ep = endpoint_of[slot];
    if (!ep) return;
    const int64_t value = io::measurement(slot, channel);
    if (io::matter_of(slot) == static_cast<int>(io::Matter::air_quality)) {
        nullable<float> ppm;
        if (value >= 0) ppm = static_cast<float>(value);
        auto attribute = esp_matter_nullable_float(ppm);
        attribute::update(ep, co2::Id, co2::Attributes::MeasuredValue::Id, &attribute);
        set_air_quality(ep, air_parse::co2_level(value));
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::particulate)) {
        nullable<float> ugm3;
        if (value >= 0) ugm3 = static_cast<float>(value);
        auto attribute = esp_matter_nullable_float(ugm3);
        static const uint32_t CLUSTERS[] = {pm25::Id, pm10::Id, pm1::Id};  // MeasuredValue is 0 in each
        attribute::update(ep, CLUSTERS[channel], pm25::Attributes::MeasuredValue::Id, &attribute);
        if (channel == 0) set_air_quality(ep, air_parse::pm25_level(value));
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::voc)) {
        // The VOC index as the TVOC value (Matter has no unit for an index);
        // the air quality from the worse of the VOC and NOx index
        if (channel == 0) {
            nullable<float> index;
            if (value > 0) index = static_cast<float>(value);
            auto attribute = esp_matter_nullable_float(index);
            attribute::update(ep, tvoc::Id, tvoc::Attributes::MeasuredValue::Id, &attribute);
        }
        set_air_quality(ep, std::max(air_parse::voc_level(io::measurement(slot, 0)),
                                     air_parse::nox_level(io::measurement(slot, 1))));
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::light) && channel == 0) {
        // MeasuredValue is 10 000 × log10(lux) + 1 (0: too dark to measure)
        chip::app::DataModel::Nullable<uint16_t> measured;
        if (value >= 0) {
            measured.SetNonNull(static_cast<uint16_t>(
                value == 0 ? 0 : std::min(10000.0 * std::log10(static_cast<double>(value)) + 1.0, 65534.0)));
        }
        if (auto* c = cluster_on<IlluminanceMeasurementCluster>(ep, IlluminanceMeasurement::Id)) {
            (void) c->SetMeasuredValue(measured);
        }
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::weather) && channel == 0) {
        chip::app::DataModel::Nullable<int16_t> hpa;  // MeasuredValue: 0.1 kPa, which is 1 hPa
        if (value >= 0) hpa.SetNonNull(static_cast<int16_t>((value + 5) / 10));
        (void) PressureMeasurement::SetMeasuredValue(ep, hpa);
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::soil) && channel == 0) {
        SoilMeasurement::Attributes::SoilMoistureMeasuredValue::TypeInfo::Type percent;
        if (value >= 0) percent.SetNonNull(static_cast<uint8_t>(value));
        (void) SoilMeasurement::SetSoilMoistureMeasuredValue(ep, percent);
    } else if (io::matter_of(slot) == static_cast<int>(io::Matter::electrical)) {
        if (channel == 0) {
            MatterReportingAttributeChangeCallback(ep, epm::Id, epm::Attributes::ActivePower::Id);
        } else if (value >= 0 && eem::GetClusterInstance(ep)) {
            eem::Structs::EnergyMeasurementStruct::Type energy = {};
            energy.energy = value;
            eem::NotifyCumulativeEnergyMeasured(ep, Nullable<decltype(energy)>(energy), {});
        }
    }
}

void on_measurement(int slot, unsigned channel) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        update_measurement(static_cast<int>(arg >> 2), arg & 3);  // channels 0-2
    }, (static_cast<intptr_t>(slot) << 2) | channel);
}

void add_energy_meter(endpoint_t* ep, int slot) {
    namespace topology = cluster::power_topology;
    namespace power = cluster::electrical_power_measurement;
    namespace energy = cluster::electrical_energy_measurement;
    endpoint::electrical_sensor::config_t config;
    config.power_topology.feature_flags = topology::feature::node_topology::get_id();
    config.with_electrical_power_measurement().feature_flags = power::feature::alternating_current::get_id();
    config.with_electrical_energy_measurement().feature_flags =
        energy::feature::imported_energy::get_id() | energy::feature::cumulative_energy::get_id();
    if (endpoint::electrical_sensor::add(ep, &config) != ESP_OK) return;
    pulse_power[slot].slot = slot;
    power_cluster[slot].emplace(endpoint::get_id(ep), pulse_power[slot], epm::Feature::kAlternatingCurrent,
                               chip::BitMask<epm::OptionalAttributes>());
    if (power_cluster[slot]->Init() != CHIP_NO_ERROR) {
        ESP_LOGE(TAG, "Connection %d: could not register power measurements", slot);
        power_cluster[slot].reset();
    }
}

// ---------------------------------------------------------------- more device types

namespace wc = WindowCovering;
namespace fc = FanControl;
namespace vcc = ValveConfigurationAndControl;
namespace ts = Thermostat;
using chip::System::Clock::Milliseconds32;
using Percent100ths = chip::Percent100ths;

constexpr int64_t MS = 1000;
constexpr uint32_t COVER_TICK_MS = 200;
constexpr int64_t COVER_PAUSE_US = 400 * MS;  // between changing direction: the motor stops first
constexpr Percent100ths CLOSED = 10000;      // Matter: 0 is fully open, 10000 fully closed

// A blind or curtain: its position is counted from the travel time (the
// setting, 0: 20 s), as relays have no feedback. At fully open or closed it
// runs a second longer, so it really gets there and the count starts over.
struct Cover {
    int direction = 0;  // the motor: -1 opening, 1 closing, 0 still
    int64_t last_us = 0;
    int64_t pause_until = 0;
    int64_t overrun_until = 0;
    int32_t position = 0;  // percent100ths, as Matter keeps it
    Percent100ths target = 0;
    int64_t reported_us = 0;
};
Cover covers[io::SLOTS];

int64_t travel_us(int i) {
    const uint16_t seconds = io::number_of(io::slot(i));
    return (seconds ? seconds : 20) * 1000 * MS;
}

void report_cover(int i) {
    const uint16_t ep = endpoint_of[i];
    Cover& c = covers[i];
    wc::LiftPositionSet(ep, chip::app::DataModel::MakeNullable(static_cast<Percent100ths>(c.position)));
    const auto state = c.direction < 0 ? wc::OperationalState::MovingUpOrOpen
                       : c.direction > 0 ? wc::OperationalState::MovingDownOrClose
                                         : wc::OperationalState::Stall;
    wc::OperationalStateSet(ep, wc::OperationalStatus::kLift, state);
    wc::OperationalStateSet(ep, wc::OperationalStatus::kGlobal, state);
    io::report_measurement(i, 0, 100 - (c.position + 50) / 100);  // % open, for the page
    io::report_measurement(i, 1, c.direction);
}

void cover_tick(chip::System::Layer*, void* arg);

void cover_run(int i, int direction) {
    Cover& c = covers[i];
    c.direction = direction;
    c.last_us = esp_timer_get_time();
    io::move(i, direction);
    report_cover(i);
    if (direction != 0) {
        chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(COVER_TICK_MS), cover_tick,
                                                    reinterpret_cast<void*>(static_cast<intptr_t>(i)));
    }
}

void cover_stop(int i) {
    Cover& c = covers[i];
    c.overrun_until = 0;
    if (c.direction != 0) c.pause_until = esp_timer_get_time() + COVER_PAUSE_US;
    cover_run(i, 0);
}

// Towards the target: a change of direction stops first and waits a moment
void cover_go(int i) {
    Cover& c = covers[i];
    const int want = c.target > c.position ? 1 : c.target < c.position ? -1 : 0;
    if (want == c.direction && want != 0) return;
    if (c.direction != 0 && want != c.direction) cover_stop(i);
    if (want == 0) return;
    const int64_t wait = c.pause_until - esp_timer_get_time();
    if (wait > 0) {
        chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(static_cast<uint32_t>(wait / MS) + 1), cover_tick,
                                                    reinterpret_cast<void*>(static_cast<intptr_t>(i)));
        return;
    }
    c.overrun_until = 0;
    cover_run(i, want);
}

void cover_tick(chip::System::Layer*, void* arg) {
    const int i = static_cast<int>(reinterpret_cast<intptr_t>(arg));
    Cover& c = covers[i];
    if (endpoint_of[i] == 0) return;
    if (c.direction == 0) return cover_go(i);  // after the pause
    const int64_t now = esp_timer_get_time();
    const int64_t moved = (now - c.last_us) * CLOSED / travel_us(i);
    c.last_us = now;
    c.position = std::clamp<int32_t>(c.position + static_cast<int32_t>(c.direction * moved), 0, CLOSED);
    const bool there = c.direction > 0 ? c.position >= c.target : c.position <= c.target;
    if (there) {
        c.position = c.target;
        if (c.target == 0 || c.target == CLOSED) {
            if (c.overrun_until == 0) c.overrun_until = now + 1000 * MS;
            if (now < c.overrun_until) {
                chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(COVER_TICK_MS), cover_tick, arg);
                return;
            }
        }
        cover_stop(i);
        return;
    }
    if (now - c.reported_us > 1000 * MS) {  // the position while it moves, once a second
        c.reported_us = now;
        report_cover(i);
    }
    chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(COVER_TICK_MS), cover_tick, arg);
}

class CoverDrive : public wc::Delegate {
public:
    int slot = 0;
    CHIP_ERROR HandleMovement(wc::WindowCoveringType type) override {
        if (type != wc::WindowCoveringType::Lift) return CHIP_NO_ERROR;
        chip::app::DataModel::Nullable<Percent100ths> target;
        if (wc::Attributes::TargetPositionLiftPercent100ths::Get(endpoint_of[slot], target) ==
                chip::Protocols::InteractionModel::Status::Success && !target.IsNull()) {
            covers[slot].target = std::min<Percent100ths>(target.Value(), CLOSED);
            cover_go(slot);
        }
        return CHIP_NO_ERROR;
    }
    CHIP_ERROR HandleStopMotion() override {
        // Stopped where it is: the server sets the target to this position
        Cover& c = covers[slot];
        if (c.direction != 0) cover_tick(nullptr, reinterpret_cast<void*>(static_cast<intptr_t>(slot)));
        c.target = static_cast<Percent100ths>(c.position);
        cover_stop(slot);
        return CHIP_NO_ERROR;
    }
};
CoverDrive cover_drive[io::SLOTS];

void add_cover(endpoint_t* ep, int i) {
    namespace feature = cluster::window_covering::feature;
    endpoint::window_covering::config_t config;
    config.window_covering.type = static_cast<uint8_t>(wc::Type::kRollerShade);
    config.window_covering.feature_flags = feature::lift::get_id() | feature::position_aware_lift::get_id();
    cover_drive[i].slot = i;
    config.window_covering.delegate = &cover_drive[i];
    endpoint::window_covering::add(ep, &config);
}

// Fan, valve and thermostat: their clusters do not fit the ESP32-C3's 4 MB
// (sdkconfig.defaults.esp32c3 leaves them out), so neither do these types
#define MB_MORE_OUTPUTS (CONFIG_SUPPORT_FAN_CONTROL_CLUSTER && CONFIG_SUPPORT_THERMOSTAT_CLUSTER && \
                         CONFIG_SUPPORT_VALVE_CONFIGURATION_AND_CONTROL_CLUSTER)
#if MB_MORE_OUTPUTS
// A fan: on a relay only off and high; with PWM its speed in percent (0-100)
class FanDrive : public fc::Delegate {
public:
    int slot = 0;
    chip::Protocols::InteractionModel::Status HandleStep(fc::StepDirectionEnum, bool, bool) override {
        return chip::Protocols::InteractionModel::Status::UnsupportedCommand;
    }
    void OnFanDriveStateChanged(const fc::FanDriveState& state) override {
        uint8_t percent = state.mode == fc::FanModeEnum::kOff ? 0
                          : !state.percentSetting.IsNull() ? state.percentSetting.Value()
                                                           : 100;
        if (state.mode != fc::FanModeEnum::kOff && percent == 0) percent = 100;
        const bool on = percent > 0;
        io::set_output(slot, on, on ? static_cast<uint8_t>(std::max(1, percent * 254 / 100)) : 0);
        if (auto* c = fc::FindClusterOnEndpoint(endpoint_of[slot])) (void) c->SetPercentCurrent(percent);
    }
};
FanDrive fan_drive[io::SLOTS];

void add_fan(endpoint_t* ep, int i, bool speed) {
    endpoint::fan::config_t config;
    // OffLowMedHigh (0) with a speed, else OffHigh (5): on or off
    config.fan_control.fan_mode_sequence = speed ? 0 : 5;
    config.fan_control.fan_mode = 0;
    endpoint::fan::add(ep, &config);
    fan_drive[i].slot = i;
}

// The fan changed on the device (a button, a rule, off after): Matter follows
void fan_follow(int i, bool on) {
    chip::app::Clusters::FanControlCluster* c = fc::FindClusterOnEndpoint(endpoint_of[i]);
    if (c == nullptr) return;
    if (!on) {
        (void) c->SetFanMode(fc::FanModeEnum::kOff);
    } else if (c->GetPercentCurrent() == 0) {
        (void) c->SetFanMode(fc::FanModeEnum::kHigh);
    }
}

// A water valve on a relay: open and closed, the time it stays open is the
// connection's "off after" (on the device) or the controller's open duration
chip::app::Clusters::ValveConfigurationAndControlCluster* valve_cluster(int i) {
    return cluster_on<chip::app::Clusters::ValveConfigurationAndControlCluster>(endpoint_of[i], vcc::Id);
}
void valve_state(int i, bool open) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        if (auto* c = valve_cluster(static_cast<int>(arg >> 1))) {
            c->UpdateCurrentState((arg & 1) ? vcc::ValveStateEnum::kOpen : vcc::ValveStateEnum::kClosed);
        }
    }, (static_cast<intptr_t>(i) << 1) | (open ? 1 : 0));
}

class ValveDrive : public vcc::Delegate {
public:
    int slot = 0;
    chip::app::DataModel::Nullable<chip::Percent> HandleOpenValve(chip::app::DataModel::Nullable<chip::Percent>) override {
        io::set_output(slot, true, 0);
        valve_state(slot, true);
        return {};
    }
    CHIP_ERROR HandleCloseValve() override {
        io::set_output(slot, false, 0);
        valve_state(slot, false);
        return CHIP_NO_ERROR;
    }
    void HandleRemainingDurationTick(uint32_t) override {}
};
ValveDrive valve_drive[io::SLOTS];

void valve_follow(int i, bool on) {
    auto* c = valve_cluster(i);
    if (c == nullptr) return;
    if (on) {
        (void) c->OpenValve(chip::app::DataModel::NullNullable, chip::app::DataModel::NullNullable);
    } else {
        (void) c->CloseValve();
    }
}

// A heating thermostat: the device switches the heater itself, from the
// temperature of another connection (the setting), on below the set
// temperature minus the margin (second setting, tenths of a degree, 0: 0.5 °C)
// and off at the set temperature. Without a temperature for 15 minutes the
// heater goes off: never heat blind.
constexpr int64_t THERMOSTAT_STALE_US = 15 * 60 * 1000 * MS;
int64_t heard_us[io::SLOTS] = {};

bool is_thermostat(int i) { return io::matter_of(i) == static_cast<int>(io::Matter::thermostat); }
int source_of(int i) {
    const int source = io::number_of(io::slot(i));
    return source >= 0 && source < io::SLOTS && source != i ? source : -1;
}

void thermostat_run(int i) {
    const uint16_t ep = endpoint_of[i];
    if (ep == 0) return;
    const int source = source_of(i);
    int16_t centi_celsius = 0;
    uint16_t centi_percent = 0;
    const bool fresh = source >= 0 && io::climate(source, centi_celsius, centi_percent) && heard_us[source] != 0 &&
                       esp_timer_get_time() - heard_us[source] < THERMOSTAT_STALE_US;
    nullable<int16_t> local;
    if (fresh) local = centi_celsius;
    esp_matter_attr_val_t value = esp_matter_nullable_int16(local);
    attribute::update(ep, ts::Id, ts::Attributes::LocalTemperature::Id, &value);

    esp_matter_attr_val_t mode = esp_matter_invalid(nullptr), setpoint = esp_matter_invalid(nullptr);
    if (attribute_t* a = attribute::get(ep, ts::Id, ts::Attributes::SystemMode::Id)) attribute::get_val(a, &mode);
    if (attribute_t* a = attribute::get(ep, ts::Id, ts::Attributes::OccupiedHeatingSetpoint::Id)) {
        attribute::get_val(a, &setpoint);
    }
    const bool heat_mode = mode.val.u8 == static_cast<uint8_t>(ts::SystemModeEnum::kHeat);
    const int16_t target = setpoint.val.i16;
    const uint16_t margin = io::number2_of(io::slot(i)) ? io::number2_of(io::slot(i)) * 10 : 50;
    static bool on[io::SLOTS] = {};
    if (!heat_mode || !fresh) {
        on[i] = false;
    } else if (centi_celsius <= target - margin) {
        on[i] = true;
    } else if (centi_celsius >= target) {
        on[i] = false;
    }
    io::set_heating(i, on[i]);
    esp_matter_attr_val_t running = esp_matter_bitmap16(on[i] ? 1 : 0);  // bit 0: heat
    attribute::update(ep, ts::Id, ts::Attributes::ThermostatRunningState::Id, &running);
    io::report_measurement(i, 0, target);
    io::report_measurement(i, 1, heat_mode ? 1 : 0);
}

void thermostat_heard(int source) {
    heard_us[source] = esp_timer_get_time();
    for (int i = 0; i < io::SLOTS; ++i) {
        if (is_thermostat(i) && source_of(i) == source) thermostat_run(i);
    }
}

void thermostat_written(int i) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) { thermostat_run(static_cast<int>(arg)); }, i);
}

// Every minute: a temperature that stopped coming switches the heater off
void thermostat_check(chip::System::Layer*, void*) {
    for (int i = 0; i < io::SLOTS; ++i) {
        if (is_thermostat(i)) thermostat_run(i);
    }
    chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(60 * 1000), thermostat_check, nullptr);
}

void add_thermostat(endpoint_t* ep) {
    namespace feature = cluster::thermostat::feature;
    endpoint::thermostat::config_t config;
    config.thermostat.feature_flags = feature::heating::get_id();
    config.thermostat.control_sequence_of_operation = static_cast<uint8_t>(ts::ControlSequenceOfOperationEnum::kHeatingOnly);
    config.thermostat.system_mode = static_cast<uint8_t>(ts::SystemModeEnum::kHeat);
    config.thermostat.local_temperature = nullable<int16_t>();
    config.thermostat.features.heating.occupied_heating_setpoint = 2000;
    endpoint::thermostat::add(ep, &config);
    cluster_t* c = cluster::get(ep, ts::Id);
    if (c != nullptr) cluster::thermostat::attribute::create_thermostat_running_state(c, 0);
}

#else
void fan_follow(int, bool) {}
void valve_follow(int, bool) {}
void thermostat_heard(int) {}
void thermostat_written(int) {}
bool is_thermostat(int) { return false; }
void thermostat_run(int) {}
#endif  // MB_MORE_OUTPUTS

void add_weather_sensor(endpoint_t* ep) {
    endpoint::temperature_sensor::config_t temperature;
    endpoint::temperature_sensor::add(ep, &temperature);
    endpoint::humidity_sensor::config_t humidity;
    endpoint::humidity_sensor::add(ep, &humidity);
    endpoint::pressure_sensor::config_t pressure;
    pressure.pressure_measurement.min_measured_value = 300;   // hPa
    pressure.pressure_measurement.max_measured_value = 1100;
    endpoint::pressure_sensor::add(ep, &pressure);
}

void add_light_sensor(endpoint_t* ep) {
    endpoint::light_sensor::config_t config;
    config.illuminance_measurement.measured_value = nullable<uint16_t>();
    config.illuminance_measurement.min_measured_value = 1;
    config.illuminance_measurement.max_measured_value = 50001;  // 10 000 × log10(65 535 lx) + 1 ≈ 48 165
    endpoint::light_sensor::add(ep, &config);
}

void add_soil_sensor(endpoint_t* ep) {
    // The cluster needs its limits before Matter starts: 0-100 %
    using Globals::Structs::MeasurementAccuracyRangeStruct::Type;
    static const Type ranges[] = {[] { Type r; r.rangeMin = 0; r.rangeMax = 100; return r; }()};
    Globals::Structs::MeasurementAccuracyStruct::Type limits;
    limits.measurementType = Globals::MeasurementTypeEnum::kSoilMoisture;
    limits.measured = true;
    limits.minMeasuredValue = 0;
    limits.maxMeasuredValue = 100;
    limits.accuracyRanges = chip::app::DataModel::List<const Type>(ranges, 1);
    SoilMeasurement::SetSoilMoistureLimits(endpoint::get_id(ep), limits);
    endpoint::soil_sensor::config_t config;
    endpoint::soil_sensor::add(ep, &config);
}

void add_boolean_sensor(endpoint_t* ep, int i, io::Matter kind) {
    if (kind == io::Matter::leak) {
        endpoint::water_leak_detector::config_t config;
        config.boolean_state.state_value = io::input_active(i);
        endpoint::water_leak_detector::add(ep, &config);
    } else if (kind == io::Matter::rain) {
        endpoint::rain_sensor::config_t config;
        config.boolean_state.state_value = io::input_active(i);
        endpoint::rain_sensor::add(ep, &config);
    } else {
        endpoint::water_freeze_detector::config_t config;
        config.boolean_state.state_value = io::input_active(i);
        endpoint::water_freeze_detector::add(ep, &config);
    }
}

// After Matter started: the delegates, and the state as it really is
void start_more_types() {
    bool thermostats = false;
    for (int i = 0; i < io::SLOTS; ++i) {
        const uint16_t ep = endpoint_of[i];
        if (ep == 0) continue;
        const int kind = io::matter_of(i);
        if (kind == static_cast<int>(io::Matter::cover)) {
            chip::app::DataModel::Nullable<Percent100ths> current;
            wc::Attributes::CurrentPositionLiftPercent100ths::Get(ep, current);
            covers[i].position = current.IsNull() ? 0 : std::min<Percent100ths>(current.Value(), CLOSED);
            covers[i].target = static_cast<Percent100ths>(covers[i].position);
            wc::Attributes::TargetPositionLiftPercent100ths::Set(ep, covers[i].target);
            report_cover(i);
#if MB_MORE_OUTPUTS
        } else if (kind == static_cast<int>(io::Matter::fan)) {
            fc::SetDefaultDelegate(ep, &fan_drive[i]);
            if (chip::app::Clusters::FanControlCluster* c = fc::FindClusterOnEndpoint(ep)) {
                (void) c->SetFanMode(io::output_on(i) ? fc::FanModeEnum::kHigh : fc::FanModeEnum::kOff);
            }
        } else if (kind == static_cast<int>(io::Matter::valve)) {
            valve_drive[i].slot = i;
            vcc::SetDefaultDelegate(ep, &valve_drive[i]);
            if (auto* c = valve_cluster(i)) {
                c->UpdateCurrentState(io::output_on(i) ? vcc::ValveStateEnum::kOpen : vcc::ValveStateEnum::kClosed);
            }
        } else if (kind == static_cast<int>(io::Matter::thermostat)) {
            thermostats = true;
            thermostat_run(i);
#endif
        }
    }
#if MB_MORE_OUTPUTS
    if (thermostats) chip::DeviceLayer::SystemLayer().StartTimer(Milliseconds32(60 * 1000), thermostat_check, nullptr);
#else
    (void) thermostats;
#endif
}

// ---------------------------------------------------------------- endpoints

// A momentary switch with short, long and double presses
void add_generic_switch(endpoint_t* ep) {
    // The Switch cluster needs exactly one kind (momentary here) when
    // it is created; multi-press needs release first, so it comes after
    namespace feature = cluster::switch_cluster::feature;
    endpoint::generic_switch::config_t config;
    config.switch_cluster.feature_flags = feature::momentary_switch::get_id() |
                                          feature::momentary_switch_release::get_id() |
                                          feature::momentary_switch_long_press::get_id();
    endpoint::generic_switch::add(ep, &config);
    feature::momentary_switch_multi_press::config_t multi;
    multi.multi_press_max = 2;
    feature::momentary_switch_multi_press::add(cluster::get(ep, Switch::Id), &multi);
}

void add_occupancy_sensor(endpoint_t* ep, int i) {
    endpoint::occupancy_sensor::config_t config;
    config.occupancy_sensing.occupancy = io::input_active(i) ? 1 : 0;
    config.occupancy_sensing.occupancy_sensor_type = 0;         // PIR
    config.occupancy_sensing.occupancy_sensor_type_bitmap = 1;  // PIR
    config.occupancy_sensing.feature_flags = cluster::occupancy_sensing::feature::passive_infrared::get_id();
    endpoint::occupancy_sensor::add(ep, &config);
}

void add_climate_sensor(endpoint_t* ep) {
    endpoint::temperature_sensor::config_t temperature;
    endpoint::temperature_sensor::add(ep, &temperature);
    endpoint::humidity_sensor::config_t humidity;
    endpoint::humidity_sensor::add(ep, &humidity);
}

// An Air Quality Sensor whose level can take every value (set_air_quality):
// without these features Fair, Moderate, Very poor and Extremely poor are refused
void add_air_quality_sensor(endpoint_t* ep) {
    endpoint::air_quality_sensor::config_t air;
    endpoint::air_quality_sensor::add(ep, &air);
    namespace feature = cluster::air_quality::feature;
    if (cluster_t* c = cluster::get(ep, AirQuality::Id)) {
        feature::fair::add(c);
        feature::moderate::add(c);
        feature::very_poor::add(c);
        feature::extremely_poor::add(c);
    }
}

void add_co2_sensor(endpoint_t* ep) {
    add_air_quality_sensor(ep);
    namespace concentration = cluster::carbon_dioxide_concentration_measurement;
    concentration::config_t config;
    config.measurement_medium = static_cast<uint8_t>(co2::MeasurementMediumEnum::kAir);
    config.feature_flags = concentration::feature::numeric_measurement::get_id();
    config.features.numeric_measurement.min_measured_value = 0.0f;
    config.features.numeric_measurement.max_measured_value = 40000.0f;
    config.features.numeric_measurement.measurement_unit = static_cast<uint8_t>(co2::MeasurementUnitEnum::kPpm);
    concentration::create(ep, &config, CLUSTER_FLAG_SERVER);
    add_climate_sensor(ep);
}

// Particulate matter: an Air Quality Sensor with PM2.5, PM10 and PM1.0 in µg/m³
void add_particulate_sensor(endpoint_t* ep) {
    add_air_quality_sensor(ep);
    {
        namespace c = cluster::pm25_concentration_measurement;
        c::config_t config;
        config.measurement_medium = static_cast<uint8_t>(pm25::MeasurementMediumEnum::kAir);
        config.feature_flags = c::feature::numeric_measurement::get_id();
        config.features.numeric_measurement.min_measured_value = 0.0f;
        config.features.numeric_measurement.max_measured_value = 1000.0f;
        config.features.numeric_measurement.measurement_unit = static_cast<uint8_t>(pm25::MeasurementUnitEnum::kUgm3);
        c::create(ep, &config, CLUSTER_FLAG_SERVER);
    }
    {
        namespace c = cluster::pm10_concentration_measurement;
        c::config_t config;
        config.measurement_medium = static_cast<uint8_t>(pm10::MeasurementMediumEnum::kAir);
        config.feature_flags = c::feature::numeric_measurement::get_id();
        config.features.numeric_measurement.min_measured_value = 0.0f;
        config.features.numeric_measurement.max_measured_value = 1000.0f;
        config.features.numeric_measurement.measurement_unit = static_cast<uint8_t>(pm10::MeasurementUnitEnum::kUgm3);
        c::create(ep, &config, CLUSTER_FLAG_SERVER);
    }
    {
        namespace c = cluster::pm1_concentration_measurement;
        c::config_t config;
        config.measurement_medium = static_cast<uint8_t>(pm1::MeasurementMediumEnum::kAir);
        config.feature_flags = c::feature::numeric_measurement::get_id();
        config.features.numeric_measurement.min_measured_value = 0.0f;
        config.features.numeric_measurement.max_measured_value = 1000.0f;
        config.features.numeric_measurement.measurement_unit = static_cast<uint8_t>(pm1::MeasurementUnitEnum::kUgm3);
        c::create(ep, &config, CLUSTER_FLAG_SERVER);
    }
}

// VOC and NOx: an Air Quality Sensor with the TVOC cluster (the VOC index)
void add_voc_sensor(endpoint_t* ep) {
    add_air_quality_sensor(ep);
    namespace c = cluster::total_volatile_organic_compounds_concentration_measurement;
    c::config_t config;
    config.measurement_medium = static_cast<uint8_t>(tvoc::MeasurementMediumEnum::kAir);
    config.feature_flags = c::feature::numeric_measurement::get_id();
    config.features.numeric_measurement.min_measured_value = 1.0f;
    config.features.numeric_measurement.max_measured_value = 500.0f;
    config.features.numeric_measurement.measurement_unit = static_cast<uint8_t>(tvoc::MeasurementUnitEnum::kPpb);
    c::create(ep, &config, CLUSTER_FLAG_SERVER);
}

// A light's level: full brightness at first, and after a restart the level it
// had. esp-matter's defaults (level 0, start-up level 0) bring every light
// back on at its minimum, which on an LED strip looks off.
template <typename Config> void full_level(Config& config) {
    config.level_control.current_level = nullable<uint8_t>(254);
    config.level_control.on_level = nullable<uint8_t>();
    config.level_control_lighting.start_up_current_level = nullable<uint8_t>();
}

// An Extended Color Light: on/off, level, colour temperature (2000-6500 K),
// xy and hue/saturation, so every controller finds the colour model it uses
void add_color_light(endpoint_t* ep) {
    endpoint::extended_color_light::config_t config;
    config.color_control.color_mode = static_cast<uint8_t>(ColorControl::ColorMode::kColorTemperature);
    config.color_control.enhanced_color_mode = static_cast<uint8_t>(ColorControl::ColorMode::kColorTemperature);
    config.color_control_color_temperature.color_temperature_mireds = 370;
    config.color_control_color_temperature.color_temp_physical_min_mireds = 153;
    config.color_control_color_temperature.color_temp_physical_max_mireds = 500;
    config.color_control_color_temperature.couple_color_temp_to_level_min_mireds = 153;
    config.color_control_color_temperature.start_up_color_temperature_mireds = nullptr;  // the last one
    full_level(config);
    endpoint::extended_color_light::add(ep, &config);
    cluster::color_control::feature::hue_saturation::config_t hue_saturation;
    cluster::color_control::feature::hue_saturation::add(cluster::get(ep, ColorControl::Id), &hue_saturation);
}

// The device type of a connection on its endpoint (io::matter_of: built-in
// and component types alike)
void add_device_type(endpoint_t* ep, int i) {
    switch (io::matter_of(i)) {
        case 0: {
            endpoint::on_off_plug_in_unit::config_t config;
            endpoint::on_off_plug_in_unit::add(ep, &config);
            break;
        }
        case 1: {
            endpoint::dimmable_light::config_t config;
            full_level(config);
            endpoint::dimmable_light::add(ep, &config);
            break;
        }
        case 2:
            add_generic_switch(ep);
            break;
        case 3: {
            endpoint::contact_sensor::config_t config;
            config.boolean_state.state_value = io::input_active(i);
            endpoint::contact_sensor::add(ep, &config);
            break;
        }
        case 4:
            add_occupancy_sensor(ep, i);
            break;
        case 5:
            add_climate_sensor(ep);
            break;
        case 6:
            add_color_light(ep);
            break;
        case static_cast<int>(io::Matter::air_quality):
            add_co2_sensor(ep);
            break;
        case static_cast<int>(io::Matter::particulate):
            add_particulate_sensor(ep);
            break;
        case static_cast<int>(io::Matter::voc):
            add_voc_sensor(ep);
            break;
        case static_cast<int>(io::Matter::electrical):
            add_energy_meter(ep, i);
            break;
        case static_cast<int>(io::Matter::leak):
        case static_cast<int>(io::Matter::rain):
        case static_cast<int>(io::Matter::freeze):
            add_boolean_sensor(ep, i, static_cast<io::Matter>(io::matter_of(i)));
            break;
        case static_cast<int>(io::Matter::light):
            add_light_sensor(ep);
            break;
        case static_cast<int>(io::Matter::weather):
            add_weather_sensor(ep);
            break;
        case static_cast<int>(io::Matter::soil):
            add_soil_sensor(ep);
            break;
        case static_cast<int>(io::Matter::cover):
            add_cover(ep, i);
            break;
#if MB_MORE_OUTPUTS
        case static_cast<int>(io::Matter::fan):
            add_fan(ep, i, io::slot(i).type == io::type_named("fan_speed"));
            break;
        case static_cast<int>(io::Matter::valve): {
            endpoint::water_valve::config_t config;
            config.valve_configuration_and_control.open_duration = nullable<uint32_t>();
            config.valve_configuration_and_control.default_open_duration = nullable<uint32_t>();
            endpoint::water_valve::add(ep, &config);
            break;
        }
        case static_cast<int>(io::Matter::thermostat):
            add_thermostat(ep);
            break;
#endif
        default:
            break;
    }
}

// Every connection is a bridged device behind an aggregator (endpoint 1),
// so a controller shows one device per connection and removing one leaves
// the others alone. All eight are created before Matter starts, in order, so
// connection n is always endpoint n + 2; unused ones are disabled once Matter
// runs, so controllers never see them.
endpoint_t* slot_endpoint[io::SLOTS] = {};
// After them one endpoint per rule, the same way: a rule shown in Matter is
// a switch that turns the rule on and off, at a fixed endpoint
endpoint_t* rule_endpoint[rules::RULES] = {};
// As many rule endpoints as the endpoint table holds next to the root, the
// aggregator and the connections: all 12 on the C6, 2 on the classic ESP32,
// whose memory does not hold more (it ran out starting Matter with 12)
constexpr int RULE_ENDPOINTS =
    std::min(rules::RULES, CONFIG_ESP_MATTER_MAX_DYNAMIC_ENDPOINT_COUNT - 2 - io::SLOTS);

// Each bridged device's UniqueID (mandatory for bridged devices since Matter
// 1.4): the board's MAC and its place, so it is its own and stays the same.
// esp-matter only adds it with CHIP_CONFIG_USE_ENDPOINT_UNIQUE_ID, which is
// off: without one Apple Home named every part after the bridge ("Office 2")
void add_unique_id(endpoint_t* ep, char kind, int index) {
    uint8_t mac[6] = {};
    esp_read_mac(mac, ESP_MAC_BASE);
    char id[24];
    const int n = snprintf(id, sizeof(id), "%02X%02X%02X%02X%02X%02X-%c%d", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], kind, index);
    cluster::bridged_device_basic_information::attribute::create_unique_id(
        cluster::get(ep, BridgedDeviceBasicInformation::Id), id, n);
}

void create_endpoints() {
    const std::string product = io::model()[0] ? std::string(io::model()) : io::name();
    endpoint::aggregator::config_t aggregator_config;
    endpoint_t* aggregator = endpoint::aggregator::create(node, &aggregator_config, ENDPOINT_FLAG_NONE, nullptr);
    for (int i = 0; i < io::SLOTS; ++i) {
        const int g = group_of_slot(i);
        if (g > 0 && group_head[g] < 0) group_head[g] = i;
    }
    for (int i = 0; i < io::SLOTS; ++i) {
        // A part of a group: a plain endpoint under its group's first connection
        const bool part = is_part(i);
        endpoint_t* ep = nullptr;
        if (part) {
            ep = endpoint::create(node, ENDPOINT_FLAG_BRIDGE, nullptr);
            if (ep != nullptr) {
                cluster::descriptor::config_t descriptor;
                cluster::descriptor::create(ep, &descriptor, CLUSTER_FLAG_SERVER);
            }
        } else {
            endpoint::bridged_node::config_t config;
            config.bridged_device_basic_information.reachable = true;
            ep = endpoint::bridged_node::create(node, &config, ENDPOINT_FLAG_BRIDGE, nullptr);
            if (ep != nullptr) add_unique_id(ep, 'c', i);
        }
        slot_endpoint[i] = ep;
        if (ep == nullptr) {
            ESP_LOGE(TAG, "Connection %d: no endpoint", i);
            continue;
        }
        endpoint::set_parent_endpoint(ep, part ? slot_endpoint[group_head[group_of_slot(i)]] : aggregator);
        const io::Slot& s = io::slot(i);
        if (s.type == io::Type::none || io::matter_of(i) == static_cast<int>(io::Matter::hidden)) {
            continue;
        }
        if (!part) {
            // The device name in Home Assistant and Apple Home: the connection's, or its group's
            const std::string label = device_label(i);
            namespace bdbi = cluster::bridged_device_basic_information::attribute;
            cluster_t* info = cluster::get(ep, BridgedDeviceBasicInformation::Id);
            bdbi::create_node_label(info, const_cast<char*>(label.c_str()), label.size());
            // ProductName is Model in Apple Home: what the device is (its
            // recipe's "AirGradient ONE"), else the device's own name
            bdbi::create_product_name(info, const_cast<char*>(product.c_str()), product.size());
            bdbi::create_vendor_name(info, const_cast<char*>(mb_core::app().vendor_name),
                                     std::strlen(mb_core::app().vendor_name));
        }
        if (group_of_slot(i) > 0) {
            cluster::fixed_label::config_t labels;
            cluster::fixed_label::create(ep, &labels, CLUSTER_FLAG_SERVER);
        }
        add_device_type(ep, i);
        endpoint_of[i] = endpoint::get_id(ep);
        ESP_LOGI(TAG, "Connection %d '%s' on endpoint %u", i, s.name, endpoint_of[i]);
    }
    for (int i = 0; i < RULE_ENDPOINTS; ++i) {
        endpoint::bridged_node::config_t config;
        config.bridged_device_basic_information.reachable = true;
        endpoint_t* ep = endpoint::bridged_node::create(node, &config, ENDPOINT_FLAG_BRIDGE, nullptr);
        rule_endpoint[i] = ep;
        if (ep == nullptr) continue;
        add_unique_id(ep, 'r', i);
        endpoint::set_parent_endpoint(ep, aggregator);
        if (!rules::exposed(i)) continue;
        namespace bdbi = cluster::bridged_device_basic_information::attribute;
        cluster_t* info = cluster::get(ep, BridgedDeviceBasicInformation::Id);
        const char* label = rules::name(i);
        bdbi::create_node_label(info, const_cast<char*>(label), std::strlen(label));
        bdbi::create_product_name(info, const_cast<char*>(product.c_str()), product.size());
        bdbi::create_vendor_name(info, const_cast<char*>(mb_core::app().vendor_name),
                                 std::strlen(mb_core::app().vendor_name));
        endpoint::on_off_plug_in_unit::config_t plug;
        plug.on_off.on_off = rules::enabled(i);
        endpoint::on_off_plug_in_unit::add(ep, &plug);
        rule_endpoint_of[i] = endpoint::get_id(ep);
        ESP_LOGI(TAG, "Rule %d '%s' on endpoint %u", i, label, rule_endpoint_of[i]);
    }
}

// A rule turned on or off on the device (another rule, the page): its switch follows
void on_rule_enabled(int rule, bool on) {
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t arg) {
        const int i = static_cast<int>(arg >> 1);
        if (i >= rules::RULES || rule_endpoint_of[i] == 0) return;
        esp_matter_attr_val_t value = esp_matter_bool((arg & 1) != 0);
        attribute::update(rule_endpoint_of[i], OnOff::Id, OnOff::Attributes::OnOff::Id, &value);
    }, (static_cast<intptr_t>(rule) << 1) | (on ? 1 : 0));
}

void after_start() {
    for (int i = 0; i < io::SLOTS; ++i) {
        if (slot_endpoint[i] != nullptr && endpoint_of[i] == 0) {
            endpoint::disable(slot_endpoint[i]);
        }
    }
    for (int i = 0; i < rules::RULES; ++i) {
        if (rule_endpoint[i] != nullptr && rule_endpoint_of[i] == 0) {
            endpoint::disable(rule_endpoint[i]);
        }
    }
    (void) chip::DeviceLayer::PlatformMgr().ScheduleWork([](intptr_t) {
        // The root NodeLabel: what controllers call the device
        const std::string name = io::name();
        esp_matter_attr_val_t label = esp_matter_char_str(const_cast<char*>(name.c_str()), name.size());
        attribute::update(0, BasicInformation::Id, BasicInformation::Attributes::NodeLabel::Id, &label);
        // The structure (types, groups, rule switches): when it changed,
        // controllers are told to read it again
        uint32_t signature = 2166136261u;
        for (int i = 0; i < io::SLOTS; ++i) {
            signature = (signature ^ (static_cast<uint32_t>(io::slot(i).type) * 8 + group_of_slot(i))) * 16777619u;
        }
        for (int i = 0; i < rules::RULES; ++i) signature = (signature ^ (rule_endpoint_of[i] != 0)) * 16777619u;
        matter_info::note_structure(signature);
        for (int i = 0; i < io::SLOTS; ++i) {
            if (endpoint_of[i] == 0) continue;
            // Stored names come back at start; the connection's (or group's) name wins
            if (!is_part(i)) {
                const std::string text = device_label(i);
                esp_matter_attr_val_t device_name = esp_matter_char_str(const_cast<char*>(text.c_str()), text.size());
                attribute::update(endpoint_of[i], BridgedDeviceBasicInformation::Id,
                                  BridgedDeviceBasicInformation::Attributes::NodeLabel::Id, &device_name);
            }
            const int kind = io::matter_of(i);
            if (kind == 5 || kind == static_cast<int>(io::Matter::weather)) update_climate(i);
            if (kind == static_cast<int>(io::Matter::light) || kind == static_cast<int>(io::Matter::weather) ||
                kind == static_cast<int>(io::Matter::soil)) {
                update_measurement(i, 0);
            }
            // The output as it really is after power-on (Matter keeps its own
            // stored value, which may differ): off, on, or as set for it
            if ((kind == 0 || kind == 1 || kind == 6) && !io::is_momentary(i)) {
                esp_matter_attr_val_t on = esp_matter_bool(io::output_on(i));
                attribute::update(endpoint_of[i], OnOff::Id, OnOff::Attributes::OnOff::Id, &on);
            }
            // A light made by an older version kept start-up level 0 (its minimum):
            // from now on it comes back at its last level, once at full brightness
            if (kind == 1 || kind == 6) {
                namespace lc = LevelControl::Attributes;
                esp_matter_attr_val_t v = esp_matter_invalid(nullptr);
                attribute_t* a = attribute::get(endpoint_of[i], LevelControl::Id, lc::StartUpCurrentLevel::Id);
                if (a != nullptr && attribute::get_val(a, &v) == ESP_OK && v.val.u8 == 0) {
                    esp_matter_attr_val_t last = esp_matter_nullable_uint8(nullable<uint8_t>());
                    attribute::update(endpoint_of[i], LevelControl::Id, lc::StartUpCurrentLevel::Id, &last);
                    esp_matter_attr_val_t full = esp_matter_nullable_uint8(nullable<uint8_t>(254));
                    attribute::update(endpoint_of[i], LevelControl::Id, lc::CurrentLevel::Id, &full);
                    if (kind == 1) io::set_output(i, io::output_on(i), 254);
                }
            }
            // A colour light comes back in the colour and brightness Matter kept
            if (kind == 6) {
                io::set_color(i, stored_color(endpoint_of[i]));
                esp_matter_attr_val_t level = esp_matter_invalid(nullptr);
                attribute_t* a = attribute::get(endpoint_of[i], LevelControl::Id, LevelControl::Attributes::CurrentLevel::Id);
                if (a != nullptr && attribute::get_val(a, &level) == ESP_OK && level.val.u8 > 0) {
                    io::set_output(i, io::output_on(i), level.val.u8);
                }
            }
            if (kind == static_cast<int>(io::Matter::air_quality)) {
                update_measurement(i, 0);
                update_climate(i);
            } else if (kind == static_cast<int>(io::Matter::particulate) ||
                       kind == static_cast<int>(io::Matter::voc)) {
                update_measurement(i, 0);
                update_measurement(i, 1);
                if (kind == static_cast<int>(io::Matter::particulate)) update_measurement(i, 2);
            } else if (kind == static_cast<int>(io::Matter::electrical)) {
                static const eem::Structs::MeasurementAccuracyRangeStruct::Type range = {0, MAX_ENERGY_MWH};
                const eem::Structs::MeasurementAccuracyStruct::Type accuracy = {
                    eem::MeasurementTypeEnum::kElectricalEnergy, true, 0, MAX_ENERGY_MWH, {&range, 1}
                };
                (void) eem::SetMeasurementAccuracy(endpoint_of[i], accuracy);
                update_measurement(i, 1);
            }
            // Inputs may have changed before Matter listened (Bluetooth starts first)
            if (is_boolean_state(kind)) {
                set_contact(endpoint_of[i], io::input_active(i));
            } else if (kind == 4) {
                set_occupancy(endpoint_of[i], io::input_active(i));
            }
        }
        for (int i = 0; i < rules::RULES; ++i) {
            if (rule_endpoint_of[i] == 0) continue;
            const char* label = rules::name(i);
            esp_matter_attr_val_t rule_name = esp_matter_char_str(const_cast<char*>(label), std::strlen(label));
            attribute::update(rule_endpoint_of[i], BridgedDeviceBasicInformation::Id,
                              BridgedDeviceBasicInformation::Attributes::NodeLabel::Id, &rule_name);
            esp_matter_attr_val_t on = esp_matter_bool(rules::enabled(i));
            attribute::update(rule_endpoint_of[i], OnOff::Id, OnOff::Attributes::OnOff::Id, &on);
        }
        start_more_types();
        started = true;  // from now on a write is a command
    });
}

}  // namespace

// cover <n> open|close|stop|<0-100 % open>
std::string cover_command(const std::vector<std::string>& args) {
    const int i = args.size() == 3 ? std::atoi(args[1].c_str()) : -1;
    if (i < 0 || i >= io::SLOTS || args[1].empty() || !std::isdigit(static_cast<unsigned char>(args[1][0])) ||
        io::matter_of(i) != static_cast<int>(io::Matter::cover)) {
        return "cover <n> open|close|stop|<0-100 % open>: n is a blind or curtain\n";
    }
    const std::string& what = args[2];
    int open = what == "open" ? 100 : what == "close" ? 0 : -1;
    if (open < 0 && what != "stop") {
        char* end = nullptr;
        const long value = std::strtol(what.c_str(), &end, 10);
        if (what.empty() || *end != '\0' || value < 0 || value > 100) return "open, close, stop or 0-100 (% open)\n";
        open = static_cast<int>(value);
    }
    std::string out = "ok\n";
    const bool ran = matter_thread::run([&] {
        if (endpoint_of[i] == 0) {
            out = "not in Matter yet\n";
            return;
        }
        if (open < 0) {
            (void) cover_drive[i].HandleStopMotion();
            wc::Attributes::TargetPositionLiftPercent100ths::Set(endpoint_of[i], covers[i].target);
            return;
        }
        const auto target = static_cast<Percent100ths>((100 - open) * 100);
        wc::Attributes::TargetPositionLiftPercent100ths::Set(endpoint_of[i], target);
        covers[i].target = target;
        cover_go(i);
    });
    return ran ? out : "Matter is busy, try again\n";
}

// setpoint <n> <°C>|off|heat
std::string setpoint_command(const std::vector<std::string>& args) {
    const int i = args.size() == 3 ? std::atoi(args[1].c_str()) : -1;
    if (i < 0 || i >= io::SLOTS || !is_thermostat(i)) return "setpoint <n> <°C>|off|heat: n is a thermostat\n";
    const std::string& what = args[2];
    int centi = -1;
    if (what != "off" && what != "heat") {
        char* end = nullptr;
        const double value = std::strtod(what.c_str(), &end);
        if (what.empty() || *end != '\0' || value < 7 || value > 30) return "a temperature of 7-30 °C, off or heat\n";
        centi = static_cast<int>(value * 100 + 0.5);
    }
    std::string out = "ok\n";
    const bool ran = matter_thread::run([&] {
        if (endpoint_of[i] == 0) {
            out = "not in Matter yet\n";
            return;
        }
        esp_matter_attr_val_t value;
        if (centi >= 0) {
            value = esp_matter_int16(static_cast<int16_t>(centi));
            attribute::update(endpoint_of[i], ts::Id, ts::Attributes::OccupiedHeatingSetpoint::Id, &value);
        } else {
            value = esp_matter_enum8(static_cast<uint8_t>(what == "off" ? ts::SystemModeEnum::kOff : ts::SystemModeEnum::kHeat));
            attribute::update(endpoint_of[i], ts::Id, ts::Attributes::SystemMode::Id, &value);
        }
        thermostat_run(i);
    });
    return ran ? out : "Matter is busy, try again\n";
}

std::string endpoints_text() {
    std::string out;
    matter_thread::run([&] {
        for (endpoint_t* ep = endpoint::get_first(node); ep != nullptr; ep = endpoint::get_next(ep)) {
            int clusters = 0;
            for (cluster_t* c = cluster::get_first(ep); c != nullptr; c = cluster::get_next(c)) ++clusters;
            char line[96];
            std::snprintf(line, sizeof(line), "endpoint %u: %s, parent %u, %u device types, %d clusters\n",
                          endpoint::get_id(ep), endpoint::is_enabled(ep) ? "enabled" : "disabled",
                          endpoint::get_parent_endpoint_id(ep), static_cast<unsigned>(endpoint::get_device_type_count(ep)),
                          clusters);
            out += line;
        }
    });
    return out;
}

void start() {
    node::config_t node_config;
    node = node::create(&node_config, on_attribute, on_identify);
    matter_info::complete_root();
    io::Listener listener = {};
    listener.input = on_input;
    listener.button = on_button;
    listener.climate = on_climate;
    listener.measurement = on_measurement;
    listener.output = on_output;
    io::set_listener(listener);
    rules::Listener rule_listener = {};
    rule_listener.enabled = on_rule_enabled;
    rules::set_listener(rule_listener);
    esp_matter::set_custom_device_instance_info_provider(&device_info);
    esp_matter::set_custom_device_info_provider(&part_labels);
    create_endpoints();
    setup_code::install();
    ESP_ERROR_CHECK(esp_matter::start(on_event));
    after_start();
}

}  // namespace matter_device
