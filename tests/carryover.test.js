// Wochenwechsel: Welche geplanten Gerichte wandern auf den Merkzettel?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planCarryOver, startOfPeriod, addDays, toISODate } from '../public/js/model.js';

const recipes = ['curry', 'suppe', 'pizza', 'lasagne', 'risotto'].map((id) => ({ id, title: id }));
const e = (id, date, recipeId, extra = {}) => ({ id, date, slot: 'dinner', recipeId, note: '', servings: 4, cooked: false, by: 'm1', ...extra });
// Planung Freitag + 8 Tage: neue Woche beginnt Fr 27.11., die alte lief ab Fr 20.11.
const window8 = { since: '2026-11-20', currentStart: '2026-11-27' };

test('Nur nicht abgehakte Rezepte aus der abgelaufenen Woche wandern auf den Merkzettel', () => {
  const entries = [
    e('a', '2026-11-20', 'curry', { cooked: true }),
    e('b', '2026-11-21', 'suppe'),
    e('c', '2026-11-22', null, { note: 'Essen gehen' }), // freie Notiz: kann nicht abgehakt werden
    e('d', '2026-11-26', 'pizza', { servings: 2 }),
    e('f', '2026-11-27', 'lasagne'), // Freitag gehört schon zur neuen Woche
    e('g', '2026-11-13', 'risotto'), // älter als die letzte Planung
  ];
  const { add, remove } = planCarryOver({ entries, recipes, ...window8 });
  assert.deepEqual(remove, ['b', 'd']);
  assert.deepEqual(add, [
    { id: 'carry-b', recipeId: 'suppe', note: '', servings: 4, by: 'm1', carriedFrom: '2026-11-21' },
    { id: 'carry-d', recipeId: 'pizza', note: '', servings: 2, by: 'm1', carriedFrom: '2026-11-26' },
  ]);
});

test('Nichts doppelt: schon vorgemerkt, wieder eingeplant oder zweimal in der alten Woche', () => {
  const entries = [
    e('a', '2026-11-21', 'curry'), // steht schon auf dem Merkzettel
    e('b', '2026-11-22', 'suppe'), // in der neuen Woche wieder eingeplant
    e('c', '2026-11-23', 'pizza'), e('d', '2026-11-24', 'pizza'), // zweimal nicht gekocht
    e('n', '2026-11-29', 'suppe'),
  ];
  const { add, remove } = planCarryOver({ entries, inbox: [{ id: 'x', recipeId: 'curry' }], recipes, ...window8 });
  assert.deepEqual(add.map((i) => i.id), ['carry-c']);
  assert.deepEqual(remove, ['a', 'b', 'c', 'd']);
});

test('Gelöschte Rezepte und abgeschaltete Mahlzeiten bleiben unberührt', () => {
  const entries = [e('a', '2026-11-21', 'gibtsnichtmehr'), e('b', '2026-11-22', 'curry', { slot: 'lunch' }), e('c', '2026-11-23', 'suppe')];
  const { add, remove } = planCarryOver({ entries, recipes, slots: ['dinner'], ...window8 });
  assert.deepEqual(remove, ['c']);
  assert.equal(add.length, 1);
});

test('Zweimal ausgeführt (zwei Geräte): gleiche Ids, beim zweiten Mal passiert nichts mehr', () => {
  const entries = [e('b', '2026-11-21', 'suppe'), e('d', '2026-11-26', 'pizza')];
  const first = planCarryOver({ entries, recipes, ...window8 });
  const same = planCarryOver({ entries: [...entries].reverse(), recipes, ...window8 });
  assert.deepEqual(first, same);
  const after = planCarryOver({ entries: entries.filter((x) => !first.remove.includes(x.id)), inbox: first.add, recipes, ...window8 });
  assert.deepEqual(after, { add: [], remove: [] });
});

test('Wochenwechsel richtet sich nach dem eingestellten Starttag', () => {
  // Freitag als Starttag (4): am Donnerstagabend läuft noch die alte, am Freitag die neue Planung.
  assert.equal(toISODate(startOfPeriod(new Date(2026, 10, 26, 23, 59), 4)), '2026-11-20');
  assert.equal(toISODate(startOfPeriod(new Date(2026, 10, 27, 0, 1), 4)), '2026-11-27');
  assert.equal(toISODate(addDays(startOfPeriod(new Date(2026, 10, 27), 4), -7)), '2026-11-20');
});

test('Ganzer Ablauf mit gestelltem Datum: verschieben, nur einmal, „Doch gegessen“ und Rückgängig', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 10, 27, 8, 0).getTime() }); // Freitagmorgen
  const { store } = await import('../public/js/store.js');
  const { carryOverUncooked, weekChangePending, markInboxEaten } = await import('../public/js/actions.js');
  store.setSettings({ planStartDay: 4, planLength: 8, mealSlots: ['dinner'], carryOver: true, carriedUntil: undefined });
  store.setAll('recipes', recipes.map((r) => ({ ...r, lastCookedAt: null })));
  store.setAll('planInbox', []);
  store.setAll('mealPlan', [e('alt', '2026-11-06', 'risotto'), e('a', '2026-11-20', 'curry', { cooked: true }), e('b', '2026-11-22', 'suppe'), e('d', '2026-11-26', 'pizza'), e('f', '2026-11-27', 'lasagne')]);

  assert.equal(weekChangePending(), true);
  assert.equal(carryOverUncooked(), 2);
  assert.deepEqual(store.all('planInbox').map((i) => i.id), ['carry-b', 'carry-d']);
  // Beim ersten Mal bleibt sehr Altes liegen; Gekochtes und der neue Freitag bleiben im Plan.
  assert.deepEqual(store.all('mealPlan').map((x) => x.id), ['alt', 'a', 'f']);
  assert.equal(store.settings().carriedUntil, '2026-11-27');
  assert.equal(weekChangePending(), false);
  assert.equal(carryOverUncooked(), 0);

  const undo = markInboxEaten('carry-b');
  assert.deepEqual(store.all('planInbox').map((i) => i.id), ['carry-d']);
  assert.equal(new Date(store.get('recipes', 'suppe').lastCookedAt).getDate(), 22);
  undo();
  assert.equal(store.get('recipes', 'suppe').lastCookedAt, null);
  assert.deepEqual(store.all('planInbox').map((i) => i.id).sort(), ['carry-b', 'carry-d']);

  // Zwei Wochen nicht geöffnet: ab dem zuletzt erledigten Wechsel nachholen.
  t.mock.timers.setTime(new Date(2026, 11, 11, 8, 0).getTime());
  store.setAll('planInbox', []);
  assert.equal(carryOverUncooked(), 1); // „lasagne“ vom 27.11.
  assert.equal(store.all('planInbox')[0].carriedFrom, '2026-11-27');

  // Ausgeschaltet: nichts verschieben, aber auch später nichts nachholen.
  t.mock.timers.setTime(new Date(2026, 11, 18, 8, 0).getTime());
  store.setSettings({ carryOver: false });
  store.setAll('mealPlan', [e('z', '2026-12-12', 'curry')]);
  assert.equal(carryOverUncooked(), 0);
  assert.equal(store.all('mealPlan').length, 1);
  assert.equal(store.settings().carriedUntil, '2026-12-18');
});
