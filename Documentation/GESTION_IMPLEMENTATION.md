# Implémentation de Gestion : progression, protection et relevés

Les conversions de prestige en renommée et influence, les soldes par duché et les débits corrigés des liaisons commerciales sont décrits dans [INFLUENCE_DUCALE.md](INFLUENCE_DUCALE.md). Ces actions immédiates utilisent leurs propres transactions et ne modifient pas l’ordre d’avancement de période.

Ce document décrit le fonctionnement serveur des opérations de Gestion qui changent l’état d’une seigneurie : progression d’une mise à jour, construction, fixation de taxe et lecture du relevé associé. Toute donnée reçue du navigateur est une demande; le serveur relit l’état faisant autorité et valide l’action avant d’écrire.

## Architecture

### Historique commercial

Le bouton « Historique des transactions » de l’onglet Commerce ouvre une fenêtre
en lecture seule : envois et réceptions, partenaire/baronnie, ressources, raison,
date d’envoi, date de décision et statut. Les dates utilisent le même rendu que
les transactions du sommaire, avec interprétation UTC des dates SQLite et date
exacte en infobulle. Les statuts distinguent attente de décision, acceptation en
attente de réception, réception effectuée, refus avec retour à récupérer ou effectué.
L’ouverture ne déclenche ni décision, ni récupération des ressources.

`GET /api/trade_transactions/history?limit=50&before=<id>` est privé, sans cache,
et renvoie `{ transactions, has_more }`. Les entrées exposent `direction`
(`incoming`/`outgoing`), identifiants origine/destination, noms, ressources, type,
état, raison, `created_at`, `decision_time`, `received` et `returned`. La limite
est de 1 à 100 ; le curseur doit appartenir au même historique. L’ordre décroissant
utilise la date d’envoi puis l’identifiant. Aucun filtre de trois mois ne s’applique.
`seigneurie_id` est réservé à un administrateur actif et sélectionne uniquement
l’historique de ce personnage. Les réponses en vol ne peuvent repeupler une fenêtre
fermée ou un autre contexte. Une erreur propose une reprise sans perdre les lignes
déjà chargées. Sur mobile, chaque ligne devient une fiche avec libellés de champs.

Validation : `npm test` et `node scripts/validateTradeHistoryUI.cjs` ; captures dans
`output/trade-history-ui`, modes joueur/admin, ordinateur/mobile, sans écrire dans
la base du jeu.

### Fêtes et révoltes

`src/happinessRules.js` partage le calcul d’IDH et les règles de fête/révolte. `services/festivalService.js` expose le service appelé par la route **privée** `POST /api/seigneurie/festival` : `resources` (quantités entières non négatives de vivres, rhum, or_, fourrure, huile, epices), `expected_update` obligatoire, et `seigneurie_id` réservé à un administrateur actif. Aucun coût ou bonus fourni par le navigateur ne fait autorité. Une fête par période : le débit, le journal de ressources et l’insertion dans `player_festivals` sont atomiques. Les envois concurrents ne peuvent doubler la fête. Une erreur explicite refuse tout stock insuffisant, ressource non admise, rôle autre que seigneur ou contexte non autorisé.

La formule suit `L’Anus de la Loutre!CG83,CG85:CG88` du classeur : somme pondérée (vivres 1, rhum 35, or 100, fourrure/huile/épices 1250), comparée **strictement** aux seuils arrondis à la dizaine `max(200,0.333 × population)`, `max(400,0.666 × population)` et `max(600,population)`. Chaque seuil dépassé donne +1 IDH (maximum +3). Elle diffère des seuils du manuel : le choix du classeur est explicite dans la demande. Le bonus acquis lors de la fête est fixé, non cumulable, utilisé à la prochaine progression seulement et supprimé dans la transaction de progression. Les fêtes à bonus nul sont possibles : le formulaire les annonce avant dépense.

À la progression, production/consommation/famine précèdent le calcul d’IDH et le tirage de révolte ; la réception commerciale intervient ensuite. L’IDH prend les effets d’infrastructure/baronnie, taxes, population, religion, esclaves, fête et famine de cette progression. Le serveur utilise le même calcul pour `GET /api/my_seigneurie` et la prévision après famine. L’ensemble des futurs modificateurs politiques/culturels reste hors de ce changement.

Les révoltes concernent les seigneurs : IDH 4/3/2/1/0 ou moins donne 15/30/45/60/75% de risque. **La protection débutante persistante annule tout risque et tout tirage**, même avec un IDH bas. Les morts civils sont arrondis sur la population hors hommes d’armes et miliciens si ceux-ci sont modélisés ; les morts soldats sont retranchés aussi de la population. Les esclaves sont comptés séparément. Les pourcentages de la feuille sont 2/4/6/8/10% civils/esclaves et 1/2/3/4/5% soldats ; vols 10/20/40/60/80% sur biens et ressources de luxe, avec réduction cumulée par les effets `revolt_theft_reduction` (25 % pour la Place d’exécution publique, plafond total de 100 %). Les spécialistes, unités, points magiques, prestige et renommée ne sont pas volés.

Destruction : un grenier au premier niveau, le marché au second, puis 1/2/3 infrastructures tirées parmi les copies présentes, sans remplacement. `infrastructure_properties.revolt_destructible` (booléen, défaut 1, migration des définitions existantes incluse) détermine l’éligibilité, y compris pour un grenier ou marché ciblé. La colonne « Destructible par révolte » de l’administration permet de protéger toute infrastructure en la décochant ; il n’y a plus d’exclusions par nom ou catégorie. Une cible absente ou protégée n’est pas remplacée par une autre. Le serveur valide ce booléen et conserve sa valeur lors d’une modification qui ne le fournit pas. Les capacités sont recalculées après destruction avant réception. Les pertes, le tirage, l’IDH utilisé et l’expiration du bonus apparaissent dans les événements et `delta.happiness`/`delta.revolt` du relevé. Une erreur de relevé annule les pertes et la consommation du bonus.

`gestion.js` propose un petit formulaire de fête, avec bonus et risque estimés avant paiement. Le résumé avertit d’un risque de révolte, la prévision expose morts/vols/destructions possibles et le relevé expose le résultat réel, y compris un tirage sans révolte ou l’exemption débutante.

Le changement de taxe recalcule immédiatement l’IDH, la production d’or et le risque prévu, puis recharge la valeur validée par le serveur. L’avancement attend la fin de l’enregistrement ; un refus restaure l’ancienne taxe et sa prévision. Le détail de la prévision reste ouvert pendant l’actualisation. Les conséquences sont séparées en pertes humaines, destructions et tableau repliable des ressources volées, avec quantités alignées.

```mermaid
flowchart LR
  UI[gestion.js] -->|fetch HTTP| API[server.js]
  API --> US[services/updateService.js]
  API --> TX[src/sqliteTransaction.js]
  US --> PROJ[src/seigneurieProjection.js]
  US --> CYCLE[src/updateCycle.js]
  US --> POLICY[src/updatePolicy.js]
  TX --> DB[(SQLite)]
  US --> DB
  DB --> V[Vue seigneuries]
  V --> API
```

`server.js` possède l’authentification, le routage, les migrations de schéma et les vues. `services/updateService.js` orchestre la progression et construit les relevés. `services/buildingStateService.js` valide l'activation et la destruction des bâtiments dans des transactions dédiées. `src/sqliteTransaction.js` ouvre une connexion dédiée, prend le verrou d’écriture SQLite avec `BEGIN IMMEDIATE`, puis garantit `COMMIT` ou `ROLLBACK` et fermeture. `src/seigneurieProjection.js` calcule production, consommation, capacités et emploi depuis des objets simples, sans accès à la base. `src/updateCycle.js` définit les périodes et dates d’ouverture; `src/updatePolicy.js` vérifie le gel et le plafond configurés par l’administration.

`gestion.js` affiche la période enregistrée, la prochaine période, les blocages serveur et un aperçu indicatif des variations. Cet aperçu ne promet pas l'état final : la famine, les capacités et les réceptions peuvent modifier le relevé réel. Après progression, la page présente les états avant/après et les événements consignés. `adminUpdateReports.js`, chargé par `admin.html`, permet de choisir un relevé via `GET /api/admin/update_reports` (administrateur seulement), puis de comparer les valeurs changées avec la feuille manuelle. Les écarts et incohérences arithmétiques sont signalés immédiatement. Les valeurs attendues sont conservées par relevé dans la page, sans enregistrement sur le serveur, et disparaissent au rechargement.

Les autres mutations de Gestion relisent désormais leurs prérequis dans une transaction `BEGIN IMMEDIATE` : `services/infrastructureActionService.js` pour détruire une infrastructure, affecter ses travailleurs ou déclencher sa production immédiate ; `services/spellCastService.js` pour débiter un sort, appliquer ses effets et augmenter le compteur. Le retour d'un échange refusé débite/crédite et marque l'échange comme retourné dans la même transaction. La décision d'accepter ou de refuser un échange ne peut être écrite qu'une fois. Ces changements sécurisent l'exécution des règles déjà codées ; ils ne tranchent pas les écarts de règles consignés dans `ANALYSE_FEUILLE_PERSONNAGE.md`.

En cas de sur-travail, les actions de bâtiment et d'infrastructure qui diminuent ou conservent l'emploi restent permises, même si une seule action ne suffit pas à résoudre la surcharge. Construire un élément sans travailleurs est donc possible si ses coûts ne l'aggravent pas. Une activation, une affectation ou une construction qui augmente la surcharge est refusée. La mise à jour de période demeure bloquée jusqu'à ce que l'emploi redevienne inférieur ou égal à la population. `src/employmentPolicy.js` partage cette règle entre les routes et les services.

Pour un sort, un jet de réussite manqué est un résultat de jeu valide : le coût est débité et le lancement est compté, mais l'effet n'est pas appliqué. Une erreur technique pendant les écritures annule l'ensemble de la transaction, afin d'éviter un débit sans résultat enregistré ou un effet partiel.

```mermaid
sequenceDiagram
  participant G as gestion.js
  participant S as server.js
  participant U as updateService
  participant D as SQLite
  G->>S: POST advance_update(expected_update)
  S->>U: acteur authentifié, seigneurie demandée
  U->>D: BEGIN IMMEDIATE
  U->>D: relire seigneurie, inventaire, règles
  U->>U: vérifier période, déblocage, blocages
  U->>U: calculer production et projections
  U->>D: écrire inventaire, population, compteurs
  U->>D: recevoir transactions admissibles
  U->>D: insérer player_update_reports
  U->>D: COMMIT
  S-->>G: { ok: true, report }
```

## Schéma persistant

### Relevés

La table `player_update_reports` garde un relevé durable par période atteinte. Son schéma est créé dans `server.js` :

```sql
CREATE TABLE IF NOT EXISTS player_update_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER NOT NULL REFERENCES players(id),
  initiated_by_user_id INTEGER REFERENCES users(id),
  from_year INTEGER NOT NULL,
  from_number INTEGER NOT NULL CHECK (from_number BETWEEN 1 AND 10),
  to_year INTEGER NOT NULL,
  to_number INTEGER NOT NULL CHECK (to_number BETWEEN 1 AND 10),
  ruleset_version TEXT NOT NULL,
  before_json TEXT NOT NULL,
  delta_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (player_id, to_year, to_number)
);
CREATE INDEX IF NOT EXISTS idx_player_update_reports_player_created
  ON player_update_reports (player_id, created_at DESC, id DESC);
```

`before_json` et `after_json` contiennent la population, la période, l’inventaire connu et les compteurs de commerce/sorts. `delta_json` détaille les changements de population et d’inventaire, la production, les taxes, la consommation, les ressources reçues et les pertes par capacité. `events_json` contient les événements montrés au joueur, par exemple la famine ou une réception partielle. Le format d’inventaire est limité aux ressources listées par `inventaireFields`. La version de règles actuelle est `1026-1.4-duchy-influence`.

L’unicité `(player_id, to_year, to_number)` empêche d’insérer deux relevés pour la même période de la même seigneurie. La création du relevé et les changements de jeu ont lieu dans la même transaction : il n’existe pas de rapport confirmé si l’avancement a été annulé.

### Protection débutante

La colonne est ajoutée à `players` et exposée par la vue `seigneuries` :

```sql
beginner_protection INTEGER NOT NULL DEFAULT 1
  CHECK (beginner_protection IN (0, 1))
```

Les règles SQLite installées par `server.js` sont équivalentes aux déclencheurs suivants :

```sql
CREATE TRIGGER players_beginner_protection_insert
AFTER INSERT ON players
WHEN NEW.population >= 120 AND NEW.beginner_protection != 0
BEGIN
  UPDATE players SET beginner_protection=0 WHERE id=NEW.id;
END;

CREATE TRIGGER players_beginner_protection_threshold
AFTER UPDATE OF population ON players
WHEN NEW.population >= 120 AND NEW.beginner_protection != 0
BEGIN
  UPDATE players SET beginner_protection=0 WHERE id=NEW.id;
END;

CREATE TRIGGER players_beginner_protection_irreversible
BEFORE UPDATE OF beginner_protection ON players
WHEN OLD.beginner_protection=0 AND NEW.beginner_protection!=0
BEGIN
  SELECT RAISE(ABORT, 'La protection débutante ne peut pas être réactivée.');
END;
```

À la création, la protection vaut 1 par défaut et s’applique aux populations sous 120. Un joueur créé à 120 ou plus est immédiatement marqué non protégé. Au premier passage à 120, le déclencheur la retire; toute baisse ultérieure la laisse à 0. Pour une ancienne base à laquelle la colonne manque, la migration ajoute la colonne puis initialise les comptes préexistants à 0, car leur historique ne permet pas de savoir s’ils ont déjà franchi le seuil.

```mermaid
stateDiagram-v2
  [*] --> Protege: création sous 120
  [*] --> NonProtege: création à 120 ou plus
  Protege --> NonProtege: population atteint 120
  NonProtege --> NonProtege: population baisse ou remonte
```

## Contrats HTTP

### Avancer la période

`POST /api/seigneurie/advance_update` exige une session authentifiée. Le corps contient :

```json
{
  "expected_update": { "year": 1026, "number": 3 },
  "seigneurie_id": 42
}
```

`expected_update` est obligatoire; `number` doit être compris entre 1 et 10. `seigneurie_id` est facultatif et n’est appliqué que si l’acteur est un administrateur actif. Un joueur ordinaire est toujours résolu depuis son compte en session.

Succès : `200 { "ok": true, "report": { "id", "from_update", "current_update", "current_update_label", "before", "delta", "after", "events", "ruleset_version" } }`.

Erreurs métier renvoyées sous la forme `{ "code": "…", "error": "…" }` :

| HTTP | Code | Cause |
| --- | --- | --- |
| 400 | `invalid_expected_update` | Période absente ou invalide. |
| 400 | `inventory_missing` | Inventaire introuvable. |
| 400 | `population_overload` | Emploi calculé supérieur à la population. |
| 400 | `date_locked` | La période suivante n’est pas encore ouverte selon le calendrier. |
| 403 | Code de la politique | Gel global ou plafond de progression. |
| 401 | `unauthorized` | Session absente ou acteur non valide. |
| 404 | `player_not_found` | Seigneurie associée introuvable. |
| 409 | `update_conflict` | L’état courant ne correspond plus à `expected_update`; le client doit recharger. |

Une erreur technique non munie d’un statut métier passe par le gestionnaire d’erreur serveur. Tout échec après `BEGIN IMMEDIATE` annule l’ensemble des écritures.

### Lire un relevé

`GET /api/seigneurie/update_reports/:id` exige une session. Le propriétaire peut lire son relevé; un administrateur actif peut lire tous les relevés. Pour un identifiant mal formé, absent ou non autorisé, la route renvoie `404 { "error": "Relevé introuvable" }`, ce qui ne révèle pas l’existence d’un relevé tiers. La réponse réussie contient `id`, `player_id`, `from_update`, `current_update`, `current_update_label`, `before`, `delta`, `after`, `events`, `created_at` et `ruleset_version`.

`GET /api/my_seigneurie` inclut `latest_update_report_id` afin que l’interface puisse proposer le relevé le plus récent. Cette route ne donne pas au client le droit de choisir un autre propriétaire.

### Fixer la taxe

`POST /api/tax_rate` reçoit `{ "tax_rate": 0..12 }` et, pour un administrateur actif, peut aussi recevoir `seigneurie_id`. Le serveur vérifie un entier de 0 à 12, relit la protection dans une transaction d’écriture, puis met à jour `seigneuries_info.tax_rate`. Un taux supérieur à 5 tant que `beginner_protection=1` est refusé en `400` avec une cause explicite. Une session absente produit `401`; une seigneurie absente produit `404`.

### Construire un bâtiment

`POST /api/building` reçoit `id`, `quantity` et éventuellement `props` ou `seigneurie_id` pour l’administrateur actif. La route valide les identifiants et la quantité, résout la seigneurie depuis la session, vérifie disponibilité, propriété, restrictions, prérequis, limites, ressources et emploi, puis consomme les ressources et écrit `players.buildings` sous `BEGIN IMMEDIATE`. Les refus métier sont renvoyés en `400`; une quantité ou un bâtiment invalide est aussi `400`; une session absente est `401`.

## Flux transactionnel de l’avancement

1. Valider le chemin de base, la date et le format de la période attendue avant le verrou.
2. Ouvrir une connexion SQLite dédiée et lancer `BEGIN IMMEDIATE` avec un délai d’attente de 5 secondes.
3. Résoudre le joueur depuis l’acteur. Seul un administrateur actif peut cibler explicitement une autre seigneurie.
4. Normaliser la position courante et la comparer à `expected_update`. Toute divergence renvoie `409` avant écriture.
5. Calculer la position suivante; relire inventaire, règles de bâtiments/infrastructures, propriétés de baronnie et politique d’avancement.
6. Calculer la projection économique partagée et refuser si l’emploi excède la population, si la date de déblocage n’est pas atteinte ou si la politique bloque la période.
7. Produire le snapshot initial; calculer les variations. La consommation alimentaire correspond à 15 vivres par habitant et 5 par esclave. Si le solde alimentaire devient négatif, l’implémentation actuelle calcule les morts comme `min(population, ceil(ceil(déficit / 15) / 2))`, puis ramène le stock à zéro. Les capacités plafonnent les stocks et l’excédent est consigné comme débordement.
8. Écrire l’inventaire, la population et la nouvelle période; remettre à zéro les compteurs terrestres, maritimes et de sorts. Renouveler les usages des effets `instant_production` des bâtiments et infrastructures à `uses_per_month × built`, ou simplement `uses_per_month` si `per_building:false`, en conservant activations et travailleurs affectés.
9. Recevoir les échanges approuvés encore non reçus, quand leur période d’origine est atteinte. L’application respecte la capacité restante, journalise les ressources effectivement reçues et l’excédent; les lignes traitées sont marquées reçues.
10. Construire `after`, `delta` et `events`, insérer `player_update_reports`, puis valider par `COMMIT`.

L’ordre exact de production, famine, plafonds et réception est celui du code de `services/updateService.js`. Toute modification de cet ordre change les résultats et doit être accompagnée d’une mise à jour de cette documentation et de la version de règles du relevé.

## Fichiers concernés

| Fichier | Responsabilité |
| --- | --- |
| `server.js` | Schéma et migrations, vue `seigneuries`, déclencheurs de protection, authentification et routes HTTP. |
| `services/updateService.js` | Vérifications, résolution du propriétaire, calcul de progression, réception des échanges et création/lecture du relevé. |
| `src/sqliteTransaction.js` | Helpers SQL promisifiés et enveloppe `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`. |
| `src/seigneurieProjection.js` | Calcul pur commun de production, capacités, emploi, consommation et taxe. |
| `src/updateCycle.js` | Normalisation, libellés, successeur et date de déblocage des dix périodes. |
| `src/updatePolicy.js` | Gel global et limite inclusive configurés par l’administration. |
| `gestion.js` | Envoi de la période attendue, verrouillage du bouton, affichage de protection et de taxe, ouverture du relevé et rafraîchissement des données. |
| `gestion.html` et `styles.css` | Structure et présentation de la synthèse et du relevé. |
| `Documentation/GESTION_IMPLEMENTATION.md` | Contrat technique et règles de traitement décrits ici. |

## Erreurs, garanties et limites

- Une période périmée n’est jamais rejouée implicitement : `409` demande au navigateur de recharger l’état et de soumettre une nouvelle intention.
- Une erreur pendant une mise à jour ou une construction annule les débits et écritures effectués dans cette transaction.
- Le relevé décrit l’état réellement validé, y compris les réceptions et les pertes reportées par le service.
- La protection débutante est persistante et monotone. Une baisse de population ne rend pas de nouveau disponible le taux réduit.
- La version de règles est actuellement une constante de code (`1026-1.4-duchy-influence`); le système ne conserve pas encore une copie complète de chaque définition de règle avec le rapport.
- Les JSON du relevé sont des snapshots applicatifs; leur contenu n’est pas normalisé en tables de détail et dépend des ressources connues lors de la création.
- Le calcul actuel de famine et l’ordre des actions doivent être vérifiés contre le règlement applicable. Le relevé rend le résultat traçable, mais ne certifie pas à lui seul la conformité complète aux règles du jeu.
- Les routes de construction, d'activation et de destruction de bâtiment, les actions d'infrastructure, le lancement de sort et le retour d'un échange refusé sont transactionnels. Cette garantie ne s'étend pas automatiquement aux autres actions de Gestion.
- Les futurs effets agressifs entre joueurs doivent vérifier `beginner_protection` dans leur propre validation serveur et dans la même transaction que l’action.

## Contrôles fonctionnels à maintenir

La validation doit couvrir période périmée et concurrente, date verrouillée, gel et plafond, population employée excessive, famine, débordement de capacité, réception complète ou partielle, remise à zéro des compteurs, relevé après succès, autorisations propriétaire/administrateur, migration d’une base ancienne, irréversibilité de la protection, taux de taxe à 5 et au-dessus, et annulation complète lors d’un refus de construction ou d’une erreur d’écriture.


## Corrections des règles et du contexte de Gestion

`src/gameRules.js` partage les règles suivantes entre serveur et navigateur : la haute mer exige un port même avec les anciennes définitions vides ; un quota commercial nul interdit tout envoi. Les quotas et les prérequis des transports sont relus sous la transaction du débit, ce qui empêche des envois concurrents de dépasser le plafond. Les échanges déjà en cours gardent leur cycle de réception.

Le sommaire utilise le nom du propriétaire renvoyé par la route privée `GET /api/my_seigneurie` (`seigneur.player_name`). Les dates SQLite sans suffixe sont interprétées en UTC avant leur affichage local dans les transactions et notifications. La messagerie utilise le contexte sélectionné par un administrateur actif, conformément à `MESSAGERIE.md`.

Validation ciblée : `node scripts/validateSimulationFixesUI.cjs`, avec les mêmes variables Playwright que les autres validations. Les données restent isolées ; les captures couvrent joueur et administrateur sur ordinateur et mobile.

## Construction, activation et routes commerciales

Les boutons de construction des infrastructures tiennent compte des travailleurs fixes et de la perte éventuelle d’esclaves dans les coûts, selon la même règle de surcharge que le serveur. La colonne Activer propose « Appliquer », bloque les doubles envois pendant l’enregistrement et restaure la valeur précédente en cas de refus. « Nouvelle route » ouvre une sélection explicite des destinations accessibles avant le dialogue de trajet ; l’absence de liaison existante ne bloque pas la création. Les erreurs de chargement et l’absence de destination donnent un message visible distinct. Validation isolée : `node scripts/validateGestionActionsUI.cjs`, avec les variables Playwright usuelles et captures dans `output/gestion-actions-ui`.

## Hôtel des ventes

L’onglet conditionnel, les ventes immédiates, les effets administratifs et l’expiration atomique sont décrits dans [HOTEL_DES_VENTES.md](HOTEL_DES_VENTES.md). `gestionAuctionHouse.js` réutilise les événements de contexte Gestion et invalide les réponses lors du chargement/changement de personnage. `src/auctionRules.js` fournit les prévisions et le calcul serveur des modificateurs ; les règles effectives sont relues sous verrou avant chaque mutation. Les tables privées ne font pas partie de l’API publique.

## Ajustements des échanges et infrastructures

Les voisins terrestres directs sont accessibles sans route commerciale. Ils sont dérivés de barony_connections pour l’affichage et relus sous verrou côté serveur avant débit. Un envoi consomme le quota de caravane habituel, sans construire de route. Les étapes des trajets sont surlignées à une opacité de 0,75, sans lignes ni marqueurs. Les couleurs se combinent aux croisements et les couleurs de départ/arrivée restent inchangées, au survol de la carte, du tableau ou au focus clavier ; leur détail reste lisible sous la carte. Les infrastructures affichent la colonne compacte « Trav./bât. », issue de workers_per_building.

### Catalogues communs aux quatre types de personnages

`building_properties` contient les bâtiments et spécialistes de tous les types de joueurs. `infrastructure_properties` contient leurs infrastructures. Chacune de ces deux tables possède son identifiant `id` normal. Les champs `player_type`, les coûts et les règles sont édités dans les quatre sous-onglets de l’administration. L’interface utilise un formulaire commun adapté au rôle, sur les deux routes de catalogue existantes.

La migration `src/constructionCatalogMigration.js` restaure ces deux tables pour les bases précédemment fusionnées dans `construction_catalog`. Elle conserve les identifiants utilisés par les possessions et les prérequis. Les anciens spécialistes rejoignent les bâtiments et reçoivent un autre identifiant uniquement si leur numéro est déjà occupé par un bâtiment. La migration se fait sous transaction et supprime le catalogue consolidé et ses vues. Une base historique à deux tables reçoit simplement les champs facultatifs des spécialistes.

Le recrutement, les constructions pirates localisées et le débit de PC attendent encore leurs mécanismes de jeu. Le serveur refuse ces actions explicitement.

### Conservation des bases au déploiement

La production utilise sa propre base désignée par `DATABASE_PATH` dans cPanel. Le développement utilise la copie locale lorsque cette variable est absente ou vide. Les bases ne sont pas transférées par le workflow.

Pour les serveurs qui suivent encore `asgaria.db`, le workflow récupère la révision distante et vérifie qu’elle ne contient plus ce fichier. Il retire ensuite uniquement son suivi Git côté serveur avec `git rm --cached`, ce qui conserve le fichier sur disque, puis applique la révision en avance directe. Une version qui réintroduit la base dans Git est refusée. Toute autre modification serveur qui bloque la fusion fait échouer le déploiement. Aucun remplacement forcé de fichiers n’est exécuté.

La correction du workflow doit être poussée sur `live` pour que le prochain déploiement utilise cette transition. Relancer une ancienne exécution réutilise son ancienne version du workflow.

## Effets de construction et commerce

Dans Administration → Bâtiments, choisir les effets suivants sur les fiches correspondantes. Ces réglages sont configurables et ne sont pas imposés au démarrage.

| Fiche | Effet | Valeur par exemplaire |
| --- | --- | --- |
| Place d’exécution publique | Réduction des vols en révolte (%) | 25 |
| Bourg | Champs et pêche (% de la base) | 100 |
| Haras | Utilisations mensuelles supplémentaires | Chevaux, 5 |
| Marché | Débloque page | Hôtel des ventes |

Le Bourg ajoute la quantité initiale pour les champs, les bateaux de pêche et les bateaux de haute mer. Pour une Écurie à quota global de 10 conversions d’un cheval, un ou deux Haras portent le total à 15 ou 20. Le compteur conserve les consommations du mois même si le bonus change. Le bonus vise les recettes à quota mensuel non exclusives de la ressource, sans augmenter le plafond à vie.

La fiche Caravane des seigneurs et évêques utilise le maximum par étiquette « Max Caravane » avec un coefficient de 1. Le plafond commence à 5 et atteint 35 avec le Marché (+5) et la Grande Place marchande (+25). Les transactions restent limitées aux transports disponibles. Références dans le livre 1026-1.0, pages 51, 112–113 et 120–121.

## Bonus d’IDH et apprentissage magique

- **Filles de joie.** Une unité de l’inventaire est une troupe. Le Bain public et le Bordel en demandent dix (règlement 1026–1.0, p. 121). La ressource figure dans le tableau des ressources de base, s’envoie en Commerce et peut servir de marchandise ou de prix à l’Hôtel des ventes. Un seigneur peut dépenser une unité par période pour ajouter +1 IDH à son prochain changement de mois. L’action privée `POST /api/seigneurie/filles_de_joie` vérifie la période attendue et débite la réserve sous transaction. Le bonus se cumule avec celui de la fête dans l’IDH du tableau Population et dans la prévision. La section « Bonus ponctuels » affiche les deux effets jusqu’à leur expiration à l’avancement.
- **Prévision d’IDH.** Le tableau Population et le panneau Mise à jour utilisent la même prévision. Le panneau affiche le risque de révolte lorsqu’il existe, ou la chance de bonus à partir de 10 IDH pour un seigneur. La prévision détaillée affiche les pertes possibles ou les récompenses possibles selon le cas. Une modification de la taxe actualise les deux affichages.
- **Tirage mensuel.** À 10 IDH, un seigneur a 20 % de chances d’obtenir une récompense. Chaque point supplémentaire ajoute 5 points de pourcentage jusqu’au dernier palier du règlement, 45 % à partir de 15 IDH (p. 107). Le serveur choisit uniformément parmi les trois récompenses à la réussite du tirage. La prime de 30 or est versée à la perception suivante. Les 20 nouveaux habitants peuvent tous servir comme miliciens. Les 60 soldats gratuits restent disponibles dans l’Ost, et leur placement vérifie la capacité et la population disponible. Les résultats figurent dans le relevé.
- **Université.** Chaque exemplaire construit donne un sort avancé choisi au hasard parmi ceux que le joueur ignore, tant que le catalogue en contient. Les universités existantes donnent accès à l’apprentissage. Le tarif par défaut d’un apprentissage est de 10 or, 2 soies et 200 points magiques (p. 118). Un tarif configuré sur le sort peut le remplacer. Le grimoire conserve les sorts acquis lorsque l’université disparaît.
- **Coût de lancement.** La prévision et le débit utilisent le même calcul. Pour les sorts variables, le rendement de la description reflète le rabais et le coût de la quantité choisie inclut les arrondis réels. Les valeurs modifiées indiquent la base et les sources dans l’infobulle standard. Les validations ciblées se lancent avec `node scripts/validateGestionUI.cjs --magie` et `node scripts/validateHappinessUI.cjs`.
