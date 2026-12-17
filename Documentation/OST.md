# Ost et infrastructures défensives

## Recrutement

Dans Ost, le seigneur recrute avec ou sans caserne. Le coût unitaire défini dans `src/militaryRules.js` est de 1 or, 80 vivres et 1 armurerie. Un habitant libre devient occupé. La population totale reste identique. La limite de base est de 50 hommes d’armes. Le catalogue ajoute les effets de stockage (+50 par caserne selon le livre *Jeu Virtuel d’Asgaria*, 1026 – 1.0, p. 124).

`POST /api/seigneurie/recruit` reçoit `quantity` et `expected` (effectif avant action). Seul un administrateur actif peut préciser `seigneurie_id`. Le service relit l’inventaire et les effets sous transaction. Les soldats gratuits de l’IDH passent par les mêmes vérifications de place et d’emploi. Ils débitent la réserve au lieu des ressources.

Un soldat consommé retire un habitant. Les coûts de construction, recettes, sorts et envois commerciaux passent par `debitPopulation` sous le verrou du débit. L’avancement déduit directement les pertes dans le calcul de la population finale, y compris les révoltes et débordements. Une correction isolée dans Gestion exige l’effectif attendu. L’édition complète d’une fiche dans Administration reste une saisie explicite des deux totaux.

## Configuration des infrastructures

Dans Administration → Bâtiments → Infrastructures → Effets, ajouter **Brisable** et saisir le ratio de réparation entre 0 et 1. La valeur par défaut 0,5 correspond au demi-tarif du livre p. 123, § 34.6.1. Chaque coût de la fiche est multiplié par le ratio et arrondi au supérieur. Un ratio nul rend la réparation gratuite. Exemple de définition JSON : `{"type":"breakable","repair_ratio":0.5}`.

Dans Gestion, le nom porte la mention **(brisé)** et le nombre concerné si plusieurs exemplaires sont construits. La colonne Actions spéciales affiche **Réparer** et son prix. Le coût de construction reste inchangé.

- `{ "built": 3, "broken": 1 }` occupe trois places et fournit deux exemplaires fonctionnels. Les effets, prérequis, étiquettes, travailleurs et actions reposent sur `GameRules.operationalCount`. Les affectations excédentaires sont libérées lors du bris. Une réparation réactive un exemplaire sans redonner les utilisations déjà consommées ni les gains uniques de construction.
- `POST /api/infrastructure/break` exige un administrateur actif. Le futur moteur de guerre pourra appeler `breakCopy` dans sa propre transaction, puis enregistrer les possessions.
- `POST /api/infrastructure/destroy` démolit définitivement un exemplaire, en priorité un exemplaire brisé. Les révoltes détruisent les exemplaires fonctionnels sélectionnés. Ces destructions ne donnent aucun droit de réparation.
- `restrictions.transform = { "from": 12, "to": 13 }` référence deux autres fiches du même rôle. La fiche de passage ne peut pas être reconstructible. Le serveur vérifie ses prérequis, retire la source puis contrôle les prérequis et plafonds de la destination. Il ne débite que le coût du passage. Une destination déjà au maximum bloque l’opération entière.
- `POST /api/infrastructure` accepte `action` valant `build` par défaut, `transform` ou `repair`. Les deux dernières actions exigent une quantité de 1. Les identifiants de destination et les tarifs sont résolus côté serveur.

## Reprise des données

Au premier démarrage, la migration ajoute l’effet Brisable aux fiches seigneur Tour, Muraille, Château et Château-Fort si nécessaire. Elle reconnaît aussi les passages Château à Château-Fort. Les anciens passages simples deviennent un Château-Fort et perdent le Château. Les possessions ambiguës restent inchangées pour examen administratif. Les libellés personnalisés et fiches absentes exigent une configuration dans le catalogue. La recette instantanée des casernes est retirée, leur stockage est conservé.

## Vérification

Exécuter `npm test`. Pour les captures sur serveur et base temporaires, définir `VALIDATE_OST_UI=1`, puis exécuter `node --test test/gestionServer.test.js`. Les variables facultatives `PLAYWRIGHT_MODULE`, `UI_BROWSER_PATH` et `UI_SCREENSHOT_DIR` sélectionnent Playwright, le navigateur et la sortie (par défaut `output/ost`). Les scénarios utilisent les sessions joueur et administrateur à 390 et 1440 pixels.
