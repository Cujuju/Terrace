import { For, type JSX } from 'solid-js';
import { Footer } from './components/Footer.tsx';
import { Hall } from './components/Hall.tsx';
import { Hero } from './components/Hero.tsx';
import { Rail } from './components/Rail.tsx';
import { HALLS } from './halls.ts';

export function App(): JSX.Element {
  return (
    <>
      <Hero />
      <main class="halls">
        <Rail />
        <For each={HALLS}>{(hall, index) => <Hall hall={hall} depth={index()} />}</For>
      </main>
      <Footer />
    </>
  );
}
