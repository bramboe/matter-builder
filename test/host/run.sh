#!/bin/sh
# Build and run the host tests (no ESP-IDF needed).
set -eu
cd "$(dirname "$0")"
mkdir -p build
${CXX:-c++} -std=c++17 -Wall -Wextra -Werror -O1 -fsanitize=address,undefined \
    -I ../../components/octo_protocol/include \
    ../../components/octo_protocol/octo_protocol.cpp test_protocol.cpp \
    -o build/test_protocol
./build/test_protocol
${CXX:-c++} -std=c++17 -Wall -Wextra -Werror -O1 -fsanitize=address,undefined \
    -I ../../components/mb_core/include \
    test_fabric_health.cpp \
    -o build/test_fabric_health
./build/test_fabric_health
${CXX:-c++} -std=c++17 -Wall -Wextra -Werror -O1 -fsanitize=address,undefined \
    -I ../../firmware/generic/main \
    test_air_parse.cpp \
    -o build/test_air_parse
./build/test_air_parse
${CXX:-c++} -std=c++17 -Wall -Wextra -Werror -O1 -fsanitize=address,undefined \
    -I ../../firmware/generic/main test_air_profile.cpp -o build/test_air_profile
./build/test_air_profile
${CXX:-c++} -std=c++17 -Wall -Wextra -Werror -O1 -fsanitize=address,undefined \
    -I ../../components/octo_core test_bed_format.cpp -o build/test_bed_format
./build/test_bed_format
