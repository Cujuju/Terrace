"""Animals and monsters: one throat model, very different bodies."""

from __future__ import annotations

import numpy as np

from dsp import (
    band, causal, drift, fade_ends, formants, glottal, heavy_tail, highpass, line, lowpass, noise, outdoors,
    samples, saturate, scatter, sweep, unit_peak, unit_rms,
)
from hazards import bubble_grain


def voice(count, level, source, tracks, breath=0.0, rng=None, breath_curve=None):
    out = formants(source, tracks) * level
    if breath > 0:
        out = unit_peak(out) + breath * noise(count, rng, breath_curve) * level
    return unit_peak(out)


def spread(rng, amount=0.06):
    return 1 + rng.uniform(-amount, amount)


# --- Wildlife ----------------------------------------------------------------


def wolf(rng, variant):
    """A howl: break upward, hold, sag; a packmate joins the later variants."""
    seconds = 4.2
    count = samples(seconds)
    out = np.zeros(count)
    for singer in range(1 + variant):
        base = (390, 330, 455)[singer] * spread(rng)
        late = 0.16 * singer
        hz = base * line(count, [(0, 0.62), (late + 0.1, 0.72), (late + 0.2, 1.0), (0.55, 1.05), (0.78, 0.97), (1, 0.6)])
        hz *= 1 + 0.008 * np.sin(2 * np.pi * 5.2 * np.arange(count) / 44100) * line(count, [(0, 0), (0.4, 1), (1, 1)])
        level = line(count, [(0, 0), (late, 0), (late + 0.12, 0.75), (0.5, 1), (0.8, 0.6), (0.95, 0)][: 6] + [(1, 0)])
        source = glottal(hz, rng, tilt=1.25, jitter=0.005, breath=0.04)
        out += (1, 0.55, 0.45)[singer] * voice(count, level, source, [(hz * 1.0, 160, 1), (hz * 2, 260, 0.8), (1150, 420, 0.8), (2300, 600, 0.12)])
    return fade_ends(outdoors(out, rng, 0.5, 2.8, 1500, 0.08), end=0.6)


def deer(rng, variant):
    """A short nasal bleat."""
    count = samples(0.75)
    hz = (470 + 45 * variant) * spread(rng) * line(count, [(0, 0.82), (0.2, 1.08), (0.6, 1.0), (1, 0.78)])
    level = line(count, [(0, 0), (0.1, 1), (0.6, 0.8), (0.85, 0.15), (1, 0)])
    source = glottal(hz, rng, tilt=1.2, jitter=0.012, breath=0.12)
    out = voice(count, level, source, [(980, 220, 1), (1900, 320, 0.55), (3100, 500, 0.2)])
    return fade_ends(outdoors(out, rng, 0.25, 1.2, 2400), end=0.12)


def ibex(rng, variant):
    """A goat's bleat, shaken by its own throat about eight times a second."""
    count = samples(1.0)
    t = np.arange(count) / 44100
    shake = np.sin(2 * np.pi * (8.2 + variant) * t)
    hz = (255 + 35 * variant) * spread(rng) * line(count, [(0, 0.9), (0.15, 1.1), (1, 0.85)]) * (1 + 0.05 * shake)
    level = line(count, [(0, 0), (0.08, 1), (0.7, 0.7), (0.9, 0.1), (1, 0)]) * (0.68 + 0.32 * shake)
    source = glottal(hz, rng, tilt=1.0, jitter=0.015, growl=0.15, breath=0.12)
    out = voice(count, level, source, [(760, 170, 1), (1650, 260, 0.7), (2900, 420, 0.3)])
    return fade_ends(outdoors(out, rng, 0.35, 1.6, 2000, 0.05), end=0.12)


def bison(rng, variant):
    """A rutting bellow: more a pressure than a note."""
    count = samples(1.7 + 0.3 * variant)
    hz = (74 - 8 * variant) * spread(rng) * line(count, [(0, 0.85), (0.25, 1.2), (0.7, 1.05), (1, 0.7)])
    level = line(count, [(0, 0), (0.15, 0.7), (0.35, 1), (0.75, 0.6), (1, 0)])
    source = glottal(hz, rng, tilt=0.7, jitter=0.03, growl=0.55, breath=0.35)
    out = voice(count, level, source, [(230, 130, 0.6), (480, 180, 0.8), (980, 280, 1.8), (2100, 500, 0.35)])
    return fade_ends(outdoors(saturate(out, 1.6), rng, 0.25, 1.4, 1200), end=0.25)


def whale(rng, variant):
    """Humpback song phrases, heard from the surface through a lot of water."""
    count = samples(5.0)
    tracks = (
        [(0, 0.7), (0.2, 1.0), (0.4, 1.7), (0.5, 1.55), (0.75, 0.85), (1, 0.7)],
        [(0, 1.5), (0.25, 0.9), (0.45, 0.85), (0.6, 2.3), (0.72, 2.6), (1, 1.2)],
        [(0, 0.6), (0.35, 0.75), (0.5, 0.6), (0.7, 1.35), (1, 0.55)],
    )
    hz = 190 * spread(rng) * line(count, tracks[variant % 3])
    level = line(count, [(0, 0), (0.12, 0.8), (0.4, 1), (0.5, 0.35), (0.62, 0.9), (0.85, 0.3), (1, 0)])
    source = glottal(hz, rng, tilt=1.8, jitter=0.006, growl=0.12, breath=0.03)
    out = voice(count, level, source, [(hz * 1.0, 150, 1), (hz * 2.0, 200, 0.9), (820, 300, 0.8)])
    return fade_ends(outdoors(causal(out, lowpass(1800, 2)), rng, 0.9, 3.6, 900, 0.1), end=1.0)


def gull(rng, variant):
    """Seabirds passing: two or three harsh falling cries."""
    calls = 2 + variant % 2
    each = samples(0.42)
    count = samples(0.5 * calls + 0.5)
    out = np.zeros(count)
    for index in range(calls):
        base = (980 + 90 * variant) * spread(rng, 0.04)
        hz = base * line(each, [(0, 0.8), (0.2, 1.25), (0.5, 1.1), (1, 0.75)])
        source = glottal(hz, rng, tilt=0.8, jitter=0.02, growl=0.35, breath=0.12)
        level = line(each, [(0, 0), (0.12, 1), (0.6, 0.7), (1, 0)]) * (1 - 0.18 * index)
        start = samples(0.5 * index + rng.uniform(0, 0.05))
        out[start : start + each] += voice(each, level, source, [(1700, 500, 1), (3100, 700, 0.6), (5200, 1200, 0.15)])
    return fade_ends(outdoors(out, rng, 0.3, 1.5, 3000, 0.05), end=0.25)


# --- Monsters ----------------------------------------------------------------


def yeti(rng, variant):
    """An ape the size of a hut: chest-deep roar tearing at its loudest."""
    count = samples(2.4 + 0.3 * variant)
    hz = (88 - 7 * variant) * spread(rng) * line(count, [(0, 0.7), (0.18, 1.35), (0.5, 1.15), (0.8, 0.8), (1, 0.6)])
    level = line(count, [(0, 0), (0.1, 0.55), (0.25, 1), (0.6, 0.85), (0.85, 0.25), (1, 0)])
    jaw = line(count, [(0, 320), (0.22, 720), (0.6, 610), (1, 300)])
    source = glottal(hz, rng, tilt=0.75, jitter=0.05, growl=0.75, breath=0.6)
    out = voice(count, level, source, [(jaw, 170, 1), (jaw * 2.1, 260, 0.6), (2500, 500, 0.22), (130, 90, 0.7)])
    return fade_ends(outdoors(saturate(out, 2.6), rng, 0.4, 2.4, 1500, 0.09), end=0.6)


def kraken(rng, variant):
    """A groan from under the hull, with the water it displaces."""
    count = samples(4.5)
    hz = (41 - 3 * variant) * spread(rng) * line(count, [(0, 0.8), (0.3, 1.3), (0.55, 1.0), (0.8, 1.15), (1, 0.6)])
    level = line(count, [(0, 0), (0.2, 0.7), (0.4, 1), (0.7, 0.7), (1, 0)])
    source = glottal(hz, rng, tilt=0.95, jitter=0.03, growl=0.6, growl_ratio=1 / 3, breath=0.12)
    throat = line(count, [(0, 170), (0.35, 330), (0.7, 210), (1, 150)])
    out = voice(count, level, source, [(throat, 80, 1), (throat * 2.6, 150, 0.45), (95, 60, 0.8), (1300, 400, 0.05)])
    churn = scatter(count, rng, 90, [bubble_grain(rng, 80, 900) for _ in range(40)], heavy_tail(rng, 0.7, 4), level + 0.05)
    out = saturate(out, 1.8) + 0.28 * unit_peak(churn)
    return fade_ends(outdoors(out, rng, 0.6, 3.5, 700, 0.1), end=1.0)


def cthulhu(rng, variant):
    """Several throats that never quite agree on a pitch, and something whispering."""
    count = samples(5.5)
    level = line(count, [(0, 0), (0.25, 0.8), (0.5, 1), (0.75, 0.6), (1, 0)])
    out = np.zeros(count)
    for ratio in (1.0, 1.059, 1.414, 0.5):
        hz = (52 + 4 * variant) * ratio * (1 + 0.03 * drift(count, rng, 0.8)) * line(count, [(0, 1.15), (0.5, 1.0), (1, 0.72)])
        mouth = line(count, [(0, 260), (0.3, 480), (0.6, 300), (1, 200)]) * spread(rng, 0.15)
        source = glottal(hz, rng, tilt=1.0, jitter=0.02, growl=0.5, growl_ratio=0.25)
        out += voice(count, level, source, [(mouth, 90, 1), (mouth * 2.9, 160, 0.4), (110, 60, 0.6)])
    hiss = noise(count, rng, band(1400, 4800, 1)) * np.maximum(drift(count, rng, 6), 0) ** 2 * level
    sub = sweep(line(count, [(0, 46), (1, 33)])) * level
    out = saturate(out, 1.8) + 0.10 * unit_peak(hiss) + 0.35 * sub
    return fade_ends(outdoors(out, rng, 0.8, 4.0, 1100, 0.12), end=1.4)
