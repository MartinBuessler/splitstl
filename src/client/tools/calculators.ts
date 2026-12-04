// 3D printing calculators: print cost and selling price, filament length ↔ weight, e-steps, flow rate.
import { $, fmt, initToolPage, money, num, t, trackUse } from './common';
import { MATERIALS } from '../../shared/estimate';

for (const id of ['f-material']) ($(id) as HTMLSelectElement).innerHTML = MATERIALS.filter((m) => !m.resin).map((m) => `<option value="${m.id}">${m.label}</option>`).join('');

const out = (id: string, big: string, lines: string[]) => {
  $(id).innerHTML = `<div class="big">${big}</div>${lines.map((l) => `<div class="hint">${l}</div>`).join('')}`;
};

function cost() {
  const material = (num('c-grams') / 1000) * num('c-kg');
  const energy = (num('c-watts') / 1000) * num('c-hours') * num('c-kwh');
  const wear = num('c-wear') * num('c-hours');
  const base = (material + energy + wear) * (1 + num('c-fail') / 100) + num('c-labour');
  const price = base * (1 + num('c-margin') / 100);
  out('cost-out', money(price), [
    `${t('tk.material')} ${money(material)} · ${t('tk.energy')} ${money(energy)} · ${t('tk.wearCost')} ${money(wear)}`,
    `${t('tk.totalCost')} ${money(base)} → ${t('tk.sell')} ${money(price)}`,
  ]);
}

let lastEdited: 'len' | 'g' = 'len';
function filament() {
  const mat = MATERIALS.find((m) => m.id === ($('f-material') as HTMLSelectElement).value) ?? MATERIALS[0];
  const r = num('f-dia', 1.75) / 2;
  const gPerM = Math.PI * r * r * 1000 * (mat.density / 1000); // mm³ per m × g/mm³
  if (lastEdited === 'len') ($('f-g') as HTMLInputElement).value = String(Math.round(num('f-len') * gPerM));
  else ($('f-len') as HTMLInputElement).value = String(Math.round((num('f-g') / gPerM) * 10) / 10);
  out('fil-out', `${fmt(num('f-len'), 1)} m ≈ ${fmt(num('f-g'), 0)} g`, [t('tk.perMeter', { g: fmt(gPerM, 2) }), t('tk.spool', { m: fmt(1000 / gPerM, 0) })]);
}

function esteps() {
  const extruded = num('e-meas');
  const v = extruded > 0 ? (num('e-cur') * num('e-req')) / extruded : 0;
  out('e-out', `${fmt(v, 2)} steps/mm`, [t('tk.eGcode', { v: v.toFixed(2) })]);
}

function flow() {
  const meas = num('w-meas');
  const v = meas > 0 ? (num('w-flow') * num('w-exp')) / meas : 0;
  out('w-out', `${fmt(v, 1)} %`, [t('tk.flowHint')]);
}

function all() {
  cost();
  filament();
  esteps();
  flow();
}

document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach((el) =>
  el.addEventListener('input', () => {
    if (el.id === 'f-len') lastEdited = 'len';
    if (el.id === 'f-g') lastEdited = 'g';
    trackUse('calculators');
    all();
  }),
);
initToolPage('calculators', all);
all();
