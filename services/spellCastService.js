const { inventaireFields } = require('../transactions');
const { withImmediateTransaction, getSql, allSql, runSql } = require('../src/sqliteTransaction');
const { findSpellTargets } = require('../src/spellTargeting');
const {
  SpellSuccessEffect, SpellBasicDiscountEffect, SpellAdvancedDiscountEffect,
  SpellRangeEffect, SpellMaxPerMonthEffect
} = require('../effects');
const luxuryResources = ['fourrure','ivoire','soie','huile','teinture','epices','sel','perle','encens','vin','pierre_precieuse'];

function spellError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function validateAmounts(amounts, label) {
  if (!amounts || typeof amounts !== 'object' || Array.isArray(amounts)) {
    throw spellError(400, 'invalid_spell_cost', `${label} invalide.`);
  }
  for (const [resource, amount] of Object.entries(amounts)) {
    if (!inventaireFields.includes(resource) || !Number.isSafeInteger(amount) || amount < 0) {
      throw spellError(400, 'invalid_spell_cost', `${label} invalide pour la ressource « ${resource} ».`);
    }
  }
}

function parseJson(value, fallback, label) {
  try { return value ? JSON.parse(value) : fallback; }
  catch (_) { throw spellError(400, 'invalid_spell_definition', `${label} mal configuré.`); }
}

function applyModifier(context, definition, count) {
  const amount = Number(definition.amount) || 0;
  const constructors = {
    spell_success: SpellSuccessEffect,
    spell_basic_discount: SpellBasicDiscountEffect,
    spell_advanced_discount: SpellAdvancedDiscountEffect,
    spell_range: SpellRangeEffect,
    spell_max_per_month: SpellMaxPerMonthEffect
  };
  if (definition.type === 'advanced_spell_max' && Number.isSafeInteger(amount) && amount > 0) {
    context.advancedSpellMax += amount * count;
  }
  const Effect = constructors[definition.type];
  if (Effect) new Effect(amount).apply(context, count);
}

async function getCurrentSpellContext(database, source) {
  const context = { spellSuccessBonus: 0, basicSpellDiscount: 0, advancedSpellDiscount: 0, advancedSpellMax: 0, spellRangeBonus: 0, spellMax: 0 };
  const infrastructures = parseJson(source.infrastructures, {}, 'Infrastructures');
  const properties = await allSql(database, 'SELECT id, effects FROM infrastructure_properties ORDER BY id');
  for (const property of properties || []) {
    const entry = infrastructures[property.id] || infrastructures[String(property.id)] || 0;
    const count = Number(typeof entry === 'object' ? entry.built || 0 : entry) || 0;
    if (!count) continue;
    for (const definition of parseJson(property.effects, [], 'Effets d’infrastructure')) applyModifier(context, definition, count);
  }
  const buildings = parseJson(source.buildings, {}, 'Bâtiments');
  if (Object.keys(buildings).length) {
    const buildingProperties = await allSql(database, 'SELECT id, effects FROM building_properties ORDER BY id');
    for (const property of buildingProperties) {
      const active = Number(buildings[property.id]?.active) || 0;
      if (!active) continue;
      for (const definition of parseJson(property.effects, [], 'Effets de bâtiment')) applyModifier(context, definition, active);
    }
  }
  if (source.baronnie_id) {
    const property = await getSql(database, 'SELECT effects FROM barony_properties WHERE barony_id=?', [source.baronnie_id]);
    for (const definition of parseJson(property && property.effects, [], 'Effets de baronnie')) applyModifier(context, definition, 1);
  }
  return context;
}

async function debitResource(database, seigneurieId, inventoryId, resource, amount) {
  if (!amount) return;
  const result = await runSql(database,
    `UPDATE inventaire SET ${resource}=${resource}-? WHERE id=? AND ${resource}>=?`,
    [amount, inventoryId, amount]);
  if (!result.changes) {
    throw spellError(400, 'insufficient_resources', `Ressources insuffisantes : ${resource}.`);
  }
  await runSql(database,
    'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)',
    [seigneurieId, resource, -amount]);
}

async function creditResource(database, seigneurieId, inventoryId, resource, amount) {
  if (!inventaireFields.includes(resource) || !Number.isSafeInteger(amount) || amount < 0) {
    throw spellError(400, 'invalid_spell_effect', `Effet de sort invalide pour la ressource « ${resource} ».`);
  }
  if (!amount) return;
  await runSql(database, `UPDATE inventaire SET ${resource}=${resource}+? WHERE id=?`, [amount, inventoryId]);
  await runSql(database,
    'INSERT INTO transactions (seigneurie_id, resource, amount) VALUES (?,?,?)',
    [seigneurieId, resource, amount]);
}

async function readGrimoire(database, playerId, context) {
  const learned = await allSql(database, `SELECT learned.spell_id FROM player_learned_spells learned
    JOIN spells ON spells.id=learned.spell_id AND spells.type='advanced'
    WHERE learned.player_id=? ORDER BY learned.spell_id`, [playerId]);
  return { capacity: context.advancedSpellMax, learned: learned.map(row => row.spell_id) };
}

async function grimoireAction({ dbPath, playerId, action, spellIds }) {
  return withImmediateTransaction(dbPath, async database => {
    const source = await getSql(database, 'SELECT * FROM seigneuries WHERE id=?', [playerId]);
    if (!source) throw spellError(404, 'source_not_found', 'Seigneurie introuvable.');
    const context = await getCurrentSpellContext(database, source);
    const grimoire = await readGrimoire(database, playerId, context);
    if (action === 'read') return grimoire;
    if (!Array.isArray(spellIds) || spellIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
        new Set(spellIds).size !== spellIds.length) {
      throw spellError(400, 'invalid_spells', 'Sélection de sorts invalide.');
    }
    if (action === 'learn') {
      if (spellIds.length !== 1) throw spellError(400, 'invalid_spells', 'Choisissez un seul sort.');
      const [spellId] = spellIds;
      if (grimoire.learned.includes(spellId)) throw spellError(409, 'already_learned', 'Ce sort est déjà connu.');
      if (grimoire.learned.length >= grimoire.capacity) throw spellError(409, 'grimoire_full', 'Aucune place libre dans le grimoire.');
      const spell = await getSql(database, "SELECT learning_costs FROM spells WHERE id=? AND type='advanced'", [spellId]);
      if (!spell) throw spellError(404, 'spell_not_found', 'Sort avancé introuvable.');
      const costs = parseJson(spell.learning_costs, {}, 'Coûts d’apprentissage');
      validateAmounts(costs, 'Coûts d’apprentissage');
      for (const [resource, amount] of Object.entries(costs)) {
        await debitResource(database, playerId, source.inventaire_id, resource, amount);
      }
      await runSql(database, 'INSERT INTO player_learned_spells (player_id, spell_id) VALUES (?,?)', [playerId, spellId]);
    } else {
      const excess = grimoire.learned.length - grimoire.capacity;
      if (excess < 1 || spellIds.length !== excess || spellIds.some(id => !grimoire.learned.includes(id))) {
        throw spellError(409, 'cannot_forget', 'Choisissez exactement le nombre de sorts connus qui dépassent la capacité actuelle.');
      }
      for (const spellId of spellIds) {
        await runSql(database, 'DELETE FROM player_learned_spells WHERE player_id=? AND spell_id=?', [playerId, spellId]);
      }
    }
    return readGrimoire(database, playerId, context);
  });
}

async function castSpellAtomically({
  dbPath, sourceSeigneurieId, targetSeigneurieId, spellId, requestedAmount = 0, random = Math.random
}) {
  if (!Number.isSafeInteger(requestedAmount)) {
    throw spellError(400, 'invalid_amount', 'La quantité demandée doit être un entier.');
  }

  return withImmediateTransaction(dbPath, async database => {
    const source = await getSql(database,
      'SELECT * FROM seigneuries WHERE id=?',
      [sourceSeigneurieId]);
    if (!source) throw spellError(404, 'source_not_found', 'Seigneurie introuvable.');
    const context = await getCurrentSpellContext(database, source);
    const [connections, targetRows] = await Promise.all([
      allSql(database, 'SELECT barony_id_1, barony_id_2, distance FROM barony_connections'),
      allSql(database, `SELECT sg.id AS seigneurie_id, sg.baronnie_id, sg.inventaire_id,
        b.name AS barony_name, COALESCE(lord.name, 'Sans seigneur') AS seigneur_name
        FROM seigneuries sg JOIN baronies b ON b.id=sg.baronnie_id
        LEFT JOIN seigneurs lord ON lord.id=sg.seigneur_id`)
    ]);
    const adjacency = {};
    for (const connection of connections) {
      const left = Number(connection.barony_id_1);
      const right = Number(connection.barony_id_2);
      const distance = Number.parseInt(connection.distance, 10) || 1;
      if (!adjacency[left]) adjacency[left] = [];
      if (!adjacency[right]) adjacency[right] = [];
      adjacency[left].push({ id: right, distance });
      adjacency[right].push({ id: left, distance });
    }
    const target = findSpellTargets({
      originSeigneurieId: sourceSeigneurieId,
      originBaronyId: source.baronnie_id,
      range: Math.max(0, 5 + (context.spellRangeBonus || 0)),
      targets: targetRows,
      adjacency
    }).find(candidate => Number(candidate.seigneurie_id) === Number(targetSeigneurieId));
    if (!target) throw spellError(400, 'target_out_of_range', 'Destination hors de portée ou introuvable.');
    const spell = await getSql(database, 'SELECT * FROM spells WHERE id=?', [spellId]);
    if (!spell) throw spellError(404, 'spell_not_found', 'Sort introuvable.');
    if (spell.type === 'advanced') {
      const grimoire = await readGrimoire(database, sourceSeigneurieId, context);
      if (!grimoire.learned.includes(spellId)) throw spellError(403, 'spell_not_learned', 'Ce sort avancé est inconnu.');
      if (grimoire.learned.length > grimoire.capacity) {
        throw spellError(409, 'grimoire_over_capacity', 'Choisissez les sorts à oublier avant de lancer un sort avancé.');
      }
    }
    const effects = parseJson(spell.effects, [], 'Effets du sort');
    const configuredCosts = parseJson(spell.costs, {}, 'Coûts du sort');
    if (!Array.isArray(effects)) throw spellError(400, 'invalid_spell_definition', 'Effets du sort mal configurés.');
    const discount = spell.type === 'base' ? context.basicSpellDiscount || 0 : context.advancedSpellDiscount || 0;
    const costs = Object.fromEntries(Object.entries(configuredCosts).map(([resource, amount]) =>
      [resource, Math.round(Number(amount) * (100 - discount) / 100)]));
    const variableEffect = effects.find(effect => effect.type === 'variable_production');
    if (requestedAmount < 0) {
      if (spell.type !== 'base' || !variableEffect) {
        throw spellError(400, 'invalid_amount', 'Ce sort ne permet pas une quantité négative.');
      }
      const targetPlayer = await getSql(database, 'SELECT * FROM seigneuries WHERE id=?', [targetSeigneurieId]);
      if (Number(targetSeigneurieId) !== Number(sourceSeigneurieId) && Number(targetPlayer.beginner_protection) === 1) {
        throw spellError(403, 'target_protected', 'Cette seigneurie bénéficie de la protection débutante.');
      }
    }
    let chosenAmount = 0;
    if (variableEffect && requestedAmount !== 0) {
      const ratio = variableEffect.ratio || 1;
      const maximum = variableEffect.max || 0;
      chosenAmount = Math.sign(requestedAmount) * Math.min(Math.abs(requestedAmount), maximum || Math.abs(requestedAmount));
      const pmCost = Math.ceil((Math.abs(chosenAmount) / ratio) * (100 - discount) / 100);
      costs.points_magique = (costs.points_magique || 0) + pmCost;
    }
    validateAmounts(costs, 'Coût du sort');
    const maxCasts = context.spellMax || 0;
    if (maxCasts && Number(source.spells_cast) >= maxCasts) {
      throw spellError(400, 'spell_limit_reached', 'Limite de sorts atteinte.');
    }

    for (const [resource, amount] of Object.entries(costs)) {
      await debitResource(database, sourceSeigneurieId, source.inventaire_id, resource, amount);
    }

    const successChance = 75 + (context.spellSuccessBonus || 0);
    const success = random() * 100 < successChance;
    const appliedLuxury = [];
    const variableAmounts = [];
    if (success) {
      for (const effect of effects) {
        if (effect.type === 'production') {
          const amount = Number(effect.amount || 0);
          await creditResource(database, targetSeigneurieId, target.inventaire_id, effect.resource, amount);
        } else if (effect.type === 'variable_production' && chosenAmount) {
          if (chosenAmount > 0) {
            await creditResource(database, targetSeigneurieId, target.inventaire_id, effect.resource, chosenAmount);
            variableAmounts.push(chosenAmount);
          } else {
            if (!inventaireFields.includes(effect.resource)) {
              throw spellError(400, 'invalid_spell_effect', 'Ressource du sort invalide.');
            }
            const stock = await getSql(database, `SELECT ${effect.resource} AS amount FROM inventaire WHERE id=?`, [target.inventaire_id]);
            if (!stock) throw spellError(400, 'inventory_not_found', 'Inventaire cible introuvable.');
            const removed = Math.min(-chosenAmount, Math.max(0, Number(stock.amount) || 0));
            await debitResource(database, targetSeigneurieId, target.inventaire_id, effect.resource, removed);
            variableAmounts.push(-removed);
          }
        } else if (effect.type === 'random_luxury') {
          const resource = luxuryResources[Math.floor(random() * luxuryResources.length)];
          await creditResource(database, targetSeigneurieId, target.inventaire_id, resource, Number(effect.amount || 0));
          appliedLuxury.push(resource);
        }
      }
    }

    const counterUpdate = await runSql(database,
      `UPDATE seigneuries_info SET spells_cast=COALESCE(spells_cast,0)+1
       WHERE player_id=? AND (?=0 OR COALESCE(spells_cast,0)<?)`,
      [sourceSeigneurieId, maxCasts, maxCasts]);
    if (!counterUpdate.changes) throw spellError(400, 'spell_limit_reached', 'Limite de sorts atteinte.');
    const updated = await getSql(database,
      'SELECT COALESCE(spells_cast,0) AS spells_cast FROM seigneuries WHERE id=?',
      [sourceSeigneurieId]);
    const responseTarget = {
      seigneurie_id: target.seigneurie_id,
      baronnie_id: target.baronnie_id,
      barony_name: target.barony_name,
      seigneur_name: target.seigneur_name,
      distance: target.distance
    };
    return { success: Boolean(success), randomLuxury: appliedLuxury, variableAmounts, target: responseTarget, spells_cast: updated.spells_cast };
  });
}

module.exports = { castSpellAtomically, grimoireAction };
