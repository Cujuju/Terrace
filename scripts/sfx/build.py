#!/usr/bin/env python3
"""Synthesise Terrace's sound effects into the plugins that play them.

Every sound is computed; nothing is sampled. Needs numpy, and ffmpeg on PATH to
encode. Each file has its own seed, so rebuilding one never changes another.

    python scripts/sfx/build.py                 every sound
    python scripts/sfx/build.py thunder fire    only these recipes
"""

from __future__ import annotations

import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

import actions
import craft
import creatures
import hazards
import nature
import weather
from dsp import SAMPLE_RATE_HZ, highpass, resonance, samples, shape

ROOT = Path(__file__).resolve().parents[2]
SEED = 20261222
WORKERS = 6
VORBIS_QUALITY = "4"

PEAK_CEILING = 0.89
# Loops sit level with each other and one-shots likewise; how loud a thing is in the
# world is the plugin's gain, not something baked into its file.
LOOP_LOUDNESS_DB = -21.0
SHOT_LOUDNESS_DB = -13.0
SHOT_WINDOW_SECONDS = 0.2


# Not a plugin's: the client kit's, for sounds several plugins play.
SHARED = "shared"


@dataclass(frozen=True)
class Sound:
    recipe: object
    plugin: str
    file: str
    loop: bool = False
    variants: int = 1


SOUNDS = (
    Sound(weather.thunder, "thunderstorm", "thunder", variants=4),
    Sound(weather.rain, "rain", "rain-loop", loop=True),
    Sound(weather.gale, "cyclone", "gale-loop", loop=True),
    Sound(weather.snow_wind, "snow", "snow-wind-loop", loop=True),
    Sound(weather.high_wind, "soundscape", "high-wind-loop", loop=True),
    Sound(hazards.fire, "fire", "fire-loop", loop=True),
    Sound(hazards.ignite, "fire", "ignite", variants=3),
    Sound(hazards.eruption, "volcanoes", "eruption-loop", loop=True),
    Sound(hazards.eruption_blast, "volcanoes", "eruption-blast", variants=2),
    Sound(hazards.lava, "volcanoes", "lava-loop", loop=True),
    Sound(hazards.tornado, "tornado", "tornado-loop", loop=True),
    Sound(hazards.mudslide, "mudslides", "mudslide-loop", loop=True),
    Sound(hazards.quake, "relics", "quake"),
    Sound(hazards.earth_moving, "soundscape", "earth-loop", loop=True),
    Sound(hazards.earth_thud, "soundscape", "earth-thud", variants=3),
    Sound(nature.surf, "soundscape", "surf-loop", loop=True),
    Sound(nature.stream, "soundscape", "stream-loop", loop=True),
    Sound(nature.waterfall, "soundscape", "waterfall-loop", loop=True),
    Sound(nature.birds, "soundscape", "birds-loop", loop=True),
    Sound(nature.crickets, "soundscape", "crickets-loop", loop=True),
    Sound(nature.splash, "hydro", "splash", variants=3),
    Sound(creatures.wolf, "wildlife", "wolf", variants=3),
    Sound(creatures.deer, "wildlife", "deer", variants=2),
    Sound(creatures.ibex, "wildlife", "ibex", variants=2),
    Sound(creatures.bison, "wildlife", "bison", variants=2),
    Sound(creatures.whale, "wildlife", "whale", variants=3),
    Sound(creatures.gull, "wildlife", "gull", variants=2),
    Sound(creatures.yeti, "monsters", "yeti", variants=3),
    Sound(creatures.kraken, "monsters", "kraken", variants=2),
    Sound(creatures.cthulhu, "monsters", "cthulhu", variants=2),
    Sound(craft.rotor, "apache", "rotor-loop", loop=True),
    Sound(craft.saucer_hum, "saucers", "hum-loop", loop=True),
    Sound(craft.laser, "saucers", "laser", variants=3),
    Sound(craft.crash, "saucers", "crash", variants=2),
    Sound(craft.splashdown, "saucers", "splashdown"),
    Sound(craft.rowing, "boats", "rowing-loop", loop=True),
    Sound(craft.sea_battle, "boats", "battle-loop", loop=True),
    Sound(actions.build, "structures", "build", variants=3),
    Sound(actions.collapse, "structures", "collapse", variants=2),
    Sound(actions.tree_fall, "flora", "tree-fall", variants=2),
    Sound(actions.stone_set, "temples", "stone-set"),
    Sound(actions.collapse, "temples", "temple-fall"),
    Sound(actions.relic_collect, "relics", "collect"),
    Sound(actions.cast, "relics", "cast"),
    Sound(actions.refuse, SHARED, "refuse"),
)


def loudness_db(signal: np.ndarray, loop: bool) -> float:
    """Level as heard: bass discounted, presence lifted, loudest moment for one-shots."""
    channels = np.atleast_2d(signal)
    power = sum(
        shape(channel, highpass(90, 1), lambda f: 1 + resonance(3000, 4000, 0.5)(f)) ** 2 for channel in channels
    ) / len(channels)
    if loop:
        return 10 * np.log10(np.mean(power))
    window = samples(SHOT_WINDOW_SECONDS)
    return 10 * np.log10(np.max(np.convolve(power, np.ones(window) / window, "same")))


def limit(signal: np.ndarray) -> np.ndarray:
    """Rounds off only the few samples above the knee; everything below is untouched."""
    knee = PEAK_CEILING * 0.7
    room = PEAK_CEILING - knee
    over = np.abs(signal) - knee
    return np.where(over > 0, np.sign(signal) * (knee + room * np.tanh(np.maximum(over, 0) / room)), signal)


def render(job: tuple[Sound, int]) -> str:
    sound, variant = job
    rng = np.random.default_rng([SEED, variant, *f"{sound.plugin}/{sound.file}".encode()])
    signal = sound.recipe(rng, variant)
    signal = signal - np.mean(signal, axis=-1, keepdims=True) * (1.0 if sound.loop else 0.0)
    target = LOOP_LOUDNESS_DB if sound.loop else SHOT_LOUDNESS_DB
    signal = limit(signal * 10 ** ((target - loudness_db(signal, sound.loop)) / 20))
    name = f"{sound.file}-{variant}" if sound.variants > 1 else sound.file
    home = "client/src/plugins/kit" if sound.plugin == SHARED else f"plugins/{sound.plugin}/client"
    path = ROOT / home / "assets" / f"{name}.ogg"
    path.parent.mkdir(parents=True, exist_ok=True)
    channels = 1 if signal.ndim == 1 else signal.shape[0]
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SAMPLE_RATE_HZ), "-ac", str(channels), "-i", "-",
         "-fflags", "+bitexact", "-flags:a", "+bitexact", "-c:a", "libvorbis", "-q:a", VORBIS_QUALITY, str(path)],
        input=signal.T.astype("<f4").tobytes(), check=True,
    )
    return f"{path.relative_to(ROOT).as_posix()}  {signal.shape[-1] / SAMPLE_RATE_HZ:.1f} s  {path.stat().st_size // 1024} KB"


def main() -> None:
    wanted = set(sys.argv[1:])
    unknown = wanted - {sound.recipe.__name__ for sound in SOUNDS}
    if unknown:
        sys.exit(f"no such recipe: {', '.join(sorted(unknown))}")
    jobs = [(sound, variant) for sound in SOUNDS if not wanted or sound.recipe.__name__ in wanted
            for variant in range(sound.variants)]
    with ProcessPoolExecutor(WORKERS) as pool:
        for line in pool.map(render, jobs):
            print(line, flush=True)


if __name__ == "__main__":
    main()
