"""Water, birds and insects."""

from __future__ import annotations

import numpy as np

from dsp import (
    TWO_PI, axis, band, causal, decay, drift, fade_ends, heavy_tail, highpass, line, lowpass, moving, noise,
    outdoors, pan, place, profile, samples, scatter, unit_peak, unit_rms,
)
from hazards import bubble_grain

# --- Water -------------------------------------------------------------------

SURF_SECONDS = 26.0
SURF_WAVES = 4


def surf(rng, _variant):
    """Each wave draws up, breaks across the listener, then fizzes back down the sand."""
    count = samples(SURF_SECONDS)
    foam_bank = [bubble_grain(rng, 1500, 9000, 6) for _ in range(40)]
    out = 0.16 * np.stack([noise(count, rng, profile({40: -4, 120: 0, 400: -5, 1500: -12, 6000: -24, 14000: -36})) for _ in range(2)])
    size = samples(11)
    for index in range(SURF_WAVES):
        strength = rng.uniform(0.7, 1.15)
        crash = rng.uniform(0.25, 0.32)
        level = line(size, [(0, 0), (crash * 0.75, 0.16), (crash, 1), (crash + 0.12, 0.62), (0.65, 0.2), (1, 0)])
        bright = line(size, [(0, 180), (crash * 0.75, 420), (crash, 2600), (crash + 0.15, 1900), (0.7, 1400), (1, 900)])
        floor = line(size, [(0, 40), (crash, 45), (0.6, 420), (1, 900)])
        fizz = line(size, [(0, 0), (crash, 0.1), (crash + 0.2, 1), (0.75, 0.5), (1, 0)])
        side = rng.uniform(-0.7, 0.7)
        wave = []
        for channel in range(2):
            source = noise(size, rng, lambda f: (np.maximum(f, 40) / 40) ** -0.4)

            def curve(f, t):
                at = min(samples(t), size - 1)
                return highpass(floor[at], 1)(f) * lowpass(bright[at], 1)(f)

            body = unit_peak(moving(source, curve, 2048) * (1 + 0.25 * drift(size, rng, 6)))
            foam = unit_rms(scatter(size, rng, 2400, foam_bank, heavy_tail(rng, 0.7, 3))) * fizz
            lag = samples(0.35 * max(0.0, side if channel == 0 else -side))
            wave.append(np.roll(strength * (body * level + 0.028 * foam), lag))
        place(out, np.stack(wave), index * SURF_SECONDS / SURF_WAVES + rng.uniform(-0.9, 0.9))
    return out


def stream(rng, _variant):
    count = samples(12)
    babble = 1 + 0.35 * drift(count, rng, 5) + 0.2 * drift(count, rng, 0.8)
    large = scatter(count, rng, 34, [bubble_grain(rng, 280, 800, 3) for _ in range(50)], heavy_tail(rng, 0.6, 3.5), np.maximum(babble, 0.1))
    small = scatter(count, rng, 420, [bubble_grain(rng, 700, 3800, 5) for _ in range(80)], heavy_tail(rng, 0.7, 3.5), np.maximum(babble, 0.1))
    rush = noise(count, rng, profile({40: -14, 120: -8, 300: -7, 700: -2, 1500: 0, 3000: -4, 6000: -9, 14000: -19})) * babble
    return 0.75 * unit_rms(large) + 0.9 * unit_rms(small) + 0.62 * rush


def waterfall(rng, _variant):
    count = samples(10)
    pound = 1 + 0.16 * drift(count, rng, 6)
    body = noise(count, rng, profile({35: -9, 80: -3, 200: 0, 500: -1, 1200: -3, 3000: -7, 7000: -13, 15000: -24})) * pound
    spray = unit_rms(scatter(count, rng, 5200, [bubble_grain(rng, 900, 7000, 6) for _ in range(60)], heavy_tail(rng, 0.6, 3)))
    return body + 0.35 * spray


def splash(rng, variant):
    """Water thrown on the ground: slap, sheet, then drips."""
    count = samples(1.5)
    slap = causal(rng.standard_normal(count) * decay(count, 0.03, 0.004), band(180, 2600, 1))
    sheet = noise(count, rng, band(900, 8000, 1)) * line(count, [(0, 0), (0.05, 1), (0.22, 0.35), (0.6, 0.05), (1, 0)]) \
        * (1 + 0.6 * drift(count, rng, 30))
    bank = [bubble_grain(rng, 350 + 60 * variant, 2600, 5) for _ in range(40)]
    drips = scatter(count, rng, 90, bank, heavy_tail(rng, 0.6, 3), line(count, [(0, 0), (0.08, 1), (0.4, 0.4), (1, 0)]))
    return fade_ends(unit_peak(slap) + 0.55 * unit_peak(sheet) + 0.6 * unit_peak(drips), end=0.3)


# --- Birds -------------------------------------------------------------------


def note(seconds, track, rng, second=0.12, flutter=0.0, flutter_hz=0.0):
    """One syllable of birdsong: a near-pure whistle following a pitch track."""
    count = samples(seconds)
    hz = line(count, track) * (1 + flutter * np.sin(TWO_PI * flutter_hz * axis(count)) + 0.004 * drift(count, rng, 40))
    phase = TWO_PI * np.cumsum(hz) / 44100
    level = np.sin(np.pi * np.linspace(0, 1, count) ** 0.7) ** 0.8
    return level * (np.sin(phase) + second * np.sin(2 * phase + 0.4))


def thrush_phrase(rng):
    """Slurred whistles, each different, like a robin talking to itself."""
    parts = []
    for _ in range(rng.integers(3, 7)):
        a, b, c = rng.uniform(1900, 3400, 3)
        parts += [note(rng.uniform(0.09, 0.22), [(0, a), (0.5, b), (1, c)], rng), np.zeros(samples(rng.uniform(0.04, 0.12)))]
    return np.concatenate(parts)


def warbler_phrase(rng):
    """A quickening run of one repeated chip, ending on a flourish."""
    top, count = rng.uniform(5200, 6800), int(rng.integers(6, 11))
    parts = []
    for index in range(count):
        parts += [0.5 * (0.5 + index / count) * note(0.055, [(0, top), (0.4, top * 0.72), (1, top * 0.9)], rng),
                  np.zeros(samples(0.075 - 0.004 * index))]
    parts.append(0.6 * note(0.18, [(0, top * 0.7), (0.5, top * 1.05), (1, top * 0.6)], rng))
    return np.concatenate(parts)


def sparrow_phrase(rng):
    """Two clear notes, then a buzzing trill."""
    hz = rng.uniform(3300, 4300)
    trill = note(rng.uniform(0.5, 0.8), [(0, hz * 1.2), (1, hz * 1.05)], rng, 0.2, 0.09, rng.uniform(26, 38))
    return np.concatenate([note(0.14, [(0, hz), (1, hz)], rng), np.zeros(samples(0.07)),
                           note(0.12, [(0, hz * 1.3), (1, hz * 1.3)], rng), np.zeros(samples(0.05)), 0.7 * trill])


def tit_phrase(rng):
    high = rng.uniform(4300, 5000)
    pair = np.concatenate([note(0.11, [(0, high), (1, high * 0.99)], rng), np.zeros(samples(0.05)),
                           note(0.15, [(0, high * 0.79), (1, high * 0.78)], rng), np.zeros(samples(0.09))])
    return np.tile(pair, int(rng.integers(2, 5)))


def dove_phrase(rng):
    hz = rng.uniform(430, 520)
    return np.concatenate([note(0.25, [(0, hz), (0.6, hz * 1.12), (1, hz)], rng, 0.05), np.zeros(samples(0.1)),
                           note(0.7, [(0, hz * 1.15), (0.3, hz * 1.02), (1, hz * 0.98)], rng, 0.05), np.zeros(samples(0.25)),
                           note(0.5, [(0, hz), (1, hz * 0.96)], rng, 0.05)])


BIRDS_SECONDS = 26.0
# (phrase, singers, phrases each per loop, level)
BIRD_CAST = ((thrush_phrase, 3, 5, 0.7), (warbler_phrase, 3, 4, 0.6), (sparrow_phrase, 2, 4, 0.6),
             (tit_phrase, 2, 4, 0.5), (dove_phrase, 1, 3, 0.32))


def birds(rng, _variant):
    count = samples(BIRDS_SECONDS)
    out = np.zeros((2, count))
    for phrase, singers, songs, level in BIRD_CAST:
        for _ in range(singers):
            distance, side = rng.uniform(1, 4.5), rng.uniform(-0.95, 0.95)
            offset = rng.uniform(0, BIRDS_SECONDS)
            for song in range(songs):
                dry = np.concatenate([phrase(rng), np.zeros(samples(1.0))])
                wet = outdoors(dry, rng, 0.10 + 0.10 * distance, 1.1, 4200, 0.02)
                dulled = causal(wet, lowpass(14000 / distance, 1))
                place(out, pan(level / distance**1.1 * dulled, side), offset + (song + rng.uniform(-0.3, 0.3)) * BIRDS_SECONDS / songs)
    leaves = np.stack([noise(count, rng, band(500, 6000, 1)) * (1 + 0.4 * drift(count, rng, 0.4)) for _ in range(2)])
    return out + 0.0035 * leaves


# --- Insects -----------------------------------------------------------------


def cricket_chirp(rng, hz, pulses, rate):
    pulse = samples(0.6 / rate)
    out = np.zeros(samples(pulses / rate + 0.02))
    for index in range(pulses):
        start = samples(index / rate)
        t = axis(pulse)
        tone = np.sin(TWO_PI * (hz * t - 0.035 * hz * t**2 * rate)) + 0.10 * np.sin(2 * TWO_PI * hz * t)
        out[start : start + pulse] += (0.55 + 0.45 * index / pulses) * tone * np.sin(np.pi * np.linspace(0, 1, pulse)) ** 1.3
    return out


CRICKETS_SECONDS = 14.0


def crickets(rng, _variant):
    count = samples(CRICKETS_SECONDS)
    out = np.zeros((2, count))
    for _ in range(9):
        hz, pulses, rate = rng.uniform(4000, 5000), int(rng.integers(3, 5)), rng.uniform(27, 33)
        chirps = int(round(CRICKETS_SECONDS * rng.uniform(1.4, 2.4)))
        distance, side = rng.uniform(1.2, 6), rng.uniform(-1, 1)
        resting = drift(count, rng, 0.25)
        for index in range(chirps):
            at = (index + rng.uniform(-0.05, 0.05)) * CRICKETS_SECONDS / chirps
            if resting[samples(at) % count] > 0.62:
                continue
            place(out, pan(cricket_chirp(rng, hz, pulses, rate) / distance, side), at)
    # Tree crickets further off: one long trill each, all slightly out of tune.
    for _ in range(6):
        cycles = round(rng.uniform(2700, 3400) * CRICKETS_SECONDS)
        beat = round(rng.uniform(42, 58) * CRICKETS_SECONDS)
        t = np.arange(count) / count
        trill = np.sin(TWO_PI * cycles * t + 0.8 * drift(count, rng, 2)) * (0.5 + 0.5 * np.sin(TWO_PI * beat * t)) ** 1.5
        out += pan(0.05 * rng.uniform(0.5, 1) * trill * (0.7 + 0.3 * drift(count, rng, 0.3)), rng.uniform(-1, 1))
    night = np.stack([noise(count, rng, profile({60: 0, 300: -8, 1500: -18, 6000: -26})) for _ in range(2)])
    return outdoors_stereo(out, rng) + 0.012 * night


def outdoors_stereo(signal, rng):
    return np.stack([outdoors(channel, rng, 0.22, 0.9, 5200, 0.015, circular=True) for channel in signal])
