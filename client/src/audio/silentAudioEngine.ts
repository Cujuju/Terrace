import type { PluginAudio } from '../plugins/types.ts';
import type { AudioEngine } from './audioEngine.ts';

/** A machine with no Web Audio: every call is accepted, nothing sounds. */
export function createSilentAudioEngine(): AudioEngine {
  let musicClaimant: string | null = null;
  const musicRefusals = new Set<string>();

  function silentHandle(name: string): PluginAudio {
    function claim(): void {
      if (musicClaimant === null) musicClaimant = name;
      if (musicClaimant === name) return;
      if (musicRefusals.has(name)) return;
      musicRefusals.add(name);
      console.warn(
        `music bus already claimed by "${String(musicClaimant)}"; ignoring updates from "${name}"`,
      );
    }
    return {
      preload(): void {
      },
      playSfx(): void {
      },
      ambience(): void {
      },
      loops(): void {
      },
      setMusic(): void {
        claim();
      },
      setMusicGenerator(): void {
        claim();
      },
    };
  }

  return {
    unlock(): void {
    },
    forPlugin(name: string) {
      return {
        audio: silentHandle(name),
        release: (): void => {
          if (musicClaimant !== name) return;
          musicClaimant = null;
          musicRefusals.clear();
        },
      };
    },
    dispose(): void {
      musicClaimant = null;
      musicRefusals.clear();
    },
  };
}
