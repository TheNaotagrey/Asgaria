const Rules = require('../src/domiciliationRules');
const { migratePlayerEffects, effectiveProperties, readCultureRanking } = require('./playerEffectService');
const { allSql, getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const { resolvePlayer } = require('./influenceService');
const { logAdminChange } = require('./changeLogService');
const failure = (status, message) => Object.assign(new Error(message), { status });

async function migrateDomiciliations(dbPath) {
  return withImmediateTransaction(dbPath, async db => {
    const columns = await allSql(db, 'PRAGMA table_info(inventaire)');
    if (!columns.some(c => c.name === 'domiciliations')) await runSql(db,
      'ALTER TABLE inventaire ADD COLUMN domiciliations INTEGER NOT NULL DEFAULT 0 CHECK(typeof(domiciliations)=\'integer\' AND domiciliations BETWEEN 0 AND 9007199254740991)');
    // Guard existing columns too (an interrupted or third-party migration may have added them).
    for (const operation of ['INSERT','UPDATE']) await runSql(db, `CREATE TRIGGER IF NOT EXISTS domiciliations_valid_${operation.toLowerCase()}
      BEFORE ${operation} ON inventaire WHEN typeof(NEW.domiciliations)!='integer' OR NEW.domiciliations<0 OR NEW.domiciliations>9007199254740991
      BEGIN SELECT RAISE(ABORT,'Le stock de domiciliations doit être un entier positif ou nul.'); END`);
    const players = await allSql(db, 'PRAGMA table_info(players)');
    if (!players.some(c => c.name === 'miliciens')) await runSql(db, 'ALTER TABLE players ADD COLUMN miliciens INTEGER NOT NULL DEFAULT 0 CHECK(miliciens>=0)');
    await migratePlayerEffects(db);
    await runSql(db, 'CREATE TABLE IF NOT EXISTS domiciliation_migrations (id INTEGER PRIMARY KEY)');
    if (!await getSql(db, 'SELECT id FROM domiciliation_migrations WHERE id=1')) {
      const definitions = [
        ['seigneur','Système de Caniveaux',2], ['seigneur','Bain Public',3], ['seigneur','Bordel',2], ['eveque','Orphelinat',1], ['mercenaire','Recruteur',1]
      ];
      const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
      for (const table of ['building_properties','infrastructure_properties']) {
        for (const row of await allSql(db, `SELECT * FROM ${table}`)) {
          const match = definitions.find(([type,label]) => type === (row.player_type || 'seigneur') && normalize(label) === normalize(row.label));
          if (!match) continue;
          const effects = row.effects ? JSON.parse(row.effects) : [];
          const type = 'domiciliation_bonus';
          if (!effects.some(e => e.type === type)) {
            effects.push({type, amount:match[2]});
            await runSql(db, `UPDATE ${table} SET effects=? WHERE id=?`, [JSON.stringify(effects),row.id]);
          }
        }
      }
      await runSql(db, 'INSERT INTO domiciliation_migrations VALUES (1)');
    }
  });
}
async function domiciliationQuote(db, player, inventory, buildings, infrastructures, properties) {
  const sources = properties || await effectiveProperties(db,player);
  const quote = Rules.quote(player, inventory, buildings, infrastructures, sources.effects);
  if (player.type === 'mercenaire') quote.miliciens = (await getSql(db, 'SELECT miliciens FROM players WHERE id=?',[player.id])).miliciens;
  return quote;
}
async function convertDomiciliations({dbPath,actor,playerId,amount,expectedUpdate,expected}) {
  if (!Number.isSafeInteger(amount) || amount < 1) throw failure(400, 'Choisissez un nombre entier positif de cartes.');
  return withImmediateTransaction(dbPath, async db => {
    const player = await resolvePlayer(db, actor, playerId);
    if (player.type !== 'mercenaire') throw failure(403, 'La conversion volontaire est réservée aux mercenaires.');
    if (expectedUpdate?.year !== player.update_year || expectedUpdate?.number !== player.update_number) throw failure(409, 'La période a changé. Rechargez le personnage.');
    const inventory = await getSql(db, 'SELECT * FROM inventaire WHERE id=?', [player.inventaire_id]);
    if (!inventory) throw failure(400, 'Inventaire introuvable.');
    if (!Number.isSafeInteger(expected) || inventory.domiciliations !== expected) throw failure(409, 'Le stock a changé. Rechargez le personnage.');
    if (inventory.domiciliations < amount) throw failure(400, 'Domiciliations insuffisantes.');
    const quote = await domiciliationQuote(db,player,{...inventory,domiciliations:amount},await allSql(db,'SELECT * FROM building_properties'),await allSql(db,'SELECT * FROM infrastructure_properties'));
    const population = Rules.integer(Number(player.population) + quote.populationGain, 'La population');
    const current = await getSql(db, 'SELECT miliciens FROM players WHERE id=?',[player.id]);
    const militia = Rules.integer(Number(current.miliciens || 0) + quote.populationGain, 'Le nombre de miliciens');
    await runSql(db, 'UPDATE inventaire SET domiciliations=domiciliations-? WHERE id=?', [amount,inventory.id]);
    await runSql(db, 'UPDATE players SET population=?,miliciens=? WHERE id=?', [population,militia,player.id]);
    await runSql(db, 'INSERT INTO transactions (seigneurie_id,resource,amount) VALUES (?,?,?)', [player.id,'domiciliations',-amount]);
    await runSql(db, 'INSERT INTO transactions (seigneurie_id,resource,amount) VALUES (?,?,?)', [player.id,'miliciens',quote.populationGain]);
    return {consumed:amount, miliciens:quote.populationGain};
  });
}
async function editCards({dbPath,actor,playerId,amount,expected}) {
  if (!actor?.isAdminActive) throw failure(403, 'Administration active requise.');
  Rules.integer(amount); Rules.integer(expected);
  return withImmediateTransaction(dbPath, async db => {
    const player = await resolvePlayer(db,actor,playerId);
    const before = await getSql(db,'SELECT domiciliations FROM inventaire WHERE id=?',[player.inventaire_id]);
    if (!before) throw failure(400,'Inventaire introuvable.');
    if (before.domiciliations !== expected) throw failure(409,'Le stock a changé. Rechargez le personnage.');
    await runSql(db,'UPDATE inventaire SET domiciliations=? WHERE id=?',[amount,player.inventaire_id]);
    await logAdminChange(db,{table:'seigneuries',action:'update',key:String(player.id),before,after:{domiciliations:amount},user:actor,strict:true});
    return {domiciliations:amount};
  });
}
function createDomiciliationRouter(dbPath,isAdminActive) {
  const router = require('express').Router();
  router.use((req,res,next) => {
    res.set('Cache-Control','no-store');
    return req.session?.user ? next() : res.status(401).json({error:'Non autorisé.'});
  });
  const actor = req => ({...req.session.user,isAdminActive:!!isAdminActive(req.session.user)});
  const respond = async (res,work) => { try { res.json(await work()); } catch(e) { res.status(e.status || (e.message.includes('entier') ? 400 : 500)).json({error:e.status || e.message.includes('entier') ? e.message : 'Impossible de traiter les domiciliations.'}); } };
  router.put('/',(req,res) => respond(res,() => editCards({dbPath,actor:actor(req),playerId:req.body.seigneurie_id,amount:req.body.amount,expected:req.body.expected})));
  router.post('/convert',(req,res) => respond(res,() => convertDomiciliations({dbPath,actor:actor(req),playerId:req.body.seigneurie_id,amount:req.body.amount,expectedUpdate:req.body.expected_update,expected:req.body.expected})));
  return router;
}
module.exports = {migrateDomiciliations,readCultureRanking,domiciliationQuote,convertDomiciliations,editCards,createDomiciliationRouter};
