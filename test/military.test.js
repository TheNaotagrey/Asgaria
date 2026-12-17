const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('../scripts/fixtures/auctionDatabase.cjs');
const { getSql, runSql } = require('../src/sqliteTransaction');
const { migrate, settings, validate } = require('../services/infrastructureLifecycle');
const { quote, repairCosts, freePopulation } = require('../src/militaryRules');
const { recruit } = require('../services/militaryService');
const { migrateHappinessRewards } = require('../services/happinessRewardService');

test('la population libre et le stockage limitent le recrutement même avec des esclaves', async () => {
  const inv = { hommes_darmes: 49, vivres: 800, or_: 10, armureries: 10 };
  assert.equal(quote(inv, 10, 50, 1).maximum, 1);
  assert.equal(freePopulation({ population: 49 }, inv, { employed: 39 }), 0);
  assert.deepEqual(repairCosts({ or_: 9, architectes: 1, maitres_oeuvre: 3 }), { or_: 5, architectes: 1, maitres_oeuvre: 2 });
  const f = await fixture();
  try {
    await f.sql(async db => {
      await migrateHappinessRewards(db);
      await runSql(db, 'UPDATE inventaire SET hommes_darmes=49,armureries=10 WHERE id=1');
    });
    const args = { ...f.args(1), quantity: 2, expected: 49 };
    await assert.rejects(recruit(args), /capacité/);
    await f.sql(db => runSql(db, 'UPDATE players SET population=49 WHERE id=1'));
    await assert.rejects(recruit({ ...args, quantity: 1 }), /population libre/);
    assert.equal((await f.sql(db => getSql(db, 'SELECT armureries FROM inventaire WHERE id=1'))).armureries, 10);
  } finally { f.cleanup(); }
});

test('migration unique des anciennes transformations et de la recette de caserne', async () => {
  const f = await fixture();
  try {
    await f.sql(async db => {
      await runSql(db, "ALTER TABLE infrastructure_properties ADD COLUMN player_type TEXT DEFAULT 'seigneur'");
      for (const [id,label] of [[2,'Château'],[3,'Château-Fort'],[4,'Transformation Château à Château-Fort'],[5,'Caserne']]) {
        await runSql(db, 'INSERT INTO infrastructure_properties(id,label) VALUES(?,?)', [id,label]);
      }
      const storage = { type: 'storage', resource: 'hommes_darmes', amount: 50 };
      await runSql(db, 'UPDATE infrastructure_properties SET effects=? WHERE id=5',
        [JSON.stringify([storage, { type: 'instant_production', resource: 'hommes_darmes' }])]);
      await runSql(db, 'UPDATE players SET infrastructures=? WHERE id=1', [JSON.stringify({ 1: 1, 2: 1, 4: { built: 1 } })]);
      await migrate(db);
      const property = id => getSql(db, 'SELECT * FROM infrastructure_properties WHERE id=?', [id]);
      assert.deepEqual(settings(await property(4)).transform, { from: 2, to: 3 });
      assert.deepEqual(JSON.parse((await property(5)).effects), [storage]);
      assert.deepEqual(JSON.parse((await getSql(db, 'SELECT infrastructures FROM players WHERE id=1')).infrastructures),
        { 1: 1, 3: { built: 1 } });
      await assert.rejects(validate(db, { transform: { from: 2, to: 2 } }, 4, 'seigneur'), /circulaire/);
      assert.equal(require('../src/gameRules').repairRatio(await property(3)), 0.5);
      await migrate(db);
      assert.equal(JSON.parse((await property(3)).effects).length, 1);
    });
  } finally { f.cleanup(); }
});

test('Brisable est unique, réservé aux infrastructures et inactif sur les exemplaires brisés', () => {
  const catalog = require('../src/effectCatalog');
  const rules = require('../src/gameRules');
  const { calculateProjection } = require('../src/seigneurieProjection');
  const effect = { type: 'breakable', repair_ratio: 0.25 };
  for (const repair_ratio of [-1, 1.1, null, '0.5']) {
    assert.throws(() => catalog.validate([{ ...effect, repair_ratio }], { context: 'infrastructure' }));
  }
  assert.throws(() => catalog.validate([effect], { context: 'building' }));
  assert.throws(() => catalog.validate([effect, effect], { context: 'infrastructure' }));
  const properties = [{ id: 5, workers_per_building: 2, effects: [effect,
    { type: 'storage', resource: 'hommes_darmes', amount: 10 },
    { type: 'tag', tag: 1, amount: 1 }] }];
  const player = { infrastructures: { 5: { built: 3, broken: 1 } } };
  const result = calculateProjection({ player, infrastructureProperties: properties });
  assert.equal(result.employment.employed, 4);
  assert.equal(result.capacities.hommes_darmes, 70);
  assert.equal(rules.constructionTags(player, [], properties)[1], 2);
  assert.deepEqual(rules.resetMonthlyUses(player.infrastructures, properties), player.infrastructures);
  assert.deepEqual(repairCosts({ pierre: 100, or_: 1 }, 0.07), { pierre: 7, or_: 1 });
});
