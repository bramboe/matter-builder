#pragma once

#include <cstdint>
#include "driver/i2c_master.h"

namespace measurements {

void register_types();
i2c_master_bus_handle_t i2c_bus(int sda, int scl);  // shared by connections on the same pins
i2c_master_dev_handle_t i2c_device(int sda, int scl, uint8_t address, uint32_t speed_hz = 100000);
uint8_t sensirion_crc(const uint8_t* word);

}  // namespace measurements
