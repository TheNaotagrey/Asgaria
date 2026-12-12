(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CultureRanking = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Fonction et pondérations extraites de viewer.js : source unique carte/serveur.
  const cultureRankConfig = [
    { key: 'barony', label: 'Baron', plural: 'Barons', points: 0.005 },
    { key: 'viscounty', label: 'Vicomte', plural: 'Vicomtes', points: 0.0075 },
    { key: 'county', label: 'Comte', plural: 'Comtes', points: 0.01 },
    { key: 'marquisate', label: 'Marquis', plural: 'Marquis', points: 0.015 },
    { key: 'duchy', label: 'Duc', plural: 'Ducs', points: 0.025 },
    { key: 'archduchy', label: 'Archiduc', plural: 'Archiducs', points: 0.035 },
    { key: 'kingdom', label: 'Roi', plural: 'Rois', points: 0.045 },
    { key: 'empire', label: 'Empereur', plural: 'Empereurs', points: 0.055 }
  ];
  function calculateCultureRanking(vm) {
    const stats = {};
    const baronies = vm.baronies.list;
    baronies.forEach(info => {
      const cultureInfo = info?.culture;
      const cultureId = cultureInfo?.id || info?.culture_id;
      if (!info || !cultureId || !cultureInfo) return;
      const key = String(cultureId);
      if (!stats[key]) {
        stats[key] = {
          cultureId,
          baronyCount: 0,
          seigneurIds: new Set(),
          rankCounts: {}
        };
      }
      stats[key].baronyCount += 1;
      if (!info.vacant && (info.seigneur_id || info.seigneur?.id)) {
        stats[key].seigneurIds.add(String(info.seigneur_id || info.seigneur.id));
      }
    });
    const rows = Object.values(stats).map(stat => {
      stat.rankCounts = {};
      stat.seigneurIds.forEach(seigneurId => {
        const rankKey = (vm.seigneurs.byId[seigneurId]?.highestTitleRank || 'barony');
        stat.rankCounts[rankKey] = (stat.rankCounts[rankKey] || 0) + 1;
      });
      let points = stat.baronyCount;
      cultureRankConfig.forEach(cfg => {
        const count = stat.rankCounts[cfg.key] || 0;
        points += count * cfg.points;
      });
      stat.points = points;
      stat.name = vm.cultures.byId[stat.cultureId]?.name || `Culture #${stat.cultureId}`;
      return stat;
    }).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      return a.name.localeCompare(b.name, 'fr');
    });
    return rows.map((stat,index) => ({ ...stat, rank: index + 1 }));
  }
  return { cultureRankConfig, calculateCultureRanking };
});
