(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EffectCatalog = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const passiveContexts = ['building', 'specialist', 'infrastructure', 'barony', 'source'];
  const definitions = [
    ['storage', 'Stockage', 'resource', { min: 0 }],
    ['production', 'Production ressource', 'resource', { contexts: [...passiveContexts, 'spell'] }],
    ['building_production', 'Prod. bâtiment', 'building'],
    ['infra_production', 'Mult. infrastructure', 'infrastructure', { min: 0 }],
    ['revolt_theft_reduction', 'Réduction des vols en révolte (%)', 'amount', { min: 0, max: 100 }],
    ['barony_limit_bonus', 'Champs et pêche (% de la base)', 'amount', { min: 0 }],
    ['monthly_production_bonus', 'Utilisations mensuelles supplémentaires', 'resource', { min: 1 }],
    ['idh', 'IDH', 'amount'],
    ['domiciliation_bonus', 'Bonus domiciliation', 'amount', { min: 0 }],
    ['instant_production', 'Prod. instantanée', 'recipe', { contexts: ['building', 'infrastructure'] }],
    ['variable_workers', 'Travailleurs variables', 'workers', { contexts: ['building', 'infrastructure'] }],
    ['unlock_page', 'Débloque page', 'page'],
    ['spell_success', 'Réussite de sort', 'amount'],
    ['spell_basic_discount', 'Réduc. sort basique', 'amount'],
    ['spell_advanced_discount', 'Réduc. sort avancé', 'amount'],
    ['spell_range', 'Portée des sorts', 'amount'],
    ['spell_max_per_month', 'Sorts max/mois', 'amount'],
    ['advanced_spell_max', 'Ancien réglage des sorts avancés', 'amount', { min: 1 }],
    ['breakable', 'Brisable', 'repair_ratio', { contexts: ['infrastructure'], min: 0, max: 1, integer: false }],
    ['university_magic', 'Sort avancé aléatoire et apprentissage magique', null, { contexts: ['infrastructure'] }],
    ['land_transaction_max_per_month', 'Transactions terrestres max/mois', 'amount', { min: 0 }],
    ['naval_transaction_max_per_month', 'Transactions navales max/mois', 'amount', { min: 0 }],
    ['auction_commission_discount', 'Réduction de commission HV', 'amount', { min: 0, integer: false, group: 'auction' }],
    ['auction_withdrawal_loss_discount', 'Réduction des pertes au retrait HV', 'amount', { min: 0, integer: false, group: 'auction' }],
    ['auction_expiration_loss_discount', 'Réduction des pertes à l’expiration HV', 'amount', { min: 0, integer: false, group: 'auction' }],
    ['auction_max_offers_bonus', 'Offres simultanées supplémentaires HV', 'amount', { min: 0, group: 'auction' }],
    ['auction_duration_bonus', 'Conservation supplémentaire HV', 'amount', { min: 0, group: 'auction' }],
    ['tag', 'Tag', 'tag', { contexts: ['building', 'infrastructure'] }],
    ['variable_production', 'Production ressource variable', 'variable', { contexts: ['spell'] }],
    ['random_luxury', 'Ressource de luxe aléatoire', 'amount', { min: 0, contexts: ['spell'] }]
  ].map(([id, name, field, options]) => Object.freeze({ id, name, field, integer: true, contexts: passiveContexts, ...options }));
  const byId = Object.assign(Object.create(null), Object.fromEntries(definitions.map(d => [d.id, d])));
  function available(type, context) { return Boolean(byId[type] && (!context || byId[type].contexts.includes(context))); }
  function validate(value, { context, resources } = {}) {
    let effects;
    try { effects = typeof value === 'string' ? JSON.parse(value || '[]') : value; }
    catch (_) { throw new Error('Les effets doivent être une liste JSON valide.'); }
    if (!Array.isArray(effects)) throw new Error('Les effets doivent former une liste.');
    if (effects.filter(e => e?.type === 'breakable').length > 1) throw new Error('Un seul effet Brisable est permis.');
    const recipes = new Set();
    const numeric = (value, label, min, integer = true) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isSafeInteger(value)) || (min != null && value < min)) {
        throw new Error(`Valeur invalide pour « ${label} » : ${integer ? 'un entier' : 'un nombre fini'}${min == null ? '' : ` supérieur ou égal à ${min}`} est requis.`);
      }
      return value;
    };
    const resource = key => {
      if (typeof key !== 'string' || !key || (resources && !resources.includes(key))) throw new Error('Ressource d’effet inconnue.');
      return key;
    };
    return effects.map(effect => {
      if (!effect || typeof effect !== 'object' || Array.isArray(effect) || !byId[effect.type]) throw new Error('Type d’effet inconnu.');
      const definition = byId[effect.type];
      if (!available(effect.type, context)) throw new Error(`L’effet « ${definition.name} » n’est pas applicable à cette source.`);
      const result = { type: effect.type };
      const field = definition.field;
      if (field === 'repair_ratio') {
        result.repair_ratio = numeric(effect.repair_ratio, 'Ratio de réparation', 0, false);
        if (result.repair_ratio > 1) throw new Error('Le ratio de réparation doit être compris entre 0 et 1.');
      }
      if (['amount', 'resource', 'building', 'infrastructure', 'tag', 'recipe', 'workers'].includes(field)) {
        result.amount = numeric(effect.amount, definition.name, definition.min, definition.integer);
        if (result.amount > definition.max) throw new Error(`Valeur maximale de « ${definition.name} » : ${definition.max}.`);
      }
      if (['resource', 'recipe', 'workers', 'variable'].includes(field)) result.resource = resource(effect.resource);
      if (['building', 'infrastructure', 'tag'].includes(field)) {
        if (!/^[1-9]\d*$/.test(String(effect[field])) || !Number.isSafeInteger(Number(effect[field]))) throw new Error('Cible d’effet invalide.');
        result[field] = effect[field];
      }
      if (field === 'page') {
        if (!['magie', 'hotel_des_ventes'].includes(effect.page)) throw new Error('Page à débloquer invalide.');
        result.page = effect.page;
      }
      if (field === 'variable') {
        result.ratio = numeric(effect.ratio, 'Ratio de production', 0, false);
        result.max = numeric(effect.max, 'Maximum de production', 0);
      }
      if (field === 'workers') result.max_workers = numeric(effect.max_workers, 'Maximum de travailleurs', 0);
      if (field === 'recipe') {
        numeric(effect.amount, 'Quantité produite', 1);
        if (effect.uses_per_month != null) result.uses_per_month = numeric(effect.uses_per_month, 'Utilisations mensuelles', 0);
        if (effect.per_building != null) {
          if (typeof effect.per_building !== 'boolean') throw new Error('Le quota par bâtiment doit être un booléen.');
          result.per_building = effect.per_building;
        }
        const costs = effect.costs == null ? {} : effect.costs;
        if (!costs || typeof costs !== 'object' || Array.isArray(costs)) throw new Error('Coûts de recette invalides.');
        result.costs = Object.fromEntries(Object.entries(costs).map(([key, amount]) => [resource(key), numeric(amount, 'Coût de recette', 0)]));
      }
      if (effect.lifetime_max != null) {
        if (field !== 'recipe') throw new Error('Le maximum à vie est réservé à la production instantanée.');
        result.lifetime_max = numeric(effect.lifetime_max, 'Maximum à vie', 1);
      }
      if (effect.exclusive_group != null) {
        const group = effect.exclusive_group;
        if (field !== 'recipe' || typeof group !== 'string' || group.length > 40 || group !== group.trim()) throw new Error('Nom de groupe de recettes invalide.');
        result.exclusive_group = group;
        const key = JSON.stringify([group, effect.resource]);
        if (group && recipes.has(key)) throw new Error('Les recettes d’un même groupe doivent produire des ressources différentes.');
        if (group) recipes.add(key);
      }
      return result;
    });
  }
  return { definitions: Object.freeze(definitions), byId: Object.freeze(byId), passiveContexts: Object.freeze(passiveContexts), available, validate };
});
