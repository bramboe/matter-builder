"""Network diagnostics from recorded device samples."""
import time


def grown(samples, key, parent=None):
    """How much a counter of the device grew over the samples (restarts reset it)."""
    total, previous, previous_up = 0, None, None
    for sample in samples:
        net = sample.get("net") or {}
        value = (net.get(parent) or {}).get(key) if parent else net.get(key)
        up = sample.get("uptime")
        if not isinstance(value, (int, float)):
            continue
        if previous is not None and up is not None and previous_up is not None and up >= previous_up:
            total += max(0, value - previous)
        previous, previous_up = value, up
    return total


def restarts(samples):
    ups = [s["uptime"] for s in samples if s.get("ok") and isinstance(s.get("uptime"), (int, float))]
    return sum(1 for a, b in zip(ups, ups[1:]) if b < a)


def crashes(samples):
    """Restarts in the samples that were a crash or a watchdog, not an update or a power cut."""
    count, previous = 0, None
    for sample in samples:
        up = sample.get("uptime") if sample.get("ok") else None
        if not isinstance(up, (int, float)):
            continue
        if previous is not None and up < previous and sample.get("reset") in ("crash", "watchdog"):
            count += 1
        previous = up
    return count


def kb(size):
    return f"{size / 1024:.0f} KB" if size >= 10240 else f"{size / 1024:.1f} KB"


def memory_link(ok):
    """The device's memory over the day: how low it got, fragmentation, the
    tightest task stack and crashes. None when the firmware does not say."""
    with_memory = [s for s in ok if isinstance(s.get("heap_min"), int)]
    if not with_memory:
        return None
    # Since its last restart only: the lowest point is counted from each
    # start, and a restart (an update, say) begins with a clean slate
    start = 0
    for i in range(1, len(with_memory)):
        before, now = with_memory[i - 1].get("uptime"), with_memory[i].get("uptime")
        if isinstance(before, (int, float)) and isinstance(now, (int, float)) and now < before:
            start = i
    with_memory = with_memory[start:]
    last = with_memory[-1]
    lowest = min(s["heap_min"] for s in with_memory)
    block, free = last.get("heap_block"), last.get("heap")
    stacks = last.get("stacks") or {}
    task, left = min(stacks.items(), key=lambda item: item[1]) if stacks else (None, None)
    crashed = crashes(ok)
    name = "Device memory"
    if left is not None and left < 256:
        return {"name": name, "state": "bad",
                "text": f"The task “{task}” has only {left} bytes of stack left: a crash is close. Please report this."}
    if lowest < 8192:
        return {"name": name, "state": "bad",
                "text": f"Almost out of memory: {kb(lowest)} free at its lowest. It may restart by itself; fewer connections help."}
    if crashed >= 2:
        return {"name": name, "state": "bad", "text": f"Restarted after a crash {crashed}× in the last day."}
    if left is not None and left < 768:
        return {"name": name, "state": "warn", "text": f"The task “{task}” is low on stack ({left} bytes left)."}
    if lowest < 20480:
        return {"name": name, "state": "warn", "text": f"Memory ran low: {kb(lowest)} free at its lowest."}
    if isinstance(block, int) and isinstance(free, int) and block < 12288 and block < free // 3:
        return {"name": name, "state": "warn",
                "text": f"Memory is fragmented: {kb(free)} free, but the largest piece is {kb(block)}. A restart tidies it."}
    if crashed:
        return {"name": name, "state": "warn", "text": "Restarted after a crash once in the last day."}
    detail = f"; tightest stack: {task}, {kb(left)} left" if task else ""
    return {"name": name, "state": "ok", "text": f"{kb(free) if isinstance(free, int) else kb(lowest)} free, {kb(lowest)} at its lowest{detail}."}


def controllers_link(ok):
    """Paired is not the same as connected: a controller that is paired but
    holds no connection is what Apple Home shows as "No Response". None when
    the firmware does not say."""
    with_matter = [s for s in ok if isinstance(s.get("matter"), dict) and isinstance(s["matter"].get("fabrics"), int)]
    if not with_matter:
        return None
    last = with_matter[-1]["matter"]
    fabrics, connected = last["fabrics"], last.get("connected") or 0
    name = "Matter controllers"
    if fabrics == 0:
        return {"name": name, "state": "unknown", "text": "Not paired with a controller yet."}
    # How long none has been connected: the checks in a row that say so
    silent = 0
    for sample in reversed(with_matter):
        if (sample["matter"].get("connected") or 0) > 0 or not sample["matter"].get("fabrics"):
            break
        silent += 1
    plural = "s" if fabrics != 1 else ""
    if connected == 0 and silent >= 2:
        since = clock_text(with_matter[-silent]["t"])
        return {"name": name, "state": "warn",
                "text": f"Paired with {fabrics} controller{plural}, but none has been connected since {since} "
                        "(Apple Home shows that as “No Response”). Check the controller, or its way to this device."}
    if connected == 0:
        return {"name": name, "state": "ok", "text": f"Paired with {fabrics} controller{plural}; none connected at this moment."}
    return {"name": name, "state": "ok", "text": f"{connected} of {fabrics} controller{plural} connected."}


def clock_text(t):
    return time.strftime("%H:%M", time.localtime(t))


def health_verdict(samples, others_down=False):
    """Per link: "ok", "warn" or "bad" with a sentence; and one summary up top."""
    if not samples:
        return {"summary": "No measurements yet: the first one comes within five minutes.", "state": "unknown",
                "links": []}
    ok = [s for s in samples if s.get("ok")]
    latest, last_ok = samples[-1], (ok[-1] if ok else None)
    net = (last_ok or {}).get("net") or {}
    thread = net.get("kind", "thread") == "thread"
    links = []

    # 1. The device and its own network
    detaches, changes = grown(ok, "detaches"), grown(ok, "parent_changes")
    rebooted = restarts(ok)
    if not net:
        links.append({"name": "Device", "state": "unknown",
                      "text": "This firmware does not report its network yet (update it for network health)."})
    elif thread:
        parent = net.get("parent") or {}
        rssi = parent.get("rssi")
        tx, retry = grown(ok, "tx"), grown(ok, "tx_retry")
        name = "Device ↔ Thread mesh"
        if not net.get("attached"):
            links.append({"name": name, "state": "bad", "text": "Not connected to the Thread network."})
        elif (isinstance(rssi, int) and rssi < -85) or parent.get("lqi_in", 3) <= 1:
            links.append({"name": name, "state": "warn",
                          "text": f"Weak signal to its parent ({rssi} dBm). A mains-powered Thread device closer by helps."})
        elif detaches >= 3 or changes >= 6:
            links.append({"name": name, "state": "warn",
                          "text": "Unstable: " + " and ".join(x for x in (f"lost the network {detaches}×" if detaches else "",
                                                                     f"changed parent {changes}×" if changes else "") if x)
                                  + " in the last day."})
        elif tx > 200 and retry / tx > 0.3:
            links.append({"name": name, "state": "warn",
                          "text": f"Busy radio: {round(100 * retry / tx)} % of messages needed a retry."})
        else:
            role = net.get("role", "")
            detail = (f"signal to its parent {rssi} dBm" if role == "child" and isinstance(rssi, int)
                      else f"{net.get('neighbors', 0)} neighbours" if role in ("router", "leader") else "connected")
            links.append({"name": name, "state": "ok", "text": f"{role.capitalize() or 'Connected'}, {detail}."})
        # 2. The way out of the mesh: the border router
        name = "Thread mesh ↔ border router"
        routers = net.get("border_routers", 0)
        if net.get("attached") is False:
            links.append({"name": name, "state": "unknown", "text": "Not known while the device is off the network."})
        elif not net.get("route") or not net.get("omr"):
            links.append({"name": name, "state": "bad",
                          "text": "No border router offers a way to your home network. Check your Apple TV, HomePod, Nest Hub or Home Assistant's border router."})
        elif net.get("srp") not in (None, "Registered"):
            links.append({"name": name, "state": "warn",
                          "text": f"Not registered with the border router (SRP: {net.get('srp')}): Matter controllers may not find it."})
        else:
            links.append({"name": name, "state": "ok",
                          "text": f"Way out through {routers} border router{'s' if routers != 1 else ''}"
                                  + (" (no backup if it goes down)." if routers == 1 else ".")})
    else:
        rssi = net.get("rssi")
        name = "Device ↔ Wi-Fi"
        if not net.get("attached"):
            links.append({"name": name, "state": "bad", "text": "Not connected to Wi-Fi."})
        elif isinstance(rssi, int) and rssi < -80:
            links.append({"name": name, "state": "bad" if rssi < -87 else "warn",
                          "text": f"Weak Wi-Fi signal ({rssi} dBm): move it or the access point closer."})
        elif detaches >= 3 or grown(ok, "disconnects") >= 3:
            links.append({"name": name, "state": "warn",
                          "text": f"Lost Wi-Fi {grown(ok, 'disconnects')}× in the last day."})
        else:
            links.append({"name": name, "state": "ok",
                          "text": f"Signal {rssi} dBm." if isinstance(rssi, int) else "Connected."})
    if rebooted:
        links[0] = dict(links[0], note=f"Restarted {rebooted}× in the last day.")
    controllers = controllers_link(ok)
    if controllers:
        links.append(controllers)
    memory = memory_link(ok)
    if memory:
        links.append(memory)

    # 3. From there to Matter Builder
    rtts = sorted(s["rtt"] for s in ok if "rtt" in s)
    median = rtts[len(rtts) // 2] if rtts else None
    ratio = len(ok) / len(samples)
    name = ("Border router" if thread else "Wi-Fi") + " ↔ Matter Builder"
    text = f"Answered {len(ok)} of {len(samples)} checks in the last day" + (f", typically in {median} ms." if median else ".")
    # The longest stretch without answers (not the one going on now: the summary says that)
    gap, run = None, []
    for sample in samples:
        if not sample.get("ok"):
            run.append(sample["t"])
            continue
        if len(run) >= 2 and (gap is None or sample["t"] - run[0] > gap[1]):
            gap = (run[0], sample["t"] - run[0])
        run = []
    if gap:
        text += f" Unreachable for {round(gap[1] / 60)} min from {clock_text(gap[0])}."
    links.append({"name": name, "state": "bad" if ratio < 0.8 else "warn" if ratio < 0.95 or (median or 0) > 3000 else "ok",
                  "text": text})

    # The summary: where to look first
    if not latest.get("ok"):
        since = latest["t"]
        for sample in reversed(samples):
            if sample.get("ok"):
                break
            since = sample["t"]
        summary = f"Not heard from since {clock_text(since)}."
        if others_down and thread:
            summary += " Your other Thread devices do not answer either: most likely the border router or the Thread network, not this device."
        elif memory and memory["state"] == "bad":
            summary += " The last time it answered it was almost out of memory: it may have stopped by itself. Power it off and on."
        elif last_ok and all(link["state"] == "ok" for link in links[:-1]):
            summary += (" The last time it answered, its network was fine: most likely it has no power"
                        + (", or the border router is down." if thread else ", or Wi-Fi is down."))
        state = "bad"
    else:
        worst = next((link for level in ("bad", "warn") for link in links if link["state"] == level), None)
        summary = worst["text"] if worst else (
            f"Fine now. It was unreachable for {round(gap[1] / 60)} min from {clock_text(gap[0])}." if gap else "All fine.")
        state = worst["state"] if worst else "ok"
    return {"summary": summary, "state": state, "links": links, "kind": "thread" if thread else "wifi"}
