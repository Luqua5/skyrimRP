/**
 * types/mp.d.ts — Description de l'API `mp` du serveur skymp, en français.
 *
 * À QUOI ÇA SERT
 *   Le serveur skymp crée un objet global `mp` pour le gamemode, mais skymp ne
 *   fournit aucune description de cet objet. Ce fichier la donne à VS Code :
 *   autocomplétion quand tu tapes `mp.`, doc au survol, et alertes si tu te
 *   trompes de nom ou d'arguments. Il ne change RIEN au fonctionnement du
 *   serveur : il n'est jamais exécuté.
 *
 * ORIGINE
 *   Traduit et adapté de `skymp/gamemode/types/mp.d.ts` du projet
 *   skymp-heavy-rp (https://github.com/vinicius3232/skymp-heavy-rp),
 *   licence AGPL-3.0-or-later. Ce fichier dérivé reste donc sous AGPL-3.0.
 *   Adaptations : traduction, retrait des références à leur projet, retrait de
 *   `onUiEvent` (n'existe pas dans skymp), ajout des événements manquants.
 *   Vérifié contre skymp commit 2849e676 (ScampServer.cpp et
 *   gamemode_events/*.cpp).
 *
 * FIABILITÉ — chaque élément porte une étiquette :
 *   [DOC]  Décrit dans la documentation officielle de skymp. Fiable.
 *   [CODE] Vérifié dans le code C++ de skymp. La fonction existe, mais le
 *          détail du comportement peut ne pas être documenté.
 *   [TEST] Utilisé dans les tests officiels de skymp (misc/tests/).
 *   [OBS]  Déduit de l'usage par skymp-heavy-rp. Observé, pas garanti : peut
 *          changer sans prévenir dans une mise à jour de skymp.
 */

/**
 * FormID 32 bits : l'identifiant d'un objet du jeu.
 * Les acteurs des joueurs ont des FormID à partir de 0xff000000.
 */
type FormId = number;

/**
 * Identifiant texte d'un form, au format `"<hex>:<nomDuPlugin>"`
 * (ex : `"162e2:Skyrim.esm"`). C'est la façon stable de désigner un objet
 * entre serveur et client : le FormID numérique, lui, dépend de l'ordre de
 * chargement des esp.
 */
type FormDesc = string;

/** Position, rotation et cellule d'un objet. Propriété `locationalData`. */
interface LocationalData {
  pos: [number, number, number];
  rot: [number, number, number];
  cellOrWorldDesc: FormDesc;
}

/** Valeur qui peut passer vers Papyrus. Papyrus n'a pas de types riches. */
type PapyrusValue = string | number | boolean | null | PapyrusObject | PapyrusValue[];

/**
 * Référence à un objet Papyrus.
 *   `{ type: "form", desc }` : un objet placé dans le monde (acteur, coffre...).
 *   `{ type: "espm", desc }` : un objet de base des esp (épée, potion...).
 *   [TEST] misc/tests/test_onPapyrusEvent_OnItemAdded.js
 */
interface PapyrusObject {
  type: string;
  desc: FormDesc;
}

/** [DOC] Options de `mp.makeProperty`. */
interface MakePropertyOptions {
  /** Si false, `updateOwner` ne s'exécute jamais : le joueur lui-même ne voit pas la valeur. */
  isVisibleByOwner: boolean;
  /** Si false, `updateNeighbor` ne s'exécute jamais : les joueurs proches ne voient pas la valeur. */
  isVisibleByNeighbors: boolean;
  /**
   * Corps de fonction JS exécuté CHEZ LE CLIENT du propriétaire, à chaque mise
   * à jour. C'est un texte, pas une fonction : il est envoyé au client et
   * exécuté là-bas, donc il n'a accès à AUCUNE variable du serveur. À
   * l'intérieur, tu as `ctx` (voir ClientCtx).
   */
  updateOwner: string;
  /** Comme `updateOwner`, mais exécuté chez chaque joueur proche (voisin). */
  updateNeighbor: string;
  /**
   * [CODE] Optionnel. Si true, le serveur indexe la propriété pour que
   * `mp.findFormsByPropertyValue` puisse la chercher.
   */
  isIndexed?: boolean;
}

/**
 * [DOC] L'objet `ctx` disponible DANS LES TEXTES de `updateOwner`,
 * `updateNeighbor` et `makeEventSource`. Il n'existe que chez le client.
 *
 * VS Code ne vérifie pas le contenu d'un texte entre backticks : cette
 * interface sert de documentation à consulter, pas de vérification.
 */
interface ClientCtx {
  /**
   * L'API Skyrim Platform (`ctx.sp.Game`, `ctx.sp.Debug`, `ctx.sp.on`...).
   * Exemples :
   *   [DOC] `ctx.sp.on("update", cb)` : appelé à chaque image du jeu
   *         (60 fois par seconde à 60 FPS), une fois la partie chargée.
   *   [DOC] `ctx.sp.Debug.notification("texte")` : notification en haut à gauche.
   *   [DOC] `ctx.sp.Input.isKeyPressed(codeTouche)` : touche enfoncée ou non.
   *   [DOC] `ctx.sp.browser.setVisible / setFocused / executeJavaScript` :
   *         contrôle de l'interface web (CEF) affichée en jeu.
   */
  sp: any;
  /** Dans `updateOwner`/`updateNeighbor` : la référence de l'acteur concerné. */
  refr: any;
  /** Valeur actuelle de la propriété (dans `updateOwner`/`updateNeighbor`). */
  value: any;
  /** Objet modifiable qui persiste d'un appel à l'autre. Partagé entre propriétés. */
  state: Record<string, any>;
  /** Lit une autre propriété du même acteur. */
  get(propertyName: string): any;
  /**
   * Seulement dans `makeEventSource` : envoie l'événement au serveur. Les
   * arguments passés ici arrivent après l'acteur dans le gestionnaire serveur.
   */
  sendEvent(...args: any[]): void;
  /** Fait réapparaître `ctx.refr` immédiatement. */
  respawn(): void;
  getFormIdInServerFormat(clientFormId: FormId): FormId;
  getFormIdInClientFormat(serverFormId: FormId): FormId;
}

interface Mp {
  // ─────────────────────────────────────────────────────────────────────────
  // Propriétés et événements personnalisés — [DOC]
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * [DOC] Crée une propriété attachée à tous les acteurs et objets du monde.
   * Les valeurs sont sauvegardées automatiquement par le serveur.
   *
   * @example
   * mp.makeProperty("dernierJet", {
   *   isVisibleByOwner: true,
   *   isVisibleByNeighbors: false,
   *   updateOwner: `ctx.sp.Debug.notification("Jet : " + ctx.value)`,
   *   updateNeighbor: ""
   * });
   */
  makeProperty(propertyName: string, options: MakePropertyOptions): void;

  /**
   * [DOC] Crée une source d'événement client → serveur, en envoyant du code JS
   * aux clients. Quand ce code appelle `ctx.sendEvent(...)`, le serveur appelle
   * `mp._nomDeLEvenement(acteurId, ...args)`.
   *
   * ⚠️ Le nom DOIT commencer par un underscore (`_onDemandeJet`).
   *
   * ⚠️ Le code tourne chez le client, qui n'est pas fiable : un joueur peut
   * envoyer l'événement quand il veut, avec ce qu'il veut. Considère-le comme
   * une demande, jamais comme une preuve. C'est au serveur de décider.
   */
  makeEventSource(eventName: string, functionBody: string): void;

  /**
   * [DOC] Lit une propriété d'un acteur ou d'un objet. `undefined` si vide.
   *
   * Propriétés intégrées courantes : `pos`, `locationalData`, `baseDesc`,
   * `neighbors`, `type`, `inventory`, `isDead`, plus celles créées avec
   * `makeProperty`.
   *
   * [CODE] Liste complète dans skymp5-server/cpp/addon/property_bindings/
   * PropertyBindingFactory.cpp. Les plus utiles, vérifiées :
   *   `locationalData` { pos, rot, cellOrWorldDesc } — `set` TÉLÉPORTE l'acteur.
   *   `spawnPoint`     même format — où l'acteur réapparaît après sa mort.
   *   `spawnDelay`     secondes avant la réapparition automatique (25 par défaut).
   *   `isDead`         `set(true)` tue, `set(false)` relève sur place.
   *   `percentages`    { health, magicka, stamina } entre 0 et 1 — `set` soigne.
   *   `profileId`      le profileId du joueur (-1 pour un PNJ).
   *   `onlinePlayers`  (avec formId 0) les acteurs des joueurs connectés.
   *   `consoleCommandsAllowed` autorise les commandes console gérées par le
   *                    serveur (additem, placeatme...). Sauvegardé avec l'acteur.
   *   Les propriétés qui commencent par `private.` n'ont pas besoin de
   *   `makeProperty` : sauvegardées, jamais envoyées aux clients.
   *
   * ⚠️ Le format exact de `inventory` n'a pas été vérifié par skymp-heavy-rp
   * (supposé `{ entries: [{ baseId, count }] }`). Affiche-le dans la console
   * avant de t'y fier.
   */
  get(formId: FormId, propertyName: string): any;

  /**
   * [DOC] Écrit une propriété.
   *
   * ⚠️ Pour `inventory`, même avertissement que `get`, avec un risque en plus :
   * si la valeur est ignorée silencieusement, rien ne te prévient. Relis la
   * valeur après l'avoir écrite pour vérifier.
   */
  set(formId: FormId, propertyName: string, newValue: any): void;

  /** [DOC] Supprime les propriétés et sources d'événement ajoutées. */
  clear(): void;

  // ─────────────────────────────────────────────────────────────────────────
  // Papyrus
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * [TEST] Exécute une fonction Papyrus (la VM Papyrus tourne sur le serveur
   * avec skymp). C'est par là que le serveur fait agir le jeu : ajouter un
   * objet, téléporter, afficher un message...
   *
   * @param callType `"global"` pour une fonction statique, `"method"` pour une méthode d'objet
   * @param className Classe Papyrus (`"Debug"`, `"Game"`, `"Actor"`, `"ObjectReference"`)
   * @param functionName Nom de la fonction
   * @param self Objet visé si `"method"`, `null` si `"global"`. VOIR AVERTISSEMENT.
   * @param args Arguments
   *
   * ⚠️ `self` (et tout argument qui est un objet du jeu) doit être un objet
   * `{ type: "form", desc }`, pas un FormID. C'est la forme utilisée par tous
   * les tests officiels de skymp :
   *
   * @example
   * mp.callPapyrusFunction("method", "ObjectReference", "RemoveAllItems",
   *   { type: "form", desc: mp.getDescFromId(acteur1) },
   *   [{ type: "form", desc: mp.getDescFromId(acteur2) }, false, false]);
   */
  callPapyrusFunction(
    callType: 'global' | 'method',
    className: string,
    functionName: string,
    self: PapyrusObject | FormId | null,
    args: PapyrusValue[]
  ): any;

  /**
   * [CODE] Ajoute à la VM Papyrus une nouvelle fonction, écrite en JS.
   * Utilise un nom de classe à toi : n'écrase jamais une fonction du jeu de base.
   */
  registerPapyrusFunction(
    callType: 'method' | 'global',
    className: string,
    functionName: string,
    f: (self: unknown, args: unknown[]) => unknown
  ): void;

  // ─────────────────────────────────────────────────────────────────────────
  // Forms et acteurs
  // ─────────────────────────────────────────────────────────────────────────

  /** [OBS] FormID → identifiant texte. Utile pour passer un objet à Papyrus. */
  getDescFromId(formId: FormId): FormDesc;

  /** [OBS] Identifiant texte → FormID. */
  getIdFromDesc(desc: FormDesc): FormId;

  /**
   * [OBS] Acteurs liés à un profileId (le compte du joueur). `0` renvoie les
   * acteurs que le serveur connaît sans profil.
   */
  getActorsByProfileId(profileId: number): FormId[] | undefined;

  /** [OBS] Fait apparaître dans le monde un exemplaire d'un objet de base. Renvoie `{ desc }`. */
  place(baseId: FormId): { desc: FormDesc };

  /**
   * [OBS] Lit l'enregistrement d'un FormID dans les esp chargés par le serveur
   * (le `loadOrder` de `server-settings.json`).
   *
   * Format vérifié sur un vrai serveur par skymp-heavy-rp :
   *
   * @example
   * mp.lookupEspmRecordById(0x0000000f)
   * // { record: { id: 15, editorId: 'Gold001', type: 'MISC', flags: 0,
   * //             fields: [{ type: 'EDID', data: {...} }, ...] },
   * //   fileIndex, toGlobalRecordId }
   *
   * ⚠️ Renvoie `{}` (objet vide, sans `record`) si le FormID n'est pas un
   * enregistrement d'esp, par exemple le joueur (0x14) ou un FormID inexistant.
   * Ne lève pas d'erreur et ne renvoie pas `null`. Teste donc `r && r.record`,
   * car `{}` est considéré comme vrai.
   *
   * `type` est le code à 4 lettres (`WEAP`, `ARMO`, `MISC`, `ALCH`...).
   */
  lookupEspmRecordById(formId: FormId): {
    record?: {
      id: number;
      editorId: string;
      type: string;
      flags: number;
      fields: { type: string; data: Record<string, number> }[];
    };
    fileIndex?: unknown;
    toGlobalRecordId?: unknown;
  };

  /** [CODE] Nom de l'acteur. */
  getActorName(actorId: FormId): string;

  /** [CODE] Cellule ou espace de monde de l'acteur, sans passer par Papyrus. */
  getActorCellOrWorld(actorId: FormId): string;

  /** [CODE] Position de l'acteur `[x, y, z]`. */
  getActorPos(actorId: FormId): [number, number, number];

  /** [CODE] Crée un acteur dans le monde. `profileId` 0 = PNJ sans propriétaire. */
  createActor(
    profileId: number,
    pos: [number, number, number],
    angleZ: number,
    cellOrWorld: number,
    userProfileId?: number
  ): FormId;

  /** [CODE] Détruit un acteur créé par le serveur. */
  destroyActor(actorId: FormId): void;

  /** [CODE] Active/désactive un acteur (comme `Enable`/`Disable`, sans Papyrus). */
  setEnabled(actorId: FormId, enabled: boolean): void;

  /** [CODE] Ouvre ou ferme le menu de création de personnage chez le joueur. */
  setRaceMenuOpen(actorId: FormId, open: boolean): void;

  // ─────────────────────────────────────────────────────────────────────────
  // Connexions (userId = le "slot" de connexion, PAS un FormID)
  // ─────────────────────────────────────────────────────────────────────────

  /** [OBS] Ce userId est-il connecté ? */
  isConnected(userId: number): boolean;

  /**
   * [OBS] Acteur d'un joueur connecté.
   *
   * ⚠️ Ne renvoie plus rien au moment où la déconnexion est détectée : l'acteur
   * est déjà détruit. Si tu as besoin de l'info à la déconnexion, garde un
   * tableau userId → acteurId pendant que le joueur est connecté.
   */
  getUserActor(userId: number): FormId | undefined;

  /** [CODE] userId du joueur qui contrôle cet acteur. Nécessaire pour `kick`. */
  getUserByActor(actorId: FormId): number;

  /** [CODE] Lie un acteur à un joueur connecté. */
  setUserActor(userId: number, actorId: FormId): void;

  /**
   * [CODE] Déconnecte un joueur. L'argument est le **userId**, jamais un
   * FormID d'acteur : avec un FormID, ça vise un slot qui n'existe pas.
   *
   * @example
   * mp.kick(mp.getUserByActor(acteurId));
   */
  kick(userId: number): void;

  /** [CODE] Identifiant unique de la connexion (change si le slot est réutilisé). */
  getUserGuid(userId: number): string;

  /** [CODE] Adresse IP du joueur connecté. */
  getUserIp(userId: number): string;

  /** [CODE] Envoie un paquet personnalisé (texte JSON) au client. */
  sendCustomPacket(userId: number, jsonContent: string): void;

  // ─────────────────────────────────────────────────────────────────────────
  // Monde, esp et diagnostic — [CODE]
  // ─────────────────────────────────────────────────────────────────────────

  /** [CODE] Les esp chargés par le serveur, dans l'ordre où il les indexe. */
  getEspmLoadOrder(): string[];

  /** [CODE] Acteurs et objets proches d'une position, calculés par le moteur. */
  getNeighborsByPosition(cellOrWorld: number, pos: [number, number, number]): FormId[];

  /** [CODE] Tous les forms connus du serveur. */
  getAllForms(): FormId[];

  /** [CODE] Forms dont la propriété vaut cette valeur. La propriété doit avoir été créée avec `isIndexed: true`. */
  findFormsByPropertyValue(propertyName: string, value: unknown): FormId[];

  /** [CODE] Le `server-settings.json` tel que le serveur l'a compris. */
  getServerSettings(): Record<string, unknown>;

  /** [CODE] Texte traduit d'un esp (noms d'objets, etc.). */
  getLocalizedString(stringId: number, lang?: string): string;

  /** [CODE] Statistiques internes du serveur (format Prometheus). */
  getPrometheusMetrics(): string;

  /** [CODE] Faux client connecté depuis le serveur. Sert aux tests officiels de skymp. */
  createBot(): { send(packet: string): void; tick(): void; destroy(): void };

  /** [CODE] Active/désactive l'enregistrement du trafic réseau d'un joueur (débogage). */
  setPacketHistoryRecording(userId: number, isRecording: boolean): void;
  /** [CODE] Le trafic enregistré. */
  getPacketHistory(userId: number): unknown;
  /** [CODE] Efface le trafic enregistré. */
  clearPacketHistory(userId: number): void;
  /** [CODE] Rejoue un trafic enregistré contre le serveur. */
  requestPacketHistoryPlayback(userId: number, packetHistory: unknown): void;

  // ── Introspection de la VM Papyrus : ce qu'elle sait vraiment faire ─────

  /** [CODE] Classes connues de la VM. */
  _sp3ListClasses(): string[];
  /** [CODE] Classe parente d'une classe. */
  _sp3GetBaseClass(className: string): string;
  /** [CODE] Fonctions statiques d'une classe. */
  _sp3ListStaticFunctions(className: string): string[];
  /** [CODE] Méthodes d'une classe. */
  _sp3ListMethods(className: string): string[];
  /** [CODE] L'implémentation, ou rien si la fonction n'existe pas. */
  _sp3GetFunctionImplementation(className: string, functionName: string, isStatic: boolean): unknown;
  /** [CODE] Conversion dynamique entre classes de la VM. */
  _sp3DynamicCast(object: unknown, className: string): unknown;

  // ─────────────────────────────────────────────────────────────────────────
  // Événements : fonctions que TU ASSIGNES, et que le serveur appelle.
  //
  // [CODE] Vérifié dans skymp5-server/cpp/server_guest_lib/gamemode_events.
  // Pour les événements "...Attempt" et ceux liés aux objets, renvoyer
  // `false` BLOQUE l'action (ScampServerListener.cpp). Ne rien renvoyer
  // (ou `true`) la laisse passer.
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * [TEST] Un acteur est mort. `killerId` vaut `0` s'il n'y a pas de tueur
   * (chute, poison, `isDead` mis à true par le serveur...).
   */
  onDeath: (actorId: FormId, killerId: FormId) => boolean | void;

  /** [TEST] Un acteur réapparaît. */
  onRespawn: (actorId: FormId) => boolean | void;

  /**
   * [TEST] Quelqu'un active (touche E) un objet ou un acteur.
   * `targetId` = ce qui est activé, `casterId` = qui active.
   * Renvoyer `false` empêche l'activation.
   */
  onActivate: (targetId: FormId, casterId: FormId) => boolean | void;

  /** [CODE] Un acteur prend un objet dans un conteneur. Renvoyer `false` l'empêche. */
  onTakeItem: (sourceId: FormId, actorId: FormId, baseId: FormId, count: number) => boolean | void;

  /** [CODE] Un acteur met un objet dans un conteneur. Renvoyer `false` l'empêche. */
  onPutItem: (targetId: FormId, actorId: FormId, baseId: FormId, count: number) => boolean | void;

  /** [CODE] Un acteur lâche un objet par terre. Renvoyer `false` l'empêche. */
  onDropItem: (actorId: FormId, baseId: FormId, count: number) => boolean | void;

  /** [CODE] Un acteur mange/boit un objet (nourriture, potion, ingrédient). Renvoyer `false` l'empêche. */
  onEatItem: (actorId: FormId, baseId: FormId) => boolean | void;

  /** [CODE] Un acteur lit un livre. Renvoyer `false` l'empêche (utile pour les tomes de sort). */
  onReadBook: (actorId: FormId, baseId: FormId) => boolean | void;

  /** [CODE] Un acteur fabrique un objet (forge, alchimie...). Renvoyer `false` l'empêche. */
  onCraft: (actorId: FormId, craftedItemBaseId: FormId, count: number, recipeId: FormId) => boolean | void;

  /**
   * [CODE] Un joueur veut changer d'apparence (menu de création).
   * `isAllowed` indique ce que le serveur prévoit. Renvoyer `false` refuse.
   */
  onUpdateAppearanceAttempt: (actorId: FormId, appearance: any, isAllowed: boolean) => boolean | void;

  /**
   * [CODE] Un joueur change d'équipement. `isAllowed` indique ce que le serveur
   * prévoit. Renvoyer `false` refuse.
   */
  onUpdateEquipmentAttempt: (actorId: FormId, equipment: any, isAllowed: boolean) => boolean | void;

  /**
   * [CODE] (skymp5-server/ts/systems/login.ts) Appelé avant d'accepter une
   * connexion, avec le profileId du joueur. Renvoyer `false` refuse la
   * connexion (le client reçoit "banni").
   *
   * ⚠️ JAMAIS appelé en `offlineMode: true` : login.ts ne l'appelle que pour
   * les connexions passant par le serveur master. En offlineMode, utilise
   * `mp.on("customPacket", ...)` (voir core/connexions.ts).
   */
  onLoginAttempt: (profileId: number) => boolean;

  // ─────────────────────────────────────────────────────────────────────────
  // Événements réseau bruts — [CODE] skymp5-server/cpp/addon/ScampServer.cpp
  // `mp.on` est un vrai EventEmitter Node : plusieurs écouteurs possibles,
  // appelés dans l'ordre d'inscription. Ceux de skymp (connexion, spawn)
  // sont inscrits AVANT le gamemode, donc passent en premier.
  // ⚠️ Un écouteur ajouté avec `mp.on` n'est jamais retiré, même quand le
  // gamemode est rechargé : passe par `surServeur` (core/serveur.ts).
  // ─────────────────────────────────────────────────────────────────────────

  /** Un client vient de se connecter (pas encore de personnage ni de profileId). */
  on(event: 'connect' | 'disconnect', handler: (userId: number) => void): void;
  /**
   * Un client a envoyé un paquet personnalisé (texte JSON). C'est par là que
   * passe la connexion : `{"customPacketType":"loginWithSkympIo","gameData":{"profileId":3}}`.
   */
  on(event: 'customPacket', handler: (userId: number, contentJson: string) => void): void;

  /**
   * Gestionnaires des événements créés avec `makeEventSource`
   * (`mp._onDemandeJet = (acteurId, ...args) => {}`). Leurs noms sont libres,
   * on ne peut pas tous les déclarer : cette ligne les accepte tous.
   */
  [customEventHandler: string]: any;
}

/**
 * L'objet global que le serveur skymp crée pour le gamemode.
 *
 * ⚠️ En dehors du serveur (par exemple `node gamemode.js` lancé à la main), il
 * n'existe pas.
 */
declare const mp: Mp;
