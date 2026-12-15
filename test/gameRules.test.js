const test = require('node:test');
const assert = require('node:assert/strict');
const { resetMonthlyUses, tradeCapacity, buildingRequirements, utcTimestamp } = require('../src/gameRules');
test('les dates SQLite sans fuseau sont UTC ; les dates avec fuseau restent intactes', () => {
  assert.equal(utcTimestamp('2026-10-04 19:22:00'), '2026-10-04T19:22:00Z');
  assert.equal(utcTimestamp('2026-10-04T19:22:00.123'), '2026-10-04T19:22:00.123Z');
  assert.equal(utcTimestamp('2026-10-04T15:22:00-04:00'), '2026-10-04T15:22:00-04:00');
});
test('le port reste obligatoire même avec une ancienne définition sans restrictions', () => {
  assert.deepEqual(buildingRequirements({max:'high_sea_boat_limit',infra_restrictions:'{}'}, [{id:7,label:'Port'}]), {infrastructures:{7:1}});
  assert.deepEqual(buildingRequirements({type:'field',infra_restrictions:'{}'}, []), {});
});
test('les limites zéro interdisent les échanges et les effets augmentent des quotas finis', () => {
  const props=[{id:30,effects:[{type:'land_transaction_max_per_month',amount:1}],restrictions:{infrastructures:{8:1}}}];
  assert.equal(tradeCapacity({30:2}, props).land, 0);
  assert.equal(tradeCapacity({8:1,30:2}, props).land, 2);
  assert.equal(tradeCapacity({}, props).naval, 0);
});
test('la remise à zéro préserve les bâtiments inactifs et les travailleurs affectés', () => {
  const state={1:{built:2,active:1,effect_0_remaining:0,effect_1_workers:3}};
  assert.equal(resetMonthlyUses(state,[{id:1,effects:[{type:'instant_production',uses_per_month:10}]}])[1].effect_0_remaining,20);
  assert.equal(state[1].effect_0_remaining,0);
});

test('les caravanes ont un plafond de construction, distinct des transactions', () => {
  const { constructionMaximum, constructionTags } = require('../src/gameRules');
  const caravan = { label: 'Caravane', max: '{"tag":3,"per":1}' };
  for (const type of ['seigneur', 'eveque']) {
    const player = { type, infrastructures: { 1: 1, 2: { built: 1 } } };
    const properties = [5, 25].map((amount, i) => ({ id: i+1, player_type: type, effects: [{ type: 'tag', tag: 3, amount }] }));
    const max = props => constructionMaximum(player, caravan, constructionTags(player, [], props), {});
    assert.equal(max([]), 5);
    assert.equal(max(properties.slice(0,1)), 10);
    assert.equal(max(properties.slice(1)), 30);
    assert.equal(max(properties), 35);
    assert.equal(constructionMaximum(player, { ...caravan, label: 'Autre' }, {}, {}), 0);
    assert.equal(tradeCapacity(player.infrastructures, properties).land, 0);
  }
});

test('le Bourg augmente uniquement les trois limites de base, sans composition', () => {
  const { constructionMaximum } = require('../src/gameRules');
  const { total, passiveSources } = require('../src/effectSources');
  const barony = { field_limit: 40, fishing_limit: 20, high_sea_boat_limit: 15 };
  for (const built of [0,1,2]) {
    const sources = passiveSources({ infrastructures: { 1: { built } } }, {
      infrastructureProperties: [{ id: 1, effects: [{ type: 'barony_limit_bonus', amount: 100 }] }]
    });
    const bonus = total('barony_limit_bonus', sources).amount;
    for (const [max, base] of Object.entries(barony)) {
      assert.equal(constructionMaximum({}, { max }, {}, barony, bonus), base * (1 + built));
    }
    assert.equal(constructionMaximum({}, { max: '4' }, {}, barony, bonus), 4);
    assert.equal(constructionMaximum({}, { max: 'field_limit' }, {}, { field_limit: 0 }, bonus), 0);
  }
});
