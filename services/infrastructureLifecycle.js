const { repairRatio } = require('../src/gameRules');
const { allSql, getSql, runSql } = require('../src/sqliteTransaction');
const { isBuildingAvailable } = require('../src/playerTypes');

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
function settings(row) {
  return JSON.parse(row.restrictions || '{}') || {};
}
function normalize(label) {
  return String(label).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
}

async function migrate(db) {
  await runSql(db, 'CREATE TABLE IF NOT EXISTS infrastructure_migrations (id TEXT PRIMARY KEY)');
  if (await getSql(db, "SELECT 1 FROM infrastructure_migrations WHERE id='breakable'")) return;
  await migrateCatalog(db);
  await runSql(db, "INSERT INTO infrastructure_migrations VALUES ('breakable')");
}

async function migrateCatalog(db) {
  const rows = await allSql(db, "SELECT * FROM infrastructure_properties WHERE player_type='seigneur'");
  const unique = key => {
    const matches = rows.filter(row => normalize(row.label) === key);
    return matches.length === 1 && matches[0];
  };
  const castle = unique('chateau');
  const fort = unique('chateaufort');
  for (const row of rows) {
    const key = normalize(row.label);
    if (['tour','muraille','chateau','chateaufort'].includes(key) && repairRatio(row) === null) {
      const effects = JSON.parse(row.effects || '[]') || [];
      effects.push({ type: 'breakable', repair_ratio: 0.5 });
      await runSql(db, 'UPDATE infrastructure_properties SET effects=? WHERE id=?', [JSON.stringify(effects), row.id]);
    }
    if (key === 'caserne') {
      const effects = JSON.parse(row.effects || '[]');
      if (!Array.isArray(effects)) continue;
      const kept = effects.filter(e => !(e?.type === 'instant_production' && e.resource === 'hommes_darmes'));
      if (kept.length !== effects.length) await runSql(db, 'UPDATE infrastructure_properties SET effects=? WHERE id=?', [JSON.stringify(kept), row.id]);
    }
    if (castle && fort && /^(passerelle|transformation|transformer)?(du)?chateau(a|en)chateaufort$/.test(key)) {
      await runSql(db, 'UPDATE infrastructure_properties SET restrictions=? WHERE id=?',
        [JSON.stringify({ ...settings(row), transform: { from: castle.id, to: fort.id } }), row.id]);
      for (const player of await allSql(db, 'SELECT id,infrastructures FROM players WHERE infrastructures IS NOT NULL')) {
        const state = JSON.parse(player.infrastructures || '{}') || {};
        const count = id => Number(state[id]?.built ?? state[id] ?? 0);
        if (count(row.id) !== 1 || count(fort.id) || count(castle.id) > 1) continue;
        delete state[row.id];
        delete state[castle.id];
        state[fort.id] = { built: 1 };
        await runSql(db, 'UPDATE players SET infrastructures=? WHERE id=?', [JSON.stringify(state), player.id]);
      }
    }
  }
}

async function validate(db, rule, id, role) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) fail('Restrictions invalides.');
  if (rule.transform === undefined) return;
  const { from, to } = rule.transform || {};
  if (![from,to].every(n => Number.isSafeInteger(n) && n > 0) ||
      new Set([from,to,Number(id)]).size !== 3) fail('Transformation incompatible ou circulaire.');
  const rows = await allSql(db, 'SELECT * FROM infrastructure_properties WHERE id IN (?,?)', [from,to]);
  if (rows.length !== 2 || rows.some(row => !isBuildingAvailable(row, role) || settings(row).transform)) {
    fail('Source ou destination incompatible avec cette transformation.');
  }
}

async function prepare(db, player, id, quantity, action, check, removeCopy) {
  const row = await getSql(db, 'SELECT * FROM infrastructure_properties WHERE id=?', [id]);
  if (!row) fail('Infrastructure inconnue.');
  const rule = settings(row);
  if (action === 'repair') {
    if (repairRatio(row) === null || rule.transform || quantity !== 1) fail('Réparation non autorisée.');
    const entry = JSON.parse(player.infrastructures || '{}')?.[id];
    if (!Number.isSafeInteger(entry?.broken) || entry.broken < 1 || entry.broken > entry.built) {
      fail('Aucun exemplaire brisé à réparer.', 409);
    }
    return { id, info: await check(player, id, 'repair') };
  }
  if (action !== (rule.transform ? 'transform' : 'build')) fail('Action incompatible avec cette fiche.');
  const info = await check(player, id);
  if (!rule.transform) return { id, info };
  if (quantity !== 1) fail('Transformez un seul exemplaire à la fois.');
  await validate(db, rule, id, player.type);
  const { from, to } = rule.transform;
  const source = await getSql(db, 'SELECT * FROM infrastructure_properties WHERE id=?', [from]);
  removeCopy(info.infrastructures, from, source);
  // Recalculate target restrictions and limits after consuming the source.
  const target = await check({ ...player, infrastructures: JSON.stringify(info.infrastructures) }, to, 'target');
  return { id: to, info: { ...target, costs: info.costs } };
}

module.exports = { migrate, validate, prepare, settings };
