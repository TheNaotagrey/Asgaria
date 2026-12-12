(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./effectSources') : root.EffectSources,
    typeof module === 'object' && module.exports ? require('./effectCatalog') : root.EffectCatalog);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DomiciliationRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (EffectSources, EffectCatalog) {
  function integer(value, label = 'La quantité') {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} doit être un entier positif ou nul.`);
    return value;
  }
  function quote(player, inventory, buildingProperties, infrastructureProperties, additionalEffects = []) {
    const type = player.type || 'seigneur';
    const cards = integer(Number(inventory.domiciliations || 0));
    const base = type === 'eveque' ? 5 : type === 'mercenaire' ? 4 : 10;
    const total = EffectSources.total('domiciliation_bonus', [
      ...EffectSources.constructionSources(player, buildingProperties, infrastructureProperties),
      { label: 'Autres effets', count: 1, effects: additionalEffects }
    ]);
    const perCard = integer(base + total.amount);
    const populationGain = integer(cards * perCard, 'La population obtenue');
    return { cards, base, bonus: total.amount, bonusDetails: total.details, perCard, automatic: type !== 'mercenaire', populationGain };
  }
  function validateEffects(value) { return EffectCatalog.validate(value); }
  function canSend(type, resources) { return !Object.prototype.hasOwnProperty.call(resources, 'domiciliations') || type === 'mercenaire'; }
  return { integer, quote, validateEffects, canSend };
});
