import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { normalizeRecipeInput, analyzeImport, toExchange, recipeListFrom, parseRecipeJson, looksLikeJson, TEMPLATE } from '../public/js/exchange.js';

test('Vorlage: beide Schreibweisen werden verstanden', () => {
  const [a, b] = TEMPLATE.rezepte.map((r) => normalizeRecipeInput(r).recipe);
  assert.equal(a.title, 'Pfannkuchen');
  assert.equal(a.ingredients.length, 5);
  assert.equal(a.ingredients[0].section, 'Für den Teig');
  assert.equal(a.ingredients[4].section, 'Zum Ausbacken');
  assert.deepEqual(a.notes, [{ text: 'Mit Apfelmus am besten.' }]);
  assert.equal(b.title, 'Tomatensoße (deutsche Feldnamen)');
  assert.equal(b.servings, 2);
  assert.equal(b.cookMin, 20);
  assert.deepEqual(b.categories, ['Hauptgericht']);
  assert.equal(b.ingredients.length, 4);
  assert.equal(b.steps.length, 2);
  assert.equal(b.notes[0].text, 'Tipp aus dem Original: Mit Basilikum servieren.');
});

test('Unbrauchbares, Doppeltes und Vorhandenes wird erkannt', () => {
  const res = analyzeImport([
    { title: 'Neu', ingredients: ['1 Ei'] },
    { title: 'Vorhanden', steps: ['Kochen.'] },
    { title: '' , ingredients: ['1 Ei'] },
    { title: 'Leer' },
    { title: 'neu', ingredients: ['2 Eier'] },
  ], ['Vorhanden']);
  assert.deepEqual(res.fresh.map((r) => r.title), ['Neu']);
  assert.deepEqual(res.duplicates.map((r) => r.title), ['Vorhanden']);
  assert.deepEqual(res.invalid.map((x) => x.error), ['Titel fehlt', 'weder Zutaten noch Zubereitung', 'kommt in der Datei doppelt vor']);
});

test('Export und Re-Import ergeben dasselbe Rezept', () => {
  const recipe = {
    title: 'Test', description: 'd', servings: 3, prepMin: 5, cookMin: 10, source: 'q',
    categoryIds: ['c1'], tagIds: ['t1'], rating: 4, favorite: true,
    ingredients: [{ amount: 250, amountMax: null, unit: 'g', name: 'Mehl', note: 'gesiebt', section: 'Teig' }, { amount: 0.5, amountMax: null, unit: 'TL', name: 'Salz', note: '' }],
    steps: ['Mischen.'], noteLog: [{ text: 'Lecker', createdAt: Date.UTC(2026, 10, 8) }],
  };
  const ex = toExchange(recipe, { categoryName: () => 'Backen', tagName: () => 'vegan' });
  assert.deepEqual(ex.ingredients, ['Teig:', '250 g Mehl, gesiebt', '', '½ TL Salz']);
  const back = normalizeRecipeInput(JSON.parse(JSON.stringify(ex))).recipe;
  assert.deepEqual(back.ingredients, recipe.ingredients);
  assert.deepEqual(back.categories, ['Backen']);
  assert.equal(back.rating, 4);
  assert.equal(back.favorite, true);
  assert.equal(back.notes[0].text, 'Lecker');
});

test('Dateiformen: Austauschformat, nackte Liste, Einzelrezept – nicht aber eine Komplettsicherung', () => {
  assert.equal(recipeListFrom({ rezepte: [1, 2] }).length, 2);
  assert.equal(recipeListFrom([{ title: 'x' }]).length, 1);
  assert.equal(recipeListFrom({ titel: 'Einzeln' }).length, 1);
  assert.equal(recipeListFrom({ recipes: [], settings: {} }), null);
});

// Die eigene Rezeptsammlung liegt nur lokal (Import/ ist nicht im Repo) – ohne sie wird der Test übersprungen.
const sammlung = new URL('../Import/rezepte-import.json', import.meta.url);
test('Die übernommene Sammlung liegt im gültigen Format vor', { skip: !existsSync(sammlung) && 'Import/ nicht vorhanden' }, () => {
  const data = JSON.parse(readFileSync(sammlung, 'utf8'));
  const res = analyzeImport(recipeListFrom(data), []);
  assert.equal(res.invalid.length, 0);
  assert.ok(res.fresh.length > 0);
});

test('JSON einfügen: Rezeptliste, einzelnes Rezept und Objekt mit „rezepte“', () => {
  const eines = { title: 'Suppe', ingredients: ['1 Zwiebel'], steps: ['Kochen.'] };
  assert.equal(parseRecipeJson(JSON.stringify(eines)).list.length, 1);
  assert.equal(parseRecipeJson(JSON.stringify([eines, { ...eines, title: 'Salat' }])).list.length, 2);
  assert.equal(parseRecipeJson(JSON.stringify({ rezepte: [eines] })).list[0].title, 'Suppe');
  assert.equal(parseRecipeJson(JSON.stringify(TEMPLATE)).list.length, TEMPLATE.rezepte.length);
});

test('JSON einfügen: verzeiht Code-Zaun, Sätze davor und danach und typografische Anführungszeichen', () => {
  const json = '{"rezepte":[{"title":"Suppe","ingredients":["1 Zwiebel"],"steps":["Kochen."]}]}';
  assert.equal(parseRecipeJson('```json\n' + json + '\n```').list.length, 1);
  assert.equal(parseRecipeJson('Hier ist dein Rezept:\n\n' + json + '\n\nGuten Appetit!').list.length, 1);
  assert.equal(parseRecipeJson('﻿  ' + json + '  ').list.length, 1);
  const weich = json.replace(/"title"/, '„title“').replace(/"Suppe"/, '„Gulaschsuppe“');
  assert.equal(parseRecipeJson(weich).list[0].title, 'Gulaschsuppe');
  // Gültiges JSON mit Anführungszeichen im Text bleibt unverändert
  const mitZitat = JSON.stringify({ title: 'Suppe', ingredients: ['Salz „fein“'], steps: ['Kochen.'] });
  assert.deepEqual(parseRecipeJson(mitZitat).list[0].ingredients, ['Salz „fein“']);
});

test('JSON einfügen: verständliche Fehler mit Zeilennummer', () => {
  assert.match(parseRecipeJson('   ').error, /noch nichts/);
  const kaputt = '{\n  "rezepte": [\n    {\n      "title": "Suppe"\n      "steps": ["Kochen."]\n    }\n  ]\n}';
  const r = parseRecipeJson(kaputt);
  assert.match(r.error, /kein gültiges JSON – etwa bei Zeile [4-6]\b/);
  // Zeilen zählen auch dann richtig, wenn vorne Text abgeschnitten wurde
  assert.match(parseRecipeJson('Hallo\nHier kommt es:\n' + kaputt).error, /Zeile [6-8]\b/);
  assert.match(parseRecipeJson('{"a": 1}').error, /keine Rezepte/);
  assert.match(parseRecipeJson('[]').error, /leer/);
  // Abgeschnitten (nicht alles kopiert): eigener Hinweis statt einer falschen Zeilenangabe
  for (const halb of ['{"a": ', '[', '{"title": "x"', '{"rezepte": [ {"title": "Suppe", "steps": ["Kochen', '{\n  "rezepte": [\n    {"title": "x"']) {
    const e = parseRecipeJson(halb).error;
    assert.match(e, /bricht vorzeitig ab/, halb);
    assert.doesNotMatch(e, /diese Zeile/, halb);
  }
  // Fehler mitten im Text bleibt ein normaler Fehler
  assert.match(parseRecipeJson('{"title": "x" "b": 1}').error, /kein gültiges JSON – etwa bei Zeile 1\. Schaut euch diese Zeile/);
});

test('JSON einfügen: Komplettsicherung wird nicht als Rezeptliste behandelt', () => {
  const r = parseRecipeJson(JSON.stringify({ recipes: [{ title: 'A' }], settings: {} }));
  assert.equal(r.list, undefined);
  assert.match(r.error, /Sicherung/);
  assert.ok(r.backup);
});

test('JSON erkennen: nur Text, der wie JSON beginnt', () => {
  assert.equal(looksLikeJson('{"title":"x"}'), true);
  assert.equal(looksLikeJson('  [ {"title":"x"} ]'), true);
  assert.equal(looksLikeJson('```json\n{"title":"x"}'), true);
  assert.equal(looksLikeJson('Pfannkuchen\nZutaten:\n250 g Mehl'), false);
  assert.equal(looksLikeJson('1. Mehl {sieben}'), false);
  assert.equal(looksLikeJson(''), false);
  assert.equal(looksLikeJson(null), false);
});
