# What every Matter Builder app shares: settings page server, HTTP API,
# program tokens, boot guard, console, pairing code, and the network (Thread
# or Wi-Fi) with configuration mode and the setup access point (mb_core.h).
set(srcs "mb_core.cpp" "boot_guard.cpp" "commands.cpp" "http_api.cpp" "program_access.cpp" "setup_code.cpp"
    "matter_info.cpp" "fabric_health.cpp" "matter_thread.cpp" "device_status.cpp" "log_buffer.cpp" "config_mode.cpp" "setup_dns.cpp")
set(requires nvs_flash console esp_timer app_update esp_app_format esp_http_server esp_driver_gpio mbedtls
    esp_matter esp_netif esp_event esp_http_client esp_wifi mdns spi_flash json)
# The network: Thread (ESP32-C6, ESP32-H2) or Wi-Fi (every other chip, and
# the C6 when Wi-Fi was chosen)
if(CONFIG_OPENTHREAD_ENABLED)
    list(APPEND srcs "net_thread.cpp" "thread_dataset.cpp")
    list(APPEND requires openthread)
else()
    list(APPEND srcs "net_wifi.cpp")
endif()

# The icons browsers ask every device page for (/favicon.ico, /apple-touch-icon.png),
# made from the Matter Builder app icon (BRANDING.md)
idf_component_register(
    SRCS ${srcs}
    INCLUDE_DIRS "include"
    REQUIRES ${requires}
    EMBED_FILES "web_icons/favicon.png" "web_icons/apple-touch-icon.png"
)
target_compile_options(${COMPONENT_LIB} PRIVATE "-DCHIP_HAVE_CONFIG_H")
