const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('les longues infobulles restent dans l’écran, y compris près des bords', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  const start = source.indexOf('function getGestionTooltipPosition(');
  const end = source.indexOf('\nfunction initGestionTooltips(', start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  for (const anchor of [
    { left: 0, top: 20, bottom: 40, width: 15 },
    { left: 375, top: 740, bottom: 760, width: 15 },
    { left: 190, top: 395, bottom: 415, width: 15 }
  ]) {
    const result = context.getGestionTooltipPosition(anchor, { width: 900, height: 360 }, { width: 390, height: 800 });
    assert.ok(result.left >= 12);
    assert.ok(result.left + result.width <= 378);
    assert.ok(result.top >= 12);
    assert.ok(result.top + result.height <= 788);
  }
  const belowNavigation = context.getGestionTooltipPosition(
    { left: 240, top: 440, bottom: 460, width: 15 },
    { width: 520, height: 360 }, { width: 390, height: 800, top: 120 });
  assert.ok(belowNavigation.top >= 132);
  assert.ok(belowNavigation.top + belowNavigation.height <= 788);
});

test('les infrastructures réservent une colonne nommée uniquement aux actions spéciales', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  const start = source.indexOf('function buildInfraTable(');
  const end = source.indexOf('\nfunction updateInstantCost(', start);
  const context = { gameState: {}, GameRules: require('../src/gameRules'), safeParse: (value, fallback) => {
    try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
  } };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function availableWorkers('), source.indexOf('\nfunction compareUpdateStatus(')), context);
  vm.runInContext(source.slice(start, end), context);
  for (const effects of ['[]', 'null', '{}', 'invalide']) {
    const html = context.buildInfraTable([{ id: 1, label: 'Caserne', effects }], {}, {}, 'test');
    assert.doesNotMatch(html, /multi-col/);
  }
  const html = context.buildInfraTable([{ id: 1, label: 'Atelier', effects: '[{"type":"variable_workers"}]' }], {}, {}, 'test');
  assert.match(html, /<th class="multi-col">Actions spéciales<\/th>/);
  assert.match(html, /<td class="multi-col"><\/td>/);
  context.gameState = { s: { population: 10 }, employment: { employed: 8, slaves: 0 } };
  const market = [{ id: 2, label: 'Marché', workers_per_building: 3, effects: '[]', costs: '{}' }];
  assert.match(context.buildInfraTable(market, {}, {}, 'test'), /infra-build-btn[^>]* disabled/);
  assert.match(context.buildInfraTable(market, {}, {}, 'test'), /Travailleurs insuffisants/);
  context.gameState.employment = { employed: 7, slaves: 0 };
  assert.doesNotMatch(context.buildInfraTable(market, {}, {}, 'test'), / disabled/);
  context.gameState.employment = { employed: 7, slaves: 3 };
  market[0].costs = '{"esclaves":1}';
  assert.match(context.buildInfraTable(market, {}, { esclaves: 3 }, 'test'), /infra-build-btn[^>]* disabled/);
  context.gameState.employment = { employed: 12, slaves: 0 };
  market[0].workers_per_building = 0;
  market[0].costs = '{}';
  assert.doesNotMatch(context.buildInfraTable(market, {}, {}, 'test'), / disabled/);
});

test('la prévision conserve le déficit complet des vivres et indique famine et stockage', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  const start = source.indexOf('function renderUpdatePreview(');
  const end = source.indexOf('\nfunction renderUpdatePanel(', start);
  const context = { resourceLabels: { vivres: 'Vivres', points_magique: 'Points magiques' }, escapeHtml: value => String(value) };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const html = context.renderUpdatePreview({ vivres: 50, points_magique: 1990, or_: 10 },
    { vivres: -100, points_magique: 30, or_: 5 }, { points_magique: 2000 }, 100);
  assert.match(html, /prod-negative">-100/);
  assert.match(context.renderUpdatePreview({ vivres: 500 }, { vivres: -1000 }, {}, 100), /prod-negative">-1000/);
  assert.match(html, /Famine : 2 morts/);
  assert.match(html, /prod-positive">\+10/);
  assert.match(html, /Stockage dépassé : 20 perdus/);
  assert.match(html, /prod-positive">\+5/);
  assert.match(context.renderUpdatePreview({ vivres: 0 }, { vivres: -1500 }, {}, 3), /Famine : 3 morts/);
  assert.doesNotMatch(context.renderUpdatePreview({ vivres: 100 }, { vivres: -50 }, {}, 100), /Famine/);
  assert.match(context.renderUpdatePreview({}, { vivres: 0 }, {}, 100), /Population prévue : 100 habitants/);
  const arrivals = { automatic: true, populationGain: 60 };
  const nourished = context.renderUpdatePreview({ vivres: 2000 }, { vivres: -975 }, {}, 5, arrivals);
  assert.match(nourished, /prod-positive">\+60/);
  assert.match(nourished, /Population prévue : 65 habitants/);
  assert.doesNotMatch(nourished, /Famine/);
  const starving = context.renderUpdatePreview({ vivres: 0 }, { vivres: -975 }, {}, 5, arrivals);
  assert.match(starving, /prod-positive">\+27/);
  assert.match(starving, /Population prévue : 32 habitants · Domiciliations : \+60 · Famine : 33 morts/);
  const mercenary = context.renderUpdatePreview({}, {}, {}, 5, { ...arrivals, automatic: false });
  assert.match(mercenary, /Population prévue : 5 habitants/);
  assert.doesNotMatch(mercenary, /Domiciliations/);
});

test('le rendu des dates transmet chaque élément à timeago et prévoit un repli local', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  const start = source.indexOf('function renderTransactionDates(');
  const end = source.indexOf('\nlet gameState', start);
  assert.ok(start >= 0 && end > start);
  const rendered = [];
  const context = { GameRules: require('../src/gameRules'), window: { timeago: { render: (element, locale) => rendered.push([element, locale]) } } };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const dates = [{ dateTime: '2026-10-01T12:00:00Z' }, { dateTime: '2026-10-02T12:00:00Z' }];
  dates.forEach(element => { element.getAttribute = () => element.dateTime; element.setAttribute = (key, value) => { element.dateTime = value; }; });
  context.renderTransactionDates({ querySelectorAll: () => dates });
  assert.deepStrictEqual(rendered, dates.map(element => [element, 'fr']));
  context.renderTransactionDates({ querySelectorAll: () => [] });
  assert.equal(rendered.length, 2);

  context.window.timeago = null;
  context.renderTransactionDates({ querySelectorAll: () => dates });
  assert.ok(dates.every(element => element.textContent));
});

test('les sorts chargent une destination et la transmettent au serveur', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  assert.match(source, /fetch\(`\/api\/spell_targets\$\{targetQuery\}`\)/);
  assert.match(source, /id="spellTargetSelect"/);
  assert.match(source, /target_seigneurie_id: targetSeigneurieId/);
});

test('Gestion tient compte des esclaves une seule fois pour les travailleurs disponibles', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'gestion.js'), 'utf8');
  const start = source.indexOf('function availableWorkers(');
  const end = source.indexOf('\nfunction compareUpdateStatus(', start);
  assert.ok(start >= 0 && end > start);
  const context = {};
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const details = [{ label: 'Champ', amount: 8 }, { label: 'Esclaves', amount: -3 }];
  assert.equal(context.availableWorkers(10, { employed: 5, slaves: 3 }, details), 5);
  assert.equal(context.availableWorkers(10, { employed: 5, slaves: 3 }, details, 8), 13);
  assert.equal(context.availableWorkers(10, { employed: 0, slaves: 12 }, details), 14);
});
