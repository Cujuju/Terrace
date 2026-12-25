import { render } from 'solid-js/web';
import { App } from './App.tsx';
import './styles/base.css';
import './styles/hero.css';
import './styles/hall.css';
import './styles/pieces.css';

render(() => <App />, document.getElementById('root')!);
