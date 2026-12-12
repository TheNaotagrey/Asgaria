const test=require('node:test');
const assert=require('node:assert/strict');
const fixture=require('../scripts/fixtures/domiciliationDatabase.cjs');
const Rules=require('../src/domiciliationRules');
const {getSql,runSql,allSql}=require('../src/sqliteTransaction');
const {migrateDomiciliations,domiciliationQuote,convertDomiciliations,editCards,readCultureRanking}=require('../services/domiciliationService');
const {advanceSeigneurieUpdate}=require('../services/updateService');
const {depositOffer,buyOffer}=require('../services/auctionHouseService');
const args=f=>({dbPath:f.dbPath,actor:{id:1},expectedUpdate:{year:1026,number:9},now:new Date('2026-10-03T12:00:00Z'),random:()=>0.99});

test('ligne culturelle : sauvegarde atomique des colonnes, concurrence et journal obligatoire',async()=>{
  const f=await fixture();try{
    const {editCultureRankEffects}=require('../services/playerEffectService');
    const read=()=>f.sql(async db=>Object.fromEntries((await allSql(db,'SELECT * FROM culture_rank_effects WHERE rank=1')).map(row=>[row.player_type,row.effects])));
    const before=await read();
    const effects={...before,seigneur:[{type:'domiciliation_bonus',amount:4}],eveque:[{type:'domiciliation_bonus',amount:3}]};
    const a={dbPath:f.dbPath,actor:{id:1,isAdminActive:true},rank:1,effects,expected:before};
    const saved=await editCultureRankEffects(a);
    assert.deepEqual(await read(),saved.effects);
    await assert.rejects(editCultureRankEffects(a),e=>e.status===409);
    await assert.rejects(editCultureRankEffects({...a,actor:{id:1}}),e=>e.status===403);
    await f.sql(db=>runSql(db,"CREATE TRIGGER reject_culture_log BEFORE INSERT ON admin_change_logs WHEN NEW.record_id='1:seigneur' BEGIN SELECT RAISE(ABORT,'Journal culturel refusé'); END"));
    const changed={...saved.effects,eveque:[{type:'idh',amount:2}],seigneur:[{type:'idh',amount:3}]};
    await assert.rejects(editCultureRankEffects({...a,effects:changed,expected:saved.effects}),/Journal culturel refusé/);
    assert.deepEqual(await read(),saved.effects);
    await f.sql(async db=>assert.equal(await getSql(db,"SELECT name FROM sqlite_master WHERE name='global_effects'"),undefined));
  }finally{f.cleanup();}
});

test('classement extrait : propriétaires distincts, plus haut titre, terres vacantes et départage conservés',()=>{
  const {calculateCultureRanking}=require('../src/cultureRanking');
  const vm=require('../viewModel').build({
    cultures:[{id:1,name:'Asgaria'},{id:2,name:'Ruste'},{id:3,name:'Zéphyr'},{id:4,name:'Albion'}],
    seigneurs:[{id:1,name:'Alice'},{id:2,name:'Benoît'}],
    duchies:[{id:1,name:'Duché',seigneur_id:1}],
    baronies:[{id:1,culture_id:1,seigneur_id:1},{id:2,culture_id:1,seigneur_id:1},
      {id:3,culture_id:1,seigneur_id:2,vacant:1},{id:4,culture_id:2,seigneur_id:2},
      {id:5,culture_id:3},{id:6,culture_id:4}]
  });
  const rows=calculateCultureRanking(vm);
  assert.deepEqual(rows.map(r=>r.name),['Asgaria','Ruste','Albion','Zéphyr']);
  assert.equal(rows[0].baronyCount,3);
  assert.equal(rows[0].points,3.025);
  assert.deepEqual(rows[0].rankCounts,{duchy:1});
  assert.equal(rows[1].points,1.005);
});

test('ancienne base : ajout sans perte, migration répétée et refus des stocks invalides',async()=>{
  const f=await require('../scripts/fixtures/auctionDatabase.cjs')();try{
    await f.sql(db=>runSql(db,'ALTER TABLE inventaire DROP COLUMN domiciliations'));
    await migrateDomiciliations(f.dbPath);await migrateDomiciliations(f.dbPath);
    await f.sql(async db=>{
      const inventory=await getSql(db,'SELECT * FROM inventaire WHERE id=1');
      assert.equal(inventory.domiciliations,0);assert.equal(inventory.or_,1000);
      await assert.rejects(runSql(db,'UPDATE inventaire SET domiciliations=-1 WHERE id=1'),/entier/);
      await assert.rejects(runSql(db,'UPDATE inventaire SET domiciliations=0.5 WHERE id=1'),/entier/);
    });
  }finally{f.cleanup();}
});

test('règles par rôle, constructions actives, cumul sans plafond et valeurs sûres',()=>{
  assert.equal(Rules.quote({type:'eveque'}, {domiciliations:3},[],[],[{type:'domiciliation_bonus',amount:2}]).perCard,7);
  assert.equal(Rules.quote({type:'pirate'}, {domiciliations:3},[],[]).populationGain,30);
  const defs=[{id:1,effects:'[{"type":"domiciliation_bonus","amount":10}]'}];
  assert.equal(Rules.quote({buildings:'{"1":{"built":2,"active":0}}'}, {domiciliations:2},defs,[],[{type:'domiciliation_bonus',amount:3}]).perCard,13);
  assert.equal(Rules.quote({buildings:'{"1":{"built":1,"active":1}}'}, {domiciliations:2},defs,[],[{type:'domiciliation_bonus',amount:3}]).perCard,23);
  const cumulative = Rules.quote({buildings:'{"1":{"built":2,"active":2}}'}, {domiciliations:3},defs,[],[{type:'domiciliation_bonus',amount:3}]);
  assert.equal(cumulative.perCard,33);
  assert.equal(cumulative.populationGain,99);
  assert.equal(cumulative.base + cumulative.bonusDetails.reduce((sum,detail)=>sum+detail.amount,0),33);
  assert.throws(()=>Rules.quote({}, {domiciliations:0.5},[],[]),/entier/);
  assert.throws(()=>Rules.quote({}, {domiciliations:Number.MAX_SAFE_INTEGER},[],[]),/entier/);
  assert.throws(()=>Rules.validateEffects([{type:'domiciliation_bonus',amount:-1}]),/invalide/);
  assert.equal(Rules.canSend('seigneur',{domiciliations:1}),false);
  assert.equal(Rules.canSend('mercenaire',{domiciliations:1}),true);
});

test('migration idempotente, bonus configurables et classement commun',async()=>{
  const f=await fixture();try{
    await migrateDomiciliations(f.dbPath);
    await f.sql(async db=>{
      const props=await allSql(db,'SELECT * FROM infrastructure_properties');
      assert.equal(JSON.parse(props.find(p=>p.id===2).effects).length,1);
      await runSql(db,'UPDATE inventaire SET domiciliations=3 WHERE id=1');
      await runSql(db,'UPDATE players SET infrastructures=? WHERE id=1',['{"2":{"built":1},"3":{"built":1},"4":{"built":1}}']);
      const p=await getSql(db,'SELECT * FROM seigneuries WHERE id=1');
      assert.equal(Number((await readCultureRanking(db))[0].cultureId),1);
      let q=await domiciliationQuote(db,p,await getSql(db,'SELECT * FROM inventaire WHERE id=1'),[],props);
      assert.equal(q.perCard,20);assert.equal(q.populationGain,60);
      await runSql(db,"UPDATE culture_rank_effects SET effects=? WHERE player_type='seigneur' AND rank=1",['[{"type":"domiciliation_bonus","amount":1}]']);
      q=await domiciliationQuote(db,p,{domiciliations:3},[],props);assert.equal(q.perCard,18);
    });
  }finally{f.cleanup();}
});

test('même effet de domiciliation depuis constructions, baronnie et classement ; autres effets appliqués',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{
      const baronyEffects=[{type:'domiciliation_bonus',amount:1},{type:'storage',resource:'vivres',amount:300},
        {type:'production',resource:'fer',amount:7},{type:'land_transaction_max_per_month',amount:2},
        {type:'auction_commission_discount',amount:2}];
      const culture=[{type:'domiciliation_bonus',amount:2},{type:'production',resource:'or_',amount:9},{type:'idh',amount:3}];
      await runSql(db,"UPDATE culture_rank_effects SET effects=? WHERE player_type='seigneur' AND rank=1",[JSON.stringify(culture)]);
      await runSql(db,'INSERT INTO barony_properties (barony_id,effects) VALUES (1,?)',[JSON.stringify(baronyEffects)]);
      await runSql(db,'UPDATE inventaire SET domiciliations=2 WHERE id=1');
      await runSql(db,'UPDATE players SET infrastructures=? WHERE id=1',['{"1":{"built":1},"2":{"built":1}}']);
      const player=await getSql(db,'SELECT * FROM seigneuries WHERE id=1'),inventory=await getSql(db,'SELECT * FROM inventaire WHERE id=1');
      const bp=await allSql(db,'SELECT * FROM building_properties'),ip=await allSql(db,'SELECT * FROM infrastructure_properties');
      const {effectiveProperties,validateSourceEffects}=require('../services/playerEffectService');
      const properties=await effectiveProperties(db,player);
      const quote=await domiciliationQuote(db,player,inventory,bp,ip,properties);
      assert.equal(quote.bonus,5);assert.equal(quote.perCard,15);
      assert.deepEqual(quote.bonusDetails.map(e=>e.amount),[2,1,2]);
      const projected=require('../src/seigneurieProjection').calculateProjection({player,inventory,buildingProperties:bp,infrastructureProperties:ip,baronyProperties:properties});
      assert.equal(projected.production.fer,7);assert.equal(projected.production.or_,9);assert.equal(projected.capacities.vivres,800);
      assert.equal(require('../src/gameRules').tradeCapacity(player.infrastructures,ip,properties,player.buildings,bp).land,22);
      assert.equal(require('../src/auctionRules').calculateRules(player,bp,ip,properties.effects).commission,3);
      const happiness=require('../src/happinessRules').calculateIDH({player,inventory,buildingProperties:bp,infrastructureProperties:ip,baronyProperties:properties});
      assert.ok(happiness.idhDetails.some(e=>e.label==='Classement culturel (rang 1)'&&e.amount===3));
      assert.throws(()=>validateSourceEffects([{type:'instant_production',resource:'or_',amount:1}]),/pas applicable/);
    });
  }finally{f.cleanup();}
});

test('effets de baronnie et de culture relus à chaque avancement, y compris sans carte',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{
      await runSql(db,'INSERT INTO barony_properties (barony_id,effects) VALUES (1,?)',['[{"type":"production","resource":"pierre","amount":11}]']);
      await runSql(db,"UPDATE culture_rank_effects SET effects=? WHERE player_type='seigneur' AND rank=1",['[{"type":"production","resource":"fer","amount":8}]']);
      await runSql(db,'UPDATE inventaire SET domiciliations=0,esclaves=0 WHERE id=1');
    });
    const report=await advanceSeigneurieUpdate(args(f));
    assert.equal(report.delta.production.pierre,11);assert.equal(report.delta.production.fer,8);
    assert.equal(report.delta.domiciliation.populationGain,0);
  }finally{f.cleanup();}
});

test('avancement sans plafond : tous les bonus augmentent les arrivées et leur consommation',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{
      await runSql(db,'UPDATE players SET population=100,infrastructures=? WHERE id=1',['{"2":{"built":1},"3":{"built":1},"4":{"built":1}}']);
      await runSql(db,'INSERT INTO barony_properties (barony_id,effects) VALUES (1,?)',['[{"type":"domiciliation_bonus","amount":5}]']);
      await runSql(db,'UPDATE inventaire SET domiciliations=2,vivres=10000,esclaves=0 WHERE id=1');
    });
    const report=await advanceSeigneurieUpdate(args(f));
    assert.equal(report.delta.domiciliation.perCard,25);
    assert.equal(report.delta.domiciliation.populationGain,50);
    assert.equal(report.delta.consumption.vivres,150*15);
    assert.equal(report.after.population,150);
    assert.equal(report.after.inventory.domiciliations,0);
    assert.equal(report.events.find(event=>event.type==='domiciliation').perCard,25);
  }finally{f.cleanup();}
});

test('avancement concurrent : arrivée avant nourriture, protection perdue même après famine, relevé unique',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{await runSql(db,'UPDATE players SET population=110 WHERE id=1');await runSql(db,'UPDATE inventaire SET domiciliations=1,vivres=0,esclaves=0 WHERE id=1');});
    const results=await Promise.allSettled([advanceSeigneurieUpdate(args(f)),advanceSeigneurieUpdate(args(f))]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const report=results.find(r=>r.status==='fulfilled').value;
    assert.equal(report.delta.domiciliation.populationGain,13);
    assert.equal(report.delta.consumption.vivres,123*15);
    assert.equal(report.after.inventory.domiciliations,0);
    assert.equal(report.after.population,61);
    assert.ok(report.events.some(e=>e.type==='domiciliation'));
    await f.sql(async db=>assert.equal((await getSql(db,'SELECT beginner_protection FROM players WHERE id=1')).beginner_protection,0));
  }finally{f.cleanup();}
});

test('échec après conversion : aucun débit, aucune population ni protection modifiés',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{
      await runSql(db,'UPDATE players SET population=110 WHERE id=1');
      await runSql(db,'UPDATE inventaire SET domiciliations=2 WHERE id=1');
      await runSql(db,"CREATE TRIGGER refuse_report BEFORE INSERT ON player_update_reports BEGIN SELECT RAISE(ABORT,'échec relevé'); END");
    });
    await assert.rejects(advanceSeigneurieUpdate(args(f)),/échec relevé/);
    await f.sql(async db=>{
      assert.equal((await getSql(db,'SELECT domiciliations FROM inventaire WHERE id=1')).domiciliations,2);
      const p=await getSql(db,'SELECT * FROM players WHERE id=1');assert.equal(p.population,110);assert.equal(p.beginner_protection,1);
    });
  }finally{f.cleanup();}
});

test('mercenaire : cartes conservées, recrutement volontaire, droits et refus atomiques',async()=>{
  const f=await fixture();try{
    await f.sql(async db=>{
      await runSql(db,"UPDATE players SET type='mercenaire',buildings='{\"10\":{\"built\":1,\"active\":1}}' WHERE id=1");
      await runSql(db,'UPDATE inventaire SET domiciliations=3 WHERE id=1');
    });
    const report=await advanceSeigneurieUpdate(args(f));assert.equal(report.after.inventory.domiciliations,3);
    const a={...args(f),amount:2,expected:3,expectedUpdate:{year:1026,number:10}};
    const r=await convertDomiciliations(a);assert.equal(r.miliciens,10);
    await assert.rejects(convertDomiciliations(a),e=>e.status===409);
    await assert.rejects(convertDomiciliations({...a,expected:1}),/insuffisantes/);
    await assert.rejects(convertDomiciliations({...a,actor:{id:2}}),e=>e.status===403);
    await assert.rejects(convertDomiciliations({...a,playerId:2}),e=>e.status===403);
    await f.sql(async db=>{assert.equal((await getSql(db,'SELECT miliciens FROM players WHERE id=1')).miliciens,10);assert.equal((await getSql(db,'SELECT domiciliations FROM inventaire WHERE id=1')).domiciliations,1);});
  }finally{f.cleanup();}
});

test('stock administratif : contrôle attendu, droit actif et journal strict',async()=>{
  const f=await fixture();try{
    const a={dbPath:f.dbPath,actor:{id:1,isAdminActive:true},playerId:2,amount:4,expected:0};
    await editCards(a);await assert.rejects(editCards(a),e=>e.status===409);
    await assert.rejects(editCards({...a,actor:{id:1}}),e=>e.status===403);
    await f.sql(async db=>assert.equal((await getSql(db,'SELECT COUNT(*) AS n FROM admin_change_logs')).n,1));
  }finally{f.cleanup();}
});

test('HV : vente réservée aux mercenaires, réception permise, paiement interdit aux autres rôles',async()=>{
  const f=await fixture();try{
    const body={request_key:'domiciliation-test-001',lot:{resource:'domiciliations',amount:2},prices:[{resource:'or_',amount:10}],transport:'land',expected_update:{year:1026,number:9}};
    await f.sql(async db=>{await runSql(db,'UPDATE inventaire SET domiciliations=10 WHERE id=1');await runSql(db,'UPDATE inventaire SET domiciliations=10 WHERE id=2');});
    await assert.rejects(depositOffer({...args(f),body}),e=>e.status===403);
    await f.sql(db=>runSql(db,"UPDATE players SET type='mercenaire' WHERE id=1"));
    const sold=await depositOffer({...args(f),body});
    await buyOffer({dbPath:f.dbPath,actor:{id:2},offerId:sold.offer.id,body:{price_index:0,transport:'land',expected_update:body.expected_update}});
    await f.sql(async db=>assert.equal((await getSql(db,'SELECT domiciliations FROM inventaire WHERE id=2')).domiciliations,12));
    const priced=await depositOffer({...args(f),body:{...body,request_key:'domiciliation-test-002',lot:{resource:'fer',amount:10},prices:[{resource:'domiciliations',amount:1}]}});
    await assert.rejects(buyOffer({dbPath:f.dbPath,actor:{id:2},offerId:priced.offer.id,body:{price_index:0,transport:'land',expected_update:body.expected_update}}),e=>e.status===403);
  }finally{f.cleanup();}
});
