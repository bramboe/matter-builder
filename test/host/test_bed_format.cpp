#include "append_format.h"

#include <cassert>
#include <string>

int main() {
    for (size_t size : {0, 1, 254, 255, 256, 257, 512, 2048}) {
        const std::string field(size, 'x');
        std::string out = "prefix";
        bed_link::appendf(out, "%s", field.c_str());
        assert(out == "prefix" + field);
    }
    const std::string payload(233, 'x');
    std::string json = "{\"beds\":[";
    for (int i = 0; i < 2; ++i) {
        bed_link::appendf(json, "%s{\"data\":\"%s\",\"link_s\":%d,\"ack_s\":%d,\"last_reason\":%d}",
                          i ? "," : "", payload.c_str(), 86400, 25, 19);
    }
    json += "]}";
    const std::string bed = "{\"data\":\"" + payload + "\",\"link_s\":86400,\"ack_s\":25,\"last_reason\":19}";
    assert(json == "{\"beds\":[" + bed + "," + bed + "]}");
}
