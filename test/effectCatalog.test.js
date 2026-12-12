const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Catalog = require('../src/effectCatalog');
const { inventaireFields: resources } = require('../transactions');

test('le même catalogue navigateur/serveur autorise les domiciliations dans chaque source passive', () => {
  const browser = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/effectCatalog'), 'utf8'), browser);
  assert.equal(JSON.stringify(browser.EffectCatalog.definitions), JSON.stringify(Catalog.definitions));
  const effects = [{ type: 'domiciliation_bonus', amount: 2 }];
  for (const context of Catalog.passiveContexts) {
    assert.equal(Catalog.available('domiciliation_bonus', context), true);
    assert.deepEqual(Catalog.validate(effects, { context, resources }), effects);
    assert.equal(JSON.stringify(browser.EffectCatalog.validate(effects, { context, resources })), JSON.stringify(effects));
  }
  assert.throws(() => Catalog.validate(effects, { context: 'spell', resources }), /pas applicable/);
});

test('la validation commune refuse les valeurs invalides et les effets incompatibles sans mutation', () => {
  for (const context of Catalog.passiveContexts) {
    for (const amount of [-1, 1.5, '2', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => Catalog.validate([{ type: 'domiciliation_bonus', amount }], { context, resources }));
    }
    assert.throws(() => Catalog.validate([{ type: 'inconnu', amount: 1 }], { context, resources }), /inconnu/);
    assert.throws(() => Catalog.validate([{ type: 'production', resource: 'inconnue', amount: 1 }], { context, resources }), /inconnue/);
  }
  const input = [{ type: 'production', resource: 'vivres', amount: -10, sourceLabel: 'Injecté' }];
  assert.deepEqual(Catalog.validate(input, { context: 'barony', resources }), [{ type: 'production', resource: 'vivres', amount: -10 }]);
  assert.equal(input[0].sourceLabel, 'Injecté');
  assert.throws(() => Catalog.validate([{ type: 'instant_production', resource: 'vivres', amount: 1 }], { context: 'source', resources }), /pas applicable/);
  assert.throws(() => Catalog.validate([{ type: 'instant_production', resource: 'vivres', amount: 1 }], { context: 'specialist', resources }), /pas applicable/);
});

test('les recettes, effets de sort et bonus décimaux HV gardent leurs champs et contraintes', () => {
  const recipe = { type: 'instant_production', resource: 'armureries', amount: 2,
    uses_per_month: 3, per_building: false, exclusive_group: 'forge', lifetime_max: 5, costs: { fer: 4 } };
  assert.deepEqual(Catalog.validate([recipe], { context: 'building', resources }), [recipe]);
  assert.throws(() => Catalog.validate([recipe, recipe], { context: 'building', resources }), /ressources différentes/);
  assert.throws(() => Catalog.validate([{ type: 'idh', amount: 2, lifetime_max: 3 }], { context: 'barony', resources }), /réservé/);
  const spells = [{ type: 'variable_production', resource: 'vivres', ratio: 1.5, max: 100 }, { type: 'random_luxury', amount: 2 }];
  assert.deepEqual(Catalog.validate(spells, { context: 'spell', resources }), spells);
  assert.deepEqual(Catalog.validate([{ type: 'auction_commission_discount', amount: 2.5 }], { context: 'barony', resources }), [{ type: 'auction_commission_discount', amount: 2.5 }]);
  assert.throws(() => Catalog.validate([{ type: 'auction_duration_bonus', amount: 2.5 }], { context: 'barony', resources }));
});
