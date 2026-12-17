const { placeHappinessSoldiers } = require('./militaryService');
const { allSql, runSql } = require('../src/sqliteTransaction');
const { happinessRewardChance, happinessRewards } = require('../src/happinessRules');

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
  return { chance, roll, ...happinessRewards[Math.floor(random() * happinessRewards.length)] };
}

module.exports = { migrateHappinessRewards, drawHappinessReward, placeHappinessSoldiers };
