const { allSql, getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const { compareUpdatePositions, normalizeUpdatePosition } = require('../src/updateCycle');
const { resolvePlayer } = require('./influenceService');

async function migrateCourtesans(database) {
  const columns = await allSql(database, 'PRAGMA table_info(inventaire)');
  if (!columns.some(column => column.name === 'filles_de_joie')) {
    await runSql(database, `ALTER TABLE inventaire ADD COLUMN filles_de_joie INTEGER NOT NULL DEFAULT 0
      CHECK(typeof(filles_de_joie)='integer' AND filles_de_joie BETWEEN 0 AND 9007199254740991)`);
    for (const table of ['building_properties', 'infrastructure_properties']) {
      const definitions = await allSql(database, `SELECT id, costs FROM ${table}
        WHERE player_type='seigneur' AND LOWER(TRIM(label)) IN ('bain public','bain publique','bordel')
          AND (costs IS NULL OR costs='' OR json_valid(costs))`);
      for (const definition of definitions) {
        const costs = JSON.parse(definition.costs || '{}');
        if (costs && !Array.isArray(costs) && typeof costs === 'object' && costs.filles_de_joie == null) {
          await runSql(database, `UPDATE ${table} SET costs=? WHERE id=?`, [JSON.stringify({ ...costs, filles_de_joie: 10 }), definition.id]);
        }
      }
    }
  }
  if (!columns.some(column => column.name === 'fille_de_joie_prevue')) {
    await runSql(database, `ALTER TABLE inventaire ADD COLUMN fille_de_joie_prevue INTEGER NOT NULL DEFAULT 0
      CHECK(fille_de_joie_prevue IN (0,1))`);
  }
}

function failure(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function reserveCourtesan({ dbPath, actor, playerId, expectedUpdate }) {
  if (!expectedUpdate || !Number.isInteger(expectedUpdate.year) || !Number.isInteger(expectedUpdate.number) ||
      expectedUpdate.number < 1 || expectedUpdate.number > 10) {
    throw failure(400, 'invalid_expected_update', 'La période attendue est invalide.');
  }
  return withImmediateTransaction(dbPath, async database => {
    const player = await resolvePlayer(database, actor, playerId);
    if (player.type !== 'seigneur') throw failure(400, 'invalid_role', 'Seuls les seigneurs peuvent utiliser cette ressource.');
    const period = normalizeUpdatePosition({ year: Number(player.update_year), number: Number(player.update_number) });
    if (compareUpdatePositions(period, expectedUpdate) !== 0) throw failure(409, 'update_conflict', 'La période a changé. Rechargez la seigneurie.');
    const inventory = await getSql(database, 'SELECT filles_de_joie, fille_de_joie_prevue FROM inventaire WHERE id=?', [player.inventaire_id]);
    if (!inventory) throw failure(400, 'inventory_missing', 'Inventaire introuvable.');
    if (inventory.fille_de_joie_prevue) throw failure(409, 'courtesan_pending', 'Le bonus est déjà prévu pour la prochaine mise à jour.');
    if (inventory.filles_de_joie < 1) throw failure(400, 'insufficient_resources', 'Aucune fille de joie en réserve.');
    await runSql(database, 'UPDATE inventaire SET filles_de_joie=filles_de_joie-1, fille_de_joie_prevue=1 WHERE id=?', [player.inventaire_id]);
    await runSql(database, "INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?, 'filles_de_joie', -1)", [player.id]);
  });
}

module.exports = { migrateCourtesans, reserveCourtesan };
