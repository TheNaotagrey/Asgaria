(function(root, factory) {
  const rules = factory();
  if (typeof module === 'object' && module.exports) module.exports = rules;
  else root.GameRules = rules;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  const parse = (value, fallback) => {
    if (value && typeof value === 'object') return value;
    try { return value ? JSON.parse(value) : fallback; } catch (_) { return fallback; }
  };
  function operationalCount(entry) {
    const built = Number(typeof entry === 'object' ? entry?.built : entry) || 0;
    return Math.max(0, built - Math.max(0, Number(entry?.broken) || 0));
  }
  function repairRatio(property) {
    const effects = parse(property?.effects, []);
    const ratio = Array.isArray(effects) && effects.find(effect => effect?.type === 'breakable')?.repair_ratio;
    return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : null;
  }
  function constructionPopulationLimit(player, property) {
    const ratio = Number(property.workers_per_building);
    if (player.type !== 'eveque' || !(ratio > 0) || !Number.isFinite(ratio)) return Infinity;
    const population = Math.max(0, Number(player.population) || 0);
    const quotient = population / ratio;
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(quotient + 1e-9));
  }
  function constructionWorkers(player, property, infrastructure = false) {
    if (player.type === 'eveque' || (infrastructure && player.type === 'pirate')) return 0;
    return Math.max(0, Number(property.workers_per_building) || 0);
  }
  const tradeLinkLabels = Object.freeze({
    land: 'Routes commerciales terrestres',
    naval: 'Lignes commerciales maritimes',
    total: 'Routes et lignes commerciales'
  });

  function tradeLinkCount(counts, kind) {
    return kind === 'total' ? counts.land + counts.naval : counts[kind];
  }

  function productionGroup(property, effect) {
    if (effect.exclusive_group != null) return effect.exclusive_group;
    // The original Forge catalog predates configurable recipe groups.
    if (property.label === 'Forge' && (effect.resource === 'armureries' || effect.resource === 'trebuchets')) {
      return 'forge';
    }
    return '';
  }

  function tradeLinkCost(type, pathLength) {
    return type === 'naval' ? { resource: 'rhum', cost: pathLength * 5 }
      : { resource: 'pierre', cost: (pathLength - 1) * 3 };
  }

  function baronyLimit(properties, key, percent) {
    const base = Number(properties[key]);
    if (!['field_limit', 'fishing_limit', 'high_sea_boat_limit'].includes(key)) return base;
    return Math.floor(base * (100 + percent) / 100);
  }

  function constructionTags(player, buildings, infrastructures) {
    const tags = {};
    for (const [properties, entries] of [[buildings, parse(player.buildings, {})], [infrastructures, parse(player.infrastructures, {})]]) {
      for (const property of properties) {
        if ((property.player_type || 'seigneur') !== (player.type || 'seigneur')) continue;
        const built = operationalCount(entries[property.id]);
        if (!built) continue;
        for (const effect of parse(property.effects, []) || []) {
          if (effect.type === 'tag' && effect.tag) tags[effect.tag] = (tags[effect.tag] || 0) + built * (Number(effect.amount) || 1);
        }
      }
    }
    return tags;
  }

  function constructionMaximum(player, property, tags, barony, percent = 0) {
    const numeric = Number(property.max);
    if (numeric > 0) return numeric;
    if (barony[property.max] != null) return baronyLimit(barony, property.max, percent);
    const max = parse(property.max, null);
    const caravan = property.label?.trim().toLowerCase() === 'caravane' && ['seigneur', 'eveque'].includes(player.type || 'seigneur');
    if (!max?.tag) return caravan ? 5 : Infinity;
    const bonus = (tags[max.tag] || 0) * (Number(max.per || max.value) || 1);
    return caravan ? Math.min(35, 5 + bonus) : bonus;
  }

  function instantProductionState(property, effects, index, entry, activeCount, bonus = 0) {
    const effect = effects[index];
    const group = productionGroup(property, effect);
    const recipeLimit = Number(effect.uses_per_month) || 0;
    const monthlyLimit = recipeLimit * (effect.per_building === false ? 1 : activeCount);
    const rawRemaining = entry['effect_' + index + '_remaining'];
    if (!group) {
      // Le compteur de base peut être négatif après consommation du bonus.
      // Le recalcul conserve les utilisations déjà faites si le bonus change.
      const remaining = Number(rawRemaining) || 0;
      const builtLimit = recipeLimit * (effect.per_building === false ? 1 : entry.built);
      const spent = Math.max(0, builtLimit - remaining);
      return { remaining: recipeLimit ? Math.max(0, monthlyLimit + bonus - spent) : null };
    }
    const recorded = Object.prototype.hasOwnProperty.call(entry.production_choices || {}, group)
      ? entry.production_choices[group] : null;
    // Existing periods can already contain uses of either legacy recipe.
    const recipes = effects.map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
      .filter(({ candidate }) => candidate.type === 'instant_production' && productionGroup(property, candidate) === group);
    const perInstance = recipes.every(({ candidate }) =>
      candidate.per_building !== false && Number.isSafeInteger(Number(candidate.uses_per_month)) &&
      Number(candidate.uses_per_month) > 0);
    const used = recipes.map(({ candidate, candidateIndex }) => {
      const available = entry['effect_' + candidateIndex + '_remaining'];
      const limit = (Number(candidate.uses_per_month) || 0) * (candidate.per_building === false ? 1 : entry.built);
      return available == null || limit <= available ? null : { resource: candidate.resource, spent: limit - available };
    }).filter(Boolean);
    if (perInstance) {
      const usage = recorded?.usage || {
        ...Object.fromEntries(used.map(({ resource, spent }) => [resource, spent])),
        ...(recorded?.resource ? { [recorded.resource]: recorded.spent } : {})
      };
      const spent = Number(usage[effect.resource]) || 0;
      const otherSlots = recipes.reduce((slots, { candidate }) => candidate.resource === effect.resource ? slots :
        slots + Math.ceil((Number(usage[candidate.resource]) || 0) / Number(candidate.uses_per_month)), 0);
      const remaining = Math.max(0, (activeCount - otherSlots) * recipeLimit - spent);
      return { group, usage, spent, remaining, blocked: !remaining && otherSlots > 0 };
    }
    const choice = recorded || (used.length === 1 ? used[0] : null);
    const blocked = choice ? choice.resource !== effect.resource : used.length > 1;
    return {
      group, blocked, spent: choice?.spent || 0,
      remaining: blocked ? 0 : recipeLimit ? Math.max(0, monthlyLimit - (choice?.spent || 0)) : null
    };
  }

  function lifetimeProductionState(effect, index, entry) {
    const key = `effect_${index}_lifetime_produced`;
    const maximum = effect.lifetime_max == null ? null : Number(effect.lifetime_max);
    const produced = Number(entry[key] ?? 0);
    const perUse = Number(effect.amount);
    const valid = (maximum == null || (Number.isSafeInteger(maximum) && maximum >= 1)) &&
      Number.isSafeInteger(produced) && produced >= 0 &&
      Number.isSafeInteger(perUse) && perUse > 0;
    const remaining = maximum == null ? null : valid ? Math.max(0, Math.floor((maximum - produced) / perUse)) : 0;
    return { key, maximum, produced, remaining, valid };
  }

  function resetMonthlyUses(entries, properties) {
    const result = { ...parse(entries, {}) };
    for (const property of properties) {
      const raw = result[property.id];
      // Les quotas sont stockés pour le parc entier puis plafonnés aux exemplaires actifs à l’utilisation.
      const built = Number(raw?.built ?? raw ?? 0);
      if (!built) {
        if (raw?.production_choices) delete result[property.id];
        continue;
      }
      const entry = typeof raw === 'object' ? { ...raw } : { built };
      delete entry.production_choices;
      parse(property.effects, []).forEach((effect, index) => {
        if (effect.type !== 'instant_production') return;
        const uses = Number(effect.uses_per_month) || 0;
        if (uses > 0) entry[`effect_${index}_remaining`] = uses * (effect.per_building === false ? 1 : built);
      });
      result[property.id] = entry;
    }
    return result;
  }
  function tradeCapacity(infrastructures, properties, baronyProperties, buildings, buildingProperties = []) {
    const entries = parse(infrastructures, {});
    const capacity = { land: 0, naval: 0 };
    function apply(effects, built) {
      parse(effects, []).forEach(effect => {
        const method = effect.type === 'land_transaction_max_per_month' ? 'land'
          : effect.type === 'naval_transaction_max_per_month' ? 'naval' : null;
        if (method) capacity[method] += Math.max(0, Number(effect.amount) || 0) * built;
      });
    }
    for (const property of properties) {
      const built = operationalCount(entries[property.id]);
      const required = parse(property.restrictions, {}).infrastructures || {};
      if (built && Object.entries(required).every(([id, n]) => operationalCount(entries[id]) >= Number(n))) apply(property.effects, built);
    }
    const buildingEntries = parse(buildings, {});
    for (const property of buildingProperties) {
      const active = Number(buildingEntries[property.id]?.active) || 0;
      if (active) apply(property.effects, active);
    }
    apply(baronyProperties?.effects, 1);
    return capacity;
  }
  function buildingRequirements(property, infrastructureProperties) {
    const requirements = { ...parse(property.infra_restrictions, {}) };
    if (property.max === 'high_sea_boat_limit' || property.type === 'high_sea_boat') {
      const port = infrastructureProperties.find(entry => entry.type === 'port' || entry.label === 'Port');
      // An absent port definition must not make the prerequisite disappear.
      requirements.infrastructures = { ...requirements.infrastructures, [port ? port.id : 'port']: 1 };
    }
    return requirements;
  }
  function utcTimestamp(value) {
    return typeof value === 'string' && /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?$/.test(value)
      ? value.replace(' ', 'T') + 'Z' : value;
  }
  function spellLearningCosts(configured) {
    return Object.values(configured).some(amount => amount > 0) ? configured : { or_: 10, soie: 2, points_magique: 200 };
  }
  function spellDiscountFactor(discount) {
    return Math.max(0, (100 - (Number(discount) || 0)) / 100);
  }
  function spellCastQuote(configured, variable, requestedAmount, discount) {
    const percent = Math.max(0, 100 - (Number(discount) || 0));
    const costs = Object.fromEntries(Object.entries(configured).map(([resource, amount]) =>
      [resource, Math.round(Number(amount) * percent / 100)]));
    const chosenAmount = variable && requestedAmount
      ? Math.sign(requestedAmount) * Math.min(Math.abs(requestedAmount), variable.max || Infinity) : 0;
    if (chosenAmount) {
      const variableCost = Math.ceil(Math.abs(chosenAmount) / (variable.ratio || 1) * percent / 100);
      costs.points_magique = (costs.points_magique || 0) + variableCost;
    }
    return { costs, chosenAmount };
  }
  return { operationalCount, repairRatio, baronyLimit, constructionTags, constructionMaximum, tradeLinkCost, constructionPopulationLimit, constructionWorkers, resetMonthlyUses, tradeCapacity, buildingRequirements, tradeLinkLabels, tradeLinkCount,
    productionGroup, instantProductionState, lifetimeProductionState, spellLearningCosts, spellCastQuote, spellDiscountFactor, utcTimestamp };
});
