#pragma once

#include <cstdarg>
#include <cstdio>
#include <string>

namespace bed_link {

// Most lines fit on the stack. A long name or extra diagnostics must never
// truncate a JSON object. Format into separate storage before modifying out.
__attribute__((format(printf, 2, 3))) inline void appendf(std::string& out, const char* fmt, ...) {
    char buf[256];
    va_list args;
    va_start(args, fmt);
    const int size = std::vsnprintf(buf, sizeof(buf), fmt, args);
    va_end(args);
    if (size < 0) return;
    if (static_cast<size_t>(size) < sizeof(buf)) {
        out.append(buf, size);
        return;
    }

    std::string line(static_cast<size_t>(size) + 1, '\0');
    va_start(args, fmt);
    const int written = std::vsnprintf(&line[0], line.size(), fmt, args);
    va_end(args);
    if (written == size) out.append(line, 0, size);
}

}  // namespace bed_link
