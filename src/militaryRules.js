(function (root) {
  const capacity = 50;
  const recruitment = { or_: 1, vivres: 80, armureries: 1 };

  // Les esclaves peuvent libérer des postes, mais ne deviennent pas des soldats.
  function freePopulation(player, inventory, employment) {
    return Math.max(0, Number(player.population) - Math.max(Number(inventory.hommes_darmes || 0), employment.employed));
  }

  function quote(inventory, free, limit, quantity) {
    const room = limit - Number(inventory.hommes_darmes || 0);
    const costs = {};
    let maximum = Math.min(room, free);
    for (const [key, price] of Object.entries(recruitment)) {
      costs[key] = quantity * price;
      maximum = Math.min(maximum, Math.floor((inventory[key] || 0) / price));
    }
    return { maximum: Math.max(0, maximum), room, costs };
  }

  function repairCosts(costs, ratio = 0.5) {
    return Object.fromEntries(Object.entries(costs).map(([key, amount]) => [key, Math.ceil(Number((amount * ratio).toPrecision(15)))]));
  }

  const rules = { capacity, freePopulation, quote, repairCosts };
  if (typeof module === 'object') module.exports = rules;
  else root.MilitaryRules = rules;
})(globalThis);
