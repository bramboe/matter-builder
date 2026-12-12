#include "air_profile.h"
#include <cassert>
int main() {
    air_profile::Settings profile;
    assert(profile.valid() && !profile.dark(0));
    profile.start = 22;
    profile.end = 7;
    for (int h = 0; h < 24; ++h) assert(profile.dark(h) == (h >= 22 || h < 7));
    profile.start = 4;
    assert(profile.dark(4) && !profile.dark(7) && !profile.dark(1));
    profile.start = 24;
    assert(!profile.valid());
    profile.start = 0;
    profile.indicator = 3;
    assert(!profile.valid());
    profile.indicator = 2;
    profile.threshold = 0;
    assert(!profile.valid());
}
