"""Rain, wind and thunder."""

from __future__ import annotations

import numpy as np

from dsp import (
    SAMPLE_RATE_HZ, TWO_PI, axis, band, causal, decay, drift, fade_ends, heavy_tail, highpass, lowpass,
    moving, noise, outdoors, profile, resonance, samples, saturate, scatter, shape, unit_peak, unit_rms,
)

SPEED_OF_SOUND = 343.0

# --- Thunder -----------------------------------------------------------------
# A lightning channel is kilometres of crooked spark. Every few metres of it emits
# one N-shaped pressure pulse at the same instant; the ones nearby arrive first as
# the clap, the far ones over the next seconds as the rumble. Air dulls long paths.

CHANNEL_STEP_METRES = 3.0
CHANNEL_HEIGHT_METRES = 2600.0
CHANNEL_CLOUD_RUN_METRES = 3800.0
BRANCHES = 6
KINK_STEPS = 60
KINK_SPREAD = 0.95
BRANCH_METRES = 500.0
AIR_BINS = 14
# Strike distance per variant: overhead crack first, long rolling rumble last.
THUNDER_DISTANCES_METRES = (180.0, 340.0, 620.0, 1300.0)
THUNDER_SECONDS = 10.5
# Lifts the rumble under the clap, as an ear (or a recorder's limiter) does.
RUMBLE_LIFT = 0.55


def crooked_path(rng, start, heading, metres):
    count = int(metres / CHANNEL_STEP_METRES)
    # Long kinks swing whole reaches square-on to the ear: each is a separate clap.
    corners = rng.standard_normal((count // KINK_STEPS + 2, 3)) * KINK_SPREAD
    turn = corners[np.arange(count) // KINK_STEPS]
    steps = heading + turn + rng.standard_normal((count, 3)) * 0.55
    steps /= np.linalg.norm(steps, axis=1, keepdims=True)
    return start + np.cumsum(steps * CHANNEL_STEP_METRES, axis=0), steps


def thunder(rng, variant):
    distance = THUNDER_DISTANCES_METRES[variant]
    trunk = crooked_path(rng, np.array([distance, 0.0, 0.0]), np.array([0.1, 0.0, 1.0]), CHANNEL_HEIGHT_METRES)
    angle = rng.uniform(0, TWO_PI)
    parts = [(trunk, 1.0), (crooked_path(rng, trunk[0][-1], np.array([np.cos(angle), np.sin(angle), 0.1]),
                                         CHANNEL_CLOUD_RUN_METRES), 0.9)]
    for _ in range(BRANCHES):
        at = trunk[0][rng.integers(20, len(trunk[0]) - 20)]
        parts.append((crooked_path(rng, at, np.append(rng.uniform(-1, 1, 2), -0.5), BRANCH_METRES), 0.4))

    count = samples(THUNDER_SECONDS)
    nearest = min(float(np.min(np.linalg.norm(p[0], axis=1))) for p, _ in parts)
    trains = np.zeros((AIR_BINS, count))
    reach = np.geomspace(nearest, nearest + SPEED_OF_SOUND * THUNDER_SECONDS, AIR_BINS + 1)
    for (points, steps), level in parts:
        range_metres = np.linalg.norm(points, axis=1)
        # A pulse is loudest square-on to its bit of channel.
        square_on = 1 - np.abs(np.sum(points * steps, axis=1) / range_metres) ** 2
        start = ((range_metres - nearest) / SPEED_OF_SOUND * SAMPLE_RATE_HZ).astype(int) + samples(0.02)
        gain = level * (0.15 + square_on) * nearest / range_metres * np.exp(0.5 * rng.standard_normal(len(points)))
        bins = np.clip(np.searchsorted(reach, range_metres) - 1, 0, AIR_BINS - 1)
        keep = start < count
        np.add.at(trains, (bins[keep], start[keep]), gain[keep])

    out = np.zeros(count)
    for index, train in enumerate(trains):
        length = samples(rng.uniform(0.004, 0.011))
        pulse = np.linspace(1, -1, length)
        blast = np.fft.irfft(np.fft.rfft(train, 2 * count) * np.fft.rfft(pulse, 2 * count))[:count]
        out += causal(blast, lowpass(7500 * (nearest / reach[index]) ** 0.9 * (300 / nearest) ** 0.4, 1))

    # Close strikes tear the air for an instant before the clap lands.
    tear = noise(count, rng, highpass(1800, 1)) * decay(count, 0.09, 0.004) * (0.4 + 0.6 * np.abs(drift(count, rng, 60)))
    out = unit_peak(out) + 0.5 * min(1.0, 200 / distance) * unit_peak(tear)
    out = outdoors(out, rng, mix=0.55, rt60=5.0, dark_hz=650, predelay=0.12)
    out = causal(out, highpass(28, 2))

    level = np.sqrt(np.convolve(out**2, np.ones(samples(0.15)) / samples(0.15), "same"))
    level = np.maximum(level / level.max(), 0.01)
    out = saturate(out * level ** -RUMBLE_LIFT, 1.8)
    return fade_ends(out, end=2.0)


# --- Rain --------------------------------------------------------------------
# Thousands of small splats a second over the wash of everything further away. The
# loudest drops are capped: heard one by one they read as ticks, not as rain.


def drop_grain(rng):
    count = samples(rng.uniform(0.004, 0.018))
    splat = causal(rng.standard_normal(count) * decay(count, rng.uniform(0.0005, 0.002), 0.0002),
                   band(rng.uniform(900, 3000), rng.uniform(6000, 15000), 1))
    hz = rng.uniform(1400, 7000)
    ring = np.sin(TWO_PI * hz * axis(count) * (1 + axis(count) * 9)) * decay(count, rng.uniform(0.001, 0.004), 0.0004)
    return unit_rms(splat) + rng.uniform(0, 0.8) * unit_rms(ring)


RAIN_SECONDS = 14.0
RAIN_WASH = profile({50: -14, 125: -7, 250: -4, 500: -1, 1000: 0, 2000: -1, 4000: -3, 8000: -5, 16000: -12})


def rain(rng, _variant):
    count = samples(RAIN_SECONDS)
    bank = [drop_grain(rng) for _ in range(48)]
    gust = 1 + 0.14 * drift(count, rng, 0.35)
    shared = unit_rms(noise(count, rng, RAIN_WASH))
    out = []
    for _ in range(2):
        wash = 0.45 * shared + 0.75 * noise(count, rng, RAIN_WASH)
        near = unit_rms(scatter(count, rng, 2600, bank, heavy_tail(rng, 0.7, 2.6)))
        far = unit_rms(scatter(count, rng, 14000, bank, heavy_tail(rng, 0.5, 2.0)))
        # Distance and wet ground take the sizzle off the splats.
        splats = unit_rms(shape(0.55 * far + 0.45 * near, lowpass(3000, 1)))
        out.append(gust * (wash + 0.6 * splats))
    return np.stack(out)


# --- Wind --------------------------------------------------------------------
# Wind is heard through what it blows past: its level climbs steeply with speed, its
# colour brightens, and any edge whistles at a pitch that follows the gusts.


def wind(rng, seconds, gust_hz, gustiness, corner_hz, whistles, air=0.0):
    count = samples(seconds)
    channels = []
    speed_shared = drift(count, rng, gust_hz)
    for _ in range(2):
        speed = 1 + gustiness * (0.75 * speed_shared + 0.25 * drift(count, rng, gust_hz * 2)) \
            + 0.06 * drift(count, rng, 3)
        speed = np.maximum(speed, 0.2)

        def curve(f, t):
            v = speed[min(samples(t), count - 1)]
            body = 1 / np.sqrt(1 + (f / (corner_hz * v**1.6)) ** 2.6) * highpass(45, 2)(f)
            total = body + air * v * band(1500, 7000, 1)(f) * 0.05
            for hz, width, level in whistles:
                total = total + level * v**2.5 * resonance(hz * v**0.8, width)(f)
            return total * v**2.2

        source = noise(count, rng, lambda f: 1 / np.sqrt(np.maximum(f, 20) / 20))
        channels.append(moving(source, curve, 2048))
    return np.stack(channels)


def gale(rng, _variant):
    return wind(rng, 16, 0.4, 0.42, 420, [(310, 40, 0.5), (520, 50, 0.35), (890, 70, 0.14)], air=1.6)


def high_wind(rng, _variant):
    return wind(rng, 16, 0.2, 0.3, 300, [(420, 90, 0.10), (700, 130, 0.05)], air=0.6)


def snow_wind(rng, _variant):
    # Snowfall swallows the low rush and leaves a thin, hollow moan.
    hollow = wind(rng, 16, 0.22, 0.34, 240, [(560, 38, 0.45), (830, 45, 0.32), (1240, 60, 0.12)], air=0.4)
    count = hollow.shape[1]
    grains = [causal(rng.standard_normal(90) * decay(90, 0.0006), highpass(4500, 1)) for _ in range(12)]
    hiss = np.stack([unit_rms(scatter(count, rng, 3500, grains, heavy_tail(rng, 0.6, 2.5))) for _ in range(2)])
    return hollow / np.sqrt(np.mean(hollow**2)) + 0.045 * hiss
