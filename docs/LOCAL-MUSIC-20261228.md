# Studio ChooseMe — montage audio local (candidat)

## Périmètre et sécurité
- Uniquement les fichiers audio/vidéo que l'utilisateur sélectionne et a le droit d'utiliser. Pas de catalogue tiers, téléchargement distant, API musicale, enregistrement du système ni upload automatique.
- La préparation livre une piste audio locale (PCM WAV dans Chrome), sa durée réelle et une URL `blob:` à révoquer. Références et paramètres en mémoire, aucune clé ou donnée de compte, pas de persistance d'une chanson dans un cache global.
- `prepareLocalMusic`, `previewLocalMusic`, `mixLocalMusic` dans `services/localMusicService.ts`. Trim et gain validés : secondes positives, segment contenu dans la piste, gains de 0 à 1. Aucun fichier original envoyé par le moteur; le résultat mixé seul doit emprunter la route existante de publication/modération après accord de l'utilisateur.
- Sélection et préécoute à l'initiative de l'utilisateur; arrêt explicite, signal AbortSignal, arrêt en arrière-plan, nettoyage URL/élément/service. Le casque est recommandé pendant l'enregistrement pour éviter que le micro réenregistre le son des haut-parleurs. Le moteur ne prétend pas séparer une musique acoustiquement déjà présente dans le micro.
- Limites locales Web: 100 Mo par fichier, 5 min audio, 3 min vidéo, mono/stéréo décodables. Les formats/types non supportés, flux illisibles et annulations renvoient une erreur et ne doivent jamais publier la source sans montage.

## Web
- `OfflineAudioContext.decodeAudioData` décode la véritable piste du conteneur audio ou vidéo sélectionné. Vérifie durée média avant décodage, métadonnées WebM indéterminées traitées par seek, convertit en WAV PCM.
- `HTMLMediaElement` préécoute uniquement le segment choisi. Le gain de l'élément et la progression arrêtent sur la fin du trim. L'UI contrôle les actions/annulations et l'état de lecture; pas de loop implicite.
- Le montage utilise la piste vidéo de `captureStream`, les gains Web Audio séparés, une source audio du segment, un limiteur puis une piste audio mixée et `MediaRecorder`. Le résultat contient réellement une piste vidéo et une piste audio combinée. Le document doit rester visible; la durée de traitement est proche de celle de lecture. Re-encodage vidéo, pas un remux bit-identique; résolution conservée lors du test, pas de garantie 4K sur matériel lent ni compatibilité tous navigateurs. Android : le bridge natif traite les vidéos MP4 compatibles ; les WebM issus de la caméra WebView utilisent le moteur navigateur réel si `captureStream` est supporté. Anciennes versions sans bridge peuvent également utiliser le navigateur. Aucun retry de secours après un échec natif. Vérification iOS séparée par son moteur dédié. Ne pas publier silencieusement en cas de refus autoplay, CPU/mémoire ou codec non supporté.

## Recette de moteur web
Commande `node tests/localMusicBrowserFixture.mjs` (Chrome macOS headless isolé, port loopback, deux signaux sinusoïdaux non musicaux synthétiques, aucun contenu privé/compte/réseau externe). Cette recette injecte uniquement un stub d'adaptateur natif non utilisable pour forcer le moteur navigateur; toute l'extraction/encodage et analyse spectrale exécutée réellement par Chrome.

16/16 vérifications : disponibilité, PCM réel, préécoute au véritable offset/volume et arrêt au trim, rejet d'un trim invalide et MIME invalide, vidéo synthétique 320×180 et signal 440 Hz, extraction réelle depuis WebM, définition et durée de vidéo conservées, présence des deux fréquences 440/880 Hz durant le montage, disparition de 880 Hz après trim (440 conservé), vérification volume original zéro, annulation avant et pendant l'encodage (aucun résultat partiel).

Mesures: durée vidéo source 2,364 s, sortie 2,4 s; amplitudes spectrales 440/880 Hz 0,1603/0,2339 pendant segment, 0,1604/0,0000053 après. Ceci est une preuve du moteur sur Chrome, pas encore validation physique des codecs/toutes plateformes ni un upload réel. Le test autorise l'autoplay du navigateur de test; en app finale, le moteur demande de jouer uniquement depuis les gestes UI.

Aucun build natif, déploiement, configuration serveur, écriture de compte ou upload effectué par ce lot.

## Safari / WebKit : correction vérifiée

`services/localMusicBrowser.ts` est maintenant partagé byte pour byte avec `Choose Me iOS/services/localMusicBrowser.ts`, la façade iOS délègue au moteur navigateur uniquement lorsqu'elle est exécutée hors conteneur Tauri. L'app iOS Tauri conserve le moteur AVFoundation et ne retente pas un export échoué dans le navigateur. La façade Web/Android conserve sa distinction de plateforme.

WebKit officiel décrit l'enregistrement de pistes issues de Canvas et WebAudio via MediaRecorder : https://webkit.org/blog/11353/mediarecorder-api/ . Le fallback ne prétend jamais que `HTMLVideoElement.captureStream` est disponible : il dessine les images source dans le Canvas à leur résolution puis enregistre son vrai flux, avec préférence MP4/H.264/AAC lorsqu'annoncée par le navigateur et arrêt si images indisponibles. Pas de fichier vide, pas de vidéo originale renvoyée à la place du mix. L'original sonore est véritablement décodé et programmé par AudioBufferSource (WebKit pouvait produire du silence via MediaElementSource, détecté avant correction). Si le navigateur ne sait pas décoder la piste originale nécessaire, il refuse au lieu de la perdre. La préécoute utilise désormais un GainNode, car le volume HTML de l'élément peut être ignoré sous iOS Safari. L'ouverture du contexte et du décodeur est initiée immédiatement sur un geste, puis vidéo rembobinée avant enregistrement. Le navigateur reste libre de refuser; l'UI doit préparer le fichier audio avant le clic mix/export et permettre un nouveau geste pour toute nouvelle opération.

Recette réelle (avec vérification pixel rouge au début, bleu à la fin, preuve que vidéo n'est ni noire ni figée) :
- `node tests/localMusicBrowserFixture.mjs` : Chrome direct.
- `node tests/localMusicBrowserFixture.mjs --canvas` : Chrome avec capture HTML vidéo rendue indisponible, vrai fallback Canvas.
- `node tests/localMusicBrowserFixture.mjs --webkit` : WebKit macOS headless installé, `HTMLVideoElement.captureStream` réellement absent; aucune exception d'autoplay, chaque action est lancée par clic Playwright. Cache WebKit 2388 plus récent que driver local : seule la commande d'émulation de credentials HTTP vide est omise en mémoire dans cette recette anonyme locale, sans modification de l'installation ni compte.
- WebKit 17/17, source 2,179 s, sortie 2,26 s, dimensions 320×180 et pixels source vérifiés; amplitude 440 Hz 0,1622 et 880 Hz 0,2344 pendant le trim, puis 440 Hz 0,1624 et 880 Hz 0,00006 après. Volume original 0 et annulation en cours vérifiés. La validation sur Safari d'un vrai iPhone reste nécessaire, notamment mémoire, codecs, performances 4K et politiques d'interruption du système.

### Validation finale WebKit MP4 et garde de synchronisation

Un test supplémentaire `node tests/localMusicBrowserFixture.mjs --webkit --mp4` a détecté une différence de durée de plus de 0,5 s lorsque le lecteur MP4 WebKit utilisait sa propre horloge audio en concurrence avec la piste AudioBuffer. La correction rend muet uniquement le lecteur visuel utilisé dans le fallback Canvas, et conserve le vrai audio original décodé et mixé séparément. Démarrage encodeur/buffers synchronisé sur l'événement `playing`. Les encodeurs MP4 finalisent un seul conteneur sans timeslice; un encodeur WebM pris en charge peut être choisi pour une source MP4. Contrôles fail-closed : dérive horloge audio/vidéo >350 ms sur 2 mesures successives, métadonnées sortie illisibles, définition différente, ou durée sortie décalée de plus de 0,12–0,35 s selon durée de source => rejet, aucun upload automatique.

**Recette finale 68/68**, 17 assertions pour chaque mode :
- Chrome capture directe : source 2,357399 s → sortie 2,366 s.
- Chrome Canvas forcé : source 2,3581 s → sortie 2,409833 s.
- WebKit WebM : source 2,188 s → sortie 2,174667 s.
- WebKit MP4 : source 2,153333 s → sortie 2,225 s (+72 ms); 440/880 Hz 0,1625/0,2347 pendant trim, puis 440 Hz 0,15835 et 880 Hz 0,000071. Pixels source, dimension, durée, gain et annulations vérifiés.

Ces quatre recettes emploient les vraies opérations d'encodage/décodage des moteurs, des signaux non musicaux et une vidéo synthétique colorée. Pas d'affirmation de validation physique du téléphone, pas de source distante ni média privé. Deux projets TypeScript larges : diagnostics globaux présents (root 440, iOS 415 à la vérification précédente), **0 diagnostic portant `localMusic` ou `permissionService`**. Les fronts devront être compilés après convergence de la totalité des sources.

### Gain original audible en aperçu WebKit

`prepareOriginalAudioPreview(blob, video, signal?)` fournit `{hasAudio,play(volume),setVolume(volume),pause,dispose}` et est accessible depuis les deux façades. Préparer avant le clic (décodage audio local), lancer `play()` directement sur un geste; cette méthode possède le `video.play()` et la mise en sourdine de l'élément, tandis que le vrai AudioBufferSource passe au GainNode. Listener `seeking/seeked/ratechange/waiting/playing/pause/ended/timeupdate` remet en phase l'audio à la source, arrêt arrière-plan, fin et cleanup. Le mix final reste indépendant de ce moniteur. Une absence certaine de piste ne produit pas de faux son; un codec non décodable ne promet pas d'aperçu, le contrôle final reste dans le mix.

Recette supplémentaire WebKit MP4 **24/24** : 17 contrôles montage + 7 contrôles du moniteur original (signal PCM original 440 Hz, gain 30% puis 75%, seek resynchronisé, lecture 1,25×, pause, restauration mute après cleanup). Durée source 2,153333 s et mix 2,313 s (+160 ms, dans tolérance), les deux signaux réels validés. Cette recette ne démontre pas le matériel iPhone, seulement WebKit headless; le branchement UI et la validation téléphone restent distincts. Les autres trois recettes étaient 17/17 chacune avant ajout de ce moniteur (aucune modification du mix suite à l'ajout).

### Recette finale du moniteur et compilation des deux fronts

WebKit MP4 : 26/26 au retest complémentaire, les 24 vérifications précédentes ainsi que 2 contrôles d'une vraie vidéo sans aucune piste audio (pas de son fabriqué, lecture locale possible). Source 2,238667 s → sortie 2,276 s, gains et fréquence du mix vérifiés. Helper n'accepte que le Blob local et un `<video>` sur URL `blob:` sans `srcObject`; ne considère pas une erreur de décodage comme preuve d'absence de piste. TSC ciblé Web/iOS : exit0.

Après validation de convergence des agents UI/capture : compilation Vite des deux fronts dans sorties temporaires privées indépendantes (aucun `dist` précédent écrasé). Web : exit0, 1938 modules, 32,26 s. iOS : exit0, 1951 modules, 13,93 s. Pour les deux : index HTML et 2 références d'assets effectivement présentes, taille sortie 36 Mio par front. Avertissements : chunks >500 kB après minification dans les deux ; iOS module Tauri core importé à la fois dynamiquement et statiquement, conservé par Rollup dans le même chunk. Pas d'erreur de compilation Vite. Les sorties de vérification ont été nettoyées; aucun build natif, commit, déploiement ou upload. Ces résultats ne remplacent pas une recette caméra/micro physique sur iPhone.
