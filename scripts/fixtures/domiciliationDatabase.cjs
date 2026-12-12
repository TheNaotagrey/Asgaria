const auctionFixture = require('./auctionDatabase.cjs');
const {runSql,allSql} = require('../../src/sqliteTransaction');
const {migrateDomiciliations} = require('../../services/domiciliationService');
module.exports = async function () {
  const f=await auctionFixture();
  await f.sql(async db => {
    await runSql(db,'ALTER TABLE baronies ADD COLUMN culture_id INTEGER');
    await runSql(db,'ALTER TABLE baronies ADD COLUMN seigneur_id INTEGER');
    await runSql(db,'ALTER TABLE baronies ADD COLUMN vacant INTEGER DEFAULT 0');
    await runSql(db,'CREATE TABLE cultures (id INTEGER PRIMARY KEY,name TEXT)');
    for(const table of ['viscounties','counties','marquisates','duchies','archduchies','kingdoms','empires']) await runSql(db,`CREATE TABLE ${table} (id INTEGER PRIMARY KEY,name TEXT,seigneur_id INTEGER)`);
    for(const table of ['building_properties','infrastructure_properties']) await runSql(db,`ALTER TABLE ${table} ADD COLUMN player_type TEXT DEFAULT 'seigneur'`);
    await runSql(db,"INSERT INTO cultures VALUES (1,'Culture de validation'),(2,'Autre culture')");
    await runSql(db,'INSERT INTO baronies (id,culture_id,seigneur_id) VALUES (1,1,1),(2,2,2),(3,1,NULL)');
    await runSql(db,'UPDATE seigneuries_info SET baronnie_id=player_id');
    await runSql(db,"INSERT INTO infrastructure_properties (id,label,effects) VALUES (2,'Système de Caniveaux','[]'),(3,'Bain Public','[]'),(4,'Bordel','[]')");
    await runSql(db,"INSERT INTO building_properties (id,label,effects,player_type) VALUES (10,'Recruteur','[]','mercenaire')");
    await runSql(db,'ALTER TABLE trade_transactions ADD COLUMN received_at TEXT');
    await runSql(db,'ALTER TABLE trade_transactions ADD COLUMN received_update_year INTEGER');
    await runSql(db,'ALTER TABLE trade_transactions ADD COLUMN received_update_number INTEGER');
    // Mimics the real irreversible protection triggers, including the intermediate population peak.
    await runSql(db,`CREATE TRIGGER protection AFTER UPDATE OF population ON players WHEN NEW.population>=120 BEGIN UPDATE players SET beginner_protection=0 WHERE id=NEW.id; END`);
    await runSql(db,`CREATE TRIGGER irreversible BEFORE UPDATE OF beginner_protection ON players WHEN OLD.beginner_protection=0 AND NEW.beginner_protection=1 BEGIN SELECT RAISE(ABORT,'Protection irréversible'); END`);
  });
  await migrateDomiciliations(f.dbPath);
  return f;
};
