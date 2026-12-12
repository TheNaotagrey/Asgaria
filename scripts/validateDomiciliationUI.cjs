// Pages réelles, services privés réels et SQLite temporaire. Aucune donnée du jeu.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const express=require('express');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const fixture=require('./fixtures/domiciliationDatabase.cjs');
const {getSql,allSql,runSql}=require('../src/sqliteTransaction');
const {domiciliationQuote,createDomiciliationRouter}=require('../services/domiciliationService');
const {createAuctionRouter}=require('../services/auctionHouseService');
const {calculateProjection}=require('../src/seigneurieProjection');
const output=path.resolve('output/domiciliations-ui');
(async()=>{
  const f=await fixture();
  await f.sql(db=>runSql(db,"INSERT INTO barony_properties (barony_id,effects) VALUES (1,'[]')"));
  const app=express();app.use(express.json());let admin=false;
  const errors=[];
  // Sérialiser les snapshots de lecture de la fixture évite de saturer le pool SQLite
  // avec un BEGIN IMMEDIATE par endpoint lors du chargement parallèle de la carte.
  let readChain=Promise.resolve();
  const fixtureRead=work=>{const result=readChain.then(()=>f.sql(work));readChain=result.catch(()=>{});return result;};
  app.use((req,res,next)=>{req.session={user:{id:1,isAdminActive:admin}};next();});
  app.use('/api/admin/effects',require('../services/playerEffectService').createPlayerEffectsRouter(f.dbPath,u=>u.isAdminActive));
  app.use('/api/seigneurie/domiciliations',createDomiciliationRouter(f.dbPath,u=>u.isAdminActive));
  app.use('/api/auction_house',createAuctionRouter(f.dbPath,u=>u.isAdminActive));
  app.use('/api',async(req,res)=>{
    try{
      if(req.path==='/me') return res.json({id:1,first_name:'Validation',is_admin:admin,act_as_admin:admin});
      if(req.path==='/barony_pixels') return res.json(req.query.id ? [[10,10]] : {1:[[10,10]],2:[[11,10]],3:[[12,10]]});
      if(req.path==='/test_mode') return res.json({enabled:false});
      if(req.path==='/messaging/conversations') return res.json({conversations:[]});
      if(req.path==='/my_seigneurie') return res.json(await fixtureRead(async db=>{
        const s=await getSql(db,'SELECT * FROM seigneuries WHERE id=?',[Number(req.query.seigneurie_id || 1)]);
        const inv=await getSql(db,'SELECT * FROM inventaire WHERE id=?',[s.inventaire_id]);
        const bp=await allSql(db,'SELECT * FROM building_properties'),ip=await allSql(db,'SELECT * FROM infrastructure_properties');
        const properties=await require('../services/playerEffectService').effectiveProperties(db,s);
        const q=await domiciliationQuote(db,s,inv,bp,ip,properties);
        const projection=calculateProjection({player:{...s,population:s.population+(q.automatic?q.populationGain:0)},inventory:inv,buildingProperties:bp,infrastructureProperties:ip,baronyProperties:properties});
        return {seigneurie:s,inventaire:inv,domiciliation:q,...projection,baronyProps:{id:1,...properties,effects:properties.baseEffects},playerEffectProperties:properties,
          seigneur:{name:'Alice',player_name:'Validation'},barony:{id:1,name:'Valmont',culture_name:'Culture de validation'},
          buildings:JSON.parse(s.buildings),infrastructures:JSON.parse(s.infrastructures),
          unlockedPages:{hotel_des_ventes:true},updateStatus:{current:{year:s.update_year,number:s.update_number},canAdvance:false,blockers:[]}};
      }));
      const tables={'/seigneurs':'seigneurs','/seigneuries':'seigneuries','/cultures':'cultures','/building_properties':'building_properties','/infrastructure_properties':'infrastructure_properties','/barony_properties':'barony_properties'};
      for(const name of ['baronies','viscounties','counties','marquisates','duchies','archduchies','kingdoms','empires']) tables['/'+name]=name;
      if(tables[req.path]) return res.json(await fixtureRead(db=>allSql(db,`SELECT * FROM ${tables[req.path]}`)));
      if(req.path==='/barony_properties/1' && req.method==='PUT') {
        if(!admin) return res.status(403).json({error:'Accès interdit'});
        const effects=require('../src/effectCatalog').validate(req.body.effects,{context:'barony',resources:require('../transactions').inventaireFields});
        await f.sql(db=>runSql(db,'UPDATE barony_properties SET effects=? WHERE barony_id=1',[JSON.stringify(effects)]));
        return res.json({changes:1});
      }
      if(/^\/(building_properties|infrastructure_properties)\/\d+$/.test(req.path) && req.method==='PUT') {
        require('../src/domiciliationRules').validateEffects(req.body.effects);
        const [,table,id]=req.path.split('/');
        await f.sql(db=>runSql(db,`UPDATE ${table} SET effects=? WHERE id=?`,[req.body.effects,Number(id)]));
        return res.json({changes:1});
      }
      res.json([]);
    }catch(e){res.status(e.status || 500).json({error:e.message});}
  });
  app.use(express.static(path.resolve(__dirname,'..')));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  let browser;
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.UI_BROWSER_PATH});
    fs.mkdirSync(output,{recursive:true});const base=`http://127.0.0.1:${server.address().port}`;
    for(const mode of (process.env.UI_ONLY_MAP ? [] : [false,true])) for(const width of [1440,390]) for(const type of ['seigneur','eveque','pirate','mercenaire']){
      admin=mode;
      await f.sql(async db=>{
        await runSql(db,'UPDATE players SET type=?,population=100,miliciens=0,buildings=?,infrastructures=? WHERE id=1',
          [type,type==='mercenaire'?'\u007b"10":{"built":1,"active":1}}':'{}','{"1":{"built":1},"2":{"built":1},"3":{"built":1},"4":{"built":1}}']);
        await runSql(db,'UPDATE inventaire SET domiciliations=3 WHERE id=1');
        await runSql(db,"UPDATE barony_properties SET effects='[]' WHERE barony_id=1");
      });
      const page=await browser.newPage({viewport:{width,height:1000}});
      page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',r=>r.abort());
      await page.addInitScript(()=>localStorage.setItem('gestionActiveTab','sommaire'));
      await page.goto(base+'/gestion.html');await page.waitForSelector('#playerUpdatePanel .update-domiciliations');
      const panel=page.locator('#playerUpdatePanel');
      const metrics=panel.locator('.update-domiciliations');
      const expected={seigneur:20,eveque:7,pirate:10,mercenaire:5}[type];
      assert.equal(await metrics.locator(':scope > div').count(),3);
      assert.equal(await page.locator('#domiciliationSummary').count(),0);
      assert.equal(await metrics.locator('dd').nth(1).locator('.tooltip').evaluate(n=>n.firstChild.textContent),String(expected));
      assert.equal(await metrics.locator('dd').nth(2).locator('.tooltip').evaluate(n=>n.firstChild.textContent),type==='mercenaire'?'+0':`+${3*expected}`);
      await metrics.getByLabel('Détail du rendement par carte').focus();
      await page.waitForSelector('.gestion-tooltip:visible');
      assert.match(await page.locator('.gestion-tooltip:visible').innerText(),/Base/);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#domiciliationStock').count(),mode?1:0);
      if(mode){
        await page.locator('#domiciliationStock').fill('4');
        await page.locator('#domiciliationStock').press('Tab');
        await page.waitForFunction(()=>document.querySelector('#domiciliationStock')?.value==='4'&&!document.querySelector('#domiciliationStock').disabled);
        assert.equal(await f.sql(async db=>(await getSql(db,'SELECT domiciliations FROM inventaire WHERE id=1')).domiciliations),4);
        await page.reload();await page.waitForSelector('#domiciliationStock');
        assert.equal(await page.locator('#domiciliationStock').inputValue(),'4');
      }else{
        const denied=await page.request.put(base+'/api/seigneurie/domiciliations',{data:{amount:20,expected:3}});assert.equal(denied.status(),403);
      }
      if(type==='mercenaire'){
        await page.locator('[data-tab="ost"]').click();
        await page.locator('#domiciliationConvert [name="amount"]').fill('1');
        await page.getByRole('button',{name:'Recruter des miliciens',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('.domiciliation-recruitment p')?.textContent.includes('Miliciens recrutés : 5.'));
        assert.equal(await f.sql(async db=>(await getSql(db,'SELECT miliciens FROM players WHERE id=1')).miliciens),5);
        await page.screenshot({path:path.join(output,`ost-${mode?'admin':'joueur'}-${width}.png`),fullPage:true});
        await page.locator('[data-tab="sommaire"]').click();
      }
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,`${mode?'admin':'joueur'}-${type}-${width}.png`),fullPage:true});
      await page.locator('[data-tab="proprietes"]').click();
      assert.equal(await page.locator('#editEffectsBtn').count(),mode?1:0);
      if(mode){
        await page.locator('#editEffectsBtn').click();
        const editor=page.locator('.popup-overlay').last();
        const select=editor.locator('select[data-role="type"]').first();
        await select.selectOption('domiciliation_bonus');
        assert.equal(await select.locator('option[value="instant_production"]').count(),0);
        const amount=editor.locator('input[data-role="qty"]').first();
        await amount.fill('1.5');await editor.getByRole('button',{name:'Valider',exact:true}).click();
        assert.match(await editor.locator('.effect-editor-error').innerText(),/invalide/);
        assert.equal(await f.sql(async db=>(await getSql(db,'SELECT effects FROM barony_properties WHERE barony_id=1')).effects),'[]');
        await amount.fill('2');
        await page.screenshot({path:path.join(output,`editeur-gestion-${type}-${width}.png`),fullPage:true});
        await editor.getByRole('button',{name:'Valider',exact:true}).click();
        await page.waitForSelector('.popup-overlay',{state:'detached'});
        assert.deepEqual(await f.sql(async db=>JSON.parse((await getSql(db,'SELECT effects FROM barony_properties WHERE barony_id=1')).effects)),[{type:'domiciliation_bonus',amount:2}]);
        await page.reload();await page.waitForSelector('#playerUpdatePanel .update-domiciliations');
        await page.locator('[data-tab="proprietes"]').click();await page.locator('#editEffectsBtn').click();
        assert.equal(await page.locator('.popup-overlay select[data-role="type"]').first().inputValue(),'domiciliation_bonus');
        assert.equal(await page.locator('.popup-overlay input[data-role="qty"]').first().inputValue(),'2');
        await page.locator('.popup-overlay').getByRole('button',{name:'Annuler',exact:true}).click();
        await f.sql(db=>runSql(db,"UPDATE barony_properties SET effects='[]' WHERE barony_id=1"));
      }
      // The goods selector exposes cards only to mercenaries; prices may request incoming cards.
      await page.locator('[data-tab="hotel_des_ventes"]').click();
      await page.waitForSelector('#auctionDeposit');await page.locator('#auctionDeposit > summary').click();
      assert.equal(await page.locator('#auctionDepositForm [name="resource"] option[value="domiciliations"]').count(),type==='mercenaire'?1:0);
      if(type==='seigneur'){
        const saved=await f.sql(async db=>{
          const inventory=await getSql(db,'SELECT vivres,esclaves FROM inventaire WHERE id=1');
          await runSql(db,'UPDATE players SET population=5 WHERE id=1');
          await runSql(db,'UPDATE inventaire SET domiciliations=3,vivres=0,esclaves=0 WHERE id=1');
          return inventory;
        });
        await page.reload();await page.waitForSelector('#playerUpdatePanel .update-domiciliations');
        await page.locator('[data-tab="sommaire"]').click();
        await page.locator('.update-preview > summary').click();
        const population=page.locator('[data-preview="population"]');
        assert.equal(await population.locator('.preview-variation').innerText(),'+27');
        assert.match(await population.innerText(),/Population prévue : 32 habitants.*Domiciliations : \+60.*Famine : 33 morts/);
        const food=page.locator('.update-preview-table tr').filter({has:page.locator('td:first-child',{hasText:/^Vivres$/})});
        assert.equal(await food.locator('.preview-variation').innerText(),'-975');
        assert.match(await food.innerText(),/Famine : 33 morts/);
        await population.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(output,`prevision-${mode?'admin':'joueur'}-${width}.png`),fullPage:true});
        await f.sql(db=>runSql(db,'UPDATE inventaire SET vivres=?,esclaves=? WHERE id=1',[saved.vivres,saved.esclaves]));
      }
      if(type==='seigneur'){
        const saved=await f.sql(async db=>{
          const inventory=await getSql(db,'SELECT vivres,esclaves FROM inventaire WHERE id=1');
          await runSql(db,'UPDATE players SET population=100 WHERE id=1');
          await runSql(db,'UPDATE barony_properties SET effects=? WHERE barony_id=1',['[{"type":"domiciliation_bonus","amount":5}]']);
          await runSql(db,'UPDATE inventaire SET domiciliations=3,vivres=10000,esclaves=0 WHERE id=1');
          return inventory;
        });
        await page.reload();await page.waitForSelector('#playerUpdatePanel .update-domiciliations');
        await page.locator('[data-tab="sommaire"]').click();
        const quote=(await (await page.request.get(base+'/api/my_seigneurie')).json()).domiciliation;
        assert.equal(quote.perCard,25);assert.equal(quote.populationGain,75);
        const yieldValue=page.getByLabel('Détail du rendement par carte');
        assert.equal(await yieldValue.evaluate(node=>node.firstChild.textContent),'25');
        assert.equal(await page.getByLabel('Détail du gain de population').evaluate(node=>node.firstChild.textContent),'+75');
        const preview=page.locator('.update-preview');
        if(!await preview.evaluate(node=>node.open)) await preview.locator('summary').click();
        const population=page.locator('[data-preview="population"]');
        assert.match(await population.innerText(),/Population prévue : 175 habitants.*Domiciliations : \+75/);
        const food=page.locator('.update-preview-table tr').filter({has:page.locator('td:first-child',{hasText:/^Vivres$/})});
        assert.equal(await food.locator('.preview-variation').innerText(),'-2625');
        await yieldValue.focus();await page.waitForSelector('.gestion-tooltip:visible');
        const tooltip=page.locator('.gestion-tooltip:visible');
        assert.match(await tooltip.innerText(),/Baronnie/);
        assert.doesNotMatch(await tooltip.innerText(),/plafon/i);
        const contributions=await tooltip.locator('tr td:last-child').allTextContents();
        assert.equal(contributions.reduce((sum,value)=>sum+Number(value),0),25);
        await page.screenshot({path:path.join(output,`sans-plafond-${mode?'admin':'joueur'}-${width}.png`),fullPage:true});
        await page.keyboard.press('Escape');
        await f.sql(db=>runSql(db,'UPDATE inventaire SET vivres=?,esclaves=? WHERE id=1',[saved.vivres,saved.esclaves]));
      }
      await page.close();
    }
    admin=true;
    for(const width of (process.env.UI_ONLY_MAP ? [] : [1440,390])){
      const page=await browser.newPage({viewport:{width,height:1000}});page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',r=>r.abort());
      await page.goto(base+'/admin.html');await page.locator('[data-tab="cultures"]').click();
      await page.waitForSelector('#cultureRankEffects input');
      const rankRow=page.locator('#cultureRankEffects tr[data-rank="1"] td[data-player-type="seigneur"]');
      const input=rankRow.locator('.effect-row').nth(1).locator('input[data-role="qty"]');
      const next=width===1440?'2':'3';await input.fill(next);await page.locator('#cultureRankEffects tr[data-rank="1"]').getByRole('button',{name:'Enregistrer la ligne',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#cultureRankEffects [role="status"]')?.textContent==='Effets du rang 1 enregistrés.');
      // A ranking can grant production, storage or any supported contextual effect, not only a numeric domiciliation field.
      assert.equal(await rankRow.locator('.effect-row').first().locator('select[data-role="type"]').inputValue(),'production');
      await page.reload();await page.locator('[data-tab="cultures"]').click();await page.waitForSelector('#cultureRankEffects input');
      assert.equal(await page.locator('#cultureRankEffects tr[data-rank="1"] td[data-player-type="seigneur"] .effect-row').nth(1).locator('input[data-role="qty"]').inputValue(),next);
      assert.equal(await page.locator('#cultureRankEffects tbody > tr').count(),3);
      assert.deepEqual(await page.locator('#cultureRankEffects thead th').allTextContents(),['Rang culturel','Seigneur','Évêque','Pirate','Mercenaire','Action']);
      assert.equal(await page.locator('#globalEffects').count(),0);
      const geometry=await page.locator('#cultureRankEffects table').evaluate(table=>({width:table.getBoundingClientRect().width,available:table.parentElement.clientWidth}));
      assert.ok(geometry.width>=1240 && geometry.width>=geometry.available-2);
      await page.screenshot({path:path.join(output,`cultures-admin-${width}.png`),fullPage:true});
      await page.locator('[data-tab="batiments"]').click();
      // At least the empty add row always supplies an effect editor.
      await page.waitForSelector('#tableBuildingProps select[data-role="type"]');
      for(const id of ['tableBuildingProps','tableInfraProps']){
        const select=page.locator(`#${id} select[data-role="type"]`).first();
        assert.equal(await select.locator('option[value="domiciliation_bonus"]').count(),1);
        await select.selectOption('domiciliation_bonus');
        const row=select.locator('..');await row.locator('input[data-role="qty"]').fill('2');
        const value=await select.evaluate(node=>node.closest('.effect-row').parentElement.parentElement.getValue());
        assert.ok(JSON.parse(value).some(e=>e.type==='domiciliation_bonus'&&e.amount===2));
      }
      // The shared complex editors preserve recipe settings and assigned-worker definitions.
      const recipeSelect=page.locator('#tableBuildingProps select[data-role="type"]').first();
      await recipeSelect.selectOption('instant_production');
      const recipePopup=page.locator('.popup-overlay').last();
      await recipePopup.locator('select').first().selectOption('vivres');
      const recipeInputs=recipePopup.locator('input[type="number"]');
      await recipeInputs.nth(0).fill('3');await recipeInputs.nth(1).fill('2');await recipeInputs.nth(2).fill('9');
      await recipePopup.locator('input[type="checkbox"]').uncheck();
      await recipePopup.locator('input[type="text"]').fill('recette-test');
      await recipePopup.getByRole('button',{name:'Valider',exact:true}).click();
      await page.waitForSelector('.popup-overlay',{state:'detached'});
      const recipe=JSON.parse(await recipeSelect.evaluate(node=>node.closest('.effect-editor').getValue()))[0];
      assert.deepEqual(recipe,{type:'instant_production',resource:'vivres',amount:3,uses_per_month:2,per_building:false,lifetime_max:9,exclusive_group:'recette-test',costs:{}});
      await recipeSelect.selectOption('variable_workers');
      const workersPopup=page.locator('.popup-overlay').last();
      await workersPopup.locator('select').first().selectOption('vivres');
      await workersPopup.locator('input[type="number"]').nth(0).fill('4');
      await workersPopup.locator('input[type="number"]').nth(1).fill('6');
      await workersPopup.getByRole('button',{name:'Valider',exact:true}).click();
      await page.waitForSelector('.popup-overlay',{state:'detached'});
      assert.deepEqual(JSON.parse(await recipeSelect.evaluate(node=>node.closest('.effect-editor').getValue())),[{type:'variable_workers',resource:'vivres',amount:4,max_workers:6}]);
      for(const role of ['Seigneur','Évêque','Pirate','Mercenaire']){
        await page.locator('#constructionTypes').getByRole('button',{name:role,exact:true}).click();
        const select=page.locator('#tableBuildingProps select[data-role="type"]').first();
        await select.selectOption('domiciliation_bonus');
        assert.equal(await select.locator('option[value="domiciliation_bonus"]').isEnabled(),true);
        await select.locator('..').locator('input[data-role="qty"]').fill('2');
        await select.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(output,`editeur-admin-${role}-${width}.png`),fullPage:true});
      }
      await page.locator('[data-tab="baronyprops"]').click();
      const baronyEditor=page.locator('#tableBaronyProps select[data-role="type"]').first();
      await baronyEditor.selectOption('domiciliation_bonus');
      await baronyEditor.locator('..').locator('input[data-role="qty"]').fill('2');
      assert.equal(await baronyEditor.locator('option[value="instant_production"]').count(),0);
      await baronyEditor.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(output,`editeur-admin-baronnie-${width}.png`),fullPage:true});
      await page.screenshot({path:path.join(output,`effets-admin-${width}.png`),fullPage:true});await page.close();
    }
    for(const width of [1440,390]){
      const page=await browser.newPage({viewport:{width,height:1000}});page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',r=>r.abort());
      const mapErrors=[];page.on('console',m=>{if(m.type()==='error') mapErrors.push(m.text());});
      await page.goto(base+'/index.html');await page.waitForSelector('#filterSelect option[value="culture"]',{state:'attached'});
      await page.selectOption('#filterSelect','culture');
      try { await page.waitForSelector('#cultureRankingBody tr'); } catch(error) {
        console.error({errors,mapErrors,state:await page.evaluate(()=>({image:document.querySelector('#baseMap')?.complete,filter:document.querySelector('#filterSelect')?.value,ranking:typeof CultureRanking,body:document.body.innerText.slice(-1800)}))});
        await page.screenshot({path:path.join(output,'diagnostic-carte.png'),fullPage:true});throw error;
      }
      assert.match(await page.locator('#cultureRankingBody tr').first().innerText(),/Culture de validation/);
      await page.screenshot({path:path.join(output,`carte-classement-${width}.png`),fullPage:true});await page.close();
    }
    assert.deepEqual(errors,[]);console.log('Domiciliations : quatre rôles, joueur/admin, 1440/390 px, éditeur partagé (baronnies, constructions, spécialistes, culture), validation, édition persistante, recrutement, HV, prévisions et classement de la carte validés.');
  }finally{if(browser) await browser.close();await new Promise(r=>server.close(r));f.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
