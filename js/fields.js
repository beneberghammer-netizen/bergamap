// Kleine Bausteine für Eingabefelder und Symbolknöpfe.
const ICONS = {
  clear: '<path d="m7 7 10 10M17 7 7 17"/>',
  map: '<path d="M12 21s6.5-5.6 6.5-11A6.5 6.5 0 0 0 5.5 10c0 5.4 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
};

export function iconButton(icon, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `icon-button ${icon}`;
  button.setAttribute('aria-label', label);
  button.title = label;
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
  button.addEventListener('pointerdown', (event) => event.preventDefault()); // Tastatur und Fokus bleiben
  button.addEventListener('click', onClick);
  return button;
}

// X rechts im Feld: leert es mit einem Tipp. Sichtbar, sobald etwas drinsteht.
export function addClearButton(input, onClear = () => {}) {
  const button = iconButton('clear', 'Eingabe löschen', () => {
    input.value = '';
    input.dispatchEvent(new Event('input'));
    onClear();
  });
  button.classList.add('when-filled'); // style.css blendet es bei leerem Feld aus
  input.after(button);
}
