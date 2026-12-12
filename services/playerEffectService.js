const ViewModel = require('../viewModel');
const { calculateCultureRanking } = require('../src/cultureRanking');
const { allSql, getSql, runSql, withImmediateTransaction } = require('../src/sqliteTransaction');
const { inventaireFields } = require('../transactions');
const EffectCatalog = require('../src/effectCatalog');

const cultureDefaults = ['seigneur','eveque','pirate','mercenaire'].flatMap(player_type => [1,2,3].map(rank => ({
  player_type, rank, effects: ['seigneur','eveque'].includes(player_type) ? [
    { type: 'production', resource: 'prestige', amount: 1 },
    { type: 'domiciliation_bonus', amount: Math.max(0,(player_type === 'eveque' ? 3 : 4) - rank) }
  ] : []
})));
const playerTypes = ['seigneur','eveque','pirate','mercenaire'];
function validateSourceEffects(value) {
  return EffectCatalog.validate(value, { context: 'source', resources: inventaireFields });
}
async function migratePlayerEffects(db) {
  const oldColumns = await allSql(db,'PRAGMA table_info(culture_rank_effects)');
  let oldRows = [];
  const previousTable = await getSql(db,"SELECT sql FROM sqlite_master WHERE name='culture_rank_effects'");
  if (oldColumns.length && (oldColumns.some(c=>c.name==='bonus') || !previousTable.sql.includes('mercenaire'))) {
    oldRows = await allSql(db,'SELECT * FROM culture_rank_effects');
    await runSql(db,'DROP TABLE culture_rank_effects');
  }
  await runSql(db,`CREATE TABLE IF NOT EXISTS culture_rank_effects (
    player_type TEXT NOT NULL CHECK(player_type IN ('seigneur','eveque','pirate','mercenaire')),
    rank INTEGER NOT NULL CHECK(rank BETWEEN 1 AND 3), effects TEXT NOT NULL DEFAULT '[]', PRIMARY KEY(player_type,rank))`);
  for (const row of cultureDefaults) {
    const old = oldRows.find(e=>e.player_type===row.player_type && e.rank===row.rank);
    const effects = old?.effects ? JSON.parse(old.effects) : old ? row.effects.map(e=>e.type==='domiciliation_bonus'?{...e,amount:old.bonus}:e) : row.effects;
    await runSql(db,'INSERT OR IGNORE INTO culture_rank_effects VALUES (?,?,?)',[row.player_type,row.rank,JSON.stringify(effects)]);
  }
}
async function readCultureRanking(db) {
  const data={};
  await Promise.all(['baronies','cultures','seigneurs','viscounties','counties','marquisates','duchies','archduchies','kingdoms','empires'].map(async table=>{data[table]=await allSql(db,`SELECT * FROM ${table}`);}));
  return calculateCultureRanking(ViewModel.build(data));
}
async function effectiveProperties(db, player) {
  const base = player.baronnie_id ? await getSql(db,'SELECT * FROM barony_properties WHERE barony_id=?',[player.baronnie_id]) : null;
  const effects = JSON.parse(base?.effects || '[]').map(e=>({...e,sourceLabel:'Baronnie'}));
  const configured = await getSql(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='culture_rank_effects'");
  let cultureRank=null;
  if (configured && player.baronnie_id) {
    const barony=await getSql(db,'SELECT culture_id FROM baronies WHERE id=?',[player.baronnie_id]);
    cultureRank=(await readCultureRanking(db)).find(c=>String(c.cultureId)===String(barony?.culture_id))?.rank || null;
    const row=await getSql(db,'SELECT effects FROM culture_rank_effects WHERE player_type=? AND rank=?',[player.type || 'seigneur',cultureRank]);
    if(row) for(const effect of JSON.parse(row.effects)) effects.push({...effect,sourceLabel:`Classement culturel (rang ${cultureRank})`});
  }
  return {...base,baseEffects:base?.effects || '[]',effects:JSON.stringify(effects),cultureRank};
}
function getEffectiveProperties(db,player,callback) { effectiveProperties(db,player).then(p=>callback(null,p),callback); }

async function editCultureRankEffects({dbPath,actor,rank,effects,expected}) {
  const failure=(status,message)=>Object.assign(new Error(message),{status});
  if(!actor?.isAdminActive) throw failure(403,'Administration active requise.');
  if(![1,2,3].includes(rank) || !effects || !expected ||
    Object.keys(effects).length!==playerTypes.length || Object.keys(expected).length!==playerTypes.length ||
    playerTypes.some(type=>!Object.prototype.hasOwnProperty.call(effects,type)||typeof expected[type]!=='string')) {
    throw failure(400,'Rang ou listes d’effets par type de joueur invalides.');
  }
  const normalized={};
  try { for(const type of playerTypes) normalized[type]=JSON.stringify(validateSourceEffects(effects[type])); }
  catch(error) { throw failure(400,error.message); }
  return withImmediateTransaction(dbPath,async db=>{
    const rows=await allSql(db,'SELECT * FROM culture_rank_effects WHERE rank=? ORDER BY player_type',[rank]);
    if(rows.length!==playerTypes.length || rows.some(row=>row.effects!==expected[row.player_type])) throw failure(409,'Les effets ont changé. Rechargez le tableau.');
    const {logAdminChange}=require('./changeLogService');
    for(const before of rows) {
      const after={...before,effects:normalized[before.player_type]};
      if(before.effects===after.effects) continue;
      await runSql(db,'UPDATE culture_rank_effects SET effects=? WHERE rank=? AND player_type=?',[after.effects,rank,before.player_type]);
      await logAdminChange(db,{table:'culture_rank_effects',action:'update',key:`${rank}:${before.player_type}`,before,after,user:actor,strict:true});
    }
    return {rank,effects:normalized};
  });
}
function createPlayerEffectsRouter(dbPath,isAdminActive) {
  const router=require('express').Router();
  router.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!req.session?.user) return res.status(401).json({error:'Non autorisé.'});
    if(!isAdminActive(req.session.user)) return res.status(403).json({error:'Administration active requise.'});
    next();
  });
  const respond=async(res,work)=>{try{res.json(await work());}catch(error){res.status(error.status||500).json({error:error.status?error.message:'Impossible de traiter les effets culturels.'});}};
  router.get('/culture_ranks',(req,res)=>respond(res,()=>withImmediateTransaction(dbPath,async db=>{
    const rows=await allSql(db,'SELECT * FROM culture_rank_effects ORDER BY rank,player_type');
    return [1,2,3].map(rank=>({rank,effects:Object.fromEntries(rows.filter(row=>row.rank===rank).map(row=>[row.player_type,row.effects]))}));
  })));
  router.put('/culture_ranks',(req,res)=>respond(res,()=>editCultureRankEffects({dbPath,
    actor:{...req.session.user,isAdminActive:!!isAdminActive(req.session.user)},rank:req.body?.rank,effects:req.body?.effects,expected:req.body?.expected})));
  return router;
}
module.exports = {createPlayerEffectsRouter,editCultureRankEffects,cultureDefaults,playerTypes,validateSourceEffects,migratePlayerEffects,readCultureRanking,effectiveProperties,getEffectiveProperties};
