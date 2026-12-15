const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqlite3 = require('sqlite3');
const { inventaireFields } = require('../transactions');
const { resetMonthlyUses } = require('../src/gameRules');
const { getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const {
  destroyInfrastructure, assignInfrastructureWorkers, useInfrastructureProduction
} = require('../services/infrastructureActionService');

async function fixture({ population = 20, infrastructures, effects, createTransactions = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asgaria-infra-action-'));
  const dbPath = path.join(dir, 'game.db');
  const database = new sqlite3.Database(dbPath);
  const transactionSchema = createTransactions
    ? 'CREATE TABLE transactions (id INTEGER PRIMARY KEY, seigneurie_id INTEGER, resource TEXT, amount INTEGER);'
    : '';
  await new Promise((resolve, reject) => database.exec(`
    CREATE TABLE seigneurs (id INTEGER PRIMARY KEY, user_id INTEGER);
    CREATE TABLE players (id INTEGER PRIMARY KEY, seigneur_id INTEGER, population INTEGER, inventaire_id INTEGER,
      buildings TEXT, infrastructures TEXT, type TEXT, baronnie_id INTEGER, tax_rate INTEGER);
    CREATE TABLE inventaire (id INTEGER PRIMARY KEY, ${inventaireFields.map(field => `${field} INTEGER DEFAULT 0`).join(',')});
    CREATE TABLE building_properties (id INTEGER PRIMARY KEY, type TEXT, label TEXT, workers_per_building INTEGER);
    CREATE TABLE infrastructure_properties (id INTEGER PRIMARY KEY, type TEXT, label TEXT, workers_per_building INTEGER, effects TEXT);
    CREATE TABLE barony_properties (barony_id INTEGER PRIMARY KEY, effects TEXT);
    ${transactionSchema}
    CREATE VIEW seigneuries AS SELECT * FROM players;
    INSERT INTO seigneurs VALUES (1, 10);
    INSERT INTO players VALUES (1, 1, ${population}, 1, '{}', '${JSON.stringify(infrastructures || {})}', 'seigneur', 1, 0);
    INSERT INTO inventaire (id, or_, vivres, esclaves, hommes_darmes) VALUES (1, 20, 5, 0, 0);
    INSERT INTO infrastructure_properties VALUES (7, 'atelier', 'Atelier', 1, '${JSON.stringify(effects || [])}');
    INSERT INTO barony_properties VALUES (1, '[]');
  `, error => error ? reject(error) : resolve()));
  await new Promise((resolve, reject) => database.close(error => error ? reject(error) : resolve()));
  return { dbPath, cleanup: () => {
    const resolved = fs.realpathSync(dir);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('asgaria-infra-action-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  } };
}

const actor = { id: 10, isAdminActive: false };

test('affectation variable relit l’état dans une transaction et refuse le dépassement d’emploi sans écrire', async () => {
  const db = await fixture({ population: 5, infrastructures: { 7: { built: 2, effect_0_workers: 1 } },
    effects: [{ type: 'variable_workers', max_workers: 2 }] });
  try {
    const result = await assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 2 });
    assert.equal(result.infrastructures[7].effect_0_workers, 2);
    await assert.rejects(assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 4 }),
      /Travailleurs insuffisants/);
    const saved = await withImmediateTransaction(db.dbPath, database => getSql(database, 'SELECT infrastructures FROM players WHERE id=1'));
    assert.equal(JSON.parse(saved.infrastructures)['7'].effect_0_workers, 2);
    await assert.rejects(assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: '7abc', effectIndex: 0, quantity: 1 }), /Infrastructure invalide/);
  } finally { db.cleanup(); }
});

test('destruction réduit les travailleurs affectés à la nouvelle capacité', async () => {
  const db = await fixture({ population: 20, infrastructures: { 7: { built: 2, effect_0_workers: 4 } },
    effects: [{ type: 'variable_workers', max_workers: 2 }] });
  try {
    const result = await destroyInfrastructure({ dbPath: db.dbPath, actor, infrastructureId: 7 });
    assert.equal(result.infrastructure.built, 1);
    const saved = await withImmediateTransaction(db.dbPath, database => getSql(database, 'SELECT infrastructures FROM players WHERE id=1'));
    assert.equal(JSON.parse(saved.infrastructures)['7'].effect_0_workers, 2);
    await destroyInfrastructure({ dbPath: db.dbPath, actor, infrastructureId: 7 });
    await assert.rejects(destroyInfrastructure({ dbPath: db.dbPath, actor, infrastructureId: 7 }), /Aucune infrastructure/);
  } finally { db.cleanup(); }
});

test('une infrastructure surchargée peut être détruite ou perdre des travailleurs par étapes', async () => {
  const db = await fixture({ population: 2, infrastructures: { 7: { built: 5, effect_0_workers: 3 } },
    effects: [{ type: 'variable_workers', max_workers: 5 }] });
  try {
    const reduced = await assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 2 });
    assert.equal(reduced.employment.employed, 7);
    await assert.rejects(assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 3 }),
      /Travailleurs insuffisants/);
    const destroyed = await destroyInfrastructure({ dbPath: db.dbPath, actor, infrastructureId: 7 });
    assert.equal(destroyed.employment.employed, 6);
    const saved = await withImmediateTransaction(db.dbPath, database => getSql(database, 'SELECT infrastructures FROM players WHERE id=1'));
    assert.equal(JSON.parse(saved.infrastructures)['7'].built, 4);
    assert.equal(JSON.parse(saved.infrastructures)['7'].effect_0_workers, 2);
  } finally { db.cleanup(); }
});

test('production immédiate débite les coûts, crédite la production et consomme les utilisations ensemble', async () => {
  const db = await fixture({ infrastructures: { 7: { built: 1, effect_0_remaining: 2 } },
    effects: [{ type: 'instant_production', resource: 'vivres', amount: 3, uses_per_month: 2, costs: { or_: 2 } }] });
  try {
    const result = await useInfrastructureProduction({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 2 });
    assert.equal(result.inventaire.or_, 16);
    assert.equal(result.inventaire.vivres, 11);
    assert.equal(result.infrastructures[7].effect_0_remaining, 0);
    const tx = await withImmediateTransaction(db.dbPath, database => new Promise((resolve, reject) => {
      database.all('SELECT resource, amount FROM transactions ORDER BY id', [], (error, rows) => error ? reject(error) : resolve(rows));
    }));
    assert.deepEqual(tx, [{ resource: 'or_', amount: -4 }, { resource: 'vivres', amount: 6 }]);
    await assert.rejects(useInfrastructureProduction({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 1 }), /Utilisations insuffisantes/);
  } finally { db.cleanup(); }
});

test('une erreur d’écriture du journal annule aussi le débit et le compteur de production', async () => {
  const db = await fixture({ infrastructures: { 7: { built: 1, effect_0_remaining: 2 } }, createTransactions: false,
    effects: [{ type: 'instant_production', resource: 'vivres', amount: 3, uses_per_month: 2, costs: { or_: 2 } }] });
  try {
    await assert.rejects(useInfrastructureProduction({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 1 }));
    const state = await withImmediateTransaction(db.dbPath, async database => ({
      inventory: await getSql(database, 'SELECT or_, vivres FROM inventaire WHERE id=1'),
      player: await getSql(database, 'SELECT infrastructures FROM players WHERE id=1')
    }));
    assert.deepEqual(state.inventory, { or_: 20, vivres: 5 });
    assert.equal(JSON.parse(state.player.infrastructures)['7'].effect_0_remaining, 2);
  } finally { db.cleanup(); }
});

test('affecter zéro travailleur reste refusé pour une infrastructure non construite', async () => {
  const db = await fixture({ infrastructures: {}, effects: [{ type: 'variable_workers', max_workers: 2 }] });
  try {
    await assert.rejects(assignInfrastructureWorkers({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity: 0 }),
      /infrastructure n’est pas construite/);
  } finally { db.cleanup(); }
});

test('le maximum à vie compte les unités produites et survit au renouvellement mensuel', async () => {
  const effects = [{ type: 'instant_production', resource: 'vivres', amount: 2, uses_per_month: 2, lifetime_max: 5 }];
  const db = await fixture({ infrastructures: { 7: { built: 1, effect_0_remaining: 2 } }, effects });
  const args = { dbPath: db.dbPath, actor, infrastructureId: 7 };
  const produce = quantity => useInfrastructureProduction({ ...args, effectIndex: 0, quantity });
  try {
    const first = await produce(2);
    assert.equal(first.infrastructures[7].effect_0_lifetime_produced, 4);
    const renewed = resetMonthlyUses(first.infrastructures, [{ id: 7, effects }]);
    await withImmediateTransaction(db.dbPath, sql => runSql(sql, 'UPDATE players SET infrastructures=? WHERE id=1', [JSON.stringify(renewed)]));
    await assert.rejects(produce(1), /plafond de production à vie/);
    await destroyInfrastructure(args);
    await withImmediateTransaction(db.dbPath, async sql => {
      assert.equal(JSON.parse((await getSql(sql, 'SELECT infrastructures FROM players WHERE id=1')).infrastructures)[7], undefined);
      await runSql(sql, 'UPDATE players SET infrastructures=? WHERE id=1', ['{"7":{"built":1,"effect_0_remaining":2}}']);
    });
    assert.equal((await produce(1)).infrastructures[7].effect_0_lifetime_produced, 2);
  } finally { db.cleanup(); }
});

test('chaque exemplaire de Forge choisit sa recette et conserve les utilisations partielles', async () => {
  const effects = [
    { type: 'instant_production', resource: 'armureries', amount: 1, uses_per_month: 10, exclusive_group: 'forge' },
    { type: 'instant_production', resource: 'trebuchets', amount: 1, uses_per_month: 1, exclusive_group: 'forge' }
  ];
  const db = await fixture({ effects, infrastructures: { 7: {
    built: 3, effect_0_remaining: 29, effect_1_remaining: 3,
    production_choices: { forge: { resource: 'armureries', spent: 1 } }
  } } });
  const produce = (effectIndex, quantity) =>
    useInfrastructureProduction({ dbPath: db.dbPath, actor, infrastructureId: 7, effectIndex, quantity });
  try {
    const attempts = await Promise.allSettled([produce(1, 2), produce(0, 10)]);
    assert.equal(attempts.filter(attempt => attempt.status === 'fulfilled').length, 1);
    if (attempts[0].status === 'rejected') {
      const result = await produce(1, 1);
      assert.equal(result.inventaire.trebuchets, 1);
      await assert.rejects(produce(0, 10), /Utilisations insuffisantes/);
    } else {
      const result = await produce(0, 9);
      assert.equal(result.inventaire.armureries, 9);
      await assert.rejects(produce(1, 1), /Aucun exemplaire/);
    }
  } finally { db.cleanup(); }
});

test('Haras : 10, 15 ou 20 chevaux, contrôle du cumul et du retrait en cours de mois', async () => {
  for (const built of [0,1,2]) {
    const f = await fixture({ infrastructures: { 7: { built: 1, effect_0_remaining: 10 }, 8: { built } },
      effects: [{ type: 'instant_production', resource: 'chevaux', amount: 1, per_building: false, uses_per_month: 10 }] });
    try {
      const sql = fn => withImmediateTransaction(f.dbPath, fn);
      await sql(db => runSql(db, "INSERT INTO infrastructure_properties VALUES(8,'civil','Haras',0,?)",
        [JSON.stringify([{ type: 'monthly_production_bonus', resource: 'chevaux', amount: 5 }])]));
      const use = quantity => useInfrastructureProduction({ dbPath: f.dbPath, actor, infrastructureId: 7, effectIndex: 0, quantity });
      await use(9);
      await use(1 + built * 5);
      await assert.rejects(use(1), /Utilisations insuffisantes/);
      if (built) {
        await destroyInfrastructure({ dbPath: f.dbPath, actor, infrastructureId: 8, quantity: 1 });
        await assert.rejects(use(1), /Utilisations insuffisantes/);
      }
      assert.equal((await sql(db => getSql(db,'SELECT chevaux FROM inventaire WHERE id=1'))).chevaux, 10 + built * 5);
    } finally { f.cleanup(); }
  }
});
