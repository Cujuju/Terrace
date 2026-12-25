import { For, type Component, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import {
  AzureHeartIcon,
  BedrockWardIcon,
  BulwarkIcon,
  GenesisIcon,
  LandslideIcon,
  QuakeIcon,
  SpringOfAetherIcon,
} from '../../../plugins/relics/client/RelicIcons.tsx';
import { SKILLS, type SkillId } from '../../../plugins/relics/protocol.ts';
import type { Exhibit } from '../types.ts';

const GEMS: Readonly<Record<SkillId, Component>> = {
  'bedrock-ward': BedrockWardIcon,
  quake: QuakeIcon,
  genesis: GenesisIcon,
  bulwark: BulwarkIcon,
  landslide: LandslideIcon,
  'azure-heart': AzureHeartIcon,
  'spring-of-aether': SpringOfAetherIcon,
};

function RelicWall(): JSX.Element {
  return (
    <ul class="tokens" style={{ '--columns': 4 }}>
      <For each={SKILLS}>
        {(skill) => (
          <li>
            <Dynamic component={GEMS[skill.id]} />
            <h4>{skill.name}</h4>
            <p>{skill.description}</p>
          </li>
        )}
      </For>
    </ul>
  );
}

export const exhibit: Exhibit = {
  hall: 'above',
  order: 40,
  title: 'Relics',
  text: 'Seven wait in every world, each under a beam of light. Reach one and its power is yours.',
  layout: 'left',
  plugins: ['relics'],
  art: { kind: 'live', piece: RelicWall },
};
