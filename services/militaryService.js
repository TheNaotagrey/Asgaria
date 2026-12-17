const { allSql, runSql, getSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const { calculateProjection } = require('../src/seigneurieProjection');
const { effectiveProperties } = require('./playerEffectService');
const { resolvePlayer } = require('./influenceService');
const { quote, freePopulation } = require('../src/militaryRules');

async function placeSoldiers({ dbPath, actor, playerId, quantity, expected }, paid) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw Object.assign(new Error('Indiquez un nombre entier positif de soldats.'), { status: 400 });
  }
  return withImmediateTransaction(dbPath, async database => {
    const player = await resolvePlayer(database, actor, playerId);
    if (player.type !== 'seigneur') throw Object.assign(new Error('Cette action est réservée aux seigneurs.'), { status: 403 });
    const inventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [player.inventaire_id]);
    if (!inventory) throw Object.assign(new Error('Inventaire introuvable.'), { status: 404 });
    if (!paid && quantity > inventory.soldats_idh_en_reserve) {
      throw Object.assign(new Error('La réserve de soldats gratuits est insuffisante.'), { status: 400 });
    }
    const [buildingProperties, infrastructureProperties, baronyProperties] = await Promise.all([
      allSql(database, 'SELECT * FROM building_properties'), allSql(database, 'SELECT * FROM infrastructure_properties'),
      effectiveProperties(database, player)
    ]);
    const projection = calculateProjection({ player, inventory, buildingProperties, infrastructureProperties, baronyProperties });
    if (Number(inventory.hommes_darmes) + quantity > projection.capacities.hommes_darmes) {
      throw Object.assign(new Error('La capacité de stockage des hommes d’armes est insuffisante.'), { status: 400 });
    }
    const free = freePopulation(player, inventory, projection.employment);
    if (quantity > free) {
      throw Object.assign(new Error('La population libre est insuffisante.'), { status: 400 });
    }
    if (paid) {
      if (expected !== inventory.hommes_darmes) throw Object.assign(new Error('Effectif modifié. Actualisez la page.'), { status: 409 });
      const { maximum, costs } = quote(inventory, free, projection.capacities.hommes_darmes, quantity);
      if (quantity > maximum) throw Object.assign(new Error('Or, vivres ou armureries insuffisants.'), { status: 400 });
      for (const [key, amount] of Object.entries(costs)) {
        await runSql(database, `UPDATE inventaire SET ${key}=${key}-? WHERE id=?`, [amount, inventory.id]);
        await runSql(database, 'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)', [player.id, key, -amount]);
      }
    }
    await runSql(database, 'UPDATE inventaire SET soldats_idh_en_reserve=soldats_idh_en_reserve-?, hommes_darmes=hommes_darmes+? WHERE id=?',
      [paid ? 0 : quantity, quantity, inventory.id]);
    await runSql(database, "INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?, 'hommes_darmes', ?)", [player.id, quantity]);
  });
}

async function debitPopulation(database, id, costs) {
  const count = Number(costs.hommes_darmes || 0);
  if (!count) return;
  if (!Number.isSafeInteger(count) || count < 0 ||
      !(await runSql(database, 'UPDATE players SET population=population-? WHERE id=? AND population>=?', [count, id, count])).changes) {
    throw Object.assign(new Error('Population insuffisante pour retirer ces hommes d’armes.'), { status: 400 });
  }
}

async function correctSoldiers(dbPath, actor, id, expected, quantity) {
  if (!actor.isAdminActive) throw Object.assign(new Error('Administration requise.'), { status: 403 });
  await withImmediateTransaction(dbPath, async database => {
    const player = await resolvePlayer(database, actor, id);
    const before = await getSql(database, 'SELECT hommes_darmes FROM inventaire WHERE id=?', [player.inventaire_id]);
    if (!before || before.hommes_darmes !== expected) throw Object.assign(new Error('Effectif modifié. Actualisez la page.'), { status: 409 });
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > player.population) {
      throw Object.assign(new Error('Effectif incompatible avec la population.'), { status: 400 });
    }
    const removed = Math.max(0, expected - quantity);
    await debitPopulation(database, player.id, { hommes_darmes: removed });
    await runSql(database, 'UPDATE inventaire SET hommes_darmes=? WHERE id=?', [quantity, player.inventaire_id]);
    await require('./changeLogService').logAdminChange(database, { table: 'seigneuries', action: 'update',
      key: String(player.id), before: { ...before, population: player.population },
      after: { hommes_darmes: quantity, population: player.population - removed }, user: actor, strict: true });
  });
}

module.exports = { correctSoldiers, debitPopulation, placeHappinessSoldiers: options => placeSoldiers(options, false),
  recruit: options => placeSoldiers(options, true) };
