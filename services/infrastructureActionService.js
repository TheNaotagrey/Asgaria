const EffectSources = require('../src/effectSources');
const { effectiveProperties } = require('./playerEffectService');
const { operationalCount, repairRatio, instantProductionState, lifetimeProductionState } = require('../src/gameRules');
const { isBuildingAvailable } = require('../src/playerTypes');
const { inventaireFields } = require('../transactions');
const { calculateProjection } = require('../src/seigneurieProjection');
const { employmentAllowed } = require('../src/employmentPolicy');
const { allSql, getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');

function actionError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function integer(value, label, minimum = 1) {
  const parsed = typeof value === 'number' ? value : (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN);
  if (!Number.isSafeInteger(parsed) || parsed < minimum) throw actionError(`${label} invalide.`);
  return parsed;
}

function parseObject(value, label, fallback = {}) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value || '{}'); }
    catch (_) { throw actionError(`${label} invalide.`); }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw actionError(`${label} invalide.`);
  return parsed;
}

function effectsFor(property) {
  let effects;
  try { effects = JSON.parse(property.effects || '[]'); }
  catch (_) { throw actionError('Effets de l’infrastructure invalides.'); }
  if (!Array.isArray(effects)) throw actionError('Effets de l’infrastructure invalides.');
  return effects;
}

function numberOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

async function loadPlayer(database, actor, requestedPlayerId) {
  if (!actor || !Number.isSafeInteger(Number(actor.id))) throw actionError('Non autorisé.', 401);
  const overrideId = actor.isAdminActive && requestedPlayerId !== undefined && requestedPlayerId !== null && requestedPlayerId !== ''
    ? integer(requestedPlayerId, 'Seigneurie') : null;
  const player = overrideId
    ? await getSql(database, 'SELECT * FROM seigneuries WHERE id=?', [overrideId])
    : await getSql(database,
      'SELECT s.* FROM seigneuries s JOIN seigneurs g ON g.id=s.seigneur_id WHERE g.user_id=?', [actor.id]);
  if (!player) throw actionError('Seigneurie introuvable.', 404);
  return player;
}

async function loadContext(database, player) {
  const inventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [player.inventaire_id]);
  if (!inventory) throw actionError('Inventaire introuvable.', 404);
  const [buildingProperties, infrastructureProperties, baronyProperties] = await Promise.all([
    allSql(database, 'SELECT * FROM building_properties'),
    allSql(database, 'SELECT * FROM infrastructure_properties'),
    effectiveProperties(database,player)
  ]);
  return { inventory, buildingProperties, infrastructureProperties, baronyProperties };
}

function currentInfrastructure(infrastructures, id) {
  const value = infrastructures[id] === undefined ? (infrastructures[String(id)] === undefined ? 0 : infrastructures[String(id)]) : infrastructures[id];
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value, built: numberOrZero(value.built) };
  return { built: numberOrZero(value) };
}

function employmentResult(player, inventory, buildings, infrastructures, props) {
  return calculateProjection({ player, inventory, buildings, infrastructures,
    buildingProperties: props.buildingProperties, infrastructureProperties: props.infrastructureProperties,
    baronyProperties: props.baronyProperties });
}

async function destroyInfrastructure({ dbPath, actor, playerId, infrastructureId, damage = false }) {
  const id = integer(infrastructureId, 'Infrastructure');
  return withImmediateTransaction(dbPath, async database => {
    const player = await loadPlayer(database, actor, playerId);
    const infrastructures = parseObject(player.infrastructures, 'État des infrastructures');
    const property = await getSql(database, 'SELECT * FROM infrastructure_properties WHERE id=?', [id]);
    if (!property) throw actionError('Infrastructure introuvable.');
    let nextBuilt;
    if (damage) {
      if (!actor.isAdminActive) throw actionError('Seule l’administration peut enregistrer un sinistre.', 403);
      if (!isBuildingAvailable(property, player.type)) throw actionError('Infrastructure incompatible.');
      breakCopy(infrastructures, id, property);
      nextBuilt = infrastructures[id].built;
      await require('./changeLogService').logAdminChange(database, { table: 'seigneuries', action: 'update',
        key: String(player.id), before: { infrastructures: player.infrastructures },
        after: { infrastructures: JSON.stringify(infrastructures) }, user: actor, strict: true });
    } else {
      nextBuilt = removeCopy(infrastructures, id, property, 'Aucune infrastructure à détruire.', true);
    }
    const { inventory, ...props } = await loadContext(database, player);
    const currentEmployment = employmentResult(player, inventory, parseObject(player.buildings, 'État des bâtiments'), player.infrastructures, props);
    const projection = employmentResult(player, inventory, parseObject(player.buildings, 'État des bâtiments'), infrastructures, props);
    if (!employmentAllowed(currentEmployment.employment.employed, projection.employment.employed, player.population)) {
      throw actionError('Cette destruction augmenterait le travail au-delà de la population disponible.');
    }
    await runSql(database, 'UPDATE players SET infrastructures=? WHERE id=?', [JSON.stringify(infrastructures), player.id]);
    return { infrastructure: { id, built: nextBuilt }, employment: projection.employment, employmentDetails: projection.employmentDetails };
  });
}

async function loadActionConstruction(database, player, id, building) {
  const field = building ? 'buildings' : 'infrastructures';
  const properties = building ? 'building_properties' : 'infrastructure_properties';
  const constructions = parseObject(player[field] || '{}', 'État des constructions');
  const entry = currentInfrastructure(constructions, id);
  const count = building ? Number(entry.active) : operationalCount(entry);
  if (!Number.isSafeInteger(count) || count < 1 || count > entry.built) {
    throw actionError(building ? 'Ce bâtiment doit être actif.' : "Cette infrastructure n’est pas construite.");
  }
  const property = await getSql(database, 'SELECT * FROM ' + properties + ' WHERE id=?', [id]);
  if (!property || (building && !isBuildingAvailable(property, player.type))) {
    throw actionError('Construction introuvable.');
  }
  return { field, constructions, entry, count, property, effects: effectsFor(property) };
}

async function assignInfrastructureWorkers({ dbPath, actor, playerId, infrastructureId, effectIndex, quantity, building = false }) {
  const id = integer(infrastructureId, 'Infrastructure');
  const index = integer(effectIndex, 'Effet', 0);
  const amount = integer(quantity, 'Quantité', 0);
  return withImmediateTransaction(dbPath, async database => {
    const player = await loadPlayer(database, actor, playerId);
    const { field, constructions, entry: existing, count, effects } = await loadActionConstruction(database, player, id, building);
    const effect = effects[index];
    if (!effect || effect.type !== 'variable_workers') throw actionError('Effet d’affectation introuvable.');
    const maxWorkers = Number(effect.max_workers);
    if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 0 || !Number.isSafeInteger(existing.built) || existing.built < 0 ||
        !Number.isSafeInteger(maxWorkers * count)) {
      throw actionError('Limite de travailleurs de l’infrastructure invalide.');
    }
    if (amount > maxWorkers * count) throw actionError('La quantité dépasse le maximum de travailleurs pour cette construction.');
    const { inventory, ...props } = await loadContext(database, player);
    const currentEmployment = employmentResult(player, inventory, player.buildings, player.infrastructures, props);
    const updated = { ...existing, [`effect_${index}_workers`]: amount };
    constructions[id] = updated;
    const projection = employmentResult(player, inventory, building ? constructions : player.buildings,
      building ? player.infrastructures : constructions, props);
    if (!employmentAllowed(currentEmployment.employment.employed, projection.employment.employed, player.population)) {
      throw actionError('Travailleurs insuffisants pour cette affectation.');
    }
    await runSql(database, 'UPDATE players SET ' + field + '=? WHERE id=?', [JSON.stringify(constructions), player.id]);
    return { [field]: constructions, employment: projection.employment, employmentDetails: projection.employmentDetails };
  });
}

async function useInfrastructureProduction({ dbPath, actor, playerId, infrastructureId, effectIndex, quantity, building = false }) {
  const id = integer(infrastructureId, 'Infrastructure');
  const index = integer(effectIndex, 'Effet', 0);
  const amount = integer(quantity, 'Quantité');
  return withImmediateTransaction(dbPath, async database => {
    const player = await loadPlayer(database, actor, playerId);
    const { field, constructions, entry, count, property, effects } = await loadActionConstruction(database, player, id, building);
    const effect = effects[index];
    if (!effect || effect.type !== 'instant_production') throw actionError('Effet de production immédiate introuvable.');
    if (!inventaireFields.includes(effect.resource)) throw actionError('Ressource produite invalide.');
    const productionPerUse = Number(effect.amount);
    if (!Number.isSafeInteger(productionPerUse) || productionPerUse < 1 || !Number.isSafeInteger(productionPerUse * amount)) {
      throw actionError('Quantité de production invalide.');
    }
    const usesPerMonth = effect.uses_per_month === undefined || effect.uses_per_month === null || effect.uses_per_month === ''
      ? 0 : Number(effect.uses_per_month);
    if (!Number.isSafeInteger(usesPerMonth) || usesPerMonth < 0) throw actionError('Limite d’utilisations de l’effet invalide.');
    const key = `effect_${index}_remaining`;
    const { inventory, ...props } = await loadContext(database, player);
    const bonus = EffectSources.monthlyBonus(EffectSources.passiveSources(player, props), effect.resource);
    const recipe = instantProductionState(property, effects, index, entry, count, bonus);
    if (recipe.blocked) throw actionError(recipe.usage
      ? 'Aucun exemplaire disponible pour cette recette durant cette période.'
      : 'Une autre recette de ce groupe a déjà été utilisée durant cette période.');
    if (usesPerMonth > 0 && (!Number.isSafeInteger(recipe.remaining) || amount > recipe.remaining)) {
      throw actionError('Utilisations insuffisantes pour cet effet.');
    }
    const lifetime = lifetimeProductionState(effect, index, entry);
    if (!lifetime.valid || !Number.isSafeInteger(lifetime.produced + productionPerUse * amount)) {
      throw actionError('Le plafond de production à vie ou son compteur est invalide.');
    }
    if (lifetime.remaining != null && amount > lifetime.remaining) {
      throw actionError('Le plafond de production à vie serait dépassé.');
    }
    const costObject = effect.costs === undefined ? {} : effect.costs;
    if (!costObject || typeof costObject !== 'object' || Array.isArray(costObject)) throw actionError('Coûts de l’effet invalides.');
    const costs = {};
    for (const [resource, raw] of Object.entries(costObject)) {
      if (!inventaireFields.includes(resource)) throw actionError(`Ressource de coût invalide : ${resource}.`);
      const perUse = Number(raw);
      const total = perUse * amount;
      if (!Number.isSafeInteger(perUse) || perUse < 0 || !Number.isSafeInteger(total)) throw actionError(`Coût invalide pour ${resource}.`);
      costs[resource] = total;
    }
    for (const [resource, cost] of Object.entries(costs)) {
      if (numberOrZero(inventory[resource]) < cost) throw actionError(`Ressources insuffisantes : ${resource}.`);
    }
    const produced = productionPerUse * amount;
    await require('./militaryService').debitPopulation(database, player.id, costs);
    const inventoryAfter = { ...inventory };
    for (const [resource, cost] of Object.entries(costs)) inventoryAfter[resource] = numberOrZero(inventoryAfter[resource]) - cost;
    inventoryAfter[effect.resource] = numberOrZero(inventoryAfter[effect.resource]) + produced;
    const projection = employmentResult(player, inventoryAfter, player.buildings, player.infrastructures, props);
    const currentEmployment = employmentResult(player, inventory, player.buildings, player.infrastructures, props);
    if (!employmentAllowed(currentEmployment.employment.employed, projection.employment.employed + (costs.hommes_darmes || 0), player.population)) {
      throw actionError('Population insuffisante pour cette production.');
    }
    if (effect.resource === 'hommes_darmes') {
      if (inventoryAfter.hommes_darmes > projection.capacities.hommes_darmes) throw actionError('Capacité des hommes d’armes insuffisante.');
      if (numberOrZero(inventoryAfter.hommes_darmes) > Number(player.population || 0)) throw actionError('Population insuffisante pour cette production.');
      if (projection.employment.employed + projection.employment.slaves > Number(player.population || 0)) {
        throw actionError('Travailleurs insuffisants après cette production.');
      }
    }
    for (const [resource, cost] of Object.entries(costs)) {
      if (cost) await runSql(database, `UPDATE inventaire SET ${resource}=${resource}-? WHERE id=? AND ${resource}>=?`, [cost, player.inventaire_id, cost]);
      const actual = await getSql(database, `SELECT ${resource} AS value FROM inventaire WHERE id=?`, [player.inventaire_id]);
      if (!actual) throw actionError('Inventaire introuvable.', 404);
      if (numberOrZero(actual.value) !== numberOrZero(inventory[resource]) - cost) throw actionError(`Débit impossible pour ${resource}.`);
      if (cost) await runSql(database, 'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)', [player.id, resource, -cost]);
    }
    if (produced) await runSql(database, `UPDATE inventaire SET ${effect.resource}=${effect.resource}+? WHERE id=?`, [produced, player.inventaire_id]);
    if (produced) await runSql(database, 'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)', [player.id, effect.resource, produced]);
    if (recipe.group) {
      entry.production_choices = { ...entry.production_choices,
        [recipe.group]: recipe.usage
          ? { usage: { ...recipe.usage, [effect.resource]: recipe.spent + amount } }
          : { resource: effect.resource, spent: recipe.spent + amount } };
    }
    if (usesPerMonth > 0) {
      entry[key] = recipe.usage ? Math.max(0, entry.built * usesPerMonth - recipe.spent - amount)
        : recipe.group ? recipe.remaining - amount : numberOrZero(entry[key]) - amount;
    } else delete entry[key];
    entry[lifetime.key] = lifetime.produced + produced;
    constructions[id] = entry;
    await runSql(database, 'UPDATE players SET ' + field + '=? WHERE id=?', [JSON.stringify(constructions), player.id]);
    const finalInventory = await getSql(database, 'SELECT * FROM inventaire WHERE id=?', [player.inventaire_id]);
    return { [field]: constructions, inventaire: finalInventory };
  });
}

// L’appelant écrit la possession dans la transaction de l’événement (administration, guerre…).
function breakCopy(infrastructures, id, property) {
  if (repairRatio(property) === null) throw actionError('Cette infrastructure n’est pas brisable.');
  const entry = currentInfrastructure(infrastructures, id);
  if (!operationalCount(entry)) throw actionError('Aucun exemplaire intact à briser.');
  entry.broken = (entry.broken || 0) + 1;
  // Conserver les utilisations déjà dépensées, y compris après réparation.
  effectsFor(property).forEach((effect, index) => {
    if (effect.type !== 'variable_workers') return;
    const key = `effect_${index}_workers`;
    entry[key] = Math.min(numberOrZero(entry[key]), Number(effect.max_workers) * operationalCount(entry));
  });
  infrastructures[id] = entry;
}

function removeCopy(infrastructures, id, property, missing = 'Infrastructure intacte à transformer absente.', demolish = false) {
  const existing = currentInfrastructure(infrastructures, id);
  if (!Number.isSafeInteger(existing.built) || existing.built < 1) throw actionError(missing);
  if (demolish && existing.broken > 0) existing.broken -= 1;
  else if (!operationalCount(existing)) throw actionError(missing);
  const effects = effectsFor(property);
  const nextBuilt = existing.built - 1;
  const updated = { ...existing, built: nextBuilt };
  effects.forEach((effect, index) => {
    if (effect.type === 'instant_production') {
      const perMonth = effect.uses_per_month === undefined || effect.uses_per_month === null || effect.uses_per_month === ''
        ? 0 : Number(effect.uses_per_month);
      if (!Number.isSafeInteger(perMonth) || perMonth < 0) throw actionError('Limite d’utilisations de l’effet invalide.');
      if (perMonth > 0) {
        const key = `effect_${index}_remaining`;
        if (effect.per_building === false) {
          if (!nextBuilt) delete updated[key];
        } else {
          const remaining = numberOrZero(existing[key]) - perMonth;
          if (remaining > 0) updated[key] = remaining;
          else delete updated[key];
        }
      }
    }
    if (effect.type === 'variable_workers') {
      const key = `effect_${index}_workers`;
      const maxWorkers = Number(effect.max_workers);
      if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 0 || !Number.isSafeInteger(maxWorkers * operationalCount(updated))) {
        throw actionError('Limite de travailleurs de l’infrastructure invalide.');
      }
      const assigned = Math.max(0, Math.min(numberOrZero(existing[key]), maxWorkers * operationalCount(updated)));
      if (assigned) updated[key] = assigned;
      else delete updated[key];
    }
  });
  if (nextBuilt) infrastructures[id] = updated;
  else if (updated.production_choices) infrastructures[id] = { built: 0, production_choices: updated.production_choices };
  else delete infrastructures[id];
  return nextBuilt;
}

module.exports = { breakCopy, removeCopy, destroyInfrastructure, assignInfrastructureWorkers, useInfrastructureProduction };
