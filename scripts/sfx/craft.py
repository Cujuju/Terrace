"""Machines and boats: helicopter, saucers, oars."""

from __future__ import annotations

import numpy as np

from dsp import (
    SAMPLE_RATE_HZ, TWO_PI, axis, band, causal, decay, drift, fade_ends, formants, heavy_tail, highpass, line,
    lowpass, noise, outdoors, place, profile, samples, saturate, scatter, solid_modes, struck, sweep, unit_peak, unit_rms,
)
from hazards import blast, falling_rock
from nature import splash

# --- Helicopter --------------------------------------------------------------

ROTOR_BLADES = 4
ROTOR_REVS_PER_SECOND = 4.82
TAIL_REVS_PER_SECOND = 23.4
TAIL_BLADES = 4
ROTOR_LOOP_REVS = 32


def rotor(rng, _variant):
    """Blade slap at the blade-pass rate over the tail rotor's buzz and turbine whine."""
    count = samples(ROTOR_LOOP_REVS / ROTOR_REVS_PER_SECOND)
    beats = ROTOR_LOOP_REVS * ROTOR_BLADES
    turn = np.arange(count) / count
    out = np.zeros(count)
    size = samples(0.05)
    for beat in range(beats):
        # Each blade is a little different, so the pattern repeats per turn, not per blade.
        level = (1.0, 0.82, 0.93, 0.78)[beat % ROTOR_BLADES] * rng.uniform(0.92, 1.08)
        t = axis(size)
        thump = -np.sin(TWO_PI * 62 * t) * decay(size, 0.012, 0.003)
        crack = causal(rng.standard_normal(size) * decay(size, 0.0035, 0.0006), band(250, 2600, 1))
        place(out, level * (thump + 0.42 * unit_peak(crack)), beat / beats * count / SAMPLE_RATE_HZ)
    chop = (0.5 + 0.5 * np.cos(TWO_PI * beats * turn)) ** 2
    wash = noise(count, rng, profile({40: -3, 100: 0, 300: -5, 1000: -12, 4000: -22, 12000: -36})) * (0.3 + 0.9 * chop)
    tail_cycles = round(TAIL_REVS_PER_SECOND * TAIL_BLADES * count / SAMPLE_RATE_HZ)
    tail = sum(np.sin(TWO_PI * tail_cycles * k * turn + k) / k**1.1 for k in range(1, 9))
    whine = sum(level * np.sin(TWO_PI * round(hz * count / SAMPLE_RATE_HZ) * turn) for hz, level in ((2350, 0.5), (4120, 0.3), (6900, 0.12)))
    whine = whine * (1 + 0.1 * drift(count, rng, 5)) + 0.9 * noise(count, rng, band(1800, 7500, 1))
    return out + 0.17 * wash + 0.075 * tail + 0.016 * whine


# --- Saucers -----------------------------------------------------------------

HUM_SECONDS = 8.0


def saucer_hum(rng, _variant):
    """No real thing to copy: a heavy field coil, beating against itself."""
    count = samples(HUM_SECONDS)
    turn = np.arange(count) / count

    def tone(hz):
        return np.sin(TWO_PI * round(hz * HUM_SECONDS) * turn + rng.uniform(0, TWO_PI))

    coil = sum(tone(hz) * level for hz, level in ((58, 1), (58.75, 0.9), (116.5, 0.6), (174.5, 0.45), (175.4, 0.4), (291, 0.2), (408, 0.14)))
    pulse = 1 + 0.35 * np.sin(TWO_PI * 6 * HUM_SECONDS * turn)
    warble = np.sin(TWO_PI * round(655 * HUM_SECONDS) * turn + 9 * np.sin(TWO_PI * 5 * turn) + 2.2 * np.sin(TWO_PI * 46 * turn))
    air = noise(count, rng, band(500, 4200, 1)) * (0.5 + 0.5 * np.sin(TWO_PI * 6 * HUM_SECONDS * turn)) ** 2
    return coil * pulse + 0.11 * warble + 0.16 * air


def laser(rng, variant):
    """A bolt of ionised air: whip-crack edge, then a tearing downward shriek."""
    count = samples(0.55)
    hz = line(count, [(0, 3400 - 300 * variant), (0.12, 1500), (0.45, 520), (1, 190)])
    carrier = sweep(hz + 0.45 * hz * sweep(np.full(count, 71.0 + 13 * variant)))
    arc = noise(count, rng, band(900, 9000, 1)) * (0.4 + 0.6 * np.abs(sweep(np.full(count, 58.0))))
    snap = causal(rng.standard_normal(count) * decay(count, 0.004, 0.0002), highpass(700, 1))
    body = (0.7 * carrier + 0.35 * arc) * decay(count, 0.12, 0.002)
    return fade_ends(outdoors(saturate(body + 0.9 * unit_peak(snap), 1.8), rng, 0.35, 0.9, 2600), end=0.15)


def crash(rng, variant):
    count = samples(3.6)
    out = blast(count, rng, 0.75, 46 + 6 * variant, 1900)
    panels = np.zeros(count)
    for _ in range(16):
        size = samples(0.7)
        hit = struck(size, rng, solid_modes(rng, rng.uniform(260, 1200), 9, rng.uniform(0.08, 0.3), 0.45), 0.5, 7000)
        start = samples(0.08 + rng.exponential(0.45))
        if start + size < count:
            panels[start : start + size] += hit * rng.uniform(0.2, 1)
    rocks = falling_rock(count, rng, 30, line(count, [(0, 0), (0.12, 0.6), (0.3, 1), (1, 0)]), 200, 1500)
    out = out + 0.22 * unit_peak(panels) + 0.12 * unit_peak(rocks)
    return fade_ends(saturate(outdoors(out, rng, 0.4, 2.2, 900, 0.08), 2.0), end=0.9)


def splashdown(rng, variant):
    count = samples(3.4)
    out = causal(blast(count, rng, 0.45, 42, 700), lowpass(900, 1))
    for at, level in ((0.03, 1.0), (0.35, 0.7), (0.8, 0.4)):
        burst = splash(rng, variant)
        slow = np.interp(np.arange(int(burst.size * 1.8)) / 1.8, np.arange(burst.size), burst)
        end = min(count, samples(at) + slow.size)
        out[samples(at) : end] += level * slow[: end - samples(at)]
    steam = noise(count, rng, highpass(2200, 1)) * line(count, [(0, 0), (0.15, 0.5), (0.35, 1), (1, 0)])
    return fade_ends(outdoors(out + 0.09 * steam, rng, 0.3, 1.8, 1500), end=0.8)


# --- Boats -------------------------------------------------------------------


def creak(rng, seconds, hz_from, hz_to, wood_hz):
    """Wood binding and slipping: a train of tiny knocks fast enough to have a pitch."""
    count = samples(seconds)
    rate = line(count, [(0, hz_from), (0.6, hz_to), (1, hz_from * 0.8)]) * (1 + 0.12 * drift(count, rng, 20))
    phase = np.cumsum(rate) / SAMPLE_RATE_HZ
    slips = (np.diff(np.floor(phase), prepend=0) > 0) * np.exp(0.35 * rng.standard_normal(count))
    body = formants(slips + 0.002 * rng.standard_normal(count), [(wood_hz, 90, 1), (wood_hz * 2.2, 160, 0.6), (wood_hz * 4.1, 300, 0.3)])
    return unit_peak(body * np.sin(np.pi * np.linspace(0, 1, count)) ** 0.6)


STROKES = 4
STROKE_SECONDS = 2.4


def rowing(rng, _variant):
    """Oars biting, pulling and dripping, with the hull working in between."""
    out = np.zeros(samples(STROKES * STROKE_SECONDS))
    lapping = noise(out.size, rng, profile({60: -8, 200: -2, 500: 0, 1200: -5, 4000: -14, 10000: -26}))
    out += 0.055 * lapping * (1 + 0.5 * drift(out.size, rng, 2))
    for stroke in range(STROKES):
        at = stroke * STROKE_SECONDS
        for oar in range(3):
            place(out, rng.uniform(0.2, 0.4) * splash(rng, oar), at + 0.05 * oar + rng.uniform(0, 0.04))
        size = samples(1.0)
        pull = noise(size, rng, band(250, 1700, 1)) * line(size, [(0, 0), (0.35, 1), (1, 0)]) * (1 + 0.5 * drift(size, rng, 14))
        place(out, 0.10 * pull, at + 0.2)
        place(out, 0.20 * creak(rng, 0.7, 38, 74, rng.uniform(330, 430)), at + 0.25)
        place(out, 0.12 * creak(rng, 0.4, 60, 45, rng.uniform(520, 640)), at + 1.35)
        knock = struck(samples(0.15), rng, solid_modes(rng, 210, 5, 0.03), 0.4, 2500)
        place(out, 0.28 * unit_peak(knock), at + 1.25 + rng.uniform(0, 0.05))
    return out


def sea_battle(rng, _variant):
    """Hulls and shields struck, blades ringing, arrows over it all."""
    out = np.zeros(samples(10))
    for _ in range(26):
        size = samples(0.4)
        blow = struck(size, rng, solid_modes(rng, rng.uniform(110, 300), 7, 0.05, 0.7), 0.7, 3200)
        place(out, rng.uniform(0.3, 1) * unit_peak(blow), rng.uniform(0, 10))
    for _ in range(15):
        size = samples(1.0)
        ring = struck(size, rng, solid_modes(rng, rng.uniform(1100, 2300), 9, rng.uniform(0.10, 0.28), 0.35), 0.9, 11000)
        place(out, rng.uniform(0.1, 0.3) * unit_peak(ring), rng.uniform(0, 10))
    for _ in range(12):
        size = samples(0.45)
        flight = noise(size, rng, band(1300, 4600, 1)) * np.sin(np.pi * np.linspace(0, 1, size)) ** 3
        place(out, rng.uniform(0.02, 0.06) * flight, rng.uniform(0, 10))
    out = outdoors(out, rng, 0.3, 1.2, 2200, 0.03, circular=True)
    return out + 0.05 * noise(out.size, rng, profile({60: -8, 200: -2, 500: 0, 1200: -5, 4000: -14, 10000: -26}))
