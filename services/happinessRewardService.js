const { allSql, getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const { calculateProjection } = require('../src/seigneurieProjection');
const { effectiveProperties } = require('./playerEffectService');
const { resolvePlayer } = require('./influenceService');
const { happinessRewardChance } = require('../src/happinessRules');

async function migrateHappinessRewards(database) {
  const columns = await allSql(database, 'PRAGMA table_info(inventaire)');
  for (const field of ['prime_taxe_idh', 'soldats_idh_en_reserve']) {
    if (!columns.some(column => column.name === field)) {
      await runSql(database, `ALTER TABLE inventaire ADD COLUMN ${field} INTEGER NOT NULL DEFAULT 0 CHECK(${field} >= 0)`);
    }
  }
}

function drawHappinessReward(idh, random) {
  const chance = happinessRewardChance(idh);
  if (!chance) return null;
  const roll = Math.floor(random() * 100) + 1;
  if (roll > chance) return { chance, roll };
  const rewards = [
    { kind: 'tax', gold: 30, message: '+30 or à la prochaine perception de taxes.' },
    { kind: 'population', population: 20, militia: 20, message: '+20 habitants, dont 20 miliciens.' },
    { kind: 'soldiers', soldiers: 60, message: '60 soldats gratuits à placer depuis l’Ost.' }
  ];
  return { chance, roll, ...rewards[Math.floor(random() * rewards.length)] };
}

async function placeHappinessSoldiers({ dbPath, actor, playerId, quantity }) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw Object.assign(new Error('Indiquez un nombre entier positif de soldats.'), { status: 400 });
  }
  return withImmediateTransaction(dbPath, async database => {
    const player = await resolvePlayer(database, actor, playerId);
    if (player.type !== 'seigneur') throw Object.assign(new Error('Cette réserve est réservée aux seigneurs.'), { status: 403 });
    const inventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [player.inventaire_id]);
    if (!inventory || quantity > inventory.soldats_idh_en_reserve) {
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
    if (projection.employment.employed + quantity > player.population) {
      throw Object.assign(new Error('La population libre est insuffisante.'), { status: 400 });
    }
    await runSql(database, 'UPDATE inventaire SET soldats_idh_en_reserve=soldats_idh_en_reserve-?, hommes_darmes=hommes_darmes+? WHERE id=?',
      [quantity, quantity, inventory.id]);
    await runSql(database, "INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?, 'hommes_darmes', ?)", [player.id, quantity]);
  });
}

module.exports = { migrateHappinessRewards, drawHappinessReward, placeHappinessSoldiers };
