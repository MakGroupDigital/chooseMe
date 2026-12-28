# Choose Me iOS — Tauri 2 / version 1.0.1
Projet iOS indépendant de la version Android Capacitor. Frontend React/Vite repris du commit c19651f5 (production Web). Le SDK Firebase vise le projet Choose Me existant ; aucun nouveau backend ni identifiant de signature n'est créé. Réseau : HTTPS uniquement. Le paquet ne doit embarquer aucun secret serveur.
## Prérequis
- Xcode 26.3 (actuellement dans ~/Downloads/Xcode.app ; SDK iOS détecté), Node 22, Rust, Tauri CLI 2.13.1.
- Sur ce Mac, définir `export DEVELOPER_DIR="$HOME/Downloads/Xcode.app/Contents/Developer"` sans changer le Xcode par défaut.
- `rustup target add aarch64-apple-ios x86_64-apple-ios aarch64-apple-ios-sim`
- `npm install` puis `npm run build`, `npm run ios:init`, `npm run ios:dev`.
- Pour la distribution, choisir une équipe Apple Developer et confirmer que le bundle historique iOS com.mycompany.chooseme est disponible dans son compte ; `npm run ios:build` après les tests et la signature.
## Contrôles et raccordements nécessaires
- L'interface, le fil, la navigation, les profils et les modules proviennent du frontend réel. La compilation web réussie ne prouve pas la connexion en conditions iPhone.
- Authentification email/mot de passe à vérifier sur simulateur et téléphone ; Google natif doit être raccordé à Google Sign-In iOS et au client OAuth Firebase iOS (pas de popup Google dans WKWebView). Prévoir Sign in with Apple selon les règles applicables et le parcours de connexion.
- Le téléchargement des médias existants utilise les URL de production. L'envoi signé nécessite une intégration iOS du serveur média (origine iOS non admise dans le CORS actuel ou transport natif strictement limité). L'application refuse les appels non validés plutôt que de contourner les protections existantes.
- Tester caméra, micro, sélection de fichiers, partage natif, notifications/APNs, liens universels, marges écran/notch, retour d'arrière-plan, lecture vidéo, réseau faible, et suppression de compte. Ne pas ouvrir les opérations financières non validées.
- Aucun IPA signé ni publication TestFlight/App Store n'est acquis avant validation du certificat, de l'équipe, des autorisations et des appareils.
## Références
- https://v2.tauri.app/start/prerequisites/
- https://v2.tauri.app/distribute/sign/ios/
- https://v2.tauri.app/distribute/app-store/

## Résultat de la préparation du 27 décembre 2026
- Tauri CLI 2.13.1, Xcode 26.3, cibles Rust iOS et simulateur Intel installées.
- Dépendances verrouillées dans package-lock.json et src-tauri/Cargo.lock.
- Projet Xcode : src-tauri/gen/apple/chooseme.xcodeproj ; généré avec XcodeGen 2.49.1 officiel (SHA-256 vérifié). Les modèles Tauri 2.13.1 sont sous MIT/Apache-2.0. L'initialisation automatique demandait Homebrew et libimobiledevice, inutiles pour cette première validation simulateur ; le projet a été généré avec le modèle XcodeGen adapté.
- Build simulateur Xcode réussi deux fois ; premier lancement a montré un blocage d'initialisation Firebase, corrigé en initialisant l'authentification sans le résolveur OAuth web dans WKWebView.
- La version autonome utilise les fichiers compilés `dist` embarqués via la fonctionnalité tauri/custom-protocol. Elle a été installée et lancée sur le simulateur iPhone 17 (iOS 26.3), et l'onboarding réel s'affiche avec les marges d'écran corrigées et les boutons visibles. Aucun compte réel n'a été utilisé pour cette validation.
- Livrable autonome : `Livrables/Simulateur/Autonome/Choose Me.app` (x86_64, simulateur uniquement) ; preuve : `ChooseMe.png` dans le même dossier. Le build initial localhost est conservé séparément à titre technique. Le serveur local n'est pas requis pour la version autonome.
- Le build sur iPhone matériel et l'IPA/TestFlight restent à valider : compte Apple Developer, équipe, identifiant et profil iOS à confirmer. Ne pas présenter l'app simulateur comme une IPA prête à publier.


## Raccordement et test physique — 27 décembre 2026 à 23 h 46 (Kinshasa)
- Le bundle iOS historique de Firebase est **com.mycompany.chooseme**, app active ; Android conserve com.chooseme.app. Aucun changement Firebase ou serveur en production.
- Version 1.0.1, code 2, ARM64 ; compilation front puis Rust/Tauri et Xcode réussies. App installée et lancée sur l'iPhone 13 autorisé (iOS 27.2.1). Le contrôle appareil confirme Choose Me 1.0.1 / 2.
- Signature Apple Development équipe Adam Kapuku XB9DHUFH6L, strictement pour le test physique validé par Charmant. Profil de développement vérifié, appareil présent et expiration 27/12/2027. Aucune distribution ou publication App Store/TestFlight.
- Livrable : `Livrables/iPhone-Test/ChooseMe-iOS-1.0.1-dev-iPhone13.ipa` ; intégrité : `SHA256-IPA.txt`. Archive de développement signée pour les appareils du profil, pas un IPA App Store public ni un fichier universel.
- Connexion Google native : app Firebase historique et fournisseur Google activés ; requête OAuth native acceptée (302). Plugin AuthServices, PKCE S256, état et nonce, 19/19 contrôles et Swift typecheck réussis. Connexion par compte réel à tester sur le téléphone. Apple Sign-In implémenté en code, NON activé (fournisseur Firebase absent, entitlement et révocation à configurer pour publication).
- Médias : transport HTTPS natif limité au POST existant /api/cloudinary/sign-upload, Firebase bearer validé par le serveur, contrôles UID/type/folder/signature/timestamp, refus de redirection et d'usurpation, réponses bornées. 26 assertions et TypeScript ciblé OK. Aucun upload réel effectué.
- Fonctions iOS : partage natif limité aux liens publics, compatibilité MOV/MP4/HEIC et enregistrement audio/vidéo AAC/MP4, arrêt des pistes lors de l'annulation et du changement d'écran, marges notch. 14 assertions et syntaxe de 12 fichiers, validation clang SDK ARM64/simulateur. Tests sur appareil et compte réel nécessaires.
- Suppression du compte : création d'une demande de support propriétaire, lecture du statut et traitement idempotent ; pas de suppression annoncée à tort. Le support doit assurer la suppression effective des données et la future révocation Apple.
- Notifications : push APNs non validé ni activé dans le profil de développement actuel ; notifications applicatives existantes conservées. Pronostics nouveaux et retraits déjà fermés côté service sur Web/Android restent fermés ; aucune transaction exécutée.
- À finaliser avant App Store : compte Apple Developer de l'organisation réellement habilitée, Apple Sign-In/fournisseur Firebase/capabilité/révocation ou alternative conforme, preuves fonctionnelles en vrai compte, APNs si retenu, processus suppression et modération, fiche confidentialité, droits de contenu et conformité des fonctions financières. Voir https://developer.apple.com/app-store/review/guidelines/ et https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/.
