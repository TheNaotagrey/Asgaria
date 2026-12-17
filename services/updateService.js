const { effectiveProperties } = require('./playerEffectService');
const sqlite3 = require('sqlite3');
const { inventaireFields } = require('../transactions');
const { calculateProjection } = require('../src/seigneurieProjection');
const { resetMonthlyUses } = require('../src/gameRules');
const { runSql, getSql, allSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const {
  compareUpdatePositions, formatUpdateLabel, getLatestUnlockedUpdate,
  getNextUpdatePosition, getUnlockDateForUpdate, isUpdateUnlocked,
  normalizeUpdatePosition
} = require('../src/updateCycle');
const { validateUpdatePolicy, getUpdatePolicyBlocker } = require('../src/updatePolicy');
const { calculateIDH, revoltRisk, resolveRevolt } = require('../src/happinessRules');

const { receiveTrade } = require('../src/tradePersistence');
const { expireOffers } = require('./auctionHouseService');
const { domiciliationQuote } = require('./domiciliationService');
const { drawHappinessReward } = require('./happinessRewardService');
const RULESET_VERSION = '1026-1.6-idh';

function serviceError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function safeParse(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; }
}

function currentPosition(row, now) {
  return normalizeUpdatePosition({ year: Number(row.update_year), number: Number(row.update_number) }, now);
}

function snapshot(row, inventory, position) {
  const fields = Object.fromEntries(inventaireFields.map(field => [field, Number(inventory[field]) || 0]));
  return {
    population: Number(row.population) || 0,
    update: position,
    inventory: fields,
    infrastructures: safeParse(row.infrastructures, {}),
    counters: {
      land_transactions: Number(row.land_transactions) || 0,
      naval_transactions: Number(row.naval_transactions) || 0,
      spells_cast: Number(row.spells_cast) || 0
    }
  };
}

async function resolvePlayer(database, actor, playerId) {
  if (!actor || !Number.isInteger(Number(actor.id))) throw serviceError(401, 'unauthorized', 'Non autorisé.');
  const id = actor.isAdminActive && playerId ? Number(playerId) : null;
  const row = id
    ? await getSql(database, 'SELECT s.*, g.user_id AS owner_user_id FROM seigneuries s JOIN seigneurs g ON g.id=s.seigneur_id WHERE s.id=?', [id])
    : await getSql(database, 'SELECT s.*, g.user_id AS owner_user_id FROM seigneuries s JOIN seigneurs g ON g.id=s.seigneur_id WHERE g.user_id=?', [actor.id]);
  if (!row) throw serviceError(404, 'player_not_found', 'Seigneurie introuvable.');
  return row;
}

async function readPolicy(database, now) {
  const row = await getSql(database, 'SELECT value FROM update_policy WHERE id=1');
  return row ? validateUpdatePolicy(JSON.parse(row.value))
    : { blocked: false, limitEnabled: false, limit: getLatestUnlockedUpdate(now) };
}

function presentReport(row) {
  return {
    id: row.id,
    from_update: { year: row.from_year, number: row.from_number },
    current_update: { year: row.to_year, number: row.to_number },
    current_update_label: formatUpdateLabel({ year: row.to_year, number: row.to_number }),
    before: safeParse(row.before_json, {}),
    delta: safeParse(row.delta_json, {}),
    after: safeParse(row.after_json, {}),
    events: safeParse(row.events_json, []),
    ruleset_version: row.ruleset_version,
    created_at: row.created_at
  };
}

async function advanceSeigneurieUpdate({ dbPath, actor, playerId, expectedUpdate, now = new Date(), random = Math.random }) {
  if (!dbPath) throw new Error('Le chemin de la base est requis.');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('La date est invalide.');
  if (!expectedUpdate || !Number.isInteger(expectedUpdate.year) ||
      !Number.isInteger(expectedUpdate.number) || expectedUpdate.number < 1 || expectedUpdate.number > 10) {
    throw serviceError(400, 'invalid_expected_update', 'La période attendue est invalide.');
  }

  return withImmediateTransaction(dbPath, async database => {
    const row = await resolvePlayer(database, actor, playerId);
    const current = currentPosition(row, now);
    if (compareUpdatePositions(current, expectedUpdate) !== 0) {
      throw serviceError(409, 'update_conflict', 'La seigneurie a déjà changé. Rechargez son état.');
    }
    const next = getNextUpdatePosition(current);
    const inventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [row.inventaire_id]);
    if (!inventory) throw serviceError(400, 'inventory_missing', 'L’inventaire de cette seigneurie est introuvable.');
    const [buildingProperties, infrastructureProperties, baronyProperties, policy, lord, barony, festival] = await Promise.all([
      allSql(database, 'SELECT * FROM building_properties'),
      allSql(database, 'SELECT * FROM infrastructure_properties'),
      effectiveProperties(database,row),
      readPolicy(database, now),
      getSql(database, 'SELECT * FROM seigneurs WHERE id=?', [row.seigneur_id]),
      row.baronnie_id ? getSql(database, 'SELECT * FROM baronies WHERE id=?', [row.baronnie_id]) : Promise.resolve(null),
      getSql(database, 'SELECT * FROM player_festivals WHERE player_id=?', [row.id])
    ]);
    const domiciliation = await domiciliationQuote(database, row, inventory, buildingProperties, infrastructureProperties, baronyProperties);
    const arrivalPopulation = Number(row.population) + (domiciliation.automatic ? domiciliation.populationGain : 0);
    if (!Number.isSafeInteger(arrivalPopulation) || arrivalPopulation < 0) throw serviceError(400, 'population_overflow', 'La population résultante est trop élevée.');
    const projection = calculateProjection({
      player: { ...row, population: arrivalPopulation }, inventory, buildings: row.buildings, infrastructures: row.infrastructures,
      buildingProperties, infrastructureProperties, baronyProperties
    });
    if (projection.employment.employed > (Number(row.population) || 0)) {
      throw serviceError(400, 'population_overload', 'La mise à jour est impossible tant que la population employée dépasse la population totale.');
    }
    if (!isUpdateUnlocked(next, now)) {
      throw serviceError(400, 'date_locked', `La prochaine mise à jour (${formatUpdateLabel(next)}) sera disponible à partir du ${getUnlockDateForUpdate(next).toLocaleDateString('fr-CA')}.`);
    }
    const blocker = getUpdatePolicyBlocker(policy, next);
    if (blocker) throw serviceError(403, blocker.code, blocker.message);

    const before = snapshot(row, inventory, current);
    const state = { ...inventory };
    const events = [];
    const overflow = {};
    if (domiciliation.automatic && domiciliation.cards) {
      state.domiciliations = 0;
      // Persist the intermediate peak so the irreversible SQLite protection rule sees it,
      // even when famine later lowers the population in this same transaction.
      await runSql(database, 'UPDATE players SET population=? WHERE id=?', [arrivalPopulation, row.id]);
      if (arrivalPopulation >= 120) row.beginner_protection = 0;
      await runSql(database, 'INSERT INTO transactions (seigneurie_id,resource,amount) VALUES (?,?,?)', [row.id, 'domiciliations', -domiciliation.cards]);
      events.push({ type: 'domiciliation', title: 'Arrivée de population',
        details: `${domiciliation.cards} carte(s) de domiciliation : +${domiciliation.populationGain} habitants (${domiciliation.perCard} par carte ; base ${domiciliation.base}, effets +${domiciliation.bonus}).`, ...domiciliation });
    }
    let population = arrivalPopulation;
    let famineDeaths = 0;
    const taxBonus = Number(inventory.prime_taxe_idh) || 0;
    const production = taxBonus
      ? { ...projection.production, or_: (projection.production.or_ || 0) + taxBonus } : projection.production;
    for (const [resource, rawDelta] of Object.entries(production)) {
      if (!inventaireFields.includes(resource)) continue;
      const change = Number(rawDelta) || 0;
      if (!change) continue;
      let value = (Number(state[resource]) || 0) + change;
      if (resource === 'vivres' && value < 0) {
        const deaths = Math.min(population, Math.ceil(Math.ceil(Math.abs(value) / 15) / 2));
        if (deaths > 0) {
          population -= deaths;
          famineDeaths = deaths;
          events.push({ type: 'famine', title: 'Famine', details: `${deaths} habitants sont morts faute de vivres.` });
        }
        value = 0;
      }
      // Livre p. 40 : une dette de renommée subsiste jusqu'à son remboursement.
      if (value < 0 && resource !== 'renommee') value = 0;
      const cap = projection.capacities[resource];
      if (typeof cap === 'number' && value > cap) {
        overflow[resource] = (overflow[resource] || 0) + value - cap;
        value = cap;
      }
      if (resource === 'hommes_darmes') population = Math.max(0, population - Math.max(0, state[resource] - value));
      state[resource] = value;
    }
    if (Object.keys(overflow).length) {
      events.push({ type: 'overflow', title: 'Perte par débordement', details: Object.entries(overflow).map(([r, n]) => `${n} ${r}`).join(', ') });
    }
    if (taxBonus) {
      events.push({ type: 'idh_tax', title: 'Prime de taxe', details: `+${taxBonus} or issus du dernier bonus d’IDH.` });
    }
    const festivalBonus = festival && festival.update_year === current.year && festival.update_number === current.number ? festival.bonus : 0;
    const courtesanBonus = row.type === 'seigneur' && inventory.fille_de_joie_prevue ? 1 : 0;
    const happiness = calculateIDH({ player: { ...row, population }, inventory: state,
      buildingProperties, infrastructureProperties, lord: lord || {}, barony, baronyProperties, festivalBonus, courtesanBonus, famineDeaths });
    const risk = revoltRisk(happiness.idh, row);
    const infrastructures = safeParse(row.infrastructures, {});
    const revolt = resolveRevolt({ risk, population, inventory: state, infrastructures, properties: infrastructureProperties, player: row, buildingProperties, baronyProperties, random });
    if (festival) events.push({ type: 'festival', title: 'Fête populaire', details: `Bonus de +${festivalBonus} IDH utilisé pour cette mise à jour, puis expiré.`, bonus: festivalBonus, resources: safeParse(festival.resources_json, {}) });
    if (courtesanBonus) events.push({ type: 'fille_de_joie', title: 'Fille de joie', details: 'Bonus de +1 IDH appliqué pour cette mise à jour.', bonus: courtesanBonus });
    if (revolt.occurred) {
      population = Math.max(0, population - revolt.losses.civilians - revolt.losses.soldiers);
      state.esclaves -= revolt.losses.slaves;
      state.hommes_darmes -= revolt.losses.soldiers;
      Object.entries(revolt.losses.stolen).forEach(([resource, amount]) => { state[resource] -= amount; });
    }
    const revoltDetails = revolt.occurred
      ? `${revolt.chance}% de risque, tirage ${revolt.roll}/100 : ${revolt.losses.civilians} habitants, ${revolt.losses.soldiers} hommes d’armes et ${revolt.losses.slaves} esclaves morts. ${revolt.losses.stolenPercent}% des ressources volées. Infrastructures détruites : ${revolt.destroyed.map(item => item.label).join(', ') || 'aucune'}.`
      : revolt.reason === 'protected' ? 'Aucune révolte : la protection débutante est active.'
        : revolt.chance ? `${revolt.chance}% de risque, tirage ${revolt.roll}/100 : aucune révolte.` : 'Aucun risque de révolte pour cette mise à jour.';
    events.push({ type: 'revolt', title: revolt.occurred ? 'Révolte' : 'Révolte : aucune', details: `IDH ${happiness.idh}. ${revoltDetails}`, ...revolt });
    const happinessReward = row.type === 'seigneur' ? drawHappinessReward(happiness.idh, random) : null;
    if (happinessReward) {
      const { chance, roll, kind } = happinessReward;
      events.push({ ...happinessReward, type: 'idh_reward', title: kind ? 'Bonus d’IDH obtenu' : 'Bonus d’IDH : aucun',
        details: `IDH ${happiness.idh} · ${chance}% de chance · tirage ${roll}/100. ${happinessReward.message || 'Aucune récompense ce mois-ci.'}` });
      if (kind === 'population') {
        population += happinessReward.population;
        if (!Number.isSafeInteger(population)) throw serviceError(400, 'population_overflow', 'La population résultante est trop élevée.');
        await runSql(database, 'UPDATE players SET miliciens=miliciens+? WHERE id=?', [happinessReward.militia, row.id]);
      } else if (kind === 'soldiers') {
        await runSql(database, 'UPDATE inventaire SET soldats_idh_en_reserve=soldats_idh_en_reserve+? WHERE id=?', [happinessReward.soldiers, inventory.id]);
      }
    }
    if (taxBonus || happinessReward?.kind === 'tax') {
      await runSql(database, 'UPDATE inventaire SET prime_taxe_idh=? WHERE id=?', [happinessReward?.gold || 0, inventory.id]);
    }
    // Destruction can shrink storage: use the surviving infrastructure for overflow and deliveries.
    const afterProjection = calculateProjection({ player: { ...row, population }, inventory: state,
      buildings: row.buildings, infrastructures, buildingProperties, infrastructureProperties, baronyProperties });
    const revoltOverflow = {};
    Object.entries(afterProjection.capacities).forEach(([resource, capacity]) => {
      if (capacity < projection.capacities[resource] && Number(state[resource]) > capacity) {
        revoltOverflow[resource] = state[resource] - capacity;
        overflow[resource] = (overflow[resource] || 0) + revoltOverflow[resource];
        if (resource === 'hommes_darmes') population = Math.max(0, population - revoltOverflow[resource]);
        state[resource] = capacity;
      }
    });
    if (Object.keys(revoltOverflow).length) events.push({ type: 'revolt_overflow', title: 'Perte de stockage après révolte', details: Object.entries(revoltOverflow).map(([key, amount]) => `${amount} ${key}`).join(', ') });
    await runSql(database,
      `UPDATE inventaire SET ${inventaireFields.map(field => `${field}=?`).join(',')} WHERE id=?`,
      [...inventaireFields.map(field => Number(state[field]) || 0), inventory.id]);
    const renewedInfrastructures = resetMonthlyUses(infrastructures, infrastructureProperties);
    await runSql(database,
      'UPDATE players SET population=?,update_year=?,update_number=?,land_transactions=0,naval_transactions=0,buildings=?,infrastructures=? WHERE id=?',
      [population, next.year, next.number,
        JSON.stringify(resetMonthlyUses(row.buildings, buildingProperties)),
        JSON.stringify(renewedInfrastructures), row.id]);
    await runSql(database, 'DELETE FROM player_festivals WHERE player_id=?', [row.id]);
    if (inventory.fille_de_joie_prevue) await runSql(database, 'UPDATE inventaire SET fille_de_joie_prevue=0 WHERE id=?', [inventory.id]);
    await runSql(database, 'UPDATE seigneuries_info SET spells_cast=0 WHERE player_id=?', [row.id]);
    const delivery = await receiveTrade(database, row.id, next, afterProjection.capacities, state, now);
    if (Object.keys(delivery.overflow).length) {
      events.push({ type: 'delivery_overflow', title: 'Réception partielle', details: `Certaines ressources reçues ont été perdues faute de place : ${Object.entries(delivery.overflow).map(([r, n]) => `${n} ${r}`).join(', ')}.` });
    }
    const auctionReturns = await expireOffers(database, row.id, next, state, afterProjection.capacities, events);
    const after = snapshot({ ...row, population, infrastructures: JSON.stringify(renewedInfrastructures), land_transactions: 0, naval_transactions: 0, spells_cast: 0 }, state, next);
    const delta = {
      population: after.population - before.population,
      domiciliation,
      inventory: Object.fromEntries(inventaireFields.map(field => [field, after.inventory[field] - before.inventory[field]])),
      production,
      tax: taxBonus ? { ...projection.tax, or_: projection.tax.or_ + taxBonus } : projection.tax,
      consumption: projection.consumption,
      happiness: { ...happiness, festivalBonus, courtesanBonus, famineDeaths, reward: happinessReward },
      revolt,
      received: delivery.received,
      auctionReturns,
      overflow: Object.fromEntries([...new Set([...Object.keys(overflow), ...Object.keys(delivery.overflow), ...Object.keys(auctionReturns.overflow)])]
        .map(field => [field, (overflow[field] || 0) + (delivery.overflow[field] || 0) + (auctionReturns.overflow[field] || 0)]))
    };
    const inserted = await runSql(database,
      `INSERT INTO player_update_reports
       (player_id,initiated_by_user_id,from_year,from_number,to_year,to_number,ruleset_version,before_json,delta_json,after_json,events_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [row.id, actor.id, current.year, current.number, next.year, next.number, RULESET_VERSION,
        JSON.stringify(before), JSON.stringify(delta), JSON.stringify(after), JSON.stringify(events)]);
    return { id: inserted.lastID, from_update: current, current_update: next,
      current_update_label: formatUpdateLabel(next), before, delta, after, events,
      ruleset_version: RULESET_VERSION };
  });
}

async function getUpdateReport({ dbPath, actor, reportId }) {
  if (!actor || !Number.isInteger(Number(actor.id))) throw serviceError(401, 'unauthorized', 'Non autorisé.');
  const id = Number(reportId);
  if (!Number.isSafeInteger(id) || id < 1) throw serviceError(404, 'report_not_found', 'Relevé introuvable.');
  const database = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY);
  try {
    const row = await getSql(database,
      `SELECT r.*, g.user_id AS owner_user_id FROM player_update_reports r
       JOIN players p ON p.id=r.player_id JOIN seigneurs g ON g.id=p.seigneur_id WHERE r.id=?`, [id]);
    if (!row || (!actor.isAdminActive && row.owner_user_id !== Number(actor.id))) {
      throw serviceError(404, 'report_not_found', 'Relevé introuvable.');
    }
    return presentReport(row);
  } finally {
    await new Promise((resolve, reject) => database.close(error => error ? reject(error) : resolve()));
  }
}

module.exports = { RULESET_VERSION, advanceSeigneurieUpdate, getUpdateReport, formatStoredReport: presentReport };
