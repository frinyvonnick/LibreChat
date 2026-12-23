# UPSTREAM — ce que le fork Snotra ajoute à LibreChat

Ce fichier est la seule liste des ajouts de la branche `snotra` du fork
`frinyvonnick/LibreChat`. Il dit d'où la branche part, quels commits elle ajoute, et ce que
chaque ajout change, vu de l'extérieur, avec le test qui le prouve. La raison de chaque
changement est dans son message de commit ; ce fichier ne la répète pas.

Un contrôle le tient à jour : [`scripts/snotra-upstream.mts`](scripts/snotra-upstream.mts),
lancé avec ses tests par le `pre-push` ([`.husky/pre-push`](.husky/pre-push)) sur chaque commit
poussé sur une branche du fork. Il lit ce fichier dans le commit poussé et refuse :

- un fichier absent, ou sans « Version d'origine » ou « Commit de base » ;
- un commit de base qui n'est pas le commit du tag de « Version d'origine », ou qui n'est pas un ancêtre du commit poussé ;
- une branche qui n'ajoute aucun commit ;
- un commit ajouté absent de la liste ou de toute ligne « Commit : » de la QA ;
- un hash de la liste ou de la QA qui n'est pas un commit ajouté ;
- un push vers `snotra` qui ne contient pas `3b8d2600d` (une branche refaite par rebase) ;
- un commit du fork poussé vers `main`.

À la main : `node scripts/snotra-upstream.mts` contrôle `HEAD`.

## 1. D'où on est parti

- Dépôt d'origine : [danny-avila/LibreChat](https://github.com/danny-avila/LibreChat).
- Version d'origine : `v0.8.9`.
- Commit de base : `d4e85d2205c78413ee27d631d7e3b7313556f21d`

Le commit de base est celui du tag `v0.8.9` (« 🚀 v0.8.9 (#18236) », 17/11/2026). Relevé le
15/12/2026 : `git merge-base snotra origin/main` sur un clone du fork, dont la branche `main`
suit celle d'origine, rend ce commit, égal à `git rev-parse v0.8.9^{commit}`.

L'image Docker tirée de cette branche, et son étiquette `<version>-snotra-<sha>`, sont
décrites en tête de [`.github/workflows/snotra-image.yml`](.github/workflows/snotra-image.yml).

### Remonter vers une nouvelle version d'origine

1. Récupérer le tag : `git fetch https://github.com/danny-avila/LibreChat.git tag vX.Y.Z`.
2. Sur une branche de travail partie de `snotra` : `git merge vX.Y.Z`. Une fusion, pas un
   rebase : les commits ajoutés gardent leur hash, et la liste comme la QA restent justes.
3. Dans cette fusion, résoudre les conflits et rien d'autre. Le contrôle ne lit pas les
   fusions : toute adaptation d'un ajout à la nouvelle version va dans son propre commit,
   après la fusion, listé ici avec son scénario.
4. Un ajout que l'origine a repris (par exemple la reprise `81cded98e`) reste dans la liste ;
   le noter dans sa fonctionnalité.
5. Dans ce fichier, changer « Version d'origine » et « Commit de base » (le commit du tag),
   dans un commit qui ne touche que `UPSTREAM.md`.
6. Lancer `node scripts/snotra-upstream.mts`, puis les tests cités par la QA. Fusionner
   dans `snotra` avec `--no-ff`.
7. Pousser le tag sur le fork (`git push origin vX.Y.Z`, geste d'Yvonnick) avant de pousser
   `snotra`. Sans lui, le workflow d'image ne trouve pas la nouvelle version et garde
   l'ancienne dans l'étiquette, sans erreur.

### Ajouter un patch

Le commit du patch d'abord, puis un commit qui ne touche que `UPSTREAM.md` : sa ligne dans
la liste et ses scénarios. Un commit ne peut pas citer son propre hash ; c'est pourquoi le
contrôle laisse de côté les commits qui ne touchent que ce fichier. Même règle qu'à la
montée de version : un changement ne se cache pas dans une fusion, il a son commit.

## 2. Les commits ajoutés

Les commits de `d4e85d220..snotra`, hors fusions, du plus ancien au plus récent. Les commits
qui ne touchent que `UPSTREAM.md` n'y figurent pas. Les fusions se lisent par
`git log --merges d4e85d220..snotra`.

- `81cded98e` 🗂️ fix: Infer MIME Types for .reg Files and application/octet-stream Fallback (#19447)
- `6f73421bb` ci: build the Snotra LibreChat image on push to snotra
- `79e8d374e` feat(snotra): add POST /api/canvas-drop/embed-link (L1)
- `85901187c` fix(snotra): keep the canvas-drop embed link out of RUM telemetry
- `541f94a07` feat(snotra): show a canvas-drop page in the artifacts panel (L2)
- `498c7a66e` feat(snotra): add the canvas-drop page card under publishing tool calls (L2)
- `4524df0a8` fix(snotra): answer MCP_REAUTH_REQUIRED at once from the embed-link route
- `70e3594b3` fix(snotra): keep the canvas-drop frame and tab link on the page host
- `7e8d32a88` feat(snotra): move the dynamic system tail before the latest user message
- `c85cfd539` feat(snotra): send the dynamic tail of a custom endpoint after the history
- `5a4dbf940` fix(snotra): keep the moved dynamic tail on resume, event actors and self subagents
- `b37b34771` fix(snotra): send an MCP image of a custom endpoint as an image
- `b73b4432b` fix(snotra): check canvas-drop pages against the configured host
- `7050885ce` fix(snotra): read the app config for unknown tool providers only
- `87494949e` fix(snotra): keep the canvas-drop page card outside folded tool groups
- `48523d421` test(snotra): guard a failed publication and a closed panel for page cards
- `cc71c9768` feat(snotra): open a canvas-drop page from its link in a reply
- `66eeb3f54` feat(snotra): open any canvas-drop page linked in a reply
- `fc0e142f4` fix(snotra): keep the canvas-drop page address across later calls
- `20ddb002e` fix(snotra): rebuild tool rounds as the model saw them for the prompt cache
- `27b449767` test(snotra): use SDK step types in the subagent outcome fixture
- `a50a9a6f3` fix(snotra): keep each turn's dynamic tail in place for the prompt cache
- `3b8d2600d` feat(snotra): refuse a push whose UPSTREAM.md misses an added commit
- `80e64844b` fix(snotra): check the pushed UPSTREAM.md against the upstream tag
- `9b724094d` test(snotra): prove the embed-link bodies stay out of RUM export
- `b8827bddd` fix(snotra): check a push by the branch it lands on
- `1fd9171b0` feat(snotra): draw the canvas-drop page card under get_canvas
- `52610b4f6` feat(snotra): make skill writing opt-in for a saved agent
- `eef2fe3af` feat(snotra): read a shared run file with read_run_file
- `8b8eb44dc` fix(snotra): keep read_run_file within its caps, quickly
- `329a828c3` test(snotra): unit-test skill writing for a saved agent
- `75eff4c4c` test(snotra): check that the panel shows the page of get_canvas
- `cc63601fd` fix(snotra): refuse a rebased snotra push and a base off the pushed branch
- `aee363090` fix(snotra): keep a sharing subagent's stateful route on non-code tools
- `699fc9c56` feat(snotra): let a self copy read what its sister copy published
- `8a5bf3641` fix(snotra): give a self copy the run-file tools of a shared run
- `8382e84d0` test(snotra): hold every condition of the sister-copy read
- `2baa7856d` docs(snotra): state the cost of the stateful-route fix in its comment
- `e6043aef5` fix(snotra): stop the image workflow when the registry cannot be read
- `34c32c16b` fix(snotra): read only a clear absence from the registry and test the tag refusal
- `1e6455168` fix(snotra): keep the memory introduction in the system message when the read fails
- `0e16c5591` fix(snotra): name the invalid request field in the workspace refusal
- `45eec1dd3` feat(snotra): copy chat attachments under .snotra/attachments/<conversation>
- `76708e36d` feat(snotra): govern listed MCP tools like bash under the code approval mode
- `3e08b147c` feat(snotra): let a machine client manage agents without a tenant
- `b49e46198` feat(snotra): move an MCP App from the thread to the artifacts pane
- `f164f7890` ci(snotra): write the new image tag into Snotra's main and wait for production
- `398b6192c` fix(snotra): keep the memory introduction when a paused run resumes
- `f5430c204` fix(snotra): leave an image sent earlier on its own message
- `7084fbeef` fix(snotra): send the retained answers in the stored tail of the turn
- `d848b57fd` feat(snotra): keep an agent working toward a /goal across turns
- `3f08bdad5` feat(snotra): show the active /goal above the composer, with its relaunches
- `c1cab4efd` test(snotra): bench /goal against real Mongo and the trigger host
- `4aebef4ab` feat(snotra): let the /goal evaluator send its own request fields
- `820159bec` feat(snotra): list /goal in the / menu when the deployment turns goals on
- `aa16b25b1` feat(snotra): let conversation titles send their own request fields
- `482b72250` feat(snotra): keep a compaction summary at the same place on the next run
- `8a7f172ec` feat(snotra): summarize the unpruned history to keep the request prefix
- `7c5d3ae20` fix(snotra): shorten tool results before the memory agent and cut at a message
- `57398f97d` fix(snotra): print the custom config only at the first load and on a change
- `8fd47683f` fix(snotra): stop reading the attached code environment as an attached file
- `0e5c0442d` fix(snotra): keep the code environment failure typed when it happens mid-turn
- `cd16abf8d` fix(snotra): poll a ready worker again when it reports offline for a moment
- `068857bfa` feat(snotra): tell the agent how its /goal is judged
- `16457ec83` fix(snotra): say how to set a goal when /goal has nothing to show
- `caa6c74a6` feat(snotra): have the /goal evaluator give its reason in French
- `e7af7bf2b` fix(snotra): hold a /goal relaunch while a background command runs
- `2d25f7e22` fix(snotra): run /goal typed in the / menu and answer every /goal with a toast
- `61f39a81c` feat(snotra): unfold the /goal chip on click to read it whole
- `50100d329` feat(snotra): record a /goal when its turn starts and show it at once
- `6a0830ba7` feat(snotra): summarize before pruning and hold the prune cut
- `fe06719dd` fix(snotra): judge a /goal from JSON transcript lines and the end of each tool output
- `8511ff36b` test(snotra): build the /goal relaunch of the client test with its rules
- `150a40c13` ci(snotra): write the LibreChat tag into Snotra's brand/Dockerfile
- `989532a8b` feat(snotra): let a rolling update finish running answers
- `d68cc96a2` fix(snotra): keep /goal turns away from the memory agent
- `f1c871730` fix(snotra): drop a conversation title that is the title model's reasoning
- `f364bd712` 🗝️ feat: Let the Model Ask for an MCP Server's Sign-In (#20298)
- `be682a914` test(snotra): start the canvas-drop agent's turn without a sign-in catalog
- `83c277458` fix(snotra): never ask for an on_use server's sign-in at turn start
- `8495895d3` test(snotra): expect the next-message reply of the sign-in tool in E2E
- `43bc26f56` style(snotra): sort the imports the sign-in backport added
- `8f56542c4` fix(snotra): mark an on_use server only when its sign-in is pending
- `047b1ed32` fix(snotra): show the sign-in prompt and hand the turn back at once
- `b53cfec8f` fix(snotra): keep the sign-in button on its call after the turn
- `1bb60fc59` fix(snotra): break the sign-in prompt import cycle and sort its imports
- `1a3e292fa` fix(snotra): take a saved agent's MCP instructions from its tools only
- `4b52cf3fd` — feat(snotra): give the MCP Apps of a named server a sandbox origin of their own

## 3. QA

Une « Fonctionnalité » par ajout visible. Chaque « Scénario » se lit de l'extérieur : ce que
voit la personne, ou ce que reçoit le modèle. Sous chaque scénario, le ou les commits qui y
répondent et le test qui le prouve. « Test : aucun » marque un trou à combler.

Le fonctionnement du panneau canvas-drop est décrit dans la spec du dépôt Snotra,
[`docs/reference/spec-canvas-panneau-librechat.md`](https://github.com/frinyvonnick/Snotra/blob/dev/docs/reference/spec-canvas-panneau-librechat.md) ;
la queue dynamique et le cache de prompt dans
[`docs/journal/2026-12-15-cache-qwen4-queue-du-message-systeme/README.md`](https://github.com/frinyvonnick/Snotra/blob/dev/docs/journal/2026-12-15-cache-qwen4-queue-du-message-systeme/README.md).

### Fonctionnalité : un fichier texte mal typé par le navigateur passe dans un projet

Reprise du commit d'origine `d1d48744`, sans ses prérequis.

#### Scénario : un `.lua` annoncé en `application/octet-stream`

- Étant donné un fichier `plugin.lua` que le navigateur annonce en `application/octet-stream`
- Quand la personne le joint à un projet
- Alors il est accepté comme `text/plain`, sans l'erreur « Unsupported file type »

Commit : `81cded98e` — Test : [`client/src/utils/__tests__/validateFiles.spec.ts`](client/src/utils/__tests__/validateFiles.spec.ts) (« accepts %s with browser MIME type "%s" and normalizes it to text/plain ») ; [`packages/data-provider/src/file-config.spec.ts`](packages/data-provider/src/file-config.spec.ts) (« should fall back to extension mapping when browser reports application/octet-stream »)

#### Scénario : un `.reg` ou un `.ps1` sans type fiable, côté serveur

- Étant donné un envoi de `settings.reg` ou `script.ps1` en `application/octet-stream`, en `text/x-ms-regedit` ou sans type
- Quand le serveur filtre le fichier
- Alors il l'accepte et le range en `text/plain`

Commit : `81cded98e` — Test : [`api/server/routes/files/multer.spec.js`](api/server/routes/files/multer.spec.js) (« should normalize %s (%s) to text/plain and accept the upload »)

#### Scénario : une extension inconnue reste refusée

- Étant donné un fichier `unknown.xyz` annoncé en `application/octet-stream`
- Quand la personne le joint
- Alors le navigateur le refuse (« Unsupported file type: application/octet-stream ») et le serveur répond 415

Commit : `81cded98e` — Test : [`client/src/utils/__tests__/validateFiles.spec.ts`](client/src/utils/__tests__/validateFiles.spec.ts) (« rejects unknown extensions that report application/octet-stream ») ; [`api/server/routes/files/multer.spec.js`](api/server/routes/files/multer.spec.js) (« should reject an unknown extension with application/octet-stream with a 415 »)

### Fonctionnalité : l'image Docker de la branche `snotra`

#### Scénario : un push publie une étiquette neuve

- Étant donné un push sur la branche `snotra`
- Quand le workflow « Snotra image » tourne
- Alors l'image `ghcr.io/frinyvonnick/librechat-api:<version>-snotra-<12 caractères du sha>` est publiée

Commit : `6f73421bb` — Test : aucun (seule preuve : l'exécution sur GitHub ; côté Snotra, `librechat/librechat-base-image-published.test.mjs` vérifie que l'étiquette du compose existe)

#### Scénario : une étiquette ne se réécrit jamais

- Étant donné une étiquette déjà publiée pour ce commit
- Quand le workflow tourne à nouveau
- Alors il échoue avant de construire, et l'étiquette reste celle d'avant

Commit : `6f73421bb` — Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« the tag exists »)

#### Scénario : une erreur de lecture du registre arrête le workflow

- Étant donné un registre qui ne répond pas clairement « étiquette absente » (erreur réseau, erreur 5xx, accès refusé alors que l'API GitHub ne répond pas 404 pour le paquet, ou `docker` ou `gh` absent)
- Quand le workflow tourne
- Alors il échoue avant de construire, et aucune étiquette n'est écrite

Commit : `e6043aef5`, `34c32c16b` — Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« docker is absent » ; « another thing is not found » ; « 403 then API 200 » ; « 403 and gh is absent » ; « 403 only inside the tag, on a 500 » ; « a second output line reads as a workflow command » ; « network error »), qui joue l'étape lue dans le workflow avec de faux `docker` et `gh`

#### Scénario : l'image publiée part en production

- Étant donné une image construite et inspectée par le workflow
- Quand le job « Bump Snotra » tourne
- Alors `main` du dépôt Snotra reçoit un commit du robot qui ne change que la ligne `ARG LIBRECHAT_IMAGE_TAG=` de `librechat/brand/Dockerfile` (LibreChat est une application Coolify construite depuis ce Dockerfile), après les tests de Snotra qui gardent cette ligne, et le job attend que `/api/config` de la production serve ce commit, branche `snotra` ; sinon il est rouge

Commit : `f164f7890`, `150a40c13` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« LibreChat: one line, one commit on main » ; « LibreChat: waits until the new commit is served » ; « LibreChat: another branch is not the build » ; « LibreChat: still the old commit at the deadline fails » ; « an unreadable answer is never success, nor echoed ») ; poussée vers Snotra et redéploiement : aucun test (seule preuve : l'exécution sur GitHub)

#### Scénario : un changement qui demande aussi Snotra reste à la main

- Étant donné un commit poussé qui porte la ligne `Snotra-Deploy: manual`
- Quand le workflow tourne
- Alors l'image est publiée, et le job « Bump Snotra » ne touche pas à Snotra

Commit : `f164f7890` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a commit with the manual line skips » ; « a commit without it does not »)

#### Scénario : la production ne recule jamais

- Étant donné une image dont le commit ne vient pas après celui que Snotra sert (relance d'un ancien run, autre historique), ou une étiquette qui ne nomme pas le commit construit
- Quand le job « Bump Snotra » tourne
- Alors il échoue, et `main` de Snotra ne change pas ; de même quand les tests de Snotra refusent l'étiquette

Commit : `f164f7890` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« an older build never takes production back » ; « a build on another history is refused » ; « a tag that names another commit is refused » ; « a moving tag is refused » ; « red Snotra tests leave main unchanged » ; « a tag already on main is not committed again »)

#### Scénario : un `main` qui a bougé entre-temps

- Étant donné un autre commit arrivé sur `main` de Snotra pendant le job
- Quand le push du robot est refusé
- Alors le job repart du nouveau `main` et réessaie, jusqu'à la limite `SNOTRA_PUSH_ATTEMPTS`, puis échoue

Commit : `f164f7890` — Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a push refused by a newer main starts again from it » ; « a push refused every time fails after the attempts »)

### Fonctionnalité : le serveur donne un lien d'intégration pour une page canvas-drop

Route `POST /api/canvas-drop/embed-link`.

#### Scénario : la page demandée, et rien d'autre

- Étant donné une personne connectée à canvas-drop et une page publiée
- Quand le panneau demande le lien d'intégration de cette page
- Alors la réponse porte le lien à usage unique, son expiration et l'hôte vérifié, rien d'autre

Commit : `79e8d374e`, `b73b4432b` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« returns the embed link of the page and the host it checked, and nothing else ») ; [`api/server/canvasDropEmbed.mount.spec.js`](api/server/canvasDropEmbed.mount.spec.js)

#### Scénario : une requête valide n'appelle que `create_embed_link`

- Étant donné une requête qui ne porte que l'identifiant de la page
- Quand le serveur la traite
- Alors il appelle `create_embed_link` du serveur canvas-drop, au nom de la personne connectée, et aucun autre outil

Commit : `79e8d374e` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« calls only create_embed_link on the canvas-drop server, as the signed-in person »)

#### Scénario : le corps de la requête ne choisit ni l'outil ni le serveur

- Étant donné une requête dont le corps nomme un autre outil ou un autre serveur MCP
- Quand le serveur la reçoit
- Alors il la refuse (400 `INVALID_REQUEST`) sans appeler canvas-drop

Commit : `79e8d374e` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« cannot be steered to another tool or another server by the body »)

#### Scénario : reconnexion demandée tout de suite

- Étant donné une personne dont la connexion à canvas-drop manque ou a expiré
- Quand le panneau demande un lien
- Alors le serveur répond `MCP_REAUTH_REQUIRED` sans attendre une connexion que personne ne fera

Commit : `4524df0a8` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« asks to reconnect canvas-drop at once, without waiting for a sign-in nobody will do » ; « asks to reconnect canvas-drop when the credential is rejected »)

#### Scénario : un lien hors contrat est refusé

- Étant donné une réponse de canvas-drop dont le lien sort du contrat (autre hôte que celui configuré, autre chemin, jeton absent)
- Quand le serveur la lit
- Alors il ne la transmet pas, et une autre panne devient `UPSTREAM_ERROR` sans son message

Commit : `79e8d374e`, `b73b4432b` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« refuses a link that is not a canvas-drop entry address of the configured host » ; « hides any other failure behind UPSTREAM_ERROR, without its message » ; `readEmbedLink`)

#### Scénario : sans serveur canvas-drop configuré

- Étant donné un `librechat.yaml` sans serveur MCP canvas-drop
- Quand le panneau demande un lien
- Alors le serveur répond `EMBED_DISABLED`

Commit : `79e8d374e` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« reports EMBED_DISABLED when no canvas-drop server is configured »)

#### Scénario : une autre instance de canvas-drop

- Étant donné un serveur canvas-drop qui sert ses pages sur un autre hôte (recette, essai local)
- Quand le panneau demande un lien
- Alors le serveur accepte les pages de cet hôte-là, et le renvoie

Commit : `b73b4432b` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« serves the pages of another canvas-drop instance, on its own host »)

#### Scénario : le lien n'entre pas dans la télémétrie

- Étant donné la télémétrie RUM active dans le navigateur
- Quand le panneau appelle la route du lien
- Alors l'appel est exporté sans les corps de la requête et de la réponse, qui portent le jeton

Commit : `85901187c`, `9b724094d` — Test : [`client/src/lib/rum/canvasDropPrivacy.spec.ts`](client/src/lib/rum/canvasDropPrivacy.spec.ts) (« treats %s as a credential route » ; « exports the embed-link span without its request and response bodies »)

#### Scénario : l'hôte des pages vient de la configuration

- Étant donné un serveur MCP canvas-drop configuré
- Quand une personne connectée charge la configuration de l'application
- Alors elle reçoit l'hôte de ses pages ; une personne non connectée ne le reçoit pas

Commit : `b73b4432b`, `7050885ce` — Test : [`api/server/routes/__tests__/config.canvasDrop.spec.js`](api/server/routes/__tests__/config.canvasDrop.spec.js)

### Fonctionnalité : une page canvas-drop s'ouvre dans le panneau des artefacts

#### Scénario : la page s'ouvre dans un cadre verrouillé

- Étant donné une page enregistrée par une carte de la conversation
- Quand le panneau s'ouvre, ou quand la personne clique sur « Recharger »
- Alors il demande un lien neuf et ouvre la page dans un cadre restreint (sandbox fixe, sans référent)

Commit : `541f94a07` — Test : [`client/src/components/Artifacts/CanvasPageFrame.test.tsx`](client/src/components/Artifacts/CanvasPageFrame.test.tsx) (« asks the server for a link and opens it in a locked-down frame » ; « asks for a new link at every opening, since a link serves once » ; « asks for a new link on Reload »)

#### Scénario : l'aperçu seul

- Étant donné une page canvas-drop dans le panneau
- Quand la personne regarde les onglets
- Alors seul l'aperçu est proposé, jamais l'onglet de code

Commit : `541f94a07` — Test : [`client/src/components/Artifacts/ArtifactTabs.canvasPage.test.tsx`](client/src/components/Artifacts/ArtifactTabs.canvasPage.test.tsx) ; [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« offers the preview only, never a code tab »)

#### Scénario : un lien vers la page publique

- Étant donné une page dans le panneau
- Quand la personne cherche à l'ouvrir ailleurs
- Alors « Ouvrir dans un onglet » mène à l'adresse publique de la page, sur l'hôte des pages

Commit : `541f94a07`, `70e3594b3` — Test : [`client/src/components/Artifacts/CanvasPageFrame.test.tsx`](client/src/components/Artifacts/CanvasPageFrame.test.tsx) (« always links to the public page address in a tab » ; « falls back to the page origin when the tool answer had no address »)

#### Scénario : chaque échec a son message

- Étant donné une page introuvable, non publiée, indisponible, ou une connexion à canvas-drop expirée
- Quand le panneau s'ouvre
- Alors il affiche « Page introuvable ou accès retiré. », « Cette page n'est pas encore publiée. », « La page ne peut pas s'afficher ici pour l'instant. » ou « Reconnecter canvas-drop », et garde le lien d'onglet

Commit : `541f94a07` — Test : [`client/src/components/Artifacts/CanvasPageFrame.test.tsx`](client/src/components/Artifacts/CanvasPageFrame.test.tsx) (« shows %s and keeps the tab link » ; « shows a network failure as unavailable » ; « offers to reconnect canvas-drop, and opens its consent page »)

#### Scénario : le cadre reste sur l'hôte des pages

- Étant donné un lien d'un autre site, ou un artefact de type page qu'aucune carte n'a enregistré (un message peut en déclarer un dans son texte)
- Quand le panneau le reçoit
- Alors il n'ouvre rien

Commit : `70e3594b3` — Test : [`client/src/components/Artifacts/CanvasPageFrame.test.tsx`](client/src/components/Artifacts/CanvasPageFrame.test.tsx) (« refuses a well-formed entry address on another site » ; « ignores an artifact of this type that no page card registered »)

#### Scénario : la page d'une autre instance

- Étant donné un serveur qui a vérifié le lien contre un autre hôte de pages
- Quand le panneau reçoit ce lien
- Alors il l'ouvre ; il refuse une réponse sans hôte ou avec un hôte d'un seul mot

Commit : `b73b4432b` — Test : [`client/src/components/Artifacts/CanvasPageFrame.test.tsx`](client/src/components/Artifacts/CanvasPageFrame.test.tsx) (« opens a page of another canvas-drop host, the one the server checked » ; « refuses an entry address %s »)

### Fonctionnalité : une carte de page sous les appels canvas-drop

#### Scénario : la publication ouvre la page pendant la réponse

- Étant donné le modèle qui publie une page (`deploy_canvas`, `publish_changes`…) pendant la réponse
- Quand l'appel aboutit
- Alors une carte de la page apparaît sous l'appel et le panneau s'ouvre seul sur la page

Commit : `498c7a66e` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« registers the page without any token and opens the panel during the reply ») ; [`client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx)

#### Scénario : relire une conversation n'ouvre rien seul

- Étant donné une conversation déjà écrite, qui a publié une page
- Quand la personne la relit
- Alors la carte attend un clic, et le clic ouvre la page

Commit : `498c7a66e` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« waits for a click when the conversation is read again ») ; [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx) (« shows the page row in history without opening the panel, and opens it on click »)

#### Scénario : créer une page ne l'ouvre pas

- Étant donné un appel `create_canvas` ou `update_canvas` pendant la réponse
- Quand il aboutit
- Alors la carte attend un clic

Commit : `498c7a66e` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« only draws a card to click for create_canvas, even during the reply ») ; [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« draws a card to click for %s »)

#### Scénario : un appel raté n'a pas de carte

- Étant donné un appel de publication qui échoue, plié ou non dans un groupe d'outils
- Quand la réponse s'affiche
- Alors aucune carte de page n'apparaît

Commit : `498c7a66e`, `48523d421` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« draws nothing for a failed call ») ; [`client/src/components/Chat/Messages/Content/__tests__/ToolCallGroup.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ToolCallGroup.canvasDrop.test.tsx) (« draws no page card for a failed publication in a collapsed group »)

#### Scénario : une carte par page

- Étant donné deux appels qui publient la même page
- Quand la réponse s'affiche
- Alors une seule carte apparaît

Commit : `498c7a66e` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« draws one card per page when two calls publish the same page »)

#### Scénario : lire une page avec `get_canvas` l'ouvre

- Étant donné le modèle qui lit avec `get_canvas` une page publiée, en la désignant par sa référence (son slug)
- Quand l'appel aboutit pendant la réponse
- Alors une carte de la page apparaît et le panneau s'ouvre sur cette page ; après un rechargement, la carte reste, fermée

Commit : `1fd9171b0`, `75eff4c4c` — Test : [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« takes the id from the answer of get_canvas, called by reference » ; « opens the panel on its own for %s ») ; [`e2e/specs/mock/canvas-drop-get-canvas-card.spec.ts`](e2e/specs/mock/canvas-drop-get-canvas-card.spec.ts) (« draws the card and opens the panel, then keeps the card after a reload »)

#### Scénario : un `get_canvas` raté n'a pas de carte

- Étant donné un appel `get_canvas` qui échoue
- Quand la réponse s'affiche
- Alors aucune carte de page n'apparaît

Commit : `1fd9171b0` — Test : [`e2e/specs/mock/canvas-drop-get-canvas-card.spec.ts`](e2e/specs/mock/canvas-drop-get-canvas-card.spec.ts) (« draws no card under a failed get_canvas »)

#### Scénario : les autres outils gardent leur carte d'origine

- Étant donné un appel d'un outil canvas-drop qui ne désigne pas une page (`get_canvas_file`), ou un outil du même nom sur un autre serveur
- Quand la réponse s'affiche
- Alors il garde la carte d'outil ordinaire, sans carte de page ; l'outil caché du lien d'intégration n'est jamais routé

Commit : `498c7a66e`, `541f94a07`, `1fd9171b0` — Test : [`client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx) ; [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« never routes the hidden embed-link tool »)

#### Scénario : une adresse hors de l'hôte configuré est écartée

- Étant donné une réponse d'outil dont l'adresse de page sort de l'hôte que le serveur a configuré
- Quand la carte la lit
- Alors elle ne garde pas cette adresse

Commit : `b73b4432b` — Test : [`client/src/components/Artifacts/CanvasPageCard.test.tsx`](client/src/components/Artifacts/CanvasPageCard.test.tsx) (« keeps the page address of the canvas-drop host the server configured » ; « drops a page address outside the configured host »)

#### Scénario : la carte reste visible quand les outils se replient

- Étant donné des appels canvas-drop dans un groupe d'outils ou une phase d'activité repliés
- Quand la page est publiée
- Alors le panneau s'ouvre et la carte reste visible hors du pli ; ouvert, le groupe ne la dessine pas une seconde fois

Commit : `87494949e` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ToolCallGroup.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ToolCallGroup.canvasDrop.test.tsx) ; [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx) (« opens the page in the panel on publication and keeps its row after the tools fold »)

#### Scénario : un panneau fermé reste fermé

- Étant donné une personne qui a fermé le panneau ouvert à la publication
- Quand une phase d'activité replie ensuite la carte
- Alors le panneau ne se rouvre pas

Commit : `48523d421` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasDrop.test.tsx) (« never opens the panel again once the reader closed it, when a phase folds the card »)

### Fonctionnalité : un lien vers une page canvas-drop dans une réponse ouvre la page

#### Scénario : une page connue de la conversation

- Étant donné une réponse du modèle qui contient l'adresse d'une page qu'une carte de la conversation a enregistrée
- Quand la réponse s'affiche
- Alors l'adresse est un bouton qui ouvre la page dans le panneau, suivi d'une icône qui l'ouvre dans un onglet

Commit : `cc71c9768` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« is a button that opens the page in the panel, with a link to open it in a tab »)

#### Scénario : une page publiée ailleurs

- Étant donné l'adresse d'une page qu'aucune carte de la conversation ne connaît
- Quand la personne clique sur le bouton
- Alors le serveur nomme la page (`POST /api/canvas-drop/resolve-page`) et le panneau l'ouvre

Commit : `66eeb3f54` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« opens a page published elsewhere, once the server named it ») ; [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« returns the id and address of the page, and nothing else »)

#### Scénario : le serveur ne nomme que la page demandée

- Étant donné une demande de résolution d'une adresse de page
- Quand le serveur la traite
- Alors il appelle seulement `get_canvas` sur l'origine de la page, au nom de la personne, et ne rend ni lien d'intégration ni jeton ; une adresse hors de l'hôte configuré est refusée

Commit : `66eeb3f54` — Test : [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« asks canvas-drop for the page host only, with get_canvas, as the signed-in person » ; `POST /api/canvas-drop/resolve-page`)

#### Scénario : une page introuvable redevient un lien

- Étant donné une adresse de page que canvas-drop ne connaît pas ou cache
- Quand la personne clique
- Alors le bouton redevient un lien simple

Commit : `66eeb3f54` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« turns back into a plain link when the server cannot find the page ») ; [`api/server/routes/canvasDropEmbed.spec.js`](api/server/routes/canvasDropEmbed.spec.js) (« names an unknown or hidden page CANVAS_NOT_FOUND »)

#### Scénario : une connexion à renouveler

- Étant donné une connexion à canvas-drop expirée
- Quand la personne clique sur le bouton
- Alors il propose de reconnecter canvas-drop, comme le panneau

Commit : `66eeb3f54` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« offers to reconnect canvas-drop when the sign-in is needed »)

#### Scénario : les autres liens ne changent pas

- Étant donné un lien vers un autre hôte, ou un lien dans un message écrit par la personne
- Quand il s'affiche
- Alors il reste le lien d'origine

Commit : `cc71c9768` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« keeps a plain link for another host » ; « stays a plain link in a message the person wrote »)

#### Scénario : l'adresse tient au fil de la conversation

- Étant donné une page publiée, puis un appel qui la touche sans nommer son adresse (`update_canvas`)
- Quand la réponse cite l'adresse, pendant qu'elle s'écrit ou une fois finie, même avec les outils repliés
- Alors le lien ouvre toujours la page ; si deux pages ont eu le même hôte tour à tour, il ouvre la plus récente

Commit : `fc0e142f4` — Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« keeps the page address after a later call about the page that names none » ; « is a button as soon as the reply being written holds the whole address » ; « opens the page from history when a phase folds the publishing tools ») ; [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« opens the newest of two pages that had the same host »)

### Fonctionnalité : le boîtier garde la conversation dans son cache de prompt

Pour un endpoint custom compatible OpenAI (llama.cpp, vLLM), qui réutilise le plus long préfixe
commun entre deux requêtes. Les endpoints natifs gardent le comportement d'origine.

#### Scénario : ce qui change part après l'historique

- Étant donné un agent sur un endpoint custom, avec des mémoires et des fichiers joints
- Quand la personne envoie un message
- Alors le message système ne garde que le texte fixe ; les mémoires, la liste des fichiers et la date partent dans un message juste avant sa question

Commit : `7e8d32a88`, `c85cfd539` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« sends the dynamic tail of a custom OpenAI-compatible endpoint just before the latest user message ») ; [`packages/api/src/agents/tail.spec.ts`](packages/api/src/agents/tail.spec.ts) (« gives the same system instructions on two turns whose dynamic tail differs »)

#### Scénario : chaque tour reprend le précédent à l'octet près

- Étant donné une conversation de plusieurs tours
- Quand le tour suivant part
- Alors sa requête commence par la dernière requête du tour précédent, la queue de chaque tour restant à sa place devant sa question

Commit : `a50a9a6f3` — Test : [`packages/api/src/agents/toolRoundReplay.spec.ts`](packages/api/src/agents/toolRoundReplay.spec.ts) (« starts each turn with the last request of the previous one, tails included ») ; [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« starts the second of two turns with the messages of the first, tail included »)

#### Scénario : une image envoyée plus tôt reste sur son message

- Étant donné une image jointe à un message, copiée dans l'espace de code de l'agent
- Quand la personne envoie un nouveau message, sans pièce jointe
- Alors la requête commence par celle du tour précédent, image comprise sur son message d'origine, et le dernier message ne porte pas l'image

Commit : `f5430c204` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« leaves an image sent on an earlier turn on its message, so the next turn starts with the previous one ») ; [`api/server/services/Endpoints/agents/initialize.spec.js`](api/server/services/Endpoints/agents/initialize.spec.js) (« should initialize handoff agent and keep its edge when user has VIEW access », liste des fichiers de la requête)

#### Scénario : les réponses retenues partent avec la queue du tour

- Étant donné une conversation sur un endpoint custom où l'agent a posé une question, à laquelle la personne a répondu
- Quand la personne envoie les messages suivants
- Alors le rappel de ses réponses ferme la queue `<system_context>` du tour, enregistrée avec lui ; aucun message à part ne le porte, et chaque requête commence par la précédente

Commit : `7084fbeef` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« sends the retained answers in the stored tail, so the next turn starts with the previous one ») ; [`packages/api/src/agents/tail.spec.ts`](packages/api/src/agents/tail.spec.ts) (« carries the context of the turn given with it, stored with the tail »)

#### Scénario : le texte fixe reste fixe

- Étant donné des consignes de projet, un catalogue de skills, des consignes de mémoire et une variable de date dans les consignes
- Quand deux tours partent à des jours différents, avec ou sans mémoire enregistrée
- Alors le message système est le même ; seules les mémoires enregistrées partent dans la queue

Commit : `a50a9a6f3` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« keeps the fixed text of the tail in the system instructions » ; « keeps the memory instructions in the system instructions and moves the saved memories ») ; [`packages/api/src/agents/__tests__/initialize.test.ts`](packages/api/src/agents/__tests__/initialize.test.ts) (« keeps a date variable of the Project guidance literal, so the fixed system text does not change by day »)

#### Scénario : la date et l'heure du tour

- Étant donné un tour sur un endpoint custom, avec ou sans recherche web
- Quand le modèle reçoit la queue
- Alors elle commence par la date et l'heure du tour à Paris, données une seule fois

Commit : `a50a9a6f3` — Test : [`packages/api/src/agents/tail.spec.ts`](packages/api/src/agents/tail.spec.ts) (« starts the moved tail with the date and time of the turn in Paris » ; « gives the date once when web search also brings it »)

#### Scénario : reprise, continuation, arrêt, régénération

- Étant donné un tour repris après une pause, continué, arrêté en cours, ou une réponse régénérée
- Quand la requête suivante part
- Alors la queue du bon tour est envoyée une seule fois, à sa place

Commit : `5a4dbf940`, `a50a9a6f3` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« does not put the tail back in the system instructions when the checkpoint holds it » ; « puts the turn's tail on the job, so a stopped response can store it ») ; [`packages/api/src/agents/tail.spec.ts`](packages/api/src/agents/tail.spec.ts) (`restoreStoredDynamicContexts`) ; [`packages/api/src/agents/usage.spec.ts`](packages/api/src/agents/usage.spec.ts) (« keeps the turn's moved tail, so the next turn sends it again »)

#### Scénario : un tour repris garde le message système du tour en pause

- Étant donné un agent avec mémoire, sur un endpoint custom, dont le tour s'arrête sur une carte d'approbation ou une question
- Quand la personne répond et que le tour reprend
- Alors le message système de la reprise est celui du tour en pause, au caractère près, consigne de mémoire comprise ; les souvenirs restent dans la queue rejouée

Commit : `398b6192c` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« gives the resumed turn the system instructions of the paused one, memory instructions included »)

#### Scénario : là où la queue reste dans le message système

- Étant donné un tour d'acteur d'événement, un run à plusieurs agents, ou l'endpoint OpenAI natif
- Quand la requête part
- Alors la queue reste dans le message système, comme à l'origine

Commit : `c85cfd539`, `5a4dbf940` — Test : [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« keeps the tail in the system instructions of an event-actor turn, whose checkpoint is continued warm » ; « keeps the tail in the system instructions of a run with several agents » ; « keeps the tail in the system instructions of the native OpenAI endpoint »)

#### Scénario : un sous-agent « self » garde le contexte

- Étant donné un agent qui lance un sous-agent de lui-même
- Quand le sous-agent démarre, sans les messages du parent
- Alors il reçoit la queue dans ses instructions : mémoires, listes de fichiers, catalogue de skills

Commit : `5a4dbf940` — Test : [`packages/api/src/agents/__tests__/run-dynamicTail.test.ts`](packages/api/src/agents/__tests__/run-dynamicTail.test.ts)

#### Scénario : la queue enregistrée reste côté serveur

- Étant donné la queue d'un tour enregistrée avec la réponse
- Quand le navigateur reçoit le flux, relit les messages ou exporte la conversation
- Alors la queue n'y figure pas

Commit : `a50a9a6f3` — Test : [`packages/api/src/stream/__tests__/terminalProjection.spec.ts`](packages/api/src/stream/__tests__/terminalProjection.spec.ts) (« excludes the stored dynamic context, which only serves the next model request ») ; [`packages/api/src/utils/message.spec.ts`](packages/api/src/utils/message.spec.ts) (« keeps the stored dynamic context private without modifying persisted metadata ») ; [`packages/data-schemas/src/methods/message.spec.ts`](packages/data-schemas/src/methods/message.spec.ts) (« strips server-internal fields and dead SERP verticals, keeping rendered data »)

#### Scénario : l'échec de lecture ne fait pas sauter l'introduction mémoire

- Étant donné un agent avec mémoire, sur un endpoint custom, dans le chat ou par une route d'API
- Quand la lecture des souvenirs échoue sur une requête
- Alors le message système porte la même introduction mémoire que sur une requête réussie ;
  l'échec reste journalisé et l'extraction mémoire reste sautée

Commit : `1e6455168`, `398b6192c` — Test : [`packages/api/src/agents/memory.spec.ts`](packages/api/src/agents/memory.spec.ts) (« falls back to the memory introduction when the store read rejects » ; « announces persistent memory when a real database read is marked as failed ») ; [`api/server/controllers/agents/__tests__/client.dynamicTail.spec.js`](api/server/controllers/agents/__tests__/client.dynamicTail.spec.js) (« keeps the memory instructions in the system message when the memory read fails »)

#### Scénario : les tours d'outils rejoués tels que le modèle les a vus

- Étant donné un tour avec trois étapes d'outil et du texte entre deux appels
- Quand le tour suivant part
- Alors l'historique rejoue chaque étape comme elle est partie (un message par réponse du modèle, son texte, ses résultats et leurs étiquettes `[ref: …]`), et la requête commence par la dernière du tour précédent

Commit : `20ddb002e` — Test : [`packages/api/src/agents/toolRoundReplay.spec.ts`](packages/api/src/agents/toolRoundReplay.spec.ts) (« starts the next turn with exactly the messages the model was sent during the previous one »)

#### Scénario : le résumé d'un sous-agent après la montée du SDK

- Étant donné `@librechat/agents` 4.2.21
- Quand l'interface lit le résultat d'un sous-agent
- Alors elle le reconnaît toujours, et `packages/chat` passe sa vérification de types

Commit : `27b449767` — Test : [`packages/chat/src/react/subagents/__tests__/outcome.spec.ts`](packages/chat/src/react/subagents/__tests__/outcome.spec.ts) (« recognizes the locked SDK aggregate of serialized blocks %j »)

#### Scénario : un résumé de la conversation reste à sa place au tour suivant

- Étant donné une conversation assez longue pour que l'agent la résume pendant un tour
- Quand la personne envoie le message suivant
- Alors la requête commence comme celles d'après le résumé : le résumé reste un message juste après le message système, au lieu de passer dans le message système

Commit : `482b72250` — Test : [`packages/api/src/agents/__tests__/run-summarization.test.ts`](packages/api/src/agents/__tests__/run-summarization.test.ts) (« keeps a summary at the same place across runs (conversation_instructions set) »)

#### Scénario : la requête de résumé commence comme la requête d'avant

- Étant donné une conversation qui dépasse la fenêtre de l'agent, au point que les plus vieux messages sortent de la requête
- Quand l'agent demande le résumé de la conversation
- Alors la requête de résumé commence par les mêmes messages que la requête d'avant, les plus vieux compris, et la requête qui suit le résumé porte le résumé et le dernier message, sans les tours résumés
- Et une installation (`npm ci`) échoue si une nouvelle version de `@librechat/agents` ne contient plus le code à corriger ([`scripts/snotra-patch-agents.mts`](scripts/snotra-patch-agents.mts), lancé par le `postinstall`)

Commit : `8a7f172ec` — Test : [`packages/api/src/agents/__tests__/summarization-prefix.test.ts`](packages/api/src/agents/__tests__/summarization-prefix.test.ts) (« starts the summarization request with the messages of the request before it »)
Amont : même idée que [LibreChat-AI/agents#808](https://github.com/LibreChat-AI/agents/issues/808) (ouvert) ; [LibreChat-AI/agents#844](https://github.com/LibreChat-AI/agents/pull/844) (PR ouverte) passe les messages élagués au résumé sous le nom `prunedMessages`, sans garder le préfixe. À la montée d'une version qui fusionne #844, ce patch se compare à elle.

#### Scénario : le résumé part avant que les plus vieux messages sortent de la requête

- Étant donné `summarization.trigger` réglé à `token_ratio` (0,8 pour Snotra) et une conversation qui atteint ce seuil sans dépasser la fenêtre
- Quand l'agent fait son pas suivant
- Alors la requête de résumé part avant toute requête élaguée, commence par les messages de la requête d'avant, et les cinq requêtes qui suivent gardent le même début (le résumé et les derniers tours)

Commit : `6a0830ba7` — Test : [`packages/api/src/agents/__tests__/compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« summarizes before any pruned request, from the prefix of the request before it, then keeps the new start »)

Amont : [LibreChat-AI/agents#796](https://github.com/LibreChat-AI/agents/issues/796) (ouvert, aucun correctif fusionné en 4.2.35).

#### Scénario : un très long dernier tour se résume aussi

- Étant donné une conversation dont le dernier tour porte des centaines d'appels d'outils
- Quand l'agent la résume
- Alors la partie résumée descend dans ce dernier tour : la requête qui suit le résumé n'a plus ses premiers résultats d'outils et compte moins de la moitié des messages

Commit : `6a0830ba7` — Test : [`packages/api/src/agents/__tests__/compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« summarizes the old part of a very long last turn »)

#### Scénario : quand le résumé échoue, la coupe ne glisse plus

- Étant donné une conversation qui dépasse la fenêtre et un résumé qui échoue avant l'envoi
- Quand l'agent enchaîne les pas
- Alors la coupe descend une fois jusqu'au niveau bas (60 % du budget) et toutes les requêtes suivantes commencent au même message, jusqu'à ce que le budget soit de nouveau atteint
- Et chaque échec du résumé, puis chaque pas sauté au plafond d'essais, laisse une ligne `warn` qui nomme sa cause (`errorCode`)

Commit : `6a0830ba7` — Test : [`packages/api/src/agents/__tests__/compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« keeps the cut still when the summary fails, and says why at warn »)

Amont : [LibreChat-AI/agents#640](https://github.com/LibreChat-AI/agents/pull/640) (PR ouverte : garder l'historique quand le résumé échoue, déjà le comportement de 4.2.21) ; la coupe qui glisse n'a ni ticket ni correctif amont.

#### Scénario : un résumé sans rien à résumer se dit

- Étant donné une conversation que les derniers tours gardés couvrent en entier
- Quand le seuil du résumé est atteint
- Alors aucune requête de résumé ne part, et une ligne `warn` le dit avec `errorCode: "nothing_to_summarize"`
- Et une installation (`npm ci`) échoue si un des patchs ne trouve pas son code une fois, en nommant le patch

Commit : `6a0830ba7` — Test : [`packages/api/src/agents/__tests__/compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« says at warn why it did not summarize when the recent turns cover everything ») ; [`scripts/snotra-patch-agents.test.mts`](scripts/snotra-patch-agents.test.mts) (« refuses, naming the patch, when the code it changes is missing »)

#### Scénario : les consignes MCP d'un agent enregistré suivent ses outils

- Étant donné un agent enregistré avec des outils de deux serveurs MCP qui ont des consignes
- Quand la sélection MCP de la conversation, envoyée par le navigateur, change entre deux tours (vide puis un serveur ; un serveur sans consignes puis vide ; un serveur dont l'agent n'a pas d'outil)
- Alors le message système reste le même et porte les consignes des deux serveurs : elles viennent des serveurs des outils de l'agent, et la sélection du navigateur ne compte que pour un agent éphémère

#### Scénario : un échec de lecture des consignes MCP dit sa cause

- Étant donné une lecture des consignes MCP qui échoue
- Quand le message système se construit sans elles
- Alors une seconde ligne `error` du journal porte le nom de l'erreur (`TypeError`, par exemple), sans son message, sa pile ni un nom de serveur ; la ligne amont reste telle quelle

Commit : `1a3e292fa` — Test : [`packages/api/src/agents/mcpInstructionServers.spec.ts`](packages/api/src/agents/mcpInstructionServers.spec.ts) (« keeps the system message when the browser selection changes between turns » ; « keeps both instruction blocks when a selection naming only servers without instructions empties » ; « keeps the system message when the browser selection names servers the agent has no tools from » ; « logs the error name only, without its message or stack »)

Limite : ce patch rend le message système stable face à la sélection du navigateur. Il ne couvre pas deux autres façons de perdre ces consignes : le masquage des serveurs de `librechat.yaml` qui retient tout quand la configuration de la personne ne se lit pas ([`packages/api/src/mcp/registry/hidden.ts`](packages/api/src/mcp/registry/hidden.ts), ligne `withholding hideable librechat.yaml servers`), et une erreur de lecture des consignes, toujours avalée, dont seul le nom est désormais journalisé. L'amont (#14425) garde le message de l'erreur hors de ce journal, car il peut reprendre du contenu : on s'y tient, et ses tests restent tels quels.

### Fonctionnalité : un agent enregistré n'écrit de skills que s'il y est autorisé

#### Scénario : des skills choisis, sans autorisation d'écrire

- Étant donné un agent enregistré avec des skills choisis et `skill_authoring_enabled` absent ou faux
- Quand il répond
- Alors le modèle reçoit `skill` et `read_file`, mais ni `create_file` ni `edit_file`

Commit : `52610b4f6`, `329a828c3` — Test : [`api/server/services/Endpoints/agents/skillDeps.spec.js`](api/server/services/Endpoints/agents/skillDeps.spec.js) (« stays closed with chosen skills while skill_authoring_enabled is false ») ; [`e2e/specs/mock/agent-skill-authoring-opt-in.spec.ts`](e2e/specs/mock/agent-skill-authoring-opt-in.spec.ts) (« a chosen skill gives skill and read_file, without skill writing »)

#### Scénario : l'autorisation d'écrire rend les outils d'écriture

- Étant donné le même agent avec `skill_authoring_enabled` à vrai
- Quand il répond
- Alors le modèle reçoit aussi `create_file` et `edit_file`

Commit : `52610b4f6`, `329a828c3` — Test : [`api/server/services/Endpoints/agents/skillDeps.spec.js`](api/server/services/Endpoints/agents/skillDeps.spec.js) (« opens when skill_authoring_enabled is true ») ; [`e2e/specs/mock/agent-skill-authoring-opt-in.spec.ts`](e2e/specs/mock/agent-skill-authoring-opt-in.spec.ts) (« skill_authoring_enabled brings skill writing back »)

#### Scénario : une sélection de skills vidée

- Étant donné un agent dont on a retiré tous les skills choisis, sans autorisation d'écrire
- Quand il répond
- Alors le modèle ne reçoit aucun outil de skill

Commit : `52610b4f6` — Test : [`e2e/specs/mock/agent-skills.spec.ts`](e2e/specs/mock/agent-skills.spec.ts) (« creates an agent with deployment and inline skills, then removes and persists one »)

### Fonctionnalité : un agent lit un fichier partagé du run avec `read_run_file`

#### Scénario : un tableur donne ses cellules, valeur et formule

- Étant donné un fichier de dépenses partagé dans le run, avec une formule `SUM` et un nombre saisi
- Quand l'agent le lit avec une feuille et une plage A1
- Alors il reçoit les cellules non vides, chacune avec sa valeur affichée et, s'il y en a une, sa formule

Commit : `eef2fe3af` — Test : [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads a formula and a typed number, refuses unknown and foreign files, writes nothing ») ; [`packages/api/src/files/documents/workbook.spec.ts`](packages/api/src/files/documents/workbook.spec.ts) (« gives the shown value and the formula »)

#### Scénario : les formules ne sont pas calculées

- Étant donné une formule sans valeur enregistrée dans le fichier
- Quand l'agent lit sa cellule
- Alors la valeur est vide : rien n'est recalculé

Commit : `eef2fe3af` — Test : [`packages/api/src/files/documents/workbook.spec.ts`](packages/api/src/files/documents/workbook.spec.ts) (« gives an empty value for a formula without a cached value »)

#### Scénario : un texte ou un CSV donne des lignes numérotées

- Étant donné un CSV ou un texte partagé dans le run (Word et PDF passent par le même chemin selon le message de `eef2fe3af`, sans test dédié)
- Quand l'agent le lit à partir d'une ligne
- Alors il reçoit les lignes numérotées depuis cette ligne

Commit : `eef2fe3af`, `8b8eb44dc` — Test : [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads the requested lines of a CSV, numbered ») ; [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« numbers the lines from start_line »)

#### Scénario : hors de la conversation, la même réponse qu'un fichier inconnu

- Étant donné un identifiant inconnu, le fichier d'une autre personne, ou un fichier d'une autre conversation
- Quand l'agent demande à le lire
- Alors il reçoit « File not found. », la même réponse dans les trois cas, et rien n'est lu

Commit : `eef2fe3af`, `8b8eb44dc` — Test : [`packages/api/src/agents/files/session.spec.ts`](packages/api/src/agents/files/session.spec.ts) (« reads a file of the run and gives one answer to an unknown and a foreign file ») ; [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads a formula and a typed number, refuses unknown and foreign files, writes nothing »)

#### Scénario : la lecture tient dans ses plafonds

- Étant donné un fichier plus long ou plus gros que les plafonds de `fileSharing.readLimits`
- Quand l'agent le lit
- Alors il reçoit au plus le nombre de lignes, de cellules et de caractères permis, avec l'indication que la réponse est coupée ; un fichier trop gros ou une plage trop grande est refusé

Commit : `eef2fe3af`, `8b8eb44dc` — Test : [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« stops at maxLines and says so » ; « keeps the whole answer, escaping and envelope included, within maxOutputChars » ; « refuses a stream past maxBytes ») ; [`packages/api/src/files/documents/workbook.spec.ts`](packages/api/src/files/documents/workbook.spec.ts) (« stops at maxCells and says so » ; « refuses a range larger than the traversal cap »)

#### Scénario : une ligne ou une cellule trop longue est coupée et signalée

- Étant donné une ligne ou une cellule plus longue que la réponse permise
- Quand l'agent la lit
- Alors elle arrive coupée et marquée comme coupée, jamais à zéro ligne, et la ligne suivante se lit en repartant de son numéro

Commit : `8b8eb44dc` — Test : [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« cuts a line longer than the cap and marks it, never zero lines » ; « reads the next line after a cut one with start_line » ; « cuts a first cell too long for the answer and marks it ») ; [`packages/api/src/files/documents/spreadsheet.spec.ts`](packages/api/src/files/documents/spreadsheet.spec.ts) (« cuts a long value in the worker process »)

#### Scénario : une feuille ou un type inconnus

- Étant donné une feuille absente (y compris `__proto__`), ou un type de fichier que l'outil ne lit pas
- Quand l'agent demande à la lire
- Alors il reçoit « Sheet not found » ou `UNSUPPORTED_TYPE`, sans que le fichier soit lu pour un type inconnu

Commit : `eef2fe3af`, `8b8eb44dc` — Test : [`packages/api/src/files/documents/workbook.spec.ts`](packages/api/src/files/documents/workbook.spec.ts) (« answers Sheet not found for the sheet name %s ») ; [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« refuses a type it cannot read with UNSUPPORTED_TYPE, before reading bytes »)

#### Scénario : la lecture n'écrit rien

- Étant donné un fichier publié dans le run
- Quand l'agent le lit
- Alors le fichier enregistré reste identique, octet pour octet

Commit : `eef2fe3af` — Test : [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads a formula and a typed number, refuses unknown and foreign files, writes nothing »)

### Fonctionnalité : la boucle d'un agent passe un fichier d'une copie à l'autre

#### Scénario : la copie de production publie son fichier

- Étant donné un agent qui partage ses fichiers et se lance lui-même (`allowSelf`, `shareFiles`)
- Quand sa copie écrit un classeur, appelle `list_run_files` puis `publish_artifact`
- Alors le fichier est publié dans le run ; la copie ne reçoit pas « Tool list_run_files not found »

Commit : `8a5bf3641` — Test : [`packages/api/src/agents/files/runtime.spec.ts`](packages/api/src/agents/files/runtime.spec.ts) (« gives a self copy the run-file tools, and only them, once the SDK builds its inputs ») ; [`e2e/specs/mock/run-file-copies.spec.ts`](e2e/specs/mock/run-file-copies.spec.ts) (« a production copy publishes, its sister reads the file, a named sibling cannot »)

#### Scénario : la copie ne reçoit que les outils du partage

- Étant donné le même agent, avec `ask_user_question` parmi ses outils
- Quand il lance une copie
- Alors la copie reçoit `list_run_files`, `publish_artifact` et `read_run_file`, sans `ask_user_question`, et ne peut pas lancer de copie

Commit : `8a5bf3641`, `8382e84d0` — Test : [`packages/api/src/agents/files/runtime.spec.ts`](packages/api/src/agents/files/runtime.spec.ts) (« gives a self copy the run-file tools, and only them, once the SDK builds its inputs »)

#### Scénario : la copie de relecture lit le fichier de sa sœur

- Étant donné un classeur publié par la copie de production
- Quand une autre copie du même agent, lancée par le même parent, le lit par `read_run_file`
- Alors elle reçoit ses cases (`B14` : formule `SUM(B2:B13)`, valeur 780) ; un autre agent nommé lancé par le même parent reçoit « File not found. »

Commit : `699fc9c56`, `8a5bf3641` — Test : [`packages/api/src/agents/files/manifest.spec.ts`](packages/api/src/agents/files/manifest.spec.ts) (« lets a self copy read what its sister copy published, and nobody else ») ; [`e2e/specs/mock/run-file-copies.spec.ts`](e2e/specs/mock/run-file-copies.spec.ts) (« a production copy publishes, its sister reads the file, a named sibling cannot »)

Le test amont « does not confuse concurrent self-spawns with the parent or each other » change de sens à dessein : une copie lit maintenant ce que sa sœur a publié (`toContain` au lieu de `not.toContain`). Elle ne peut toujours pas le republier. À garder tel quel à la prochaine montée de version.

#### Scénario : les copies de deux appels du même agent restent séparées

- Étant donné un agent appelé deux fois dans le même run, chaque appel avec sa copie, ou une équipe dont un membre se copie pendant qu'un autre l'appelle par son nom
- Quand une copie publie un fichier
- Alors la copie de l'autre appel, l'autre appel nommé, et l'appel nommé de l'équipe ne le lisent pas, et la copie ne lit pas ce qu'a publié l'appel nommé

Commit : `699fc9c56`, `8382e84d0` — Test : [`packages/api/src/agents/files/manifest.spec.ts`](packages/api/src/agents/files/manifest.spec.ts) (« keeps the copies of two calls of the same agent apart » ; « refuses a named call that shares a parent with a copy of the same agent »)

### Fonctionnalité : un sous-agent avec état garde sa route d'exécution

#### Scénario : un outil sans code chez un sous-agent avec état

- Étant donné un sous-agent avec état (`stateful_code_sessions`) d'un run qui partage ses fichiers
- Quand il appelle `file_search` ou un outil MCP
- Alors l'appel passe, sans « The shared-file execution environment changed during this run. »

Commit : `aee363090`, `2baa7856d` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« keeps the shared stateful route of a file-sharing subagent when it calls %s »)

### Fonctionnalité : une image d'outil MCP arrive au modèle du boîtier comme une image

#### Scénario : une capture part comme image

- Étant donné un outil MCP qui rend une capture (`verify_canvas`), appelé par un agent sur un endpoint custom
- Quand le résultat part au modèle
- Alors l'image part comme artefact `image_url`, et le texte de l'outil ne porte pas ses données en base64 ; le paquet `@librechat/agents` place ensuite l'image dans un message juste après le résultat, comme à l'origine pour `openai`

Commit : `b37b34771` — Test : [`packages/api/src/mcp/__tests__/parsers.test.ts`](packages/api/src/mcp/__tests__/parsers.test.ts) (« sends the capture of a custom endpoint as an image, not as text » : prouve l'artefact `image_url` et le texte sans base64, pas la place de l'image, qui relève du paquet d'origine) ; [`api/server/services/MCP.spec.js`](api/server/services/MCP.spec.js) (« formats a custom endpoint result as openai, from %s (fork snotra) »)

#### Scénario : le dialecte déclaré par l'endpoint

- Étant donné un endpoint custom qui déclare son fournisseur dans `librechat.yaml`
- Quand un outil MCP rend son résultat
- Alors le résultat est mis en forme pour ce fournisseur ; sinon pour `openai`

Commit : `b37b34771` — Test : [`packages/api/src/mcp/__tests__/parsers.test.ts`](packages/api/src/mcp/__tests__/parsers.test.ts) (« keeps the dialect a custom endpoint declares » ; « maps a custom endpoint name to openai, whatever its case »)

#### Scénario : une configuration illisible ne casse pas les outils

- Étant donné un fournisseur connu (OpenAI, Anthropic…) et une lecture de la configuration qui échoue
- Quand un outil MCP est appelé
- Alors l'appel aboutit : la configuration n'est lue que pour un fournisseur inconnu, après le contrôle des droits

Commit : `7050885ce` — Test : [`api/server/services/MCP.spec.js`](api/server/services/MCP.spec.js) (« reads no app config for a recognized provider, even when that read fails (fork snotra) ») ; [`packages/api/src/mcp/__tests__/parsers.test.ts`](packages/api/src/mcp/__tests__/parsers.test.ts) (« tells a recognized provider from a custom endpoint name »)

### Fonctionnalité : le refus workspace nomme le champ fautif

#### Scénario : un champ fautif est nommé, la valeur n'est jamais recopiée

- Étant donné une requête workspace dont un champ est invalide (cwd absolu, path absolu,
  commande vide)
- Quand le serveur refuse la requête
- Alors le message reçu par le modèle nomme le champ et la règle, par une phrase fixe, et
  ne contient aucune valeur de la requête

Commit : `0e16c5591` — Test : [`packages/api/src/code/workspace.spec.ts`](packages/api/src/code/workspace.spec.ts) (« names the path field for an absolute read path without echoing the value » ; « names the cwd field for an absolute command cwd without echoing the value » ; « names the command field for an empty command »)

#### Scénario : un refus hors champs de requête garde le message seul

- Étant donné un réglage d'hôte invalide, hors des champs de la requête
- Quand le serveur refuse
- Alors le message reste « Workspace tool request invalid », sans détail

Commit : `0e16c5591` — Test : [`packages/api/src/code/workspace.spec.ts`](packages/api/src/code/workspace.spec.ts) (« keeps the generic message for an invalid host setting outside the request fields »)

### Fonctionnalité : une pièce jointe arrive sur le PC dans le dossier de sa conversation

Le chemin suit la spec du dépôt Snotra,
[`docs/reference/spec-pieces-jointes-code-machine.md`](https://github.com/frinyvonnick/Snotra/blob/dev/docs/reference/spec-pieces-jointes-code-machine.md) ;
la machine refuse tout import hors de `.snotra/attachments/`.

#### Scénario : un fichier joint à une conversation de l'agent Coder

- Étant donné une conversation sur un environnement de code attaché (le PC) et un fichier joint
- Quand le tour démarre
- Alors le fichier est copié sous `.snotra/attachments/<conversation>/<nom>`, le dossier porte un `.gitignore` `*`, et le modèle reçoit ce chemin

Commit : `45eec1dd3` — Test : [`packages/api/src/code/attachments.spec.ts`](packages/api/src/code/attachments.spec.ts) (« copies chat files into .snotra/attachments/<conversation> and lists their workspace paths »)

#### Scénario : une conversation sans identifiant utilisable

- Étant donné une conversation nouvelle, ou un identifiant qui n'est pas un seul segment portable (`../elsewhere`, `nul`)
- Quand le tour copie la pièce jointe
- Alors elle va à la racine de `.snotra/attachments/`, jamais ailleurs

Commit : `45eec1dd3` — Test : [`packages/api/src/code/attachments.spec.ts`](packages/api/src/code/attachments.spec.ts) (« copies at the folder root when the conversation is new or its id is not a safe segment » ; « copies at the folder root when the conversation id is a reserved Windows device name »)

### Fonctionnalité : une tâche de fond sur le PC suit le mode d'accès comme une commande

Un environnement attaché liste, sous `configSchema.permissions.commandExecution.tools`, d'autres
outils (motifs de `toolApproval`, par exemple `mcp:code-machine:background_start`) que le mode
d'accès et le réglage `commandExecution` de la machine gouvernent comme `bash`.

#### Scénario : le mode d'accès demande l'accord

- Étant donné `mcp:code-machine:background_start` listé dans `commandExecution.tools` de la machine
- Quand l'agent lance `background_start` en mode `ask` ou `acceptEdits`
- Alors une carte demande l'accord, comme pour `bash`

Commit : `76708e36d` — Test : [`packages/api/src/agents/hitl/byom.spec.ts`](packages/api/src/agents/hitl/byom.spec.ts) (« asks before a listed MCP tool in ask mode » ; « asks before a listed MCP tool in acceptEdits mode » ; « makes a listed MCP tool pause-capable at admission only while commands ask »)

#### Scénario : l'accès complet laisse passer

- Étant donné le même outil listé
- Quand l'agent le lance en mode `fullAccess`
- Alors aucune carte : l'appel passe, comme `bash`

Commit : `76708e36d` — Test : [`packages/api/src/agents/hitl/byom.spec.ts`](packages/api/src/agents/hitl/byom.spec.ts) (« allows a listed MCP tool in fullAccess mode, like bash »)

#### Scénario : le réglage de la machine s'applique comme à `bash`

- Étant donné `commandExecution` réglé à `deny` ou à `allow` sur la machine
- Quand l'agent lance l'outil listé
- Alors la décision est celle que reçoit `bash` ; un appel qu'aucun agent ne revendique est refusé

Commit : `76708e36d` — Test : [`packages/api/src/agents/hitl/byom.spec.ts`](packages/api/src/agents/hitl/byom.spec.ts) (« applies a commandExecution setting of deny to a listed MCP tool as to bash » ; « applies a commandExecution setting of allow to a listed MCP tool as to bash » ; « denies a listed MCP tool that cannot be attributed to an agent »)

#### Scénario : un outil non listé ne change pas

- Étant donné un outil MCP absent de la liste (`background_status`, ou le même nom sur un autre serveur)
- Quand l'agent le lance, dans tout mode
- Alors le crochet de la machine n'en dit rien : seule la politique `toolApproval` décide

Commit : `76708e36d` — Test : [`packages/api/src/agents/hitl/byom.spec.ts`](packages/api/src/agents/hitl/byom.spec.ts) (« leaves an MCP tool that is not listed to the run-wide policy ») ; [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« lets the command permission list other tools governed like bash, and only it »)

### Fonctionnalité : un compte machine gère les agents sans organisation (tenant)

Une liaison de `endpoints.agents.managementApi.auth.clients` peut omettre `tenantId` : c'est le
cas d'un LibreChat à une seule organisation, dont les comptes n'ont pas de tenant.

#### Scénario : un client sans tenant gère les agents de son compte

- Étant donné une liaison sans `tenantId` vers un compte sans tenant
- Quand le client appelle l'API de gestion avec un jeton vérifié (liste, lecture, création, modification, suppression, fichiers)
- Alors l'appel aboutit, et chaque recherche d'agent ou de fichier porte `tenantId: null` : la partition sans tenant

Commit : `3e08b147c` — Test : [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« accepts a binding without tenant, for a single-organization deployment ») ; [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« resolves a User without tenant and runs without tenant context ») ; [`packages/api/src/agents/reads.spec.ts`](packages/api/src/agents/reads.spec.ts) (« lists and retrieves only in the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/creates.spec.ts`](packages/api/src/agents/creates.spec.ts) (« creates for a user without tenant, in the tenantless partition ») ; [`packages/api/src/agents/updates.spec.ts`](packages/api/src/agents/updates.spec.ts) (« looks up only the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/deletion.spec.ts`](packages/api/src/agents/deletion.spec.ts) (« looks up and deletes only in the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/files.spec.ts`](packages/api/src/agents/files.spec.ts) (« lists files only in the tenantless partition for a user without tenant »)

#### Scénario : un client sans tenant n'atteint jamais un tenant

- Étant donné une liaison sans `tenantId` dont l'utilisateur trouvé a un tenant
- Quand le client appelle l'API
- Alors 401, sans passer au handler

Commit : `3e08b147c` — Test : [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« never reaches a User who has a tenant »)

#### Scénario : un client avec tenant n'atteint jamais la partition sans tenant

- Étant donné une liaison avec `tenantId`
- Quand son utilisateur n'a pas de tenant, ou quand le client lit un agent
- Alors 401 pour l'utilisateur sans tenant ; aucune recherche ne porte `tenantId: null`

Commit : `3e08b147c` — Test : [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« refuses a tenant-bound client whose User has no tenant ») ; [`packages/api/src/agents/updates.spec.ts`](packages/api/src/agents/updates.spec.ts) (« never looks up the tenantless partition for a user with a tenant »)

### Fonctionnalité : une MCP App passe du fil au panneau des artefacts

Comme une page canvas-drop, une MCP App affichée dans le fil peut passer dans le panneau latéral
des artefacts, sous le type d'artefact `application/vnd.snotra.mcp-app`. Le panneau en montre une
à la fois.

Test de comportement extérieur, à jouer par un agent en navigateur : ouvrir une conversation où un
outil MCP a rendu une MCP App, cliquer « Ouvrir dans le panneau » sur sa vue. Constater que le
panneau s'ouvre sur l'app, qu'elle répond (un bouton de la page qui appelle un outil demande
l'accord, puis affiche le résultat), que le fil ne montre plus qu'une carte « Affichée dans le
panneau » et que la page ne compte qu'un cadre de l'app. Cliquer « Ramener dans la conversation » :
le panneau se ferme et l'app se rouvre dans le fil. Recommencer, puis fermer le panneau par sa
croix : la carte d'origine revient, fermée. Le panneau ne propose pas de se détacher tant qu'il
montre l'app.

#### Scénario : l'app passe au panneau, le fil garde une carte

- Étant donné une MCP App dans le fil, fermée ou ouverte
- Quand la personne clique « Ouvrir dans le panneau »
- Alors le panneau s'ouvre sur l'app et le fil ne montre plus qu'une carte « Affichée dans le panneau » : un seul cadre vivant

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« moves the app to the pane and leaves a card in the thread, with one live frame » ; « moves an app that is already open in the thread without keeping its thread frame »)

#### Scénario : l'app du panneau garde son pont

- Étant donné une app passée au panneau
- Quand elle démarre
- Alors elle reçoit la même ressource, le même résultat d'outil et le même utilisateur que dans le fil, par le même pont (appels d'outils de la page, accords, thème)

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« keeps the bridge of the app in the pane: its resource, result and user ») ; [`client/src/components/Artifacts/ArtifactTabs.mcpApp.test.tsx`](client/src/components/Artifacts/ArtifactTabs.mcpApp.test.tsx) (« renders the app frame on the %s tab » ; « offers the preview only, never a code tab »)

#### Scénario : une app à la fois

- Étant donné une app dans le panneau
- Quand la personne passe une autre app au panneau
- Alors la nouvelle la remplace, et la première retrouve sa carte d'origine dans le fil

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« shows one app at a time: a second one takes the pane and the first card comes back »)

#### Scénario : fermer le panneau rend l'app au fil

- Étant donné une app dans le panneau
- Quand la personne ferme le panneau, ou clique « Ramener dans la conversation » sur la carte
- Alors la fermeture rend la carte d'origine, fermée ; « Ramener » ferme le panneau et rouvre l'app dans le fil

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« gives the app back to the thread, closed, when the pane closes » ; « brings the app back into the thread, open, from its card »)

#### Scénario : la limite des vues ouvertes compte le panneau

- Étant donné une limite d'une vue ouverte et une app dans le panneau
- Quand la personne ouvre une autre app dans le fil
- Alors le fil répond « Close another app before opening this one. » et n'ouvre rien

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« counts the app in the pane against the open-view limit »)

#### Scénario : pas de panneau détaché pour une app

- Étant donné le panneau qui montre une app
- Quand la personne cherche à le détacher dans une fenêtre
- Alors le bouton n'est pas proposé ; un panneau déjà détaché garde son bouton de retour et demande d'être rattaché au lieu de monter l'app

Commit : `b49e46198` — Test : [`client/src/components/Artifacts/Artifacts.mcpApp.test.tsx`](client/src/components/Artifacts/Artifacts.mcpApp.test.tsx) (« offers no undock action » ; « keeps the dock action when the pane is already undocked ») ; [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« asks to dock the pane instead of mounting the app in an undocked window »)

#### Scénario : un artefact d'app que personne n'a remis

- Étant donné un artefact de type `application/vnd.snotra.mcp-app` qu'aucune carte du fil n'a remis (un message peut en déclarer un dans son texte), ou un écran sans hôte de panneau (conversation partagée)
- Quand le panneau le reçoit, ou quand le fil dessine l'app
- Alors le panneau ne monte rien ; sans hôte, le fil n'offre pas le bouton

Commit : `b49e46198` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« mounts nothing for an app artifact that no thread card handed over » ; « offers no pane button where no pane host is mounted »)

### Fonctionnalité : l'app d'un serveur désigné par l'opérateur a son propre bac à sable

Pour qu'une MCP App encadre un site (les pages canvas-drop), sa vue doit avoir une vraie origine :
une page encadrée hérite de l'opacité de son cadre parent, et une page opaque n'a ni stockage ni
CORS. Les apps des autres serveurs gardent le bac partagé et la vue opaque d'origine. Le réglage
`MCP_APP_DEDICATED_SANDBOXES` liste des paires `serveur=url`, chaque url étant la route du bac à
sable (`/api/mcp/sandbox`) servie sur un nom d'hôte à elle, par le même LibreChat. Exemple de prod :
`MCP_APP_DEDICATED_SANDBOXES=canvas-drop=https://canvas-drop-sandbox.yvonnickfrin.dev/api/mcp/sandbox`.
`MCP_SANDBOX_FRAME_ANCESTORS` garde l'origine du chat. Côté canvas-drop, l'hôte exact va dans
`CANVAS_DROP_EMBED_FRAME_ANCESTORS`. Jamais de joker : les apps des autres serveurs partageraient
l'origine. Jamais non plus l'hôte du chat (`DOMAIN_CLIENT`, `DOMAIN_SERVER`) ni celui du bac
partagé (`mcpAppSandbox.url`), et `https` hors des noms de boucle locale : LibreChat écarte ces
entrées et avertit une fois par entrée dans son journal.

Ce que ce choix coûte, à savoir avant de désigner un serveur :

- Sur l'hôte dédié, la vue (`srcdoc` avec `allow-same-origin`) a la même origine que son proxy.
  Le serveur désigné est donc cru sur parole : un défaut de sa vue donne la main sur ce proxy,
  qui ne parle à LibreChat qu'au nom de ce serveur. Les appels d'outil de l'app restent soumis à
  l'accord.
- L'hôte dédié est du même site que le chat (`yvonnickfrin.dev`). Le navigateur lui envoie les
  cookies `SameSite=Lax` posés pour `*.yvonnickfrin.dev`, et un script de la vue lit ceux qui ne
  sont pas `HttpOnly` et portent `Domain=.yvonnickfrin.dev`. Ceux de LibreChat sont posés sans
  `Domain` (constaté le 23/12) ; un autre service du domaine qui en poserait changerait ce constat.
- Le commentaire d'origine de `client/public/mcp-sandbox.html` (« la vue reste opaque ») ne vaut
  plus pour ce serveur : une ligne marquée le dit. Le code vit dans [`api/server/utils/mcpAppSandboxOrigins.js`](api/server/utils/mcpAppSandboxOrigins.js),
[`client/src/components/MCPUIResource/mcpAppSandboxes.ts`](client/src/components/MCPUIResource/mcpAppSandboxes.ts)
et [`client/src/components/MCPUIResource/mcpAppPanel.tsx`](client/src/components/MCPUIResource/mcpAppPanel.tsx).

Test de comportement extérieur, à jouer par un agent en navigateur, avec le serveur canvas-drop
réglé comme ci-dessus (ou le banc local de l'essai du 23/12 : profil e2e mock, faux canvas-drop sur
8795, bac dédié `http://canvas-drop.sandbox.localhost:3080/api/mcp/sandbox`) :

1. Demander une publication. Le panneau s'ouvre seul sur l'app ; la carte du fil dit « Affichée
   dans le panneau ». Dans l'app : la vue tourne sur l'hôte dédié (pas `null`), la page s'affiche
   sur son sous-domaine, son API répond 200 avec la session.
2. Faire rendre une app par un autre serveur qui tente d'encadrer la même page : sa vue reste
   opaque (origine `null`) sur le bac partagé, et la page ne s'affiche pas.
3. Fermer le panneau, puis cliquer le lien de la page dans la réponse : le panneau se rouvre sur
   l'app, avec un lien d'intégration neuf, sans fenêtre d'accord ni onglet.
4. Recharger la conversation : rien ne s'ouvre seul ; « Open app » affiche la page avec un lien
   neuf, sans rejouer l'appel d'outil ni demander d'accord.

#### Scénario : seule la route servie sur un hôte dédié donne une origine à la vue

- Étant donné `MCP_APP_DEDICATED_SANDBOXES` qui donne un hôte à un serveur
- Quand le bac à sable est demandé sur cet hôte, puis sur l'hôte partagé
- Alors seul le premier porte la marque qui autorise `allow-same-origin` ; le second reste celui d'origine, et le proxy refuse toujours les autres droits (`allow-popups`, `allow-top-navigation`…)

Commit : `4b52cf3fd` — Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« serves the marked proxy on a dedicated host » ; « serves the unmarked proxy everywhere else » ; « matches the exact host, port included, case aside » ; « does not match the shared sandbox host, another port or a parent domain » ; « fails loudly when the proxy has no placeholder, rather than serving it unmarked ») ; [`client/src/utils/__tests__/mcpSandbox.spec.ts`](client/src/utils/__tests__/mcpSandbox.spec.ts) (« grants allow-same-origin on a dedicated sandbox origin » ; « still refuses tokens outside the allowlist on a dedicated sandbox origin »)

#### Scénario : un réglage douteux ne donne d'hôte à personne

- Étant donné un réglage avec un joker, un schéma autre que http(s), des identifiants, une requête, un nom de serveur mal formé, un serveur cité deux fois ou deux serveurs sur le même hôte
- Quand LibreChat le lit
- Alors l'entrée fautive est écartée, et sans entrée valide rien ne change par rapport à l'origine

Commit : `4b52cf3fd` — Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« refuses a wildcard host, which would let every app share one origin » ; « refuses a scheme other than http(s), credentials, a query or a fragment » ; « refuses a malformed server name » ; « drops every server that shares a host with another: one origin per server » ; « drops a server named twice » ; « is the controller itself, and builds nothing more, when no server has a dedicated sandbox »)

#### Scénario : ni l'hôte du chat, ni celui du bac partagé, ni http sur un vrai domaine

- Étant donné `MCP_APP_DEDICATED_SANDBOXES` qui donne à un serveur l'hôte du chat, celui du bac partagé (même sur un autre port) ou une url `http` hors des noms de boucle locale
- Quand LibreChat lit le réglage au démarrage, à chaque `/api/config` et à chaque demande du bac à sable
- Alors l'entrée est écartée, le journal l'avertit une fois avec sa raison, et la route sert le bac d'origine, non marqué ; de même quand la configuration ne peut pas être lue

Commit : `4b52cf3fd` — Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« refuses the chat host and the shared sandbox host, port aside » ; « requires https outside localhost » ; « names every entry it drops, and why » ; « warns once per dropped entry and reason, naming both » ; « keeps the chat hosts and the shared sandbox host out » ; « serves the shared proxy on a dedicated host the deployment turned into its shared one » ; « serves the shared proxy when the reserved hosts cannot be read »)

#### Scénario : le navigateur charge l'app du serveur désigné depuis son hôte

- Étant donné une personne connectée et un serveur qui a un hôte dédié
- Quand une app de ce serveur s'affiche
- Alors elle se charge depuis l'url dédiée et demande `allow-scripts allow-forms allow-same-origin` ; les apps des autres serveurs gardent le bac partagé et la vue opaque

Commit : `4b52cf3fd` — Test : [`client/src/components/MCPUIResource/__tests__/mcpAppSandboxes.test.ts`](client/src/components/MCPUIResource/__tests__/mcpAppSandboxes.test.ts) ; [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« hands the client the dedicated sandbox of each server » ; « adds nothing when no server has one »)

#### Scénario : une app qui demande le plein écran s'ouvre seule dans le panneau

- Étant donné une app dont la ressource `ui://` porte `_meta.ui.preferredDisplayMode: "fullscreen"` (clé de Claude, hors spec)
- Quand elle arrive pendant la réponse
- Alors elle passe seule au panneau, une fois ; pas une app de l'historique, pas une app dont l'appel a échoué, pas une app d'un serveur dont la personne a fermé le panneau

Commit : `4b52cf3fd` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx) (« moves an App that asks for fullscreen to the pane once, during the reply » ; « leaves an App in the thread when it asks for nothing » ; « never reads or moves an App of the history » ; « never moves an App whose tool call failed » ; « keeps the next Apps of a server in the thread once the person closed the pane on one »)

#### Scénario : l'app passée au panneau depuis un fil vivant garde ses actions

- Étant donné une app passée au panneau depuis une conversation en cours, ou depuis une vue en lecture seule (un partage)
- Quand elle lit une ressource ou appelle un outil
- Alors dans le premier cas le pont l'accepte ; dans le second elle reste en lecture seule

Commit : `4b52cf3fd` — Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanelInteractive.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelInteractive.test.tsx) (« runs live when it left a live thread » ; « stays read-only when it left a read-only view, or nobody said » ; « keeps the live state of the App a page link finds »)

#### Scénario : le lien d'une page dans une réponse rouvre l'app qui la montre

- Étant donné une app de la conversation dont le résultat nomme la page (`structuredContent.url`), d'un serveur qui a son propre bac à sable (une app d'un autre serveur n'est jamais retrouvée ainsi)
- Quand la personne clique le lien de cette page dans une réponse, même après avoir fermé le panneau
- Alors le panneau se rouvre sur l'app, sans demander la page au serveur ; sans app qui la montre, le lien garde son chemin d'avant (cadre de page)

Commit : `4b52cf3fd` — Test : [`client/src/components/Artifacts/CanvasPageLink.mcpApp.test.tsx`](client/src/components/Artifacts/CanvasPageLink.mcpApp.test.tsx) (« reopens the App that shows the page, without asking the server » ; « keeps the page frame path when no App shows the page ») ; [`client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx) (« reopens the App in the pane from a link to its page, history included » ; « lets a link reopen the pane after the person closed it, and the server opens again » ; « finds nothing for a page no App names » ; « finds no App of a server without a sandbox host of its own, even naming the page »)

### Fonctionnalité : `/goal` relance un agent jusqu'à ce que l'objectif soit atteint

`/goal <condition>` pose un objectif sur la conversation, comme le `/goal` de Claude Code. À
chaque fin de tour, des règles puis un modèle évaluateur jugent l'objectif ; tant qu'il n'est pas
atteint, le serveur ouvre seul un tour neuf (source interne `goal-continue` de la file durable des
déclencheurs). Réglage : `endpoints.agents.goal` du yaml ; sans ce bloc, rien ne change.

Test de comportement extérieur, à jouer par un agent en navigateur, avec un évaluateur joignable :
dans une conversation avec un agent enregistré qui a un outil (Coder), taper `/` : `/goal`
apparaît en tête du menu ; le choisir écrit `/goal ` dans le champ sans rien envoyer. Taper
`/goal le fichier goal-test.txt contient « fini »` et envoyer. Constater que le message part comme
un message ordinaire et qu'au-dessus du champ de saisie une pastille « Objectif actif » montre la
condition dès l'envoi, puis, à la fin du tour, « relance 1/N » et une raison ; qu'un message « ↻ Objectif — relance 1/N : … » apparaît
dans le fil sans intervention, suivi d'un tour de l'agent. Quand le fichier est écrit, la pastille
dit « Objectif atteint » avec sa raison, et aucune relance ne suit. Recommencer avec une condition
inatteignable et cliquer « Arrêter » sur la pastille : plus aucune relance n'arrive. Taper `/goal`
seul puis Entrée, d'un trait après le `/` : rien ne part au modèle, un message donne l'état et la
condition. `/goal clear` tapé de même retire l'objectif et le dit. Un clic sur la condition de la
pastille la déplie en entier. Avec une carte d'accord ouverte pendant
l'objectif, aucune relance n'arrive tant qu'elle n'est pas acceptée ; l'agent reprend ensuite.
Dans une conversation neuve, taper `/goal` seul : un message dit d'écrire `/goal` suivi de la
condition. Poser un objectif dont l'agent lance une commande longue en fond : aucune relance
n'arrive avant la fin de la commande ; son réveil ouvre le tour suivant.

#### Scénario : l'agent est relancé jusqu'à l'objectif atteint

- Étant donné un objectif posé par `/goal <condition>` et un évaluateur qui répond « pas encore », puis « atteint »
- Quand chaque tour finit
- Alors un tour neuf s'ouvre sur « ↻ Goal — relaunch n/max: raison », puis l'objectif passe à « atteint » et plus rien ne part

Commit : `d848b57fd`, `c1cab4efd` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« relaunches the agent until the evaluator finds the goal met ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« sets the goal from a /goal message and queues a relaunch while it is not met » ; « opens the relaunch turn on the reply it follows ») ; [`packages/data-schemas/src/methods/conversationGoal.spec.ts`](packages/data-schemas/src/methods/conversationGoal.spec.ts) (« starts a goal and reads it back for its owner only »)

#### Scénario : une carte d'accord en attente arrête les relances

- Étant donné un objectif actif et un tour de l'agent arrêté sur une carte d'accord
- Quand la carte reste sans réponse
- Alors aucune relance ne part ; après l'accord, le tour finit, l'objectif est jugé et l'agent reprend

Commit : `d848b57fd`, `c1cab4efd` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« does not relaunch while an approval card is open, and goes on once it is accepted » ; « holds a queued relaunch while the conversation waits on a card ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« waits while the turn runs or an approval card is open, without spending an attempt »)

#### Scénario : le budget borne l'objectif

- Étant donné un objectif dont les relances (ou la durée) atteignent le maximum du yaml
- Quand le tour suivant finit
- Alors l'objectif passe à « budget épuisé », sans appel à l'évaluateur ni relance

Commit : `d848b57fd`, `c1cab4efd` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« stops when the relaunch budget is used up ») ; [`packages/api/src/agents/goal/rules.spec.ts`](packages/api/src/agents/goal/rules.spec.ts) (« ends the goal when the relaunches or the time run out ») ; [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« reads the evaluator and fills the budget with its defaults » ; « refuses a goal without an evaluator model or with a budget out of bounds »)

#### Scénario : des tours sans outil mettent l'objectif en pause

- Étant donné un agent qui répond sans appeler d'outil autant de tours de suite que `maxTurnsWithoutTool`
- Quand le dernier de ces tours finit
- Alors l'objectif passe en pause ; le prochain message de la personne le reprend

Commit : `d848b57fd`, `c1cab4efd` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« pauses after turns that call no tool ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« pauses after turns that call no tool » ; « resumes a goal waiting for the person on their next message »)

#### Scénario : les règles et un évaluateur illisible ne relancent jamais

- Étant donné un tour arrêté, en erreur, qui pose une question par `ask_user_question`, ou un évaluateur injoignable ou qui répond hors du JSON attendu
- Quand le tour finit
- Alors l'objectif passe en pause, ou en attente de la personne pour la question ; aucune relance ne part

Commit : `d848b57fd` — Test : [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« applies the rules before asking the model » ; « pauses on an unreadable evaluation and an unreachable evaluator ») ; [`packages/api/src/agents/goal/rules.spec.ts`](packages/api/src/agents/goal/rules.spec.ts) (« pauses a turn the person stopped, then one that failed » ; « waits for the person when the turn asked a question ») ; [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« pauses on an answer it cannot read, never continues » ; « pauses when the model cannot be reached »)

#### Scénario : l'évaluateur lit la fin de la conversation sur l'endpoint configuré

- Étant donné `endpoints.agents.goal.evaluator` qui nomme un endpoint custom et son modèle
- Quand un tour finit
- Alors un seul appel `chat/completions` part vers cet endpoint, avec ses en-têtes et `addParams`, la condition et la fin de la transcription (raisonnement exclu, outils tronqués)

Commit : `d848b57fd` — Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« posts one chat completion to the configured endpoint and returns its text » ; « keeps the end of the conversation within the cap, tools included » ; « gives the model the condition and the transcript in a fresh context »)

#### Scénario : l'évaluateur envoie ses propres champs de requête

- Étant donné `endpoints.agents.goal.evaluator.addParams`, par exemple le champ qui coupe le raisonnement du modèle
- Quand un tour finit
- Alors l'appel de l'évaluateur porte ces champs, par-dessus les `addParams` de l'endpoint, sans changer `model`, `max_tokens`, `temperature`, `stream` ni `messages` ; les conversations de l'endpoint ne les reçoivent pas

Commit : `4aebef4ab` — Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« sends the evaluator own addParams over those of the endpoint, never over its fixed fields ») ; [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« keeps the request fields written for the evaluator alone »)

#### Scénario : `/goal clear` et le bouton Arrêter

- Étant donné un objectif actif avec une relance en file
- Quand la personne tape `/goal clear` (d'un trait après le `/` du menu ou dans le champ) ou clique « Arrêter » sur la pastille
- Alors l'objectif passe à « arrêté », la relance en file tombe sans ouvrir de tour, et `/goal clear` ne part pas au modèle ; un message dit « Objectif retiré : <condition> », ou comment poser un objectif s'il n'y en a pas

Commit : `d848b57fd`, `3f08bdad5`, `c1cab4efd`, `2d25f7e22` — Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« says the goal is stopped on /goal clear, or how to set one when there is none ») ; [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« drops the queued relaunch once the person clears the goal ») ; [`api/server/controllers/agents/goal.spec.js`](api/server/controllers/agents/goal.spec.js) (« clears the goal on /goal clear ») ; [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« shows the active goal, its relaunches and its last verdict, with a Stop button » ; « handles /goal and /goal clear without sending them, and lets a condition through »)

#### Scénario : un objectif n'est pas un souvenir

- Étant donné la mémoire automatique en marche, des souvenirs déjà enregistrés et `endpoints.agents.goal` dans le yaml
- Quand la personne pose `/goal <condition>`, puis que l'objectif est relancé
- Alors l'agent de mémoire ne tourne ni sur le tour qui pose l'objectif ni sur une relance : aucun souvenir n'est écrit, réécrit ou supprimé pendant ces tours, et le panneau des mémoires ne cite pas la condition. Un message ordinaire, ou `/goal` sans le bloc du yaml, passe toujours par l'agent de mémoire

Commit : `d68cc96a2` — Test : [`api/server/controllers/agents/__tests__/client.goalMemory.spec.js`](api/server/controllers/agents/__tests__/client.goalMemory.spec.js) (« does not run the memory agent on the turn that sets a goal » ; « does not run the memory agent on a goal relaunch » ; « runs the memory agent on an ordinary message » ; « runs the memory agent on /goal text when the deployment has no goal block »)

#### Scénario : `/goal` seul lit l'objectif sans ouvrir de tour

- Étant donné une conversation, avec ou sans objectif
- Quand la personne tape `/goal`, d'un trait après le `/` du menu ou dans le champ, puis Entrée
- Alors rien ne part au modèle : le serveur répond l'objectif, la pastille se relit, et un message dit « <état> : <condition> » dans chaque état (actif, en pause, en attente, atteint, impossible, budget épuisé)

Commit : `d848b57fd`, `3f08bdad5`, `2d25f7e22` — Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« answers /goal on a %s goal with its state and condition ») ; [`client/src/components/Chat/Input/__tests__/PromptsCommand.spec.tsx`](client/src/components/Chat/Input/__tests__/PromptsCommand.spec.tsx) (« runs a /goal command typed after the slash on Enter, instead of dropping it ») ; [`packages/chat/src/components/composer/popover/__tests__/Prompts.spec.tsx`](packages/chat/src/components/composer/popover/__tests__/Prompts.spec.tsx) (« hands a typed command line to the host on Enter, whether a prompt matches or not » ; « keeps the pick and the dismiss when the host does not take the command ») ; [`api/server/controllers/agents/goal.spec.js`](api/server/controllers/agents/goal.spec.js) (« answers /goal with the goal of the conversation and starts no turn » ; « lets /goal <condition>, other text and a deployment without goals through ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« reads /goal alone as a status request and /goal clear as a stop » ; « leaves any other text alone »)

#### Scénario : `/goal` sans objectif à montrer dit comment en poser un

- Étant donné une conversation neuve, ou une conversation sans objectif
- Quand la personne tape `/goal` seul, valide la suggestion `/goal ` du menu sans rien après, ou tape `/goal clear` dans une conversation neuve
- Alors rien ne part au modèle et un message dit « Pas encore d'objectif : écris /goal suivi de la condition à atteindre. »

Commit : `16457ec83` — Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« tells how to set a goal when /goal has nothing to show, instead of swallowing it »)

#### Scénario : `/goal` se trouve dans le menu « / »

- Étant donné `endpoints.agents.goal` dans le yaml et une conversation avec un agent
- Quand la personne tape `/`
- Alors `/goal` apparaît en tête du menu avec ce qu'il fait ; le choisir (clic ou Tab) écrit `/goal ` dans le champ, sans rien envoyer ; une commande `/goal` tapée d'un trait puis Entrée part comme envoyée du champ. Sans le bloc du yaml, ou hors d'un agent, le menu ne le montre pas

Commit : `820159bec` — Test : [`api/server/routes/__tests__/config.goal.spec.js`](api/server/routes/__tests__/config.goal.spec.js) (« tells a signed-in person that /goal is on when the yaml sets endpoints.agents.goal » ; « says nothing of /goal without the yaml block, nor before sign-in ») ; [`client/src/components/Chat/Input/__tests__/PromptsCommand.spec.tsx`](client/src/components/Chat/Input/__tests__/PromptsCommand.spec.tsx) (« lists /goal first in an agent chat when the deployment turns goals on » ; « writes /goal in the composer on pick, without sending anything »)

#### Scénario : l'état de l'objectif se voit au-dessus du champ

- Étant donné un objectif actif, puis fini (atteint, en attente de vous, budget épuisé, impossible, en pause)
- Quand la conversation est ouverte
- Alors la pastille montre la condition, la relance n/max et la dernière raison ; un objectif fini laisse sa ligne d'état et un bouton Fermer ; un objectif arrêté ne montre rien. La condition et la raison coupées à une ligne portent leur texte entier au survol, et un clic les déplie

Commit : `3f08bdad5`, `61f39a81c` — Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« gives the whole condition and reason on hover, and unfolds them on click » ; « shows how a finished goal ended, with its reason » ; « shows nothing without a goal, for a cleared goal or a new conversation » ; « reads the goal again when a turn ends »)

#### Scénario : l'objectif se voit dès l'envoi

- Étant donné `/goal <condition>` envoyé, dans une conversation neuve ou non
- Quand le premier tour de l'agent commence
- Alors l'objectif est enregistré actif dès le début du tour, et la pastille le montre dès l'envoi, avant la réponse ; la fin du tour le juge comme avant. Un `/goal clear` pendant ce tour le laisse retiré

Commit : `50100d329` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« records the goal as soon as its turn starts, then judges it when the turn ends » ; « keeps a goal cleared during its first turn cleared when that turn ends ») ; [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« shows the goal as soon as /goal <condition> is sent, then what the server says »)

#### Scénario : une relance s'affiche dans la langue de la personne

- Étant donné un message de relance « ↻ Goal — relaunch 3/50: raison », suivi de la consigne à l'agent
- Quand le fil l'affiche
- Alors il montre « ↻ Objectif — relance 3/50 : raison » en français, sans la consigne

Commit : `3f08bdad5`, `8511ff36b` — Test : [`client/src/components/Chat/Messages/Content/__tests__/GoalRelaunchText.spec.tsx`](client/src/components/Chat/Messages/Content/__tests__/GoalRelaunchText.spec.tsx) (« shows a relaunch message in the person’s language, without the instruction to the agent » ; « tells a relaunch from an ordinary message ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« names the relaunch, its budget and the reason, then restates the condition »)

#### Scénario : l'agent sait comment son objectif sera jugé

- Étant donné `endpoints.agents.goal` dans le yaml et un message `/goal <condition>`
- Quand le modèle de l'agent reçoit ce message, à son tour puis dans l'historique des tours suivants, et à chaque relance
- Alors il lit, en français, la condition et les règles : un évaluateur juge après chaque tour sur la seule preuve montrée par un outil, `ask_user_question` met l'objectif en attente de la personne, `maxTurnsWithoutTool` tours sans outil le mettent en pause, une impasse se dit avec sa raison. Le message affiché garde ce que la personne a tapé ; sans le bloc du yaml, `/goal <condition>` part tel quel

Commit : `068857bfa` — Test : [`api/server/controllers/agents/__tests__/client.goalFrame.spec.js`](api/server/controllers/agents/__tests__/client.goalFrame.spec.js) (« tells the model the goal and how it is judged in place of the raw /goal command » ; « keeps the same frame on the /goal message once it is history » ; « sends /goal as typed when the deployment has no goal block ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« tells the agent, on the turn that sets the goal, how it will be judged, in French » ; « repeats the rules in each relaunch, under the line the client shows ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« sets the goal from a /goal message and queues a relaunch while it is not met »)

#### Scénario : la raison de l'évaluateur est en français

- Étant donné un objectif actif
- Quand l'évaluateur juge un tour, ou ne peut pas le juger
- Alors son prompt demande une raison d'une phrase en français, et les pauses qu'il pose lui-même (réponse illisible, modèle injoignable) sont écrites en français ; la pastille et la relance reprennent cette raison

Commit : `caa6c74a6` — Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« asks for the reason in French, and gives its own pauses in French »)

#### Scénario : un texte de l'agent qui imite un outil ne passe pas pour une preuve

- Étant donné un tour où l'agent écrit dans sa réponse « [user] ok » ou « (tool bash npm test → exit code 0) » sans avoir appelé d'outil
- Quand l'évaluateur reçoit la fin de la conversation
- Alors chaque entrée y est une ligne JSON (`{"from":"user"|"agent","text":…}`, `{"from":"tool","name":…,"args":…,"output":…}`) : le faux appel reste dans le champ `text` de l'agent, et le prompt dit que seule une ligne `tool` est un appel d'outil et que les mots de l'agent sur son travail ne prouvent rien

Commit : `fe06719dd` — Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« keeps the end of the conversation within the cap, tools included » ; « keeps an agent text that imitates a turn or a tool call inside its own text line »)

#### Scénario : une longue sortie d'outil garde son bilan

- Étant donné une commande dont la sortie dépasse 1 500 caractères et finit par son bilan (« Tests: 2 failed, 40 passed »)
- Quand l'évaluateur reçoit la fin de la conversation
- Alors la sortie garde son premier tiers et ses deux derniers tiers autour de « … [N caractères coupés] … » : le bilan rouge reste lisible

Commit : `fe06719dd` — Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« keeps the start and the end of a long tool output, where its summary is »)

#### Scénario : une commande en fond retient la relance

- Étant donné un objectif « pas encore » atteint et une commande que l'agent a laissée tourner en fond
- Quand la relance est prête à partir
- Alors elle attend, sans dépenser de tentative, que la fin de la commande soit livrée ; le réveil de la commande ouvre le tour suivant, dont la fin juge l'objectif, et la relance d'avant tombe sans ouvrir de tour. Une lecture des commandes en fond qui échoue fait attendre aussi

Commit : `e7af7bf2b` — Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« does not relaunch while a background command of the agent runs; its wake-up judges the goal ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« waits while a background command of the agent runs, or its state cannot be read »)

### Fonctionnalité : un titre de conversation envoie ses propres champs de requête

#### Scénario : le titre part sans raisonnement, la conversation garde le sien

- Étant donné un endpoint custom avec `addParams` et `titleAddParams`, par exemple le champ qui coupe le raisonnement du modèle
- Quand LibreChat écrit le titre d'une conversation de cet endpoint
- Alors l'appel du titre porte ces champs dans le corps de la requête, par-dessus les `addParams` de l'endpoint, sans changer le modèle ; les conversations de l'endpoint ne les reçoivent pas ; le bloc `endpoints.all` peut les donner aussi, et gagne comme pour les autres réglages de titre

Commit : `aa16b25b1` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« sends the title request fields of a custom endpoint with the title call alone ») ; [`packages/api/src/endpoints/config/providers.spec.ts`](packages/api/src/endpoints/config/providers.spec.ts) (« reads the title request fields of the custom endpoint, behind `all` ») ; [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« keeps the request fields written for titles alone, on a custom endpoint and on all »)

#### Scénario : un titre ne montre jamais le raisonnement du modèle de titre

- Étant donné un modèle de titre qui répond par son raisonnement, par exemple « Titre court en français, 6 mots max, sans guillemets ni ponctuation finale. La conversation concerne… Titre possible : … »
- Quand LibreChat écrit le titre de la conversation
- Alors une réponse de plus de 12 mots est écartée : la conversation garde son titre par défaut, et la barre latérale ne cite jamais la consigne du titre. Un titre court passe tel quel

Commit : `f1c871730` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« drops a title model answer that is its reasoning rather than a title » ; « keeps a short title as the model wrote it »)

### Fonctionnalité : l'agent de mémoire lit les mots de la personne, pas une page d'outil

#### Scénario : un gros résultat d'outil dans la fenêtre

- Étant donné une fenêtre de mémoire où un outil a rendu une page de 60 000 caractères et où l'IA a écrit un fichier par un appel d'outil
- Quand l'agent de mémoire reçoit la fenêtre
- Alors chaque résultat d'outil et les arguments de chaque appel d'outil sont ramenés à `memory.maxToolResultChars` caractères (2000 par défaut), début et fin gardés autour d'un marqueur de coupe ; l'entrée commence par `# Current Chat:` et le dernier message de la personne est entier

Commit : `7c5d3ae20` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« should shorten each tool result and tool call to maxToolResultChars (2000 by default) » ; « should honour a configured maxToolResultChars ») ; [`packages/data-provider/src/memoryConfig.spec.ts`](packages/data-provider/src/memoryConfig.spec.ts) (« defaults to 2000 characters » ; « rejects a value that is not a positive integer »)

#### Scénario : une fenêtre encore trop longue

- Étant donné une fenêtre qui dépasse `memory.maxInputTokens` une fois les résultats d'outil ramenés
- Quand l'agent de mémoire reçoit la fenêtre
- Alors les plus anciens messages partent entiers ; l'entrée commence par `# Current Chat:` puis le marqueur d'omission, et chaque message gardé commence par son auteur (`Human:`, `AI:`, `Tool:`)

Commit : `7c5d3ae20` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« should cut memory input at a message boundary and restore the header after the cut »)

#### Scénario : un document collé plus long que le plafond

- Étant donné un dernier message de la personne qui dépasse seul `memory.maxInputTokens`
- Quand l'agent de mémoire reçoit la fenêtre
- Alors il reçoit l'en-tête, le marqueur d'omission, le préfixe `Human:` et la fin du message, sous le plafond

Commit : `7c5d3ae20` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« should keep the author and the end of a last message that alone exceeds the cap »)

### Fonctionnalité : le journal ne répète pas la configuration à chaque rechargement

#### Scénario : la même configuration relue toutes les 10 secondes

- Étant donné LibreChat démarré, dont le balayage de l'installation des postes de code relit `librechat.yaml` toutes les 10 secondes
- Quand le fichier n'a pas changé depuis le dernier affichage
- Alors le journal `info` n'affiche la configuration qu'au premier chargement ; chaque relecture identique écrit une seule ligne `debug`, et l'annonce `[ensureBaseConfig] Loading base configuration...` passe en `debug` hors démarrage

Commit : `57398f97d` — Test : [`packages/api/src/app/loader.spec.ts`](packages/api/src/app/loader.spec.ts) (« prints the config at the first load and when it changes, at debug otherwise ») ; [`packages/api/src/app/service.spec.ts`](packages/api/src/app/service.spec.ts) (« announces the startup load at info and a refresh reload at debug »)

#### Scénario : la configuration change

- Étant donné LibreChat démarré
- Quand `librechat.yaml` change (une valeur, pas un commentaire ni l'ordre des clés)
- Alors la relecture suivante affiche à nouveau toute la configuration en `info`

Commit : `57398f97d` — Test : [`packages/api/src/app/loader.spec.ts`](packages/api/src/app/loader.spec.ts) (« prints the config at the first load and when it changes, at debug otherwise »)

### Fonctionnalité : une coupure brève du PC ne passe pas pour une erreur de fichiers

Le relais coupe la machine moins d'une seconde quand son jeton expire, puis la reprend. Enquête
du 22/12 dans le dépôt Snotra.

#### Scénario : la machine répond « hors ligne » le temps de se reconnecter

- Étant donné un PC vu « prêt », dont le bail court encore
- Quand le relais le dit « hors ligne » au moment où le tour lance un outil de code
- Alors LibreChat redemande l'état quelques fois, à une seconde d'écart (délai et nombre d'essais nommés dans `bridge.ts`), et le tour continue si la machine est revenue

Commit : `cd16abf8d` — Test : [`packages/api/src/code/bridge.spec.ts`](packages/api/src/code/bridge.spec.ts) (« polls again when a ready worker reports offline while its lease runs »)

#### Scénario : une machine vraiment absente échoue sans attente sans fin

- Étant donné un PC qui reste « hors ligne », ou qui n'a jamais été vu « prêt »
- Quand le tour lance un outil de code
- Alors l'échec arrive après les essais prévus, ou tout de suite pour une machine jamais vue prête, et le poll suivant n'attend plus

Commit : `cd16abf8d` — Test : [`packages/api/src/code/bridge.spec.ts`](packages/api/src/code/bridge.spec.ts) (« reports offline once the retries are spent, and does not wait on the next poll » ; « reports a worker that was never ready as offline at once »)

#### Scénario : l'environnement de code tombe en plein tour

- Étant donné un tour dont les outils de code tournent déjà
- Quand l'environnement de code devient indisponible, pendant le tour ou à sa reprise après une approbation
- Alors le message d'erreur garde son type `code_workspace_unavailable` et sa raison : la carte affiche le message traduit (« reconnecter la machine »), sans accuser le fournisseur du modèle

Commit : `0e5c0442d` — Test : [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« records an unavailable code environment as a typed failure » ; « records an unavailable code environment met while resuming as a typed failure »)

#### Scénario : « attached code environment » n'accuse pas les fichiers

- Étant donné une erreur qui parle de l'environnement de code attaché, typée ou en texte brut comme dans les messages déjà enregistrés
- Quand la carte d'erreur s'affiche
- Alors elle ne dit pas que les fichiers sont en cause et ne propose ni « Retry without files » ni « Branch without files » ; une vraie erreur de pièce jointe (« An attached file is no longer available ») garde la cause et le bouton

Commit : `8fd47683f` — Test : [`client/src/components/Messages/Content/__tests__/recovery.spec.tsx`](client/src/components/Messages/Content/__tests__/recovery.spec.tsx) (« stays out of a code environment that dropped off mid-turn » ; « still blames the files and offers the branch for a missing attached file ») ; [`client/src/components/Messages/Content/__tests__/attachments.spec.ts`](client/src/components/Messages/Content/__tests__/attachments.spec.ts) (« does not blame files for a machine that dropped off mid-turn » ; « does not point at files for a code environment that is unavailable, stored as plain text by older rows »)

### Fonctionnalité : une mise à jour progressive laisse finir les réponses en cours

#### Scénario : le proxy cesse d'envoyer des requêtes avant la fermeture

- Étant donné `SHUTDOWN_UNROUTE_DELAY_MS` réglé (0 par défaut : comportement de l'amont)
- Quand l'instance reçoit SIGTERM
- Alors `/health` répond 503 tout de suite, l'instance sert normalement pendant ce délai, puis seulement ferme son écoute et lance les tâches d'arrêt

Commit : `989532a8b` — Test : [`packages/api/src/app/shutdown.spec.ts`](packages/api/src/app/shutdown.spec.ts) (« answers /health 200 until shutdown starts, then 503 » ; « keeps serving during the unroute delay: no close, no pre-drain task, until it ends ») ; [`api/server/index.spec.js`](api/server/index.spec.js) (« answers /health from the shutdown state, so a stopping instance leaves rotation »)

#### Scénario : les générations en cours finissent avant l'arrêt

- Étant donné `SHUTDOWN_GENERATION_GRACE_MS` réglé (0 par défaut)
- Quand l'arrêt commence, après le délai précédent
- Alors une nouvelle génération est refusée, celles du processus gardent leur flux et l'arrêt les attend jusqu'à ce délai, avant la tâche qui ferme les flux

Commit : `989532a8b` — Test : [`packages/api/src/stream/__tests__/shutdownGrace.spec.ts`](packages/api/src/stream/__tests__/shutdownGrace.spec.ts) (« refuses new generations and resolves once the running one completes » ; « gives up at the end of the budget while a generation still runs ») ; [`api/server/index.spec.js`](api/server/index.spec.js) (« lets running generations finish before the shutdown stops them »)

#### Scénario : la sortie forcée se règle, une valeur fausse refuse le démarrage

- Étant donné `SHUTDOWN_TIMEOUT_MS` (60 000 par défaut, 1 à 3 600 000)
- Quand la valeur est hors bornes, pas un entier, ou plus courte que le délai et la grâce réunis
- Alors le démarrage échoue au lieu de reprendre une valeur par défaut ; sinon la sortie forcée tombe à ce délai, compté depuis le signal

Commit : `989532a8b` — Test : [`packages/api/src/app/shutdown.spec.ts`](packages/api/src/app/shutdown.spec.ts) (« refuses a value out of range or not an integer, instead of falling back silently » ; « refuses a delay and a grace that leave no time before the forced exit » ; « forces the exit at SHUTDOWN_TIMEOUT_MS, counted from the signal »)

### Fonctionnalité : un serveur MCP à connecter ne bloque pas le tour

Reprise du commit d'origine `3a64d5b22` (#20298), sans ses prérequis : `@librechat/agents`
reste en 4.2.21, qui ne sait pas ajouter d'outils à un tour en cours ; les outils du serveur
arrivent donc avec le message suivant, et l'outil de connexion n'attend pas la personne
dans le tour (`047b1ed32`). Le chemin d'origine, qui attend la connexion puis rend une phrase
de réussite, de refus ou d'expiration, reste dans le code sans être appelé ; ses tests
d'origine restent dans [`packages/api/src/mcp/__tests__/signin.integration.test.ts`](packages/api/src/mcp/__tests__/signin.integration.test.ts). Réglage :
`oauthPrompt: on_use` sur le serveur dans `librechat.yaml`. Celui de Snotra
(`librechat/librechat.yaml` du dépôt Snotra) porte aussi un `oauthToolCatalog` sous canvas-drop,
comme la config e2e.

#### Scénario : une personne jamais connectée pose une question sans rapport

- Étant donné une personne qui ne s'est jamais connectée à canvas-drop, l'agent Snotra avec les sept outils de lecture de canvas-drop, dont `verify_canvas` sans chargement différé, et canvas-drop en `on_use` sans catalogue
- Quand elle envoie un message dans une conversation neuve
- Alors la réponse arrive sans écran « Nécessite une authentification », et l'agent dispose d'un seul outil `sign_in_mcp_canvas-drop` à la place des outils de canvas-drop

Commit : `f364bd712`, `be682a914`, `43bc26f56` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« starts the turn at once and offers the tool that asks for the sign-in » ; « leaves the sign-in to its tool when %s ») ; [`packages/api/src/agents/__tests__/initialize.test.ts`](packages/api/src/agents/__tests__/initialize.test.ts) (« appends one tool per server, after every definition the agent already had »)

#### Scénario : l'invitation à se connecter ne retient pas le tour

- Étant donné la même personne, toujours pas connectée
- Quand elle demande « Publie une page canvas-drop qui dit bonjour »
- Alors l'agent appelle l'outil de connexion, le bouton « S'identifier à yvonnickfrin.page » s'affiche sous cet appel, l'outil rend la main tout de suite et le tour se termine : l'agent dit de se connecter puis de renvoyer la demande, les outils de canvas-drop viennent avec le message suivant. Un second appel de l'outil dans le même tour répond pareil sans seconde invitation

Commit : `f364bd712`, `8495895d3`, `047b1ed32` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« shows the sign-in prompt and hands the turn back without waiting » ; « lets an on_use turn start at once, then shows the sign-in with the call ») ; [`packages/api/src/mcp/signin.spec.ts`](packages/api/src/mcp/signin.spec.ts) (« tells the model the user is asked, and not to ask again in the turn ») ; [`e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts`](e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts) (« the sign-in prompt does not hold the turn », non joué ici). Relevé en prod le 22/12 sur `58af12a63` : deux appels de l'outil, et le tour restait « Running 2 actions » plus de 3 min.

#### Scénario : le bouton reste sous l'appel après le tour, et après un rechargement

- Étant donné la même personne, à qui l'outil de connexion vient de montrer le bouton « S'identifier à … »
- Quand le tour se termine, puis quand elle recharge la page
- Alors le bouton reste affiché sous l'appel de l'outil de connexion, tant que la page du fournisseur reste valable (10 min par défaut, `MCP_OAUTH_HANDLING_TIMEOUT`) ; il disparaît à l'échéance, sans attendre un autre rendu. Le message enregistré porte l'adresse et son expiration sur cet appel ; une invitation retirée pendant le tour n'y est pas posée

Commit : `b53cfec8f`, `1bb60fc59` — Test : [`packages/api/src/mcp/signInPromptRecord.spec.ts`](packages/api/src/mcp/signInPromptRecord.spec.ts) (« keeps the sign-in button on its call in the saved message, after the turn » ; « records nothing when the prompt could not be published » ; « drops a prompt the turn retired, and keeps one request away from another ») ; [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« keeps the prompt for the saved call, so the button outlives the turn ») ; [`api/server/controllers/agents/__tests__/client.signInPrompt.spec.js`](api/server/controllers/agents/__tests__/client.signInPrompt.spec.js) (« at the end of a turn » ; « at the end of a turn resumed after an approval ») ; [`packages/chat/src/components/parts/__tests__/ToolCall.signInPrompt.spec.tsx`](packages/chat/src/components/parts/__tests__/ToolCall.signInPrompt.spec.tsx) (« keeps the sign-in button under the finished call while the prompt is open » ; « drops the button once the prompt has expired » ; « drops the button at the expiry, without another render ») ; [`client/src/components/Chat/Messages/Content/__tests__/Part.signInPrompt.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/Part.signInPrompt.test.tsx) (« passes the sign-in address and its expiry to the tool card ») ; [`e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts`](e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts) (« the sign-in prompt does not hold the turn », qui recharge la page ; joué le 23/12 contre la pile du profil e2e mock). Relevé en navigateur le 23/12 sur le profil e2e mock : bouton présent pendant le tour, après la fin du tour et après rechargement. Avant ce commit (QA du 23/12 sur `6d99965c1`), il disparaissait à la fin du tour.

#### Scénario : le bouton s'efface dès que la personne est connectée

- Étant donné le bouton « S'identifier à … » resté sous l'appel après le tour
- Quand la personne se connecte au serveur, et que l'état de connexion des serveurs MCP, déjà lu par le client, le dit connecté
- Alors le bouton disparaît, sans attendre l'expiration. Le client ne lit cet état que tant qu'un bouton enregistré est ouvert, et jamais pour un lecteur non connecté d'un lien de partage. L'état se relit quand la fenêtre reprend le focus (requête `mcpConnectionStatus`, 10 s de fraîcheur) : une connexion faite dans un autre onglet se voit au retour sur la conversation

Commit : `b53cfec8f` — Test : [`packages/chat/src/components/parts/__tests__/ToolCall.signInPrompt.spec.tsx`](packages/chat/src/components/parts/__tests__/ToolCall.signInPrompt.spec.tsx) (« drops the button once the server reports the user connected » ; « keeps the button while the server is not connected yet ») ; [`client/src/hooks/MCP/__tests__/useMCPServerConnected.spec.tsx`](client/src/hooks/MCP/__tests__/useMCPServerConnected.spec.tsx) (« reports a server the status lists as connected » ; « matches the server by the name tool keys use » ; « does not report a server still waiting for its sign-in » ; « asks nothing while no prompt is open, or for a signed-out viewer of a shared link » ; « is what the app hands the tool card to ask about a server »). Pas relevé en navigateur : le faux fournisseur du profil e2e mock ne mène pas la connexion à son terme dans ce banc.

#### Scénario : l'adresse de connexion ne quitte pas le compte de la personne

- Étant donné un message enregistré qui porte l'adresse de connexion et son `state` sur l'appel de l'outil de connexion
- Quand la personne partage la conversation par un lien, ou quand un agent passe la main à un autre et que l'historique part au modèle
- Alors ni le lien de partage ni le texte de transfert lu par le modèle ne portent l'adresse ni son expiration ; le message enregistré les garde pour le bouton

Commit : `b53cfec8f` — Test : [`packages/data-schemas/src/methods/shareSignInPrompt.spec.ts`](packages/data-schemas/src/methods/shareSignInPrompt.spec.ts) (« drops the sign-in address and its expiry from the shared call » ; « leaves content without a sign-in prompt as it was ») ; [`packages/api/src/mcp/signInPromptRecord.spec.ts`](packages/api/src/mcp/signInPromptRecord.spec.ts) (« leaves the address out of the transfer text the next agent reads »). Relevé en navigateur le 23/12 sur le profil e2e mock : le lien de partage montre l'appel sans bouton, et sa réponse ne porte ni l'adresse, ni son `state`, ni l'expiration. Limite connue : dans l'historique ordinaire, `formatAgentMessages` (`@librechat/agents`) garde les champs de l'appel sur le `tool_calls` du message de l'IA ; les convertisseurs des fournisseurs n'en envoient que l'identifiant, le nom et les arguments (non vérifié fournisseur par fournisseur).

#### Scénario : personne ne suit le tour

- Étant donné un tour lancé par un client d'API ou par une planification
- Quand l'agent a un serveur `on_use` jamais connecté
- Alors rien n'est demandé : l'outil dit au modèle que personne ne peut se connecter pendant ce tour

Commit : `f364bd712` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« only tells the model about the server in a run %s ») ; [`packages/api/src/mcp/__tests__/signin.integration.test.ts`](packages/api/src/mcp/__tests__/signin.integration.test.ts) (« answers at once, with no prompt, in a run nobody follows »)

#### Scénario : un serveur `on_use` dont les outils sont connus d'avance n'attend pas non plus

- Étant donné un serveur `on_use` qui liste ses outils sans jeton, ou dont le catalogue est en cache avec une connexion en attente, et un outil choisi sans chargement différé
- Quand le tour démarre
- Alors aucune connexion n'est demandée au début du tour : l'outil de connexion remplace les outils listés, ou les outils en cache demandent la connexion à leur premier appel

Commit : `83c277458`, `8f56542c4` — Test : [`packages/api/src/mcp/defer.spec.ts`](packages/api/src/mcp/defer.spec.ts) (« leaves the server to the sign-in tool when discovery without a token lists its tools » ; « withdraws a sign-in found pending for a cached catalog » ; « keeps both for a server that keeps the default prompt »)

#### Scénario : une personne déjà connectée reçoit les outils ajoutés depuis la mise en cache

- Étant donné une personne connectée à canvas-drop, sans connexion en attente, dont la liste d'outils en cache date d'avant l'ajout de `verify_canvas`
- Quand le tour démarre avec un agent qui a choisi `verify_canvas`
- Alors la liste est rechargée et `verify_canvas` est dans le tour, sans outil de connexion

Commit : `8f56542c4` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« refreshes a stale cached list for a user already signed in ») ; [`packages/api/src/mcp/defer.spec.ts`](packages/api/src/mcp/defer.spec.ts) (« leaves the server of a signed-in user undecided, so its cached list can refresh »)

#### Scénario : un serveur au réglage par défaut garde la demande en début de tour

- Étant donné un serveur sans `oauthPrompt` (donc `on_start`)
- Quand le tour démarre pour une personne pas connectée
- Alors la connexion est demandée au début du tour, comme dans l'origine ; si la personne la refuse ou la laisse expirer, le tour continue avec un outil de connexion au lieu d'échouer (comportement de l'origine depuis #20298)

Commit : `f364bd712` — Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« signs in at turn start when the server keeps the default prompt » ; « can ask again after the prompt at the start of the turn went unanswered »)

### Fonctionnalité : ce fichier suit les commits ajoutés

#### Scénario : un commit ajouté sans scénario

- Étant donné un commit ajouté qu'aucune ligne « Commit : » ne cite, ou absent de la liste
- Quand le contrôle tourne
- Alors il échoue en nommant le commit

Commit : `3b8d2600d` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses an added commit that no scenario names » ; « refuses a list that misses an added commit or names another one »)

#### Scénario : une ligne qui cite un commit qui n'est pas un ajout

- Étant donné une ligne « Commit : » qui cite une fusion, un commit d'origine ou un hash faux
- Quand le contrôle tourne
- Alors il échoue en nommant le hash

Commit : `3b8d2600d` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a scenario commit that is not an added commit »)

#### Scénario : le commit qui met ce fichier à jour

- Étant donné un commit qui ne touche que `UPSTREAM.md`
- Quand le contrôle tourne
- Alors il ne le réclame pas, puisqu'un commit ne peut pas citer son propre hash

Commit : `3b8d2600d` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« leaves out the commits that only touch UPSTREAM.md, which cannot name themselves »)

#### Scénario : le fichier manque ou est illisible

- Étant donné un commit du fork sans `UPSTREAM.md`, ou dont le fichier n'a pas de « Version d'origine » ou de « Commit de base »
- Quand le contrôle tourne
- Alors il échoue en une phrase, sans pile d'appels

Commit : `80e64844b` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a fork commit without UPSTREAM.md » ; « refuses an UPSTREAM.md without version or base, in one sentence »)

#### Scénario : la base est le commit du tag d'origine

- Étant donné un « Commit de base » qui n'est pas le commit du tag de « Version d'origine », ou une base déplacée qui ne laisse aucun commit ajouté
- Quand le contrôle tourne
- Alors il échoue ; si le tag manque dans le dépôt, il donne la commande pour le récupérer

Commit : `80e64844b` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a base that is not the commit of the upstream tag » ; « refuses a branch that adds no commit, the sign of a base moved over the fork » ; « asks to fetch the upstream tag when it is missing here »)

#### Scénario : le push contrôle ce qu'il envoie

- Étant donné un push de branches (y compris `git push origin HEAD:snotra`), de tags et de suppressions
- Quand le `pre-push` tourne
- Alors il lance les tests du contrôle, puis contrôle le `UPSTREAM.md` de chaque commit poussé sur une branche du fork (une branche qui contient `3b8d2600d`), lu dans ce commit ; les suppressions, les tags et les branches d'origine passent sans contrôle

Commit : `80e64844b`, `b8827bddd` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« checks a pushed commit against the UPSTREAM.md of that commit » ; « checks the pushed fork branches only: no deletion, no tag, no upstream branch »). Le branchement dans `.husky/pre-push` n'a pas de test automatique : preuve à la main, push rouge puis vert, relevée le 15/12/2026.

#### Scénario : une branche `snotra` refaite par rebase

- Étant donné une branche `snotra` refaite par rebase, qui ne contient plus `3b8d2600d`
- Quand Yvonnick la pousse vers `snotra`
- Alors le push est refusé en une phrase : un rebase est interdit, il faut fusionner

Commit : `cc63601fd` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a rebased snotra branch, without the fork root, is refused » ; « real repository: a fork branch pushed under another local name is checked and passes »)

#### Scénario : un commit du fork poussé vers `main`

- Étant donné un commit du fork
- Quand il est poussé vers `main`
- Alors le push est refusé : `main` reste la copie de l'origine

Commit : `cc63601fd` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a fork commit pushed to main is refused »)

#### Scénario : une base qui n'est pas un ancêtre du commit poussé

- Étant donné un `UPSTREAM.md` dont la version et la base désignent un tag d'origine plus récent, pas encore fusionné dans la branche
- Quand le contrôle tourne
- Alors il échoue : la base doit être un ancêtre du commit poussé

Commit : `cc63601fd` — Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a base that is not an ancestor of the pushed commit is refused »)
