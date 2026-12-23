// Ort auf der Karte wählen: Das Fadenkreuz steht fest in der Mitte, die Karte wird darunter
// geschoben. Gesetzt wird erst mit dem Knopf, ein versehentlicher Tipp ändert nichts.
import { nameAt } from './stops.js';

export function setupPicker(map, { box, label, confirm, cancel }) {
  let done;
  const describe = () => { if (done) label.textContent = nameAt(map, map.getCenter()); };
  const finish = (result) => {
    if (!done) return;
    const resolve = done;
    done = undefined;
    box.hidden = true;
    document.body.classList.remove('picking');
    resolve(result);
  };
  confirm.addEventListener('click', () => {
    const { lng, lat } = map.getCenter();
    finish({ center: [lng, lat], name: nameAt(map, { lng, lat }) });
  });
  cancel.addEventListener('click', () => finish(null));
  document.addEventListener('keydown', ({ key }) => { if (key === 'Escape') finish(null); });
  map.on('moveend', describe);
  map.on('idle', describe);

  // Liefert { center, name } oder null bei „Abbrechen“.
  return function pick(what, start) {
    finish(null);
    return new Promise((resolve) => {
      done = resolve;
      box.hidden = false;
      document.body.classList.add('picking');
      confirm.textContent = `Als ${what} setzen`;
      if (start) map.easeTo({ center: start, duration: 600 });
      describe();
    });
  };
}
