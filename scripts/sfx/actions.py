"""What hands do: building, felling, raising stone, relics and refusals."""

from __future__ import annotations

import numpy as np

from dsp import (
    TWO_PI, axis, band, causal, decay, drift, fade_ends, heavy_tail, highpass, line, lowpass, moving, noise,
    outdoors, samples, saturate, scatter, solid_modes, struck, sweep, unit_peak, unit_rms,
)
from craft import creak
from hazards import falling_rock


def add(out, signal, at_seconds):
    start = samples(at_seconds)
    end = min(out.size, start + signal.size)
    out[start:end] += signal[: end - start]


def build(rng, variant):
    """A few mallet blows driving a peg; the pitch climbs as it seats."""
    out = np.zeros(samples(1.7))
    base = 240 + 45 * variant
    at = 0.01
    for blow in range(3 + variant % 2):
        timber = [(hz * (1 + 0.035 * blow), level, tau) for hz, level, tau in solid_modes(rng, base, 7, 0.055, 0.75, 0.05)]
        add(out, rng.uniform(0.8, 1) * unit_peak(struck(samples(0.35), rng, timber, 0.7, 5200)), at)
        at += rng.uniform(0.27, 0.36)
    return fade_ends(outdoors(out, rng, 0.2, 0.8, 2400), end=0.2)


def collapse(rng, variant):
    """Timber cracks, then stone and rafters come down together."""
    count = samples(2.8)
    out = np.zeros(count)
    for _ in range(3):
        snap = struck(samples(0.3), rng, solid_modes(rng, rng.uniform(300, 650), 8, 0.03, 0.6), 1.2, 8000)
        add(out, unit_peak(snap) * rng.uniform(0.5, 0.9), rng.uniform(0, 0.35))
    fall = line(count, [(0, 0), (0.1, 0.25), (0.28, 1), (0.6, 0.25), (1, 0)])
    stone = falling_rock(count, rng, 90, fall, 90 + 20 * variant, 700)
    beams = scatter(count, rng, 16, [unit_peak(struck(samples(0.3), rng, solid_modes(rng, rng.uniform(120, 340), 6, 0.06), 0.5, 2600))
                                     for _ in range(14)], heavy_tail(rng, 0.5, 2.5), fall)
    dust = noise(count, rng, band(120, 2600, 1)) * fall
    out += 0.8 * unit_peak(stone) + 0.6 * unit_peak(beams) + 0.12 * dust
    return fade_ends(saturate(outdoors(out, rng, 0.3, 1.5, 1200), 1.5), end=0.6)


def tree_fall(rng, variant):
    """The hinge creaks faster and faster, tears, and the crown rushes to the ground."""
    count = samples(3.4)
    out = np.zeros(count)
    add(out, 0.5 * creak(rng, 0.95, 13 + 3 * variant, 95, 300), 0)
    for _ in range(7):
        tear = struck(samples(0.12), rng, solid_modes(rng, rng.uniform(420, 1100), 7, 0.012, 0.5), 1.4, 9000)
        add(out, unit_peak(tear) * rng.uniform(0.3, 0.9), 0.75 + rng.exponential(0.12))
    size = samples(1.5)
    crown = noise(size, rng, band(900, 8500, 1)) * line(size, [(0, 0), (0.5, 0.5), (0.68, 1), (0.8, 0.35), (1, 0)])
    add(out, 0.15 * crown * (1 + 0.7 * drift(size, rng, 26)), 1.0)
    thud = causal(rng.standard_normal(samples(0.8)) * decay(samples(0.8), 0.07, 0.004), lowpass(190, 2))
    add(out, 1.1 * unit_peak(thud), 1.98)
    twigs = [unit_peak(struck(samples(0.03), rng, solid_modes(rng, rng.uniform(1200, 3600), 4, 0.004), 1, 9000)) for _ in range(24)]
    litter = scatter(count, rng, 90, twigs, heavy_tail(rng, 0.8, 4), line(count, [(0, 0), (0.5, 0), (0.6, 1), (0.75, 0.2), (1, 0)]))
    return fade_ends(outdoors(out + 0.30 * unit_peak(litter), rng, 0.28, 1.6, 1600), end=0.5)


def stone_set(rng, _variant):
    """A temple's first course: a slab dragged, dropped, and settling."""
    count = samples(3.4)
    size = samples(1.15)
    scrape = noise(size, rng, band(140, 2400, 1)) * np.abs(drift(size, rng, 45)) * line(size, [(0, 0), (0.2, 0.7), (0.85, 1), (1, 0)])
    out = np.zeros(count)
    add(out, 0.6 * unit_peak(scrape), 0)
    for at, level, hz in ((1.18, 1.0, 62), (1.52, 0.35, 84)):
        slab = struck(samples(1.2), rng, solid_modes(rng, hz, 9, 0.14, 0.7), 0.8, 2400)
        add(out, level * unit_peak(slab), at)
    crumbs = falling_rock(count, rng, 22, line(count, [(0, 0), (0.34, 0), (0.42, 1), (0.8, 0.15), (1, 0)]), 500, 2200)
    return fade_ends(saturate(outdoors(out + 0.18 * unit_peak(crumbs), rng, 0.45, 2.6, 1100, 0.05), 1.5), end=0.9)


# --- Relics ------------------------------------------------------------------

CRYSTAL_RATIOS = (1.0, 2.32, 4.25, 6.63, 9.38)


def crystal(rng, hz, seconds):
    modes = [(hz * r * (1 + rng.uniform(-0.004, 0.004)), 1 / (1 + index) ** 1.1, seconds / (1 + 0.8 * index))
             for index, r in enumerate(CRYSTAL_RATIOS)]
    modes += [(modes[0][0] * 1.0035, 0.6, seconds)]
    return unit_peak(struck(samples(seconds * 3.5), rng, modes, 0.10, 12000))


def relic_collect(rng, _variant):
    out = np.zeros(samples(3.4))
    for index, hz in enumerate((587.3, 880.0, 1174.7, 1760.0)):
        add(out, (0.9, 0.7, 0.6, 0.42)[index] * crystal(rng, hz, 0.85), 0.085 * index)
    size = samples(0.6)
    lift = noise(size, rng, band(2500, 9000, 1)) * line(size, [(0, 0), (0.4, 1), (1, 0)])
    add(out, 0.035 * lift, 0)
    return fade_ends(outdoors(out, rng, 0.45, 2.4, 5200, 0.03), end=0.9)


def cast(rng, _variant):
    """Power gathering inward, then let go downward."""
    count = samples(2.2)
    centre = line(count, [(0, 260), (0.32, 2600), (0.38, 900), (1, 120)])
    level = line(count, [(0, 0), (0.30, 0.8), (0.36, 1), (0.6, 0.3), (1, 0)])
    rush = moving(rng.standard_normal(count),
                  lambda f, t: band(centre[min(samples(t), count - 1)] * 0.5, centre[min(samples(t), count - 1)] * 1.5, 1)(f))
    size = samples(1.4)
    boom = sweep(line(size, [(0, 120), (0.15, 58), (1, 34)])) * decay(size, 0.35, 0.006)
    out = 0.8 * unit_peak(rush * level)
    add(out, 0.9 * boom, 0.75)
    return fade_ends(outdoors(out, rng, 0.4, 2.0, 1600, 0.04), end=0.6)


def refuse(rng, _variant):
    """Two dull knocks on packed ground: no."""
    out = np.zeros(samples(0.55))
    for at, level, hz in ((0.0, 0.8, 128), (0.13, 1.0, 104)):
        size = samples(0.3)
        t = axis(size)
        knock = np.sin(TWO_PI * hz * (t + 0.006 * np.exp(-t / 0.01))) * decay(size, 0.045, 0.002)
        dull = causal(rng.standard_normal(size) * decay(size, 0.008, 0.001), lowpass(900, 2))
        add(out, level * (knock + 0.35 * unit_peak(dull)), at)
    return fade_ends(out, end=0.1)
