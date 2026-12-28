# ChooseMe : source commune, variantes natives et releases

## État et responsabilité

Web et Android partagent déjà le frontend racine : Vite produit `dist`, Capacitor
utilise ce répertoire (`capacitor.config.ts`). Le projet indépendant
`Choose Me iOS/` produit son propre `dist` Vite, embarqué par Tauri/Xcode.
Les deux applications restent des builds installables signés, distribués par les stores.

Le manifeste `scripts/platform-sync.manifest.json` classe les **110 fichiers**
TS/TSX/CSS actuellement présents dans les six arbres source et les cinq fichiers
racine suivis : **58 identiques (shared)**, **39 variantes (overlays)** et
**13 exclusifs**. Le SHA-256 de chaque fichier partagé est son dernier état
commun validé. Le manifeste n'inclut ni archives, ni secrets, ni caches, ni
applications compilées, ni assets générés, ni dossiers natifs.

- **Shared** : racine Web/Android canonique. UI éditoriale Actualités et CSS,
  composants de navigation et studio communs, hooks son/viewport, moteur Web
  de musique, recorder, services/helpers identiques. Seuls les chemins
  précisément classés shared sont copiables.
- **Overlays** : modifications manuelles des deux côtés, jamais écrasées par le
  script. Authentification, permissions, admission Firestore, modération et
  quarantaine, partage natif, navigation, safe-area, gestion médias et studio
  ont des divergences préexistantes spécifiques. Leur justification figure
  fichier par fichier dans le manifeste.
- **Platform only** : Android/Capacitor ou iOS/Tauri, jamais copiés. Les plugins
  Java, Rust et Swift et les réglages de signature sont hors inventaire UI.
  Une différence iOS ne doit pas disparaître sous prétexte d'harmonisation.

## Routine locale

Depuis la racine, avec Node (version utilisée pour la recette : 22.24.0) :

```sh
node --check scripts/sync-platform-ui.mjs
node --test tests/platform-sync.test.mjs
node scripts/sync-platform-ui.mjs --check
```

Le check est strictement en lecture seule et retourne un code non nul pour
une dérive, un nouveau fichier non classé, un fichier supprimé, un lien
symbolique ou une classification périmée. Il retourne les hashes et les
statuts, non le contenu des fichiers. Une éventuelle dérive doit être revue,
pas ignorée.

Exemple après correction approuvée de deux composants réellement partagés :

```sh
git diff -- features/explorer/NewsEditorial.tsx features/explorer/news-editorial.css
node scripts/sync-platform-ui.mjs --apply --paths features/explorer/NewsEditorial.tsx features/explorer/news-editorial.css
node scripts/sync-platform-ui.mjs --check
git diff -- features/explorer/NewsEditorial.tsx features/explorer/news-editorial.css \
  'Choose Me iOS/features/explorer/NewsEditorial.tsx' \
  'Choose Me iOS/features/explorer/news-editorial.css' scripts/platform-sync.manifest.json
```

Appliquer exige une liste explicite, sans glob/option d'écrasement. Le script
prévalide tous les chemins sélectionnés, refuse toute collision iOS (sauf si
les deux versions modifiées sont déjà strictement identiques, où seule la
référence peut être mise à jour), ne crée ni ne supprime de fichier source,
vérifie la résolution physique, puis écrit de manière atomique par fichier.
Il détecte des modifications concurrentes avant remplacement et avant
validation finale. **Ne pas exécuter pendant une compilation, un autre
éditeur de la même source ou un autre sync.** Les écritures multi-fichiers ne
constituent pas une transaction globale; une interruption peut demander
une récupération. Une deuxième exécution sans modification est sans effet.
Un drift non sélectionné subsiste volontairement et continue de faire
échouer le contrôle.

Une nouvelle variante doit être classée et expliquée par une revue du
manifeste, non automatiquement ajoutée à la liste partagée. Lorsque Web et
iOS ont été volontairement fusionnés et rendus identiques, un responsable
peut déplacer un overlay vers shared avec un SHA-256 vérifié des deux.
Pour toute variante nécessitant des adaptations récurrentes, extraire à
terme une pure interface ou logique commune vers `packages/ui` ou
`packages/core`, puis utiliser de petits adaptateurs typés pour
l'authentification, média, permissions et politique plateforme. Migrer par
écran, avec tests de parité et validation du comportement propre à iOS.

## Sauvegarde et récupération

Avant toute écriture, le script enregistre le manifeste antérieur et le
contenu iOS antérieur des chemins sélectionnés dans un nouveau dossier
privé sous `~/.chooseme-private/platform-sync-backups/`. Les dossiers
doivent être 0700, les fichiers 0600, et la sauvegarde doit rester hors
du dépôt Git. Le chemin exact est retourné après réussite et dans une
erreur d'interruption après sauvegarde. Le fichier `recovery.json`
associe chaque chemin à son fichier de sauvegarde, son hash original,
son hash attendu après l'opération et la référence de départ.
`complete.json` indique que le manifeste a bien été remplacé et donne
son hash résultant.

En cas d'interruption :
1. Arrêter toute compilation/édition et exécuter le check, sans `--apply`.
2. Lire le journal de **cette** invocation et vérifier avec `shasum -a 256`
   les originaux sauvegardés et chaque chemin iOS actuel; ne pas afficher
   le contenu ni déposer cette sauvegarde en Git.
3. Si le hash actuel égalise le hash original, ne rien restaurer. Si le
   hash égalise strictement le hash attendu après synchronisation,
   restaurer uniquement le fichier iOS associé depuis son original
   sauvegardé, après revue locale. Si aucun des deux ne correspond,
   il y a un travail concurrent : fusion manuelle, pas d'écrasement.
4. Restaurer le manifeste antérieur uniquement après vérifier et revoir
   la référence actuelle (hash avant ou après consigné, aucune autre
   modification). Rejouer le check. Les changements Web d'origine
   restent intacts et sont attendus parmi les drifts éventuels.

Pas de restauration aveugle, de suppression automatique de sauvegardes ou
de copie depuis un archive extérieur. La sauvegarde ne contient que les
sources explicitement sélectionnées et le manifeste.

## Validation et livraisons depuis le même commit

**La synchronisation de source n'est pas une mise à jour à distance de
l'application installée.** Après validation de l'interface locale, faire
relire les overlays, vérifier les deux frontends, conserver `--check` vert,
puis committer le même jeu de fichiers. Capturer le SHA du commit approuvé ;
les opérations de release doivent partir de ce commit précisément, dans un
checkout contrôlé, en évitant les changements locaux non liés.

- Web : compiler Vite dans un répertoire distinct et valider sur le
  déploiement/preview Vercel existant. Promouvoir seulement le commit
  approuvé, avec la configuration de production existante.
- Android : depuis ce même commit, produire `dist`, synchroniser Capacitor,
  compiler et signer l'AAB avec l'identité et l'application ID historiques.
  VersionCode monotone, vérification manifest, signature/empreinte et test
  installation/mise à jour. Distribuer via le canal Google Play autorisé.
- iOS : depuis ce même commit et le frontend iOS vérifié, utiliser le
  build Tauri/Xcode existant sur le Mac, signature historique, même bundle
  ID, build number monotone, TestFlight et App Store Connect selon autorisation.
  Vérifier aussi les permissions, l'auth native et les obligations Apple.
- Conserver le manifeste de release : SHA Git, SHA des sources communes,
  version et build de chaque plateforme, empreinte publique des signatures,
  SHA de l'artefact, résultats des tests et état exact de publication.
  Ne jamais joindre clés de signature, profils, jetons, fichiers .env,
  données testeur ou artefacts privés au dépôt.
- Maintenir le backend compatible avec les versions précédentes réellement
  installées; pas d'activation automatique d'une opération nécessitant une
  nouvelle permission/contrat natif non encore validé.

Les stores livrent les mises à jour natives. **Pas de CodePush/OTA**, de
téléchargement arbitraire de JavaScript exécutable depuis un serveur,
ni de fourniture de nouvelles capacités Android/iOS sans leur version
signée et leur revue. Aucun nouveau serveur, abonnement ou runner acheté.

## Contrôle CI manuel uniquement

`.github/workflows/platform-sync-check.yml` a uniquement
`workflow_dispatch`, ni push, ni PR, ni cron; permissions lecture.
Il ne lance que la syntaxe Node, les tests isolés et la comparaison des
hashes, sans npm ci, credentials de production, déploiement ou build.
Lancer la recette locale reste la voie sans consommation Actions; le
workflow manuel, s'il est déclenché, utilise seulement le forfait existant.
Il devra être présent sur la branche par défaut pour être disponible dans
GitHub Actions. Les tests s'exécutent sans aucun accès réseau ou service
externe, après le simple checkout.

Une compilation front dans un checkout vierge sans configuration privée
n'a pas encore été validée spécifiquement pour ce lot. Les builds Vite
existants font référence à des variables d'environnement Firebase/Gemini.
Les étapes CI de compilation et le workflow de publication restent donc
**non activés** : valider d'abord les deux builds avec configuration de
test non privée, sans credentials réels. Ensuite ajouter, après revue,
des compilations temporaires sur déclenchement manuel; utiliser le Mac
actuel pour les archives signées et uploader seulement par les canaux
officiels. Ne jamais injecter les clés de signature/production dans les
tests de PR ni exécuter les jobs signés sur du code externe non approuvé.

## Recette de ce lot

15 tests Node isolés : état sain, drift, sauvegarde privée, idempotence,
collision, chemins invalides, overlays/exclusifs, fichiers nouveaux ou
absents, liens symboliques, manifeste incorrect, sauvegarde publique/refus
d'emplacement dépôt, prévalidation de plusieurs chemins et drift restant.
Le check réel a confirmé 58 fichiers partagés, 39 overlays, 13 exclusifs,
0 drift. Aucun `--apply` sur le projet réel, aucun build, aucune publication.
