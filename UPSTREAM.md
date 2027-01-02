# UPSTREAM — ce que le fork Snotra ajoute à LibreChat

Ce fichier est le carnet de la branche `snotra` du fork `frinyvonnick/LibreChat`. Il dit d'où
la branche part, comment elle suit l'amont, et ce que chaque fonctionnalité ajoutée change, vu
de l'extérieur, avec le test qui le prouve. Le carnet est juge : le code d'une fonctionnalité
peut se refaire, ses scénarios restent. La raison de chaque changement est dans son message de
commit ; ce fichier ne la répète pas, et il ne cite aucun hash de commit.

Un contrôle le tient à jour : [`scripts/snotra-upstream.mts`](scripts/snotra-upstream.mts),
lancé avec ses tests par le `pre-push` ([`.husky/pre-push`](.husky/pre-push)) sur chaque commit
poussé qui porte ce fichier, et sur tout push vers `snotra`. Il lit ce fichier dans le commit
poussé et refuse :

- un fichier absent, ou sans ligne « Commit de base » ;
- une base qui n'est sur aucune branche `main` d'un dépôt distant, qui n'est pas un ancêtre du
  commit poussé, ou qui n'est pas le dernier commit de `main` de l'amont que la branche contient ;
- une branche qui n'ajoute aucun commit depuis la base ;
- un commit ajouté (lu par `git log --first-parent` depuis la base) sans ligne
  `Snotra-Feature: <slug>`, ou avec plusieurs ; une fusion qui en porte une ;
- une fonctionnalité nommée par un commit sans section ici, ou une section qu'aucun commit ne
  nomme ;
- une section sans ligne « Slug : », sans scénario, un scénario sans ligne « Test : » qui cite
  un fichier, un fichier cité absent du commit poussé, un hash de commit dans ce fichier ;
- un push vers `snotra` qui n'est pas une avance de la branche distante (rebase ou push en
  force : des commits déjà poussés seraient perdus) ;
- un commit du fork poussé vers `main`.

À la main : `node scripts/snotra-upstream.mts` contrôle `HEAD`.

## 1. D'où on part

- Dépôt d'origine : [danny-avila/LibreChat](https://github.com/danny-avila/LibreChat), branche
  `main`.
- Commit de base : `f445c04b73675af84b80c66b4fa9c62a919620a8`
- Date du commit de base : 19/12/2026 (« 🌍 i18n: Update translation.json with latest
  translations (#20704) ») ; branche refaite sur cette base le 23/12/2026, à partir de la prod du jour.
  Cette montée part avec un commit Snotra fait à la main (réglages `snotra.goal` et
  `snotra.shutdownResume`, endpoints Qwen4-titres et Qwen4-evaluateur, version de base
  `main-20261219-f445c04b7` dans le Dockerfile de la charte) : son push porte
  `Snotra-Deploy: manual`, et le job « Bump Snotra » laisse Snotra intact.

La base n'est plus le commit d'un tag `vX.Y.Z` : la branche suit `main` de l'amont. C'est le
dernier commit de `main` de l'amont que la branche contient ; une fusion de l'amont la déplace.

L'image Docker tirée de cette branche porte l'étiquette `<base>-snotra-<12 caractères du sha>`,
où `<base>` est le tag `vX.Y.Z` du commit de base s'il en a un, sinon
`main-<date du commit de base, UTC, AAAAMMJJ>-<9 caractères de son sha>`. Détail en tête de
[`.github/workflows/snotra-image.yml`](.github/workflows/snotra-image.yml).

## 2. Comment on monte

### Trois branches

- `main` du fork reste la copie de `main` de l'amont ; le contrôle refuse d'y pousser un commit
  du fork.
- `snotra-next`, la branche d'intégration, suit `main` de l'amont par petites fusions (chaque
  semaine, ou dès qu'un conflit paraît).
- `snotra`, la prod, ne bouge que sur décision d'Yvonnick : on y promeut `snotra-next`. Un push
  vers `snotra` part en production (job « Bump Snotra » de l'image).

### Le contrôle de nuit

Chaque nuit, le workflow « Snotra upstream watch »
([`.github/workflows/snotra-upstream-watch.yml`](.github/workflows/snotra-upstream-watch.yml))
lance [`scripts/snotra-upstream-watch.mts`](scripts/snotra-upstream-watch.mts) : il récupère
`main` de l'amont, le fusionne en mémoire avec `snotra`, la prod et la branche par défaut du fork
(`git merge-tree`, sans copie de
travail ni modèle), compare les fichiers en conflit à ceux de la nuit d'avant, et nomme les
commits de l'amont qui ont touché chaque nouveau fichier en conflit. Il suit de même la version
de `@librechat/agents` épinglée par `package-lock.json`, chez l'amont et sur la branche. Il
n'écrit un rapport que quand quelque chose change, et ne pousse rien.

### Fusionner l'amont dans `snotra-next`

1. `git fetch https://github.com/danny-avila/LibreChat.git main:refs/remotes/upstream/main`.
2. Sur `snotra-next` : `git merge upstream/main`. Dans cette fusion, résoudre les conflits et
   mettre à jour la ligne « Commit de base » (et sa date) de ce fichier, rien d'autre.
3. Toute adaptation d'une fonctionnalité à la nouvelle forme du code va dans son propre commit,
   après la fusion, avec la ligne `Snotra-Feature` de la fonctionnalité.
4. `node scripts/snotra-upstream.mts`, puis les tests cités par les scénarios touchés.

### Refaire la branche sur une nouvelle base

Quand les fusions ne suffisent plus (ou à une montée décidée), chaque fonctionnalité redevient
**un** commit sur la nouvelle base :

1. Une branche de travail partie du commit de base choisi sur `main` de l'amont.
2. Pour chaque fonctionnalité, ses commits sur l'ancienne branche se lisent par
   `git log --first-parent --grep='^Snotra-Feature: <slug>$' <ancienne base>..snotra`. On monte
   les **trois barreaux**, dans l'ordre, le carnet restant juge dans les trois cas :
   1. les commits se rejouent tels quels (`git cherry-pick -n`) → leurs tests, rien d'autre ;
   2. ils cassent sur des lignes d'appel ou un registre → on replace les coutures dans la
      nouvelle forme du code, puis les tests et les scénarios ;
   3. le code de l'amont a disparu ou changé de forme → on recode de zéro contre les scénarios.
3. Un commit par fonctionnalité, avec sa ligne `Snotra-Feature: <slug>`. Ce fichier appartient
   à la fonctionnalité `upstream-tracking`.
4. Rattacher l'ancienne histoire sans push en force : `git merge -s ours snotra`, depuis la
   branche refaite. L'arbre reste celui de la branche refaite, l'ancienne `snotra` devient un
   ancêtre (second parent, que le contrôle ne relit pas), et le push vers `snotra` est une
   avance simple. Cette fusion ne porte pas de ligne `Snotra-Feature`.
5. `node scripts/snotra-upstream.mts`, puis tous les tests cités.

### Ajouter un besoin : l'échelle de placement

Avant d'écrire un patch dans le fork, descendre dans l'ordre, et dire dans le message du commit
pourquoi les barreaux d'avant ne suffisaient pas :

1. un réglage (`librechat.yaml`, variable d'environnement) ;
2. un point d'extension, hors du fork : outil MCP, MCP App, plugin (skills, hooks `Stop`,
   `UserPromptSubmit`, `PreToolUse`…), hook d'approbation du yaml, API des agents, image `brand` ;
3. une proposition à l'amont, avec une reprise temporaire chez nous ;
4. un patch du fork, dans nos fichiers, avec une ligne d'appel.

Un patch du fork : son commit porte `Snotra-Feature: <slug>` ; la section de sa fonctionnalité
(nouvelle ou existante) gagne ses scénarios dans le même commit, chacun avec son test.

### Les coutures

Ce qui reste dans le fork vit dans nos fichiers ; dans un fichier de l'amont, seulement une ligne
d'appel, ou le plus petit bloc possible.

- Notre logique : `packages/api/src/snotra/…`, `packages/data-provider/src/snotra/…`,
  `client/src/snotra/…`, ou un fichier à nous déjà existant.
- Nos réglages : sous la clé `snotra:` de `librechat.yaml`, schéma strict dans
  `packages/data-provider/src/snotra/config.ts`, lu côté serveur par `appConfig.config.snotra`.
- Nos traductions : `client/src/locales/snotra/en.json` et `fr.json`.
- Nos tests : dans nos fichiers de test (`*.snotra.spec.*` ou fichiers à nous), sauf pour un
  correctif candidat à l'amont, dont le test reste dans le fichier de test de l'amont pour être
  proposable tel quel.

Une ligne d'appel peut se replacer au mauvais endroit sans conflit visible : seul un scénario
joué le voit.

## 3. Les fonctionnalités

Une « Fonctionnalité » par ajout visible, avec son slug, celui des lignes `Snotra-Feature` de
ses commits. Chaque « Scénario » se lit de l'extérieur : ce que voit la personne, ou ce que
reçoit le modèle. Sous chaque scénario, la ligne « Test : » cite le ou les fichiers de test qui
le prouvent ; un scénario sans fichier de test est refusé. Ce que le test ne couvre pas (la
prod, le boîtier) se dit « non vérifié » sur la même ligne, après le fichier, avec ce qu'il
faudrait faire.

### Fonctionnalité : une pièce jointe arrive sur le PC dans le dossier de sa conversation

Slug : attachment-conversation-folder

Le chemin suit la spec du dépôt Snotra, `docs/reference/spec-pieces-jointes-code-machine.md` ; la
machine refuse tout import hors de `.snotra/attachments/`.

#### Scénario : un fichier joint à une conversation de l'agent Coder

Repris tel quel.

- Étant donné une conversation sur un environnement de code attaché (le PC) et un fichier joint
- Quand le tour démarre
- Alors le fichier est copié sous `.snotra/attachments/<conversation>/<nom>`, le dossier porte un `.gitignore` `*`, et le modèle reçoit ce chemin

Test : [`packages/api/src/code/attachments.spec.ts`](packages/api/src/code/attachments.spec.ts) (« copies chat files into .snotra/attachments/<conversation> and lists their workspace paths »)

#### Scénario : une conversation sans identifiant utilisable

Repris tel quel.

- Étant donné une conversation nouvelle, ou un identifiant qui n'est pas un seul segment portable (`../elsewhere`, `nul`)
- Quand le tour copie la pièce jointe
- Alors elle va à la racine de `.snotra/attachments/`, jamais ailleurs

Test : [`packages/api/src/code/attachments.spec.ts`](packages/api/src/code/attachments.spec.ts) (« copies at the folder root when the conversation is new or its id is not a safe segment » ; « copies at the folder root when the conversation id is a reserved Windows device name »)

### Fonctionnalité : une tâche de fond sur le PC suit le mode d'accès comme une commande

Slug : background-task-access-mode

Changé : le fork n'ajoute plus de code pour cette fonctionnalité. L'ancienne version laissait une
machine lister d'autres outils (`configSchema.permissions.commandExecution.tools`, par exemple
`mcp:code-machine:background_start`) que le mode d'accès gouvernait comme `bash`. Snotra a retiré
les outils d'arrière-plan du PC le 21/12 : une commande longue passe par `bash_tool` avec
`run_in_background: true`, et le yaml de Snotra ne pose plus `commandExecution.tools` (son test
`librechat-code-environments.test.mjs` du dossier `librechat` vérifie que la clé est absente).
L'amont gouverne déjà cet appel comme tout appel `bash` : le crochet `PreToolUse` de la machine
voit le même nom d'outil, `run_in_background` n'est qu'un champ de l'entrée. Les scénarios tiennent
donc sur la base de l'amont ; un test du fork les garde prouvés. Le champ `tools` du schéma et son
matcher ne sont pas repris.

Le scénario « un outil non listé ne change pas » est retiré : il n'y a plus de liste.

#### Scénario : le mode d'accès demande l'accord

- Étant donné un agent attaché à un PC dont `commandExecution` vaut `ask` par défaut
- Quand l'agent lance une commande en fond (`bash_tool` avec `run_in_background: true`) en mode `ask` ou `acceptEdits`
- Alors une carte demande l'accord, comme pour une commande au premier plan ; le run est annoncé capable de se mettre en pause dès l'admission

Test : [`packages/api/src/agents/hitl/byom.snotra.spec.ts`](packages/api/src/agents/hitl/byom.snotra.spec.ts) (« asks in ask mode » ; « asks in acceptEdits mode » ; « can pause the run at admission only while commands ask »)

#### Scénario : l'accès complet laisse passer

- Étant donné la même machine
- Quand l'agent lance la commande en fond en mode `fullAccess`
- Alors aucune carte : l'appel passe, comme une commande au premier plan

Test : [`packages/api/src/agents/hitl/byom.snotra.spec.ts`](packages/api/src/agents/hitl/byom.snotra.spec.ts) (« passes in fullAccess mode »)

#### Scénario : le réglage de la machine s'applique comme à une commande

- Étant donné `commandExecution` réglé à `deny` ou à `allow` sur la machine
- Quand l'agent lance une commande en fond, dans tout mode
- Alors la décision est celle que reçoit la même commande au premier plan ; un appel qu'aucun agent ne revendique est refusé

Test : [`packages/api/src/agents/hitl/byom.snotra.spec.ts`](packages/api/src/agents/hitl/byom.snotra.spec.ts) (« applies a machine setting of deny in fullAccess mode as for a foreground command », et les quatre autres couples réglage × mode ; « denies a background command no agent can be held to »)

Non vérifié : le parcours réel (une commande en fond lancée par Coder sur le PC, la carte puis le
résultat qui revient au tour suivant) ; il demande une préproduction avec le relais et un PC.

### Fonctionnalité : un crochet d'approbation qui plante refuse au lieu de laisser passer

Slug : hook-failure-denies

Un crochet de `endpoints.agents.toolApproval.hooks` est une garde : quand il ne peut pas juger,
l'appel qu'il visait est refusé, avec une raison que lit le modèle. Chez l'amont, un module qui ne
se charge pas est journalisé puis ignoré, et un crochet qui lève une erreur ou dépasse son délai
ne rend aucune décision : l'appel suit alors la règle statique (`bypass` chez Snotra), si bien
qu'un `git push` d'un agent partait sans carte quand `git-push-ask.mjs` plantait.

Le travail est coupé en deux. Le refus au chargement vit ici. Le refus au moment de l'appel vit
dans le fork du SDK (`frinyvonnick/agents`, scénario « A PreToolUse hook that fails denies the
call » de son `UPSTREAM.md`, étiquette `v4.2.31-snotra.3`) ; il agit dans LibreChat parce que
`overrides["@librechat/agents"]` du `package.json` racine pointe sur le tarball
`v4.2.31-snotra.5`, épinglé par `package-lock.json`. Avec une version antérieure à
`v4.2.31-snotra.3`, un crochet chargé qui plante laisse encore passer l'appel.

Changements de comportement voulus :

- tout crochet `PreToolUse` qui lève une erreur ou dépasse son délai bloque désormais l'outil
  qu'il juge, et pas seulement ceux de `toolApproval.hooks` : le crochet de la règle statique, la
  revue de session et les crochets des PC attachés aussi (effet du SDK) ;
- un `matcher` qui ne compile pas refuse tous les outils : on ne peut pas savoir lesquels le
  crochet gardait, le choix sûr est gardé.

#### Scénario : un module de crochet qui ne se charge pas refuse les outils de son matcher

- Étant donné une entrée `toolApproval.hooks` dont le module ne s'importe pas, n'exporte pas de
  constructeur, ou dont le constructeur ne rend pas de fabrique
- Quand un agent appelle un outil que le matcher de l'entrée vise, même en mode `bypass`
- Alors l'appel est refusé, et le modèle lit que le crochet nommé n'a pas pu se charger ; les
  outils hors du matcher ne changent pas, et l'erreur reste aussi au journal du démarrage

Test : [`packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts`](packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts) (« denies the tools of its matcher when the module cannot be imported » ; « denies when the module does not export a builder » ; « denies when the builder does not return a factory » ; « blocks a covered tool and lets another run through the run wiring in bypass mode »)

#### Scénario : un matcher qui ne compile pas refuse tous les outils

- Étant donné une entrée dont le `matcher` n'est pas une expression régulière valide
- Quand un agent appelle un outil, quel qu'il soit
- Alors l'appel est refusé : on ne peut pas savoir quels outils le crochet gardait

Test : [`packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts`](packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts) (« denies every tool when the matcher itself does not compile »)

#### Scénario : un module qui se charge, qui se recharge, ou des crochets vidés ne refusent rien de plus

- Étant donné un module de crochet qui se charge, ou qui se charge au rechargement de la
  configuration après un échec, ou des crochets vidés par `clearToolApprovalHooks`
- Quand un agent appelle un outil de son matcher
- Alors seul le crochet décide, sans refus ajouté ; après le vidage, aucun refus ne reste

Test : [`packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts`](packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts) (« leaves a module that loads untouched » ; « drops the refusal once a config reload loads the module » ; « clears the refusals with the registered hooks »)

#### Scénario : un crochet qui lève une erreur ou dépasse son délai refuse l'appel

- Étant donné le SDK `v4.2.31-snotra.3` ou plus récent, et un crochet `PreToolUse` chargé qui lève
  une erreur ou dépasse son délai (30 s par défaut)
- Quand un agent appelle un outil de son matcher, dans tout mode d'approbation
- Alors l'outil ne tourne pas et le modèle lit `Blocked: Approval policy could not be evaluated`

Test : [le test preToolUseFailClosed du fork du SDK](https://github.com/frinyvonnick/agents/blob/snotra/src/snotra/preToolUseFailClosed.test.ts) (« denies the call when the hook throws » ; « denies the call when the hook runs past its timeout »), qui prouve le refus dans le SDK ; [`packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts`](packages/api/src/snotra/toolApprovalHookLoadFailure.snotra.spec.ts) (« denies through the run wiring when a loaded hook throws at call time »), qui prouve le refus d'un crochet qui lève, passé par `buildHITLRunWiring` puis `executeHooks` du SDK installé. Non vérifié dans ce fork : le dépassement de délai (prouvé seulement dans le SDK), et le parcours réel : rejouer l'essai D1 du carnet de QA de Snotra sur une préproduction avec un crochet cassé exprès.

### Fonctionnalité : un script du bac à sable passe par les mêmes cartes qu'un appel direct

Slug : programmatic-tool-approval

`run_tools_with_bash` laisse un script du bac à sable appeler les
outils de l'agent. LibreChat exécute les outils par événement : c'est l'hôte qui invoque l'outil
du script, et sa configuration ne portait pas le registre des crochets d'accord. Le pont du SDK
sautait alors tous les crochets `PreToolUse` : un script atteignait un outil en `ask` ou en
`deny` sans carte. Le registre du tour suit désormais l'événement jusqu'au pont. Le pont ne sait
pas lever de carte au milieu d'un script : un outil en `ask` y est refusé, comme chez l'amont, et
le modèle peut le rappeler en direct, où la carte s'affiche.

Pourquoi un patch : le registre naît dans `createRun` et ne sort par aucun point d'extension
(réglage, crochet du yaml, MCP) ; le trou est dans le chemin de l'hôte lui-même. Candidat à
l'amont, mais aucune PR n'y part (règle du fork).

Code : [`packages/api/src/snotra/programmaticToolApproval.ts`](packages/api/src/snotra/programmaticToolApproval.ts), branché par un import et un bloc dans `packages/api/src/agents/run.ts` (juste avant `withToolLoopGuard`), et par un import et un appel de `programmaticHookContext` dans `packages/api/src/agents/handlers.ts`.

#### Scénario : un script qui appelle un outil en ask ou en deny ne le fait pas tourner

- Étant donné un tour dont la politique met `delete_agent` en `ask` ou en `deny`, et un agent dont
  `delete_agent` accepte l'appel par code
- Quand un script de `run_tools_with_bash` appelle `delete_agent`
- Alors l'outil ne tourne pas, et le script reçoit l'erreur de refus ; un outil que la politique
  laisse passer tourne, lui ; et le gestionnaire que `createRun` remet au SDK porte bien le
  registre du tour jusqu'au pont

Test : [`packages/api/src/snotra/programmaticToolApproval.snotra.spec.ts`](packages/api/src/snotra/programmaticToolApproval.snotra.spec.ts) (« refuses a tool in ask without running it » ; « refuses a tool in deny without running it » ; « runs a tool the policy lets through »), qui passe par `createToolExecuteHandler` et le vrai pont `executeTools` du SDK ; [`packages/api/src/snotra/programmaticToolApprovalRun.snotra.spec.ts`](packages/api/src/snotra/programmaticToolApprovalRun.snotra.spec.ts) (« the bridge receives a registry through the handler given to Run.create »), qui rougit si `run.ts` ne passe plus le registre. Non vérifié : le parcours réel avec l'exécuteur gVisor ; jouer la passe de QA de la spec des outils programmatiques, dans le dépôt Snotra, après la mise en prod.

#### Scénario : la garde contre les boucles et l'accord d'un script jouent ensemble

`createRun` pose l'accord des scripts autour du gestionnaire d'outils, puis la garde contre les
boucles autour des deux. L'ordre n'a pas d'effet observable : l'accord ajoute seulement le
registre à la configuration de l'événement, et la garde transmet l'événement entier. Les crochets
d'accord ne tournent que dans le pont, quand l'outil tourne : un appel que la garde coupe ne
demande donc aucun accord, quel que soit l'ordre.

- Étant donné un tour dont la politique laisse passer `delete_agent`
- Quand un script de `run_tools_with_bash` qui appelle `delete_agent` est appelé trois fois de
  suite avec les mêmes arguments et rend le même résultat
- Alors les deux premiers appels tournent et portent le registre du tour jusqu'au pont, et le
  troisième reçoit la réponse de la garde (« Not run ») sans tourner ni demander d'accord

Test : [`packages/api/src/snotra/toolLoopGuardProgrammaticApproval.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuardProgrammaticApproval.run.snotra.spec.ts) (« passes the hooks to every script call it runs, and redirects the repeated one », qui passe par `createRun` et rougit si l'une des deux enveloppes manque ; « cuts the repeated call before any approval request », qui compose les deux enveloppes comme `createRun` et passe par le vrai pont `executeTools` du SDK).

#### Scénario : un script refusé qui revient en boucle finit par arrêter le tour

- Étant donné un tour dont la politique met `delete_agent` en `deny`
- Quand le même script qui appelle `delete_agent` est appelé six fois de suite
- Alors les deux premiers appels rendent le même refus, sans faire tourner l'outil ; la garde
  compte ce refus comme un résultat identique, répond elle-même aux appels 3 à 5 (« Not run »),
  et arrête le tour au sixième (« Run stopped »)

Test : [`packages/api/src/snotra/toolLoopGuardProgrammaticApproval.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuardProgrammaticApproval.run.snotra.spec.ts) (« counts a refused script call as a repeated result, then stops the run »), qui compose les deux enveloppes comme `createRun` et passe par le vrai pont `executeTools` du SDK.

### Fonctionnalité : un crochet d'approbation lit ce que la personne a tapé

Slug : hook-user-messages

L'entrée `PreToolUse` du SDK porte l'appel, jamais la conversation, et l'état d'un spécialiste ne
tient que la consigne écrite par son parent. Un crochet de `toolApproval.hooks` qui juge une
commande au regard de la demande (le juge des commandes de Snotra) la lit donc dans son contexte
par run : `ToolApprovalHookContext.userMessages`. Les mêmes crochets servent les appels des
spécialistes, qui reçoivent la même liste.

La liste ne tient que le texte que la personne a envoyé avec la requête du tour, et seulement si
l'origine du tour, posée par l'étape d'entrée de la route à partir du jeton du déclencheur, dit
`user`, et si le tour est un message neuf (ni modification, ni régénération, ni suite, ni
compaction, qui rejouent une ligne en base). Sinon elle est vide : le crochet sait que la demande
est illisible et choisit la carte. Aucune ligne en base n'est lue, parce qu'aucune ne prouve que la
personne l'a tapée ici : les lignes marquées `isCreatedByUser` viennent aussi du déclencheur
(événements, tâches planifiées, relances de `/goal`, tours en file, canaux), des copies d'une
conversation partagée par quelqu'un d'autre et des imports, qui gardent tous les champs, et le
tampon `trigger` manque sur les lignes enregistrées avant la mise en service du 23/12.

La liste est toujours là et gelée (`Object.freeze`) : `buildToolApprovalHooks` donne une liste
vide à chaque fabrique de crochet quand l'appelant n'en construit pas (routes compatibles OpenAI,
Responses, Slack), et un crochet ne peut pas la modifier pour le suivant.

Borne : `snotra.toolApprovalUserMessages.userMessageCharactersMax` du yaml (4000 par défaut),
comptée en points de code, pour ne jamais couper un emoji en deux ; un texte plus long garde sa fin
et commence par `[…] `.

Limites voulues : le texte d'un document joint n'y est pas (il est dans `fileContext`) ; les
messages précédents de la conversation non plus, faute de marque fiable ; la liste est vide à la
reprise après une carte ; elle est vide aussi pour une passation (`/handoff`), dont la route ne
pose pas d'origine ; un message de pilotage envoyé pendant le run (`/chat/steer`) n'y entre pas,
la liste est construite au départ du run.

Risque connu : un lien `?prompt=…&submit=true` envoie le texte du lien sans que la personne tape
rien, et ce texte arrive dans la liste comme si elle l'avait écrit (origine `user`, message neuf).
L'envoi automatique ne joue que si `interface.autoSubmitFromUrl` est activé (faux par défaut,
absent du `librechat/librechat.yaml` de Snotra) ou pour une invite mise en file par l'application
elle-même. Une amorce de conversation ou une invite de la bibliothèque, envoyée d'un clic, y
arrive aussi : la personne l'a choisie, sans l'avoir écrite. Activer `autoSubmitFromUrl` ferait
d'un lien reçu une demande que le juge croit tapée.

#### Scénario : le crochet d'un spécialiste reçoit la demande du tour, et rien d'autre

- Étant donné une conversation avec une demande plus ancienne, un résultat d'outil et une amorce de skill (run réel, spec de `packages/api`), ou avec une ligne copiée d'une conversation partagée par quelqu'un d'autre et un résultat d'outil (client des agents, spec de `api`), puis une demande que la personne envoie, avec `isContinued` et `isRegenerate` à `false` comme le client les envoie, et un agent qui délègue à un spécialiste avec sa propre consigne
- Quand le spécialiste appelle un outil que vise un crochet de `toolApproval.hooks`
- Alors le contexte du crochet porte exactement le texte de la demande du tour, dans une liste gelée ; ni la consigne du parent, ni le résultat d'outil, ni l'amorce, ni la ligne copiée, ni la demande plus ancienne

Test : [`packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts`](packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts) (« gives the specialist’s call exactly the request the user typed this turn through the run wiring » ; « gives the specialist’s call exactly the request the user typed this turn through the hooks resolved before the run, as the agents client builds them » ; « keeps the text a signed-in person sent with a fresh message » ; « keeps the text of a fresh message as the client sends it, replay flags set to false » ; « gives a hook a list it cannot change » ; « returns a frozen list ») ; [`api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js`](api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js) (« builds the run’s hooks with the request the person sent this turn, and no stored row » ; « builds the hooks with the request of a fresh message sent as the client sends it, replay flags set to false »), qui passe par `loadHistory`, `buildMessages` et `chatCompletion` du client des agents. Non vérifié : le parcours réel ; à jouer en navigateur sur le profil e2e : la personne écrit une demande, Snotra délègue, le journal du crochet montre la longueur et l'empreinte de la demande, pas la consigne.

#### Scénario : un tour que la personne n'a pas tapé donne une liste vide

- Étant donné un tour envoyé par le déclencheur (un événement, une tâche planifiée, une relance de `/goal`, un tour mis en file), un tour dont aucune étape d'entrée n'a lu l'origine, ou un corps qui se dit lui-même `user`
- Quand un crochet reçoit son contexte
- Alors la liste est vide, même si la ligne du tour est enregistrée comme tapée par la personne

Test : [`packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts`](packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts) (« gives the specialist’s call an empty list on an event turn, so it cannot read a request » ; « gives an empty list for an event turn » ; « gives an empty list for a relaunch of /goal » ; « gives an empty list for a relaunch of /goal, which enters as an event » ; « gives an empty list for a schedule occurrence » ; « gives an empty list for a queued turn » ; « gives an empty list for a request whose sender no ingress step read » ; « reads who sent the request from its verified origin, not from its body ») ; [`api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js`](api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js) (« builds an event turn’s hooks with an empty list, though its row is stored as typed by the user »). Non vérifié : un vrai tour d'événement ou une vraie relance de la commande /goal envoyés par le déclencheur.

#### Scénario : un tour qui rejoue une ligne en base, ou une reprise, donne une liste vide

- Étant donné une régénération, une suite, une modification, une compaction, ou un run repris après une carte (il est reconstruit sans la requête d'origine)
- Quand un crochet reçoit son contexte
- Alors la liste est vide, pas absente ; un appelant qui ne construit pas de liste (API compatible OpenAI, Responses, Slack) donne aussi une liste vide

Test : [`packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts`](packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts) (« gives an empty list for a regeneration, which replays a stored row » ; « gives an empty list for a compaction, which replays a stored row » ; « gives the hook an empty list on a resumed run, so it cannot read the request » ; « gives an empty list to a run whose caller builds none (OpenAI, Responses, Slack) through the run wiring » ; « gives an empty list to a run whose caller builds none (OpenAI, Responses, Slack) through the hooks resolved before the run ») ; [`api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js`](api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js) (« builds a resumed run’s hooks with an empty list, so a hook knows it cannot read the request »)

#### Scénario : la demande lue est bornée

- Étant donné `snotra.toolApprovalUserMessages.userMessageCharactersMax` plus court que la demande
- Quand un crochet reçoit son contexte
- Alors la demande garde sa fin et commence par `[…] `, pour que le crochet sache qu'elle est coupée ; la borne compte les points de code, un emoji à la coupe reste entier

Test : [`packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts`](packages/api/src/snotra/toolApprovalUserMessages.snotra.spec.ts) (« cuts a long request at its start, keeps its end, and marks the cut » ; « cuts by code points, so an emoji at the cut stays whole » ; « counts an emoji as one character against the bound » ; « reads its bound from `snotra.toolApprovalUserMessages` ») ; [`api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js`](api/server/controllers/agents/__tests__/client.hookUserMessages.snotra.spec.js) (« bounds the request by snotra.toolApprovalUserMessages ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« gives the named default when librechat.yaml sets nothing » ; « refuses a bound below one, and a count of messages it no longer reads »)

### Fonctionnalité : un lien vers une page canvas-drop dans une réponse

Slug : canvas-answer-link

Repris de la prod du 23/12 tel quel : la logique vit dans nos fichiers (`CanvasPageLink.tsx`, `canvasDropTools.ts`, `canvasDropPageHost.js`) ; l'ancre passe par une ligne dans les éléments de `getMarkdownExtensions()` de `markdownConfig.ts`, l'ancre de repli est celle du paquet (`markdownElements.a`).

L'app MCP de canvas-drop montre ses pages (fonctionnalité « l'app d'un serveur désigné par
l'opérateur a son propre bac à sable »). La carte de page sous les appels canvas-drop, son cadre
dans le panneau des artefacts et les routes `POST /api/canvas-drop/embed-link` et
`POST /api/canvas-drop/resolve-page` sont retirés le 23/12. Leurs commits restent dans la liste et
dans les lignes « Commit : » ci-dessous ; leurs anciens scénarios se lisent dans l'historique de
ce fichier, au commit qui précède leur retrait.

#### Scénario : l'hôte des pages vient de la configuration

- Étant donné un serveur MCP canvas-drop configuré
- Quand une personne connectée charge la configuration de l'application
- Alors elle reçoit l'hôte de ses pages ; une personne non connectée ne le reçoit pas

Test : [`api/server/routes/__tests__/config.canvasDrop.spec.js`](api/server/routes/__tests__/config.canvasDrop.spec.js)

#### Scénario : une conversation d'avant l'app ouvre la page dans un onglet

- Étant donné une conversation enregistrée avant l'app : un appel de publication canvas-drop, sans app, puis une réponse qui cite l'adresse d'une page de l'hôte configuré
- Quand la personne clique ce lien, pendant que la réponse s'écrit ou une fois finie
- Alors la page s'ouvre dans un nouvel onglet (`target="_blank"`, `rel="noopener noreferrer"`), le panneau ne change pas et rien n'est demandé au serveur ; une icône après le lien ouvre aussi l'onglet. Quand une app de la conversation montre la page, le clic rouvre l'app à la place (scénario « le lien d'une page dans une réponse rouvre l'app qui la montre »)

Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« opens the page in a new tab, the panel closed and the server not asked » ; « is a page link as soon as the reply being written holds the whole address ») ; [`client/src/components/Artifacts/CanvasPageLink.test.tsx`](client/src/components/Artifacts/CanvasPageLink.test.tsx) (« opens a page no App of the conversation shows in a new tab, without asking the server » ; « opens the page in a new tab where no pane host is mounted ») ; [`client/src/components/Artifacts/canvasDropTools.test.ts`](client/src/components/Artifacts/canvasDropTools.test.ts) (« accepts a page on the default host, and on the host it is given » ; « refuses %p » ; « keeps to the host it is given »)

#### Scénario : les autres liens ne changent pas

- Étant donné une réponse qui cite une adresse hors de l'hôte des pages, ou un message écrit par la personne qui cite une page
- Quand la conversation s'affiche
- Alors le lien reste celui d'origine, sans icône d'onglet

Test : [`client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/ContentParts.canvasPageLink.test.tsx) (« keeps a plain link for another host » ; « stays a plain link in a message the person wrote ») ; [`client/src/components/Artifacts/CanvasPageLink.test.tsx`](client/src/components/Artifacts/CanvasPageLink.test.tsx) (« keeps a plain link for another host »)

#### Scénario : un appel canvas-drop garde sa seule carte d'outil

- Étant donné un appel canvas-drop fini qui nomme une page (`deploy_canvas`, `get_canvas`), dans une conversation d'avant l'app ou d'après
- Quand la conversation s'affiche, outils repliés ou non
- Alors seule la carte d'outil d'origine s'affiche : ni carte de page, ni ouverture du panneau

Test : [`client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx`](client/src/components/Chat/Messages/Content/__tests__/Part.canvasDrop.test.tsx) (« draws only the tool card for %s »)

#### Scénario : le serveur n'a plus de route canvas-drop

- Étant donné le serveur LibreChat du fork
- Quand il monte ses routes
- Alors rien n'est monté sous `/api/canvas-drop` : plus de lien d'intégration à demander ni à écarter de la télémétrie

Test : [`api/server/canvasDropRoutes.spec.js`](api/server/canvasDropRoutes.spec.js) (« mounts nothing under /api/canvas-drop »)

### Fonctionnalité : une coupure brève du PC ne passe pas pour une erreur de fichiers

Slug : code-environment-dropout

Le relais coupe la machine moins d'une seconde quand son jeton expire, puis la reprend. Enquête
du 22/12 dans le dépôt Snotra. Trois petits correctifs, candidats à l'amont : leurs tests restent
dans les fichiers de test de l'amont.

Changé : l'amont a sorti de `client.js` la mise en forme de l'erreur d'un tour
(`getUserFacingRequestError`, désormais dans `packages/api/src/agents/failures/terminal.ts`) et
déplacé la lecture des erreurs de pièces jointes du client vers `packages/chat`. Les correctifs et
leurs tests suivent ces fichiers ; `client.js` n'est plus touché.

#### Scénario : la machine répond « hors ligne » le temps de se reconnecter

- Étant donné un PC vu « prêt », dont le bail court encore
- Quand le relais le dit « hors ligne » au moment où le tour lance un outil de code
- Alors LibreChat redemande l'état quelques fois, à une seconde d'écart (délai et nombre d'essais nommés dans `bridge.ts`), et le tour continue si la machine est revenue

Test : [`packages/api/src/code/bridge.spec.ts`](packages/api/src/code/bridge.spec.ts) (« polls again when a ready worker reports offline while its lease runs »)

#### Scénario : une machine vraiment absente échoue sans attente sans fin

- Étant donné un PC qui reste « hors ligne », ou qui n'a jamais été vu « prêt »
- Quand le tour lance un outil de code
- Alors l'échec arrive après les essais prévus, ou tout de suite pour une machine jamais vue prête, et le poll suivant n'attend plus

Test : [`packages/api/src/code/bridge.spec.ts`](packages/api/src/code/bridge.spec.ts) (« reports offline once the retries are spent, and does not wait on the next poll » ; « reports a worker that was never ready as offline at once »)

#### Scénario : l'environnement de code tombe en plein tour

- Étant donné un tour dont les outils de code tournent déjà
- Quand l'environnement de code devient indisponible, pendant le tour ou à sa reprise après une approbation
- Alors le message d'erreur garde son type `code_workspace_unavailable` et sa raison, même sous une politique de contenu : la carte affiche le message traduit (« reconnecter la machine »), sans accuser le fournisseur du modèle

Test : [`packages/api/src/agents/failures/terminal.spec.ts`](packages/api/src/agents/failures/terminal.spec.ts) (« records an unavailable code environment as a typed failure (An error occurred while processing the request) » ; « … (An error occurred while resuming the request) »), qui passe aussi par l'observateur d'erreur terminale qu'appelle `client.js`

#### Scénario : « attached code environment » n'accuse pas les fichiers

- Étant donné une erreur qui parle de l'environnement de code attaché, typée ou en texte brut comme dans les messages déjà enregistrés
- Quand la carte d'erreur s'affiche
- Alors elle ne dit pas que les fichiers sont en cause et ne propose ni « Retry without files » ni « Branch without files » ; une vraie erreur de pièce jointe (« An attached file is no longer available ») garde la cause et le bouton

Test : [`client/src/components/Messages/Content/__tests__/recovery.spec.tsx`](client/src/components/Messages/Content/__tests__/recovery.spec.tsx) (« stays out of a code environment that dropped off mid-turn » ; « still blames the files and offers the branch for a missing attached file ») ; [`packages/chat/src/core/errors/__tests__/attachments.spec.ts`](packages/chat/src/core/errors/__tests__/attachments.spec.ts) (« does not blame files for a machine that dropped off mid-turn » ; « does not point at files for a code environment that is unavailable, stored as plain text by older rows » ; « does not point at files for a typed code environment failure »)

Non vérifié : la coupure réelle du relais à l'expiration du jeton, et la carte d'erreur vue en
navigateur ; il faut une préproduction avec le relais et un PC.

### Fonctionnalité : l'image Docker de la branche `snotra`

Slug : docker-image

Repris de l'ancienne section du même nom. Changé : l'étiquette dit la vraie base de l'amont (un
commit de `main`, plus le tag `v*` le plus proche, qui donnait `v0.8.9-…` sur une base bien plus
récente). Le scénario « un push publie une étiquette neuve » gagne un test (le calcul de
l'étiquette), et un scénario nouveau garde le workflow sur la seule branche `snotra`.

#### Scénario : un push publie une étiquette neuve qui dit sa base

- Étant donné un push sur la branche `snotra`, dont `UPSTREAM.md` nomme le commit de base
- Quand le workflow « Snotra image » tourne
- Alors l'image `ghcr.io/frinyvonnick/librechat-api:<base>-snotra-<12 caractères du sha>` est publiée (la ligne « Commit de base » se lit comme le contrôle du `pre-push` la lit : espace, tabulation, espace insécable ou fine insécable autour des deux-points), où `<base>` est le tag `vX.Y.Z` du commit de base s'il en a un, sinon `main-<date UTC du commit de base, AAAAMMJJ>-<9 caractères de son sha>` ; sans base lisible, ou avec une base que la branche ne contient pas, il échoue avant de construire

Test : [`.github/workflows/tests/image-tag.sh`](.github/workflows/tests/image-tag.sh) (« a base on a v tag keeps the version » ; « a base on upstream main names its date and commit » ; « a no-break space around the colon reads the base » ; « a narrow no-break space around the colon reads the base » ; « a tab around the colon reads the base » ; « no space around the colon reads the base » ; « another space, which the pre-push check refuses, fails » ; « a base the branch does not hold fails » ; « an UPSTREAM.md without base fails » ; « a branch without UPSTREAM.md fails »), qui joue l'étape lue dans le workflow. La publication elle-même : non vérifié (seule preuve : l'exécution sur GitHub ; côté Snotra, le test `librechat-base-image-published.test.mjs` du dossier `librechat` vérifie que l'étiquette du Dockerfile existe)

#### Scénario : le workflow ne tourne que pour `snotra`

- Étant donné un push sur une autre branche, ou un lancement manuel depuis une autre branche
- Quand GitHub lit le workflow
- Alors rien n'est construit ni poussé en production : le déclencheur ne nomme que `snotra`, et chaque job refuse une autre référence

Test : [`.github/workflows/tests/image-tag.sh`](.github/workflows/tests/image-tag.sh) (« the workflow runs for snotra only »)

#### Scénario : une étiquette ne se réécrit jamais

- Étant donné une étiquette déjà publiée pour ce commit
- Quand le workflow tourne à nouveau
- Alors il échoue avant de construire, et l'étiquette reste celle d'avant

Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« the tag exists »)

#### Scénario : une erreur de lecture du registre arrête le workflow

- Étant donné un registre qui ne répond pas clairement « étiquette absente » (erreur réseau, erreur 5xx, accès refusé alors que l'API GitHub ne répond pas 404 pour le paquet, ou `docker` ou `gh` absent)
- Quand le workflow tourne
- Alors il échoue avant de construire, et aucune étiquette n'est écrite

Test : [`.github/workflows/tests/refuse-existing-tag.sh`](.github/workflows/tests/refuse-existing-tag.sh) (« docker is absent » ; « another thing is not found » ; « 403 then API 200 » ; « 403 and gh is absent » ; « 403 only inside the tag, on a 500 » ; « a second output line reads as a workflow command » ; « network error »), qui joue l'étape lue dans le workflow avec de faux `docker` et `gh`

#### Scénario : l'image publiée part en production

- Étant donné une image construite et inspectée par le workflow
- Quand le job « Bump Snotra » tourne
- Alors `main` du dépôt Snotra reçoit un commit du robot qui ne change que la ligne `ARG LIBRECHAT_IMAGE_TAG=` de `librechat/brand/Dockerfile`, après les tests de Snotra qui gardent cette ligne, et le job attend que `/api/config` de la production serve ce commit, branche `snotra` ; sinon il est rouge. Une étiquette sur une base `main-…` passe comme une étiquette `v…`

Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« LibreChat: one line, one commit on main » ; « LibreChat: a tag on an upstream main base is bumped » ; « LibreChat: waits until the new commit is served » ; « LibreChat: another branch is not the build » ; « LibreChat: still the old commit at the deadline fails » ; « an unreadable answer is never success, nor echoed ») ; poussée vers Snotra et redéploiement : non vérifié (seule preuve : l'exécution sur GitHub). Côté Snotra, les tests `librechat-base-image.test.mjs` et `librechat-base-image-published.test.mjs` du dossier `librechat` n'acceptent encore que `vX.Y.Z-snotra-<sha>` : non vérifié avec la nouvelle forme, à changer dans Snotra avant le premier push d'une base `main-…` (ce push porte `Snotra-Deploy: manual`)

#### Scénario : un changement qui demande aussi Snotra reste à la main

- Étant donné un commit poussé qui porte la ligne `Snotra-Deploy: manual`
- Quand le workflow tourne
- Alors l'image est publiée, et le job « Bump Snotra » ne touche pas à Snotra

Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a commit with the manual line skips » ; « a commit without it does not »)

#### Scénario : la production ne recule jamais

- Étant donné une image dont le commit ne vient pas après celui que Snotra sert (relance d'un ancien run, autre historique), ou une étiquette qui ne nomme pas le commit construit ou n'a pas la forme attendue
- Quand le job « Bump Snotra » tourne
- Alors il échoue, et `main` de Snotra ne change pas ; de même quand les tests de Snotra refusent l'étiquette

Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« an older build never takes production back » ; « a build on another history is refused » ; « a tag that names another commit is refused » ; « LibreChat: a main base tag that names another commit is refused » ; « LibreChat: a main base tag out of format is refused » ; « a moving tag is refused » ; « red Snotra tests leave main unchanged » ; « a tag already on main is not committed again »)

#### Scénario : un `main` qui a bougé entre-temps

- Étant donné un autre commit arrivé sur `main` de Snotra pendant le job
- Quand le push du robot est refusé
- Alors le job repart du nouveau `main` et réessaie, jusqu'à la limite `SNOTRA_PUSH_ATTEMPTS`, puis échoue

Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« a push refused by a newer main starts again from it » ; « a push refused every time fails after the attempts »)

#### Scénario : le push qui redéploie LibreChat attend qu'aucune réponse ne soit en cours

- Étant donné le job « Bump Snotra » pour LibreChat, juste avant le push vers `main` de Snotra
  (Coolify redéploie LibreChat dès que `main` change, et un tour en cours vit en mémoire du
  conteneur)
- Quand `/metrics` de la production, lu avec le secret `LIBRECHAT_METRICS_SECRET` (le
  `METRICS_SECRET` de LibreChat), compte des générations en cours (jauge
  `generation_jobs_in_flight`, toutes bases confondues)
- Alors le job attend, et pousse dès que la jauge vaut zéro ; une jauge jamais posée depuis le
  démarrage vaut zéro. Seule une réponse entière est lue : un transfert coupé en route (curl
  sort en 18, 28…) n'est jamais un repos, même s'il porte déjà la ligne `# TYPE`. Au plafond
  `SNOTRA_IDLE_TIMEOUT_SECONDS`, compté une fois pour toutes les tentatives de push, ou si la
  réponse reste illisible (refus, coupure, jauge absente ou mal formée), il ne pousse pas et le
  dit en erreur dans la CI, avec le seul code de sortie de curl. Le secret part dans un en-tête
  lu depuis un fichier, jamais sur la ligne de commande. Le job de canvas-drop ne lit pas ce
  signal : son redéploiement ne touche pas LibreChat
- Limite : une carte d'approbation laissée sans réponse garde sa génération en cours ; elle
  bloque donc le déploiement 30 minutes, puis le job échoue sans pousser. Il se relance une fois
  la carte tranchée

Test : [`.github/workflows/tests/snotra-bump.sh`](.github/workflows/tests/snotra-bump.sh) (« LibreChat: the push waits until no generation runs » ; « LibreChat: a gauge never set means no generation » ; « LibreChat: still busy at the cap, main is left unchanged » ; « LibreChat: a refused /metrics is never idle, and the curl code is told » ; « LibreChat: a transfer cut after the TYPE line (curl 18) is never idle » ; « LibreChat: a transfer that times out after the TYPE line (curl 28) is never idle » ; « LibreChat: a transfer cut between two stores is never idle » ; « LibreChat: the cap holds for every push attempt together » ; « LibreChat: a garbled gauge is never idle » ; « LibreChat: every store counts » ; « LibreChat: an answer without the gauge is never idle » ; « LibreChat: an unreadable answer is not echoed » ; « LibreChat: no metrics secret, no push » ; « canvas-drop: never reads LibreChat's generations » ; « the metrics secret stays off the command line ») ; lecture de la vraie route /metrics de la production : non vérifié (`METRICS_SECRET` n'est pas encore posé dans Coolify). Un tour lancé entre la lecture et le redéploiement (construction Coolify, environ une minute) n'est couvert que par la grâce d'arrêt (fonctionnalité `rolling-update`)

### Fonctionnalité : `/goal` relance un agent jusqu'à ce que l'objectif soit atteint

Slug : goal

`/goal <condition>` pose un objectif sur la conversation, comme le `/goal` de Claude Code. À
chaque fin de tour, des règles puis un modèle évaluateur jugent l'objectif ; tant qu'il n'est pas
atteint, le serveur ouvre seul un tour neuf (source interne `goal-continue` de la file durable des
déclencheurs). Réglage : `snotra.goal` du yaml ; sans ce bloc, rien ne change.

Changé à cette montée :

- le réglage quitte `endpoints.agents.goal` pour `snotra.goal` (schéma strict dans
  `packages/data-provider/src/snotra/goal-config.ts`). L'application garde le yaml tel qu'écrit,
  sans les défauts du schéma : `readGoalConfig` (`packages/api/src/agents/goal/config.ts`) les
  remplit, et tous les lecteurs passent par elle ;
- l'évaluateur n'a plus de champs de requête à lui (`evaluator.addParams` retiré) : il nomme un
  endpoint custom à lui dans le yaml, et ce sont les `addParams` de cet endpoint qui partent. Le
  scénario « l'évaluateur envoie ses propres champs de requête » est remplacé par « l'évaluateur
  envoie les champs de son propre endpoint » ;
- les chaînes vont dans `client/src/locales/snotra/en.json` et `fr.json` ; la relance affichée
  dans le fil vit dans `packages/chat/src/snotra/` (le corps des messages a quitté le client pour
  `packages/chat`) ;
- l'entrée `/goal` du menu « / » n'apparaît que si le champ de saisie sait la lancer
  (`runGoalCommand`, donné par le champ quand `goalEnabled` et un agent) ; ses tests quittent le
  fichier de test de l'amont.

Test de comportement extérieur, à jouer par un agent en navigateur, avec un évaluateur joignable :
dans une conversation avec un agent enregistré qui a un outil (Coder), taper `/` : `/goal`
apparaît en tête du menu ; le choisir écrit `/goal ` dans le champ sans rien envoyer. Taper
`/goal le fichier goal-test.txt contient « fini »` et envoyer. Constater que le message part comme
un message ordinaire et qu'au-dessus du champ de saisie une pastille « Objectif actif » montre la
condition dès l'envoi, puis, à la fin du tour, « relance 1/N » et une raison ; qu'un message
« ↻ Objectif — relance 1/N : … » apparaît dans le fil sans intervention, suivi d'un tour de
l'agent. Quand le fichier est écrit, la pastille dit « Objectif atteint » avec sa raison, et aucune
relance ne suit. Recommencer avec une condition inatteignable et cliquer « Arrêter » sur la
pastille : plus aucune relance n'arrive. Taper `/goal` seul puis Entrée, d'un trait après le `/` :
rien ne part au modèle, un message donne l'état et la condition. `/goal clear` tapé de même retire
l'objectif et le dit. Un clic sur la condition de la pastille la déplie en entier. Avec une carte
d'accord ouverte pendant l'objectif, aucune relance n'arrive tant qu'elle n'est pas acceptée ;
l'agent reprend ensuite. Dans une conversation neuve, taper `/goal` seul : un message dit d'écrire
`/goal` suivi de la condition. Poser un objectif dont l'agent lance une commande longue en fond :
aucune relance n'arrive avant la fin de la commande ; son réveil ouvre le tour suivant.

#### Scénario : l'agent est relancé jusqu'à l'objectif atteint

- Étant donné un objectif posé par `/goal <condition>` et un évaluateur qui répond « pas encore », puis « atteint »
- Quand chaque tour finit
- Alors un tour neuf s'ouvre sur « ↻ Goal — relaunch n/max: raison », puis l'objectif passe à « atteint » et plus rien ne part

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« relaunches the agent until the evaluator finds the goal met ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« sets the goal from a /goal message and queues a relaunch while it is not met » ; « opens the relaunch turn on the reply it follows ») ; [`packages/data-schemas/src/methods/conversationGoal.spec.ts`](packages/data-schemas/src/methods/conversationGoal.spec.ts) (« starts a goal and reads it back for its owner only »)

#### Scénario : une carte d'accord en attente arrête les relances

- Étant donné un objectif actif et un tour de l'agent arrêté sur une carte d'accord
- Quand la carte reste sans réponse
- Alors aucune relance ne part ; après l'accord, le tour finit, l'objectif est jugé et l'agent reprend

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« does not relaunch while an approval card is open, and goes on once it is accepted » ; « holds a queued relaunch while the conversation waits on a card ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« waits while the turn runs or an approval card is open, without spending an attempt »)

#### Scénario : le budget borne l'objectif

- Étant donné un objectif dont les relances (ou la durée) atteignent le maximum du yaml, écrit ou par défaut
- Quand le tour suivant finit
- Alors l'objectif passe à « budget épuisé », sans appel à l'évaluateur ni relance

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« stops when the relaunch budget is used up ») ; [`packages/api/src/agents/goal/rules.spec.ts`](packages/api/src/agents/goal/rules.spec.ts) (« ends the goal when the relaunches or the time run out ») ; [`packages/data-provider/src/snotra/goal-config.spec.ts`](packages/data-provider/src/snotra/goal-config.spec.ts) (« reads the evaluator and fills the budget with its defaults » ; « refuses a goal without an evaluator model or with a budget out of bounds ») ; [`packages/api/src/agents/goal/config.spec.ts`](packages/api/src/agents/goal/config.spec.ts) (« reads snotra.goal of librechat.yaml with the budget defaults filled » ; « keeps the values the yaml writes »)

#### Scénario : des tours sans outil mettent l'objectif en pause

- Étant donné un agent qui répond sans appeler d'outil autant de tours de suite que `maxTurnsWithoutTool`
- Quand le dernier de ces tours finit
- Alors l'objectif passe en pause ; le prochain message de la personne le reprend

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« pauses after turns that call no tool ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« pauses after turns that call no tool » ; « resumes a goal waiting for the person on their next message »)

#### Scénario : les règles et un évaluateur illisible ne relancent jamais

- Étant donné un tour arrêté, en erreur, qui pose une question par `ask_user_question`, ou un évaluateur injoignable ou qui répond hors du JSON attendu
- Quand le tour finit
- Alors l'objectif passe en pause, ou en attente de la personne pour la question ; aucune relance ne part

Test : [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« applies the rules before asking the model » ; « pauses on an unreadable evaluation and an unreachable evaluator ») ; [`packages/api/src/agents/goal/rules.spec.ts`](packages/api/src/agents/goal/rules.spec.ts) (« pauses a turn the person stopped, then one that failed » ; « waits for the person when the turn asked a question ») ; [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« pauses on an answer it cannot read, never continues » ; « pauses when the model cannot be reached »)

#### Scénario : l'évaluateur lit la fin de la conversation sur l'endpoint configuré

- Étant donné `snotra.goal.evaluator` qui nomme un endpoint custom et son modèle
- Quand un tour finit
- Alors un seul appel `chat/completions` part vers cet endpoint, avec ses en-têtes et `addParams`, la condition et la fin de la transcription (raisonnement exclu, outils tronqués)

Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« posts one chat completion to the configured endpoint and returns its text » ; « keeps the end of the conversation within the cap, tools included » ; « gives the model the condition and the transcript in a fresh context »)

#### Scénario : l'évaluateur envoie les champs de son propre endpoint

Remplace « l'évaluateur envoie ses propres champs de requête » : le champ
`evaluator.addParams` sort. Un champ propre à l'évaluateur (celui qui coupe le raisonnement du
modèle, par exemple) se pose sur un endpoint custom réservé à l'évaluateur, que
`snotra.goal.evaluator.endpoint` nomme ; les conversations des autres endpoints ne le reçoivent pas.

- Étant donné `snotra.goal.evaluator.endpoint` qui nomme un endpoint custom à lui, dont les `addParams` portent ce champ
- Quand un tour finit
- Alors l'appel de l'évaluateur porte ces champs, sans changer `model`, `max_tokens`, `temperature`, `stream` ni `messages` ; un `addParams` écrit sous `snotra.goal.evaluator` est refusé au chargement

Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« sends the addParams of its own endpoint, never over its fixed fields ») ; [`packages/data-provider/src/snotra/goal-config.spec.ts`](packages/data-provider/src/snotra/goal-config.spec.ts) (« refuses request fields of its own on the evaluator: they belong to its endpoint »)

#### Scénario : le réglage vit sous `snotra.goal`

Nouveau à cette montée : le réglage change de place.

- Étant donné un yaml qui pose encore le bloc sous `endpoints.agents.goal`
- Quand le serveur le charge
- Alors `/goal` reste éteint : seul `snotra.goal` l'allume

Test : [`packages/data-provider/src/snotra/goal-config.spec.ts`](packages/data-provider/src/snotra/goal-config.spec.ts) (« no longer reads the goal under endpoints.agents ») ; [`packages/api/src/agents/goal/config.spec.ts`](packages/api/src/agents/goal/config.spec.ts) (« gives nothing without the block »)

#### Scénario : `/goal clear` et le bouton Arrêter

- Étant donné un objectif actif avec une relance en file
- Quand la personne tape `/goal clear` (d'un trait après le `/` du menu ou dans le champ) ou clique « Arrêter » sur la pastille
- Alors l'objectif passe à « arrêté », la relance en file tombe sans ouvrir de tour, et `/goal clear` ne part pas au modèle ; un message dit « Objectif retiré : <condition> », ou comment poser un objectif s'il n'y en a pas

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« says the goal is stopped on /goal clear, or how to set one when there is none » ; « shows the active goal, its relaunches and its last verdict, with a Stop button » ; « handles /goal and /goal clear without sending them, and lets a condition through ») ; [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« drops the queued relaunch once the person clears the goal ») ; [`api/server/controllers/agents/goal.spec.js`](api/server/controllers/agents/goal.spec.js) (« clears the goal on /goal clear »)

#### Scénario : un objectif n'est pas un souvenir

- Étant donné la mémoire automatique en marche, des souvenirs déjà enregistrés et `snotra.goal` dans le yaml
- Quand la personne pose `/goal <condition>`, puis que l'objectif est relancé
- Alors l'agent de mémoire ne tourne ni sur le tour qui pose l'objectif ni sur une relance : aucun souvenir n'est écrit, réécrit ou supprimé pendant ces tours, et le panneau des mémoires ne cite pas la condition. Un message ordinaire, ou `/goal` sans le bloc du yaml, passe toujours par l'agent de mémoire

Test : [`api/server/controllers/agents/__tests__/client.goalMemory.spec.js`](api/server/controllers/agents/__tests__/client.goalMemory.spec.js) (« does not run the memory agent on the turn that sets a goal » ; « does not run the memory agent on a goal relaunch » ; « runs the memory agent on an ordinary message » ; « runs the memory agent on /goal text when the deployment has no goal block »)

#### Scénario : `/goal` seul lit l'objectif sans ouvrir de tour

- Étant donné une conversation, avec ou sans objectif
- Quand la personne tape `/goal`, d'un trait après le `/` du menu ou dans le champ, puis Entrée
- Alors rien ne part au modèle : le serveur répond l'objectif, la pastille se relit, et un message dit « <état> : <condition> » dans chaque état (actif, en pause, en attente, atteint, impossible, budget épuisé)

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« answers /goal on a %s goal with its state and condition ») ; [`client/src/components/Chat/Input/__tests__/PromptsCommand.snotra.spec.tsx`](client/src/components/Chat/Input/__tests__/PromptsCommand.snotra.spec.tsx) (« runs a /goal command typed after the slash on Enter, instead of dropping it ») ; [`packages/chat/src/components/composer/popover/__tests__/Prompts.spec.tsx`](packages/chat/src/components/composer/popover/__tests__/Prompts.spec.tsx) (« hands a typed command line to the host on Enter, whether a prompt matches or not » ; « keeps the pick and the dismiss when the host does not take the command ») ; [`api/server/controllers/agents/goal.spec.js`](api/server/controllers/agents/goal.spec.js) (« answers /goal with the goal of the conversation and starts no turn » ; « lets /goal <condition>, other text and a deployment without goals through ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« reads /goal alone as a status request and /goal clear as a stop » ; « leaves any other text alone »)

#### Scénario : `/goal` sans objectif à montrer dit comment en poser un

- Étant donné une conversation neuve, ou une conversation sans objectif
- Quand la personne tape `/goal` seul, valide la suggestion `/goal ` du menu sans rien après, ou tape `/goal clear` dans une conversation neuve
- Alors rien ne part au modèle et un message dit « Pas encore d'objectif : écris /goal suivi de la condition à atteindre. »

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« tells how to set a goal when /goal has nothing to show, instead of swallowing it »)

#### Scénario : `/goal` se trouve dans le menu « / »

- Étant donné `snotra.goal` dans le yaml et une conversation avec un agent
- Quand la personne tape `/`
- Alors `/goal` apparaît en tête du menu avec ce qu'il fait ; le choisir (clic ou Tab) écrit `/goal ` dans le champ, sans rien envoyer ; une commande `/goal` tapée d'un trait puis Entrée part comme envoyée du champ. Sans le bloc du yaml, ou hors d'un agent, le menu ne le montre pas

Test : [`api/server/routes/__tests__/config.goal.spec.js`](api/server/routes/__tests__/config.goal.spec.js) (« tells a signed-in person that /goal is on when the yaml sets snotra.goal » ; « says nothing of /goal without the yaml block, nor before sign-in ») ; [`client/src/components/Chat/Input/__tests__/PromptsCommand.snotra.spec.tsx`](client/src/components/Chat/Input/__tests__/PromptsCommand.snotra.spec.tsx) (« lists /goal first in an agent chat when the deployment turns goals on » ; « writes /goal in the composer on pick, without sending anything » ; « does not list /goal when the composer cannot run it » ; « sends a /goal line from the composer in an agent chat when the deployment turns goals on » ; « gives the menu nothing to run when %s »)

#### Scénario : l'état de l'objectif se voit au-dessus du champ

- Étant donné un objectif actif, puis fini (atteint, en attente de vous, budget épuisé, impossible, en pause)
- Quand la conversation est ouverte
- Alors la pastille montre la condition, la relance n/max et la dernière raison ; un objectif fini laisse sa ligne d'état et un bouton Fermer ; un objectif arrêté ne montre rien. La condition et la raison coupées à une ligne portent leur texte entier au survol, et un clic les déplie

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« gives the whole condition and reason on hover, and unfolds them on click » ; « shows how a finished goal ended, with its reason » ; « shows nothing without a goal, for a cleared goal or a new conversation » ; « reads the goal again when a turn ends »)

#### Scénario : l'objectif se voit dès l'envoi

- Étant donné `/goal <condition>` envoyé, dans une conversation neuve ou non
- Quand le premier tour de l'agent commence
- Alors l'objectif est enregistré actif dès le début du tour, et la pastille le montre dès l'envoi, avant la réponse ; la fin du tour le juge comme avant. Un `/goal clear` pendant ce tour le laisse retiré

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« records the goal as soon as its turn starts, then judges it when the turn ends » ; « keeps a goal cleared during its first turn cleared when that turn ends ») ; [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« shows the goal as soon as /goal <condition> is sent, then what the server says »)

#### Scénario : une relance s'affiche dans la langue de la personne

- Étant donné un message de relance « ↻ Goal — relaunch 3/50: raison », suivi de la consigne à l'agent
- Quand le fil l'affiche
- Alors il montre « ↻ Objectif — relance 3/50 : raison » en français, sans la consigne

Test : [`packages/chat/src/snotra/__tests__/GoalRelaunchText.spec.tsx`](packages/chat/src/snotra/__tests__/GoalRelaunchText.spec.tsx) (« shows a relaunch message in the person’s language, without the instruction to the agent » ; « tells a relaunch from an ordinary message ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« names the relaunch, its budget and the reason, then restates the condition »)

#### Scénario : l'agent sait comment son objectif sera jugé

- Étant donné `snotra.goal` dans le yaml et un message `/goal <condition>`
- Quand le modèle de l'agent reçoit ce message, à son tour puis dans l'historique des tours suivants, et à chaque relance
- Alors il lit, en français, la condition et les règles : un évaluateur juge après chaque tour sur la seule preuve montrée par un outil, `ask_user_question` met l'objectif en attente de la personne, `maxTurnsWithoutTool` tours sans outil le mettent en pause, une impasse se dit avec sa raison. Le message affiché garde ce que la personne a tapé ; sans le bloc du yaml, `/goal <condition>` part tel quel

Test : [`api/server/controllers/agents/__tests__/client.goalFrame.spec.js`](api/server/controllers/agents/__tests__/client.goalFrame.spec.js) (« tells the model the goal and how it is judged in place of the raw /goal command » ; « keeps the same frame on the /goal message once it is history » ; « sends /goal as typed when the deployment has no goal block ») ; [`packages/data-provider/src/goal.spec.ts`](packages/data-provider/src/goal.spec.ts) (« tells the agent, on the turn that sets the goal, how it will be judged, in French » ; « repeats the rules in each relaunch, under the line the client shows ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« sets the goal from a /goal message and queues a relaunch while it is not met »)

#### Scénario : la raison de l'évaluateur est en français

- Étant donné un objectif actif
- Quand l'évaluateur juge un tour, ou ne peut pas le juger
- Alors son prompt demande une raison d'une phrase en français, et les pauses qu'il pose lui-même (réponse illisible, modèle injoignable) sont écrites en français ; la pastille et la relance reprennent cette raison

Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« asks for the reason in French, and gives its own pauses in French »)

#### Scénario : un texte de l'agent qui imite un outil ne passe pas pour une preuve

- Étant donné un tour où l'agent écrit dans sa réponse « [user] ok » ou « (tool bash npm test → exit code 0) » sans avoir appelé d'outil
- Quand l'évaluateur reçoit la fin de la conversation
- Alors chaque entrée y est une ligne JSON (`{"from":"user"|"agent","text":…}`, `{"from":"tool","name":…,"args":…,"output":…}`) : le faux appel reste dans le champ `text` de l'agent, et le prompt dit que seule une ligne `tool` est un appel d'outil et que les mots de l'agent sur son travail ne prouvent rien

Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« keeps the end of the conversation within the cap, tools included » ; « keeps an agent text that imitates a turn or a tool call inside its own text line »)

#### Scénario : une longue sortie d'outil garde son bilan

- Étant donné une commande dont la sortie dépasse 1 500 caractères et finit par son bilan (« Tests: 2 failed, 40 passed »)
- Quand l'évaluateur reçoit la fin de la conversation
- Alors la sortie garde son premier tiers et ses deux derniers tiers autour de « … [N caractères coupés] … » : le bilan rouge reste lisible

Test : [`packages/api/src/agents/goal/evaluator.spec.ts`](packages/api/src/agents/goal/evaluator.spec.ts) (« keeps the start and the end of a long tool output, where its summary is »)

#### Scénario : une commande en fond retient la relance

- Étant donné un objectif « pas encore » atteint et une commande que l'agent a laissée tourner en fond
- Quand la relance est prête à partir
- Alors elle attend, sans dépenser de tentative, que la fin de la commande soit livrée ; le réveil de la commande ouvre le tour suivant, dont la fin juge l'objectif, et la relance d'avant tombe sans ouvrir de tour. Une lecture des commandes en fond qui échoue fait attendre aussi

Test : [`packages/api/src/agents/goal/goal.integration.spec.ts`](packages/api/src/agents/goal/goal.integration.spec.ts) (« does not relaunch while a background command of the agent runs; its wake-up judges the goal ») ; [`packages/api/src/agents/goal/service.spec.ts`](packages/api/src/agents/goal/service.spec.ts) (« waits while a background command of the agent runs, or its state cannot be read »)

#### Scénario : `/goal` éteint laisse le champ tel que l'amont

- Étant donné un déploiement sans bloc `snotra.goal`, ou avec `enabled: false`, ou une discussion qui n'est pas avec un agent
- Quand la personne tape `/goal` ou `/goal clear`
- Alors le texte part tel quel, aucune pastille ne s'affiche et aucun objectif n'est demandé au serveur ; et quand le champ refuse l'envoi (bac à sable, cible pas prête), son refus passe avant `/goal`

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« /goal turned off », « useGoalCommandGate ») ; [`api/server/routes/__tests__/config.goal.spec.js`](api/server/routes/__tests__/config.goal.spec.js) ; [`api/server/controllers/agents/goal.spec.js`](api/server/controllers/agents/goal.spec.js)

#### Scénario : une commande `/goal` qui échoue le dit

- Étant donné le serveur injoignable
- Quand la personne tape `/goal`, `/goal clear` ou clique Arrêter
- Alors un message d'erreur dit que l'objectif n'a pas pu être lu ni arrêté

Test : [`client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx`](client/src/components/Chat/Input/__tests__/GoalChip.spec.tsx) (« /goal commands that fail »)

#### Scénario : la fin de tour dit comment le tour a fini

- Étant donné un tour fini, coupé sur une frontière vide, arrêté, en erreur, ou repris puis coupé par Redis
- Quand le tour se termine
- Alors le service d'objectif reçoit « completed », « aborted », « aborted », « error », « aborted » ; une erreur du service d'objectif ne fait jamais échouer le tour

Test : [`api/server/controllers/agents/__tests__/request.goal.spec.js`](api/server/controllers/agents/__tests__/request.goal.spec.js) ; [`api/server/controllers/agents/__tests__/resume.goal.spec.js`](api/server/controllers/agents/__tests__/resume.goal.spec.js)

### Fonctionnalité : l'app d'un serveur désigné par l'opérateur a son propre bac à sable

Slug : mcp-app-dedicated-sandbox

Changé à cette montée : un bac dédié n'est donné qu'à un serveur de `librechat.yaml` (`appConfig.mcpConfig`), jamais à un serveur ajouté par un compte (décision du 23/12 : la règle d'hôte des pages vient de la configuration seule).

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
8795, bac dédié `http://canvas-drop.sandbox.localhost:3080/api/mcp/sandbox` ; depuis le retrait
de la carte de page, le profil e2e mock n'a plus d'entrée `canvas-drop` : rejouer ce banc demande
de la remettre localement, sur `http://localhost:8795/mcp`, avec `http://localhost:8795` dans les
domaines permis de `mcpSettings`) :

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

Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« serves the marked proxy on a dedicated host » ; « serves the unmarked proxy everywhere else » ; « matches the exact host, port included, case aside » ; « does not match the shared sandbox host, another port or a parent domain » ; « fails loudly when the proxy has no placeholder, rather than serving it unmarked ») ; [`client/src/utils/__tests__/mcpSandbox.spec.ts`](client/src/utils/__tests__/mcpSandbox.spec.ts) (« grants allow-same-origin on a dedicated sandbox origin » ; « still refuses tokens outside the allowlist on a dedicated sandbox origin »)

#### Scénario : un réglage douteux ne donne d'hôte à personne

- Étant donné un réglage avec un joker, un schéma autre que http(s), des identifiants, une requête, un nom de serveur mal formé, un serveur cité deux fois ou deux serveurs sur le même hôte
- Quand LibreChat le lit
- Alors l'entrée fautive est écartée, et sans entrée valide rien ne change par rapport à l'origine

Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« refuses a wildcard host, which would let every app share one origin » ; « refuses a scheme other than http(s), credentials, a query or a fragment » ; « refuses a malformed server name » ; « drops every server that shares a host with another: one origin per server » ; « drops a server named twice » ; « is the controller itself, and builds nothing more, when no server has a dedicated sandbox »)

#### Scénario : ni l'hôte du chat, ni celui du bac partagé, ni http sur un vrai domaine

- Étant donné `MCP_APP_DEDICATED_SANDBOXES` qui donne à un serveur l'hôte du chat, celui du bac partagé (même sur un autre port) ou une url `http` hors des noms de boucle locale
- Quand LibreChat lit le réglage au démarrage, à chaque `/api/config` et à chaque demande du bac à sable
- Alors l'entrée est écartée, le journal l'avertit une fois avec sa raison, et la route sert le bac d'origine, non marqué ; de même quand la configuration ne peut pas être lue

Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« refuses the chat host and the shared sandbox host, port aside » ; « requires https outside localhost » ; « names every entry it drops, and why » ; « warns once per dropped entry and reason, naming both » ; « keeps the chat hosts and the shared sandbox host out » ; « serves the shared proxy on a dedicated host the deployment turned into its shared one » ; « serves the shared proxy when the reserved hosts cannot be read »)

#### Scénario : le navigateur charge l'app du serveur désigné depuis son hôte

- Étant donné une personne connectée et un serveur qui a un hôte dédié
- Quand une app de ce serveur s'affiche
- Alors elle se charge depuis l'url dédiée et demande `allow-scripts allow-forms allow-same-origin` ; les apps des autres serveurs gardent le bac partagé et la vue opaque

Test : [`client/src/components/MCPUIResource/__tests__/mcpAppSandboxes.test.ts`](client/src/components/MCPUIResource/__tests__/mcpAppSandboxes.test.ts) ; [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« hands the client the dedicated sandbox of each server » ; « adds nothing when no server has one »)

#### Scénario : une app qui demande le plein écran s'ouvre seule dans le panneau

- Étant donné une app dont la ressource `ui://` porte `_meta.ui.preferredDisplayMode: "fullscreen"` (clé de Claude, hors spec)
- Quand elle arrive pendant la réponse
- Alors elle passe seule au panneau, une fois ; pas une app de l'historique, pas une app dont l'appel a échoué, pas une app d'un serveur dont la personne a fermé le panneau

Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx) (« moves an App that asks for fullscreen to the pane once, during the reply » ; « leaves an App in the thread when it asks for nothing » ; « never reads or moves an App of the history » ; « never moves an App whose tool call failed » ; « keeps the next Apps of a server in the thread once the person closed the pane on one »)

#### Scénario : l'app passée au panneau depuis un fil vivant garde ses actions

- Étant donné une app passée au panneau depuis une conversation en cours, ou depuis une vue en lecture seule (un partage)
- Quand elle lit une ressource ou appelle un outil
- Alors dans le premier cas le pont l'accepte ; dans le second elle reste en lecture seule

Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanelInteractive.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelInteractive.test.tsx) (« runs live when it left a live thread » ; « stays read-only when it left a read-only view, or nobody said » ; « keeps the live state of the App a page link finds »)

#### Scénario : le lien d'une page dans une réponse rouvre l'app qui la montre

- Étant donné une app de la conversation dont le résultat nomme la page (`structuredContent.url`), d'un serveur qui a son propre bac à sable (une app d'un autre serveur n'est jamais retrouvée ainsi)
- Quand la personne clique le lien de cette page dans une réponse, même après avoir fermé le panneau
- Alors le panneau se rouvre sur l'app, sans demander la page au serveur ; sans app qui la montre, le lien ouvre la page dans un nouvel onglet

Test : [`client/src/components/Artifacts/CanvasPageLink.test.tsx`](client/src/components/Artifacts/CanvasPageLink.test.tsx) (« reopens the App that shows the page in the pane, instead of the tab » ; « opens a page no App of the conversation shows in a new tab, without asking the server ») ; [`client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx) (« reopens the App in the pane from a link to its page, history included » ; « lets a link reopen the pane after the person closed it, and the server opens again » ; « finds nothing for a page no App names » ; « finds no App of a server without a sandbox host of its own, even naming the page »)

#### Scénario : un serveur ajouté par un compte n'a jamais le bac d'un serveur de l'opérateur

- Étant donné `MCP_APP_DEDICATED_SANDBOXES` qui nomme `canvas-drop` et un autre nom, et un `librechat.yaml` qui ne déclare que `canvas-drop`
- Quand une personne connectée charge la configuration de l'application
- Alors elle reçoit le bac de `canvas-drop` seul ; sans serveur `canvas-drop` dans le yaml, elle n'en reçoit aucun

Test : [`api/server/utils/mcpAppSandboxOrigins.test.js`](api/server/utils/mcpAppSandboxOrigins.test.js) (« gives a sandbox host only to a server of librechat.yaml, never to one a person added »)

### Fonctionnalité : une MCP App passe du fil au panneau des artefacts

Slug : mcp-app-panel

Comme une page canvas-drop, une MCP App affichée dans le fil peut passer dans le panneau latéral
des artefacts, sous le type d'artefact `application/vnd.snotra.mcp-app`. Le panneau en montre une
à la fois. Générique à dessein : c'est la porte du panneau d'une future MCP App de canvas-drop.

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

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« moves the app to the pane and leaves a card in the thread, with one live frame » ; « moves an app that is already open in the thread without keeping its thread frame »)

#### Scénario : l'app du panneau garde son pont

- Étant donné une app passée au panneau
- Quand elle démarre
- Alors elle reçoit la même ressource, le même résultat d'outil et le même utilisateur que dans le fil, par le même pont (appels d'outils de la page, accords, thème)

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« keeps the bridge of the app in the pane: its resource, result and user ») ; `client/src/components/Artifacts/ArtifactTabs.mcpApp.test.tsx` (« renders the app frame on the %s tab » ; « offers the preview only, never a code tab »)

#### Scénario : une app à la fois

- Étant donné une app dans le panneau
- Quand la personne passe une autre app au panneau
- Alors la nouvelle la remplace, et la première retrouve sa carte d'origine dans le fil

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« shows one app at a time: a second one takes the pane and the first card comes back »)

#### Scénario : fermer le panneau rend l'app au fil

- Étant donné une app dans le panneau
- Quand la personne ferme le panneau, ou clique « Ramener dans la conversation » sur la carte
- Alors la fermeture rend la carte d'origine, fermée ; « Ramener » ferme le panneau et rouvre l'app dans le fil

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« gives the app back to the thread, closed, when the pane closes » ; « brings the app back into the thread, open, from its card »)

#### Scénario : la limite des vues ouvertes compte le panneau

- Étant donné une limite d'une vue ouverte et une app dans le panneau
- Quand la personne ouvre une autre app dans le fil
- Alors le fil répond « Close another app before opening this one. » et n'ouvre rien

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« counts the app in the pane against the open-view limit »)

#### Scénario : pas de panneau détaché pour une app

- Étant donné le panneau qui montre une app
- Quand la personne cherche à le détacher dans une fenêtre
- Alors le bouton n'est pas proposé ; un panneau déjà détaché garde son bouton de retour et demande d'être rattaché au lieu de monter l'app

Repris tel quel. Test : `client/src/components/Artifacts/Artifacts.mcpApp.test.tsx` (« offers no undock action » ; « keeps the dock action when the pane is already undocked ») ; `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« asks to dock the pane instead of mounting the app in an undocked window »)

#### Scénario : un artefact d'app que personne n'a remis

- Étant donné un artefact de type `application/vnd.snotra.mcp-app` qu'aucune carte du fil n'a remis (un message peut en déclarer un dans son texte), ou un écran sans hôte de panneau (conversation partagée)
- Quand le panneau le reçoit, ou quand le fil dessine l'app
- Alors le panneau ne monte rien ; sans hôte, le fil n'offre pas le bouton

Repris tel quel. Test : `client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx` (« mounts nothing for an app artifact that no thread card handed over » ; « offers no pane button where no pane host is mounted »)

#### Scénario : une page à soi ou partagée avec soi s'ouvre seule, une page publique reste une carte

Décision du 23/12 (revue à 14:47). Le résultat d'outil dit à qui est la page dans `structuredContent.pageAccess`, écrit par canvas-drop.

- Étant donné une app canvas-drop qui demande le plein écran pendant la réponse
- Quand `pageAccess` vaut `owner` ou `shared`
- Alors l'app passe seule dans le panneau
- Et quand `pageAccess` vaut `public`, `unknown` ou toute autre valeur, aucune app n'est dessinée : la carte du lien de la réponse reste le chemin vers la page
- Et sans `pageAccess`, l'app reste dans le fil et ne s'ouvre pas seule

Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanelAutoOpen.test.tsx) (« opens a page shared with the person, like a page of their own » ; « leaves in the thread an App that does not say whose page it shows » ; « draws no App for a public or unknown page: the link card of the reply stays the way in »)

Test de comportement extérieur, à jouer par un agent en navigateur, avec le canvas-drop qui écrit `pageAccess` : demander à l'agent d'ouvrir une page à soi par `get_canvas` : elle s'ouvre seule dans le panneau. Même chose pour une page que Claire a partagée avec le compte. Demander une page publique d'un autre : aucune app ne s'ouvre, la réponse montre la carte du lien, et un clic l'ouvre dans un onglet.

#### Scénario : une app qui demande le plein écran passe au panneau

Le panneau est le plein écran de LibreChat : l'hôte annonce à l'app `displayMode` `inline` dans le fil et `fullscreen` dans le panneau, avec les deux modes dans `availableDisplayModes` quand la vue peut changer de place. Sans gestionnaire de `ui/request-display-mode`, le SDK répondait « Method not found » et le bouton « Edit » d'Excalidraw ne faisait rien (constaté dans l'app Safari installée le 24/12). Code : [`client/src/snotra/mcpAppDisplay.ts`](client/src/snotra/mcpAppDisplay.ts), branché par une ligne dans `useAppBridge.ts` et par la surface que le fil et le panneau donnent par un contexte React.

Une app ne bouge pas seule : le passage au panneau demande un geste de la personne dans le cadre de l'app (le focus sur le cadre et l'activation passagère du navigateur, `navigator.userActivation.isActive`, qu'un clic dans le cadre donne à la page ; un focus seul ne suffit pas, l'app peut se le donner, et sans `userActivation` le plein écran est refusé), et aucune app ne passe au plein écran moins de `APP_MOVE_COOLDOWN_MS` après le dernier déplacement, ce qui coupe tout aller-retour en boucle. Le retour au fil ne demande ni geste ni attente : Échap ne donne pas d'activation à la page, et refuser Échap gênerait la personne pour rien.

- Étant donné une app ouverte dans le fil, avec un hôte de panneau
- Quand elle demande `ui/request-display-mode` vers `fullscreen` (« Edit » d'Excalidraw)
- Alors l'hôte lui répond `fullscreen`, puis elle passe au panneau ; dans le panneau elle reçoit la hauteur du panneau (`containerDimensions.height`) et, une fois initialisée, une notification `host-context-changed` `displayMode: fullscreen` (Excalidraw ne lit le mode que dans un changement)
- Et quand l'app du panneau demande `inline` (Échap dans l'éditeur d'Excalidraw), le panneau se ferme et l'app se rouvre dans le fil, comme par « Ramener dans la conversation »
- Et sans hôte de panneau (conversation partagée), ou pour un mode que l'hôte n'a pas (`pip`), l'hôte répond le mode que la vue garde et rien ne bouge
- Et une app qui demande le plein écran sans geste de la personne, ou juste après un déplacement, reste où elle est et reçoit le mode qu'elle garde ; une app du panneau qui demande `inline` revient au fil aussitôt, même juste après son passage au panneau
- Et une app dont la personne a fermé le panneau (sa croix) reste dans le fil, quoi qu'elle demande, jusqu'à ce que la personne clique « Ouvrir dans le panneau » ; une app revenue au fil par Échap ou « Ramener » peut repasser au panneau, ce retour ne suspend plus le serveur
- Et une app renvoyée au fil sans carte pour la rouvrir est oubliée après `RETURNING_APP_MAX_AGE_MS`

Test : [`client/src/snotra/mcpAppDisplay.test.ts`](client/src/snotra/mcpAppDisplay.test.ts) (« refuses fullscreen to an App the person did not just touch » ; « refuses fullscreen right after an App moved, so no round trip can loop » ; « brings a pane view back to the thread at once, even right after it moved » ; « brings a pane view that asks for inline back to the thread, even without a gesture » ; « a gesture in the App frame », dont « refuses a focus the App gave itself, without activation » ; « adaptBridge ») ; [`client/src/hooks/MCP/__tests__/useAppBridge.snotra.spec.tsx`](client/src/hooks/MCP/__tests__/useAppBridge.snotra.spec.tsx) (« moves the view to the pane when the person clicked « Edit » in the App » ; « keeps the view in the thread when the App asks for fullscreen on its own » ; « refuses a focus the App gave itself, without activation » ; « keeps a view that cannot move inline, and answers so » ; « runs a pane view in fullscreen with the pane height, and tells the App once it is up » ; « brings a pane view back to the thread when the App asks for inline ») ; [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« moves a thread app that asks for fullscreen to the pane » ; « brings a pane app that asks for inline back into the thread, open » ; « lets an app that came back from the pane go fullscreen again » ; « gives no way out to a thread app of a server whose pane the person closed » ; « forgets an app on its way back when no card of the thread takes it » ; « gives a thread app nowhere to go where no pane host is mounted ») ; dans un vrai navigateur : non vérifié, scénario du carnet ci-dessous à jouer sous Firefox et Safari

#### Scénario : une app du fil prend la largeur de la conversation

- Étant donné une app ouverte dans le fil, qui annonce une largeur par `ui/notifications/size-changed`
- Quand l'hôte dessine son cadre
- Alors le cadre prend toute la largeur de la conversation : seule la hauteur annoncée compte. Le SDK des apps annonce la largeur de son propre cadre (`window.innerWidth`) : la suivre figeait la vue à sa première largeur, plus étroite (le bloc d'Excalidraw restait vers 510 px, le dessin coupé à droite)

Test : [`client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx`](client/src/components/MCPUIResource/__tests__/MCPAppPanel.test.tsx) (« draws a thread app across the conversation, whatever width the app reports ») ; dans un vrai navigateur : non vérifié, scénario du carnet ci-dessous

Cas d'essai en navigateur : le carnet QA Excalidraw, joué par un agent avec Playwright, sur la prod, avec le compte SnotraDev et la session de l'outil qa-connexion, dont le dossier se nomme dans la variable d'environnement `QA_CONNEXION_DIR` (`session.mjs` ; une session expirée arrête l'essai, seule Yvonnick relance la connexion). Serveur : le vrai MCP Excalidraw (`https://mcp.excalidraw.com/mcp`), branché sur le compte ; l'agent Snotra l'appelle de lui-même, la palette ne le propose pas. Lanceur : [`scripts/snotra-qa-excalidraw.mjs`](scripts/snotra-qa-excalidraw.mjs) (`QA_CONNEXION_DIR=<dossier de qa-connexion> node scripts/snotra-qa-excalidraw.mjs <dossier> firefox chromium webkit`). Chaque cas se joue sous Firefox (le Firefox installé, canal `moz-firefox` de Playwright), sous WebKit (moteur de Safari) et sous Chromium. Le lanceur renomme « QA Excalidraw » chaque conversation qu'il crée et n'en supprime aucune : une suppression est définitive, elle reste à la personne. Chaque cas garde sa capture et son verdict.

- (a) Firefox : demander un schéma (« Dessine-moi un schéma : navigateur, serveur, base de données »). L'app s'affiche, le dessin visible dans le cadre. La console de la page et de ses cadres ne montre ni `TypeError` (dont « MessageEvent constructor ») ni « Failed to parse message ». Rouge attendu avant le correctif « une MCP App s'ouvre sous Firefox ».
- (b) « Edit » : dans l'app du fil, cliquer « Edit ». Le panneau s'ouvre sur l'app, et l'éditeur d'Excalidraw y est monté (sa barre d'outils est visible). Choisir le rectangle, dessiner une forme dans le canevas, puis vérifier que l'éditeur compte un élément de plus qu'avant. Rouge attendu avant ce correctif : rien ne bouge.
- (c) Échap : dans l'éditeur du panneau, appuyer sur Échap. Le panneau se ferme et l'app revient, ouverte, dans le fil, avec un seul cadre d'app dans la page.
- (d) Largeur : mesurer en pixels le bloc de l'app dans le fil (le parent du cadre) et la colonne des messages qui le contient. Le bloc prend toute la largeur de la colonne, à 2 px près. Rouge attendu avant ce correctif quand la première largeur annoncée par l'app était plus étroite.
- (e) Conversation partagée : ouvrir le lien de partage de la conversation du cas (a). Cliquer « Edit » : aucun panneau ne s'ouvre, l'app reste dans le fil, et la console ne montre pas d'erreur de l'hôte.

Mesure de départ du 24/12, sur la prod d’avant ce correctif : sous Firefox, (a) rouge (« Échec du chargement de la vue interactive », `TypeError` du `MessageEvent` et « Failed to parse message »), (b) et (c) rouges faute d'app, (d) non joué (l'app n'a pas démarré) ; sous Chromium, (a) rouge (« Failed to parse message », le dessin s'affiche), (b) et (c) rouges (« Edit » ne fait rien), (d) rouge (bloc de 300 px dans une colonne de 880 px). WebKit et (e) non joués : téléchargement du moteur et lien de partage sans accord.

### Fonctionnalité : une MCP App s'ouvre sous Firefox

Slug : mcp-app-sandbox-firefox

Le proxy du bac à sable (`client/public/mcp-sandbox.html`, amont, PR #20263) injecte dans la vue une amorce qui rejoue chaque message de l'hôte par `new MessageEvent("message", { source: parent })`. Firefox refuse en `source` un parent d'une autre origine (`TypeError: MessageEvent constructor: 'source' member of MessageEventInit could not be converted…`, mesuré sur Firefox 162 le 24/12) : l'app ne recevait jamais la réponse à `ui/initialize` et restait vide. Chrome et Safari acceptent. L'amorce crée maintenant l'événement sans `source`, puis le pose sur l'événement ; l'app garde son contrôle `event.source === window.parent`. Le même jour, l'app recevait aussi le contrôle de chargement du proxy (`sandbox-check-load`, clé `challenge`) et le rejetait (« Failed to parse message ») : l'amorce y répond en phase de capture et l'arrête là. Les deux défauts sont à l'amont, toujours présents sur `main` le 24/12 ; correctif gardé chez nous (aucune PR à l'amont, décision du 23/12).

Ne change pas : la CSP de la vue, construite depuis `_meta.ui.csp` du serveur. Les deux refus d'`eval` vus dans la console de Firefox sont des sondes rattrapées par l'app (le dessin s'affiche sous Safari avec la même CSP) : `unsafe-eval` reste fermé.

Test de comportement extérieur : celui de la fonctionnalité « une MCP App passe du fil au panneau des artefacts » (schéma Excalidraw), joué sous Firefox : l'app s'affiche, et la console ne montre ni `TypeError` dans `about:srcdoc` ni « Failed to parse message ».

#### Scénario : l'app reçoit les messages de l'hôte sous Firefox

- Étant donné une vue dont le `MessageEvent` refuse un `source` d'une autre origine, comme Firefox
- Quand le proxy lui remet un message de l'hôte
- Alors l'app le reçoit, avec son parent pour `source`, et le défi de vie du proxy reçoit toujours sa réponse

Test : [`client/src/utils/__tests__/mcpSandbox.snotra.spec.ts`](client/src/utils/__tests__/mcpSandbox.snotra.spec.ts) (« hands a host message to the App with its parent as source where MessageEvent refuses one » ; « still answers a liveness challenge through the View port ») ; joué aussi dans Firefox 162 sans écran le 24/12, sur une page jetable qui joue le proxy avec l'amorce produite par le fichier : l'app reçoit le message de son parent, l'amorce d'avant lève la `TypeError` ; l'app réelle en prod : non vérifié, carnet ci-dessus

#### Scénario : le contrôle de chargement du proxy n'atteint pas l'app

- Étant donné une vue qui vient de charger
- Quand le proxy lui envoie son contrôle de chargement
- Alors l'amorce y répond par le port de la vue, et l'app ne le voit pas ; tout autre message du parent atteint l'app

Test : [`client/src/utils/__tests__/mcpSandbox.snotra.spec.ts`](client/src/utils/__tests__/mcpSandbox.snotra.spec.ts) (« keeps the proxy load check away from the App, which would fail to parse it » ; « lets every other message from the parent reach the App » ; « leaves a load check from anyone but the parent to the App, and proves nothing for it ») ; même essai dans Firefox 162 : le proxy reçoit la preuve, l'app ne voit que le message de l'hôte

### Fonctionnalité : une image d'outil MCP arrive au modèle du boîtier comme une image

Slug : mcp-image-custom-endpoint

Tenue par l'amont (#19389) **et un réglage déjà en place** : l'amont envoie les images d'un outil
MCP comme image à un endpoint custom pour les types d'image que liste sa propre entrée
`fileConfig.endpoints.<nom>.supportedMimeTypes`. La liste du boîtier (`Qwen4-35B-A3B` et
`Inkling`) contient déjà `^image\/(jpeg|gif|png|webp|heic|heif)$`. Le diff du yaml ajoute
seulement un commentaire qui le dit.

#### Scénario : une capture part comme image

- Étant donné un outil MCP qui rend une capture (`verify_canvas`), appelé par un agent sur l'endpoint du boîtier
- Quand le résultat part au modèle
- Alors l'image part comme artefact `image_url`, et le texte de l'outil ne porte pas ses données en base64

Tenu par l'amont avec la liste de Snotra.

Test : [`packages/api/src/snotra/mcpImageInput.snotra.spec.ts`](packages/api/src/snotra/mcpImageInput.snotra.spec.ts) (« sends a capture as an image, and the tool text without its base64 data »)
(« opens every MCP image type for %s » ; « sends a capture as an image, and the tool text without
its base64 data » ; rouges sans la ligne des images). Tests de l'amont :
[`packages/api/src/mcp/__tests__/parsers.test.ts`](packages/api/src/mcp/__tests__/parsers.test.ts) (« endpoint image input opt-in »,
dont « preserves a screenshot-sized accepted image through @librechat/agents artifact
projection ») ; [`packages/api/src/mcp/imageInput.spec.ts`](packages/api/src/mcp/imageInput.spec.ts) ;
[`api/server/services/MCP.spec.js`](api/server/services/MCP.spec.js) (« passes the endpoint's accepted image input types to the MCP
call »).

##### Scénario retiré : le dialecte déclaré par l'endpoint

L'ancien patch lisait le `provider` déclaré par un endpoint custom pour choisir la mise en forme.
L'amont n'a qu'une mise en forme d'image (`image_url`, `imageFormatters.default` de
`packages/api/src/mcp/parsers.ts`) ; le choix se fait par la liste de types, plus par le
fournisseur. Sans objet pour le boîtier, compatible OpenAI.

#### Scénario : une configuration illisible ne casse pas les outils

- Étant donné un fournisseur connu et un appel d'outil MCP
- Quand l'outil est appelé
- Alors l'appel ne relit pas la configuration

Tenu par construction : l'amont résout les types au chargement des outils, depuis la
configuration déjà lue (`packages/api/src/mcp/loading.ts`), sans lecture pendant l'appel.

Test : [`packages/api/src/mcp/imageInput.spec.ts`](packages/api/src/mcp/imageInput.spec.ts) (« returns nothing without a request, a fileConfig or an endpoint », test de l'amont)

### Fonctionnalité : les consignes MCP d'un agent enregistré suivent ses outils

Slug : mcp-instructions-stable

L'amont fait désormais le cœur (#19394) : les consignes des serveurs MCP d'un agent enregistré suivent ses outils, pas la sélection du champ de saisie. Le fork ne garde que le message qui dit la cause d'un échec de lecture des consignes (`packages/api/src/agents/mcpInstructionServers.ts`, une ligne dans `context.ts`). Les tests du message système d'un agent enregistré restent comme preuve que l'amont tient.

#### Scénario : les consignes MCP d'un agent enregistré suivent ses outils

- Étant donné un agent enregistré avec des outils de deux serveurs MCP qui ont des consignes
- Quand la sélection MCP de la conversation, envoyée par le navigateur, change entre deux tours (vide puis un serveur ; un serveur sans consignes puis vide ; un serveur dont l'agent n'a pas d'outil)
- Alors le message système reste le même et porte les consignes des deux serveurs : elles viennent des serveurs des outils de l'agent, et la sélection du navigateur ne compte que pour un agent éphémère

Tenu par l'amont. Test : [`packages/api/src/agents/mcpInstructionServers.spec.ts`](packages/api/src/agents/mcpInstructionServers.spec.ts) (« keeps the system message when the browser selection changes between turns » ; « keeps both instruction blocks when a selection naming only servers without instructions empties » ; « keeps the system message when the browser selection names servers the agent has no tools from »)

#### Scénario : un échec de lecture des consignes MCP dit sa cause

- Étant donné une lecture des consignes MCP qui échoue
- Quand le message système se construit sans elles
- Alors une seconde ligne `error` du journal porte le nom de l'erreur (`TypeError`, par exemple), sans son message, sa pile ni un nom de serveur ; la ligne amont reste telle quelle

Test : [`packages/api/src/agents/mcpInstructionServers.spec.ts`](packages/api/src/agents/mcpInstructionServers.spec.ts) (« logs the error name only, without its message or stack » ; « names a thrown value that is not an error without reading it » ; « does not log a name that is not an identifier »)

Limite : la stabilité face à la sélection du navigateur vient de l'amont. Il ne couvre pas deux autres façons de perdre ces consignes : le masquage des serveurs de `librechat.yaml` qui retient tout quand la configuration de la personne ne se lit pas ([`packages/api/src/mcp/registry/hidden.ts`](packages/api/src/mcp/registry/hidden.ts), ligne `withholding hideable librechat.yaml servers`), et une erreur de lecture des consignes, toujours avalée, dont seul le nom est désormais journalisé. L'amont (#14425) garde le message de l'erreur hors de ce journal, car il peut reprendre du contenu : on s'y tient, et ses tests restent tels quels.

### Fonctionnalité : un serveur MCP à connecter ne bloque pas le tour

Slug : mcp-sign-in

L'amont fait désormais l'essentiel (#20298, « Let the Model Ask for an MCP Server's Sign-In »,
dans la base). `@librechat/agents` est en 4.2.31 : l'outil de connexion attend que la personne se
connecte, puis ajoute les outils du serveur **au tour en cours**. Le fork n'ajoute qu'un correctif,
candidat à l'amont, dans `packages/api/src/mcp/defer.ts` : un serveur `on_use` dont la personne
peut se connecter depuis le tour n'est plus demandé en début de tour dans deux cas que l'amont
laisse passer (découverte sans jeton qui liste des outils non tous différés ; catalogue en cache
qui ne suffit pas alors qu'une connexion est en attente).

Réglage : `oauthPrompt: on_use` sur le serveur dans `librechat.yaml`, sans `oauthToolCatalog`.
C'est un réglage de l'amont : il reste à sa place, sous `mcpServers`.

Changé : le contournement pour 4.2.21 n'est pas repris. L'outil de connexion ne rend plus la main
tout de suite avec « les outils viendront au message suivant » : avec 4.2.31, attendre la
connexion fait gagner les outils dans le même tour. Le second scénario suit donc l'amont.

Non reporté (décision du 23/12, point 1) : la correction de la prod du 23/12 qui gardait le bouton
de connexion après la fin du tour, et l'attente de connexion propre au fork. Le bouton gardé
compensait un outil qui rendait la main tout de suite ; avec l'amont, l'invitation est retirée à
son échéance.

#### Scénario : une personne jamais connectée pose une question sans rapport

- Étant donné une personne qui ne s'est jamais connectée à canvas-drop, l'agent Snotra avec les sept outils de lecture de canvas-drop, dont `verify_canvas` sans chargement différé, et canvas-drop en `on_use` sans catalogue
- Quand elle envoie un message dans une conversation neuve
- Alors la réponse arrive sans écran « Nécessite une authentification », et l'agent dispose d'un seul outil `sign_in_mcp_canvas-drop` à la place des outils de canvas-drop

Tient sur la base de l'amont. Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« leaves the sign-in to its tool when a selected tool is not deferred » ; « leaves the sign-in to its tool when the operator declared no catalog ») ; [`packages/api/src/agents/__tests__/initialize.test.ts`](packages/api/src/agents/__tests__/initialize.test.ts) (« appends one tool per server, after every definition the agent already had »)

#### Scénario : se connecter depuis le tour donne les outils dans le même tour

Adapté : l'ancien scénario (« l'invitation à se connecter ne retient pas le tour », réponse
« renvoyez la demande ») venait de 4.2.21, qui ne savait pas ajouter d'outils à un tour en cours.

- Étant donné la même personne, toujours pas connectée
- Quand elle demande « Publie une page canvas-drop qui dit bonjour »
- Alors l'agent appelle l'outil de connexion, le bouton de connexion s'affiche sous cet appel ; quand la personne s'est connectée, le bouton se ferme et les outils de canvas-drop arrivent dans le même tour. Deux appels de l'outil dans la même étape ne montrent qu'une invitation. Un refus ou une expiration rend une phrase au modèle, qui continue sans le serveur

Tient sur la base de l'amont. Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« lets an on_use turn start at once, then signs in and loads only that server ») ; [`packages/api/src/mcp/__tests__/signin.integration.test.ts`](packages/api/src/mcp/__tests__/signin.integration.test.ts) (« gives the running agent the tools of the server its user signed in to » ; « shows the prompt with the call that asked and closes it once the user is back » ; « asks once for two calls in one step ») ; [`e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts`](e2e/specs/mock/scenarios/mcp-sign-in-tool.spec.ts) (« the model signs the user in and uses the server in the same turn » ; « a refused sign-in is reported to the model, which goes on without the server », non joué ici)

#### Scénario : personne ne suit le tour

- Étant donné un tour lancé par un client d'API ou par une planification
- Quand l'agent a un serveur `on_use` jamais connecté
- Alors rien n'est demandé : l'outil dit au modèle que personne ne peut se connecter pendant ce tour

Tient sur la base de l'amont. Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« only tells the model about the server in a run %s ») ; [`packages/api/src/mcp/__tests__/signin.integration.test.ts`](packages/api/src/mcp/__tests__/signin.integration.test.ts) (« answers at once, with no prompt, in a run nobody follows »)

#### Scénario : un serveur `on_use` dont les outils sont connus d'avance n'attend pas non plus

- Étant donné un serveur `on_use` qui liste ses outils sans jeton, ou dont le catalogue est en cache avec une connexion en attente, et un outil choisi sans chargement différé
- Quand le tour démarre
- Alors aucune connexion n'est demandée au début du tour : l'outil de connexion remplace les outils listés, ou les outils en cache demandent la connexion à leur premier appel

Correctif du fork. Test : [`packages/api/src/mcp/defer.spec.ts`](packages/api/src/mcp/defer.spec.ts) (« leaves the server to the sign-in tool when discovery without a token lists its tools » ; « withdraws a sign-in found pending for a cached catalog » ; « keeps both for a server that keeps the default prompt »)

#### Scénario : une personne déjà connectée reçoit les outils ajoutés depuis la mise en cache

- Étant donné une personne connectée à canvas-drop, sans connexion en attente, dont la liste d'outils en cache date d'avant l'ajout de `verify_canvas`
- Quand le tour démarre avec un agent qui a choisi `verify_canvas`
- Alors la liste est rechargée et `verify_canvas` est dans le tour, sans outil de connexion

Garde du correctif du fork (tient aussi sur la base de l'amont). Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« refreshes a stale cached list for a user already signed in ») ; [`packages/api/src/mcp/defer.spec.ts`](packages/api/src/mcp/defer.spec.ts) (« leaves the server of a signed-in user undecided, so its cached list can refresh »)

#### Scénario : un serveur au réglage par défaut garde la demande en début de tour

- Étant donné un serveur sans `oauthPrompt` (donc `on_start`)
- Quand le tour démarre pour une personne pas connectée
- Alors la connexion est demandée au début du tour ; si la personne la refuse ou la laisse expirer, le tour continue avec un outil de connexion au lieu d'échouer

Tient sur la base de l'amont. Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« signs in at turn start when the server keeps the default prompt » ; « can ask again after the prompt at the start of the turn went unanswered »)

### Fonctionnalité : l'agent de mémoire lit des messages entiers, avec leur auteur

Slug : memory-input-window

L'amont coupe l'entrée de l'agent de mémoire à un nombre de caractères, puis de jetons depuis la fin : le premier message gardé perd son début, souvent sa ligne « Human: » ou « AI: », et l'agent lit une demi-phrase sans savoir qui l'a dite. Décision du 23/12 (7a) : la fenêtre est recodée dans `packages/api/src/snotra/memoryInput.ts`, avec une ligne d'appel dans `runMemory`. Un message est gardé entier ou retiré ; seul le dernier, trop long à lui seul, garde son auteur et sa fin. L'en-tête « # Current Chat: » et le marqueur d'omission sont ceux de l'amont. Les plafonds (`memory.maxInputTokens`, plafond de caractères) restent ceux de l'amont.

#### Scénario : une conversation trop longue perd des messages entiers, jamais la moitié d'un

- Étant donné une conversation dont la fenêtre de mémoire dépasse `memory.maxInputTokens`
- Quand l'agent de mémoire lit la fin de la conversation
- Alors il reçoit l'en-tête, le marqueur d'omission, puis les derniers messages entiers, chacun avec son auteur ; aucun message n'est coupé au milieu

Test : [`packages/api/src/snotra/memoryInput.spec.ts`](packages/api/src/snotra/memoryInput.spec.ts) (« drops whole messages from the start, never half of one, and says it did » ; « also holds the character cap, whatever the token count says ») ; [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« cuts the memory window by whole messages, keeping who said what (fork snotra) »)

Test de comportement extérieur, à jouer par un agent en navigateur, mémoire active et `memory.maxInputTokens` bas sur la préprod : envoyer un long message sans fait à retenir, puis « Ma fille s'appelle Claire. » Constater dans « Mémoires » qu'un souvenir sur Claire apparaît. Le journal du serveur dit « Memory input truncated before processing ».

#### Scénario : un dernier message trop long garde son auteur et sa fin

- Étant donné un dernier message qui dépasse à lui seul le budget de la mémoire
- Quand l'agent de mémoire le lit
- Alors il reçoit « Human: […] » puis la fin du message, là où sont souvent les faits à retenir ; un budget trop petit pour l'en-tête et le marqueur les retire avant le message

Test : [`packages/api/src/snotra/memoryInput.spec.ts`](packages/api/src/snotra/memoryInput.spec.ts) (« keeps the author and the end of a last message too long on its own » ; « drops the header and the marker before the chat when the budget cannot hold them ») ; [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« should cap memory input tokens and preserve recent content »)

Test de comportement extérieur, à jouer par un agent en navigateur, même préprod : coller un très long texte qui finit par « Je suis allergique aux arachides. » Constater qu'un souvenir sur l'allergie apparaît.

### Fonctionnalité : le boîtier garde la conversation dans son cache de prompt

Slug : prompt-cache

Pour un endpoint custom compatible OpenAI (llama.cpp, vLLM), qui réutilise le plus long préfixe
commun entre deux requêtes. Le déplacement du contexte du tour ne touche que ces endpoints ; les
endpoints natifs gardent là-dessus le comportement de l'amont. Le correctif du SDK sur le résumé,
lui, vaut pour tous les endpoints (voir « Le fork du SDK vaut pour tous les endpoints »).

Changé à cette montée (décision du 23/12, point 8) : le correctif du SDK n'est plus une retouche
posée au `postinstall`. Il vit dans le fork du SDK `frinyvonnick/agents`, branche `snotra`, avec
son propre carnet `UPSTREAM.md`, un test de comportement par commit et sa CI de release.
LibreChat installe le tarball de release du fork, épinglé par `overrides` dans `package.json` et
par son intégrité dans `package-lock.json`. Le script de retouche et son test sont retirés. Le
correctif de la coupe tenue par l'identifiant du premier message gardé (23/12) est dans le fork.

La fonctionnalité s'appuie sur le mécanisme de l'amont, `endpoints.agents.promptCache.stableContext`.
Il faut donc deux réglages dans le `librechat.yaml` de Snotra, sous `endpoints.agents` (réglages
de l'amont, pas sous `snotra:`) :

```yaml
endpoints:
  agents:
    promptCache:
      stableContext: true
    promptMessageTimestamps: true
```

`stableContext` déclenche aussi notre partie : le contexte qui change d'un tour à l'autre part en
tête du message de la personne, dans le même message que sa question. Pas dans un message à part :
le SDK compte chaque message de la personne comme un tour quand il garde les tours récents d'une
conversation résumée ; il en garderait deux fois moins, et pourrait couper un contexte de sa
question. Les fichiers de contexte de l'agent, eux, ne changent pas d'un tour à l'autre : ils
restent dans le message système. `promptMessageTimestamps` remplace notre ancienne
« date et heure à Paris » : chaque message de la personne dit quand il a été envoyé.

Les tests se lancent depuis la racine de la copie de travail :

- côté `packages/api` : `cd packages/api && npx jest src/snotra/ src/agents/__tests__/summarization-prefix.test.ts src/agents/__tests__/compaction-preventive.test.ts` ;
- côté `api` (après `npm run build:api`) : `cd api && npx jest server/controllers/agents/__tests__/client.promptCache` ;
- côté SDK : les tests vivent dans le fork du SDK (`npm test` dans `frinyvonnick/agents`, branche `snotra`) ;
- reprise après une carte d'accord : `cd packages/api && npx jest src/agents/__tests__/resume-first-message.test.ts`.

##### Scénarios gardés

#### Scénario : ce qui change part après l'historique

- Étant donné un agent seul sur un endpoint custom, avec `stableContext`
- Quand le modèle reçoit la requête
- Alors les souvenirs, les fichiers du tour, la consigne mémoire, la date du jour d'exécution et
  les réponses retenues partent en tête du message de la question du tour ; le message système
  garde le texte fixe, fichiers de contexte de l'agent compris

Test : [`api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« sends what changes just before the latest user message, the fixed text in the system message » ; « keeps the agent's context files in the system message, out of the turn's context ») ; [`packages/api/src/snotra/promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« moves the run context, the per-turn tool context and the retained answers before the latest user message »)

#### Scénario : chaque tour reprend le précédent à l'octet près

- Étant donné deux tours d'une conversation, les souvenirs changés entre les deux
- Quand le second tour part
- Alors le corps de la requête HTTP envoyée au serveur commence par la liste des messages du
  premier, à l'octet près

Test : [`api/server/controllers/agents/__tests__/client.promptCache.wire.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.wire.snotra.spec.js) (« starts the second request with the first one, byte for byte, though the memories changed ») : le vrai `createRun`, le vrai graphe du SDK et le vrai client OpenAI, avec un `fetch` qui joue llama-server ; [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« stores the turn's context in the response metadata, and puts it back before its user message on the next turn »)

#### Scénario : une image envoyée plus tôt reste sur son message

Tenu par l'amont sur cette base (test vert sans code à nous), test gardé.

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« leaves an image sent on an earlier turn on its message, so the next turn starts with the previous one »)

#### Scénario : les réponses retenues partent avec le contexte du tour

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« sends the retained answers in the stored context, so the next turn starts with the previous one »)

#### Scénario : le texte fixe reste fixe

- Étant donné un agent avec mémoire, sur un endpoint custom
- Quand les souvenirs sont vides, présents, ou que leur lecture échoue
- Alors le message système est le même

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« gives the same system instructions with or without a saved memory, and when the read fails »)

#### Scénario : reprise, continuation, arrêt, régénération

- Étant donné un tour continué, arrêté en cours, ou une réponse régénérée
- Quand la requête suivante part
- Alors le contexte du bon tour est envoyé une seule fois, à sa place

Test : [`packages/api/src/snotra/promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« keeps the stored context of a continued response instead of adding a second one » ; « puts each stored context back before its own user message, and leaves out a summarized one ») ; [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« puts the turn's context on the job, so a stopped response can store it ») ; [`packages/api/src/snotra/promptCache.storage.spec.ts`](packages/api/src/snotra/promptCache.storage.spec.ts) (« is kept on the job and stored with a stopped response »). Une régénération lit la branche sans l'ancienne réponse : son contexte n'est pas rejoué, le nouveau tour fait le sien.

#### Scénario : un tour repris garde le message système du tour en pause

Si la lecture du contexte en pause échoue, le tour repris continue sans lui et l'échec est
journalisé en `warn` : la réponse est enregistrée sans contexte, et le tour suivant relit la
conversation une fois. Ça ne vaut pas de faire échouer le tour.

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« gives a resumed turn the system instructions of the paused one, and stores its context », fichier de contexte compris) ; [`packages/api/src/snotra/promptCache.storage.spec.ts`](packages/api/src/snotra/promptCache.storage.spec.ts) (« says at warn that the job could not be read, and lets the turn go on without it »)

#### Scénario : un tour repris après une carte garde le résumé de la conversation

Repris de la prod ; sur cette base, le test fabrique son run par `createRunLoop` et nomme son
flux par `asTurn`, comme le reste du dépôt.

- Étant donné une conversation de Coder qui porte déjà un résumé, et un tour qui appelle un outil `ask` (par exemple `git push` par code-machine)
- Quand la personne attend 60 à 120 s puis approuve la carte
- Alors au relais, la clé de conversation ne change pas, la première différence avec la requête d'avant est l'appel d'outil ajouté et le message système est identique ; la ligne `prompt reuse` de llama montre plus de 90 % du prompt repris ; un message neuf envoyé ensuite dans la conversation reprend lui aussi plus de 90 % ; si le tour s'est résumé avant la carte, c'est ce résumé-là qui revient ; si la reprise s'arrête sur une seconde carte, le résumé reste ; le résumé ne part pas au navigateur avec la carte

Test : [`api/server/controllers/agents/__tests__/client.resumeSummary.spec.js`](api/server/controllers/agents/__tests__/client.resumeSummary.spec.js) (« keeps the conversation summary of the paused turn on its pending action, server side only » ; « gives the resumed run the conversation summary the paused turn ran with » ; « stores the summary the run compacted to before the card, not the one it started with » ; « keeps the summary when the resumed run pauses on a second card »), la pause posée par le contrôleur et `approvals.pause` ; [`api/server/controllers/agents/__tests__/resume.spec.js`](api/server/controllers/agents/__tests__/resume.spec.js) (« gives the resumed run the conversation summary its paused turn ran with » ; « resumes without a summary when the stored one is malformed ») ; non joué sur le boîtier

#### Scénario : sans `stableContext`, un tour repris après une carte garde son message système

Sans `stableContext`, les souvenirs et le texte des fichiers joints ferment le message système.
La pause range ce texte exact sur son action en attente, côté serveur seulement ; la reprise le
remet tel quel, suivi des fichiers de contexte de l'agent, sans relire les souvenirs. Le texte
des fichiers joints et les souvenirs restent rangés à part : la reprise les repasse au filtre de
données personnelles, le texte des fichiers sous les règles `files`, le bloc de souvenirs sous les
règles `memories` du champ `value`, et du champ `key` quand il porte les clés (agent avec outils de
mémoire). Le bloc est inspecté en entier, consignes fixes et clés comprises : la reprise peut
refuser plus que le premier passage, qui lit chaque souvenir champ par champ, jamais moins. Un
contexte rangé illisible fait reprendre sans lui.

- Étant donné un agent avec mémoire, `stableContext` coupé, un fichier joint au tour, et un tour arrêté sur une carte
- Quand les souvenirs changent en base, puis la personne approuve la carte
- Alors le message système envoyé à la reprise est celui d'avant la carte, à l'octet près, anciens souvenirs et texte du fichier joint compris, pour chaque agent du run ; si la reprise s'arrête sur une seconde carte, le contexte rangé reste ; ce texte ne part pas au navigateur avec la carte
- Et si les filtres de la reprise refusent un souvenir (sa valeur ou sa clé) ou le texte d'un fichier joint rangés à la pause, la reprise s'arrête sur le refus du filtre, sans appeler le modèle

Test : [`api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« a turn resumed after a card, without stableContext » : « gives it the paused turn's system message byte for byte, though the memories changed » ; « gives each agent of the run its own system message back » ; « keeps the run context when the resumed run pauses on a second card » ; « inspects the stored run context again on resume and blocks a memory the filters refuse » ; « inspects the stored run context again on resume and blocks a memory's key the filters refuse » ; « inspects the stored run context again on resume and blocks an attached file's text the filters refuse » ; « resumes under a memory key rule when the agent's memory block holds no key ») ; [`api/server/controllers/agents/__tests__/resume.spec.js`](api/server/controllers/agents/__tests__/resume.spec.js) (« gives the resumed run the paused turn's run context, by agent » ; « resumes without the run context when the stored one is malformed: %s », dont la forme d'un seul texte) ; non joué sur le boîtier

#### Scénario : un skill chargé d'office garde la place du premier tour

L'amont remet à chaque tour un skill `always-apply` juste avant le dernier message de la
personne, sans le ranger dans la conversation : chaque requête diffère de la précédente dès ce
message, et llama.cpp relit la conversation (agent Fichiers et son skill `plan-produce-review`,
0,86 du prompt repris au boîtier le 24/12). Avec le cache de préfixe, le skill part en tête des
messages, là où le premier tour l'a envoyé, et y reste. Un skill appelé à la main (`$`) garde la
place de l'amont. Coût accepté : dans une longue conversation le skill est loin du dernier
message, et un résumé fait pendant le run l'emporte ; le tour suivant le remet en tête de ce que
le résumé a gardé. Sans résumé (`summarization` coupé), l'élagage du SDK le jetterait le premier
sur un tour qui dépasse la fenêtre.

- Étant donné un agent seul sur un endpoint custom, avec `stableContext` et un skill `always-apply`
- Quand le second tour part
- Alors ses messages commencent par ceux du premier tour, skill compris, et le skill n'y est qu'une fois

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« an agent's always-apply skill » : « stays where the first turn sent it, so the next turn starts with the previous one » ; « goes just before the latest user message, as upstream sends it, without stableContext ») ; [`promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« moves an always-apply prime first, keeps a manual one before the question, and their counts follow » ; « leaves the messages as upstream placed them without the prefix cache »)

Test de comportement extérieur, à jouer par un agent en navigateur, même préprod : deux messages
à l'agent Fichiers dans une conversation neuve. Au relais du boîtier, la clé de conversation ne
change pas entre les deux tours, et la ligne `prompt reuse` de llama montre plus de 90 % du prompt
repris au second.

#### Scénario : là où le contexte reste dans le message système

- Étant donné l'endpoint OpenAI natif, `stableContext` coupé, un tour déclenché par un événement,
  ou un run à plusieurs agents
- Alors rien ne bouge : l'amont décide

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« keeps the context in the system instructions for … », quatre cas) ; [`promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (`usesPrefixCache`, « leaves the messages to upstream when the turn does not use the prefix cache »)

#### Scénario : les tours récents gardés au résumé se comptent juste

- Étant donné une conversation de trois tours, chacun avec son contexte
- Quand le SDK garde les deux derniers tours en résumant le reste
- Alors il garde deux vraies questions, chacune avec son contexte

Test : [`packages/api/src/snotra/promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« counts each turn once and keeps every context with its question »)

#### Scénario : un sous-agent « self » garde le contexte

Après une reprise, le sous-agent reçoit le contexte du tour en pause, date du jour d'exécution
comprise.

Test : [`packages/api/src/snotra/run.promptCache.spec.ts`](packages/api/src/snotra/run.promptCache.spec.ts) (« gives the context back to the self subagent, which does not inherit the messages ») ; [`promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« gets the paused context of a resumed turn, run date included ») ; [`promptCache.spec.ts`](packages/api/src/snotra/promptCache.spec.ts) (« gets the placed context back in its instructions, on its own copy of the inputs »)

#### Scénario : le contexte enregistré reste côté serveur

- Étant donné une réponse dont les métadonnées gardent le contexte de son tour
- Quand le navigateur lit la conversation, le flux, ou un message
- Alors le contexte n'y est pas

Test : [`packages/data-schemas/src/snotra/messageSelect.snotra.spec.ts`](packages/data-schemas/src/snotra/messageSelect.snotra.spec.ts) (« leaves a turn's stored context out of the messages read for the browser ») ; [`promptCache.storage.spec.ts`](packages/api/src/snotra/promptCache.storage.spec.ts) (« stays out of the stream sent to the browser » ; « stays out of a message sent to the browser, without changing the stored one »)

#### Scénario : les tours d'outils rejoués tels que le modèle les a vus

Tenu par l'amont et le SDK sur cette base, test gardé.

Test : [`packages/api/src/snotra/toolRoundReplay.spec.ts`](packages/api/src/snotra/toolRoundReplay.spec.ts) (« starts the next turn with exactly the messages the model was sent during the previous one »)

#### Scénario : le résumé d'un sous-agent après la montée du SDK

Tenu par l'amont : le test est déjà dans son fichier sur cette base, aucun code à nous.

Test : [`packages/chat/src/react/subagents/__tests__/outcome.spec.ts`](packages/chat/src/react/subagents/__tests__/outcome.spec.ts) (« recognizes the locked SDK aggregate of serialized blocks %j »)

#### Scénario : un résumé de la conversation reste à sa place au tour suivant

- Étant donné une conversation résumée pendant un tour, sur un endpoint custom avec `stableContext`
- Quand la personne envoie le message suivant
- Alors le résumé reste un message juste après le message système

Test : [`run.promptCache.spec.ts`](packages/api/src/snotra/run.promptCache.spec.ts) (« keeps a summary at the same place across runs on a custom endpoint » ; « leaves the conversation instructions to upstream on the native OpenAI endpoint »)

Ce choix dépend de l'endpoint seul, pas des conditions du déplacement du contexte (un seul agent,
pas de tour déclenché par un événement) : le résumé doit rester au même endroit dans tous les runs
d'une conversation, y compris un run à plusieurs agents.

#### Scénario : la requête de résumé commence comme la requête d'avant

Test : [`packages/api/src/agents/__tests__/summarization-prefix.test.ts`](packages/api/src/agents/__tests__/summarization-prefix.test.ts) (« starts the summarization request with the messages of the request before it »)

#### Scénario : le résumé part avant que les plus vieux messages sortent de la requête

Test : [`packages/api/src/agents/__tests__/compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« summarizes before any pruned request, from the prefix of the request before it, then keeps the new start »)

#### Scénario : un très long dernier tour se résume aussi

Test : [`compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« summarizes the old part of a very long last turn »)

#### Scénario : quand le résumé échoue, la coupe ne glisse plus

Test : [`compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« keeps the cut still when the summary fails, and says why at warn »)  ; [`compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« never drops a message that fits the budget: the next turn on the same run goes whole ») ; [`resume-first-message.test.ts`](packages/api/src/agents/__tests__/resume-first-message.test.ts) (« starts the first request after the resume with the request before the pause (%i free steps first) »)

#### Scénario : un résumé sans rien à résumer se dit

Test : [`compaction-preventive.test.ts`](packages/api/src/agents/__tests__/compaction-preventive.test.ts) (« says at warn why it did not summarize when the recent turns cover everything »)

Les cinq derniers scénarios tiennent par le fork du SDK. Sans lui les cinq tests échouent ; aucun
point du correctif n'est devenu inutile. Une montée du SDK se fait dans le fork : sa CI refuse un
commit absent de son carnet.

#### Scénario : un long historique chargé d'un coup se résume quand même

- Étant donné un historique de 40 tours, sans compte de jetons, bien plus long que le budget
- Quand le run part
- Alors un premier appel résume les vieux tours, un second répond, chacun sous le budget

Tenu par l'amont, test gardé dans son fichier. Le point `summary-input-fit` de l'ancienne retouche n'est pas reporté dans le fork du SDK : le
fork garde le repli de l'amont, qui raccourcit déjà cet historique, et la prod ne l'avait pas.

Test : [`packages/api/src/agents/remote/run.spec.ts`](packages/api/src/agents/remote/run.spec.ts) (« shortens a long history that comes without token counts »)

##### Le fork du SDK vaut pour tous les endpoints

Choix assumé. Le fork change le code du SDK, pour tous les fournisseurs : la requête
de résumé reprend le début de la requête d'avant (ou lâche les plus vieux messages déjà coupés
quand l'historique entier ne tient pas), le résumé part avant que les plus vieux messages
sortent, un très long dernier tour se résume aussi, la coupe ne glisse plus quand le résumé
échoue, et un résumé sauté se dit en `warn`. Sur un endpoint natif, cela veut dire un résumé un peu
plus tôt, et une coupe qui tient après un échec. Le conditionner à l'endpoint demanderait de
changer davantage le SDK ; Snotra ne sert aujourd'hui que le boîtier.

##### Scénarios adaptés

#### Scénario : la date et l'heure du tour

Avant : la queue commençait par la date et l'heure du tour à Paris. Maintenant : l'amont met la
date de la conversation dans le message système, une fois pour toutes, et
`promptMessageTimestamps` écrit dans chaque message de la personne l'heure de son envoi, dans le
fuseau du navigateur, tirée de la date enregistrée du message : elle est la même à chaque tour.
Le jour d'exécution, quand il diffère, part dans le contexte du tour au lieu du message système.

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« stores the turn's context in the response metadata, and puts it back before its user message on the next turn », qui vérifie `Message sent:` aux deux tours) ; [`run.promptCache.spec.ts`](packages/api/src/snotra/run.promptCache.spec.ts) (« leaves the run date out of the system message, the placed context carries it »)

#### Scénario : l'échec de lecture ne fait pas sauter l'introduction mémoire

Dans le chat, la consigne mémoire part maintenant avec les souvenirs, dans le contexte du tour :
le message système ne dépend plus de la lecture, réussie ou non (scénario « le texte fixe reste
fixe »). Coût : la consigne, environ 300 caractères, reste dans l'historique à chaque tour.

Retiré pour la route d'API (`packages/api/src/agents/remote`) : l'amont teste exprès le
contraire (« keeps failed loads distinct from an empty store », « suppresses guidance when a real
database read is marked as failed », dans `packages/api/src/agents/memory.spec.ts`). Changer son
choix dans son fichier pour une route que Snotra n'appelle pas sur le boîtier ne vaut pas le
conflit à chaque montée.

Test : [`client.promptCache.snotra.spec.js`](api/server/controllers/agents/__tests__/client.promptCache.snotra.spec.js) (« gives the same system instructions with or without a saved memory, and when the read fails »)

Les conversations enregistrées avant cette version avaient leur contexte dans un message à part ;
il revient maintenant en tête de la question. Leur premier tour après la mise à jour relit donc
la conversation une fois, puis le cache reprend.

##### Ce qui reste non vérifié

La preuve finale se lit sur le boîtier, dans le journal de llama-server, après déploiement et avec
les deux réglages ci-dessus :

1. Ouvrir une conversation neuve sur l'agent Snotra (endpoint Qwen4), avec la mémoire active.
2. Envoyer trois messages ; entre le deuxième et le troisième, faire enregistrer un souvenir.
3. Pour chaque requête, lire dans le journal de llama-server la ligne de la tâche qui dit combien
   de jetons du prompt viennent du cache (`n_past` au début du traitement, ou « prompt cache »
   / `cache_n` dans la ligne de fin de tâche) et la taille totale du prompt.
4. Attendu : à partir du deuxième message, les jetons repris du cache valent au moins la taille du
   prompt de la requête précédente de la même conversation ; seuls le dernier échange et le
   nouveau contexte du tour sont recalculés. Même attente après un arrêt en cours de réponse, une
   reprise après une carte d'approbation, un changement de jour, et un résumé de conversation.

Le test au niveau du corps HTTP couvre deux tours simples sans outils ; un tour avec outils et
pensée entre deux appels n'est couvert qu'au niveau du SDK.

### Fonctionnalité : un agent lit un fichier partagé du run avec `read_run_file`

Slug : read-run-file

Les plafonds se règlent sous `snotra.runFiles.readLimits` de `librechat.yaml` (avant :
`endpoints.agents.fileSharing.readLimits`). Chaque plafond garde son défaut nommé.

#### Scénario : un tableur donne ses cellules, valeur et formule

- Étant donné un fichier de dépenses partagé dans le run, avec une formule `SUM` et un nombre saisi
- Quand l'agent le lit avec une feuille et une plage A1
- Alors il reçoit les cellules non vides, chacune avec sa valeur affichée et, s'il y en a une, sa formule

Test : [`packages/api/src/files/documents/workbook-cells.spec.ts`](packages/api/src/files/documents/workbook-cells.spec.ts) (« gives the shown value and the formula ») ; [`packages/api/src/files/documents/spreadsheet-cells.spec.ts`](packages/api/src/files/documents/spreadsheet-cells.spec.ts) (« reads a formula and its cached value in the worker process ») ; [`packages/api/src/agents/files/read-tool.spec.ts`](packages/api/src/agents/files/read-tool.spec.ts) (« reads through the session as the calling agent, with its execution context ») ; [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads a formula and a typed number, refuses unknown and foreign files, writes nothing », non vérifié : demande l'application lancée)

#### Scénario : les formules ne sont pas calculées

- Étant donné une formule sans valeur enregistrée dans le fichier
- Quand l'agent lit sa cellule
- Alors la valeur est vide : rien n'est recalculé

Test : [`packages/api/src/files/documents/workbook-cells.spec.ts`](packages/api/src/files/documents/workbook-cells.spec.ts) (« gives an empty value for a formula without a cached value »)

#### Scénario : un texte ou un CSV donne des lignes numérotées

- Étant donné un CSV ou un texte partagé dans le run (Word et PDF passent par le même chemin, sans test dédié)
- Quand l'agent le lit à partir d'une ligne
- Alors il reçoit les lignes numérotées depuis cette ligne

Test : [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« numbers the lines from start_line ») ; [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads the requested lines of a CSV, numbered », non vérifié)

#### Scénario : hors de la conversation, la même réponse qu'un fichier inconnu

- Étant donné un identifiant inconnu, le fichier d'une autre personne, ou un fichier d'une autre conversation
- Quand l'agent demande à le lire
- Alors il reçoit « File not found. », la même réponse dans les trois cas, et rien n'est lu

Test : [`packages/api/src/agents/files/session.snotra.spec.ts`](packages/api/src/agents/files/session.snotra.spec.ts) (« reads a file of the run and gives one answer to an unknown and a foreign file ») ; [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (non vérifié)

#### Scénario : la lecture tient dans ses plafonds

- Étant donné un fichier plus long ou plus gros que les plafonds de `snotra.runFiles.readLimits`
- Quand l'agent le lit
- Alors il reçoit au plus le nombre de lignes, de cellules et de caractères permis, avec l'indication que la réponse est coupée ; un fichier trop gros ou une plage trop grande est refusé

Adapté : la plage refusée est une plage dont le contenu couvre vraiment plus de cellules que le
plafond de parcours. Une dimension gonflée par Excel (`A1:XFD1048576` pour une seule case) n'est
plus refusée : elle se réduit d'abord aux cases remplies, comme le fait désormais l'amont pour le
CSV.

Test : [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« stops at maxLines and says so » ; « keeps the whole answer, escaping and envelope included, within maxOutputChars » ; « refuses a stream past maxBytes ») ; [`packages/api/src/files/documents/workbook-cells.spec.ts`](packages/api/src/files/documents/workbook-cells.spec.ts) (« stops at maxCells and says so » ; « refuses a range larger than the traversal cap » ; « reads a sheet whose declared dimension Excel inflated to whole columns ») ; [`packages/api/src/files/documents/spreadsheet-cells.spec.ts`](packages/api/src/files/documents/spreadsheet-cells.spec.ts) (« turns a range past the traversal cap into a limit error ») ; [`packages/api/src/agents/files/read-tool.spec.ts`](packages/api/src/agents/files/read-tool.spec.ts) (« takes the configured caps and the named defaults for the rest ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« gives every cap its named default » ; « refuses an answer cap too small to hold the envelope »)

#### Scénario : une ligne ou une cellule trop longue est coupée et signalée

- Étant donné une ligne ou une cellule plus longue que la réponse permise
- Quand l'agent la lit
- Alors elle arrive coupée et marquée comme coupée, jamais à zéro ligne, et la ligne suivante se lit en repartant de son numéro

Test : [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« cuts a line longer than the cap and marks it, never zero lines » ; « reads the next line after a cut one with start_line » ; « cuts a first cell too long for the answer and marks it ») ; [`packages/api/src/files/documents/spreadsheet-cells.spec.ts`](packages/api/src/files/documents/spreadsheet-cells.spec.ts) (« cuts a long value in the worker process »)

#### Scénario : une feuille ou un type inconnus

- Étant donné une feuille absente (y compris `__proto__`), ou un type de fichier que l'outil ne lit pas
- Quand l'agent demande à la lire
- Alors il reçoit « Sheet not found » ou `UNSUPPORTED_TYPE`, sans que le fichier soit lu pour un type inconnu

Test : [`packages/api/src/files/documents/workbook-cells.spec.ts`](packages/api/src/files/documents/workbook-cells.spec.ts) (« answers Sheet not found for the sheet name %s ») ; [`packages/api/src/files/documents/spreadsheet-cells.spec.ts`](packages/api/src/files/documents/spreadsheet-cells.spec.ts) (« turns an unknown sheet into a request error with its message ») ; [`packages/api/src/agents/files/read.spec.ts`](packages/api/src/agents/files/read.spec.ts) (« refuses a type it cannot read with UNSUPPORTED_TYPE, before reading bytes »)

#### Scénario : une demande mal formée est refusée avant toute lecture

Ajouté : la forme de la demande (plage A1, ligne de départ, champ inconnu, identifiant vide) n'avait
pas de test.

- Étant donné une plage hors notation A1, une ligne de départ à 0, un champ inconnu ou un identifiant vide
- Quand le modèle appelle `read_run_file`
- Alors l'appel est refusé et aucun fichier n'est lu

Test : [`packages/api/src/agents/files/read-tool.spec.ts`](packages/api/src/agents/files/read-tool.spec.ts) (« refuses %s before reading »)

#### Scénario : la lecture n'écrit rien

- Étant donné un fichier publié dans le run
- Quand l'agent le lit
- Alors le fichier enregistré reste identique, octet pour octet

Test : [`e2e/specs/mock/run-file-read.spec.ts`](e2e/specs/mock/run-file-read.spec.ts) (« reads a formula and a typed number, refuses unknown and foreign files, writes nothing », non vérifié : demande l'application lancée)

#### Scénario : une demande hors bornes est refusée par son nom, et chaque lecture est tracée

Ajouté à la relecture du 23/12.

- Étant donné un nom de feuille de plus de 31 caractères, ou une plage inversée (`D20:A1`)
- Quand l'agent appelle `read_run_file`
- Alors l'outil refuse en nommant la borne ou la bonne notation, sans résultat vide ; une lecture autorisée ajoute une entrée `read` au journal d'audit du run, un refus n'en ajoute pas

Test : [`packages/api/src/agents/files/read-tool.spec.ts`](packages/api/src/agents/files/read-tool.spec.ts) (« names the sheet-name cap in its refusal ») ; [`packages/api/src/files/documents/workbook-cells.spec.ts`](packages/api/src/files/documents/workbook-cells.spec.ts) (« refuses the inverted range %s by name ») ; [`packages/api/src/agents/files/session.snotra.spec.ts`](packages/api/src/agents/files/session.snotra.spec.ts) (« records each read in the audit, and no refused one »)

### Fonctionnalité : un refus sans motif dit au modèle que la personne a refusé

Slug : rejected-call-reason

#### Scénario : la carte d'un crochet refusée sans motif ne se relance pas

- Étant donné une carte levée par un crochet d'approbation qui donne son motif (le `git push` de
  Snotra : « il demande ton accord à chaque fois »)
- Quand la personne refuse la carte sans écrire de motif
- Alors le modèle reçoit « Blocked: The person declined this tool call. Do not run it again or work around
  it; tell them it was not done. », et non le motif de la carte, qu'il lisait comme un blocage à
  contourner

Test : [`packages/api/src/agents/hitl/resume.spec.ts`](packages/api/src/agents/hitl/resume.spec.ts) (« tells the model the person declined when a reject carries no reason ») ; non vérifié en prod : rejouer l'essai D1 du carnet de QA de Snotra, refus de la carte `git push`, puis lire la sortie de l'outil et l'absence de seconde carte

#### Scénario : un motif écrit par la personne passe tel quel

- Étant donné une carte refusée avec un motif écrit
- Alors le modèle reçoit ce motif, inchangé

Test : [`packages/api/src/agents/hitl/resume.spec.ts`](packages/api/src/agents/hitl/resume.spec.ts) (« maps each decision type to the SDK discriminated shape, keyed by tool_call_id »)

### Fonctionnalité : une mise à jour progressive laisse finir les réponses en cours

Slug : rolling-update

Réglage : `snotra.shutdown.generationGraceMs` de `librechat.yaml` (remplace la variable
d'environnement `SHUTDOWN_GENERATION_GRACE_MS`).

##### Scénario retiré : le proxy cesse d'envoyer des requêtes avant la fermeture

Retiré. L'amont (#19573) refuse déjà un nouveau tour de chat dès que l'arrêt commence et
répond 503 sur `/readyz` pendant qu'il se vide. Le délai `SHUTDOWN_UNROUTE_DELAY_MS` et le 503
de `/health` ne sont pas repris : la fonctionnalité est recodée plus petite.

#### Scénario : les générations en cours finissent avant l'arrêt

Adapté : le délai se règle dans `librechat.yaml`, et il commence au signal (plus de délai avant
lui).

- Étant donné `snotra.shutdown.generationGraceMs` réglé (0 par défaut : comportement de l'amont)
- Quand l'arrêt commence
- Alors une nouvelle génération est refusée, celles du processus gardent leur flux et l'arrêt les
  attend jusqu'à ce délai, avant la tâche de l'amont qui ferme les flux
- Limite : l'évaluation de `/goal` part après la fin du job (`notifyGoalTurnEnd`). Une grâce qui
  finit pendant cette évaluation peut laisser sortir le processus avant la mise en file de la
  relance, pourtant admise pendant l'arrêt (`shutdownAdmittedSources`)

Test : [`packages/api/src/snotra/shutdown/generationGrace.spec.ts`](packages/api/src/snotra/shutdown/generationGrace.spec.ts) (« refuses new generations and resolves once the running one completes » ; « gives up at the end of the grace while a generation still runs » ; « resolves at once when this process runs no generation » ; « registers nothing without a grace, so shutdown keeps the upstream behaviour » ; « runs before the pre-drain task that stops the generations ») ; [`api/server/index.spec.js`](api/server/index.spec.js) (« lets running generations finish before the shutdown stops them »)

#### Scénario : une valeur fausse est refusée

Adapté : la sortie forcée de l'amont reste fixe (60 s) ; `SHUTDOWN_TIMEOUT_MS` n'est pas repris.
Le délai est borné pour laisser à l'amont son temps de vidange et de fermeture.

- Étant donné `snotra.shutdown.generationGraceMs` négatif, non entier, au-delà de 45 000 ou
  écrit comme un texte
- Quand `librechat.yaml` se valide au chargement
- Alors la validation la refuse au lieu de reprendre une valeur par défaut (sauf `CONFIG_BYPASS_VALIDATION`, réglage de l'amont)

Test : [`packages/data-provider/src/snotra/shutdown.spec.ts`](packages/data-provider/src/snotra/shutdown.spec.ts) (« reads the generation grace in milliseconds » ; « defaults the grace to 0, the upstream behaviour » ; « refuses %p instead of falling back to a default »)

### Fonctionnalité : une réponse coupée par une mise à jour reprend seule

Slug : shutdown-resume

Changé à cette montée : le réglage quitte `endpoints.agents.shutdownResume` pour `snotra.shutdownResume` (schéma dans `packages/data-provider/src/snotra/shutdownResume.ts`) ; le tour de reprise grisé est dessiné par `packages/chat/src/snotra/ShutdownResumeText.tsx` (le corps des messages a quitté le client), ses chaînes vont dans `client/src/locales/snotra/`.

Réglage `snotra.shutdownResume` du yaml (`enabled`, `maxAgeMs`, `maxConsecutive`),
absent par défaut : sans lui, rien ne change. Le texte de reprise est fixe : « Il y a eu une
coupure pour cause de mise à jour. Reprends là où tu en étais. »

Limite connue : un Stop cliqué pendant la grâce de l'arrêt arrive sur la nouvelle instance, qui
ne connaît pas la génération (« Job not found ») ; la génération continue sur l'ancienne, puis
est reprise. Le Stop ne laisse aucune trace en base hors des envois programmés : l'adaptateur ne
peut pas le lire.

#### Scénario : la réponse coupée reprend sur l'instance suivante

- Étant donné le réglage posé, un agent enregistré, une réponse en cours à la fin de la grâce de l'arrêt, et la nouvelle instance déjà en ligne (mise à jour progressive)
- Quand l'ancienne instance s'arrête : elle coupe la génération, qui enregistre sa réponse inachevée
- Alors la nouvelle prend la reprise dès que chaque génération de l'ancienne a laissé son reçu de vidage (son fournisseur s'est arrêté et a fini d'écrire), sans attendre la sortie forcée ; la conversation reçoit, une seule fois, le message de reprise sous la réponse coupée, puis la suite écrite par l'agent

Test : [`packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts`](packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts) (« resumes the reply the real shutdown cut and saved, as soon as the stopping instance is done » ; « queues one resume per cut generation, once, and the stopping instance claims none » ; « opens one resume turn on the cut reply, with the cut tool output, and the /goal goes on » ; « lets a single instance claim a queued resume ») ; [`packages/api/src/agents/shutdownResume/deposit.spec.ts`](packages/api/src/agents/shutdownResume/deposit.spec.ts) (« runs after the generation grace and before the task that stops the generations; the release runs after the teardown » ; « makes the queued resumes claimable at once when every owned generation drained ») ; [`api/server/services/Agents/shutdownResume.spec.js`](api/server/services/Agents/shutdownResume.spec.js) (« releases the resumes early through the queue, once every owned generation drained ») ; joué en navigateur le 23/12 avec l'attente de 75 s (faux modèle, deux instances sur la même base, la seconde démarrée avant l'arrêt de la première) ; la reprise sans attente : non jouée en navigateur

#### Scénario : une génération qui ne s'arrête pas garde l'attente

- Étant donné une réponse coupée dont la génération ne laisse pas de reçu de vidage pendant l'arrêt : elle ne finit pas dans le délai, elle était encore en initialisation (son fournisseur pas démarré), ou elle est déjà réclamée en état terminal et écrit encore sa réponse
- Quand l'ancienne instance s'arrête
- Alors la reprise n'est prenable qu'après sa sortie forcée et une marge, comme avant : la génération peut encore écrire jusqu'à la sortie ; il en va de même quand la fin de l'arrêt échoue

Limite : sans Redis, un reçu de vidage ne vit que 5 minutes en mémoire. Une réponse en pause sur une carte d'accord depuis plus longtemps n'a donc plus de reçu, et toutes les reprises de l'instance gardent l'attente de la sortie forcée.

Test : [`packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts`](packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts) (« holds the resume until after the forced exit when a cut generation did not drain » ; « holds the resume until after the forced exit when a generation was cut in its initialization ») ; [`packages/api/src/stream/drainReceipts.spec.ts`](packages/api/src/stream/drainReceipts.spec.ts) (« is true once every owned generation recorded its drain during the teardown » ; « stays false when the teardown fails after the generations drained » ; « keeps the flag false while its provider execution is still open » ; « never counts a generation without a provider execution as drained ») ; [`packages/api/src/agents/shutdownResume/deposit.spec.ts`](packages/api/src/agents/shutdownResume/deposit.spec.ts) (« holds the resume until after the forced exit of the stopping instance » ; « keeps the hold after the forced exit while a generation may still write »)

#### Scénario : l'onglet ouvert voit la reprise

- Étant donné une conversation ouverte dont le flux est coupé par l'arrêt du serveur (« Server is shutting down »)
- Quand la reprise part sur l'instance suivante, jusqu'à trois minutes plus tard (`SHUTDOWN_RESUME_WATCH_MS`)
- Alors l'onglet, qui demande encore au serveur les générations actives, s'y rattache ou relit la conversation : la reprise apparaît sans recharger la page ; une autre erreur ne prolonge rien, et la veille est oubliée à sa fin

Limites : la veille vit dans l'onglet et se perd au rechargement de la page (la conversation rechargée montre alors l'état du serveur). Elle s'ouvre aussi sur un abonnement que l'instance refuse pendant son arrêt (même erreur), même si aucune reprise n'a été déposée : l'onglet demande alors pour rien la liste des générations, toutes les 5 s, jusqu'à la fin de la veille.

Test : [`packages/chat/src/snotra/__tests__/resumeWatch.spec.tsx`](packages/chat/src/snotra/__tests__/resumeWatch.spec.tsx) (« opens a watch for the conversation when the stream is cut by the shutdown » ; « opens no watch for any other served error » ; « keeps asking the server for active generations beyond 75 s, then stops at the end of the watch ») ; non joué en navigateur

#### Scénario : le journal dit ce que devient chaque reprise

- Étant donné une mise à jour qui coupe des réponses
- Quand l'ancienne instance dépose les reprises, puis quand chaque reprise part ou est abandonnée sur l'instance suivante
- Alors le journal de prod porte une ligne `[shutdown-resume]` lisible, ses codes et comptes dans le texte même (`dropped reason=REPLY_FINISHED`) : le nombre de reprises déposées, sautées et en échec, ou le dépôt interrompu ; la reprise libérée tôt ou gardée ; la reprise partie, en attente ou abandonnée, avec un code fixe (`CUT_TOO_OLD`, `REPLY_FINISHED`, `CONVERSATION_MOVED_ON`…). Ces lignes ne portent ni identifiant (ni conversation, ni personne, ni locataire, ni requête) ni contenu, et aucune n'est remplacée par « details withheld » ; seuls les deux événements du scénario suivant nomment la conversation

Test : [`packages/api/src/agents/shutdownResume/log.spec.ts`](packages/api/src/agents/shutdownResume/log.spec.ts) (« writes the drop reason as a fixed code, without the identity of the person » ; « writes the count of resumes queued at the shutdown » ; « keeps nothing but the known fields, whatever the caller passes »), lus sur les vrais transports du journal ; [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« writes the fixed code of the reason it drops the resume » ; « waits when the background commands cannot be read ») ; [`packages/api/src/agents/shutdownResume/deposit.spec.ts`](packages/api/src/agents/shutdownResume/deposit.spec.ts) (« writes how many resumes it queued, skipped and failed to queue » ; « skips a generation it cannot address, and queues the others » ; « logs a failed listing and lets the shutdown go on ») ; [`packages/api/src/agents/shutdownResume/rules.spec.ts`](packages/api/src/agents/shutdownResume/rules.spec.ts) (« drops the resume when %s, with a fixed code »)

#### Scénario : deux événements, conversation coupée et conversation reprise

- Étant donné une mise à jour qui coupe une réponse (les secrets renouvelés chaque nuit redéploient les services, même pendant un tour d'agent)
- Quand l'ancienne instance dépose les reprises, puis quand la reprise part sur l'instance suivante
- Alors le journal porte `[shutdown-resume] conversation-cut conversationId=<id>` pour chaque génération coupée qui nomme sa conversation, même celle que la reprise ne sait pas adresser, puis `[shutdown-resume] conversation-resumed conversationId=<id>` au départ de la reprise ; l'identifiant est aussi un champ de la ligne, que le transport OTLP rend en attribut, comme les autres lignes du tour

Limite : l'identifiant de corrélation du tour (`correlationId`, envoyé par le pilote dans le `baggage`) n'est pas gardé par la génération ; au moment de l'arrêt il n'existe plus, et ces deux événements ne le portent pas. On retrouve le tour par sa conversation.

Test : [`packages/api/src/agents/shutdownResume/log.spec.ts`](packages/api/src/agents/shutdownResume/log.spec.ts) (« names the conversation in the two events of a cut and its resume, as text and as a field ») ; [`packages/api/src/agents/shutdownResume/deposit.spec.ts`](packages/api/src/agents/shutdownResume/deposit.spec.ts) (« writes one cut conversation event per owned generation that names a conversation ») ; [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« writes the resumed conversation event, with its conversation id, when the resume starts »)

#### Scénario : le message de reprise se lit en gris

- Étant donné une conversation reprise après une coupure
- Quand la personne l'ouvre
- Alors le message de reprise s'affiche en gris, dans sa langue, précédé de « ↻ » ; un message tapé à la main qui ressemble sans être identique s'affiche normalement

Test : [`packages/chat/src/snotra/__tests__/ShutdownResumeText.spec.tsx`](packages/chat/src/snotra/__tests__/ShutdownResumeText.spec.tsx) (« shows the shutdown resume message greyed out and translated » ; « shows any other text as it is ») ; joué en navigateur le 23/12

#### Scénario : un outil coupé est signalé au modèle

- Étant donné une réponse coupée pendant un appel d'outil sans résultat
- Quand la reprise s'ouvre
- Alors le modèle lit pour cet appel un résultat explicite (l'outil a pu tourner ou non), et non un résultat vide

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« gets the explicit cut output, which the model reads in place of an empty result ») ; [`packages/api/src/agents/shutdownResume/rules.spec.ts`](packages/api/src/agents/shutdownResume/rules.spec.ts) (« writes the cut output into named tool calls without a result only »)

#### Scénario : la carte d'accord est reposée, aucune action approuvée

- Étant donné une réponse en pause sur une carte d'accord au moment de la coupure
- Quand la reprise s'ouvre sur l'instance suivante
- Alors l'appel en attente reçoit le résultat de coupure, qui dit que l'accord n'a pas été donné ; rien n'est exécuté ni approuvé, et si le modèle refait l'appel, une nouvelle carte se pose

Test : [`packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts`](packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts) (« resumes a reply paused on an approval card without approving the waiting call ») ; la nouvelle carte : non jouée en navigateur

#### Scénario : la personne a écrit depuis la coupure

- Étant donné une reprise en file
- Quand la personne a envoyé un message après la réponse coupée
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops the resume when the person wrote after the cut »)

#### Scénario : une génération tourne déjà

- Étant donné une reprise en file
- Quand une autre génération tourne dans la conversation
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops the resume when another generation already runs in the conversation »)

#### Scénario : la réponse était finie

- Étant donné une reprise en file
- Quand la réponse enregistrée n'est pas inachevée
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops the resume when the reply was finished »)

#### Scénario : une commande en fond attend

- Étant donné une reprise en file
- Quand une commande lancée en fond n'a pas encore rendu son résultat ; c'est son réveil qui rouvrira le tour
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops the resume while a background command waits: its wake-up opens the turn »)

#### Scénario : la coupure est trop ancienne

- Étant donné une reprise en file
- Quand la coupure date de plus de `maxAgeMs`
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops a delivery older than maxAgeMs »)

#### Scénario : l'agent n'est pas enregistré

- Étant donné une reprise en file
- Quand la conversation n'a pas d'agent enregistré
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops a conversation without a saved agent »)

#### Scénario : l'agent a été supprimé

- Étant donné une reprise en file
- Quand l'agent a été supprimé depuis la coupure
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops a conversation whose agent was deleted since the cut »)

#### Scénario : le réglage a disparu

- Étant donné une reprise en file
- Quand l'instance qui livre la reprise n'a plus le réglage, ou l'a désactivé
- Alors aucun tour ne s'ouvre et la livraison se clôt

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« drops the resume when the setting is gone on the instance that delivers it »)

#### Scénario : une reprise coupée ne reprend pas en boucle

- Étant donné `maxConsecutive` à 1
- Quand une réponse de reprise est coupée à son tour par une mise à jour
- Alors elle ne reprend pas une seconde fois

Test : [`packages/api/src/agents/shutdownResume/adapter.spec.ts`](packages/api/src/agents/shutdownResume/adapter.spec.ts) (« does not resume twice in a row: a cut resume is not resumed again »)

#### Scénario : la relance d'un /goal pendant l'arrêt n'est plus perdue

- Étant donné un /goal actif dont le tour finit pendant la grâce de l'arrêt
- Quand sa relance est demandée
- Alors elle entre dans la file au lieu d'être refusée, l'objectif reste actif, et l'instance suivante la joue ; toute autre livraison reste refusée pendant l'arrêt

Test : [`packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts`](packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts) (« queues the relaunch of a /goal turn that ends during the grace; the goal stays active ») ; [`packages/api/src/agents/shutdownResume/queue.spec.ts`](packages/api/src/agents/shutdownResume/queue.spec.ts) (« queues a delivery of an admitted internal source during the shutdown, and refuses any other »)

##### Contrôle, non joué en navigateur : le réglage se valide au démarrage

- Étant donné un bloc `shutdownResume` dans le yaml
- Quand une valeur est fausse (`maxAgeMs` sous 60 000, `maxConsecutive` hors 1 à 10)
- Alors la configuration est refusée au lieu de reprendre une valeur par défaut ; un bloc vide prend `enabled: true`, 30 minutes et 1

Test : [`packages/data-provider/src/snotra/shutdownResume.spec.ts`](packages/data-provider/src/snotra/shutdownResume.spec.ts) (« refuses an invalid value instead of falling back to a default » ; « fills its defaults when the block is set » ; « stays absent when the yaml has no block »)

#### Scénario : une carte laissée sans réponse pendant une mise à jour est reprise

- Étant donné un agent avec un outil MCP en mode `ask`, et un tour arrêté sur sa carte d'approbation, sans réponse
- Quand on déploie LibreChat (mise à jour progressive, deux instances sur la même base)
- Alors l'ancienne instance dépose une livraison `shutdown-resume` pour cette conversation, sans attendre la carte pendant la grâce, et la carte passe à « Annulé » ; après la sortie forcée de l'ancienne instance plus 15 s, la conversation reçoit une seule fois le message de reprise en gris ; l'appel en attente reçoit le résultat de coupure (accord non donné) ; si l'agent refait l'appel, une carte neuve s'affiche, et rien n'est exécuté sans clic

Test : [`packages/api/src/stream/__tests__/listOwnedActiveJobs.spec.ts`](packages/api/src/stream/__tests__/listOwnedActiveJobs.spec.ts) (« lists running and approval-paused generations with what a resume needs » ; « lists an approved card once, as the running generation it became » ; « no longer lists a card that expired or a paused generation that was stopped » ; « does not list a paused generation that another instance resumed » ; « does not list a card another instance posed again after resuming it ») ; [`packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts`](packages/api/src/agents/shutdownResume/shutdownResume.integration.spec.ts) (« resumes a reply paused on an approval card without approving the waiting call ») ; [`packages/api/src/stream/__tests__/pausedJobs.spec.ts`](packages/api/src/stream/__tests__/pausedJobs.spec.ts) (« notes a card on pause and forgets it on resume or expiry » ; « keeps a card when an older epoch of the same stream ends » ; « notes a pause and forgets it on resume, passing the fence and the resume work through »). Non joué en navigateur.

Une carte se retient avec son action : une carte reposée par une autre instance après reprise
garde la même époque mais pas la même action, et l'instance qui s'arrête ne la liste plus.

Limite connue : avec des jobs dans Redis, la carte survit à l'arrêt et reste cliquable sur
l'autre instance ; la livraison déposée se clôt alors sans tour (une génération tourne déjà dans
la conversation). Non testé.


### Fonctionnalité : le fork range ses réglages et ses chaînes dans ses propres fichiers

Slug : snotra-seams

Les coutures de la montée du 22/12 (P4 de la note de maintenabilité) : une clé `snotra:` de
`librechat.yaml` et des fichiers de traduction à nous, branchés par une ligne dans les fichiers de
l'amont.

#### Scénario : un réglage du fork se lit sous `snotra:`

- Étant donné un `librechat.yaml` qui porte une clé `snotra:`
- Quand la configuration est chargée
- Alors la clé est gardée telle quelle ; sans elle, rien ne change ; une sous-clé inconnue est refusée au chargement

Test : [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« keeps the snotra key when the config is parsed » ; « leaves the snotra key out when librechat.yaml has none » ; « refuses a key it does not know, so a typo never passes silently »)

#### Scénario : une chaîne du fork s'affiche en anglais et en français

- Étant donné une chaîne dans `client/src/locales/snotra/en.json` et `fr.json`
- Quand l'interface est en anglais, puis passe en français
- Alors la chaîne du fork s'affiche dans chaque langue, et les chaînes de l'amont restent servies

Test : [`client/src/locales/snotra/snotra.spec.ts`](client/src/locales/snotra/snotra.spec.ts) (« serves a fork string in English from the start » ; « serves a fork string in French once French is loaded »)

### Fonctionnalité : un sous-agent avec état garde sa route d'exécution

Slug : stateful-subagent-route

Correctif candidat à l'amont (quatre lignes hors test) : son test reste dans le fichier de test de
l'amont.

#### Scénario : un outil sans code chez un sous-agent avec état

Repris tel quel.

- Étant donné un sous-agent avec état (`stateful_code_sessions`) d'un run qui partage ses fichiers
- Quand il appelle `file_search` ou un outil MCP
- Alors l'appel passe, sans « The shared-file execution environment changed during this run. »

Test : [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« keeps the shared stateful route of a file-sharing subagent when it calls %s »)

### Fonctionnalité : le panneau d'un sous-agent se retrouve entier au retour dans la conversation

Slug : subagent-replay

Repris de la prod tel quel : l'amont garde pour la reprise les repères de durée des outils et
les invitations OAuth, jamais les mises à jour d'un sous-agent non numérotées.

Au retour dans une conversation dont la réponse tourne encore, le serveur rejoue au navigateur
ce que le sous-agent a déjà fait. Les morceaux qui se suivent dans un même bloc de texte ou de
pensée d'un sous-agent sont rejoués en un seul, même quand deux sous-agents écrivent en
alternance. Des plafonds nommés bornent ce qui est gardé (`SUBAGENT_REPLAY_CAPS` : événements par
sous-agent et par réponse, texte par réponse, taille de la liste, longueur d'un bloc dont on
garde le début) ; au-delà, la suite n'arrive qu'en direct, sauf les fins d'étape ; la fin d'un
sous-agent (arrêt ou erreur) a une part réservée de la taille de la liste. Au retour sans
rechargement (coupure réseau, onglet revenu au premier plan), le panneau encore affiché repart du
début rejoué au lieu de doubler son texte.

Pendant le tour, le panneau garde tout ce que le sous-agent a fait. L'amont n'en gardait que les
100 dernières parties dans 64 Kio : une réponse écrite dans un fichier, ou quelques pages lues,
chassaient toutes les étapes d'avant, et un panneau fermé puis rouvert ne montrait plus que la
dernière. Les plafonds sont nommés (`SUBAGENT_LIVE_CONTENT_CAPS` dans
[`packages/chat/src/snotra/subagentLiveCaps.ts`](packages/chat/src/snotra/subagentLiveCaps.ts)) et la taille de chaque partie se mesure une
fois. Un sous-agent lancé par un sous-agent (les copies d'un spécialiste, une par volet) montre
ses étapes dans sa carte, au panneau de celui qui l'a lancé : l'amont cherchait son appel parmi
les parties du message seulement, gardait ses mises à jour en attente pour de bon, et sa carte
restait sur « Démarrage… » pendant qu'il travaillait
([`packages/chat/src/snotra/nestedSubagents.ts`](packages/chat/src/snotra/nestedSubagents.ts), clé de la carte dans
[`packages/chat/src/snotra/childPanelKey.ts`](packages/chat/src/snotra/childPanelKey.ts)). Le panneau d'un sous-agent en cours dessine
son contenu sous la clé d'invocation de ce sous-agent, et l'aperçu sous sa carte aussi : l'amont
les dessinait sous un identifiant de message inventé (`<message>:<appel>:assistant` pour le
panneau, `<message>:<appel>:<place>:preview` pour l'aperçu), si bien que les cartes des copies
lisaient une progression que personne n'écrit, même une fois les mises à jour bien rangées
(prod, 24/12 : quatre cartes sur « Démarrage… » 35 minutes, et la carte du spécialiste, dans le
fil, avec « Starting… » en aperçu).

Limites connues : un sous-agent « threadé » (événements numérotés) n'est pas rejoué par ce
chemin, il garde sa propre reprise par le flux d'activité détaché. Avec le magasin Redis, chaque
morceau gardé relit et réécrit la liste dans le hash du job : non mesuré, la prod tourne avec le
magasin en mémoire. Après un rechargement pendant le tour, le panneau ne rebâtit que ce que
`SUBAGENT_REPLAY_CAPS` a gardé (un million de caractères de JSON par réponse, pages lues
comprises) : au-delà, les
étapes du milieu manquent jusqu'à la fin du tour, où le message enregistré rend le sous-agent
entier. Deux appels d'un même sous-agent qui porteraient le même identifiant d'appel partagent
leur carte dans son panneau. Les segments de rejeu disjoints d'un sous-agent à événements
numérotés gardent le budget de l'amont, 100 parties et 2 × 64 Kio, que ce correctif ne touche
pas. Mémoire du navigateur : au pire environ 16 Mo par sous-agent en cours (8 Mio de JSON,
tenus en chaînes JavaScript de deux octets par caractère).

#### Scénario : quitter la conversation pendant le travail d'un sous-agent, puis y revenir

- Étant donné un agent qui lance un sous-agent chargé de trois outils lents
- Quand la personne quitte la conversation après le premier outil et revient après le deuxième, ou recharge la page
- Alors le panneau du sous-agent montre en entier les étapes 1 et 2 et la pensée en cours, depuis son premier mot ; puis l'étape 3 arrive en direct

Test : [`packages/api/src/stream/__tests__/subagentReplay.spec.ts`](packages/api/src/stream/__tests__/subagentReplay.spec.ts) (« rebuilds the steps and the thought in progress from the first word on resume » ; « merges each subagent into its own block when two write in turn » ; « keeps no more events per subagent than its cap, but its closing events and the others » ; « keeps nothing that would take the list past its JSON budget, closing events included » ; « keeps room in the JSON budget for the closing events » ; « keeps the reserve for stop and error, not for tool outputs » ; « keeps neither the numbered updates of a threaded subagent nor tool argument deltas ») ; [`packages/chat/src/core/subagents/__tests__/replayMerge.spec.ts`](packages/chat/src/core/subagents/__tests__/replayMerge.spec.ts) (« is the panel the fragments built one by one, with two subagents writing in turn », par le reducer du flux) ; non joué en navigateur

#### Scénario : une coupure réseau pendant le travail d'un sous-agent

- Étant donné le panneau d'un sous-agent ouvert pendant qu'il pense
- Quand le réseau coupe puis revient, sans rechargement de la page
- Alors le panneau montre une seule fois ce qui était déjà écrit, puis la suite en direct

Test : [`packages/chat/src/react/subagents/__tests__/replayRestart.spec.ts`](packages/chat/src/react/subagents/__tests__/replayRestart.spec.ts) (« rebuilds from the replayed updates instead of doubling its text » ; « keeps the panel of another run, and numbered updates as they are ») ; non joué en navigateur

#### Scénario : le panneau d'un sous-agent qui a beaucoup travaillé garde toutes ses étapes

- Étant donné un spécialiste qui pense, charge un skill, lit une dizaine de pages, puis écrit une réponse longue dans un fichier, le tout au-delà de 64 Kio
- Quand la personne ouvre son panneau pendant le tour, y compris après l'avoir fermé
- Alors le panneau montre toutes les étapes depuis la première pensée, dans l'ordre, la réponse écrite en entier

Test : [`packages/chat/src/snotra/__tests__/subagentLiveCaps.spec.ts`](packages/chat/src/snotra/__tests__/subagentLiveCaps.spec.ts) (« keeps every step of a child whose history passes the upstream 64 KiB and 100 parts » ; « keeps a written answer of more than 60 KiB whole » ; « still bounds the live activity, by its named caps » ; « remembers as many calls that left the live view as the view itself holds ») ; aucun test n'ouvre ni ne ferme le panneau : ils prouvent que l'état qu'il lit garde tout, et qu'il relise cet état en se rouvrant se lit dans le code (`panelStore.useProgress` de `panel.tsx`) ; non joué en navigateur : rejouer avec l'agent Recherche web sur une question à plusieurs volets, panneau fermé et rouvert après l'écriture de `reponse.md`

#### Scénario : les sous-agents qu'un sous-agent lance

- Étant donné l'agent Snotra qui confie une recherche large au spécialiste Recherche web, qui lance quatre copies de lui-même, une par volet
- Quand la personne ouvre le panneau du spécialiste pendant que les copies travaillent, puis la carte d'une copie
- Alors chaque carte de copie montre ce que fait la copie (pensée, recherches, pages lues), pas « Démarrage… », et son panneau montre ses étapes depuis la première ; il en va de même si le panneau du spécialiste s'ouvre avant que le message ait reçu sa première synchronisation
- Et dans le fil, l'aperçu sous la carte du spécialiste montre l'étape en cours de la copie, pas « Starting… »

Test : [`packages/chat/src/snotra/__tests__/nestedSubagents.spec.ts`](packages/chat/src/snotra/__tests__/nestedSubagents.spec.ts) (« routes a copy started by the child to its card in the child panel » ; « releases a copy buffered before the message sync, after its parent child » ; « never claims a call of the message for a copy whose parent child is unknown » ; « keys a card in a child panel by its call, whatever its place in the child content » ; « routes a subagent three levels down to its card in the copy panel » ; « releases a waiting copy as soon as its parent child is claimed by its own update ») ; [`packages/chat/src/components/subagents/__tests__/panel.snotra.spec.tsx`](packages/chat/src/components/subagents/__tests__/panel.snotra.spec.tsx) (« draws the child content under its invocation key, where the copies it starts are routed ») ; [`packages/chat/src/components/parts/__tests__/SubagentCall.snotra.spec.tsx`](packages/chat/src/components/parts/__tests__/SubagentCall.snotra.spec.tsx) (« draws its preview under the child key, so a copy the child started shows its step there ») ; le routage est rejoué sur un flux de prod capturé le 24/12 (4 648 mises à jour, dont 1 881 des copies, toutes rangées à leur carte), hors dépôt ; non joué en navigateur après le correctif : rejouer avec l'agent Snotra sur une question large (« tout ce qu'il faut savoir pour… »), puis recharger la page après la fin du tour et rouvrir une copie

### Fonctionnalité : un compte machine gère les agents et les skills sans organisation (tenant)

Slug : tenantless-machine-account

Une liaison de `endpoints.agents.managementApi.auth.clients` peut omettre `tenantId` : c'est le
cas d'un LibreChat à une seule organisation, dont les comptes n'ont pas de tenant.

#### Scénario : un client sans tenant gère les agents de son compte

Repris tel quel. Sur la nouvelle base, la recherche de l'agent passe par
`authorizeAgentManagementTarget` de l'amont ; le test observe toujours la recherche.

- Étant donné une liaison sans `tenantId` vers un compte sans tenant
- Quand le client appelle l'API de gestion avec un jeton vérifié (liste, lecture, création, modification, suppression, fichiers)
- Alors l'appel aboutit, et chaque recherche d'agent ou de fichier porte `tenantId: null` : la partition sans tenant

Test : [`packages/data-provider/src/config.spec.ts`](packages/data-provider/src/config.spec.ts) (« accepts a binding without tenant, for a single-organization deployment ») ; [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« resolves a User without tenant and runs without tenant context ») ; [`packages/api/src/agents/reads.spec.ts`](packages/api/src/agents/reads.spec.ts) (« lists and retrieves only in the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/creates.spec.ts`](packages/api/src/agents/creates.spec.ts) (« creates for a user without tenant, in the tenantless partition ») ; [`packages/api/src/agents/updates.spec.ts`](packages/api/src/agents/updates.spec.ts) (« looks up only the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/deletion.spec.ts`](packages/api/src/agents/deletion.spec.ts) (« looks up and deletes only in the tenantless partition for a user without tenant ») ; [`packages/api/src/agents/files.spec.ts`](packages/api/src/agents/files.spec.ts) (« lists files only in the tenantless partition for a user without tenant »)

#### Scénario : un client sans tenant n'atteint jamais un tenant

Repris tel quel.

- Étant donné une liaison sans `tenantId` dont l'utilisateur trouvé a un tenant
- Quand le client appelle l'API
- Alors 401, sans passer au handler

Test : [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« never reaches a User who has a tenant »)

#### Scénario : un client avec tenant n'atteint jamais la partition sans tenant

Repris tel quel.

- Étant donné une liaison avec `tenantId`
- Quand son utilisateur n'a pas de tenant, ou quand le client lit un agent
- Alors 401 pour l'utilisateur sans tenant ; aucune recherche ne porte `tenantId: null`

Test : [`packages/api/src/middleware/management.spec.ts`](packages/api/src/middleware/management.spec.ts) (« refuses a tenant-bound client whose User has no tenant ») ; [`packages/api/src/agents/updates.spec.ts`](packages/api/src/agents/updates.spec.ts) (« never looks up the tenantless partition for a user with a tenant »)

#### Scénario : un client sans tenant met à jour un skill de son compte

Avant, l'amont refusait toute requête de `/api/agents/v1/skills` sans tenant : 403
`permission_denied`, alors que le même jeton listait les agents.

- Étant donné une liaison sans `tenantId` vers un compte sans tenant, dont le rôle a la permission SKILLS USE
- Quand le client liste les skills (`GET /api/agents/v1/skills`), en lit un, le modifie (`PATCH /api/agents/v1/skills/:id` avec `expectedVersion`) ou en crée un
- Alors chaque appel aboutit ; la liste ne montre que les skills sans tenant (et ceux du déploiement) ; la modification remplace le skill en place ; le skill créé n'a pas de tenant
- Et un rôle sans SKILLS USE reçoit 403 `permission_denied`

Test : [`packages/api/src/skills/management.snotra.spec.ts`](packages/api/src/skills/management.snotra.spec.ts) (« lets a user without tenant list, read and update the skills of the tenantless partition » ; « creates the skill of a user without tenant in the tenantless partition » ; « refuses a user without tenant whose role lacks SKILLS USE ») ; non vérifié en prod : après la mise en service, lister puis modifier un skill avec le jeton machine (script de mise à jour des skills), et voir le changement dans l'interface.

#### Scénario : les skills d'un tenant et ceux sans tenant restent séparés

- Étant donné un skill rangé dans un tenant, plus récent, et un skill sans tenant, tous deux accordés à l'utilisateur
- Quand un client sans tenant lit, modifie ou supprime le skill du tenant, ou touche à ses fichiers (liste, lecture, écriture, suppression), ou qu'un client avec tenant lit ou modifie le skill sans tenant
- Alors 404, et le skill reste intact
- Et la liste du client sans tenant est filtrée dans la requête même, paramètre `singlePartition` de `listSkillsByAccess` : page après page avec `limit=1`, elle ne montre pas le skill du tenant, son curseur `after` ne porte ni son `_id` ni sa date, et aucune page vide n'annonce `has_more: true`

Test : [`packages/api/src/skills/management.snotra.spec.ts`](packages/api/src/skills/management.snotra.spec.ts) (« never lets a user without tenant reach a skill that has a tenant » ; « never lets a user with a tenant reach a skill of the tenantless partition » ; « neither deletes nor touches the files of a skill that has a tenant, for a user without tenant » ; « pages the tenantless partition without leaking a more recent skill of a tenant »)

### Fonctionnalité : un fichier texte mal typé par le navigateur passe dans un projet

Slug : text-file-mime

Tenue par l'amont (#19447, dans la base). Aucun réglage. La liste du boîtier dans `librechat.yaml`
garde `text/x-lua` : un navigateur qui annonce `text/x-lua` n'est pas ramené à `text/plain` par
l'amont.

#### Scénario : un `.lua` annoncé en `application/octet-stream`

- Étant donné un fichier `plugin.lua` que le navigateur annonce en `application/octet-stream`
- Quand la personne le joint à un projet
- Alors il est accepté comme `text/plain`, sans l'erreur « Unsupported file type »

Tenu par l'amont.

Test : [`packages/data-provider/src/snotra/fileMime.snotra.spec.ts`](packages/data-provider/src/snotra/fileMime.snotra.spec.ts) (« is typed text/plain and accepted »)
(« is typed text/plain and accepted » ; rouge sur `file-config.ts` d'avant #19447). Test de
l'amont, même règle sur `.ps1` : [`packages/data-provider/src/file-config.spec.ts`](packages/data-provider/src/file-config.spec.ts)
(« should fall back to extension mapping when browser reports application/octet-stream »). Le cas
`.lua` côté navigateur (`validateFiles.spec.ts`) n'a plus de test : même fonction `inferMimeType`.

#### Scénario : un `.reg` ou un `.ps1` sans type fiable, côté serveur

- Étant donné un envoi de `settings.reg` ou `script.ps1` en `application/octet-stream`, en `text/x-ms-regedit` ou sans type
- Quand le serveur filtre le fichier
- Alors il l'accepte et le range en `text/plain`

Tenu par l'amont.

Test : [`api/server/routes/files/multer.spec.js`](api/server/routes/files/multer.spec.js) (« should normalize %s (%s) to text/plain and accept the upload », test de l'amont)
(« should normalize %s (%s) to text/plain and accept the upload »).

#### Scénario : une extension inconnue reste refusée

- Étant donné un fichier `unknown.xyz` annoncé en `application/octet-stream`
- Quand la personne le joint
- Alors le navigateur le refuse (« Unsupported file type: application/octet-stream ») et le serveur répond 415

Tenu par l'amont.

Test : [`packages/data-provider/src/snotra/fileMime.snotra.spec.ts`](packages/data-provider/src/snotra/fileMime.snotra.spec.ts) (« keeps refusing an unknown extension ») ; [`client/src/utils/__tests__/validateFiles.spec.ts`](client/src/utils/__tests__/validateFiles.spec.ts) (« rejects unknown extensions that report application/octet-stream », test de l'amont) ; [`api/server/routes/files/multer.spec.js`](api/server/routes/files/multer.spec.js) (« should reject an unknown extension with application/octet-stream with a 415 », test de l'amont)
(« rejects unknown extensions that report application/octet-stream ») ;
[`api/server/routes/files/multer.spec.js`](api/server/routes/files/multer.spec.js) (« should reject an
unknown extension with application/octet-stream with a 415 »). Test à nous :
[`packages/data-provider/src/snotra/fileMime.snotra.spec.ts`](packages/data-provider/src/snotra/fileMime.snotra.spec.ts) (« keeps refusing an unknown extension »).

### Fonctionnalité : un titre de conversation part sans raisonnement

Slug : title-request-fields

Tenue par l'amont **et un réglage** : l'endpoint du boîtier nomme dans `titleEndpoint` un second
endpoint custom du même serveur, `Qwen4-titres`, dont les `addParams` portent
`chat_template_kwargs.enable_thinking: false` en plus des champs DRY. `titleEndpoint` et
`titleModel` se posent sur la même couche : l'amont les prend ensemble
(`resolveTitleConfig`, `packages/api/src/endpoints/config/providers.ts`). Clé du yaml qui change :
`endpoints.custom[Qwen4-35B-A3B].titleAddParams` → `endpoints.custom[Qwen4-titres].addParams`
(avec `titleEndpoint: "Qwen4-titres"` sur l'endpoint du boîtier).

Interface : le sélecteur de la conversation ne montre que les endpoints de
`modelSpecs.addedEndpoints` (`agents` chez Snotra, `client/src/hooks/Endpoint/useEndpoints.ts`) :
`Qwen4-titres` n'y paraît pas. Le constructeur d'agents, lui, liste tous les endpoints sauf si
`endpoints.agents.allowedProviders` est posé (`client/src/components/SidePanel/Agents/AgentPanel.tsx`) :
le diff du yaml le pose à `Qwen4-35B-A3B` et `Inkling`.

#### Scénario : le titre part sans raisonnement, la conversation garde le sien

- Étant donné l'endpoint du boîtier avec `titleEndpoint: "Qwen4-titres"`, et `Qwen4-titres` qui porte dans ses `addParams` le champ qui coupe le raisonnement
- Quand LibreChat écrit le titre d'une conversation du boîtier
- Alors l'appel du titre porte ce champ, sur le même modèle et la même adresse ; les conversations de l'endpoint ne le reçoivent pas

Tenu par l'amont avec le réglage.

Test : [`packages/api/src/snotra/titleEndpoint.snotra.spec.ts`](packages/api/src/snotra/titleEndpoint.snotra.spec.ts) (« sends the title endpoint fields with the title call, on the same model » ; « keeps reasoning on for the conversations of the endpoint »)
(« reads the title endpoint and model from the conversation endpoint, with its prompt » ; « sends
the title endpoint fields with the title call, on the same model » ; « keeps reasoning on for the
conversations of the endpoint »). Il rejoue le chemin de `titleConvo` hors du client. Bascule vers
un endpoint custom dans le client, test de l'amont :
[`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« should forward the title endpoint token config with
crossEndpoint: true when titleEndpoint is freeOfCharge »).

**Retiré : le bloc `endpoints.all`.** L'ancien réglage pouvait venir du bloc `all` ; un
`titleEndpoint` posé dans `all` marche aussi chez l'amont, mais Snotra ne s'en sert pas.

##### Scénario retiré : un titre ne montre jamais le raisonnement du modèle de titre

L'ancienne garde écartait une réponse de plus de 12 mots. Elle sort (Q7, réponse a) : le titre
part sans raisonnement par la configuration. L'amont retire seulement les blocs `<think>` et coupe
à 200 caractères (`packages/api/src/utils/sanitizeTitle.ts`) ; un modèle qui raisonnerait en
clair malgré le réglage donnerait un titre long. Non vérifié sur le boîtier avec la nouvelle
image.

### Fonctionnalité : ce fichier suit les fonctionnalités ajoutées, et l'amont chaque nuit

Slug : upstream-tracking

Repris de l'ancienne section « ce fichier suit les commits ajoutés », adapté à la nouvelle
règle : le carnet suit des fonctionnalités (ligne `Snotra-Feature`), plus des hashes, et la base
est un commit de `main` de l'amont. Retirés : « le commit qui met ce fichier à jour » (plus aucun
hash ici, donc plus de commit qui ne touche que ce fichier) et « une branche `snotra` refaite par
rebase » sous sa forme « doit contenir le premier commit du contrôle » (remplacé par la règle
d'avance, plus bas, qui laisse passer la fusion `ours`).

#### Scénario : un commit ajouté sans sa fonctionnalité

- Étant donné un commit ajouté depuis la base (lu par `git log --first-parent`) sans ligne `Snotra-Feature: <slug>`, ou avec plusieurs, ou avec un slug mal formé
- Quand le contrôle tourne
- Alors il échoue en nommant le commit

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a commit without feature, with two, with a bad slug, and a merge that names one » ; « real repository: a commit without its feature line, or citing a missing test, is refused »)

#### Scénario : une fonctionnalité et sa section vont ensemble

- Étant donné un commit dont la fonctionnalité n'a pas de section ici, ou une section qu'aucun commit ajouté ne nomme
- Quand le contrôle tourne
- Alors il échoue en nommant la fonctionnalité

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a commit without feature, with two, with a bad slug, and a merge that names one » ; « refuses a carnet section that no added commit names, and a cited test absent from the commit »)

#### Scénario : chaque scénario a son test, et le test existe

- Étant donné une section sans ligne « Slug : », un slug donné deux fois, une section sans scénario, un scénario sans ligne « Test : » qui cite un fichier, ou un fichier de test cité absent du commit poussé
- Quand le contrôle tourne
- Alors il échoue en nommant la section, le scénario ou le fichier

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a feature without slug, a slug twice, a feature without scenario, a scenario without test » ; « refuses a carnet section that no added commit names, and a cited test absent from the commit » ; « reads the base, each feature with its slug, its scenarios and the files their tests cite »)

#### Scénario : le carnet ne cite aucun hash

- Étant donné un hash de commit dans ce fichier, ailleurs que sur la ligne « Commit de base »
- Quand le contrôle tourne
- Alors il échoue : le carnet suit des fonctionnalités, plus des commits

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a commit hash in the carnet: it follows features, not commits »)

#### Scénario : le fichier manque ou n'a pas de base

- Étant donné un commit du fork sans `UPSTREAM.md`, ou dont le fichier n'a pas de « Commit de base »
- Quand le contrôle tourne
- Alors il échoue en une phrase, sans pile d'appels

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« refuses a fork commit without UPSTREAM.md, and an UPSTREAM.md without base » ; « refuses a carnet without its base line, in one sentence » ; « reads the base line with the separators the image workflow reads, and no other »)

#### Scénario : la base est le dernier commit de `main` de l'amont que la branche contient

- Étant donné un « Commit de base » qui n'est sur aucune branche `main` d'un dépôt distant, qui n'est pas un ancêtre du commit poussé, ou qu'une fusion de l'amont a laissé en arrière ; ou une base déplacée qui ne laisse aucun commit ajouté
- Quand le contrôle tourne
- Alors il échoue ; si la base manque ici, il donne la commande pour récupérer `main` de l'amont

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a base that is no upstream main commit, or not an ancestor, is refused » ; « real repository: an upstream merge that leaves the base behind is refused » ; « refuses a branch that adds no commit, the sign of a base moved over the fork »)

#### Scénario : une fusion de l'amont n'ajoute rien à nommer

- Étant donné `main` de l'amont fusionné dans la branche, la fusion mettant à jour la ligne « Commit de base »
- Quand le contrôle tourne
- Alors il passe : les commits de l'amont arrivent en second parent et ne réclament pas de `Snotra-Feature`, la fusion non plus

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: an upstream merge that moves the base adds no commit to name » ; « reads the first-parent commits, their merges and their Snotra-Feature lines »)

#### Scénario : une branche refaite rejoint `snotra` sans push en force

- Étant donné une branche refaite sur une nouvelle base, qui a fusionné l'ancienne `snotra` avec `git merge -s ours`
- Quand Yvonnick la pousse vers `snotra`
- Alors le contrôle passe : l'arbre est celui de la branche refaite, l'ancienne histoire reste un ancêtre, et le push est une avance simple

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a rebuilt branch joined to the old snotra by an ours merge passes and fast-forwards »)

#### Scénario : un push vers `snotra` qui perdrait des commits poussés

- Étant donné un push vers `snotra` qui n'est pas une avance de la branche distante (une branche refaite sans la fusion `ours`, un rebase, un push en force), ou qui supprime `snotra`, ou qui la recrée après une suppression
- Quand le `pre-push` tourne
- Alors le push est refusé en une phrase qui donne la fusion `ours` ; si le commit distant manque ici, il demande `git fetch origin snotra`

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a rebuilt branch pushed to snotra without the ours merge is refused » ; « real repository: a snotra commit unknown here asks to fetch it before the push » ; « real repository: deleting snotra, then pushing it anew, is refused at both steps »). Une suppression faite hors de ce dépôt (interface GitHub, autre poste sans le crochet) : non couverte par le `pre-push` ; seule une protection de branche GitHub sur `snotra` la bloque (non posée le 23/12).

#### Scénario : un commit du fork poussé vers `main`

- Étant donné un commit du fork (il porte `UPSTREAM.md`, que l'amont n'a pas)
- Quand il est poussé vers `main`
- Alors le push est refusé : `main` reste la copie de l'origine

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« real repository: a fork commit pushed to main is refused »)

#### Scénario : le push contrôle ce qu'il envoie

- Étant donné un push de branches (y compris `git push origin HEAD:snotra`), de tags et de suppressions
- Quand le `pre-push` tourne
- Alors il lance les tests du contrôle, puis contrôle le `UPSTREAM.md` de chaque commit poussé qui porte ce fichier, et de tout commit poussé vers `snotra` ; les suppressions, les tags et les branches de l'amont passent sans contrôle

Test : [`scripts/snotra-upstream.test.mts`](scripts/snotra-upstream.test.mts) (« checks the pushed fork branches only: no deletion, no tag, no upstream branch »). Le branchement dans `.husky/pre-push` : non vérifié le 22/12 (aucun push cette nuit) ; à faire au premier push de `snotra` : un push rouge (commit sans `Snotra-Feature`) puis vert.

#### Scénario : chaque nuit, la fusion à sec avec l'amont

- Étant donné `snotra` et `main` de l'amont
- Quand le contrôle de nuit tourne
- Alors il fusionne les deux en mémoire, sans toucher la copie de travail, et liste les fichiers en conflit ; au premier relevé, il nomme pour chacun les commits de l'amont qui l'ont touché depuis la base commune

Test : [`scripts/snotra-upstream-watch.test.mts`](scripts/snotra-upstream-watch.test.mts) (« lists the files a merge of upstream main would leave in conflict, without touching the worktree » ; « first night: reports every conflict with the upstream commits that touched it »)

#### Scénario : un rapport seulement quand quelque chose change

- Étant donné le relevé de la nuit d'avant
- Quand la nuit n'apporte ni nouveau conflit, ni conflit résolu, ni nouvelle version du SDK
- Alors aucun rapport n'est écrit ; sinon le rapport nomme les nouveaux fichiers en conflit avec les commits de l'amont de la nuit seulement, et ceux qui ne le sont plus ; un relevé de la veille illisible arrête le contrôle en le nommant

Test : [`scripts/snotra-upstream-watch.test.mts`](scripts/snotra-upstream-watch.test.mts) (« a night where nothing changes writes no report » ; « a new conflict is named with the upstream commits of the night only; a gone one is said » ; « a previous state whose upstream commit is unknown here still compares the conflict lists » ; « reads the state of the previous night, and names an unreadable one instead of guessing »)

#### Scénario : la version du SDK épinglée par l'amont

- Étant donné une nouvelle version de `@librechat/agents` dans le `package-lock.json` de l'amont
- Quand le contrôle de nuit tourne
- Alors le rapport la donne, avec l'ancienne et celle de la branche, même sans nouveau conflit ; un fichier de verrou illisible arrête le contrôle au lieu de passer pour « pas de SDK »

Test : [`scripts/snotra-upstream-watch.test.mts`](scripts/snotra-upstream-watch.test.mts) (« a new SDK version pinned by upstream is reported, even without a new conflict » ; « reads the SDK version the lock file of a commit pins » ; « a lock file that exists but cannot be read stops the run instead of reading as no SDK » ; « reads a lock file larger than the default output buffer of a child process »). Le workflow planifié [`.github/workflows/snotra-upstream-watch.yml`](.github/workflows/snotra-upstream-watch.yml) : non vérifié (jamais lancé sur GitHub) ; à faire : un lancement manuel (`workflow_dispatch`), puis deux nuits de suite pour voir le second relevé se taire.

#### Scénario : le carnet s'assemble d'un fichier par fonctionnalité

- Étant donné l'en-tête du carnet et un fichier par fonctionnalité, écrits à part quand la branche est refaite
- Quand on les assemble
- Alors les sections suivent l'en-tête dans l'ordre des slugs, titres remis à leur niveau ; un fichier sans slug ou sans titre, ou un slug donné deux fois, est refusé et rien n'est écrit ; ce que le contrôle refuserait (scénario sans test) est signalé

Test : [`scripts/snotra-carnet-assemble.test.mts`](scripts/snotra-carnet-assemble.test.mts) (« puts the header first, then one section per file in slug order, headings at their level » ; « refuses a file without slug, a file without feature title, and a slug given twice » ; « warns about what the push check would refuse in the assembled carnet »)

### Fonctionnalité : la recherche et la liste du PC acceptent le chemin `workspace/…`

Slug : workspace-path-prefix

Les outils de fichier de l'environnement de code exigent `workspace/…` et retirent ce préfixe
avant l'envoi ; la recherche et la liste affichent leurs résultats avec `workspace/` devant, mais
l'amont envoyait leur `path` (et l'`after_path` de pagination de la liste) tel quel. Un modèle qui reprenait `workspace/src` recevait un 422
NOT_FOUND (mesuré le 18/12). Aucun réglage.

#### Scénario : `workspace/src` rend la même chose que `src`

- Étant donné un PC attaché dont le projet contient `src/app.ts` et `src/worker.ts`
- Quand l'agent cherche ou liste dans `workspace/src`
- Alors il reçoit la même réponse que dans `src`, et le service reçoit le chemin `src`

Test : [`packages/api/src/agents/workspacePrefix.snotra.spec.ts`](packages/api/src/agents/workspacePrefix.snotra.spec.ts) (« search in workspace/src gives what search in src gives » ; « listing workspace/src gives what listing src gives »)

#### Scénario : la suite d'une liste accepte `workspace/…`

- Étant donné le même PC attaché
- Quand l'agent liste `workspace/src` en reprenant `after_path: "workspace/src/app.ts"`, tel
  qu'il lit l'entrée dans les résultats
- Alors il reçoit la même suite qu'avec `after_path: "src/app.ts"`, et le service reçoit le
  chemin sans préfixe

Test : [`packages/api/src/agents/workspacePrefix.snotra.spec.ts`](packages/api/src/agents/workspacePrefix.snotra.spec.ts) (« listing after workspace/src/app.ts continues as after src/app.ts »)

#### Scénario : `workspace` seul vise la racine

- Étant donné le même PC attaché
- Quand l'agent cherche ou liste dans `workspace` ou `workspace/`
- Alors il reçoit tout le projet, comme sans chemin, et aucun chemin n'est envoyé au service

Test : [`packages/api/src/agents/workspacePrefix.snotra.spec.ts`](packages/api/src/agents/workspacePrefix.snotra.spec.ts) (« workspace alone, or workspace/, lists and searches the root »)

### Fonctionnalité : le refus workspace nomme le champ fautif

Slug : workspace-refusal-field

#### Scénario : un champ fautif est nommé, la valeur n'est jamais recopiée

Repris tel quel.

- Étant donné une requête workspace dont un champ est invalide (cwd absolu, path absolu,
  commande vide)
- Quand le serveur refuse la requête
- Alors le message reçu par le modèle nomme le champ et la règle, par une phrase fixe, et
  ne contient aucune valeur de la requête

Test : [`packages/api/src/code/workspace.spec.ts`](packages/api/src/code/workspace.spec.ts) (« names the path field for an absolute read path without echoing the value » ; « names the cwd field for an absolute command cwd without echoing the value » ; « names the command field for an empty command »)

#### Scénario : un refus hors champs de requête garde le message seul

Adapté : l'amont a ajouté les requêtes de worktree (`create_worktree`, `remove_worktree`), qui
n'ont pas de chemin ; sans ce cas, une requête de worktree invalide recevait une phrase sur un
chemin qu'elle n'a pas.

- Étant donné un réglage d'hôte invalide, hors des champs de la requête, ou une requête de
  worktree invalide
- Quand le serveur refuse
- Alors le message reste « Workspace tool request invalid », sans détail

Test : [`packages/api/src/code/workspace.spec.ts`](packages/api/src/code/workspace.spec.ts) (« keeps the generic message for an invalid host setting outside the request fields » ; « keeps the generic message for an invalid worktree request, which has no path »)

### Fonctionnalité : un tour en pause sur la personne dit qu'il attend sa réponse

Slug : paused-turn-awaits-reply

L'amont met le tour en pause quand l'agent pose une question ou lève une carte d'accord, et le
garde un jour. Le client compte pourtant ce tour comme en cours : sous la réponse, le compteur
« écoulé » tournait toute la pause et faisait croire à une génération bloquée (QA du 24/12, essai
X2).

Limite assumée : seul l'onglet qui a répondu le sait. Un autre onglet ouvert sur la même
conversation garde « En attente de ta réponse » jusqu'à la fin du tour repris ; le corriger
demanderait de toucher au flux de reprise de l'amont.

#### Scénario : une question en attente remplace le compteur par « en attente de ta réponse »

- Étant donné un tour en pause sur une question de l'agent, ou sur une carte d'accord
- Quand la personne regarde le pied de la dernière réponse
- Alors elle lit « En attente de ta réponse » (« Waiting for your reply » en anglais), et aucun
  compteur de temps écoulé

Test : [`packages/chat/src/snotra/__tests__/AwaitingReply.spec.tsx`](packages/chat/src/snotra/__tests__/AwaitingReply.spec.tsx) (« says it waits for their reply instead of counting elapsed time » ; « says the same while a card waits for their decision ») ; non vérifié en prod : rejouer l'essai X2 du carnet de QA de Snotra, une question à choix laissée sans réponse plus d'une minute

#### Scénario : le compteur revient quand la réponse est envoyée

- Étant donné une question à laquelle la personne vient de répondre, ou un tour sans pause
- Quand le tour reprend ou continue
- Alors le compteur de temps écoulé s'affiche comme avant

Test : [`packages/chat/src/snotra/__tests__/AwaitingReply.spec.tsx`](packages/chat/src/snotra/__tests__/AwaitingReply.spec.tsx) (« counts elapsed time again once the answer is sent and the turn resumes » ; « keeps counting elapsed time while nothing waits on the person »)

### Fonctionnalité : le groupe des agents s'appelle « Mes agents » en français

Slug : agents-endpoint-label

L'amont écrit le nom du groupe des agents en dur, en anglais (`alternateName` de
`packages/data-provider/src/config.ts`) : le sélecteur de modèle et le menu @ affichaient
« My Agents » dans l'interface française (QA du 24/12, essai A6, bug B17). Le nom passe par une
chaîne du fork, lue à ces deux endroits par une ligne d'appel.

#### Scénario : le sélecteur et le menu @ nomment le groupe dans la langue de l'interface

- Étant donné une personne qui a accès aux agents
- Quand elle ouvre le sélecteur de modèle, ou le menu @, en français puis en anglais
- Alors le groupe des agents s'appelle « Mes agents », puis « My Agents » ; les autres groupes
  gardent le nom de l'amont

Test : [`client/src/hooks/Endpoint/__tests__/useEndpoints.snotra.spec.tsx`](client/src/hooks/Endpoint/__tests__/useEndpoints.snotra.spec.tsx) (« names the agents group « Mes agents » in French » ; « keeps « My Agents » in English » ; « leaves the other groups their upstream name ») et [`client/src/hooks/Input/__tests__/useMentions.snotra.spec.tsx`](client/src/hooks/Input/__tests__/useMentions.snotra.spec.tsx) (mêmes noms) ; non vérifié en prod : rejouer l'essai A6 du carnet de QA de Snotra

### Fonctionnalité : une copie d'un agent publie son fichier, et sa sœur le lit

Slug : sister-copy-file

La boucle produire-relire d'un agent spécialisé lance chaque étape dans une copie de lui-même
(`self`). L'amont retire tous les outils de graphe d'une copie, donc les outils de fichiers d'un
tour partagé (`list_run_files`, `publish_artifact`, `read_run_file`) : la copie de production ne
publiait pas son fichier, et chaque copie a son propre bac, donc la copie de relecture ne le
trouvait pas (QA du 24/12, essai F3, bug B16). `allowSiblingSharing` de l'amont ne vaut que pour
des agents nommés. Ces patchs (P5 et P6) étaient perdus à la reconstruction du 23/12 ; ils
reviennent ici. La logique vit dans `packages/api/src/agents/files/sister-copy.ts` et
`sister-copy-run.ts` ; `run.ts` et `manifest.ts` gardent une ligne d'appel chacun. Le test de
l'amont « does not confuse concurrent self-spawns with the parent or each other » change exprès :
une copie lit ce que sa sœur a publié, elle ne peut toujours pas le publier à sa place.

#### Scénario : une copie reçoit les outils de fichiers d'un tour partagé, et eux seuls

- Étant donné un agent dont le tour partage ses fichiers
- Quand il lance une copie de lui-même
- Alors la copie dispose de `list_run_files`, `publish_artifact` et `read_run_file`, sans
  `ask_user_question` ; elle ne peut pas lancer de copie d'elle-même, et ses sous-agents restent
  ceux que décide l'amont ; sans partage de fichiers, la copie reste celle de l'amont

Test : [`packages/api/src/agents/files/runtime.snotra.spec.ts`](packages/api/src/agents/files/runtime.snotra.spec.ts) (« gives a self copy the run-file tools, and only them, once the SDK builds its inputs » ; « keeps a nesting copy to its explicit subagents, never a copy of itself » ; « leaves the self entry to the SDK when the run shares no files ») ; non vérifié en prod : rejouer l'essai F3 du carnet de QA de Snotra

#### Scénario : la copie de relecture lit ce que la copie de production a publié

- Étant donné deux copies d'un même agent lancées par lui dans le même tour
- Quand la première publie un fichier
- Alors la seconde le voit et le lit ; une copie d'un autre appel du même agent, ou un agent
  nommé lancé par le même parent, ne le voit pas

Test : [`packages/api/src/agents/files/manifest.snotra.spec.ts`](packages/api/src/agents/files/manifest.snotra.spec.ts) (« lets a self copy read what its sister copy published, and nobody else » ; « keeps the copies of two calls of the same agent apart » ; « refuses a named call that shares a parent with a copy of the same agent ») et [`e2e/specs/mock/run-file-copies.spec.ts`](e2e/specs/mock/run-file-copies.spec.ts) (« a production copy publishes, its sister reads the file, a named sibling cannot », non joué le 24/12) ; non vérifié en prod : rejouer l'essai F3 du carnet de QA de Snotra

### Fonctionnalité : le refus d'un fichier de projet se lit en français

Slug : project-file-refusal-fr

Depuis la montée du 23/12, l'amont refuse dans un projet un fichier que la recherche de fichiers
ne sait pas lire (#20480), avec la chaîne `com_ui_project_file_type_unsupported`. Le fichier
français de l'amont ne l'a pas : l'interface française affichait le refus en anglais (QA du
24/12, essai G2, bug B17). La chaîne française vit dans `client/src/locales/snotra/fr.json`. Le
refus lui-même reste celui de l'amont : un `.docm` n'entre pas dans un projet (décision
d'Yvonnick), il reste accepté dans une conversation.

#### Scénario : un fichier de projet refusé se dit en français

- Étant donné une personne qui a l'interface en français
- Quand elle ajoute à un projet un fichier que la recherche de fichiers ne lit pas
- Alors le refus s'affiche en français

Test : [`client/src/locales/snotra/projectFileType.snotra.spec.ts`](client/src/locales/snotra/projectFileType.snotra.spec.ts) (« says in French that a project file type is not supported ») ; non vérifié en prod : rejouer l'essai G2 du carnet de QA de Snotra

### Fonctionnalité : la fin de la consigne part dans un second message système

Slug : dynamic-system-tail

Pour l'endpoint du boîtier seulement. `@librechat/agents` colle en un seul message système,
séparés par une ligne vide, la consigne stable de l'agent (`instructions` : son texte et les
consignes de ses serveurs MCP), la doc des outils programmatiques écrite par le SDK, les consignes
de conversation, puis la fin qui change (`additional_instructions` : note de la recherche de
fichiers, garde de mémoire, catalogue des skills, souvenirs). Le gabarit de chat de Qwen4 ne peut
alors placer ses outils qu'avant ou après ce message entier : avant, le modèle écrit « Boujour »
ou « Bjr » (bug B4, 8 fautes sur 20 le 24/12) ; après, un souvenir ajouté passe devant les outils
et le serveur relit tout le prompt. Le fork envoie tout ce qui suit la consigne dans un second
message système ; le gabarit du boîtier met les outils entre les deux.

La coupe se fait sur le corps de la requête HTTP, par le `fetch` du client OpenAI de l'agent
([`packages/api/src/snotra/systemTail.ts`](packages/api/src/snotra/systemTail.ts), une ligne
d'appel dans `packages/api/src/agents/run.ts`) : le SDK compte, élague et résume toujours un seul
message système. Un premier message système qui ne commence pas par la consigne exacte suivie
d'une ligne vide (préambule de passage de relais, cache de fournisseur en blocs) part tel quel.
Seuls les noms de l'endpoint du boîtier dans le `librechat.yaml` de Snotra coupent
(`Qwen4-35B-A3B` et son ancien nom `Inkling`, liste `BOX_ENDPOINTS`) : un autre endpoint
compatible OpenAI peut tourner sous un gabarit qui refuse un second message système, ou qui le
rend sans rien placer entre les deux, et n'y gagnerait rien. Les endpoints natifs ne changent pas
non plus. Renommer l'endpoint du boîtier dans le yaml demande d'ajouter le nouveau nom à la liste.

Pourquoi pas un réglage : `endpoints.agents.promptCache.stableContext` sort les souvenirs du
message système, mais les envoie dans le message de la personne, et ne touche pas au placement
des outils, qui revient au gabarit. Il n'a jamais été activé dans le `librechat.yaml` de Snotra.

#### Scénario : la consigne puis sa fin, en deux messages système

- Étant donné un agent avec mémoire sur l'endpoint du boîtier, sans `stableContext`
- Quand le modèle reçoit la requête
- Alors le premier message est la consigne de l'agent seule, le second, système lui aussi, porte
  la garde de mémoire et les souvenirs

Test : [`api/server/controllers/agents/__tests__/client.systemTail.snotra.spec.js`](api/server/controllers/agents/__tests__/client.systemTail.snotra.spec.js) (« sends the instructions, then the memories, as two system messages, the first unchanged when the memories change ») : le vrai `createRun`, le vrai graphe du SDK et le vrai client OpenAI, avec un `fetch` qui joue llama-server ; [`packages/api/src/snotra/systemTail.spec.ts`](packages/api/src/snotra/systemTail.spec.ts) (« sends the stable instructions, then the dynamic tail, as two system messages »)

#### Scénario : le boîtier sous son ancien nom coupe aussi

- Étant donné un agent enregistré sur l'endpoint `Inkling`, ancien nom du boîtier
- Quand la requête part
- Alors la consigne et sa suite partent en deux messages système

Test : [`packages/api/src/snotra/systemTail.spec.ts`](packages/api/src/snotra/systemTail.spec.ts) (« splits for the box under its former name too »)

#### Scénario : un souvenir ajouté ne change pas le premier message

- Étant donné deux tours d'une conversation, un souvenir ajouté entre les deux
- Quand le second tour part
- Alors son premier message est identique, à l'octet près, à celui du premier tour

Test : [`api/server/controllers/agents/__tests__/client.systemTail.snotra.spec.js`](api/server/controllers/agents/__tests__/client.systemTail.snotra.spec.js) (même test) ; [`packages/api/src/snotra/systemTail.spec.ts`](packages/api/src/snotra/systemTail.spec.ts) (« keeps the first message byte for byte when only the dynamic tail changes »)

#### Scénario : rien ne change quand la coupe n'a pas lieu d'être

- Étant donné un endpoint natif, un endpoint custom autre que le boîtier, un agent sans consigne,
  ou un message système qui ne commence pas par la consigne
- Quand la requête part
- Alors son corps et son en-tête `content-length` sont ceux du client OpenAI

Test : [`packages/api/src/snotra/systemTail.spec.ts`](packages/api/src/snotra/systemTail.spec.ts) (« sends the request as it is when the system message does not start with the instructions » ; « changes nothing for a native endpoint, or without instructions » ; « changes nothing for a custom endpoint other than the box, whose template may refuse a second system message » ; « leaves the shared configuration of the agent untouched ») ; non vérifié en prod : B4 (« Dis-moi bonjour en une phrase ») sur le compte de test, après la pose du gabarit du boîtier

### Fonctionnalité : le boîtier sait quels outils sont ceux de l'agent

Slug : base-tool-names

Pour l'endpoint du boîtier seulement. Un outil trouvé par `tool_search` reste lié pour toute la
conversation. Le gabarit de chat de Qwen4 le rend à côté du résultat de `tool_search` qui l'a
trouvé ; quand ce résultat quitte l'historique (résumé, réécriture), le gabarit le remettait dans
le bloc d'outils en tête du prompt, et llama-server relisait tout le prompt (journal Snotra du
30/12, prefills froids). Le fork nomme les outils propres à l'agent dans
`chat_template_kwargs.base_tool_names` : le gabarit ne garde qu'eux en tête et rend les autres
après l'historique. Sans la liste, le gabarit rend comme avant.

La liste reprend les `tools` de la requête, sans les outils configurés comme différés (trouvés
par `tool_search` dans ce tour ou un tour précédent) ni ceux ajoutés après une découverte, triée
par nom pour ne pas dépendre de l'ordre de liaison. Les `chat_template_kwargs` déjà présents
(`enable_thinking`) sont gardés ; une liste vide ne part pas, elle mettrait tous les outils après
l'historique, loin du format d'appel. Comme `dynamic-system-tail`, l'ajout se fait sur le corps de la
requête HTTP, par le `fetch` du client OpenAI de l'agent
([`packages/api/src/snotra/baseToolNames.ts`](packages/api/src/snotra/baseToolNames.ts), un appel de cinq lignes et un import dans
`packages/api/src/agents/run.ts`), et seulement pour les noms de `BOX_ENDPOINTS`, exportée de
[`packages/api/src/snotra/systemTail.ts`](packages/api/src/snotra/systemTail.ts) : un autre gabarit ignorerait la liste.

Pourquoi un patch : la liste dépend de l'état des outils découverts, calculé dans `createRun` ;
aucun réglage du `librechat.yaml` (`addParams`) ne peut la porter.

Limite : un sous-agent ne reçoit pas l'état des découvertes de son parent (`configuredToolState`
reste vide pour lui dans `createRun`). Un outil que le parent a trouvé compte donc chez l'enfant
comme un des siens, et reste en tête, comme avant ce patch.

#### Scénario : la requête nomme les outils de l'agent, sans ceux trouvés par tool_search

- Étant donné un agent du boîtier lié à `bash_tool`, `tool_search` et `fetch_page_mcp_web`,
  ce dernier trouvé par `tool_search`, et une requête qui porte déjà `enable_thinking`
- Quand la requête part vers le boîtier
- Alors `chat_template_kwargs` porte `enable_thinking` et
  `base_tool_names: ["bash_tool", "tool_search"]`

Test : [`packages/api/src/snotra/baseToolNames.run.snotra.spec.ts`](packages/api/src/snotra/baseToolNames.run.snotra.spec.ts) (« sends the agent’s own tools to the box, without the one discovered in an earlier turn » ; « sends no template options to another endpoint ») : le vrai `createRun`, un outil découvert au tour précédent, la requête envoyée par le `fetch` qu'il donne au client ; [`packages/api/src/snotra/baseToolNames.spec.ts`](packages/api/src/snotra/baseToolNames.spec.ts) (« names the bound tools outside the discovered ones, sorted, beside the existing template options » ; « counts the deferred tools and those the conversation discovered or appended, not the others »)

#### Scénario : la liste ne dépend pas de l'ordre des outils

- Étant donné deux requêtes du boîtier avec les mêmes outils dans deux ordres différents
- Quand elles partent
- Alors elles portent la même liste

Test : [`packages/api/src/snotra/baseToolNames.spec.ts`](packages/api/src/snotra/baseToolNames.spec.ts) (« sends the same list whatever the order of the tools »)

#### Scénario : rien ne change hors du boîtier ou sans outil

- Étant donné une requête vers un autre endpoint, ou une requête du boîtier sans outil
- Quand elle part
- Alors elle ne porte pas de `chat_template_kwargs`

Test : [`packages/api/src/snotra/baseToolNames.spec.ts`](packages/api/src/snotra/baseToolNames.spec.ts) (« leaves a request to another endpoint, or without tools, as it is »)

#### Scénario : aucune liste quand aucun outil n'est propre à l'agent

- Étant donné une requête du boîtier dont tous les outils ont été trouvés par `tool_search`
- Quand elle part
- Alors `chat_template_kwargs` ne porte pas `base_tool_names`, et le gabarit rend comme avant

Test : [`packages/api/src/snotra/baseToolNames.spec.ts`](packages/api/src/snotra/baseToolNames.spec.ts) (« sends no list when none of the tools is the agent’s own »)

### Fonctionnalité : la liste et la recherche du PC disent quels dossiers elles ont sautés

Slug : code-skipped-directories

code-machine tient chaque dossier du chemin pendant qu'il le vérifie ; un dossier qu'un autre
programme garde ouvert (un terminal placé dedans, un éditeur, l'Explorateur) ne peut pas être
vérifié. La liste et la recherche le sautent et le disent dans un champ facultatif
`skippedDirectories: [{ path, reason }]` du résultat. L'amont refuse toute clé inconnue : sans
ce changement, un tel résultat devenait une erreur. Le fork valide le champ aussi strictement que
le reste (au plus 100 entrées, clés `path` et `reason` seules, raison dans une liste fermée qui
ne contient que `held_by_another_program`, chemin soumis à la règle d'un chemin listé, dossier
donné une seule fois) et le dit au modèle. Un saut ne passe jamais par `truncated`, qui veut dire
« continuer avec `after_path` ». Limite : dans un worktree lié, les chemins sautés ne reçoivent
pas le préfixe `.worktrees/<nom>/` ; le relais de Snotra n'envoie pas de worktree lié. Aucun
réglage.

#### Scénario : un résultat avec des dossiers sautés est accepté, un champ mal formé est refusé

- Étant donné un PC attaché qui répond à une liste ou à une recherche
- Quand le résultat porte `skippedDirectories`
- Alors un champ bien formé est gardé ; une raison inconnue, une clé de plus, un chemin hors du
  dossier demandé, absolu, qui remonte, avec un saut de ligne ou trop long, un dossier donné deux
  fois, plus de 100 entrées, ou le champ sur une autre opération rendent le résultat invalide ;
  un résultat sans le champ est lu comme avant

Test : [`packages/api/src/snotra/skippedDirectories.snotra.spec.ts`](packages/api/src/snotra/skippedDirectories.snotra.spec.ts) (« keeps a valid skippedDirectories field in a listing and a search » ; « still accepts a result without the field, as before » ; « rejects a result whose skippedDirectories holds %s » ; « rejects skippedDirectories on an operation that does not carry it »)

#### Scénario : le modèle lit que le résultat est incomplet, quel dossier manque et quoi faire

- Étant donné une liste ou une recherche dont le PC a sauté `src/deep`
- Quand le modèle lit le résultat
- Alors il lit les fichiers trouvés, puis que le résultat est incomplet, le dossier
  `workspace/src/deep`, qu'un autre programme le garde ouvert, et qu'il faut fermer ce programme
  puis relancer l'outil ; rien ne l'invite à continuer avec `after_path`

Test : [`packages/api/src/snotra/skippedDirectories.snotra.spec.ts`](packages/api/src/snotra/skippedDirectories.snotra.spec.ts) (« a listing names the skipped directory, the reason and what to do » ; « a search names the skipped directory, and an empty one never reads as complete » ; « a skip never passes for a truncated result »)

#### Scénario : un résultat vide avec des dossiers sautés ne passe jamais pour complet

- Étant donné une liste ou une recherche sans aucun fichier trouvé, dont le PC a sauté un dossier
- Quand le modèle lit le résultat
- Alors il ne lit ni « contains no discoverable files » ni « No matches found. » seul, mais que
  rien n'a été trouvé hors des dossiers sautés, nommés en dessous ; la liste des dossiers reste
  bornée, les suivants comptés ; sans dossier sauté, le texte est celui de l'amont, mot pour mot

Test : [`packages/api/src/snotra/skippedDirectories.snotra.spec.ts`](packages/api/src/snotra/skippedDirectories.snotra.spec.ts) (« an empty listing with skipped directories never reads as complete » ; « the notice stays bounded however many directories were skipped » ; « a result without skipped directories reads exactly as before »)

#### Scénario : l'avis tient dans la borne de lecture, garde la troncature et passe le filtre de noms

- Étant donné une liste ou une recherche assez longue pour remplir la borne de lecture de l'amont,
  ou une recherche vide marquée tronquée, dont le PC a sauté des dossiers
- Quand le modèle lit le résultat
- Alors le résultat et l'avis tiennent ensemble dans la borne (la place de l'avis est retirée de
  la borne avant le rendu), la mention de troncature de l'amont reste, et un nom de dossier sauté
  que le filtre de noms de fichiers refuse rend l'appel en erreur sans montrer ce nom

Test : [`packages/api/src/snotra/skippedDirectories.snotra.spec.ts`](packages/api/src/snotra/skippedDirectories.snotra.spec.ts) (« a full result and the skipped directories notice fit together in the readable bound » ; « an empty search marked truncated keeps saying so beside the skipped directories » ; « the file-name filter also reads the skipped directory paths »)

### Fonctionnalité : un sous-agent coupé par sa limite d'étapes rend son travail à son parent

Slug : subagent-step-limit-recovery

Quand un sous-agent atteint sa limite d'étapes (`recursion_limit`, divisée par trois pour un
sous-agent), le SDK rattrape l'erreur et ne rend au parent que « Subagent error: Recursion limit
of N reached… » : le dernier texte de l'enfant, ses fichiers et les rendus de ses propres copies
sont perdus (tour de recherche du 24/12 : 39 minutes de travail effacées, puis une relance
identique coupée au même mur). Le run reçoit pourtant tout le flux de l'enfant, appel par appel,
avant que le SDK rende l'échec. La logique vit dans `packages/api/src/snotra/subagentStepLimit.ts` ;
`run.ts` garde l'écoute du flux et l'enregistrement d'un hook `PostToolUse` sur l'outil
`subagent`, posés seulement quand un agent du run peut lancer des sous-agents.

Hors de ce lot, proposés à part : un dernier appel au modèle sans outils quand les étapes sont
épuisées (le SDK n'offre aucun hook qui retire les outils d'un appel ; il faut un changement dans
son fork), et une limite de temps par sous-agent.

Effet de bord connu : un hook `PostToolUse` coupe le démarrage anticipé des sous-agents du SDK
(`prestartSubagent`) dans un run sans approbation humaine. Avec l'approbation (cartes), ce
démarrage est déjà coupé.

Limites connues : un tour repris après une carte d'approbation repart d'un état vide, donc un
enfant coupé après la reprise ne rend que ce qu'il a fait depuis. Quand la file des mises à jour
d'un enfant déborde dans le SDK (64 en attente), il jette d'abord les moins prioritaires, dont des
morceaux d'arguments : un appel peut arriver illisible, et le rapport le dit au lieu de le taire
(débordement non reproduit, seul le traitement d'arguments tronqués est testé).

#### Scénario : le parent reçoit le travail du sous-agent coupé

- Étant donné un agent qui délègue à un sous-agent qui ne s'arrête jamais : à chaque tour il écrit
  un brouillon et un fichier par un vrai `create_file`, et à son premier tour il confie une page à
  une copie de lui-même
- Quand le sous-agent atteint sa limite d'étapes
- Alors le parent ne lit plus le message de LangChain sur `recursionLimit` : il lit que
  l'enfant a utilisé toutes ses étapes (9), que ce n'est ni une panne ni un plantage, et qu'il ne
  faut pas relancer la même tâche telle quelle, puis la liste des fichiers écrits (appels
  `create_file` et `edit_file` revenus sans erreur, fichiers publiés), le dernier texte écrit, et
  en dernier les rendus des copies et sous-agents de l'enfant

Test : [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« hands the parent its last text, its files, its copies’ reports and the cut », vrai `createRun`, vrai SDK, modèle scripté) ; non joué sur le boîtier

#### Scénario : le parent reçoit le contenu du fichier que l'enfant a écrit

Le parent ne peut pas ouvrir ce fichier lui-même : la sortie d'un enfant lui reste privée tant que
l'enfant ne l'a pas publiée (test amont « keeps generated outputs private until publication and
permits only the producing execution to publish » de
[`packages/api/src/agents/files/manifest.spec.ts`](packages/api/src/agents/files/manifest.spec.ts)).
Le 24/12, le dernier texte du spécialiste faisait 78 caractères ; sa réponse, 29 196, était dans
`reponse.md`, jamais publié.

- Étant donné un sous-agent coupé qui a écrit plusieurs versions d'un fichier par `create_file`
- Quand le parent lit le résultat
- Alors il lit le contenu de la dernière version, une seule fois, avec son chemin et la mention
  que les modifications suivantes (`edit_file`) ne sont pas appliquées ; si ce dernier appel a été
  coupé avant de tourner, le contenu est rendu avec la mention qu'il n'a peut-être jamais été écrit

Test : [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« hands the parent the content of the file it wrote last, the parent cannot read it ») ; non joué sur le boîtier

#### Scénario : un fichier voulu n'est pas annoncé comme écrit

- Étant donné un sous-agent coupé dont un appel d'écriture a échoué (« Error: … ») ou a été coupé
  avant de tourner, ou dont un appel est arrivé avec des arguments tronqués
- Quand le parent lit le résultat
- Alors le fichier figure parmi ceux qu'il a voulu écrire, pas parmi ceux qu'il a écrits (sauf si
  un autre appel l'a écrit), son contenu porte la mention « peut-être jamais écrit », et un appel
  illisible est compté en clair

Test : [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« says written only for a file whose call came back without an error » ; « keeps a failed call and a call cut before it ran apart, as files it tried to write » ; « does not list a file it also wrote among the files it only tried to write » ; « says so when a call reached it with arguments cut short »)

#### Scénario : le rapport garde l'essentiel quand il est tronqué

- Étant donné un sous-agent coupé qui a écrit des fichiers, un texte et reçu des rendus de copies
- Quand le parent lit le résultat, que le SDK borne en coupant sa fin (au plus 30 % de la fenêtre
  de contexte du parent, sous un plafond fixe du SDK)
- Alors la coupure vient d'abord, puis les fichiers, le dernier texte, le contenu du fichier, et
  les rendus en dernier ; sans texte ni fichier, le rapport le dit en clair

Test : [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« puts the cut first and the longest part, the reports, last » ; « says plainly when the subagent wrote no text and no file »)

#### Scénario : les autres résultats ne changent pas

- Étant donné un sous-agent qui finit, un autre échec de sous-agent, ou un autre outil
- Quand son résultat revient au parent
- Alors il passe tel quel

Test : [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« leaves any other subagent result alone » ; « replaces nothing for a tool other than subagent, or a subagent that finished »)

### Fonctionnalité : un sous-agent est prévenu que ses tours s'épuisent

Slug : subagent-step-budget

Le hook de l'amont qui annonce « il te reste peu de tours » (`packages/api/src/agents/stepBudget.ts`)
saute exprès les sous-agents : il tient un seul compteur pour le tour racine, contre la limite
racine, et y compter les tours d'un enfant aurait mangé le budget du parent avec une limite qui
n'est pas la sienne (relecture de la PR amont #15486). Cette raison tient : le hook de l'amont
reste tel quel. Un sous-agent n'était donc jamais prévenu et heurtait son mur en plein appel
(tour du 24/12). Un second hook, dans `packages/api/src/snotra/subagentStepBudget.ts`, prend les
lots que l'amont saute, tient un compteur par exécution d'enfant, repéré par le run de la dernière entrée de son
`executionContext.ancestry` (deux copies du même agent comptent à part, en même temps ou l'une
après l'autre ; `hookSessionId` ne convient pas : le SDK y met le run du parent, le même pour
toutes les copies) et compte contre la limite que le SDK donne à cet enfant
(`maxTurns × 3`, d'après la `recursion_limit` de l'agent). `run.ts` garde son enregistrement ;
`config.ts` et `stepBudget.ts` exportent le multiplicateur et le seuil de l'amont, sans les
changer.

Limite connue : le SDK ne lance ce hook qu'après un lot d'outils exécutés par événement (les
outils de LibreChat) ; un lot qui ne contient que des appels `subagent` n'avance pas le compteur.
Après une reprise sur carte d'approbation, le compteur de l'enfant repart de zéro.

#### Scénario : un sous-agent lit l'avis avant sa limite

- Étant donné un agent qui délègue à un sous-agent de `recursion_limit` 9, qui appelle un outil
  à chaque tour sans jamais s'arrêter
- Quand le sous-agent enchaîne ses tours d'outils
- Alors son premier appel au modèle n'a pas d'avis, puis il lit « System notice: this turn has
  about 3 more tool-calling rounds… », compté sur sa propre limite et non sur celle du parent

Test : [`packages/api/src/snotra/subagentStepBudget.snotra.spec.ts`](packages/api/src/snotra/subagentStepBudget.snotra.spec.ts) (« reads the notice before its limit, counted on its own limit », vrai `createRun`, vrai SDK, outil exécuté par événement) ; non joué sur le boîtier

#### Scénario : chaque exécution a son compteur, le tour racine reste à l'amont

- Étant donné deux exécutions du même sous-agent, lancées l'une après l'autre puis dans le même
  lot, et le tour racine
- Quand chacune finit des lots d'outils
- Alors chacune lit son propre décompte : rien à son premier appel, puis « about 3 more », puis
  « about 2 more » ; un lot du tour racine ou un lot vide n'avance aucun compteur de ce hook

Test : [`packages/api/src/snotra/subagentStepBudget.snotra.spec.ts`](packages/api/src/snotra/subagentStepBudget.snotra.spec.ts) (« gives a second run of the same agent its own count, one after the other » ; « gives two runs of the same agent their own count, in the same batch », vrai `createRun` et vrai SDK ; « counts each execution apart, two copies of one agent included », avec le contexte d'exécution que le SDK construit ; « keeps counting one execution without its lineage on its hook session » ; « warns a subagent against its own limit, not the root one » ; « leaves the root turn and empty batches to the upstream hook »)

#### Scénario : la limite d'un enfant est celle que le SDK lui donne

- Étant donné un arbre d'agents : sous-agent nommé, sous-agent chargé à la demande, membre d'un
  graphe
- Quand le hook cherche la limite d'un enfant par son identifiant
- Alors il trouve `floor(recursion_limit / 3) × 3`, et la limite par défaut pour un agent inconnu

Test : [`packages/api/src/snotra/subagentStepBudget.snotra.spec.ts`](packages/api/src/snotra/subagentStepBudget.snotra.spec.ts) (« gives each agent of the tree the limit the SDK gives its child run » ; « falls back to the default limit for an agent it never saw »)

### Fonctionnalité : un agent au bout de son budget répond au lieu d'échouer

Slug : agent-budget

Un agent ou un sous-agent qui dépense toutes ses étapes finissait sur `Recursion limit of N
reached`, et le parent ne recevait que cette erreur (tour du 24/12 : deux chercheurs, dont un de
38 minutes, sans rien rendre). Le correctif vit dans le fork du SDK, à partir de
`v4.2.31-snotra.2` : un agent réglé avec `finalAnswerAtLimit` fait son dernier appel au modèle
sans outils, avec la consigne de rendre ce qu'il a en disant ce qui manque ; un sous-agent réglé
avec `timeLimitMs` fait le même appel une fois son temps passé, en coupant la génération ou
l'outil en cours. Côté LibreChat, `packages/api/src/snotra/agentBudget.ts` traduit le bloc
`snotra.agentBudget` de librechat.yaml en ces réglages, sur tous les agents du run : agents
racines, sous-agents nommés, membres de graphe, sous-agents chargés à la demande (leur résolveur
est enveloppé). `run.ts` l'appelle sur une ligne avant `Run.create` ; le schéma vit dans
`packages/data-provider/src/snotra/config.ts`.

```yaml
snotra:
  agentBudget:
    finalAnswerAtLimit: true
    subagentTimeLimitSeconds: 900
```

Les deux correctifs déjà là restent : l'avis de fin de tours précède le dernier appel, et le hook
qui rend le travail d'un sous-agent coupé sert de filet si le dernier appel échoue malgré tout.

Limite connue : le comportement de bout en bout (dernier appel sans outils, coupe au temps) est
prouvé par les tests du fork du SDK ; ici, les tests prouvent que les réglages arrivent au SDK.

#### Scénario : chaque agent du run reçoit les réglages

- Étant donné `snotra.agentBudget` avec `finalAnswerAtLimit: true` et
  `subagentTimeLimitSeconds: 600`, et un agent qui délègue à un sous-agent
- Quand le run est créé
- Alors l'agent racine et le sous-agent portent `finalAnswerAtLimit`, et la config du sous-agent
  porte `timeLimitMs: 600000` ; un membre de graphe et un sous-agent chargé à la demande les
  reçoivent aussi, et un résolveur n'est jamais enveloppé deux fois

Test : [`packages/api/src/snotra/agentBudget.snotra.spec.ts`](packages/api/src/snotra/agentBudget.snotra.spec.ts) (« gives every agent of the run its final answer and every subagent its time limit » et « gives a lazy subagent of a real run its settings once resolved », vrai `createRun` ; « reaches graph members and subagents resolved on demand » ; « reaches the grandchildren of a subagent resolved on demand » ; « wraps a resolver once when the budget is applied again » ; « keeps a value already set on an agent or a subagent »)

#### Scénario : sans le bloc, le run reste celui de l'amont

- Étant donné un librechat.yaml sans `snotra.agentBudget`
- Quand le run est créé
- Alors aucun agent ne porte `finalAnswerAtLimit` et aucun sous-agent de `timeLimitMs`

Test : [`packages/api/src/snotra/agentBudget.snotra.spec.ts`](packages/api/src/snotra/agentBudget.snotra.spec.ts) (« leaves the run as upstream builds it without the setting »)

#### Scénario : le bloc se vérifie au chargement

- Étant donné un bloc `snotra.agentBudget`
- Quand librechat.yaml se charge
- Alors une durée nulle, négative, non entière ou au-delà d'une journée (86 400 s), ou une clé
  mal écrite, est refusée

Test : [`packages/data-provider/src/snotra/agentBudget.spec.ts`](packages/data-provider/src/snotra/agentBudget.spec.ts)

### Fonctionnalité : le fichier se remplit sur le PC pendant que le modèle l'écrit

Slug : live-file-write

LibreChat n'exécute un outil qu'une fois ses arguments complets : un `create_file` vers le dossier
attaché d'un PC arrivait donc en un seul bloc. Pour les agents nommés par
`snotra.liveFileWrite.agentIds` du yaml (le Coder léger de Snotra), le fork lit les morceaux
d'arguments que le SDK fait déjà suivre pour un enfant (au premier plan par `ON_SUBAGENT_UPDATE`,
en fond par le `reportProgress` du magasin des fils), en tire `path` et le contenu reçu jusque-là
dans le JSON inachevé, et réécrit le fichier du PC par la même opération `write_file`, avec les
paramètres du vrai appel. La lecture reprend là où elle s'était arrêtée : son coût suit la
taille des arguments, pas son carré. Une seule écriture à la fois par appel ; la plus récente
remplace celle qui attendait. Le vrai appel reste l'autorité : avant d'écrire, il arrête les
aperçus de son appel et attend celui en vol, donc son contenu complet arrive en dernier ; un
aperçu qui arrive après lui, même pour un appel encore inconnu, est jeté. Un enfant arrêté laisse
le contenu déjà écrit, y compris quand il remplaçait un fichier existant (décision du 27/12 :
aucune copie de l'original n'est gardée). Le contexte du dossier vient de l'enfant qui écrit,
déposé sous son propre run quand le SDK le démarre, car un parent sans outil de code (Snotra)
n'en a pas, et deux enfants d'un même agent peuvent travailler dans deux dossiers.

Un `edit_file` coule aussi (27/12), sous ses deux formes : `old_text` et `new_text`, ou un lot
`edits` lu élément par élément. Au banc, Qwen4 a écrit `path`, puis `edits`, et dans chaque
élément `old_text` avant `new_text` : l'ordre du schéma, sans tri, donc aucun renommage n'est
utile. Dès que le premier `old_text` est arrivé en entier et que `new_text` a commencé, le fork
lit le fichier une seule fois, par un `preview_edit` exact de ce texte en lui-même (même
opération, même relais que le vrai appel, sans écriture). Si le texte s'y trouve une seule
fois, chaque aperçu réécrit le fichier par `write_file`, le nouveau texte reçu jusque-là à la
place de l'ancien, les éléments précédents du lot appliqués en entier, dans l'ordre, comme la
machine. Un texte à remplacer introuvable ou présent deux fois, un fichier avec BOM, une machine
sans `preview_edit` ou sans `edit_file`, une correspondance que la machine dit autre qu'exacte :
aucun aperçu, ou plus aucun, et le vrai appel tranche. Avant toute vérification, le vrai appel
arrête les aperçus de son appel et remet l'original : il retrouve ainsi le texte qu'il remplace
et son propre appariement, tolérant compris, a le dernier mot.

Une modification qui ne s'applique pas laisse le fichier comme avant. L'original revient quand
l'appel est refusé par une vérification, une carte ou un crochet, quand ses arguments sont coupés,
quand la porte se ferme en cours de route, quand un élément suivant du lot ne trouve pas son
texte, et quand l'appel reste sans fin au-delà du délai d'inactivité. Un arrêt, lui, ne remet
jamais l'original : quand son pas est fermé par le SDK ou que son enfant s'arrête ou échoue (Stop
compris), le fichier reste tel que l'arrêt l'a laissé, à moitié modifié s'il le faut (décision
d'Yvonnick du 27/12 : « le fichier reste en l'état »). Le parent l'apprend par une note, que la
tâche ait été arrêtée ou qu'elle ait échoué. L'original revient par un
`edit_file` du fichier entier, gardé par le condensat du dernier aperçu : la machine refuse de le
remettre sur un fichier changé entre-temps, par une frappe de la personne ou un autre appel. Dans
ce cas, le vrai appel ne modifie rien et dit au modèle de relire le fichier. Le chemin d'un appel
est le premier `path` complet qu'il donne ; une seconde clé `path` arrête l'appel et remet
l'original. La remise part sous un bail à elle, mais seulement tant que le bail sous lequel les aperçus ont été écrits n'est pas perdu au profit d'un successeur (`lost`, exposé par le fork à part de l'arrêt dans `providerLease.ts` et `subagentThreads.ts`). Un successeur qui rejoue la même modification jusqu'au bout laisse exactement le dernier aperçu, et le condensat ne saurait pas distinguer sa vraie modification de l'aperçu. Un seul appel à la fois montre un fichier donné, et un appel fermé garde son fichier jusqu'à la fin de sa remise ; un fichier dont la remise a échoué n'a plus d'aperçu jusqu'à la fin du run : un second appel, `edit_file` ou
`create_file`, sur ce chemin n'a pas d'aperçu, et son vrai appel fait d'abord remettre
l'original sous le premier.

Un aperçu écrit avant l'accord du vrai appel. Il n'écrit donc que là où cet appel ne serait pas
soumis à approbation : la politique de la machine, relue avec le mode du moment à chaque aperçu,
doit autoriser l'écriture sans demander ; la politique statique d'approbation ne doit ni demander
ni refuser l'outil de l'appel (`create_file` ou `edit_file`) ; aucun crochet d'approbation ne
doit pouvoir viser cet outil pour cet agent, ni porter un filtre de nom d'outil invalide. Un run sous délégation (tâche planifiée,
clé d'API) n'en a aucun, car la politique de sa délégation peut demander ou refuser tout outil ;
un run pendant que des crochets de plugin sont installés non plus, ni un agent dont le mode
d'approbation de cet outil (éditeur d'agents) est autre que « autoriser », modes « se
souvenir » compris. La lecture qui précède les aperçus d'une édition passe la même porte ; la
remise de l'original ne la passe pas, car elle défait seulement les aperçus de l'appel. En mode `ask`, ou sur une machine qui demande, aucun aperçu ne part.

Pour ces agents seulement, le `create_file` nomme son contenu `text` et rend `overwrite`
obligatoire, dans la copie de leurs outils que voit leur modèle ; les définitions partagées et
les autres agents gardent `content`, y compris pour les outils de connexion ajoutés en cours de
run. Le gabarit de chat de Qwen4 range les clés du schéma par
ordre alphabétique, et le modèle écrit les arguments dans cet ordre ; avec `content`, le chemin
et `overwrite` arrivaient après tout le contenu, et aucun aperçu ne pouvait partir. Le
traitement relit `text` comme `content`, la vérification des arguments le connaît, et
l'interface (carte d'approbation, aperçu de l'appel) lit `text` quand `content` manque.

Limites voulues : une édition ne se montre qu'une fois son premier `old_text` reçu en entier
(au banc, 1,96 s après le début de l'appel, dont 1,84 s à recevoir le chemin et ce texte) ; quand
le vrai appel commence, l'original revient le temps d'un aller-retour avant l'édition finale (vu
une fois au banc, un relevé de 50 ms) ; un filtre de contenu de fichiers actif coupe la
fonctionnalité pour le tour, car il lit le fichier
avant l'écriture ; un fichier qui existait n'est jamais touché avant que l'appel dise
`overwrite: true`. Le rythme des aperçus suit `admission.pollIntervalMs` de l'environnement
attaché (100 ms au banc, 500 ms par défaut).

#### Scénario : le fichier grandit pendant le flux, puis prend le contenu de l'appel

- Étant donné un agent de `snotra.liveFileWrite`, enfant d'un agent sans outil de code, dans une conversation rattachée à un dossier du PC, sur une machine qui autorise l'écriture sans demander
- Quand il écrit un `create_file` dont l'argument arrive par morceaux
- Alors le dossier de cet enfant reçoit des écritures de plus en plus longues, chacune début du contenu final, et la dernière écriture est le contenu complet ; une écriture préparée pendant celle qui crée le fichier la remplace au lieu d'être refusée ; 80 Kio se lisent en moins d'une seconde

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« writes the file as the content streams, then the whole content » ; « keeps only the newest content while a write is in flight » ; « replaces the file its first preview created, with the content that came meanwhile » ; « previews the text field the same way » ; « reads 80 KiB of streamed content in linear time » ; « carries the child run of the call, so the target writes where that child works ») ; [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« writes the previews of a child to the workspace its own context selected » ; « writes each child to the workspace of its own run, two children of one agent included »). Non vérifié dans ce fork : le parcours réel, mesuré sur le banc local du 27/12 (Qwen4, relais et code-machine de Snotra, Zed ouvert sur le fichier) et à rejouer en préproduction.

#### Scénario : un aperçu n'écrit que là où le vrai appel ne demanderait rien

- Étant donné un agent de `snotra.liveFileWrite`
- Quand la machine demande avant d'écrire, que le mode lu au moment de l'aperçu est `ask`, que la politique statique demande pour `create_file`, qu'un crochet d'approbation peut viser `create_file` pour cet agent ou porte un filtre invalide, que le run tourne sous une délégation, que des crochets de plugin sont installés, que l'agent règle `create_file` sur un autre mode que « autoriser », ou que le run n'a déposé aucune approbation
- Alors aucun aperçu n'est écrit ; un mode resserré pendant l'appel arrête les aperçus suivants

Test : [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« writes no preview while nothing said the run allows file writes » ; « asks the run at each preview, so a mode narrowed mid-call stops the previews » ; « allows a preview only where the machine allows the write without asking » ; « allows none without a machine hook, nor when the run reads the mode as ask » ; « allows none while a tool approval hook can see create_file for that agent, or the policy asks » ; « allows none in a run under a grant, whose policy may ask or deny create_file » ; « allows none while plugin hooks are installed, read at each preview » ; « allows none while a hook for that agent has a matcher that does not compile » ; « allows none when the agent asks for create_file, or remembers approvals for it »)

#### Scénario : un fichier existant n'est jamais écrasé par un aperçu sans accord de l'appel

- Étant donné un fichier qui existe déjà dans le dossier
- Quand un `create_file` le vise et que `overwrite: true` n'est pas encore arrivé
- Alors aucun aperçu ne le remplace ; après `overwrite: true`, les aperçus partent ; après la fin de l'appel, ou s'il a fini avant que ses aperçus arrivent, plus aucun ; un appel arrêté après `overwrite: true` laisse ce qu'il a écrit

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« never replaces a file that existed before, unless overwrite is already true » ; « writes nothing after settle: a late delta never overwrites the real write » ; « writes nothing for a call the real create_file settled before its previews came » ; « a stopped call that replaces a file keeps what it wrote (decision of 27/12) » ; « a failed write is logged and stops the preview of that call, never thrown »)

#### Scénario : une modification s'écrit en place pendant le flux, puis le vrai appel tranche

- Étant donné un agent de `snotra.liveFileWrite` sur une machine qui autorise l'écriture sans demander, et un fichier où le texte à remplacer se trouve une seule fois
- Quand il écrit un `edit_file`, en `old_text` et `new_text` ou en lot `edits`, dont l'argument arrive par morceaux
- Alors le fichier est lu une fois par un `preview_edit` exact, puis reçoit des écritures de plus en plus longues, le début et la fin du fichier intacts, le nouveau texte reçu jusque-là à la place de l'ancien, les éléments d'un lot l'un après l'autre ; à la fin de l'appel, l'original revient juste avant le vrai appel, par un `edit_file` gardé par le condensat du dernier aperçu, et plus aucun aperçu ne part

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« writes the file with the new text growing in place of the old one, from a batch of edits » ; « writes the file with the new text growing in place of the old one, from old_text and new_text » ; « streams the edits of a batch one after the other, on the file the earlier ones made » ; « gives the real call the last word: settle puts the original back, later previews are dropped » ; « writes nothing for an edit_file without edits ») ; [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« reads the base through an exact preview_edit, then writes the edit as it streams »). Non vérifié dans ce fork : le parcours réel, mesuré sur le banc local du 27/12 (35 tailles en 3,6 s sur un fichier de 64 lignes, bloc de 21 lignes remplacé par 41) et à rejouer en préproduction.

#### Scénario : une modification sans place unique, ou sans accord, n'est pas montrée

- Étant donné un agent de `snotra.liveFileWrite`
- Quand le texte à remplacer est introuvable ou présent deux fois, que la machine dit une correspondance autre qu'exacte, que le run n'a pas de `preview_edit`, ou que la porte est fermée pour `edit_file` (machine ou politique qui demande ou refuse, crochet qui peut viser `edit_file`, délégation, crochets de plugin, mode de l'agent pour `edit_file` autre que « autoriser »)
- Alors aucun aperçu n'est écrit, et la porte fermée empêche aussi la lecture

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« previews nothing when the old text is not found, nor when it is found twice ») ; [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« closes on ask, on a hook that can see edit_file, on the agent mode of edit_file, under a grant and with plugin hooks » ; « previews nothing from a base the machine matched otherwise than exactly » ; « neither reads nor writes when the gate is closed, nor without preview_edit »)

#### Scénario : une modification qui ne s'applique pas laisse le fichier comme avant

- Étant donné un `edit_file` dont des aperçus ont déjà réécrit le fichier
- Quand un élément suivant du lot ne trouve pas son texte, que la porte se ferme en cours de route, que l'appel est refusé avant ou pendant son traitement, qu'il reste sans fin au-delà du délai d'inactivité, qu'une écriture arrive sur le disque puis répond en erreur, ou qu'une seconde clé `path` arrive
- Alors l'original revient, et seulement sur le fichier que le dernier aperçu a laissé ; un fichier changé entre-temps n'est pas touché, et le vrai appel répond au modèle de relire le fichier sans rien modifier ; deux appels sur un même fichier gardent tous deux leur vraie modification

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« puts the original back when a later edit of a batch does not find its old text » ; « puts the original back when the real call is refused » ; « puts the original back when the gate closes during the call » ; « puts the original back, rather than forget, a call left past the idle time » ; « freezes the path at its first whole value: a second path key closes the call and puts the original back » ; « keeps both real edits of one file when two calls stream on it (first streamed first) » ; « keeps both real edits of one file when two calls stream on it (second streamed first) » ; « says the restore failed, so the real call does not edit a half-edited file » ; « never puts the original back over a file changed since its last preview » ; « counts a preview as written before its write answers: a write that lands then fails is undone » ; « keeps the file taken until its restore ends: a call meanwhile gets no preview (review of 27/12, P8) » ; « keeps a file whose restore failed closed to previews for the rest of the run ») ; [`packages/api/src/snotra/liveFileWriteHandler.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteHandler.snotra.spec.ts) (« settles before its own checks, so a refused edit leaves the file as it was » ; « tells the model to read the file again, and edits nothing, when the original could not be put back ») ; [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« never puts the original back once a successor took the lease: its edit may equal the preview » ; « tells a lease lost to a successor from a stopped one »)

#### Scénario : un arrêt laisse le fichier en l'état, et le parent le sait

- Étant donné un `edit_file` ou un `create_file` dont des aperçus ont déjà écrit le fichier
- Quand son pas est fermé par le SDK, ou que son enfant s'arrête ou échoue (bouton « Arrêter la tâche », `check_background_task` cancel, Stop)
- Alors le fichier garde ce qui était écrit au moment de l'arrêt ou de l'échec, sans remise de l'original ; le parent reçoit une note (`files_note`) qui le dit, quel que soit le chemin : réveil d'une tâche de fond annulée ou en erreur, `check_background_task` qui interroge une tâche annulée ou en erreur, `check_background_task` cancel qui arrête une tâche en cours, résultat d'un lancement au premier plan qui échoue ; un cancel sur une tâche déjà finie n'en porte pas

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« a stopped edit or create_file leaves the file as it is at the stop (decision of 27/12) » ; « leaves the file as it is when its step is closed or its child stops without the real call ») ; [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« puts nothing back when a child is stopped: the file stays as it is (decision of 27/12) ») ; [`packages/api/src/snotra/stoppedTaskFiles.snotra.spec.ts`](packages/api/src/snotra/stoppedTaskFiles.snotra.spec.ts) (« adds the note to a stopped or failed task, and to nothing else » ; « tells the parent in the result of a check_background_task cancel » ; « adds no note to the cancel of a task that had already finished » ; « tells the parent when it polls a task that failed ») ; [`packages/api/src/snotra/userCancelledSubagentTask.snotra.spec.ts`](packages/api/src/snotra/userCancelledSubagentTask.snotra.spec.ts) (« tells the parent of a failed task that its files stay as the failure left them ») ; [`packages/api/src/snotra/liveFileWriteForeground.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteForeground.snotra.spec.ts) (« tells the parent the files stay as the failure left them » ; « says nothing for a success, nor for an agent the setting does not list »). Joué au banc local par l'interface le 27/12 (arrêt par le bouton : fichier gardé, note reçue, Snotra le dit)

#### Scénario : le fork ne garde rien des appels qui ne le concernent pas

- Étant donné un run suivi
- Quand passent les appels d'un autre agent, d'un autre outil, ou un appel resté sans fin
- Alors l'écrivain ne suit ni les premiers ni les seconds, et oublie le dernier après le délai d'inactivité (35 min)

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« follows no call of an agent it was not given, nor of another tool » ; « forgets a call left unsettled past the idle time »)

#### Scénario : seul un agent de la liste voit `text` à la place de `content`

- Étant donné le `create_file` d'un agent de `snotra.liveFileWrite`
- Quand son modèle lit son schéma trié par nom
- Alors il lit `overwrite`, `path`, puis `text`, tous obligatoires ; un autre agent garde `content` ; un appel qui envoie `text` passe la vérification des arguments et écrit ce contenu ; le rapport d'un sous-agent coupé par sa limite, la carte d'approbation et l'aperçu de l'appel le relisent

Test : [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« renames content to text for a listed agent only, without touching the shared definition » ; « names the content text, so a schema sorted by name puts overwrite and path before it » ; « gives the real call its content from text, and keeps a content already given » ; « are known to the file tool argument check, text included ») ; [`packages/api/src/snotra/subagentStepLimit.snotra.spec.ts`](packages/api/src/snotra/subagentStepLimit.snotra.spec.ts) (« reads the content of an attached create_file, which names it text ») ; [`packages/chat/src/core/parts/__tests__/approval.snotra.spec.ts`](packages/chat/src/core/parts/__tests__/approval.snotra.spec.ts) (« shows the content as a new file ») ; [`packages/chat/src/components/parts/__tests__/FileAuthoringCall.snotra.spec.tsx`](packages/chat/src/components/parts/__tests__/FileAuthoringCall.snotra.spec.tsx) (« streams the text field like content »)

#### Scénario : lancé en fond par son parent, l'agent montre sa carte d'accord quand ses écritures demandent

Un enfant en fond ne peut pas s'arrêter pour une personne : le SDK refuse alors tout outil qui
demande un accord (« Background approval denied »). Snotra lance Coder léger en fond, comme ses
consignes le disent ; en mode « Demander avant toute modification », rien ne s'écrivait et la
carte ne venait jamais (recette du 27/12). Le fork fait donc partir au premier plan le lancement
en fond (`run_in_background`, `subagent_thread_id`) d'un agent de `snotra.liveFileWrite` dès que
la question des aperçus (machine, politique, crochets, délégation, mode de l'agent), posée pour
`create_file` et pour `edit_file`, dit que l'écriture demanderait ; sinon, il le fait partir en
fond, même si le parent l'a oublié : la règle ne vit qu'ici. Les crochets tournent en parallèle
et le dernier `updatedInput` enregistré gagne ; ce crochet, enregistré après ceux de
`librechat.yaml`, rend donc l'entrée finale de chaque lancement d'un agent de la liste, même
inchangée, si bien qu'un crochet du yaml qui force le fond ne peut pas le défaire (vu au banc du
27/12). Le parent reçoit le compte
rendu de l'enfant à la place d'un `background_task_id`, avec une note qui le dit. Limites :

- un mode resserré après le lancement ne ramène pas au premier plan l'enfant déjà parti en fond ;
- au premier plan, la session ne se reprend pas : le crochet retire `subagent_thread_id`, que seul
  un lancement en fond peut porter, et l'enfant repart d'une session vierge. La note le dit au
  parent, et ses consignes lui font redonner le chemin du fichier et son état ;
- la question est posée sur un chemin sonde (`snotra-foreground-probe`), pas sur le vrai fichier,
  que l'appel ne connaît pas encore. Une politique de la machine qui juge par chemin peut donc
  répondre autrement pour le vrai fichier. Le refus reste sûr : si la sonde passe et que le vrai
  fichier demande, l'enfant en fond est refusé par le SDK et rien ne s'écrit sans accord, mais la
  carte ne vient pas. ;
- un run sans rédacteur d'aperçus (filtre de contenu de fichiers actif, ou aucune machine
  autorisée à `write_file`) ne laisse pas d'accord à lire : le crochet envoie alors l'agent au
  premier plan, même en « Accès complet ». C'est le côté sûr, et ces runs n'ont pas d'aperçus.

- Étant donné un parent qui lance en fond un agent de `snotra.liveFileWrite` dont un outil demande un accord, dans un run qui peut montrer des cartes
- Quand l'enfant appelle cet outil
- Alors la carte d'accord de l'enfant s'ouvre pour la personne, et rien ne s'exécute avant sa réponse ; un agent hors de la liste reste en fond, sans carte, comme l'amont ; un lancement dont les écritures passent sans demander part en fond, même si le parent ne l'a pas demandé ; un crochet du yaml qui force le fond ne fait pas partir en fond un lancement dont les écritures demandent

Test : [`packages/api/src/snotra/liveFileWriteForeground.run.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteForeground.run.snotra.spec.ts) (« shows the child’s approval card to the person, and runs nothing before the answer » ; « keeps upstream behaviour for an agent the setting does not list: no card in the background ») ; [`packages/api/src/snotra/liveFileWriteForeground.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteForeground.snotra.spec.ts) (« runs a background launch of a listed agent in the foreground when its writes would ask » ; « drops the thread continuation, which only a background launch may carry » ; « leaves the launch in the background when the agent may write without asking » ; « runs a foreground launch of a listed agent in the background when its writes do not ask » ; « goes to the foreground when the run left no approval, or when reading it fails » ; « states the final input of a foreground launch that would ask, so no other hook can send it to the background » ; « wins over a hook registered before it that forces the background (librechat.yaml hooks are) » ; « tells the parent the session starts fresh when it drops the thread continuation ») ; et dans un vrai run : « wins in a real run over a registered approval hook that forces the background ». Joué au banc local par l'interface le 27/12 (carte, approbation, fichier écrit) ; non vérifié en prod.

#### Scénario : sans réglage, rien ne change

- Étant donné un yaml sans `snotra.liveFileWrite`, un agent hors de la liste, un tour sans `write_file`, ou un filtre de contenu de fichiers actif
- Quand un agent écrit un fichier
- Alors aucun aperçu n'est écrit et son `create_file` garde `content` ; une liste d'agents vide ou mal écrite est refusée au chargement

Test : [`packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts`](packages/api/src/snotra/liveFileWriteTarget.snotra.spec.ts) (« registers nothing without the setting or without write_file » ; « registers nothing when a content filter must read files first » ; « writes nothing for an agent without an attached machine allowed to write_file ») ; [`packages/api/src/snotra/liveFileWrite.snotra.spec.ts`](packages/api/src/snotra/liveFileWrite.snotra.spec.ts) (« renames content to text for a listed agent only, without touching the shared definition ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« keeps the agents it is given » ; « refuses an empty list or an empty id, which would stream for nobody by mistake »)

### Fonctionnalité : une tâche arrêtée par le bouton prévient son parent

Slug : user-cancel-wakeup

L'amont ne réveille pas le parent d'une tâche de fond annulée : un parent qui l'a annulée par son
propre outil a déjà la réponse. Mais une tâche arrêtée par le bouton « Arrêter la tâche » l'est
dans le dos du parent, qui continuait d'annoncer « C'est en cours… je te confirme » (recette du
27/12). La route du bouton marque la tâche avant que le magasin l'annule, et retire la marque
quand rien n'a été annulé (tâche déjà finie, ou annulée par le parent) ; le réveil d'une tâche
annulée et marquée part, avec le résultat annulé, comme celui d'une tâche finie. Le réveil lit la
marque sans l'effacer : une exécution rejouée avec la même réclamation (`claimSubagentTaskResult`
se ré-acquiert avec le même `claimId`) la retrouve et réveille encore le parent. Rien ici
n'apprend que le réveil a été livré : la marque s'efface à la fin de son délai, une heure. Elle
vit dans le processus : un redémarrage entre l'arrêt et le réveil la perd, et le parent se tait
alors, comme chez l'amont.

#### Scénario : le parent apprend l'arrêt fait par la personne

- Étant donné une tâche de fond d'un parent
- Quand la personne l'arrête avec le bouton
- Alors le parent est réveillé avec le résultat de la tâche, au statut annulé, et encore si l'exécution du réveil est rejouée ; une tâche que le parent a annulée lui-même ne le réveille pas, comme chez l'amont ; un message envoyé à la tâche, ou un arrêt d'une tâche déjà finie, ne marque rien

Test : [`packages/api/src/snotra/userCancelledSubagentTask.snotra.spec.ts`](packages/api/src/snotra/userCancelledSubagentTask.snotra.spec.ts) (« wakes the parent with the cancelled result once the person stopped the task » ; « keeps upstream silence for a task the parent cancelled itself » ; « wakes the parent again when the wake-up is replayed with the same claim » ; « forgets a stop older than its bound, and keeps stops apart by person » ; « marks a cancel, so the wake-up that the cancel starts finds the mark » ; « marks nothing for a message to the task » ; « marks nothing when the task had already finished, or its parent had cancelled it »). Joué au banc local par l'interface le 27/12 ; non vérifié en prod.

### Fonctionnalité : le modèle sait qu'un fichier est joint, même s'il ne le lit que par outil

Slug : attached-files-note

Nouveau à cette montée. La note vit dans `createHistoryPrompt` (`packages/api/src/agents/historyPrompt.ts`), qui assemble
le prompt et la copie lue par l'agent de mémoire sur la nouvelle base.

#### Scénario : un CSV joint est nommé dans le message de la personne

- Étant donné un déploiement où un CSV ne part au modèle que par outil (`defaultLLMDeliveryPath: none`)
- Quand la personne envoie un message avec ce fichier
- Alors le message lu par le modèle se termine par « Attached files: "ventes.csv" (file_id: …) », le nom entre guillemets, sur une ligne, borné à `ATTACHED_FILE_NAME_MAX_LENGTH` caractères ; le message affiché garde le texte tapé, et la copie lue par l'agent de mémoire porte la même note

Test : [`api/server/controllers/agents/__tests__/client.attachedFilesNote.spec.js`](api/server/controllers/agents/__tests__/client.attachedFilesNote.spec.js) (« names the file of the current turn in the user message sent to the model » ; « writes the same note in the memory copy, which leaves out the file context » ; « leaves a user message without files as typed ») ; [`packages/api/src/agents/attachedFilesNote.spec.ts`](packages/api/src/agents/attachedFilesNote.spec.ts) (« names each attached file and its id after the text of a user turn » ; « quotes a file name, so a crafted name cannot pass for the note or for the id » ; « cuts a file name longer than the cap ») ; [`e2e/specs/mock/scenarios/attached-files-note.spec.ts`](e2e/specs/mock/scenarios/attached-files-note.spec.ts) (« the model is told a file is attached, on its turn and in the history »). Relevé en prod le 27/12 : les requêtes de Snotra des passes CSV ne portaient aucune trace du fichier ; Snotra a répondu une fois sur trois « Je ne vois aucun fichier joint ».

#### Scénario : la note reste la même une fois le message dans l'historique

- Étant donné le message de la personne avec ses fichiers, au tour suivant
- Quand le modèle relit la conversation
- Alors chaque message porte la note de ses propres fichiers, dans leur ordre, octet pour octet : elle ne lit que le nom et l'identifiant du fichier, que le message enregistré garde, et le cache de prompt du boîtier reprend le préfixe

Test : [`api/server/controllers/agents/__tests__/client.attachedFilesNote.spec.js`](api/server/controllers/agents/__tests__/client.attachedFilesNote.spec.js) (« sends the same user message once it is history » ; « names each turn its own files, in order, from the history and from the current turn ») ; [`packages/api/src/agents/attachedFilesNote.spec.ts`](packages/api/src/agents/attachedFilesNote.spec.ts) (« writes the same note from the stored message, which keeps only the name and the id ») ; [`e2e/specs/mock/scenarios/attached-files-note.spec.ts`](e2e/specs/mock/scenarios/attached-files-note.spec.ts) (« the model is told a file is attached, on its turn and in the history »)

### Fonctionnalité : un serveur `on_use` ne tente aucune connexion pour une personne sans jeton

Slug : mcp-oauth-on-use-without-token

Nouveau à cette montée.

#### Scénario : une personne jamais connectée ne relance pas une connexion à chaque tour

- Étant donné un serveur `on_use` (canvas-drop) et une personne qui n'en a aucun jeton, ni d'accès ni de rafraîchissement
- Quand un tour démarre, y compris après la fin d'une invitation précédente (expirée ou refusée)
- Alors LibreChat ne tente aucune connexion au début d'un tour : ni flux OAuth de 10 min, ni « OAuth handling failed » au journal, ni « Flow timed out » dix minutes plus tard ; l'agent reçoit le catalogue déclaré, ou l'outil de connexion, et la connexion se demande au premier appel d'un outil du serveur. Une personne qui a un jeton, même expiré, passe par la connexion comme avant ; si la lecture des jetons échoue, aussi, avec un avertissement au journal. Limite connue : un serveur `on_use` déclaré `requiresOAuth` mais authentifié autrement que par un jeton MCP stocké (OpenID, OBO) serait reporté lui aussi

Test : [`api/server/services/__tests__/ToolService.snotra.spec.js`](api/server/services/__tests__/ToolService.snotra.spec.js) (« does not connect at turn start for a user who never signed in: %s » ; « does not connect at turn start after an earlier invitation expired » ; « connects as before for a user whose stored token no longer works ») ; [`packages/api/src/mcp/oauth/stored.spec.ts`](packages/api/src/mcp/oauth/stored.spec.ts) (« settles with the declared catalog when no token is stored » ; « falls back to connecting, with a warning, when the token lookup fails ») ; [`e2e/specs/mock/scenarios/mcp-oauth-on-use-without-token.spec.ts`](e2e/specs/mock/scenarios/mcp-oauth-on-use-without-token.spec.ts) (« opens no sign-in flow at the start of a turn, turn after turn » ; « opens no sign-in flow at the start of a turn after an earlier invitation ended »). Relevé en prod le 27/12 (compte SnotraTest) : flux lancé à 12:06:11Z, « Flow timed out » à 12:16:13Z, nouveau flux et nouvel « OAuth handling failed » au tour suivant, à 12:19:25Z.

#### Scénario : la liste des outils ne tente pas la connexion pour une personne jamais connectée

- Étant donné un serveur `on_use` (canvas-drop) et une personne qui n'en a aucun jeton, ni d'accès ni de rafraîchissement
- Quand l'interface demande la liste des outils (`GET /api/mcp/tools`, à l'ouverture du constructeur d'agent ou du menu des outils)
- Alors le serveur y figure comme à connecter (`authenticated: false`, `reauth_required`), comme avant, mais LibreChat ne le contacte pas et n'écrit plus « OAuth handling failed » au journal. Une personne qui a un jeton, même expiré, passe par la découverte comme avant ; si la lecture des jetons échoue aussi, avec un avertissement au journal. Les serveurs au réglage par défaut et les serveurs OBO gardent la découverte

Test : [`api/server/services/Tools/mcp.snotra.spec.js`](api/server/services/Tools/mcp.snotra.spec.js) (« answers sign-in required without connecting » ; « discovers as before for a user who holds a stored token ») ; [`packages/api/src/mcp/oauth/stored.spec.ts`](packages/api/src/mcp/oauth/stored.spec.ts) (« answers sign-in required, without connecting, for an on_use server and no stored token » ; « leaves discovery to the caller, with a warning, when the token lookup fails ») ; [`e2e/specs/mock/scenarios/mcp-oauth-on-use-without-token.spec.ts`](e2e/specs/mock/scenarios/mcp-oauth-on-use-without-token.spec.ts) (« lists the server as needing sign-in without trying to connect », qui compte les requêtes reçues par le faux serveur). Relevé en prod le 27/12 : 2 des 7 « OAuth handling failed » de la recette venaient de `GET /api/mcp/tools`. Le catalogue ne retente qu'au bout de 30 min (`reauthRetryMs`), ou après un changement d'identifiants.

#### Scénario : un serveur au réglage par défaut garde la demande en début de tour

- Étant donné un serveur sans `oauthPrompt` (donc `on_start`) et une personne qui n'en a jamais eu de jeton
- Quand le tour démarre
- Alors la connexion est demandée au début du tour, comme dans l'origine

Test : [`api/server/services/__tests__/ToolService.snotra.spec.js`](api/server/services/__tests__/ToolService.snotra.spec.js) (« still asks at turn start, for a user who never signed in, when the server keeps the default prompt »)

### Fonctionnalité : les gestes d'un Acteur partent sur le PC pendant que le modèle les écrit

Slug : live-gestures

Le pilotage du PC passe par le serveur MCP `computer` (relais `computer-relay`, frontal du PC). Le
frontal offre l'outil `act` : une suite de gestes `{ tool, args }` en un seul appel, chacun rejoué
comme un appel `desktop_*` seul, avec toutes ses gardes. LibreChat n'exécute un outil qu'une fois
ses arguments complets : le premier geste attendait donc la fin de l'écriture de toute la suite.
Pour les agents nommés par `snotra.liveGestures.agentIds` du yaml (l'Acteur de Snotra), le fork lit
les morceaux d'arguments de leur appel `act` que le SDK fait déjà suivre pour un enfant (au premier
plan par `ON_SUBAGENT_UPDATE`, en fond par le `reportProgress` du magasin des fils, comme
`live-file-write`), et chaque fois qu'un morceau contient une accolade fermante, envoie le texte
reçu jusque-là à l'outil `act_stream` du même serveur, sous une clé par appel. Le fork ne lit pas
le JSON : le frontal est le seul lecteur d'une suite ; il joue chaque geste refermé, un à la fois,
dans l'ordre. L'envoi part vers l'adresse et avec les en-têtes que le serveur nommé par
`snotra.liveGestures.mcpServer` a pour la personne du run (secret de l'appelant, identifiant
LibreChat), et chaque envoi est borné par `requestTimeoutMs`.

Un seul envoi à la fois par appel ; le texte le plus récent remplace celui qui attendait. Le vrai
appel `act` reste l'autorité : le frontal reprend le flux dont les gestes vus sont le début de sa
liste, et ne rejoue jamais un geste. Un appel coupé avant sa réponse (son enfant arrêté ou en échec,
Stop compris, ou son pas fermé par le SDK) envoie `abort` après ce qui était parti : aucun geste ne
part ensuite, le geste en cours finit. L'`abort` part même si l'appel a déjà répondu : une fin en
erreur (celle que donne le Stop) compte aussi comme une réponse, et le frontal ignore un `abort`
venu après la réponse. Un appel déjà répondu n'envoie plus aucun texte, pas même celui qui attendait
la fin d'un envoi. Un envoi échoue sur une erreur de transport, un statut hors 2xx,
une erreur JSON-RPC ou un résultat marqué `isError`, même sous HTTP 200. Un texte en échec est
journalisé et le vrai appel joue alors la suite lui-même ; un `abort` en échec est renvoyé, au plus
`LIVE_GESTURES_ABORT_ATTEMPTS_MAX` fois, après une attente qui grandit à chaque essai
(`LIVE_GESTURES_ABORT_RETRY_DELAY_MS` fois le nombre d'essais), puis journalisé en erreur. Rien ne fait échouer le run.

Pourquoi un patch : aucun point d'extension ne voit les morceaux d'arguments d'un appel d'outil
avant son exécution (un serveur MCP reçoit l'appel complet, un crochet aussi).

#### Scénario : les gestes partent pendant l'écriture, sous une seule clé

- Étant donné un agent de `snotra.liveGestures`, qui écrit un appel `act_mcp_computer`
- Quand un morceau de ses arguments contient une accolade fermante
- Alors le fork envoie à `act_stream` le texte reçu jusque-là, toujours sous la même clé pour cet appel, et le dernier envoi porte les arguments entiers ; un morceau sans accolade fermante n'envoie rien

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« sends the arguments read so far each time a piece closes something, under one key per call » ; « a piece without a closing brace sends nothing ») ; jeu de bout en bout sur la pile locale du pilote du PC : non vérifié par ce fichier, voir la recette de prod

#### Scénario : un envoi à la fois, le plus récent gagne

- Étant donné un envoi encore en vol pour un appel
- Quand plusieurs morceaux arrivent
- Alors un seul envoi suit, avec le texte le plus récent ; si l'appel a répondu entre-temps, aucun

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« one send in flight per call, and the newest text replaces any that waited » ; « a text that waited is never sent once its call is answered (review 27/12, B1) »)

#### Scénario : seuls l'outil act et les agents nommés coulent

- Étant donné un autre outil du même serveur, ou l'appel `act` d'un agent absent de la liste
- Quand ses arguments arrivent
- Alors rien n'est envoyé

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« ignores another tool and another agent »)

#### Scénario : un Acteur coupé arrête sa suite

- Étant donné un appel `act` dont des gestes sont déjà partis
- Quand son enfant s'arrête ou échoue, ou que le SDK ferme son pas, avant la réponse de l'appel
- Alors le fork envoie `abort` sous la clé de l'appel, après ce qui était parti, même si l'appel a déjà fini (en erreur ou non) : le frontal ignore un `abort` venu après la réponse

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« a child that stops or fails before its call is answered aborts the call, after what was sent » ; « a call that ended in error, then its child stopping, still sends abort (review 27/12, I4 gap) » ; « a call already answered still sends abort when its child stops: the PC ignores a late abort » ; « a step the SDK closes before its call is answered aborts the call »)

#### Scénario : l'Acteur en fond arrêté depuis le panneau arrête sa suite sur le PC

- Étant donné un Acteur lancé en fond, dont l'appel `act` a déjà envoyé des gestes
- Quand le panneau annule son fil (route `control` avec `cancel`, celle du bouton « Arrêter »)
- Alors l'enfant détaché, dont le signal tombe, rend la phase `error` par le `reportProgress` du magasin des fils, et le fork envoie `abort` sous la clé de l'appel

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« a background Actor cancelled from the panel aborts its call on the PC (review 27/12, I4) ») ; la phase `error` d'un enfant annulé est celle du SDK (`SubagentExecutor`, branche d'erreur : `closeChildRunSteps` puis `emitSubagentUpdate` phase `error`), lue dans le code et non rejouée par ce fichier

#### Scénario : un envoi en échec ne casse pas le run, un abort perdu se renvoie

- Étant donné un relais injoignable, ou qui répond une erreur JSON-RPC ou un résultat `isError` sous HTTP 200
- Quand le fork envoie
- Alors l'échec est une erreur, jamais un succès : un texte est journalisé, un `abort` est renvoyé au plus `LIVE_GESTURES_ABORT_ATTEMPTS_MAX` fois, après une attente qui grandit, puis journalisé en erreur ; le run continue

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« a failed send is logged and never throws into the run » ; « a lost abort is tried again a bounded number of times, then reported as an error (review 27/12, I3) » ; « the sends of a lost abort are spaced by a growing delay (review 27/12, m2) » ; « an abort that succeeds on a later attempt stops there » ; « a JSON-RPC error under HTTP 200 is an error, never a success: the abort is tried again (review 27/12, I3) » ; « a tool result marked isError, in a JSON or an event-stream body, is an error too » ; « an answered abort, in an event-stream body, is sent once »)

#### Scénario : l'envoi suit le serveur du yaml, au nom de la personne

- Étant donné `snotra.liveGestures` qui nomme le serveur `computer` du yaml
- Quand un run de cette personne démarre et que son Acteur écrit
- Alors l'envoi part vers l'adresse de ce serveur, avec ses en-têtes résolus pour la personne (secret de l'appelant, `{{LIBRECHAT_USER_ID}}`) ; sans réglage, sans ce serveur ou sans personne, rien n'est enregistré ni envoyé

Test : [`packages/api/src/snotra/liveGestures.snotra.spec.ts`](packages/api/src/snotra/liveGestures.snotra.spec.ts) (« sends act_stream to the MCP server of the yaml, with its headers resolved for the person » ; « registers nothing without config, without the named server, or without a person ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« keeps the Actor agents, the MCP server and the request timeout » ; « refuses no agent, no server, a timeout that is not a positive integer, or an unknown key »)

### Fonctionnalité : un agent reçoit seulement les outils du PC cochés pour lui

Slug : computer-tool-boxes

Dans l'amont, cocher `execute_code` donne d'un bloc tous les outils du PC : lire, créer et
modifier un fichier, lister, chercher, lancer une commande (`bash_tool`), appeler des outils depuis
une commande ou du code, créer et retirer un arbre de travail. Le fork les présente comme le
constructeur présente les outils d'un serveur MCP : une case par outil, dans le dialogue de
l'outil d'exécution de code (décision du 27/12, sur le modèle du serveur MCP officiel
`filesystem`). Toutes les cases partent cochées : un agent qui coche seulement `execute_code`
reçoit ce qu'il recevait. Une case décochée s'enregistre en `tool_options.<outil>.enabled =
false`, comme les autres options par outil. Seule une valeur absente ou `true` garde l'outil :
`tool_options` est stocké sans type (mongoose `Mixed`), et une valeur laissée par une édition à la
main (`"false"`, `null`) retire l'outil plutôt que de le rendre. L'outil n'est alors ni proposé au modèle, ni exécuté
par le serveur si le modèle l'appelle quand même : le refus part avant tout chargement, pour
l'agent qui fait l'appel, sous-agent compris. Les opérations de la machine ne changent pas : le
mode d'accès (« Accès complet » compris) lit toujours la même machine, et ne rend pas un outil
retiré. La liste vit dans `packages/data-provider/src/snotra/computerTools.ts`, le retrait et le
refus dans `packages/api/src/snotra/computerTools.ts`, les cases dans
`client/src/snotra/ComputerTools.tsx`.

#### Scénario : un agent restreint ne voit pas l'outil de commande

- Étant donné un agent rattaché au PC dont seules les cases lire, créer et modifier restent cochées
- Quand son tour démarre
- Alors son modèle reçoit `read_file`, `create_file` et `edit_file`, et rien d'autre du PC : ni `bash_tool`, ni la liste, ni la recherche, y compris quand le catalogue de skills réenregistre ses outils

Test : [`packages/api/src/snotra/computerTools.snotra.spec.ts`](packages/api/src/snotra/computerTools.snotra.spec.ts) (« offers neither the command tool nor the unchecked tools to a restricted agent » ; « does not get an unchecked tool back from the skill catalog »)

#### Scénario : un agent qui coche seulement `execute_code` garde tout

- Étant donné un agent rattaché au PC sans case décochée (Ordinateur, l'Acteur, Coder)
- Quand son tour démarre
- Alors son modèle reçoit tous les outils du PC, comme avant

Test : [`packages/api/src/snotra/computerTools.snotra.spec.ts`](packages/api/src/snotra/computerTools.snotra.spec.ts) (« keeps every tool of the PC for an agent that only checks execute_code ») ; [`packages/data-provider/src/snotra/computerTools.snotra.spec.ts`](packages/data-provider/src/snotra/computerTools.snotra.spec.ts) (« keeps every tool when nothing is unchecked, as `execute_code` alone did »)

#### Scénario : un appel à un outil retiré est refusé par le serveur

- Étant donné un agent dont la case `bash_tool` est décochée
- Quand son modèle appelle `bash_tool` quand même
- Alors le serveur répond une erreur qui nomme l'outil, sans rien charger ni exécuter, sur la voie du chat comme sur les voies compatible OpenAI et Responses ; sous un parent qui a tous les outils, le refus vise le sous-agent seul ; une valeur stockée autre que `true` retire l'outil

Test : [`packages/api/src/snotra/computerTools.snotra.spec.ts`](packages/api/src/snotra/computerTools.snotra.spec.ts) (« is refused on the server, even though the model was never offered it » ; « leaves a kept tool to run as before ») ; [`packages/api/src/agents/chat/tools.snotra.spec.ts`](packages/api/src/agents/chat/tools.snotra.spec.ts) (« refuses the command to the restricted subagent and lets the parent run it ») ; [`packages/api/src/agents/remote/run.snotra.spec.ts`](packages/api/src/agents/remote/run.snotra.spec.ts) (« is refused to the restricted subagent and left to its parent » ; « refuses an invented %s call without loading anything ») ; [`packages/data-provider/src/snotra/computerTools.snotra.spec.ts`](packages/data-provider/src/snotra/computerTools.snotra.spec.ts) (« withdraws a tool whose stored value is %p, which only a hand edit can leave »)

#### Scénario : l'« Accès complet » marche avec Coder léger en sous-agent

- Étant donné une conversation d'Ordinateur en « Accès complet », avec Coder léger restreint en sous-agent
- Quand Coder léger écrit un fichier, puis appelle `bash_tool`
- Alors le mode est accepté et l'écriture passe sans carte ; la commande reste refusée ; la machine garde ses opérations

Test : [`packages/api/src/snotra/computerTools.snotra.spec.ts`](packages/api/src/snotra/computerTools.snotra.spec.ts) (« still accepts full access, and lets the subagent write without asking » ; « does not give the subagent back a command full access would allow » ; « leaves the machine's operations alone, so the access mode reads the same machine ») ; non joué en navigateur ni sur le PC

#### Scénario : le constructeur d'agents montre une case par outil du PC

- Étant donné le dialogue de l'outil d'exécution de code d'un agent
- Quand la personne décoche « Lancer une commande », puis recoche une case
- Alors seule l'option `enabled: false` de `bash_tool` s'ajoute, les autres options de l'outil restent ; une case recochée ne laisse aucune trace ; la case décochée survit à l'enregistrement

Test : [`client/src/snotra/ComputerTools.spec.tsx`](client/src/snotra/ComputerTools.spec.tsx) (« checks every tool of an agent that only has execute_code » ; « unchecking the command tool withdraws it and only it » ; « checking a withdrawn tool again gives it back and leaves no trace ») ; [`packages/api/src/snotra/computerTools.snotra.spec.ts`](packages/api/src/snotra/computerTools.snotra.spec.ts) (« survives the validation of the saved tool options ») ; non joué en navigateur

### Fonctionnalité : un refus du serveur MCP d'une App reste une erreur client

Slug : mcp-app-server-refusal-client-error

Les routes de proxy des MCP Apps (lecture de ressource, liste, appel d'outil) ne rangeaient en erreur client que le refus de LibreChat lui-même (`InvalidRequest`, -32600). Un refus du serveur MCP tombait en 500 « Failed to read resource » et en ligne `error` au journal. Recette de prod du 27/12 : le panneau d'une page canvas-drop dépubliée relit son lien d'entrée, canvas-drop répond `InvalidParams` (-32602) `NOT_PUBLISHED`, LibreChat rendait 500. Un refus `InvalidParams` (la réponse du SDK TypeScript à une ressource inconnue) rend maintenant 400, et le code de la spec MCP pour une ressource introuvable (-32002) rend 404, avec le message du serveur et sans ligne `error`. Une panne du serveur (`InternalError`, toute autre erreur) reste un 500 au message générique, journalisé. Défaut à l'amont ; correctif gardé chez nous (aucune PR à l'amont, décision du 23/12). Le code vit dans [`packages/api/src/snotra/mcpUpstreamRefusal.ts`](packages/api/src/snotra/mcpUpstreamRefusal.ts), appelé par `packages/api/src/mcp/apps.ts`.

Ne change pas : le client remplace toujours une réponse en échec par « MCP App request failed (400) » sans en transmettre le message ; l'App canvas-drop affiche donc ce texte, et non « page non publiée ».

#### Scénario : une page dépubliée se lit en erreur client

- Étant donné une App dont le serveur MCP refuse la lecture d'une ressource par `InvalidParams`
- Quand l'App lit la ressource par LibreChat
- Alors elle reçoit un 400 qui porte le message du serveur, et le journal n'a pas de ligne `error`

Test : [`packages/api/src/mcp/apps/controller.snotra.spec.ts`](packages/api/src/mcp/apps/controller.snotra.spec.ts) (« answers a page that is no longer published with a client error that says why ») ; prod : non vérifié, rejouer le parcours R10 du carnet de recette (publier, ouvrir le panneau, dépublier, rouvrir) et lire le statut de la lecture de ressource

#### Scénario : une ressource introuvable se lit en 404

- Étant donné un serveur MCP qui répond à une lecture par le code -32002 de la spec
- Quand l'App lit la ressource par LibreChat
- Alors elle reçoit un 404 qui porte le message du serveur, sans ligne `error`

Test : [`packages/api/src/mcp/apps/controller.snotra.spec.ts`](packages/api/src/mcp/apps/controller.snotra.spec.ts) (« answers a resource the server does not have with a 404 »)

#### Scénario : une panne du serveur reste cachée

- Étant donné un serveur MCP qui répond par `InternalError`
- Quand l'App lit la ressource par LibreChat
- Alors elle reçoit un 500 au message générique, et la panne est journalisée

Test : [`packages/api/src/mcp/apps/controller.snotra.spec.ts`](packages/api/src/mcp/apps/controller.snotra.spec.ts) (« still hides a server fault behind the fallback message, and logs it »)

### Fonctionnalité : aucun script de CDN ne s'ajoute au bac à sable des MCP Apps

Slug : mcp-app-sandbox-no-transform

Cloudflare injecte sa détection JavaScript (`main.js` du dossier `jsd` de sa plateforme de défis) dans toute page HTML du domaine. Dans le bac à sable, servi avec `connect-src 'none'`, ce script tente une connexion et le navigateur lève une violation de CSP à chaque ouverture d'une App (recette de prod du 27/12, bac dédié de canvas-drop ; mesuré le même jour sur le bac partagé aussi : le HTML reçu porte le script, avec l'identifiant `CF-RAY` de la réponse). Le bac répond maintenant avec `Cache-Control: no-transform`, que la documentation de Cloudflare donne pour « ne pas injecter » ce script. La CSP du bac ne change pas : aucune origine n'est ouverte.

#### Scénario : le bac interdit toute transformation de sa page

- Étant donné le bac à sable d'une MCP App
- Quand un navigateur le charge à travers un proxy qui réécrit les pages
- Alors la réponse porte `no-transform` en plus de `no-store`, et le proxy n'y ajoute rien

Test : [`packages/api/src/mcp/__tests__/sandbox.snotra.spec.ts`](packages/api/src/mcp/__tests__/sandbox.snotra.spec.ts) (« forbids any transformation, so no script is injected under its strict policy ») ; prod : non vérifié, après la mise en service télécharger le bac dédié de canvas-drop et compter les occurrences de « cdn-cgi » dans le HTML reçu (attendu : zéro), puis rouvrir un panneau canvas-drop sans violation de CSP

### Fonctionnalité : un tour se retrouve dans les traces par son `correlationId` et son `conversationId`

Slug : turn-correlation

Traçage OpenTelemetry de bout en bout, tranche T1.1 (pilote PC → LibreChat → boîtier). Le SDK de l'amont reste tel quel et s'allume par les variables `OTEL_*`. Le fork ajoute deux identifiants à chaque span et à chaque ligne de journal winston d'un tour : le `correlationId` que le client envoie dans l'en-tête `baggage`, et le `conversationId` que LibreChat fabrique, même au premier message. Le baggage de la génération détachée, que l'instrumentation undici transmet au modèle, ne garde que ces deux clés. Toute autre entrée envoyée par le client s'arrête là, et une valeur qui n'a pas la forme d'un identifiant n'est recopiée nulle part. Code : [`packages/api/src/snotra/turnCorrelation.ts`](packages/api/src/snotra/turnCorrelation.ts), branché par une ligne dans `packages/api/src/telemetry/sdk.ts` et une ligne autour du lancement de la génération dans `api/server/controllers/agents/request.js`.

#### Scénario : le puits ramène un tour par l'un ou l'autre identifiant

- Étant donné le traçage allumé, et un client qui envoie `traceparent`, `baggage: correlationId=<uuid>` et `x-request-id` avec son message
- Quand LibreChat répond au POST, puis appelle le modèle et écrit son journal dans la génération détachée
- Alors chaque span de la trace porte le `correlationId`, la requête et l'appel au modèle portent aussi le `conversationId` fait par LibreChat, et la ligne de journal de la génération porte les deux identifiants, le `request_id` du client et le `trace_id` de la trace

Test : [`packages/api/src/snotra/turnCorrelation.snotra.spec.ts`](packages/api/src/snotra/turnCorrelation.snotra.spec.ts) (« finds the whole turn by its correlation id and by its conversation id » ; « keeps the request id on the log lines of the detached generation ») ; prod : non vérifié, après la mise en service et la pose des variables `OTEL_*` sur `librechat-server`, faire un tour du pilote et chercher son `correlationId` puis son `conversationId` dans les flux des traces et des journaux du puits

#### Scénario : le modèle reçoit la trace et les deux identifiants, rien d'autre

- Étant donné un client qui envoie dans son `baggage` une entrée en plus du `correlationId`
- Quand la génération détachée appelle le modèle
- Alors l'appel porte un `traceparent` de la même trace, et un `baggage` réduit à `correlationId` et `conversationId`

Test : [`packages/api/src/snotra/turnCorrelation.snotra.spec.ts`](packages/api/src/snotra/turnCorrelation.snotra.spec.ts) (« carries the client trace to the model call of the detached generation » ; « sends the model only the correlation id and the conversation id LibreChat made ») ; prod : non vérifié, le relais llama du boîtier ne lit pas encore ces en-têtes (tranche T1.2)

#### Scénario : une valeur forgée ne devient pas un attribut

- Étant donné un client qui met dans `correlationId` une valeur qui n'a pas la forme d'un identifiant (une espace, un jeton)
- Quand le tour s'exécute
- Alors aucun span ni aucune ligne n'en porte un `correlationId`, le modèle ne la reçoit pas, et le `conversationId` part quand même

Test : [`packages/api/src/snotra/turnCorrelation.snotra.spec.ts`](packages/api/src/snotra/turnCorrelation.snotra.spec.ts) (« copies no baggage value that is not an identifier »)

#### Scénario : la génération détachée part avec le `conversationId` du tour

- Étant donné un premier message, dont la conversation n'a pas encore d'identifiant (`new`)
- Quand le contrôleur de chat lance la génération détachée
- Alors la génération s'exécute avec, dans son baggage, l'identifiant que LibreChat vient de créer

Test : [`api/server/controllers/agents/__tests__/request.goal.spec.js`](api/server/controllers/agents/__tests__/request.goal.spec.js) (« runs the generation with the conversation id it made in its trace baggage »)

### Fonctionnalité : le bruit attendu du transport MCP ne marque pas d'erreur

Slug : mcp-transport-status

L'instrumentation undici de l'amont marque ERROR tout appel sortant qui reçoit un 4xx ou qui échoue. Elle ne connaît pas MCP Streamable HTTP : un serveur peut y répondre 405 au GET qui ouvrirait un flux SSE, et le client ferme son flux ouvert en fin de tour. Le 30/12, ces deux cas faisaient l'essentiel des spans en erreur de LibreChat au puits (136 traces de flux abandonnés et environ 120 de 405 sur 24 h) et cachaient les vraies pannes (`read ECONNRESET` vers un serveur qui redémarrait en boucle). Les conventions d'OTel laissent le statut vide pour une annulation voulue. Le fork marque (`snotra.http.event_stream_or_mcp`) une requête dont les en-têtes nomment MCP (`mcp-protocol-version`, `mcp-session-id`) ou un flux d'événements (`accept: text/event-stream`) : le transport SSE historique ouvre son flux avant de connaître la version du protocole, et `accept` est alors son seul signe. Tout flux d'événements est donc marqué, MCP ou non ; son abandon voulu n'est pas une erreur non plus. Sur ce span seulement, le fork n'enregistre ni l'ERROR d'un 405 au GET ni celle d'un abandon (`AbortError`), ni l'exception de cet abandon. Une connexion coupée, un délai dépassé (`TimeoutError`), un 5xx, tout autre 4xx, un 405 à un POST et un abandon hors flux restent en erreur. Une requête MCP restée sans réponse ne se voit pas sur le span HTTP (le flux reste ouvert jusqu'à la fermeture du transport) : elle se lit sur le span de l'appel d'outil. Code : [`packages/api/src/snotra/mcpTransportStatus.ts`](packages/api/src/snotra/mcpTransportStatus.ts), branché par la ligne de `turn-correlation` dans `packages/api/src/telemetry/sdk.ts` (plus un import), marquées `Fork (snotra) mcp-transport-status`.

#### Scénario : le 405 permis et le flux fermé par le client restent sans statut

- Étant donné le traçage allumé et un serveur MCP qui répond 405 au GET, ou un flux SSE ouvert
- Quand LibreChat ouvre ce GET, ou ferme son flux en fin de tour
- Alors le span de l'appel porte son code HTTP et un statut vide, sans événement d'exception pour l'abandon, et le crochet de l'amont s'applique toujours

Test : [`packages/api/src/snotra/mcpTransportStatus.snotra.spec.ts`](packages/api/src/snotra/mcpTransportStatus.snotra.spec.ts) (« leaves unset a GET that an MCP server answers 405, and keeps the upstream hook » ; « leaves unset, without an exception event, an MCP stream the caller aborts ») ; prod : non vérifié, après la mise en service compter au puits sur 24 h les spans `librechat` en erreur d'`http.response.status_code` 405 et ceux au message « This operation was aborted » (attendu : zéro pour les cibles MCP)

#### Scénario : une vraie panne reste une erreur

- Étant donné un 405 hors MCP, une connexion MCP coupée, un 500, un délai dépassé, un abandon hors flux, un 405 à un POST MCP, ou un 404 ou un 401 à un GET MCP
- Quand l'appel se termine
- Alors son span reste en ERROR ; sans export de traces, la configuration du SDK ne change pas, et un SDK construit deux fois n'enveloppe le crochet qu'une fois

Test : [`packages/api/src/snotra/mcpTransportStatus.snotra.spec.ts`](packages/api/src/snotra/mcpTransportStatus.snotra.spec.ts) (« keeps ERROR on a 405 outside MCP » ; « keeps ERROR on an MCP connection reset, a 500 and a timeout » ; « keeps ERROR on an abort outside MCP and an event stream » ; « keeps ERROR on a 405 to an MCP POST, and on a 404 or a 401 to an MCP GET » ; « wraps the upstream hook once, even when the SDK is built twice in a process » ; « leaves a configuration that exports no span as it is »)

### Fonctionnalité : une commande du PC peut durer 30 minutes

Slug : command-timeout-30-minutes

Le protocole des environnements attachés plafonnait une commande à 5 minutes (`CODE_ENVIRONMENT_COMMAND_TIMEOUT_HARD_MAX_MS` de `packages/data-provider/src/config.ts`, et `WORKSPACE_COMMAND_MAX_TIMEOUT_MS` de `packages/api/src/code/workspace.ts`). Une gate complète du dépôt Snotra dure environ 600 s : Coder devait la découper. Les deux plafonds passent à 30 minutes. Le plafond de la requête HTTP synchrone, qui en dérive, passe de 610 000 à 2 110 000 ms. Avec les demandes durables, aucun échange n'attend la fin d'une commande. Le yaml de Snotra pose 30 minutes par commande et 2 minutes au premier plan. Le relais et la machine de Snotra n'annoncent 30 minutes qu'après la mise en service de ce patch : avant, le fork refusait le yaml et le statut du PC.

#### Scénario : la configuration de Snotra est acceptée

- Étant donné un PC attaché dont `configSchema.limits` pose `defaultCommandTimeoutMs: 120000` et `maxCommandTimeoutMs: 1800000`
- Quand LibreChat lit le yaml
- Alors il l'accepte ; une limite au-delà de 30 minutes reste refusée

Test : [`packages/data-provider/src/snotra/commandTimeout.snotra.spec.ts`](packages/data-provider/src/snotra/commandTimeout.snotra.spec.ts) (« accepts Snotra's limits: 2 minutes in the foreground, 30 minutes per command » ; « still refuses a command limit above 30 minutes »)

#### Scénario : un PC qui annonce 30 minutes est prêt

- Étant donné un PC dont le statut annonce `maxCommandTimeoutMs: 1800000`
- Quand LibreChat lit son statut
- Alors le PC est prêt, et non refusé comme avant ; une commande, fond compris, reçoit jusqu'à 30 minutes, et une commande au premier plan sans `timeoutMs` reçoit 2 minutes

Test : [`packages/api/src/snotra/commandTimeout.snotra.spec.ts`](packages/api/src/snotra/commandTimeout.snotra.spec.ts) (« reads the status of a PC that announces 30 minutes per command » ; « gives a command, background included, up to 30 minutes » ; « gives a foreground command without timeoutMs 2 minutes » ; « still caps a PC that announces more than 30 minutes ») ; prod : non vérifié, après la mise en service faire lancer `npm run gate:integration` à Coder en fond et lire son résultat

### Fonctionnalité : une commande au premier plan s'arrête à 15 minutes

Slug : foreground-command-15-minutes

Pendant qu'une commande au premier plan s'exécute, rien ne touche le tour, et le magasin des tours retire un tour en cours après 20 minutes sans activité (`InMemoryJobStore`, `RedisJobStore` et sa durée `running` de 1200 s). Depuis les 30 minutes par commande, une commande au premier plan de plus de 20 minutes ferait retirer son tour. Le premier plan est donc plafonné à 15 minutes (`ATTACHED_FOREGROUND_COMMAND_MAX_TIMEOUT_MS`) : un `timeoutMs` plus grand est ramené à 15 minutes. Un appel en fond renouvelle son propre bail et garde le plafond du déploiement, 30 minutes. Au dépassement, le message dit que le premier plan s'arrête à 15 minutes et qu'il faut passer en fond au-delà ; sous un plafond de 15 minutes ou moins, il reste celui de l'amont. Code : [`packages/api/src/snotra/foregroundCommandTimeout.ts`](packages/api/src/snotra/foregroundCommandTimeout.ts), branché par un import et deux appels dans `packages/api/src/code/command.ts`.

#### Scénario : une commande au premier plan est ramenée à 15 minutes

- Étant donné un PC qui permet 30 minutes par commande
- Quand le modèle lance au premier plan une commande avec `timeoutMs` à 20 minutes
- Alors le PC reçoit 15 minutes

Test : [`packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts`](packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts) (« brings a 20-minute foreground command down to 15 minutes »)

#### Scénario : la même commande en fond garde ses 20 minutes, et 30 par défaut

- Étant donné le même PC
- Quand le modèle lance la commande en fond, avec `timeoutMs` à 20 minutes puis sans `timeoutMs`
- Alors le PC reçoit 20 minutes, puis 30 minutes

Test : [`packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts`](packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts) (« lets the same command run 20 minutes in the background, and 30 by default »)

#### Scénario : le dépassement dit de passer en fond

- Étant donné une commande au premier plan arrêtée à 15 minutes
- Quand LibreChat rend son résultat au modèle
- Alors le message dit que le premier plan s'arrête à 900000 ms et que le fond permet 1800000 ms

Test : [`packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts`](packages/api/src/snotra/foregroundCommandTimeout.snotra.spec.ts) (« says on a timeout that the foreground stops at 15 minutes and the background goes further ») ; prod : non vérifié, après la mise en service lancer au premier plan une commande de plus de 15 minutes sur le PC et lire le message reçu

### Fonctionnalité : la vérification des types a 8 Go de mémoire

Slug : typecheck-heap-8-gb

Sans Bun, `scripts/typecheck.mts` lance `tsc` avec la mémoire par défaut de Node. Le 27/12, le pre-push a cassé : `tsc` de `packages/api` a manqué de mémoire vers 4 Go. Avec 8 Go, il passe, avec un pic mesuré à 6,4 Go. `resolveTypecheck`, que lancent aussi les contrôles statiques, donne maintenant `--max-old-space-size=8192` au processus `tsc`, sauf si `NODE_OPTIONS` fixe déjà une taille, avec des tirets ou des soulignés. `bun check` ne change pas. Code : [`scripts/snotra/typecheckHeap.mts`](scripts/snotra/typecheckHeap.mts), branché par un import et un appel dans `scripts/typecheck.mts`.

#### Scénario : tsc reçoit 8 Go

- Étant donné une machine sans Bun, et `NODE_OPTIONS` sans taille de mémoire
- Quand la vérification des types lance `tsc`
- Alors `tsc` tourne avec 8 Go de tas

Test : [`scripts/snotra/typecheckHeap.test.mts`](scripts/snotra/typecheckHeap.test.mts) (« tsc gets an 8 GB heap when NODE_OPTIONS sets none » ; « the typecheck script starts tsc with the 8 GB heap »)

#### Scénario : une taille posée par NODE_OPTIONS gagne

- Étant donné `NODE_OPTIONS` qui fixe `--max-old-space-size` ou `--max_old_space_size`
- Quand la vérification des types lance `tsc`
- Alors `tsc` garde cette taille, et rien n'est ajouté

Test : [`scripts/snotra/typecheckHeap.test.mts`](scripts/snotra/typecheckHeap.test.mts) (« a heap size set in NODE_OPTIONS wins, in either spelling Node accepts » ; « the typecheck script keeps the heap size NODE_OPTIONS sets »)

### Fonctionnalité : les échecs de l'amont connus sous Windows sont nommés et ignorés en local

Slug : windows-known-failures

Les agents jouent les specs sous Windows ; la prod et la CI du fork tournent sous Linux. Quelques tests de l'amont n'échouent que sous Windows, sans effet en prod. Le fork ne les réécrit pas (coutures d'abord) : il les nomme dans [`scripts/snotra/windowsKnownFailures.mts`](scripts/snotra/windowsKnownFailures.mts), chacun avec sa spec, son nom complet et sa raison, et [`scripts/snotra/jestKnownFailures.mts`](scripts/snotra/jestKnownFailures.mts) lance jest dans un workspace (`node scripts/snotra/jestKnownFailures.mts packages/api <arguments de jest>`) en n'échouant que sur un échec hors liste. Ni le test ni la CI de l'amont ne changent.

La liste est vide depuis le 31/12. Son seul échec, `packages/api/src/agents/hitl/hookLoader.spec.ts` (« resolves a ./ relative path to a file:// URL »), attendait `file:///srv/app/hooks/x.js` et recevait `file:///C:/srv/app/hooks/x.js` sous Windows, car `path.resolve` met le lecteur courant devant la base `/srv/app` ; le chargeur est juste. Le test attend désormais une URL `file:///` de `/srv/app/hooks/x.js`, avec ou sans la lettre de lecteur que Windows met devant `/srv`, sans recopier le calcul du chargeur : un correctif candidat à l'amont, gardé dans le fichier de test de l'amont. Le lanceur reste pour le prochain échec propre à Windows.

#### Scénario : un échec nommé sous Windows ne fait pas échouer le lancement

- Étant donné un échec sous Windows que la liste nomme (spec et nom complet)
- Quand le lanceur lit le rapport de jest
- Alors il l'annonce comme ignoré et rend 0 ; tout autre échec, une spec qui ne tourne pas, ou le même échec hors Windows le font échouer

Test : [`scripts/snotra/windowsKnownFailures.test.mts`](scripts/snotra/windowsKnownFailures.test.mts) (« a named failure is ignored on Windows » ; « any other failure on Windows is unexpected » ; « the list does not apply outside Windows » ; « a spec that did not run is unexpected »)

#### Scénario : la liste ne se périme pas en silence

- Étant donné une entrée de la liste
- Quand l'amont renomme ou retire le test
- Alors le test de la liste échoue en nommant l'entrée

Test : [`scripts/snotra/windowsKnownFailures.test.mts`](scripts/snotra/windowsKnownFailures.test.mts) (« every known failure names an existing spec, its test title and a reason »)

### Fonctionnalité : le pre-push construit l'API comme la CI

Slug : pre-push-api-build

Le `pre-push` joue les contrôles statiques sans les tests de migration de configuration (`--skip config-tests`), le seul contrôle qui construisait `packages/api`. Il ne lançait donc jamais `tsdown`, dont la configuration `dts: { oxc: true }` refuse une déclaration que les déclarations isolées ne savent pas inférer (TS9007 et ses voisins), alors que `tsc` l'accepte. Le 30/12, la CI du fork a cassé sur un TS9007 que le `pre-push` avait laissé passer. Un contrôle du palier lent, `api-build`, construit maintenant `data-provider`, `data-schemas` puis l'API, dès qu'un changement touche l'un de ces paquets, les manifestes racine ou le workflow des tests du backend. Code : [`scripts/snotra/apiBuildCheck.mts`](scripts/snotra/apiBuildCheck.mts), branché dans `scripts/static-checks.mts` par un import, un filtre, une entrée de contrôle et son build planifié.

#### Scénario : un changement de l'API la construit au pre-push

- Étant donné un changement sous `packages/api`, ou sous `packages/data-provider` qu'elle importe
- Quand les contrôles statiques tournent avec les arguments du `pre-push`
- Alors le contrôle `api-build` tourne, et un changement hors de ces paquets ou dans un markdown ne le lance pas

Test : [`scripts/snotra/apiBuildCheck.test.mts`](scripts/snotra/apiBuildCheck.test.mts) (« with the pre-push arguments, a change under packages/api builds the API » ; « with the pre-push arguments, a change to data-provider builds the API that consumes it » ; « a change outside the API and its packages does not build it »)

#### Scénario : un build de l'API raté fait tomber le pre-push

- Étant donné un build de l'API qui échoue, comme sur le TS9007 du 30/12
- Quand le contrôle `api-build` tourne
- Alors il demande le build de l'API et des paquets qu'elle importe, et il échoue avec la sortie du build

Test : [`scripts/snotra/apiBuildCheck.test.mts`](scripts/snotra/apiBuildCheck.test.mts) (« the check asks for the API build and the packages it imports » ; « a failed build fails the check with the build output ») ; l'ordre des builds et l'échec d'un build planifié : [`scripts/static-checks-pool.test.mts`](scripts/static-checks-pool.test.mts) (« runPlannedBuilds deduplicates builds, runs sibling builds in parallel, and isolates failures ») ; le rapport affiche le contrôle à 0,0 s, car les builds tournent dans la phase planifiée, avant les contrôles : son vrai coût va jusqu'à 114 s à froid ; réel : joué le 30/12 sur la pointe de `snotra` qui cassait la CI, le contrôle tombe sur le TS9007 de la CI en 72 s ; joué le même jour sur la pointe corrigée, il passe en 48 s

### Fonctionnalité : une session OpenID tient au-delà de la session du fournisseur

Slug : openid-offline-access-consent

Avec `OPENID_REUSE_TOKENS`, la session de LibreChat se renouvelle par le jeton de rafraîchissement du fournisseur OpenID. Sans `prompt=consent`, un fournisseur peut ignorer `offline_access` (OIDC Core, § 11) ; Logto le fait, et le jeton qu'il émet quand même meurt avec la session de Logto (14 jours), qu'une déconnexion de Logto coupe aussi. Quand `OPENID_REUSE_TOKENS` est allumé et qu'`OPENID_SCOPE` demande `offline_access`, la demande d'autorisation porte donc `prompt=consent`, sauf si elle porte déjà un `prompt`. La portée lue est celle de la demande quand un appel à `passport.authenticate` en passe une (elle gagne dans l'URL), sinon `OPENID_SCOPE`. La connexion du panneau d'administration (`AdminOpenIDStrategy`, qui hérite de la stratégie de connexion) porte aussi `prompt=consent` : même fournisseur, aucun écran de plus, et son autorisation reçoit `offline_access` comme celle de la connexion. Le jeton suit alors l'autorisation (180 jours dans Logto 1.46.0), et Logto n'affiche aucun écran de consentement à une application interne. Échelle de placement : aucun réglage ne pose `prompt` pour un autre fournisseur que Google (`applyGoogleOfflineAuth`), et la demande d'autorisation ne passe par aucun point d'extension. Code : [`packages/api/src/snotra/openidOfflineAccess.ts`](packages/api/src/snotra/openidOfflineAccess.ts), branché par un import et un appel dans `api/strategies/openidStrategy.js`.

#### Scénario : la connexion demande le consentement avec offline_access

- Étant donné `OPENID_REUSE_TOKENS=true` et `OPENID_SCOPE=openid profile email roles offline_access`
- Quand une personne clique sur la connexion OpenID
- Alors la demande envoyée au fournisseur porte `prompt=consent`

Test : [`api/strategies/openidStrategy.offlineAccess.snotra.spec.js`](api/strategies/openidStrategy.offlineAccess.snotra.spec.js) (« sends prompt=consent when the scope requests offline_access and tokens are reused » ; « reads the scope the sign-in actually sends, before OPENID_SCOPE » ; « asks for consent on the admin sign-in too, which shares the same provider ») ; [`packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts`](packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts) (« asks for consent when the scope requests offline_access and tokens are reused » ; « reads offline_access among scopes separated by any whitespace » ; « does not take a longer scope name for offline_access » ; « reads the scope the request already carries before the configured one ») ; prod : non vérifié, après la mise en service jouer le carnet en navigateur (connexion de SnotraDev sans écran de consentement, puis un message plus de 15 minutes après)

#### Scénario : rien ne change sans offline_access ou sans réutilisation des jetons

- Étant donné une portée sans `offline_access`, ou `OPENID_REUSE_TOKENS` éteint
- Quand une personne clique sur la connexion OpenID
- Alors la demande ne porte aucun `prompt`, comme dans l'amont

Test : [`api/strategies/openidStrategy.offlineAccess.snotra.spec.js`](api/strategies/openidStrategy.offlineAccess.snotra.spec.js) (« sends no prompt when the scope does not request offline_access » ; « sends no prompt when LibreChat keeps its own session ») ; [`packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts`](packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts) (« adds nothing when the scope does not request offline_access » ; « adds nothing when LibreChat keeps its own session (tokens not reused) » ; « adds nothing without a scope »)

#### Scénario : un prompt déjà posé gagne

- Étant donné une demande d'autorisation qui porte déjà un `prompt`
- Quand la couture passe
- Alors ce `prompt` reste tel quel

Test : [`api/strategies/openidStrategy.offlineAccess.snotra.spec.js`](api/strategies/openidStrategy.offlineAccess.snotra.spec.js) (« keeps a prompt the sign-in already carries ») ; [`packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts`](packages/api/src/snotra/openidOfflineAccess.snotra.spec.ts) (« keeps a prompt the request already carries »)

### Fonctionnalité : `tool_search` retrouve aussi un outil déjà chargé

Slug : tool-search-discovered

À partir du tour qui suit une découverte, LibreChat lie directement l'outil découvert (`overrideDeferLoadingForDiscoveredTools` dans `packages/api/src/agents/run.ts` passe `defer_loading` à faux). Or la recherche du SDK ne regarde que les outils encore différés : elle ne nomme un outil chargé que si la requête est son nom exact, et dit « Registered with no tools left to search » d'un serveur dont tous les outils sont chargés. Le 29/12, l'agent SRE a appelé `manage_service_mcp_coolify` avec succès, puis ne l'a plus retrouvé et a conclu que des outils disparaissaient. L'option `onlyDeferred: false` du SDK chercherait aussi les outils chargés, mais comme des outils à charger, sans dire qu'ils sont déjà là, et en les mettant tous dans la description ; changer le SDK demanderait une nouvelle version de notre fork de `@librechat/agents`. Le fork enrobe donc l'outil du SDK, qui cherche deux fois. La première recherche est celle de l'amont, sur le vrai registre : les outils différés gardent toutes les places de `max_results`, et `tool_references` (les outils à charger) ne change pas. La seconde porte sur les seuls outils chargés que le modèle peut appeler directement, avec les mêmes arguments ; ses résultats s'ajoutent après les premiers, marqués `already_loaded` avec la note « already available: call it directly », chaque outil une fois. Un outil chargé qu'une garde de capacité de `loadToolsForExecution` refuserait ensuite serait encore annoncé, comme le SDK le faisait déjà pour une requête sur son nom exact. Un outil découvert que le tour saute parce qu'il manque au registre (son serveur absent) laisse une ligne de journal avec son nom, son serveur et l'agent, sans argument ni résultat. Les sous-agents n'ont pas ce trou : le report d'un tour à l'autre leur est fermé (`!isSubagent`), et pendant un tour le SDK retient les découvertes sans toucher `defer_loading`. Code : [`packages/api/src/snotra/toolSearchDiscovered.ts`](packages/api/src/snotra/toolSearchDiscovered.ts), branché par un import et un appel dans `api/server/services/ToolService.js` et dans `packages/api/src/tools/classification.ts`, et par un import et un appel dans `packages/api/src/agents/run.ts`.

#### Scénario : l'outil découvert au tour 1 se retrouve au tour 2

- Étant donné un agent dont les outils Coolify sont différés, et un premier tour où `tool_search` « restart service » a trouvé `manage_service_mcp_coolify`
- Quand, au tour suivant, le modèle refait la même recherche
- Alors le résultat nomme `manage_service_mcp_coolify` une fois, avec le statut `already_loaded` et la note « already available: call it directly », et ne le donne pas à charger

Test : [`packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts) (« still finds the discovered tool, once, marked already available ») ; [`api/server/services/__tests__/ToolService.spec.js`](api/server/services/__tests__/ToolService.spec.js) (« serves tool_search through the wrapper that finds the tools already loaded ») ; prod : non vérifié, après la mise en service faire découvrir un outil à l'agent SRE puis le lui faire rechercher au tour suivant

#### Scénario : la liste d'un serveur garde ses outils chargés

- Étant donné le même tour 2
- Quand le modèle liste les outils du serveur `coolify`, ou y cherche alors que tous ses outils sont chargés
- Alors les outils chargés figurent, marqués `already_loaded`, et le serveur n'est pas dit vide

Test : [`packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts) (« lists the discovered tool with its server, marked already available » ; « does not call a server with only loaded tools empty »)

#### Scénario : les outils chargés ne prennent pas la place des outils à charger

- Étant donné trois outils chargés et un outil différé qui répondent tous à la requête, et `max_results` à 3
- Quand le modèle cherche
- Alors l'outil différé figure et reste à charger, et les trois outils chargés s'ajoutent, marqués `already_loaded`

Test : [`packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts) (« keeps every max_results slot for the deferred tools, and lists the loaded ones on top »)

#### Scénario : un outil réservé au code n'est pas proposé

- Étant donné un outil chargé que seul l'appel programmatique peut lancer
- Quand la recherche correspond à sa description
- Alors il ne figure pas dans le résultat

Test : [`packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts) (« never offers a loaded tool the model may only call from code »)

#### Scénario : un outil découvert que le tour saute laisse une trace

- Étant donné un historique où `tool_search` a trouvé `manage_service_mcp_coolify`, et un tour où le serveur `coolify` manque au registre
- Quand le run se construit
- Alors le journal porte une ligne qui nomme l'outil, le serveur `coolify` et l'agent

Test : [`packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscovered.snotra.spec.ts) (« leaves a log line with its name and its server »)

#### Scénario : une recherche du SDK qui deviendrait non structurée est refusée

- Étant donné une recherche du SDK dont le schéma n'accepterait que des chaînes
- Quand la recherche consciente des outils découverts se construit
- Alors elle lève une erreur qui le dit, au lieu de passer un outil non structuré pour structuré

Test : [`packages/api/src/snotra/toolSearchDiscoveredSchema.snotra.spec.ts`](packages/api/src/snotra/toolSearchDiscoveredSchema.snotra.spec.ts) (« refuses a search whose schema would make it unstructured »)

### Fonctionnalité : chaque `tool_search` dit combien d'outils il a trouvés, et chaque appel d'outil porte le `sub` Logto

Slug : tool-search-telemetry

Le 30/12, l'agent SRE a appelé `tool_search` 14 fois de suite dans un même run, et le puits OTel ne pouvait pas dire si les recherches revenaient vides : les lignes d'exécution d'outil ne gardent ni arguments ni résultat. Chaque recherche laisse maintenant une ligne `librechat.tool_search.result`, liée à sa ligne d'exécution par `gen_ai.tool.call.id` : la longueur de la requête, le nombre d'outils nommés et la forme de la réponse (`json`, ou `text` quand le SDK n'a rien trouvé). La requête elle-même n'est pas gardée : c'est un texte du modèle tiré de la conversation, qui peut nommer une personne. Les lignes d'exécution d'outil portent aussi `user.id`, le `sub` Logto de l'utilisateur, l'identifiant commun à tous les services (décision du 30/12) ; un `sub` absent ou hors de sa forme (12 à 21 minuscules et chiffres : les deux `sub` connus font 12 caractères, et 21 est la taille des identifiants longs de Logto, non vérifiée ici ; le relais du boîtier prend le même motif sur sa branche `m39-relais-front-inconnu` de Snotra, pas encore fusionnée) s'écrit `unknown`, et l'identifiant MongoDB reste dans `enduser.id`. Code : [`packages/api/src/snotra/toolSearchTelemetry.ts`](packages/api/src/snotra/toolSearchTelemetry.ts), branché par un import et un appel dans `packages/api/src/snotra/toolSearchDiscovered.ts` et dans `packages/api/src/agents/handlers.ts`, et par un champ et un attribut dans `packages/api/src/telemetry/tools.ts`.

#### Scénario : une recherche laisse ses comptes, jamais sa requête

- Étant donné un agent dont les outils Coolify sont différés
- Quand le modèle cherche « restart service for claire-canary »
- Alors une ligne `librechat.tool_search.result` porte l'identifiant de l'appel, la longueur de la requête et le nombre d'outils nommés, sans la requête ni un nom d'outil

Test : [`packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts`](packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts) (« counts the tools named and measures the query, without the query or the result ») ; prod : non vérifié, après la mise en service lire dans le puits la ligne d'une recherche de l'agent SRE

#### Scénario : une recherche vide dit zéro

- Étant donné le même agent
- Quand le modèle cherche un mot qu'aucun outil ne porte
- Alors la ligne dit zéro outil

Test : [`packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts`](packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts) (« says an empty search returned nothing »)

#### Scénario : l'appel d'outil porte le `sub` Logto, jamais l'identifiant LibreChat

- Étant donné un utilisateur connecté par Logto
- Quand un de ses outils s'exécute
- Alors les lignes de début et de fin portent `user.id` égal à son `sub` ; un identifiant MongoDB, une adresse ou un `sub` absent donnent `unknown`

Test : [`packages/api/src/telemetry/tools.spec.ts`](packages/api/src/telemetry/tools.spec.ts) (« carries the Logto sub as user.id on both lines ») ; [`packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts`](packages/api/src/snotra/toolSearchTelemetry.snotra.spec.ts) (« writes unknown without a valid sub ») ; prod : non vérifié, après la mise en service lire `user_id` sur une fin d'appel de l'agent SRE

### Fonctionnalité : un outil rappelé en boucle avec les mêmes arguments est arrêté

Slug : tool-loop-guard

Le 29/12, l'agent SRE a appelé 19 fois `get_application_access_control_mcp_logto` en 60 s avec les mêmes arguments, environ 2,5 M jetons d'entrée pour un résultat qui ne changeait pas. Il a vu la boucle sans en sortir, et la limite de 200 pas était loin. L'amont ne détecte aucune répétition.

Le fork enrobe le gestionnaire d'exécution des outils de l'hôte (`ON_TOOL_EXECUTE`), comme le font déjà la protection de la calculatrice et l'interruption par un message. Il n'ajoute aucun crochet au SDK : un crochet `PreToolUse` ou `PostToolUse` compte comme capable de changer un résultat, et couperait l'exécution anticipée des outils sur tous les runs.

L'enrobage retient, par agent, les appels consécutifs qui ont le même outil et la même empreinte d'arguments. Quand les `identicalResultsBeforeRedirect` derniers ont rendu le même résultat, le dernier il y a moins de `repeatWindowMilliseconds`, l'appel identique suivant reçoit une réponse sans que l'outil tourne. Le modèle y lit que le résultat n'a pas changé, le dernier résultat (coupé à `lastResultCharactersMax` caractères) et les voies de sortie : répondre à l'utilisateur, essayer un autre outil ou d'autres arguments, demander, ou attendre avant de relire s'il attend un changement. Un appel servi deux fois par le SDK (exécution anticipée, puis consommée) n'est décidé et compté qu'une fois, par son identifiant.

Ne comptent que les résultats rapprochés : un sondage qui attend entre deux lectures (l'état d'un déploiement) n'est jamais redirigé, quel que soit l'outil, sans dépendre d'une annotation que tous les serveurs MCP ne posent pas. La boucle du 29/12 rappelait toutes les 3 s.

Au-delà de `identicalCallsBeforeStop` appels identiques de suite, le run s'arrête (`haltRun`, raison `tool_loop`), et la réponse gagne une phrase en français qui nomme l'outil, le nombre d'appels et ce que la personne peut faire. Cette phrase est ajoutée par `appendToolLoopNotice` après le run, comme les cartes de skill.

Réglages sous `snotra.toolLoopGuard` de `librechat.yaml`, par défaut 2 résultats, 5 appels, 20 000 ms et 2000 caractères ; le seuil d'arrêt doit dépasser celui de la redirection. Les défauts suivent l'échelle mesurée ailleurs (OpenRouter, Pydantic AI : bloquer au 3e appel identique, arrêter au 6e), que la revue du prompt de l'agent SRE du 29/12 a reprise d'après MAST et DeLoop.

Chaque appel ouvre un span OTel `tool.call` qui porte l'empreinte des arguments, son rang dans la série et ce que la garde a fait (`executed`, `redirected`, `stopped`). L'empreinte est un HMAC-SHA-256 sous une clé tirée au démarrage du processus, coupé à 16 caractères hexadécimaux : elle compare les appels d'un même processus et ne se retrouve pas par dictionnaire. Les lignes de journal de la garde portent la même empreinte.

Limites : seuls les appels consécutifs comptent, donc deux appels qui alternent (A, B, A, B) ne sont pas attrapés. Les sous-agents gardent le comportement de l'amont.

Code : [`packages/api/src/snotra/toolLoopGuard.ts`](packages/api/src/snotra/toolLoopGuard.ts), branché par un import et un appel dans `packages/api/src/agents/run.ts`, et par un import et deux appels dans `api/server/controllers/agents/client.js`. Réglage dans [`packages/data-provider/src/snotra/config.ts`](packages/data-provider/src/snotra/config.ts).

#### Scénario : le troisième appel identique reçoit le dernier résultat et les voies de sortie

- Étant donné un agent qui appelle deux fois de suite le même outil avec les mêmes arguments, et reçoit deux fois le même résultat
- Quand il le rappelle aussitôt une troisième fois
- Alors l'outil ne tourne pas, et le modèle reçoit un résultat qui dit que le résultat est le même, le rappelle, et propose de répondre à l'utilisateur, d'essayer un autre outil ou de demander

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« answers the third identical call itself, with the last result and the ways out ») ; prod : non vérifié, après la mise en service relire dans le puits OTel les spans `tool.call` d'une conversation de l'agent SRE

#### Scénario : un modèle qui insiste voit son run s'arrêter, et la personne lit pourquoi

- Étant donné le même agent, qui rappelle encore l'outil après trois redirections
- Quand arrive son sixième appel identique
- Alors le run s'arrête avant un nouvel appel au modèle, avec la raison `tool_loop`, et la réponse se termine par une phrase en français qui nomme l'outil et les 6 appels

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« stops the run past the stop threshold, and tells the person why in French ») ; prod : non vérifié, la ligne de `client.js` qui ajoute la phrase n'est jouée par aucun test ; à relire dans la réponse affichée après une boucle provoquée

#### Scénario : les seuils se règlent dans librechat.yaml

- Étant donné `snotra.toolLoopGuard` à 3 résultats avant redirection et 4 appels avant arrêt
- Quand l'agent boucle
- Alors l'outil tourne trois fois et le run s'arrête au cinquième appel ; un seuil d'arrêt qui ne dépasse pas celui de la redirection est refusé au chargement

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« reads both thresholds from librechat.yaml ») ; [`packages/data-provider/src/snotra/toolLoopGuard.snotra.spec.ts`](packages/data-provider/src/snotra/toolLoopGuard.snotra.spec.ts) (« gives each threshold its named default » ; « refuses a stop threshold that does not exceed the redirect one »)

#### Scénario : des arguments qui changent passent toujours

- Étant donné un agent qui appelle le même outil avec un argument différent à chaque fois
- Quand il l'appelle six fois
- Alors l'outil tourne six fois et le run va au bout

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« runs every call whose arguments change »)

#### Scénario : un sondage qui attend entre ses lectures n'est pas redirigé

- Étant donné un agent qui relit un état, attend 30 s, et le relit, trois fois « in_progress » puis « finished »
- Quand il relit l'état
- Alors l'outil tourne quatre fois, aucune redirection, et le run va au bout

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« lets a poll that waits between its reads go on until the status changes »)

#### Scénario : l'exécution anticipée des outils reste allumée

- Étant donné un run sans approbation
- Quand la garde est en place
- Alors le run ne porte aucun crochet qui change un résultat, et les tests de l'amont qui vérifient l'absence de crochet `PreToolUse` restent tels quels

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« keeps eager tool execution on: the run carries no result-altering hook »)

#### Scénario : deux appels qui alternent ne sont pas attrapés (limite)

- Étant donné un agent qui alterne deux arguments, chacun rendant toujours le même résultat
- Quand il fait six appels
- Alors les six tournent

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« does not catch two calls that alternate (known limit) »)

#### Scénario : l'empreinte prouve la répétition sans montrer les arguments

- Étant donné le traçage allumé et la boucle du premier scénario
- Quand les quatre appels sont passés
- Alors chacun a un span `tool.call` avec la même empreinte, qui n'est pas le SHA-256 nu des arguments, et aucun attribut ne contient leur valeur

Test : [`packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts`](packages/api/src/snotra/toolLoopGuard.run.snotra.spec.ts) (« puts the same keyed fingerprint, never the value, on the span of each repeated call »)

### Fonctionnalité : le journal de démarrage des serveurs MCP compte juste

Slug : mcp-startup-log

La synthèse du démarrage ne comptait que les outils des connexions partagées par tout le monde (`getAppToolFunctions`). Un serveur joint par personne (en-têtes de requête, variables de la personne, OAuth) n'y entrait pas : le 29/12 elle disait « 0 tools » quand le serveur boitier en annonçait 2. Et un serveur dont les outils ne se listent qu'à la connexion d'une personne affichait « Tools: undefined ». La synthèse compte maintenant les outils inspectés des serveurs joints par personne, nomme les serveurs qui listent leurs outils à la connexion de chacun et ceux qui ont échoué au démarrage (absents du registre, ou gardés en fiche de secours `inspectionFailed` par `addServerStub`) ; la ligne « Tools: » dit « listed at each person’s connection ». Une lecture ratée du registre, ou une synthèse qui lève, ne bloque pas le démarrage : elle s'écrit en avertissement. Code : [`packages/api/src/snotra/mcpStartupLog.ts`](packages/api/src/snotra/mcpStartupLog.ts), branché par un appel dans `api/server/services/initializeMCPs.js` et un dans `packages/api/src/mcp/registry/MCPServersInitializer.ts`.

#### Scénario : la synthèse compte les serveurs joints par personne

- Étant donné les cinq serveurs du `librechat.yaml` de prod, dont boitier (en-tête de requête, deux outils inspectés) et computer (identifiant de la personne dans ses en-têtes)
- Quand LibreChat démarre
- Alors la synthèse dit les outils partagés, les 2 outils inspectés de boitier, et nomme canvas-drop, atelier et computer comme listés à la connexion de chacun

Test : [`packages/api/src/snotra/mcpStartupLog.snotra.spec.ts`](packages/api/src/snotra/mcpStartupLog.snotra.spec.ts) (« counts the tools inspected on per-person servers, and names the servers listed later » ; « keeps the short line when every server shares its connection » ; « names a server kept as a failed-inspection stub as failed, not as shared or listed later » ; « says which configured server has no config after the startup, rather than skip it ») ; [`packages/api/src/mcp/registry/__tests__/MCPServersInitializer.test.ts`](packages/api/src/mcp/registry/__tests__/MCPServersInitializer.test.ts) (« names a server whose inspection failed as failed, from the stub the registry keeps », démarrage réel, registre réel, synthèse réelle) ; [`api/server/services/initializeMCPs.spec.js`](api/server/services/initializeMCPs.spec.js) (« should merge tools when configured servers exist » ; « still starts, and says so, when the summary itself throws » ; « still starts, and says so, when the server configs cannot be read for the summary ») ; prod : non vérifié, lire la synthèse dans le journal de démarrage après la mise en service

#### Scénario : un serveur listé plus tard ne s'affiche plus « undefined »

- Étant donné un serveur que le démarrage n'inspecte pas
- Quand LibreChat écrit son résumé
- Alors la ligne « Tools: » dit qu'ils se listent à la connexion de chacun

Test : [`packages/api/src/snotra/mcpStartupLog.snotra.spec.ts`](packages/api/src/snotra/mcpStartupLog.snotra.spec.ts) (« says a tool list waits for the person’s connection instead of printing undefined » ; « prints the inspected names, or none for an empty list ») ; [`packages/api/src/mcp/registry/__tests__/MCPServersInitializer.test.ts`](packages/api/src/mcp/registry/__tests__/MCPServersInitializer.test.ts) (« prints where a server the startup does not inspect lists its tools, never undefined », sur la ligne que l'initialiseur écrit)

### Fonctionnalité : une ligne d'erreur MCP nomme son serveur et sa conversation

Slug : mcp-error-lines

La ligne qui journalise l'échec d'un appel d'outil MCP nommait le serveur, l'outil et la personne,
pas la conversation. L'agent SRE et le puits OTel ne pouvaient rattacher l'erreur à un tour qu'à
l'heure près. La ligne porte désormais `[Conversation: <conversationId>]`, lu dans
`metadata.thread_id` de l'appel, comme sa jumelle au niveau debug (appel annulé par un Stop).

Pourquoi un patch : la ligne est écrite dans le chemin de l'hôte (`createMCPTool`) ; aucun réglage
ni crochet n'en change le texte.

Le 31/12, les lignes qui disent qu'un serveur ne démarre pas pour un tour (« [MCP Reinitialize]
Error initializing MCP server », « Error loading MCP tools », « [MCP] Failed to reinitialize
server ») gagnent les champs `serverName` et `conversationId` (lu dans `conversationId` du corps
de la requête). Le 30/12 au matin, une conversation a attendu 12 s un serveur injoignable sans
qu'aucune ligne ne dise lequel. Seul un serveur déclaré par l'opérateur (source `yaml` ou
`config`) est nommé : l'amont garde hors des journaux le nom d'un serveur créé par une personne
(test « log hygiene » de `api/server/services/Tools/mcp.spec.js`), et sa ligne reste celle de
l'amont, mot pour mot.

Code : deux lignes dans `api/server/services/MCP.js` pour la ligne d'appel d'outil ; un appel à
[`api/server/services/snotra/mcpErrorLineFields.js`](api/server/services/snotra/mcpErrorLineFields.js) sur chacune des trois lignes de démarrage
(`api/server/services/Tools/mcp.js`, `api/server/services/MCP.js`), avec son import, tous
marqués `Fork (snotra) mcp-error-lines`.

#### Scénario : un appel d'outil MCP qui échoue nomme son serveur et sa conversation

- Étant donné un outil du serveur `coolify` dont l'appel échoue (erreur 503 de l'amont)
- Quand un agent l'appelle dans la conversation `conversation-7f3c`
- Alors la ligne d'erreur porte `[coolify]` et `[Conversation: conversation-7f3c]`

Test : [`api/server/services/MCP.errorLines.snotra.spec.js`](api/server/services/MCP.errorLines.snotra.spec.js) (« names the server and the conversation of a failed tool call »)

#### Scénario : un serveur déclaré qui ne démarre pas nomme son serveur et sa conversation

- Étant donné le serveur `coolify` déclaré dans `librechat.yaml`, injoignable
- Quand un tour de la conversation `conversation-7f3c` tente de le démarrer
- Alors la ligne d'erreur porte `serverName: coolify` et `conversationId: conversation-7f3c`
- Et un serveur créé par une personne garde la ligne de l'amont, sans champ

Test : [`api/server/services/Tools/mcp.errorLines.snotra.spec.js`](api/server/services/Tools/mcp.errorLines.snotra.spec.js) (« names the server and the conversation of a server declared by the operator » ; « keeps the upstream line, without the name, for a server a person created ») ; [`api/server/services/MCP.errorLines.snotra.spec.js`](api/server/services/MCP.errorLines.snotra.spec.js) (« names the server and the conversation of a server that fails to start for a turn »)

### Fonctionnalité : la carte d'accord suit les annotations MCP de chaque outil

Slug : mcp-annotation-approval-card

Décision d'Yvonnick (24/12, redite le 28/12) : la carte d'accord se règle d'après les annotations
standard de chaque outil MCP, sur tous les serveurs, au lieu d'une liste de noms dans
`librechat.yaml`. Les serveurs annotent fidèlement leurs outils ; Yvonnick coche lui-même ceux de
chaque agent. LibreChat d'origine (v0.8.8 et suivantes, PR #13942 et #14025) ne décide que par
nom d'outil et ne lit pas les annotations (relevé du 28/12).

Règle : `readOnlyHint: true` ne pose jamais de carte. Tout autre outil en pose une, sauf s'il dit
à la fois `destructiveHint: false` et `openWorldHint: false`. Une indication absente prend la
valeur par défaut de la spécification MCP (schéma 2025-11-25, `ToolAnnotations` :
`destructiveHint` et `openWorldHint` valent vrai par défaut), donc un outil sans annotation en
pose une. Une règle `allow` de `endpoints.agents.toolApproval` fait taire les annotations. Le
mode d'accord qu'un agent porte sur l'outil (`approval_mode`, posé par `set_tool_approval_mode`)
est un choix explicite d'Yvonnick : il l'emporte sur les annotations (décision du 28/12). Une
règle `ask` ou `deny` du yaml gagne toujours, sur les annotations comme sur le mode de l'agent :
le SDK garde la décision la plus stricte des crochets (`deny`, puis `ask`, puis `allow`). Une
donnée absente ne passe jamais pour un outil sûr : un outil MCP qu'aucun chargement de catalogue
n'a retenu pour la personne, ou un tour sans personne connue, pose une carte ; seuls les outils
de connexion (`sign_in_mcp_<serveur>`) restent à la politique du yaml.

**Exception nommée : les serveurs qui ont leur propre juge.** Les outils du serveur `computer`
(l'ordinateur) ne reçoivent jamais de carte des annotations : le juge du pilote du PC décide déjà
quels gestes méritent une carte, et une carte à chaque clic ou saisie rendrait l'ordinateur
inutilisable (décision du 30/12). La liste vit dans
[`packages/api/src/snotra/annotationApproval.ts`](packages/api/src/snotra/annotationApproval.ts)
(`SERVERS_WITH_THEIR_OWN_JUDGE`) ; les règles du yaml s'appliquent toujours à ces outils.

**Condition de mise en prod (décision du 28/12).** Ce patch ne part en prod qu'après les
annotations de nos serveurs (branche Snotra `annotations-mcp-fideles`), et seulement si aucun
serveur de prod n'est sans annotations, ou si une liste `allow` de transition couvre ceux qui le
sont. Sinon chacun de leurs outils pose une carte en conversation et est refusé dans tout tour
sans personne. Relevé du 28/12 dans `librechat.yaml` de Snotra : les quatre serveurs déclarés
annotent leurs outils dans leurs sources (`boitier` servi par `mcp-web-access`, `canvas-drop`,
`atelier`, `computer` par le relais) ; le `oauthToolCatalog` de `canvas-drop` n'en recopie aucune.
Les serveurs ajoutés par l'interface (Coolify, Logto, relais, agents) ne sont pas relevés ici.

Le code vit dans [`packages/api/src/snotra/toolAnnotations.ts`](packages/api/src/snotra/toolAnnotations.ts)
(règle, tri des annotations, table par personne) et
[`packages/api/src/snotra/annotationApproval.ts`](packages/api/src/snotra/annotationApproval.ts)
(crochet `PreToolUse`). Les fichiers d'origine reçoivent chacun une ligne d'appel : la session
d'accord par agent dit au crochet quels outils portent un mode
([`packages/api/src/agents/hitl/modes.ts`](packages/api/src/agents/hitl/modes.ts)), le catalogue
garde les annotations ([`packages/api/src/mcp/tools.ts`](packages/api/src/mcp/tools.ts),
[`packages/api/src/mcp/registry/MCPServerInspector.ts`](packages/api/src/mcp/registry/MCPServerInspector.ts)),
le chargement des outils d'un tour les retient pour la personne, chaque lecture du catalogue d'un
serveur remplaçant ce qu'en disait la précédente
([`packages/api/src/tools/definitions.ts`](packages/api/src/tools/definitions.ts),
[`api/server/services/MCP.js`](api/server/services/MCP.js)), le démarrage enregistre le crochet
([`api/server/index.js`](api/server/index.js), [`api/server/experimental.js`](api/server/experimental.js)),
et `oauthToolCatalog` accepte les annotations standard, `title` et les quatre indications
([`packages/data-provider/src/mcp.ts`](packages/data-provider/src/mcp.ts)).

#### Scénario : un outil qui se dit destructif demande l'accord

- Étant donné un agent avec un outil MCP annoté `destructiveHint: true`, ou annoté seulement `readOnlyHint: false` (cas de Coolify), et `toolApproval` en mode `bypass` sans règle pour lui
- Quand l'agent l'appelle
- Alors une carte demande l'accord

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« asks before a tool that declares itself destructive » ; « asks before a tool that only says it is not read-only (spec defaults) » ; « asks when destructive is left out, by the spec default »)

#### Scénario : un outil qui sort vers l'extérieur demande l'accord

- Étant donné un outil annoté `openWorldHint: true`, ou qui ne dit pas `openWorldHint`
- Quand l'agent l'appelle
- Alors une carte demande l'accord

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« asks before a tool that reaches the open world » ; « asks when open world is left out, by the spec default »)

#### Scénario : un outil sans annotation demande l'accord

- Étant donné un outil MCP qui n'envoie aucune annotation, ou des annotations sans aucune des quatre indications
- Quand l'agent l'appelle
- Alors une carte demande l'accord

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« asks before a tool that carries no annotation » ; « asks before a tool whose annotations hold no hint at all »)

#### Scénario : un outil en lecture seule passe sans carte

- Étant donné un outil annoté `readOnlyHint: true` (même s'il dit aussi `destructiveHint: true`), ou annoté `destructiveHint: false` et `openWorldHint: false`
- Quand l'agent l'appelle en mode `bypass`
- Alors aucune carte : l'appel passe

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« lets a read-only tool pass, even when it also says destructive » ; « lets a tool pass that says it is neither destructive nor open world »)

#### Scénario : les règles du yaml restent les exceptions

- Étant donné une règle `allow: mcp:<serveur>:<outil>` sur un outil destructif, ou `ask:` sur un outil en lecture seule
- Quand l'agent l'appelle
- Alors la règle du yaml décide : l'outil autorisé passe, l'outil demandé pose sa carte

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« a yaml allow rule wins over a destructive annotation » ; « a yaml ask rule wins over a read-only annotation »)

#### Scénario : les outils de l'ordinateur gardent leur seul juge

- Étant donné un outil du serveur `computer` annoté destructif (un clic), et une écriture de `canvas-drop`
- Quand l'agent appelle l'un puis l'autre en mode `bypass`
- Alors le clic passe sans carte des annotations ; l'écriture de `canvas-drop` pose sa carte

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« leaves the computer server's tools to their own judge, other servers keep the card »)

#### Scénario : le serveur d'une personne ne décide pas pour une autre

- Étant donné deux personnes qui ont chacune un serveur du même nom, aux annotations différentes
- Quand chacune appelle l'outil du même nom
- Alors chaque décision suit les annotations du serveur de la personne qui appelle

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« one user's server never decides for another user's tool of the same name »)

#### Scénario : une donnée absente pose une carte

- Étant donné un outil MCP qu'aucun chargement de catalogue n'a retenu pour la personne qui appelle, ou un tour construit sans personne, ou un chargement fait sans personne
- Quand l'agent l'appelle
- Alors une carte demande l'accord ; un outil de connexion (`sign_in_mcp_<serveur>`, `sign_in_to_server_mcp_<serveur>`) ou un outil intégré reste à la seule politique `toolApproval`

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« asks before an MCP tool no catalog load recorded for this user » ; « asks before an MCP tool when the run has no user » ; « asks when the tool was loaded without a user to record it for » ; « leaves a sign-in tool and a built-in tool to the configured policy »)

#### Scénario : le mode d'accord de l'agent l'emporte sur les annotations

- Étant donné un agent dont `tool_options` porte un `approval_mode` sur l'outil
- Quand l'agent l'appelle
- Alors le mode décide seul : `allow` passe sans carte même pour un outil destructif, `ask` pose une carte même pour un outil en lecture seule, `chat` et `always` posent une carte jusqu'à l'accord retenu ; un agent sans mode sur l'outil suit les annotations ; une règle `ask` ou `deny` du yaml gagne toujours

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« an agent's own allow mode on the tool wins over its annotations » ; « an agent's own ask mode on a read-only tool still asks » ; « an agent without a mode on the tool follows the annotations » ; « a yaml deny rule wins over an agent's allow mode » ; « a yaml ask rule wins over an agent's allow mode »)

#### Scénario : les annotations vont du serveur à la carte, dans les deux modes de chargement

- Étant donné un serveur qui liste ses outils avec leurs annotations
- Quand un tour charge les outils de l'agent, un par un, par le joker de serveur, ou en instances (`MCP.js`)
- Alors le catalogue garde les quatre indications booléennes, rien d'autre, et la carte suit les annotations dès ce tour

Test : [`packages/api/src/snotra/annotationApproval.snotra.spec.ts`](packages/api/src/snotra/annotationApproval.snotra.spec.ts) (« the MCP catalog keeps the annotations a server lists » ; « keeps only boolean standard hints from what a server sends » ; « loading an agent's tools from the catalog arms the card for that user » ; « loading every tool of a server (the server's placeholder) arms the card too » ; « a new catalog load replaces what an earlier load said of that server ») ; [`api/server/services/MCP.annotations.snotra.spec.js`](api/server/services/MCP.annotations.snotra.spec.js) (« arms the approval card from the cached tool annotations » ; « lets a tool created with read-only annotations pass without a card »)

#### Scénario : le catalogue d'avant connexion porte les annotations de l'opérateur

- Étant donné un serveur `oauthPrompt: on_use` dont `oauthToolCatalog` recopie les annotations du serveur
- Quand la configuration se lit
- Alors `title` et les quatre indications sont acceptés, seules les indications comptent ; une valeur non booléenne ou une autre clé est refusée au démarrage. Sans annotations recopiées, les outils de ce catalogue posent une carte avant la connexion

Test : [`packages/data-provider/src/snotra/oauthToolCatalogAnnotations.snotra.spec.ts`](packages/data-provider/src/snotra/oauthToolCatalogAnnotations.snotra.spec.ts) (« keeps the standard MCP annotations an operator copies from the server » ; « rejects annotations with a hint that is not a boolean » ; « rejects annotations with a key that is not a standard annotation »)

#### Essai en navigateur, à jouer par un agent

Profil e2e mock, ou recette de prod avec la session SnotraDev, `toolApproval` en mode `bypass`.
Les outils de l'essai sont ceux de `canvas-drop`, déclaré dans `librechat.yaml` : aucune règle
`ask` ne le vise, et il n'a pas d'autre mécanisme de carte, si bien qu'une carte n'y vient que de
ce patch (les outils du boîtier sont déjà en `ask`, ceux du relais de code ont leurs modes
d'accord) :

1. Ouvrir une conversation avec un agent qui a `list_pins` (annoté `readOnlyHint: true`) et
   `update_pin` (annoté `destructiveHint: true`, sans règle du yaml) de `canvas-drop`.
2. Demander la liste des épingles : la réponse arrive sans carte.
3. Demander de déplacer une épingle : une carte s'affiche avant l'appel ; « Refuser » ne déplace
   rien. Sans ce patch, l'appel passerait sans carte. Même si la carte manquait, l'appel ne fait
   que déplacer une épingle privée.
4. Ajouter un outil sans annotation (un serveur de test qui n'en envoie pas) : son appel pose une carte.

Pas encore joué : à faire après la mise en prod.

Limites. Le crochet ne peut qu'ajouter une carte : en mode `default`, la politique statique pose
toujours une carte à un outil sans règle, lecture seule comprise. La table garde, pour une
personne, ce qu'a dit le dernier chargement du catalogue d'un serveur, pour tous ses tours en
cours ; une règle `allow` du yaml se lit sur le nom tel qu'écrit, sans les anciennes graphies. Un tour sans personne pour
cliquer (clé d'API, événement, tâche planifiée) refuse un appel qui demanderait une carte : les
outils destructifs ou sans annotation y sont donc refusés. « Toujours autoriser » n'est pas
proposé pour un outil MCP, puisqu'un crochet peut s'appliquer à lui (`allowAlways` n'est pas
activé en prod). Sur un déploiement avec Redis, un catalogue mis en cache avant cette version n'a
pas d'annotations et pose une carte à chaque outil jusqu'à son renouvellement (la prod n'a pas
de Redis).


### Fonctionnalité : chaque carte répondue laisse un span dans le puits

Slug : approval-card-telemetry

Le 30/12, le puits OTel ne pouvait compter ni les cartes d'accord, ni leurs décisions, ni le
délai de réponse, ni distinguer une carte d'une question `ask_user_question` : seule la route de
reprise était tracée (journal Snotra `2026-12-30-mode-auto-tranche-0-mesures-avant.md`). Il faut
cette mesure avant de brancher le juge du mode auto, pour comparer avant et après. L'amont ne
trace pas les cartes.

Quand une personne répond à une pause, chaque carte de cette pause laisse un span
`librechat.approval.card`. Il commence à l'affichage de la carte (`pendingAction.createdAt`) et
finit à la réponse : l'heure de chacun est à la milliseconde, en UTC, dans les bornes du span.
Il porte l'outil (`gen_ai.tool.name`, `gen_ai.tool.call.id`), la décision
(`snotra.approval.decision` : `accept`, `refuse`, `edit`, `respond`, ou `answered` pour une
question), le délai (`snotra.approval.response_ms`), le nombre de cartes de la pause
(`snotra.approval.batch_size`), le `sub` Logto de la personne (`user.id`, `unknown` sans `sub`
valide) et la conversation. `snotra.approval.kind` vaut `card` pour une carte et `question` pour
une réponse à `ask_user_question`.

La provenance de la carte se dit sans son texte, qui peut recopier une commande :
`snotra.approval.reason_source` vaut `annotation` pour une raison du crochet des annotations MCP,
`hook` pour toute autre raison écrite (un crochet, une règle du yaml avec `reason`), `unstated`
pour une carte sans raison (une règle `ask` du yaml sans `reason`). Une empreinte courte de la
raison (`snotra.approval.reason_fingerprint`) regroupe les raisons identiques. Aucun argument
d'outil, aucune question ni réponse, aucun texte de raison, aucun identifiant LibreChat ne quitte
le processus.

Une carte expirée ou remplacée sans réponse ne laisse pas de span : la route de reprise ne la
voit pas, et un compte des cartes affichées par jour en manquera donc quelques-unes (l'expiration,
`expireApproval`, n'est pas couverte). Le span s'écrit une fois la reprise gagnée (le claim de
l'action), avant la reprise du run : un double clic, deux onglets ou un nouvel essai après un
refus ne comptent la carte qu'une fois. L'heure de la réponse est celle de la lecture de la
réponse. Une erreur de la télémétrie ne change rien à la reprise.

Une carte répondue depuis le pilote du PC laisse aussi `pilot.approval.wait` côté pilote : un
tableau de bord qui compte les deux surfaces joint `gen_ai.tool.call.id` du fork au
`tool_call_id` du pilote, sans additionner.

Code : [`packages/api/src/snotra/approvalCardTelemetry.ts`](packages/api/src/snotra/approvalCardTelemetry.ts),
branché par un appel dans `api/server/controllers/agents/resume.js`. Le crochet des annotations
exporte ses raisons (`ANNOTATION_APPROVAL_REASONS`, dans
[`packages/api/src/snotra/annotationApproval.ts`](packages/api/src/snotra/annotationApproval.ts)).

#### Scénario : une carte acceptée laisse son outil, sa provenance, sa décision et son délai

- Étant donné une carte affichée pour `manage_env` par le crochet des annotations
- Quand la personne l'accepte 4,567 s plus tard
- Alors un span `librechat.approval.card` porte l'outil, `annotation`, `accept`, 4567 ms et le `sub` Logto, de l'heure d'affichage à l'heure de la réponse

Test : [`packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts`](packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts) (« records the tool, the source, the decision, the delay and the Logto sub of an accepted card ») ; [`api/server/controllers/agents/__tests__/resume.spec.js`](api/server/controllers/agents/__tests__/resume.spec.js) (« leaves a span of the answered card in the sink (fork snotra) ») ; prod : non vérifié, après la mise en service lire dans le puits le span d'une carte acceptée

#### Scénario : une pause de plusieurs cartes laisse un span par carte

- Étant donné une pause qui demande l'accord pour deux outils
- Quand la personne accepte l'un et refuse l'autre
- Alors deux spans portent chacun sa décision, sa provenance et une taille de pause de 2

Test : [`packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts`](packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts) (« records one span per card of a batch, each with its own decision »)

#### Scénario : une carte cliquée deux fois ne compte qu'une fois

- Étant donné une carte dont un premier envoi a déjà gagné la reprise
- Quand un second envoi de la même carte arrive (double clic, second onglet)
- Alors ce second envoi est refusé (409) et ne laisse aucun span

Test : [`api/server/controllers/agents/__tests__/resume.spec.js`](api/server/controllers/agents/__tests__/resume.spec.js) (« counts a double-clicked card once: the submit that loses the claim leaves no span (fork snotra) »)

#### Scénario : une réponse à une question n'est pas une carte

- Étant donné une question `ask_user_question` en attente
- Quand la personne y répond
- Alors le span porte `question` et `answered`, jamais la question ni la réponse

Test : [`packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts`](packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts) (« marks an ask_user_question answer as a question, not a card »)

#### Scénario : ni argument, ni texte de raison, ni identifiant LibreChat dans le span

- Étant donné une carte dont les arguments portent un nom de clé et une valeur
- Quand la personne l'accepte
- Alors le span ne contient ni les arguments, ni le texte de la raison, ni l'identifiant MongoDB de la personne ; une personne sans `sub` Logto s'écrit `unknown`

Test : [`packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts`](packages/api/src/snotra/approvalCardTelemetry.snotra.spec.ts) (« never writes the tool arguments, the reason text nor the person's LibreChat id into the span » ; « writes unknown for a person without a Logto sub » ; « leaves the resume alone when the pending action cannot be read »)

### Fonctionnalité : un juge décide une carte avant qu'elle s'affiche

Slug : tool-approval-auto-mode

Le bloc `snotra.toolApprovalAutoMode` du yaml nomme un module, chargé une fois au démarrage comme
les crochets d'approbation (`api/server/index.js`, `api/server/experimental.js`). Son export par
défaut reçoit `options` et rend un juge. `buildHITLRunWiring` passe alors au SDK
`humanInTheLoop.arbiter` (fork du SDK, `v4.2.31-snotra.4`) : chaque appel que les crochets
mettent sous carte va d'abord au juge, avec ce que la personne a tapé ce tour
(`userMessages`), ses réponses aux cartes de question et ses tours précédents
(`answers`, `earlierUserMessages`), l'appel découpé en outil et serveur, et qui a demandé la
carte, nommé comme le juge l'attend (`yaml`, `annotation`, `hook:<module>`). Un verdict
`allow` nu laisse passer ; tout autre verdict garde la carte, avec « Pourquoi cette carte : » et
le motif du juge. Les motifs `humanOnly` gardent toujours leur carte : un crochet les demande avec
`requiresHuman`, et le SDK ne consulte pas le juge. Couture :
`packages/api/src/snotra/toolApprovalAutoMode.ts` et `toolApprovalConversation.ts` ; dans
`run.ts`, un paramètre et la source des crochets en ligne ; dans `runtime.ts`, chaque crochet
enregistré avec sa source ; une option `source` de `registerToolApprovalHook`, posée par
`hookLoader.ts` et le crochet d'annotation ; deux appels dans `client.js`, un paramètre passé par
`resume.js` ; le tampon `typedBy` du message, posé par `BaseClient.createUserMessage` et ajouté au
schéma ; une ligne au démarrage, la clé du schéma.

Qui a demandé la carte : le SDK ne garde de chaque crochet que sa raison et son motif de
correspondance, et `runtime.ts` enregistre tous les crochets sans motif. `runtime.ts` note donc,
par appel et dans l'ordre d'enregistrement (l'ordre du pli du SDK), la source de chaque crochet qui
rend `ask`. Un compte qui ne tombe pas juste, ou une source absente, donne `unknown`, que le juge
envoie toujours à son second étage.

Ce que le juge lit de la conversation, borné par `snotra.toolApprovalAutoMode.conversation`
(`answersMax`, `earlierUserMessagesMax`, `messageCharactersMax`) : les réponses que
`collectRetainedAnswers` garde sur la branche, puis celles du tour en pause, lues dans
`resolvedAskUserQuestions` du travail ; les tours tapés par la personne, seulement ceux qui portent
le tampon `typedBy` à son nom et au nom de la conversation de la ligne. Une ligne d'un déclencheur
n'a pas de tampon ; un message posté par `POST /api/messages/:conversationId` ou apporté par un
import perd le sien (`withoutServerRecords`) ; une copie d'une conversation partagée garde celui de
sa source, qui nomme une autre conversation ; aucune ne compte, ni les lignes écrites avant ce
tampon. Une requête par clé d'API que `readTurnKind` lit comme `user` compte comme la personne. La
lecture se fait une fois par run ; une consultation abandonnée n'attend pas sa fin. Une lecture en
échec donne des listes vides : le juge en sait moins et garde plus de cartes. Les sources notées
sont oubliées aux événements `Stop` et `StopFailure` du run.

Limite voulue : le SDK `v4.2.31-snotra.4` consulte l'arbitre quand on le lui passe ; sans le bloc
yaml, il n'en reçoit aucun, et toutes les cartes restent.

#### Scénario : le juge reçoit ce que la personne a tapé et l'appel

- Étant donné le mode auto allumé et un juge chargé
- Quand l'agent appelle `manage_env_mcp_coolify`, mis sous carte par la politique
- Alors le juge reçoit le texte tapé, `manage_env` et `coolify`, et son `allow` laisse passer
  l'appel ; sans crochet enregistré pour l'appel, la provenance est `unknown`

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« gives the judge what the person typed and the call, split into tool and server »)

#### Scénario : le juge lit les réponses aux cartes de question et les tours précédents

- Étant donné une branche où la personne a demandé « Supprime mes vieilles pages d'essai. »,
  puis répondu « essai-meteo et essai-quiz » à une carte de question, et une reprise où elle a
  répondu « non »
- Quand le juge est consulté, au tour suivant ou pendant la reprise
- Alors il reçoit ces réponses, question comprise, et le tour tapé avant ; une réponse ou un tour
  hors de la forme attendue est écarté, une lecture en échec lui donne des listes vides, et les
  bornes nommées gardent les dernières entrées, coupées par le début

Test : [`packages/api/src/snotra/toolApprovalConversation.snotra.spec.ts`](packages/api/src/snotra/toolApprovalConversation.snotra.spec.ts) (« gives the answers on the branch and the turns the person typed before this one » ; « adds the answers the paused turn received, single and batched, on a resume » ; « keeps the latest entries within the named bounds, each cut at its start » ; « reads this turn’s request from memory when it is not saved yet, and gives nothing on a failed read ») ; [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« gives the judge the answers and earlier turns the conversation holds, and only well-formed ones » ; « reads the conversation once per run, and gives the judge nothing once the call is aborted ») ; [`api/server/controllers/agents/client.test.js`](api/server/controllers/agents/client.test.js) (« lets the auto mode judge read this turn, the earlier turns and the answers of a fresh run (fork snotra) » ; « lets the auto mode judge read the answers a resumed turn received (fork snotra) ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« bounds what the judge reads of the conversation with named defaults »)

#### Scénario : seul un tour tapé par la personne, dans cette conversation, compte

- Étant donné des lignes écrites par un déclencheur, importées, copiées d'une autre conversation,
  écrites par quelqu'un d'autre, sans tampon ou au tampon mal formé
- Quand le juge est consulté
- Alors aucune ne va dans `earlierUserMessages` ; le message qu'une personne connectée envoie porte
  le tampon `typedBy`, celui d'un tour déclenché non ; un `typedBy` bien formé posté par la route
  des messages ou apporté par un import est retiré ; la demande du tour, même éditée, ne repart pas
  parmi les tours précédents

Test : [`packages/api/src/snotra/toolApprovalConversation.snotra.spec.ts`](packages/api/src/snotra/toolApprovalConversation.snotra.spec.ts) (« never counts a row a trigger, an import, a copy or someone else wrote » ; « stamps only a message a signed-in person sent » ; « never sends this turn’s request again as an earlier turn, the edited head included ») ; [`api/server/routes/__tests__/messages-get.spec.js`](api/server/routes/__tests__/messages-get.spec.js) (« drops a typedBy stamp a client posts, so the auto mode judge never reads it as typed here (fork snotra) ») ; [`api/server/utils/import/importers.spec.js`](api/server/utils/import/importers.spec.js) (« drops a typedBy stamp an import carries (fork snotra) ») ; [`api/app/clients/specs/BaseClient.test.js`](api/app/clients/specs/BaseClient.test.js) (« stamps the message a signed-in person sent with them and its conversation, never a triggered one (fork snotra) »)

#### Scénario : qui a demandé la carte est nommé comme le juge l'attend

- Étant donné la politique du yaml qui demande l'accord pour `write_report`, le crochet
  d'annotation et le module `./hooks/git-push-ask.mjs` qui le demandent pour
  `delete_canvas_mcp_canvas-drop`, et un crochet sans source
- Quand l'agent appelle ces outils dans le SDK installé
- Alors le juge reçoit `yaml`, puis `annotation` et `hook:git-push-ask` dans l'ordre du pli, puis
  `unknown` ; un nom de module hors de la forme attendue donne `unknown` ; un crochet posé
  directement sur le registre, dont la demande n'est pas notée, fait passer toutes les sources de
  l'appel à `unknown` ; à l'arrêt du run, les sources notées sont oubliées

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« names who asked for the card as the judge reads it, through the installed SDK » ; « names a hook module by its file name, and an odd name unknown » ; « names every source unknown when a hook asked outside the recorded ones » ; « forgets the recorded sources when the run stops »)

#### Scénario : tout autre verdict, une panne ou une réponse hors contrat gardent la carte

- Étant donné un juge qui rend `ask`, `judge_unavailable`, `unreadable_request`, qui lève, rend un
  verdict inconnu ou un `allow` qui porte une règle
- Quand l'arbitre le consulte
- Alors la carte s'affiche, avec son motif quand le juge en donne un ; une règle hors de la forme
  `R` suivi de deux chiffres est hors contrat, et ne va jamais dans le span

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« turns every other verdict into a card that says why » ; « keeps the card when the judge throws or answers nonsense » ; « keeps the card when the judge cites a rule outside the known form »)

#### Scénario : un span par décision, sans arguments ni motif

- Étant donné un appel dont un argument porte une valeur, et un juge qui rend un motif
- Quand le juge décide
- Alors un span `librechat.approval.judge` porte verdict, règle, étage, durée, provenance, outil et
  `sub` Logto, jamais l'argument ni le motif

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« leaves one span per decision, without the arguments nor the reason »)

#### Scénario : le plancher humain tient sous tous les noms de l'outil

- Étant donné `humanOnly: [mcp:*:get_env_values]`, une politique qui laisse tout passer et un juge
  qui rend `allow`
- Quand l'agent appelle `get_env_values_mcp_coolify`, ou la même instance sous un autre nom
  (`env_reader_mcp_coolify`, alias connu au départ ou ajouté par `addMCPToolAliases`)
- Alors les crochets de `buildHITLRunWiring` demandent l'accord, et `get_logs_mcp_coolify` non ;
  le crochet pose `requiresHuman`, et le SDK ne consulte pas le juge

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« keeps the card of a humanOnly tool called under another name, whatever the judge says », qui rougit sans l'enregistrement du crochet dans `runtime.ts` ; « asks with requiresHuman for a humanOnly pattern, and abstains otherwise »)

#### Scénario : l'interrupteur et la configuration

- Étant donné le mode auto éteint ou sans bloc yaml, un juge qui ne se charge pas, ou un motif
  `humanOnly` mal écrit
- Quand LibreChat démarre puis lance un tour
- Alors `buildHITLRunWiring` rend `{ enabled: true }` comme avant, et un appel mis sous carte
  s'arrête sur sa carte dans le SDK installé, même avec un juge chargé qui rend `allow` ; un motif
  mal écrit (`mcp:get_env_values`) est refusé au chargement du yaml

Test : [`packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts`](packages/api/src/snotra/toolApprovalAutoMode.snotra.spec.ts) (« passes the arbiter to the SDK only when the auto mode is on and its judge loaded » ; « pauses on the card through the installed SDK without the yaml block, even with a judge that allows », rouge avec le SDK `v4.2.31-snotra.3`, qui ignore l'arbitre ; « leaves no arbiter when the judge module cannot load: the cards stay as they are ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« refuses a humanOnly pattern that would match nothing »)

### Fonctionnalité : chaque personne n'atteint que les machines de son compte

Slug : devices-per-account

Décision d'Yvonnick (28/12) : chaque personne connecte ses machines aux relais de Snotra avec son
compte Logto, plusieurs machines nommées par compte, jamais la machine d'un autre compte. Le
relais tire le compte d'un appel d'un jeton que LibreChat signe, jamais d'un en-tête en clair : le
jeton de compte, signé avec la clé du Code API, lie la personne (`sub`, son identifiant LibreChat) et son compte Logto
(`logto_subject`) à l'audience des relais (`snotra-relay-account`, réglable par
`RELAY_ACCOUNT_JWT_AUDIENCE`), distincte de celle du Code API, pour la durée de vie du Code API au
plus. LibreChat d'origine ne connaît ni compte d'appareil ni nom de machine (relevé du 28/12).
Aucun réglage ni point d'extension ne suffisait : un en-tête du yaml ne sait ni signer un compte
ni le joindre à la demande d'état d'un environnement de code.

Le code vit dans [`packages/api/src/snotra/deviceAccounts.ts`](packages/api/src/snotra/deviceAccounts.ts)
(jeton de compte, résolution des gabarits, compte d'une demande d'état, nom de machine). Les
fichiers d'origine reçoivent des lignes d'appel : le jeton du Code API porte `logto_subject` et
prête sa clé ([`packages/api/src/auth/codeapi.ts`](packages/api/src/auth/codeapi.ts)), les
en-têtes MCP du yaml résolvent `{{LIBRECHAT_ACCOUNT_TOKEN}}` et `{{LIBRECHAT_BODY_DEVICENAME}}`
([`packages/api/src/utils/env.ts`](packages/api/src/utils/env.ts)), le corps d'un tour garde le nom de
machine ([`packages/api/src/mcp/request.ts`](packages/api/src/mcp/request.ts),
[`api/server/controllers/agents/request.js`](api/server/controllers/agents/request.js),
[`api/server/controllers/agents/resume.js`](api/server/controllers/agents/resume.js)), et la
demande d'état d'un environnement attaché joint le jeton de compte
([`packages/api/src/code/bridge.ts`](packages/api/src/code/bridge.ts),
[`packages/api/src/code/capabilities.ts`](packages/api/src/code/capabilities.ts),
[`packages/api/src/code/http.ts`](packages/api/src/code/http.ts),
[`api/server/services/ToolService.js`](api/server/services/ToolService.js),
[`packages/api/src/agents/chat/subagents.ts`](packages/api/src/agents/chat/subagents.ts)).

#### Scénario : un appel à un relais d'appareils porte le compte signé de la personne

- Étant donné un serveur MCP du yaml dont un en-tête vaut `{{LIBRECHAT_ACCOUNT_TOKEN}}`, et une personne connectée par Logto
- Quand un outil de ce serveur est appelé
- Alors l'en-tête porte un jeton signé pour l'audience des relais, avec l'identifiant de la personne et son compte Logto, valable cinq minutes au plus

Test : [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« resolves {{LIBRECHAT_ACCOUNT_TOKEN}} to a relay account token signed for the user and their Logto account ») ; [`packages/api/src/snotra/deviceAccounts.snotra.spec.ts`](packages/api/src/snotra/deviceAccounts.snotra.spec.ts) (« signs a short-lived relay account token binding the user and Logto account to the relay audience »)

#### Scénario : aucun jeton pour un compte vide, mal formé ou sans signature

- Étant donné une personne sans compte Logto, un compte qui n'a pas la forme d'un sujet Logto, ou la signature du Code API éteinte
- Quand un en-tête demande son jeton de compte
- Alors l'appel est refusé avec une erreur nommée, jamais un jeton vide ni un compte partagé

Test : [`packages/api/src/snotra/deviceAccounts.snotra.spec.ts`](packages/api/src/snotra/deviceAccounts.snotra.spec.ts) (« refuses, by name, a relay account token for a user without a Logto account or with a malformed one » ; « refuses a relay account token when Code API JWT signing is off, never an empty token ») ; [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« refuses by name a relay account token for a user without a Logto account »)

#### Scénario : un gabarit de personne jamais envoyé tel quel

- Étant donné un en-tête `{{LIBRECHAT_USER_OPENIDID}}` et une personne locale sans compte OpenID
- Quand l'appel part
- Alors l'en-tête est vide, jamais le gabarit littéral, qui mettrait en commun tous les comptes locaux ; un serveur MCP créé par une personne ne reçoit jamais de jeton de compte

Test : [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« never sends an unfilled user placeholder as its literal template for a known user » ; « never signs a relay account token for a user-created MCP server » ; « leaves both placeholders for a later pass when no user is known yet »)

#### Scénario : le panneau d'une machine nomme la machine du geste

- Étant donné un tour envoyé par le panneau de la machine `mac`
- Quand le tour arrive et quand il reprend
- Alors le corps MCP du tour et sa reprise portent `deviceName: mac`, que l'en-tête `{{LIBRECHAT_BODY_DEVICENAME}}` transmet ; un nom hors de la forme des machines du relais (deux-points, vide, plus de 32 caractères, autre chose qu'un texte) est écarté

Test : [`packages/api/src/mcp/__tests__/request.snotra.spec.ts`](packages/api/src/mcp/__tests__/request.snotra.spec.ts) (« carries the machine the panel names, so a device relay can route the gesture to it » ; « drops a machine name outside the device pattern ») ; [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« resolves the machine named by the panel through LIBRECHAT_BODY_DEVICENAME ») ; [`api/server/controllers/agents/__tests__/request.resumeMetadata.spec.js`](api/server/controllers/agents/__tests__/request.resumeMetadata.spec.js) (« carries the panel machine from /api/agents/chat/agents into the MCP runtime body and the resume metadata ») : ce test reste dans le fichier de l'amont, dont le harnais de simulations ne se recopie pas

#### Scénario : l'état d'un environnement attaché ne montre que les machines du compte

- Étant donné deux personnes connectées par Logto, chacune avec ses machines derrière le même relais de code
- Quand LibreChat demande l'état de l'environnement attaché pour chacune
- Alors la demande joint le jeton de compte en `x-code-owner-token`, jamais le compte en clair, et le cache d'état ne sert jamais à une personne l'état d'une autre ; le Code API signe aussi `logto_subject`

Test : [`packages/api/src/code/bridge.snotra.spec.ts`](packages/api/src/code/bridge.snotra.spec.ts) (« joins the signed account token in x-code-owner-token, never the account in clear, so the relay answers with that account’s machines only » ; « never serves one account the cached status of another ») ; [`packages/api/src/code/capabilities.owner.snotra.spec.ts`](packages/api/src/code/capabilities.owner.snotra.spec.ts) (« asks the relay for the calling account’s machines, and keeps that account on the context for later probes ») ; [`packages/api/src/snotra/deviceAccounts.snotra.spec.ts`](packages/api/src/snotra/deviceAccounts.snotra.spec.ts) (« signs the Logto account of an OpenID user as logto_subject in the Code API token, so the code relay routes to that account only »)

#### Scénario : seuls les serveurs du yaml qui écrivent le gabarit reçoivent le jeton

- Étant donné un serveur MCP créé par une personne (rangé en base) ou apporté par un Agent Plugin, dont un en-tête vaut `{{LIBRECHAT_ACCOUNT_TOKEN}}`
- Quand l'appel part
- Alors l'en-tête garde le gabarit tel quel : aucun jeton n'est signé pour lui

Test : [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« never signs a relay account token for a user-created MCP server » ; « never signs a relay account token for a server stored in the database or brought by an Agent Plugin »)

#### Scénario : le jeton de compte ne part que dans un en-tête

- Étant donné un serveur du yaml qui écrit `{{LIBRECHAT_ACCOUNT_TOKEN}}` dans son `url`, ses `args`, son `env`, son `oauth` ou ses `oauth_headers`
- Quand l'appel part
- Alors le gabarit y reste tel quel, sans jeton : une URL finit dans les journaux d'accès, des `args` dans la liste des processus, et `env`, `oauth` et `oauth_headers` vont à d'autres que le relais ; seul un en-tête de la requête MCP reçoit le jeton signé

Test : [`packages/api/src/utils/env.accountToken.snotra.spec.ts`](packages/api/src/utils/env.accountToken.snotra.spec.ts) (« signs the account token in headers only, never in a url, args, env, oauth or oauth_headers »)

#### Scénario : l'accord donné à un outil du relais tient d'un appel à l'autre

- Étant donné un relais d'appareils dont un en-tête vaut `{{LIBRECHAT_ACCOUNT_TOKEN}}`
- Quand l'autorité d'accord de ses outils se calcule deux fois de suite pour la même personne
- Alors elle vaut la même chose : le jeton de compte, neuf à chaque appel, est masqué comme un porteur renouvelable ; une autre personne obtient une autre autorité, et le calcul ne signe rien, même signature du Code API éteinte

Test : [`packages/api/src/mcp/approval.accountToken.snotra.spec.ts`](packages/api/src/mcp/approval.accountToken.snotra.spec.ts) (« gives the same authority on two successive computations, whatever the account token » ; « still binds the account: another person gets another authority » ; « computes the authority without signing, so it holds when Code API signing is off »)

Limites. Le jeton part vers tout serveur du yaml dont un en-tête écrit
`{{LIBRECHAT_ACCOUNT_TOKEN}}`, et il ouvre, cinq minutes, les machines de la personne auprès de
tout service qui accepte l'audience `snotra-relay-account` : ce gabarit ne s'écrit que sur un
relais d'appareils de Snotra. Aucune liste de serveurs autorisés ne le garde ; le yaml est écrit
par l'administrateur, et la prod a deux utilisateurs. Effet de bord sur l'amont : pour tout
serveur du yaml et dans tous ses champs, un gabarit `{{LIBRECHAT_USER_*}}` que la personne ne
remplit pas devient vide au lieu de partir tel quel. Un serveur dont un en-tête porte le gabarit
ne peut pas recevoir d'autorisation d'exécution sans personne (`consent_unavailable`, lu dans
`agents/authority/configuration.ts`, non joué) : une tâche planifiée n'atteint pas les machines.

#### Scénario : la demande d'état part sans jeton quand aucun ne peut se signer

- Étant donné la signature du Code API éteinte, un compte Logto mal formé ou une personne sans identifiant
- Quand LibreChat demande l'état de l'environnement attaché
- Alors la demande part sans `x-code-owner-token`, comme avant ce patch, et la sonde d'état répond ; c'est le relais qui décide de ce qu'une demande sans jeton peut voir

Test : [`packages/api/src/snotra/deviceAccounts.snotra.spec.ts`](packages/api/src/snotra/deviceAccounts.snotra.spec.ts) (« sends a code relay status request without an account token when none can be signed, never failing it ») ; [`packages/api/src/code/capabilities.owner.snotra.spec.ts`](packages/api/src/code/capabilities.owner.snotra.spec.ts) (« keeps the status probe working without an account token when Code API signing is off »)

Non vérifié : le parcours complet avec les relais de Snotra et deux comptes réels, à jouer dans la recette de SnotraDev sur VM.

### Fonctionnalité : le `bash_tool` d'un projet attaché dit qu'il n'expose aucun outil de l'agent

Slug : attached-bash-no-agent-tools

Le 31/12/2026, l'agent SRE a lancé un outil de l'agent comme une commande shell dans `bash_tool`
et a reçu « command not found ». Le fork du SDK le dit dans la description de `bash_tool`, mais
LibreChat écrit lui-même celle d'un projet attaché : elle reprend la phrase ici.

Limite assumée : la phrase va dans la description du champ `command`, pas dans celle de l'outil,
qui touche déjà la longueur indicative de 1024 caractères gardée par `tools.spec.ts`.

#### Scénario : le champ `command` d'un projet attaché nomme `run_tools_with_bash`

- Étant donné un agent avec un projet attaché, avec ou sans worktrees liés
- Quand le modèle reçoit le schéma de `bash_tool`
- Alors la description de `command` dit que l'outil n'expose aucun outil de l'agent, et que pour
  appeler des outils depuis un script, il faut `run_tools_with_bash` quand il est proposé

Test : [`packages/api/src/snotra/attachedBashNoAgentTools.snotra.spec.ts`](packages/api/src/snotra/attachedBashNoAgentTools.snotra.spec.ts) (« the command description names run_tools_with_bash for scripts that call tools »)

### Fonctionnalité : l'agent SRE pousse son commit testé, avec le jeton GitHub de la personne

Slug : sre-git-push

Tranche 1 de `docs/reference/spec-sre-depot-git.md` de Snotra, et la part du fork de la tranche 5
de `docs/reference/spec-sandbox-gate-snotra.md` (« Jeton par compte ») : l'exécuteur de Snotra
pousse vers une branche `sre/<sujet>`, vers `dev` (fusion faite dans le bac), ou vers `main` pour
la mise en prod, le commit testé dans le bac quand le corps de `/exec` porte `git_push`, avec le
jeton GitHub de la personne et ses dépôts rattachés (`github_token`, `github_repositories`),
qu'il garde hors du bac. LibreChat d'origine n'a ni champ pour ce jeton
ni liste d'agents qui peuvent pousser ; et `bash_tool` recopie dans le corps tout argument du
modèle, qu'un schéma JSON ne retire pas : sans ce patch, tout agent pourrait envoyer `git_push`.
Un crochet d'approbation du yaml peut refuser un appel, mais il ne peut ni ajouter le jeton au
corps ni retirer un champ : il fallait le patch.

Le code vit dans [`packages/api/src/snotra/gitPush.ts`](packages/api/src/snotra/gitPush.ts)
(paramètres d'hôte, schéma de `git_push`) et
[`packages/api/src/snotra/gitHubCredentials.ts`](packages/api/src/snotra/gitHubCredentials.ts)
(route du jeton), [`client/src/snotra/GitHubCredentials.tsx`](client/src/snotra/GitHubCredentials.tsx)
(ligne du compte). Lignes d'appel : [`api/server/services/ToolService.js`](api/server/services/ToolService.js)
et [`api/app/clients/tools/util/handleTools.js`](api/app/clients/tools/util/handleTools.js) (paramètres
de `bash_tool` et `execute_code`), [`packages/api/src/agents/run.ts`](packages/api/src/agents/run.ts) et
[`packages/api/src/agents/initialize.ts`](packages/api/src/agents/initialize.ts) (schéma vu par le
modèle), [`api/server/index.js`](api/server/index.js) (route),
[`client/src/components/Nav/Settings/registry.tsx`](client/src/components/Nav/Settings/registry.tsx)
(réglages du compte). Réglage : `snotra.gitPush.agentIds`.

Limites assumées : le schéma gagne `git_push` sur `bash_tool`, l'outil que le modèle reçoit ; le
`execute_code` d'origine n'est plus proposé au modèle. Le push part en un seul appel, sans carte
d'accord (décision Snotra du 01/01) : le crochet peut toujours le refuser. Un `bash_tool` d'un
projet attaché (le PC) et `run_tools_with_bash` ne reçoivent pas ces champs. La route du jeton n'a
pas de limiteur de débit : le fork n'en a pas de prêt pour une route de réglage du compte (ceux de
`api/server/middleware/limiters` visent la connexion, les messages, les imports, les partages), la
route des clés de fournisseur (`/api/keys`), de même nature, n'en a pas non plus ; chaque écriture
est bornée par la session, la forme du jeton et le plafond de 20 dépôts.

Le SDK : ce patch tient seul avec le SDK épinglé (`v4.2.31-snotra.5`). L'hôte retire `git_push`
des agents hors liste (un paramètre d'hôte `undefined` écrase l'argument du modèle et sort du
JSON), et sa permission pour un agent listé est le symbole
`Symbol.for('librechat.snotra.gitPushAllowed')`, que `JSON.stringify` ignore : rien d'autre
n'arrive dans le corps. Le fork du SDK, à partir de `v4.2.31-snotra.6`, lit ce symbole et retire
lui-même `git_push`, `github_token` et `github_repositories` écrits par le modèle : une seconde
barrière. Ordre des pushs : la branche `snotra` du SDK, puis son étiquette `v4.2.31-snotra.6` (la
release construit l'archive), puis un commit d'ici qui épingle l'archive (`overrides` de
`package.json`, puis `npm install --package-lock-only` pour l'empreinte de la release), puis la
branche `snotra` d'ici. Cet épinglage n'est pas encore fait : l'empreinte n'existe qu'une fois la
release construite, et un verrou qui ne suit pas `package.json` casse `npm ci`. Si cette branche
part avant le SDK, rien ne casse : elle tourne sur `snotra.5`, avec la seule barrière de l'hôte.

#### Scénario : seul un agent de la liste fait partir `git_push`

- Étant donné `snotra.gitPush.agentIds` qui nomme l'agent SRE, et un exécuteur (un vrai serveur HTTP local dans le test) derrière le `bash_tool` du SDK installé
- Quand le modèle écrit `git_push` (`repository`, `branch`, `commit`, `directory`) dans son appel, en un seul appel
- Alors le corps de `/exec` porte ce `git_push` pour l'agent SRE, et ne le porte pas pour un autre agent, ni pour aucun agent sans la clé `snotra.gitPush`

- Et le corps ne porte aucun drapeau de permission, quel que soit l'agent ; l'agent pris en compte est celui dont les outils se chargent, pas l'agent principal de la conversation

Test : [`api/server/services/__tests__/ToolService.gitPush.snotra.spec.js`](api/server/services/__tests__/ToolService.gitPush.snotra.spec.js) (« sends the git_push of the listed agent, with the saved token and repositories » ; « drops the git_push of an agent outside the list, even when the main agent is listed »), par `loadToolsForExecution` et le `bash_tool` du SDK installé, rouge si l'étalement manque ou s'il prend l'agent principal ; [`api/app/clients/tools/util/handleTools.gitPush.snotra.test.js`](api/app/clients/tools/util/handleTools.gitPush.snotra.test.js) (mêmes noms), par `loadTools` et le `execute_code` du SDK ; [`packages/api/src/snotra/gitPush.snotra.spec.ts`](packages/api/src/snotra/gitPush.snotra.spec.ts) (« sends to /exec the git_push written by a listed agent » ; « sends no permission flag to /exec, only the fields the executor reads » ; « drops the git_push written by an agent outside the list », rouge sans le patch avec le SDK `v4.2.31-snotra.5` : le champ partait ; « drops git_push for every agent when snotra.gitPush is not set ») ; [`packages/data-provider/src/snotra/config.spec.ts`](packages/data-provider/src/snotra/config.spec.ts) (« keeps the agents it is given » ; « refuses an empty list, an empty id or an unknown key ») ; le push vers GitHub : non vérifié ici (exécuteur de Snotra)

#### Scénario : le modèle de l'agent SRE connaît `git_push`

- Étant donné le même réglage
- Quand `createRun` prépare les outils de l'agent SRE, puis ceux d'un autre agent
- Alors le `bash_tool` de l'agent SRE déclare `git_push` (dépôt, branche, commit et dossier, tout en un seul appel ; aucun champ d'aperçu à recopier), celui de l'autre agent reste tel quel

Test : [`packages/api/src/snotra/gitPush.run.snotra.spec.ts`](packages/api/src/snotra/gitPush.run.snotra.spec.ts) (« hands the graph a bash_tool with git_push for the agent of snotra.gitPush.agentIds » ; « hands the graph the bash_tool unchanged for another agent ») ; [`packages/api/src/snotra/gitPush.snotra.spec.ts`](packages/api/src/snotra/gitPush.snotra.spec.ts) (« declares git_push on the bash_tool of a listed agent, and nowhere else » ; « asks for the four fields the executor reads, and no preview field »)

#### Scénario : l'agent SRE peut viser `dev`, `main` ou une branche `sre/<sujet>`, et aucune autre

- Étant donné le `bash_tool` que voit le modèle de l'agent SRE
- Quand on confronte le motif de `git_push.branch` à des noms de branche
- Alors `dev`, `main`, `sre/x` et `sre/fix-relay` passent ; `Dev`, `dev/x`, `snotra`, `mainline`, `main/x`, `origin/main`, `xmain`, `sre/`, `sre/Fix` et `x/sre/y` sont refusés (le motif est ancré au début comme à la fin)
- Et la description dit qu'un seul appel suffit (l'exécuteur vérifie les objets et pousse, sans carte), qu'une avance rapide est requise sur `dev` comme sur `main`, et que `main` vaut mise en prod, et que vers `sre/<sujet>` le commit descend de `origin/dev` et porte au moins un commit au-dessus

Le motif du schéma guide le modèle ; ce qui tient vraiment, c'est l'exécuteur de Snotra (le `dev` de
Snotra, `docs/reference/spec-sre-depot-git.md`) : il refuse vers `dev` et vers `main` tout push qui
n'est pas une avance rapide. Le fork du SDK ne recopie pas le motif (`src/snotra/gitPushWireFields.ts`
ne lit que le nom du champ) : rien à y changer. Ordre : le lot de Snotra d'abord ; ce patch seul ne
pousse rien de plus, un exécuteur ancien refuse `dev` et `main`.

Test : [`packages/api/src/snotra/gitPush.snotra.spec.ts`](packages/api/src/snotra/gitPush.snotra.spec.ts) (« lets the SRE agent name dev, main or sre/<topic> as the branch, and no other », rouge avant le patch : `dev` refusé) ; « tells the model one call, no card, and a fast-forward on dev and main » ; le push vers `dev` et vers `main` sur GitHub : non vérifié ici

#### Scénario : le jeton saisi dans le compte part avec chaque appel du bac, jamais celui du modèle

- Étant donné une personne qui a enregistré un jeton et ses dépôts dans son compte
- Quand un de ses agents lance `bash_tool` ou `execute_code`
- Alors le corps de `/exec` porte son jeton et ses dépôts ; un jeton ou des dépôts écrits par le modèle ne partent jamais ; un jeton enregistré hors forme, ou un stockage illisible, fait partir l'appel sans jeton
- Et `run_tools_with_bash` ne reçoit ni le jeton, ni les dépôts, ni la permission de pousser

Test : [`packages/api/src/snotra/gitPush.snotra.spec.ts`](packages/api/src/snotra/gitPush.snotra.spec.ts) (« sends the token and repositories saved in the person account, for any agent » ; « never sends a token or repositories written by the model » ; « sends nothing when the saved token or repositories are out of shape » ; « sends nothing, and fails no call, when the store cannot be read ») ; [`api/server/services/__tests__/ToolService.gitPush.snotra.spec.js`](api/server/services/__tests__/ToolService.gitPush.snotra.spec.js) (« gives run_tools_with_bash neither the token nor the push permission », qui lit les arguments remis à `createContextProgrammaticBashTool` ; l'appel qu'il envoie à l'exécuteur n'est pas lu)

#### Scénario : la personne enregistre, voit et retire son jeton GitHub

- Étant donné la page « Compte » des réglages
- Quand la personne saisit un jeton et ses dépôts, puis enregistre ; ou retire un jeton enregistré
- Alors le jeton est gardé chiffré à son nom, derrière la session ; la ligne dit son état (aucun, enregistré, incomplet, illisible), quels dépôts il couvre, et ne le renvoie jamais ; le champ des dépôts est prérempli ; « Retirer » paraît dès qu'une valeur existe ; un jeton ou un dépôt hors de la forme de l'exécuteur est refusé avec sa raison, et rien n'est enregistré ; un stockage en échec répond une erreur, jamais un succès, et ne laisse pas de nouveau jeton sans ses dépôts ; une lecture en échec s'affiche comme telle, jamais comme « aucun jeton »

Test : [`api/server/routes/__tests__/snotraGitHubCredentials.spec.js`](api/server/routes/__tests__/snotraGitHubCredentials.spec.js) (« refuses every verb without a session, and touches no stored value », rouge si le routeur perd `requireJwtAuth`, remplacé dans le test par un substitut qui exige un en-tête ; « stores the token encrypted, reads it back as saved, and never returns it », avec le vrai `PluginService` et son vrai chiffrement sur un stockage en mémoire) ; [`packages/api/src/snotra/gitHubCredentials.snotra.spec.ts`](packages/api/src/snotra/gitHubCredentials.snotra.spec.ts) (« tells nothing saved, a half-saved pair and an unreadable store apart » ; « refuses a token or repositories out of the executor shapes, and saves nothing » ; « writes no token when the repositories are not saved, and answers an error » ; « answers an error, never a success, when the token or a removal is not saved ») ; [`client/src/snotra/GitHubCredentials.spec.tsx`](client/src/snotra/GitHubCredentials.spec.tsx) (« shows the attached repositories of a saved token, and removes it » ; « says a half-saved token is incomplete, prefills its repositories and offers to remove it » ; « says the saved token cannot be read, and offers to remove it » ; « says the state could not be loaded when the read fails, never « no token » » ; « says the token was refused, and keeps what was typed ») ; non joué en navigateur

### Fonctionnalité : la portée `agent-user` est réservée aux agents que le yaml nomme

Slug : sre-espace-persistant

Tranche 2 de `docs/reference/spec-sre-depot-git.md` de Snotra (écart #1922) : l'agent SRE garde
son clone et ses dépendances d'une conversation à l'autre dans la portée `agent-user`, et tout
autre agent reste en `conversation`. LibreChat d'origine n'a qu'une liste pour tout le
déploiement, `endpoints.agents.statefulCodeSessions.allowedEnvironments` ; le client choisit la
portée d'un agent neuf par `resolveStatefulCodeEnvironment` : la préférence du compte si elle est
permise, sinon la première portée permise dans l'ordre fixe `user`, `agent-user`,
`conversation`. Permettre `agent-user` pour un seul agent en ferait donc le défaut de tout agent
neuf d'un compte sans préférence, et aucune clé ne fixe ce défaut : il fallait le patch.

Réglage : `snotra.statefulCode.agentUserAgentIds`, liste non vide d'identifiants d'agents,
schéma strict. Avec elle, `agent-user` n'est proposé, enregistré ni exécuté que pour ces agents ;
un agent neuf, qui n'a pas encore d'identifiant, ne l'est jamais. Sans elle, le comportement
d'origine tient. La liste du déploiement garde le dernier mot : la clé ne rend `agent-user` à
aucun agent si `allowedEnvironments` ne la permet pas.

Le code vit dans
[`packages/data-provider/src/snotra/statefulCode.ts`](packages/data-provider/src/snotra/statefulCode.ts)
(schéma, portées permises d'un agent, défaut d'un agent neuf). Lignes d'appel : au serveur,
[`packages/api/src/agents/workspace.ts`](packages/api/src/agents/workspace.ts)
(`validateStatefulCodeEnvironment` reçoit l'identifiant de l'agent : création, mise à jour,
duplication et restauration d'une version), [`api/server/controllers/agents/v1.js`](api/server/controllers/agents/v1.js)
(identifiant d'une copie ou d'une version restaurée),
[`packages/api/src/code/agent.ts`](packages/api/src/code/agent.ts) (`resolveAgentCodeFlags`
refuse à l'exécution un agent hors liste en `agent-user`, lu par `withRequestCodeInputs`),
[`packages/api/src/agents/initialize.ts`](packages/api/src/agents/initialize.ts) (même règle au
démarrage d'un tour), [`api/server/routes/config.js`](api/server/routes/config.js) (la liste part au
client sous `statefulCodeAgentUserAgentIds`) ; au client,
[`client/src/components/SidePanel/Agents/AgentPanel.tsx`](client/src/components/SidePanel/Agents/AgentPanel.tsx)
(défaut d'un agent neuf),
[`client/src/components/SidePanel/Agents/Code/Settings.tsx`](client/src/components/SidePanel/Agents/Code/Settings.tsx)
(portées proposées à l'agent ouvert),
[`client/src/components/Nav/Settings/StatefulWorkspaceDefault.tsx`](client/src/components/Nav/Settings/StatefulWorkspaceDefault.tsx)
(préférence du compte, qui ne vaut que pour un agent neuf),
[`client/src/snotra/statefulCodeAgentUser.ts`](client/src/snotra/statefulCodeAgentUser.ts) (la liste
lue dans la configuration de démarrage) ; la préférence du compte est aussi refusée au serveur,
[`packages/api/src/user/preferences.ts`](packages/api/src/user/preferences.ts).

Limites assumées : un agent de la liste se crée d'abord dans une autre portée, puis passe en
`agent-user` par une mise à jour, son identifiant n'existant qu'après la création. Un agent déjà
enregistré en `agent-user` et retiré de la liste garde sa fiche, mais chaque tour est refusé
avant le chargement de ses outils ; une modification qui ne touche pas à sa portée reste permise,
comme l'origine le fait quand la liste du déploiement se resserre. Les identifiants de la liste
partent dans la configuration de démarrage : ce ne sont pas des secrets, ils figurent déjà dans
les adresses des agents.

Dupliquer un agent de la liste pendant qu'il est en `agent-user` répond 403 : la copie reçoit un
identifiant neuf, hors liste, et le fork ne la ramène pas en `conversation`. Il faut d'abord
repasser la fiche dans une autre portée, ou dupliquer puis régler la copie. Tant que la
configuration de démarrage n'est pas chargée, le client ne propose `agent-user` à aucun agent et
un agent neuf prend `conversation` ; une fois chargée sans `snotra.statefulCode`, l'origine
reprend. Un agent de la liste lancé comme nœud parallèle porte un identifiant suffixé `____N` :
la garde retire ce suffixe avant de comparer, c'est la même fiche, et elle tourne en
`agent-user`. La préférence du compte `agent-user` est refusée (403) quand la liste existe, car
elle ne vaut que pour un agent neuf ; une préférence `agent-user` enregistrée avant reste
affichée, grisée, comme l'origine affiche une préférence que le déploiement ne permet plus.

La clé ne retient que `agent-user`. Si `allowedEnvironments` permet aussi `user`, un agent neuf
d'un compte sans préférence prend `user` (le premier de l'ordre fixe), pas `conversation` : un
espace avec état partagé entre toutes les conversations du compte. Un déploiement qui veut
`conversation` par défaut ne liste donc pas `user`.

#### Scénario : un agent neuf reste en `conversation`

- Étant donné `allowedEnvironments` qui permet `agent-user` et `conversation`, et `snotra.statefulCode.agentUserAgentIds` qui nomme l'agent SRE
- Quand une personne, avec ou sans préférence de compte, crée un agent et active les sessions avec état
- Alors l'agent prend `conversation`, `agent-user` ne lui est pas proposé, et l'écran « Espace par défaut » du compte ne le propose pas non plus

Test : [`client/src/snotra/StatefulCodeAgentUser.spec.tsx`](client/src/snotra/StatefulCodeAgentUser.spec.tsx) (« keeps a new agent in conversation when it turns stateful sessions on », rouge sans le patch : l'agent prenait `agent-user` ; « starts on conversation and never offers agent-user » ; « offers agent-user to no agent, and keeps a new agent in conversation », quand la configuration de démarrage n'est pas chargée) ; [`client/src/components/SidePanel/Agents/AgentPanel.test.tsx`](client/src/components/SidePanel/Agents/AgentPanel.test.tsx) (« keeps conversation when the yaml reserves agent-user » ; « keeps conversation while the startup config loads », rouges si le panneau lit la liste d'origine) ; [`packages/api/src/snotra/statefulCode.snotra.spec.ts`](packages/api/src/snotra/statefulCode.snotra.spec.ts) (« refuses agent-user when the yaml reserves it, since the default applies to new agents », la préférence du compte au serveur) ; [`packages/data-provider/src/snotra/statefulCode.snotra.spec.ts`](packages/data-provider/src/snotra/statefulCode.snotra.spec.ts) (« keeps a new agent in conversation when agent-user is reserved, whatever the preference » ; « gives agent-user, as upstream does, when no agent is reserved ») ; [`api/server/routes/__tests__/config.spec.js`](api/server/routes/__tests__/config.spec.js) (« sends the agents reserved to agent-user, and nothing when the yaml lists none ») ; non joué en navigateur

#### Scénario : le serveur refuse d'enregistrer un agent hors liste en `agent-user`

- Étant donné le même réglage
- Quand une requête crée un agent en `agent-user`, ou fait passer en `agent-user` un agent hors liste
- Alors la route répond 403 et n'enregistre rien ; l'agent SRE, lui, passe en `agent-user` ; un agent neuf en `conversation` se crée toujours

Test : [`api/server/controllers/agents/v1.statefulCode.snotra.spec.js`](api/server/controllers/agents/v1.statefulCode.snotra.spec.js) (« refuses a new agent in agent-user and saves nothing » et « refuses to move an agent outside the list to agent-user », rouges sans le patch : 201 et 200 ; « moves the listed agent to agent-user » ; « restores a version in agent-user for the listed agent only », rouge si la restauration ne passe pas l'identifiant ; « refuses to duplicate the listed agent while it runs in agent-user: the copy has a new id »), par HTTP, les vrais gestionnaires des routes et une base en mémoire ; [`packages/api/src/snotra/statefulCode.snotra.spec.ts`](packages/api/src/snotra/statefulCode.snotra.spec.ts) (« refuses a new agent, which has no id in the list yet » ; « reads the id of the agent being updated ») ; [`packages/data-provider/src/snotra/statefulCode.snotra.spec.ts`](packages/data-provider/src/snotra/statefulCode.snotra.spec.ts) (« refuses an empty list, an empty id or an unknown key »)

#### Scénario : le serveur refuse d'exécuter un agent hors liste en `agent-user`

- Étant donné un agent enregistré en `agent-user` qui n'est pas, ou plus, dans la liste
- Quand un tour de conversation le lance
- Alors le tour s'arrête avec l'erreur de portée non permise avant le chargement de ses outils ; l'agent SRE, lui, tourne sur la route avec état

Test : [`packages/api/src/snotra/statefulCode.run.snotra.spec.ts`](packages/api/src/snotra/statefulCode.run.snotra.spec.ts) (« stops before any tool loads when the agent is not in the list », rouge sans le patch ; « runs the listed agent on the stateful route »), par le vrai `initializeAgent` ; [`packages/api/src/snotra/statefulCode.snotra.spec.ts`](packages/api/src/snotra/statefulCode.snotra.spec.ts) (« refuses an agent saved in agent-user before the list left it out », par `withRequestCodeInputs`, la ligne d'appel des chargeurs d'outils ; « runs the listed agent as a parallel node, whose id carries a ____N suffix »)
### Fonctionnalité : la description de `tool_search` ne change plus quand un outil est découvert

Slug : stable-deferred-listing

`finalizeAgentInput` ajoute à la description de `tool_search` la liste des outils différés que le modèle peut y chercher (`getDeferredToolsListing` du SDK, dans `packages/api/src/agents/run.ts`). Or `createRun` lie, à partir du tour qui suit une découverte, chaque outil qu'un résultat de `tool_search` a trouvé, en écrivant `defer_loading: false` sur son entrée de registre — c'est le même objet que sa définition (`overrideDeferLoadingForDiscoveredTools`). L'outil trouvé sortait donc de la liste, la description changeait d'un tour à l'autre, et le cache de prompt du boîtier ne tenait plus : mesuré au tour 1 et au tour 2 de la conversation de l'agent SRE avec Qwen4, 60 000 à 85 000 jetons relus par tour. La liste doit nommer les outils de l'agent tels qu'ils ont été configurés, pour rester la même d'un tour à l'autre tant que les outils de l'agent ne changent pas ; un outil que la conversation a trouvé s'appelle directement ensuite, ce qui n'a rien à voir avec la liste, et la recherche du SDK le retrouve encore par son nom et dit qu'il est déjà disponible (`tool-search-discovered`).

Le fork calcule donc la liste depuis une copie du registre où `defer_loading` est remis à vrai pour les seuls outils que `configuredToolState` (l'état d'origine que `createRun` garde déjà pour le cache de prompt) note différés. Les copies portent le drapeau, jamais les objets du registre, que le run partage avec le graphe et qui portent l'état lié. L'état d'origine voyage sur l'entrée de l'agent (`configuredToolState`, champ structurel comme `graphTools` juste au-dessus), pour que `finalizeAgentInput` le lise là où le graphe construit le catalogue : chaque agent et chaque sous-agent lit le registre du sien. Un outil ajouté pendant la conversation (`appended`) n'a jamais été différé, et un nom qui n'est plus au registre (son serveur absent ce tour-là) reste dehors : la liste ne change pas plus qu'avant. Le catalogue vit dans [`packages/api/src/snotra/deferredToolListing.ts`](packages/api/src/snotra/deferredToolListing.ts) ; ligne d'appel : [`packages/api/src/agents/run.ts`](packages/api/src/agents/run.ts) (l'import du listing du SDK cède sa place, `finalizeAgentInput` lit le catalogue, `buildAgentInput` pose l'état d'origine sur l'entrée).

#### Scénario : la description du tour 2 est celle du tour 1

- Étant donné un agent dont trois outils sont différés (`coolify` : deux, `memos` : un), et un historique où un résultat de `tool_search` a trouvé `manage_service_mcp_coolify`
- Quand le run se construit, une fois sans historique, une fois avec
- Alors les deux tours reçoivent la même description de `tool_search`, qui nomme les trois outils différés comme à l'origine

Test : [`packages/api/src/snotra/deferredToolListing.run.snotra.spec.ts`](packages/api/src/snotra/deferredToolListing.run.snotra.spec.ts) (« names the same deferred tools once a tool_search result found one », rouge sans le patch : le tour 2 recevait « coolify: get_logs(…) », sans l'outil trouvé) ; « keeps the discovered tool in the listing, still to be searched by name » ; par le vrai `createRun`, seul `Run.create` est bouchonné pour lire les entrées remises au graphe ; prod : non vérifié, après la mise en service relancer la conversation de l'agent SRE et regarder les jetons du tour suivant une découverte

#### Scénario : l'outil découvert reste appelable directement

- Étant donné le même historique avec un outil trouvé
- Quand le run se construit
- Alors l'entrée du registre porte toujours `defer_loading: false`, et la définition à laquelle le modèle est lié aussi ; la copie que la liste lit est jetée

Test : [`packages/api/src/snotra/deferredToolListing.run.snotra.spec.ts`](packages/api/src/snotra/deferredToolListing.run.snotra.spec.ts) (« leaves the agent’s own registry as it was configured ») ; [`packages/api/src/agents/deferral.spec.ts`](packages/api/src/agents/deferral.spec.ts) (« rejoins an already-deferred MCP tool a later pass split from its registry entry ») ; non vérifié en prod : après la mise en service, appeler directement un outil trouvé à un tour précédent
