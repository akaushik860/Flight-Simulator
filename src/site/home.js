import { challenge, dayOf } from '../daily.js';
import { track } from '../stats.js';

const today = document.getElementById('today'), buddy = document.getElementById('buddy'), face = document.getElementById('face');
today.querySelector('b').textContent = challenge(dayOf()).name;
today.hidden = false;

// The gamepad looks at the pointer, and hops when pressed.
addEventListener('pointermove', (e) => {
  const r = buddy.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height * 0.35, d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 200) * 2.4;
  face.style.transform = `translate(${(dx / d * k).toFixed(2)}px, ${(dy / d * k * 0.8).toFixed(2)}px)`;
});
buddy.addEventListener('click', () => { buddy.classList.remove('hop'); void buddy.offsetWidth; buddy.classList.add('hop'); });
for (const type of ['click', 'auxclick']) document.addEventListener(type, (e) => {
  if (e.button < 2 && e.target.closest?.('a[href*="instagram.com"]')) track('instagram-clicked', { from: 'homepage' });
});
