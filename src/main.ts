import './styles/variables.css';
import './styles/base.css';

const root = document.querySelector<HTMLElement>('#app');

if (!root) throw new Error('TrueAlpha application root was not found.');

root.innerHTML = `
  <main>
    <h1>TrueAlpha</h1>
    <p>Local PNG transparency inspection.</p>
  </main>
`;
