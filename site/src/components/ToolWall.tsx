import { For, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { CarveIcon, DragIcon, NudgeIcon, SmoothIcon, StampIcon } from '../../../client/src/ui/BrushIcons.tsx';

const TOOLS = [
  { icon: StampIcon, name: 'Stamp', does: 'Raises or lowers land by one terrace.' },
  { icon: SmoothIcon, name: 'Smooth', does: 'Evens out ragged edges.' },
  { icon: NudgeIcon, name: 'Nudge', does: 'Spreads terraces apart, or gathers them.' },
  { icon: DragIcon, name: 'Drag', does: 'Pulls a terrace sideways.' },
  { icon: CarveIcon, name: 'Carve', does: 'Cuts caves, arches and overhangs.' },
] as const;

export function ToolWall(): JSX.Element {
  return (
    <ul class="tokens" style={{ '--columns': TOOLS.length }}>
      <For each={TOOLS}>
        {(tool) => (
          <li>
            <Dynamic component={tool.icon} />
            <h4>{tool.name}</h4>
            <p>{tool.does}</p>
          </li>
        )}
      </For>
    </ul>
  );
}
