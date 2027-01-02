/**
 * config.ts — Les réglages du serveur, regroupés au même endroit.
 *
 * Pour changer un comportement (une touche, une distance, un délai...),
 * on modifie ce fichier, pas le code des modules.
 *
 * Distances : en unités Skyrim, environ 70 unités = 1 mètre.
 * Ce qui change PENDANT la vie du serveur (bannis, admins, villes) n'est pas
 * ici : c'est dans le dossier de données (voir `donnees`), modifiable sans
 * recompiler.
 */

export const config = {
  donnees: {
    /**
     * Dossier des fichiers du serveur RP (bannis, admins, villes, journaux),
     * relatif au dossier d'où le serveur est lancé (build/dist/server).
     * ⚠️ Jamais dans `data/` : ce dossier est public (port 3000).
     */
    dossier: "rp-donnees",
  },

  interface: {
    /**
     * Adresse que les joueurs utilisent pour charger l'interface (chat...).
     * null = la même que `server-ip` dans leur skymp5-client-settings.txt.
     */
    adresse: null as string | null,
    /** null = automatique (3000 si le serveur est sur 7777, sinon port + 1). */
    port: null as number | null,
  },

  chat: {
    /** Longueur maximale d'un message, en caractères. */
    longueurMax: 300,
    /** Portée de chaque façon de parler. */
    distances: {
      chuchoter: 250, // ~3,5 m
      parler: 1400, // ~20 m
      crier: 4200, // ~60 m
      action: 1400, // /me, /do, /b
    },
    /** Messages gardés en mémoire pour chaque joueur (envoyés à son interface). */
    historique: 20,
    /** Anti-spam : au plus `actionsMax` actions d'interface toutes les `fenetreSecondes`. */
    antiSpam: { actionsMax: 8, fenetreSecondes: 5 },
  },

  roll: {
    /**
     * Touche raccourci pour /roll, en code DirectInput (pas le code ASCII).
     * 0x41 = F7. Liste : https://www.creationkit.com/index.php?title=Input_Script#DXScanCodes
     */
    touche: 0x41,
    /** Nombre de faces par défaut. */
    faces: 6,
    /** Nombre de faces maximum pour `/roll 20`. */
    facesMax: 100,
    /** Portée de l'annonce du résultat. */
    distanceMax: 1400,
  },

  interaction: {
    /**
     * Touches des actions quand on regarde un joueur (ou quand on est à
     * terre). La 1re action affichée prend la 1re touche, et ainsi de suite.
     * Codes DirectInput (même liste que pour roll). G, H et B ne servent ni
     * au jeu de base ni aux mods du kit.
     */
    touches: [
      { code: 0x22, nom: "G" },
      { code: 0x23, nom: "H" },
      { code: 0x30, nom: "B" },
    ],
    /** Temps à maintenir la touche pour les actions graves (achever, abandonner). */
    maintienSecondes: 1.5,
    /** Au-delà de cette distance, rien n'est proposé (chaque action a aussi sa propre limite). */
    distanceMax: 600,
    /** Le serveur recalcule les actions possibles à ce rythme (millisecondes). */
    rafraichissementMs: 500,
    /**
     * Diagnostic (pour trouver une panne) : chaque étape est écrite dans la
     * console du jeu (touche ²) en lignes « [RP diag] », et dans le journal du
     * serveur (ce que le joueur regarde, l'encadré calculé). Remettre à false
     * une fois le problème trouvé. Les joueurs doivent se reconnecter pour
     * que le changement s'applique chez eux.
     */
    diagnostic: true,
  },

  admin: {
    /** Essais de mot de passe /admin autorisés par minute. */
    essaisParMinute: 3,
    /**
     * Commandes de la console du jeu bloquées pour les non-admins (triche
     * locale : invincibilité, vol, téléportation...). Les commandes que le
     * serveur contrôle déjà (additem, placeatme, disable...) n'y sont pas.
     * ⚠️ Ne pas ajouter `setstage` : il sert à réparer le menu MCM.
     */
    consoleBloquee: [
      "tgm", "tcl", "tim", "tai", "tcai", "tdetect", "tfc",
      "setav", "modav", "forceav", "restoreav",
      "kill", "killall", "resurrect",
      "coc", "cow", "moveto", "setpos",
      "unlock", "lock", "removeallitems", "duplicateallitems",
      "setlevel", "advlevel", "advskill", "incpcs", "psb",
      "addperk", "addspell", "removespell", "setgs", "set",
      "sexchange", "setscale", "enable", "setownership", "setcrimegold",
      "showracemenu",
    ],
  },

  mort: {
    /** Durée « à terre » avant de reprendre connaissance tout seul. */
    dureeAuSolSecondes: 300,
    /**
     * Ce qui arrive à la fin de cette durée si personne n'est intervenu :
     * "reveil" = le joueur se relève sur place (il était assommé),
     * "mort"   = il meurt et réapparaît dans sa ville.
     */
    finDuDelai: "reveil" as "reveil" | "mort",
    /** Délai minimum avant de pouvoir abandonner (et réapparaître dans sa ville). */
    mourirApresSecondes: 60,
    /** Distance maximum pour relever ou achever quelqu'un. */
    distanceInteraction: 300,
    /** Santé (0 à 1) quand on est relevé ou qu'on se réveille. */
    santeAuRelevement: 0.2,
    /** Secondes entre la vraie mort et la réapparition en ville. */
    delaiReapparitionSecondes: 5,
  },

  echange: {
    /** Distance maximum entre les deux joueurs. */
    distanceMax: 500,
    /** Une proposition d'échange sans réponse expire après ce délai. */
    expirationInvitationSecondes: 60,
  },

  factions: {
    /**
     * Rangs d'une nouvelle faction, du plus bas au plus haut. Le dernier est
     * le chef (il gère les membres), l'avant-dernier peut recruter.
     * Chaque faction peut ensuite avoir ses propres rangs (/factions rangs).
     */
    rangsParDefaut: ["Recrue", "Membre", "Officier", "Chef"],
    /** Une invitation sans réponse expire après ce délai. */
    expirationInvitationSecondes: 120,
  },

  /**
   * Les métiers, attribués par un admin (/metiers donner). `materiaux` : les
   * matériaux que ce métier est seul à pouvoir forger (voir `artisanat`).
   * Les autres métiers n'ont pas encore d'effet en jeu : ils servent au RP et
   * à réserver des contrats.
   */
  metiers: [
    { id: "forgeron", nom: "Forgeron", materiaux: ["Orcish", "Dwarven", "Elven", "Glass", "Nordic", "Falmer"] },
    { id: "alchimiste", nom: "Alchimiste", materiaux: [] },
    { id: "chasseur", nom: "Chasseur", materiaux: [] },
    { id: "marchand", nom: "Marchand", materiaux: [] },
    { id: "aubergiste", nom: "Aubergiste", materiaux: [] },
    { id: "fermier", nom: "Fermier", materiaux: [] },
    { id: "bucheron", nom: "Bûcheron", materiaux: [] },
    { id: "mineur", nom: "Mineur", materiaux: [] },
  ] as { id: string; nom: string; materiaux: string[] }[],

  artisanat: {
    /**
     * Matériaux que PERSONNE ne peut forger (sauf les admins). C'est le nom
     * anglais du mot-clé du jeu sans "WeapMaterial"/"ArmorMaterial" ; le
     * début suffit : "Dragon" couvre Dragonbone, Dragonplate et Dragonscale.
     * Liste complète : Iron, Steel, SteelPlate, IronBanded, Leather, Hide,
     * Studded, Scaled, Imperial, Stormcloak, Silver, Wood, Draugr, Orcish,
     * Dwarven, Elven, ElvenGilded, Glass, Ebony, Daedric, Dragon..., Falmer,
     * Nordic, Stalhrim, Chitin, Bonemold, Dawnguard, Vampire, Hunter,
     * MoragTong, Aetherium.
     */
    interdits: ["Daedric", "Ebony", "Dragon", "Stalhrim"],
  },

  contrats: {
    /** Distance pour consulter un tableau de contrats. */
    distanceTableau: 300,
    /** Valeurs par défaut d'un nouveau contrat ou d'une nouvelle étape. */
    recompenseParDefaut: 40,
    delaiHeuresParDefaut: 6,
    secondesParDefaut: 5,
    /** Distance à laquelle on est « sur place » pour une étape (~3 m). */
    rayonParDefaut: 200,
    /**
     * Animations jouées pendant le travail (/contrats animation nom).
     * Ce sont des animations du jeu de base, trouvées dans Skyrim.esm.
     * ⚠️ Pas encore essayées en jeu : certaines ont peut-être besoin d'un
     * meuble (enclume...) pour se lancer. Le balai est la plus sûre.
     */
    animations: {
      balai: "idleLooseSweepingStart",
      marteau: "IdleHammerWallEnter",
      "marteau-table": "IdleHammerTableEnter",
      pioche: "IdlePickaxeEnter",
      "pioche-sol": "IdlePickaxeFloorEnter",
      hache: "IdleWoodChopStart",
      ramasser: "IdleWoodPickUpEnter",
      deposer: "IdlewoodputdownEnter",
      essuyer: "IdleBarCounterWipe",
      "seau-remplir": "IdleCarryBucketFillEnter",
      "seau-verser": "IdleCarryBucketPourEnter",
      cuisiner: "IdleCookingPotEnter",
      examiner: "IdleExamine",
    } as Record<string, string>,
    /**
     * Ce qu'on porte entre deux étapes (/contrats porter nom). Le panier est
     * celui que skymp synchronise déjà ; la bûche est à essayer.
     */
    porter: {
      panier: "OffsetCarryBasketStart",
      buche: "OffsetCarryLogStart",
    } as Record<string, string>,
  },
};
