---
name: trello-asgaria
description: Use when asked to read, review, update, or comment on Asgaria cards or lists in Trello. Check the Asgaria rulebook first to resolve uncertainties, post sourced clarifications on the affected cards, and ask only what remains unresolved.
---

# Trello Asgaria

- Pour toute tâche Trello, y compris la lecture et la connexion, utiliser exclusivement le navigateur intégré de Codex (`iab`) en arrière-plan (`visible: false`). Ne jamais consulter ni manipuler les fenêtres, onglets ou sessions du navigateur personnel de l’utilisateur, même si Trello y est déjà ouvert.
- Réutiliser la session du compte dédié uniquement dans le navigateur intégré. Si une connexion manuelle est nécessaire, demander à l’utilisateur de la faire dans ce navigateur. Si celui-ci est indisponible, signaler le blocage sans basculer vers son navigateur personnel.
- Open the user-specified Trello board or card. The Asgaria board is https://trello.com/b/9aejU5I2/asgaria.
- Reuse the signed-in session for the dedicated Asgaria account, and verify the card exposes its comment editor before trying to publish. Public read access alone does not provide comment access.

## Connexion et accès persistants

- Sur ce poste, le chemin canonique est `C:\Users\LeoCaus\AppData\Local\Asgaria\credentials\trello\credential.dpapi`. Le bac à sable Codex peut rediriger `$env:LOCALAPPDATA` et `$env:TEMP` : ne pas conclure à une absence à partir de ces chemins redirigés. Vérifier le chemin canonique sous le compte Windows réel avec les permissions nécessaires. L’ancien fichier temporaire éventuel est `C:\Users\LeoCaus\AppData\Local\Temp\Asgaria-Trello\credential.dpapi`. Exécuter le script d’enregistrement dans un terminal Windows habituel, hors du bac à sable.

- Le fichier local permanent du compte dédié est `Join-Path $env:LOCALAPPDATA 'Asgaria\credentials\trello\credential.dpapi'`, hors du dépôt Git. Il contient les champs JSON `login` et `encrypted` ; le mot de passe est chiffré par Windows DPAPI pour le même compte Windows et la même machine.
- Si une connexion est nécessaire, vérifier ce chemin avant de demander les identifiants. Lire le JSON localement avec `Get-Content -Raw -LiteralPath (Join-Path $env:LOCALAPPDATA 'Asgaria\credentials\trello\credential.dpapi') | ConvertFrom-Json`, puis convertir `encrypted` avec `ConvertTo-SecureString`. Ne jamais afficher le mot de passe déchiffré, l’écrire dans un fichier ou le copier dans le presse-papiers. L’utiliser uniquement dans le formulaire officiel Trello/Atlassian, via un mécanisme de saisie privée disponible ; sinon laisser l’utilisateur effectuer la connexion.
- Si le fichier permanent manque, vérifier l’ancien emplacement `Join-Path $env:TEMP 'Asgaria-Trello\credential.dpapi'`. S’il existe, valider son schéma et son déchiffrement sans afficher les valeurs, puis copier le fichier chiffré vers le chemin permanent. Ne jamais prétendre disposer des accès si les deux fichiers sont absents ou inutilisables.
- Pour enregistrer ou remplacer les accès, l’utilisateur exécute depuis la racine du dépôt : `powershell -NoProfile -File .\.agents\skills\trello-asgaria\scripts\Set-TrelloCredential.ps1`. Le script demande l’identifiant et le mot de passe avec saisie masquée et conserve uniquement la version chiffrée du mot de passe. Ne pas demander le mot de passe dans le chat ou en argument de commande.
- Le stockage local ne garantit pas une session Trello connectée et n’est pas disponible automatiquement sur une autre machine ou dans une tâche cloud. Vérifier la session effective et les droits sur le tableau avant toute modification.

## Commentaires de mise en œuvre

- Pour chaque carte prise en charge, vérifier avant le passage en revue si la solution nécessite une explication. Si la direction était ouverte, si un arbitrage a été nécessaire ou si un réglage ou un comportement mérite d’être précisé, publier systématiquement un commentaire en français sur la carte concernée. Cette consigne permanente autorise ces commentaires sans nouvelle demande, sauf instruction contraire de l’utilisateur. Une simple consultation du tableau ne déclenche pas de publication.
- Expliquer le choix retenu et ses conséquences pour le joueur. Pour un réglage, reprendre les libellés exacts de l’interface, le chemin dans l’administration, les champs, les valeurs utiles et leur unité. Distinguer notamment les effets des prérequis. Donner un exemple de vérification et le résultat attendu. Citer la règle ou la documentation pertinente selon la procédure ci-dessous.
- Relire les commentaires existants et compléter uniquement les informations manquantes ou devenues inexactes, y compris si la solution change après le passage en revue. Vérifier la publication sur la bonne carte. Si elle échoue, signaler le blocage. Ne pas ajouter de commentaire de pure forme.

## Passage en revue administrative

- Lorsqu’une carte « En cours » est prise en charge, terminer le travail demandé, effectuer sa propre revue et exécuter les vérifications applicables. Corriger les problèmes relevés avant de considérer le travail comme prêt.
- Une fois le travail terminé et jugé prêt après cette revue et ces vérifications, déplacer la carte de « En cours » vers « En Review » sur le même tableau pour permettre à l’administration d’effectuer la vérification finale. Cette transition fait partie de la prise en charge de la carte et ne nécessite pas de confirmation supplémentaire.
- Vérifier que la carte se trouve bien dans « En Review » avant de signaler le déplacement comme effectué. Si le travail reste incomplet, si les vérifications échouent ou si un blocage subsiste, conserver la carte « En cours » et signaler ce qui reste à résoudre. La validation finale appartient à l’administration.

## Resolve uncertainties before posting

1. Read the card description, attachments, and existing discussion. For every rule uncertainty, consult the Asgaria rulebook first. Use the edition named in the card or confirmed for the project. The repository's `Documentation/ETUDE_CAS_JEU_VIRTUEL_1026.md` identifies *Jeu Virtuel d’Asgaria, version 1026 - 1.0* and maps subjects to printed PDF pages. Use it to locate the original passages and check the rulebook itself before treating a rule as confirmed.
2. If the rulebook leaves a gap, check the relevant project documentation and code, and any decisions already recorded on the card. Distinguish the written rule, an explicit change agreed for the platform, and current implementation. If sources conflict and no recorded decision resolves it, explain the conflict and ask which rule applies.
3. Apply the standing instruction in « Commentaires de mise en œuvre » for implementation work. For other tasks, post clarifications only when authorized. Cite the book edition and printed page or section, or the source that resolved the issue. Avoid duplicate answers and questions.
4. Ask only the specific questions that remain after those checks. If the rulebook could not be accessed, say so rather than claiming it is silent. Verify each new comment on the intended card before reporting it as posted.


