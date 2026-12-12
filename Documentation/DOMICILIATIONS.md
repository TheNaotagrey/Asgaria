# Domiciliations

## Règles et décisions

Références : *Jeu Virtuel d’Asgaria 1026–1.0*, p. 19, 71, 120–121, 135 et 162–163 ; carte Trello « Domiciliation + Bâtiment qui boost les Doms », commentaires des 10 et 11 décembre 2026.

| Rôle | Base par carte | Bonus culturel des rangs 1 / 2 / 3 | Traitement |
| --- | ---: | --- | --- |
| Seigneur | 10 habitants | +3 / +2 / +1 | Toutes les cartes du stock au début de la prochaine mise à jour |
| Évêque | 5 moines | +2 / +1 / +0 | Même consommation automatique |
| Pirate | 10 pirates | Aucun | Même consommation automatique |
| Mercenaire | 4 miliciens | Aucun | Conversion volontaire, cartes conservées entre périodes |

Le bonus culturel correspond à la culture de la population de la baronnie. Les trois rangs ne se cumulent pas. Les listes d’effets par rang et rôle sont éditables dans Admin → Cultures avec le même éditeur que les constructions. Les valeurs initiales comprennent aussi la production de 1 prestige pour les trois premiers rangs des seigneurs et évêques (p. 71). Les autres rôles ont des listes initialement vides, également configurables. Le tableau présente un rang par ligne et une colonne d’effets par type de joueur. Il occupe toute la largeur disponible et reste défilable horizontalement sur mobile. La sauvegarde d’une ligne est atomique pour les quatre colonnes.

Le classement et ses pondérations proviennent de la fonction extraite de `viewer.js`, désormais dans `src/cultureRanking.js`. La carte et le serveur appellent **la même fonction**, avec un ViewModel canonique. Une baronnie apporte un point ; les propriétaires distincts de terres non vacantes apportent la pondération de leur plus haut titre. Le départage existant par nom français est conservé.

Un seul effet générique `domiciliation_bonus` utilise un entier positif ou nul. Il augmente le rendement de la carte, y compris en miliciens pour le mercenaire. Il peut provenir des constructions, des propriétés de baronnie ou du classement culturel ; le calcul de domiciliation ne distingue pas ces origines. Les bâtiments doivent être actifs ; les infrastructures doivent être construites, et appartenir au rôle du personnage. La migration ajoute une seule fois les effets manquants aux fiches existantes reconnues : Système de Caniveaux +2, Bain Public +3, Bordel +2, Orphelinat +1 et Recruteur +1 milicien. Elle ne crée pas de fiches absentes et conserve les effets déjà configurés. Tous les bonus s’additionnent à la base, sans plafond de rendement, y compris au-delà de 20 habitants par carte. Les 20 habitants correspondent au maximum naturel des bonus seigneuriaux décrits dans le livre (10 de base, +3 culture, +2 Caniveaux, +3 Bain public, +2 Bordel), sans règle explicite écrêtant les bonus supplémentaires. Les valeurs configurées peuvent donc dépasser ce total.

Les décisions Trello suppriment le refus des cartes et imposent l’alimentation des nouveaux habitants dès leur arrivée. La projection économique et le relevé utilisent donc la population après conversion. Le pic intermédiaire à 120 habitants révoque définitivement la protection débutante, même si une famine ramène la population sous ce seuil pendant la même mise à jour.

Gestion intègre le stock de cartes, le rendement total par carte et le gain de population dans le panneau flottant de mise à jour. L’infobulle détaille la base et chaque bonus ; leur somme correspond au rendement affiché, sans écrêtage. La prévision affiche la population résultante et sa variation nette après les arrivées automatiques et la famine éventuelle ; vivres et taxes utilisent la population après arrivée. Le stock se corrige directement dans ce panneau en mode administrateur. Le recrutement volontaire des mercenaires se trouve dans l’onglet Ost ; leur gain automatique à la mise à jour reste nul.

## Catalogue et éditeur partagés

`src/effectCatalog.js` définit les types, leurs libellés, champs, contextes et contraintes. Le même module valide les données côté navigateur et les écritures côté serveur : propriétés de baronnie, bâtiments, infrastructures, spécialistes, classements culturels et sorts. `effectEditor.js` fournit l’unique éditeur utilisé par Admin et Gestion, y compris les sous-formulaires de recettes et de travailleurs variables. Les pages injectent uniquement leurs listes de référence et l’éditeur des coûts.

Le bonus `domiciliation_bonus` est disponible dans toutes les sources passives, y compris les spécialistes et Gestion → Propriétés → Autres bonus. Une valeur fractionnaire, négative ou trop élevée est refusée, de même qu’un type inconnu, une ressource inconnue ou un effet incompatible avec la source. Les sorts immédiats ne créent pas de bonus passif persistant. Les erreurs restent affichées dans l’éditeur ; une saisie corrigée les efface et une sauvegarde refusée ne ferme pas la fenêtre de Gestion.

## Stockage et transactions

- `inventaire.domiciliations` : entier sûr, non négatif, initialisé à zéro. Des contraintes et déclencheurs empêchent les stocks fractionnaires, négatifs ou trop élevés.
- `players.miliciens` : compteur des miliciens recrutés volontairement, inclus dans la population totale du mercenaire. Il ne constitue pas une ressource échangeable.
- `culture_rank_effects` : listes JSON d’effets des douze couples rôle/rang.
  Les modifications sont réservées à l’administrateur actif, avec contrôle de toutes les listes attendues du rang et journal administratif strict.
- `services/playerEffectService.js` résout les sources contextuelles une seule fois par contexte d’action et les fournit aux calculateurs existants : production, stockage, IDH, magie, emploi et transports/HV. Les effets nécessitant une construction ou une action (production immédiate, affectation de travailleurs) restent configurés sur celle-ci ; ils sont refusés pour un classement.
- `src/effectSources.js` centralise la collecte des constructions actives/construites et le total d’un type d’effet. `domiciliationRules` utilise le même type pour toutes les sources, avec le détail de chaque contribution.
- `domiciliation_migrations` : marqueur de migration des effets existants, pour ne pas rétablir un effet qu’un administrateur aurait ensuite retiré.

L’avancement relit le stock, le classement et les constructions sous `BEGIN IMMEDIATE`. Il consomme le stock initial et ajoute la population avant la production, la consommation et les conséquences économiques ; un événement et le détail `delta.domiciliation` figurent dans le relevé. Toute erreur annule aussi le débit et la révocation de protection. Les livraisons créditées en fin d’avancement entrent dans le stock de la période suivante.

Le recrutement mercenaire débite les cartes et crédite les miliciens et la population dans la même transaction. Il exige une période et un stock attendus afin de refuser une deuxième soumission concurrente devenue périmée. Le débit et le recrutement sont inscrits dans `transactions`.

## Routes privées

Les routes sous `/api/seigneurie/domiciliations` exigent une connexion. `seigneurie_id` sélectionne un personnage uniquement pour un administrateur actif ; autrement, le serveur résout le propriétaire depuis la session.

| Méthode et route | Corps / résultat |
| --- | --- |
| `PUT /` | Admin actif : `{ seigneurie_id, amount, expected }`, remplacement du stock avec contrôle de concurrence et journal strict |
| `POST /convert` | Mercenaire : `{ amount, expected, expected_update: { year, number }, seigneurie_id? }`, réponse `{ consumed, miliciens }` |


`GET /api/my_seigneurie` expose `domiciliation` : stock, base, bonus total, contributions par source, rendement, gain total et indicateur de consommation automatique. `playerEffectProperties` contient les effets contextuels résolus pour les prévisions ; `baronyProps.effects` conserve uniquement les effets originaux de la baronnie, afin de ne pas réenregistrer les effets culturels lors d’une édition administrative. Le mercenaire reçoit aussi son compteur de miliciens. Les erreurs de concurrence renvoient 409, les restrictions de rôle 403, les quantités ou ressources invalides 400.

Seuls les mercenaires peuvent envoyer ou vendre des domiciliations, ou payer un achat HV avec cette ressource. Tous les rôles peuvent recevoir des cartes, notamment en achetant un lot ou en vendant contre un prix en domiciliations. Ces contrôles sont exécutés sous le verrou des débits commerciaux. Les frais et pertes HV existants, avec leurs arrondis entiers, s’appliquent normalement aux cartes. L’API publique reste inchangée et en lecture seule ; les stocks et bonus configurés sont privés.

La route administrative `/api/admin/effects/culture_ranks` offre `GET` et `PUT`. `GET` renvoie trois lignes `{ rank, effects: { seigneur, eveque, pirate, mercenaire } }` ; chaque valeur est une liste JSON d’effets. `PUT` reçoit `{ rank, effects, expected }`, avec les quatre types et leurs listes précédemment lues dans `expected`. Toutes les colonnes sont validées puis enregistrées sous une même transaction. Une concurrence ou un échec de journal annule la ligne entière. Les éditeurs exposent les types applicables sans construction : production, stockage, IDH, bonus de domiciliation, déblocage de page, modificateurs de magie et quotas/HV. Les règles métier existantes continuent de valider les actions sous transaction.

## Validation

- `npm test` : migration, rôles, constructions inactives, classement, bonus configurables, famine, protection, concurrence, annulation transactionnelle, édition administrative et commerce/HV.
- `scripts/validateDomiciliationUI.cjs` : vraies pages et vrais services avec SQLite temporaire, quatre rôles en joueur/admin à 1440 et 390 px ; édition et persistance des stocks, recrutement, disponibilité HV, tableau culturel et éditeurs d’effets.
- Captures : `output/domiciliations-ui/`. Utiliser `PLAYWRIGHT_MODULE` et `UI_BROWSER_PATH` si Playwright ou le navigateur ne sont pas installés dans les emplacements par défaut.
