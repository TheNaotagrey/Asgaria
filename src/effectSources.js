(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./effectCatalog') : root.EffectCatalog,
    typeof module === 'object' && module.exports ? require('./gameRules') : root.GameRules);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EffectSources = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (EffectCatalog, GameRules) {
  const contextualTypes = EffectCatalog.definitions.filter(d => EffectCatalog.available(d.id, 'source')).map(d => d.id);
  function parse(value, fallback) {
    if (value && typeof value === 'object') return value;
    return value ? JSON.parse(value) : fallback;
  }
  function constructionSources(player, buildingProperties = [], infrastructureProperties = []) {
    const sources = [];
    for (const [properties, possessions, field] of [
      [buildingProperties, parse(player.buildings, {}), 'active'],
      [infrastructureProperties, parse(player.infrastructures, {}), 'built']
    ]) for (const property of properties) {
      if ((property.player_type || 'seigneur') !== (player.type || 'seigneur')) continue;
      const entry = possessions[property.id];
      const count = field === 'built' ? GameRules.operationalCount(entry) : Number(entry?.active) || 0;
      if (count) sources.push({ label: property.label || property.type || 'Construction', count, effects: parse(property.effects, []) });
    }
    return sources;
  }
  function total(type, sources) {
    let amount = 0;
    const details = [];
    for (const source of sources) for (const effect of parse(source.effects, [])) {
      if (effect.type !== type) continue;
      const contribution = effect.amount * source.count;
      if (!Number.isSafeInteger(contribution) || !Number.isSafeInteger(amount + contribution)) throw new Error('Le total des effets dépasse la quantité entière autorisée.');
      amount += contribution;
      details.push({ label: effect.sourceLabel || source.label, amount: contribution, source: source.count });
    }
    return { amount, details };
  }
  function passiveSources(player, { buildingProperties, infrastructureProperties, baronyProperties }) {
    const sources = constructionSources(player, buildingProperties, infrastructureProperties);
    sources.push({ label: 'Baronnie', count: 1, effects: baronyProperties?.effects || [] });
    return sources;
  }
  function monthlyBonus(sources, resource) {
    return total('monthly_production_bonus', sources.map(source => ({
      ...source, effects: parse(source.effects, []).filter(effect => effect.resource === resource)
    }))).amount;
  }
  return { contextualTypes, constructionSources, passiveSources, monthlyBonus, total };
});
