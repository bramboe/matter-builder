set(requires mb_core mb_driver esp_matter nvs_flash esp_driver_gpio esp_driver_ledc esp_driver_i2c esp_driver_rmt esp_driver_uart esp_adc
    esp_timer bt esp_netif lwip)
if(CONFIG_OPENTHREAD_ENABLED)
    list(APPEND requires openthread)
endif()
# Bluetooth (listening, and a device to send commands to) only where the chip
# has room for it: without it, ble_none.cpp answers for both
if(CONFIG_BT_ENABLED)
    set(bluetooth "ble_scan.cpp" "ble_device.cpp" "ble_setup.cpp")
else()
    set(bluetooth "ble_none.cpp")
endif()
idf_component_register(
    SRCS "app_main.cpp" "io.cpp" "matter_device.cpp" "ir.cpp" "components_registry.cpp" "rules.cpp" "led_strip.cpp" "measurements.cpp" "extra_types.cpp" "air_sensors.cpp" "air_profile.cpp" "display.cpp"
         "third_party/sensirion_gas_index/sensirion_gas_index_algorithm.c" ${bluetooth}
    INCLUDE_DIRS "."
    REQUIRES ${requires}
)
target_compile_options(${COMPONENT_LIB} PRIVATE "-DCHIP_HAVE_CONFIG_H")

# The settings page, sent gzip-compressed: over Thread every kilobyte counts
set(page "${CMAKE_CURRENT_SOURCE_DIR}/../web/generic.html")
set(page_gz "${CMAKE_CURRENT_BINARY_DIR}/generic.html.gz")
add_custom_command(OUTPUT "${page_gz}"
    COMMAND gzip -9 -n -c "${page}" > "${page_gz}"
    DEPENDS "${page}"
    VERBATIM)
add_custom_target(generic_page_gz DEPENDS "${page_gz}")
target_add_binary_data(${COMPONENT_LIB} "${page_gz}" BINARY DEPENDS generic_page_gz)

# A project generated from a spec (tools/mb_generate.py) carries the spec
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/spec.yaml")
    target_add_binary_data(${COMPONENT_LIB} "${CMAKE_CURRENT_SOURCE_DIR}/spec.yaml" TEXT)
endif()
