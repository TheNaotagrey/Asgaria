const { effectiveProperties } = require('../services/playerEffectService');
const sqlite3 = require('sqlite3');
const DomiciliationRules = require('./domiciliationRules');
const { normalizeTradeResources } = require('./tradeValidation');
const { allSql } = require('./sqliteTransaction');
const { inventaireFields } = require('../transactions');
const { calculateProjection } = require('./seigneurieProjection');
const { normalizeUpdatePosition, compareUpdatePositions } = require('./updateCycle');
const { tradeCapacity, tradeLinkCost } = require('./gameRules');
const { recordTradeMessage } = require('../services/tradeMessagingService');
const { resolvePlayer, linkInfluenceQuote, debitInfluence } = require('../services/influenceService');

function clientError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function runSql(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function(err) {
      if (err) return reject(err);
      resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function getSql(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

async function withTransaction(databasePath, work) {
  const database = new sqlite3.Database(databasePath);
  database.configure('busyTimeout', 5000);
  try {
    await runSql(database, 'BEGIN IMMEDIATE');
    const result = await work(database);
    await runSql(database, 'COMMIT');
    return result;
  } catch (error) {
    try { await runSql(database, 'ROLLBACK'); } catch {}
    throw error;
  } finally {
    database.close();
  }
}

function tradeLinkTableFor(type) {
  return type === 'naval' ? 'trade_lines' : 'trade_routes';
}

async function countTradeLinks(database, baronyId) {
  if (!baronyId) return { land: 0, naval: 0 };
  return getSql(database, `SELECT
    (SELECT COUNT(*) FROM trade_routes WHERE barony_id_1=? OR barony_id_2=?) AS land,
    (SELECT COUNT(*) FROM trade_lines WHERE barony_id_1=? OR barony_id_2=?) AS naval`,
  [baronyId, baronyId, baronyId, baronyId]);
}

async function receiveTrade(database, playerId, period, capacities, inventory, now, tradeId = null) {
  const received = {};
  const overflow = {};
  const rows = await allSql(database,
    "SELECT * FROM trade_transactions WHERE destination_id=? AND state='Approuvée' AND COALESCE(received,0)=0 AND (? IS NULL OR id=?) ORDER BY id",
    [playerId, tradeId, tradeId]);
  for (const row of rows) {
    const origin = normalizeUpdatePosition({ year: Number(row.origin_update_year), number: Number(row.origin_update_number) }, now);
    if (!Number.isInteger(origin.year) || !Number.isInteger(origin.number) ||
        origin.number < 1 || origin.number > 10 || compareUpdatePositions(period, origin) < 0) continue;
    const resources = JSON.parse(row.resources || '{}');
    for (const [resource, rawAmount] of Object.entries(resources)) {
      const amount = parseInt(rawAmount, 10) || 0;
      if (!inventaireFields.includes(resource) || amount <= 0) continue;
      const current = Number(inventory[resource]) || 0;
      const cap = capacities[resource];
      const granted = typeof cap === 'number' ? Math.min(amount, Math.max(cap - current, 0)) : amount;
      if (granted < amount) overflow[resource] = (overflow[resource] || 0) + amount - granted;
      if (!granted) continue;
      await runSql(database, `UPDATE inventaire SET ${resource}=${resource}+? WHERE id=?`, [granted, inventory.id]);
      await runSql(database, 'INSERT INTO transactions (seigneurie_id,resource,amount) VALUES (?,?,?)', [playerId, resource, granted]);
      inventory[resource] = current + granted;
      received[resource] = (received[resource] || 0) + granted;
    }
    await runSql(database, `UPDATE trade_transactions SET received=1,
      received_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), received_update_year=?, received_update_number=? WHERE id=?`,
    [period.year, period.number, row.id]);
  }
  return { received, overflow };
}

async function createTradeTransactionAtomically(databasePath, transaction) {
  const {
    seigneurieId, inventoryId, startBaronyId, targetBaronyId,
    resources, type, destinationId, reason
  } = transaction;
  return withTransaction(databasePath, async database => {
    const table = tradeLinkTableFor(type);
    const link = await getSql(database,
      `SELECT id FROM ${table} WHERE (barony_id_1=? AND barony_id_2=?) OR (barony_id_1=? AND barony_id_2=?) LIMIT 1`,
      [startBaronyId, targetBaronyId, targetBaronyId, startBaronyId]);
    const neighbor = !link && type === 'land' && await getSql(database,
      'SELECT 1 FROM barony_connections WHERE (barony_id_1=? AND barony_id_2=?) OR (barony_id_1=? AND barony_id_2=?)',
      [startBaronyId,targetBaronyId,targetBaronyId,startBaronyId]);
    if (!link && !neighbor) throw clientError('Aucune liaison commerciale valide vers cette destination');

    // Re-read the transport and its prerequisites under the same lock as the debit.
    const player = await getSql(database, 'SELECT * FROM players WHERE id=?', [seigneurieId]);
    if (!player || player.inventaire_id !== inventoryId) throw clientError('Inventaire expéditeur introuvable.');
    normalizeTradeResources(resources, inventaireFields);
    if (!DomiciliationRules.canSend(player.type, resources)) throw clientError('Seuls les mercenaires peuvent envoyer des domiciliations.');
    const destination = await getSql(database, 'SELECT * FROM seigneuries WHERE id=? AND baronnie_id=?', [destinationId, targetBaronyId]);
    const origin = await getSql(database, 'SELECT 1 FROM seigneuries_info WHERE player_id=? AND baronnie_id=?', [seigneurieId, startBaronyId]);
    if (!destination || !origin) throw clientError('La seigneurie de départ ou de destination a changé.');
    const originUpdate = normalizeUpdatePosition({ year: player.update_year, number: player.update_number });
    const destinationUpdate = normalizeUpdatePosition({ year: destination.update_year, number: destination.update_number });
    const properties = await new Promise((resolve, reject) => database.all('SELECT * FROM infrastructure_properties', [], (error, rows) => error ? reject(error) : resolve(rows)));
    const barony = await effectiveProperties(database,{...player,baronnie_id:startBaronyId});
    const buildingProperties = player.buildings && player.buildings !== '{}'
      ? await allSql(database, 'SELECT id, effects FROM building_properties') : [];
    const maxTransactions = tradeCapacity(player.infrastructures, properties, barony, player.buildings, buildingProperties)[type];
    if (!(maxTransactions > 0)) throw clientError('Aucun transport commercial disponible avec ses infrastructures requises.');

    const fields = Object.keys(resources);
    const amounts = fields.map(field => resources[field]);
    const balanceUpdate = await runSql(database,
      `UPDATE inventaire SET ${fields.map(field => `${field}=${field}-?`).join(', ')} WHERE id=? AND ${fields.map(field => `${field}>=?`).join(' AND ')}`,
      [...amounts, inventoryId, ...amounts]);
    if (balanceUpdate.changes !== 1) throw clientError('Ressources insuffisantes');
    await require('../services/militaryService').debitPopulation(database, seigneurieId, resources);

    const counterField = type === 'naval' ? 'naval_transactions' : 'land_transactions';
    const counter = await runSql(database,
      `UPDATE players SET ${counterField}=${counterField}+1 WHERE id=? AND ${counterField}<?`,
      [seigneurieId, maxTransactions]);
    if (counter.changes !== 1) throw clientError('Limite de transactions atteinte');

    for (const field of fields) {
      await runSql(database, 'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)',
        [seigneurieId, field, -resources[field]]);
    }
    const created = await runSql(database,
      "INSERT INTO trade_transactions (origin_id, destination_id, origin_update_year, origin_update_number, resources, type, state, reason, created_at) VALUES (?,?,?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
      [seigneurieId, destinationId, originUpdate.year, originUpdate.number, JSON.stringify(resources), type, 'Approuvée', reason]);
    if (compareUpdatePositions(destinationUpdate, originUpdate) >= 0) {
      const inventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [destination.inventaire_id]);
      if (!inventory) throw clientError('Inventaire destinataire introuvable.');
      const [destinationBuildings, destinationBarony] = await Promise.all([
        destination.buildings && destination.buildings !== '{}'
          ? allSql(database, 'SELECT * FROM building_properties') : [],
        effectiveProperties(database,destination)
      ]);
      const { capacities } = calculateProjection({ player: destination, inventory,
        buildingProperties: destinationBuildings, infrastructureProperties: properties, baronyProperties: destinationBarony });
      await receiveTrade(database, destinationId, destinationUpdate, capacities, inventory, new Date(), created.lastID);
    }
    await recordTradeMessage(database, created.lastID, 'sent');
    return created.lastID;
  });
}

async function createTradeLinkAtomically(databasePath, link) {
  const { seigneurieId, startId, targetId, type, storedPath } = link;
  if (!['land', 'naval'].includes(type)) throw clientError('Type de liaison invalide.');
  return withTransaction(databasePath, async database => {
    const table = tradeLinkTableFor(type);
    const existing = await getSql(database,
      `SELECT id FROM ${table} WHERE (barony_id_1=? AND barony_id_2=?) OR (barony_id_1=? AND barony_id_2=?) LIMIT 1`,
      [startId, targetId, targetId, startId]);
    if (existing) throw clientError('Cette liaison commerciale existe déjà');
    const player = await resolvePlayer(database, link.actor, link.playerId);
    if (player.id !== seigneurieId || player.baronnie_id !== startId) throw clientError('La seigneurie a changé. Rechargez la page.');
    if (!['seigneur', 'eveque'].includes(player.type || 'seigneur')) throw clientError('Ce rôle ne peut pas construire de liaison commerciale.');
    const target = await getSql(database, 'SELECT seigneur_id FROM baronies WHERE id=?', [targetId]);
    if (!target || !target.seigneur_id || startId === targetId) throw clientError('Baronnie de destination invalide.');
    const path = type === 'naval' ? storedPath : [startId, ...storedPath, targetId];
    if (!path.length || path.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(path).size !== path.length) throw clientError('Chemin invalide.');
    // La carte peut changer entre la prévisualisation et le débit : relire sous verrou.
    if (type === 'naval') {
      for (const [baronyId, zoneId] of [[startId, path[0]], [targetId, path[path.length - 1]]]) {
        if (!await getSql(database, 'SELECT 1 FROM maritime_zone_baronies WHERE barony_id=? AND zone_id=?', [baronyId, zoneId])) throw clientError('Le chemin maritime ne touche pas les deux baronnies.');
      }
    }
    let distance = 0;
    for (let index = 1; index < path.length; index++) {
      const connectionTable = type === 'naval' ? 'maritime_zone_connections' : 'barony_connections';
      const prefix = type === 'naval' ? 'zone' : 'barony';
      const edge = await getSql(database, `SELECT distance FROM ${connectionTable} WHERE (${prefix}_id_1=? AND ${prefix}_id_2=?) OR (${prefix}_id_1=? AND ${prefix}_id_2=?)`, [path[index-1], path[index], path[index], path[index-1]]);
      if (!edge) throw clientError('Le chemin contient des étapes non adjacentes.');
      distance += Number(edge.distance) > 0 ? Number(edge.distance) : 1;
    }
    const influence = await linkInfluenceQuote(database, player, targetId);
    const { resource, cost } = tradeLinkCost(type, path.length);
    if (!Number.isSafeInteger(cost) || cost < 1) throw clientError('Coût de liaison invalide.');
    const debit = await runSql(database, `UPDATE inventaire SET ${resource}=${resource}-? WHERE id=? AND ${resource}>=?`, [cost, player.inventaire_id, cost]);
    if (debit.changes !== 1) throw clientError(`Ressources insuffisantes : ${resource}.`);
    for (const item of influence) await debitInfluence(database, player.id, item, item.amount, 'Création de liaison commerciale');
    await runSql(database, 'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)', [seigneurieId, resource, -cost]);
    const created = await runSql(database, `INSERT INTO ${table} (barony_id_1, barony_id_2, path) VALUES (?,?,?)`,
      [startId, targetId, JSON.stringify(storedPath)]);
    return { id: created.lastID, cost, resource, influence, distance, zones: type === 'naval' ? path.length : undefined };
  });
}

module.exports = { countTradeLinks, receiveTrade, createTradeTransactionAtomically, createTradeLinkAtomically };
