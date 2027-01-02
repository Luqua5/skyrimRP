/**
 * core/interactions.ts — Agir sur le joueur qu'on regarde, avec une touche.
 *
 * CE QUE VOIT LE JOUEUR
 *   Quand il regarde un joueur proche, un encadré sous le viseur affiche son
 *   nom, son état et les actions possibles :
 *       Lydia
 *       À terre
 *       [G] Relever
 *       [H] Achever (maintenir)
 *   Les actions graves demandent de MAINTENIR la touche (contre les
 *   accidents ; ce n'est pas une sécurité, un client modifié peut tricher).
 *   Quand c'est lui qui est concerné (à terre), l'encadré parle de lui :
 *       Tu es à terre. Tu reprendras connaissance dans 4 min 32.
 *       [G] Abandonner (maintenir)
 *
 * QUI FAIT QUOI
 *   Chez le joueur (événement "_rp_regard") :
 *     - toutes les 150 ms, qui est sous le viseur ? Prévient le serveur
 *       quand ça change ;
 *     - surveille les touches et envoie l'action choisie ;
 *     - affiche l'encadré (via la page web, ou en notification si elle n'a
 *       pas chargé).
 *   Sur le serveur :
 *     - retient qui regarde qui ;
 *     - toutes les config.interaction.rafraichissementMs, et juste après
 *       chaque action, calcule l'encadré de chaque joueur et le lui envoie
 *       (propriété "rp_cible") s'il a changé ;
 *     - quand une action arrive, revérifie qu'elle est possible avant de
 *       l'exécuter : le client peut mentir.
 *
 * AJOUTER UNE ACTION (dans un module)
 *   interaction({
 *     id: "fouiller",
 *     sur: "cible",
 *     proposer: (acteur, cible) => estAuSol(cible) ? "Fouiller" : null,
 *     executer: (acteur, cible) => { ... },
 *   });
 *   L'ordre d'inscription des modules (src/index.ts) donne l'ordre
 *   d'affichage, donc les touches : la 1re action proposée prend G, etc.
 *
 * OBJECTIF ET ANIMATION
 *   Par le même chemin, le serveur envoie aussi :
 *     - un objectif, affiché en haut à droite (`objectif(...)`), ex :
 *       « Balayer le marché (2/4) : devant l'étal de Carlotta — 35 m » ;
 *     - une animation que le personnage doit jouer (`animation(...)`), ex :
 *       le balai pendant un travail, le panier sur le dos pendant une livraison.
 */

import { config } from "../config";
import { surConnexion, surDeconnexion } from "./connexions";
import { evenementClient } from "./evenements";
import { journal } from "./journal";
import { distanceEntre, estEnLigne, estUnJoueur, joueursEnLigne, nomDe } from "./joueurs";
import { jsMenuOuvert } from "./messagerie";
import { conserve, toutesLes } from "./serveur";

/**
 * Ce qu'une action affiche dans la situation actuelle :
 *   - null : elle n'est pas proposée ;
 *   - un texte : elle est proposée, avec ce texte ;
 *   - { libelle, inactif: true } : affichée en grisé, sans touche (ex :
 *     « Abandonner (possible dans 45 s) »).
 */
export type Proposition = string | { libelle: string; inactif: true } | null;

export interface Interaction {
  /** Identifiant unique, envoyé par le client quand il appuie sur la touche. */
  id: string;
  /** "cible" : sur le joueur regardé. "soi" : sur soi-même (cible = acteur). */
  sur: "cible" | "soi";
  /** Appelée souvent : doit être rapide et ne rien modifier. */
  proposer(acteur: FormId, cible: FormId): Proposition;
  /** Il faut maintenir la touche (config.interaction.maintienSecondes). */
  maintenir?: boolean;
  /**
   * Pour "soi" seulement. Prioritaire (à terre...) : passe avant le joueur
   * regardé. Sinon (« Balayer », « Tableau des contrats ») : affichée
   * seulement quand on ne regarde personne.
   */
  prioritaire?: boolean;
  /** Appelée seulement si `proposer` a renvoyé une action active. */
  executer(acteur: FormId, cible: FormId): void;
}

/** Une ligne d'état dans l'encadré (« À terre », « Tu es à terre... »). */
export interface Detail {
  sur: "cible" | "soi";
  /** Comme pour Interaction. */
  prioritaire?: boolean;
  texte(acteur: FormId, cible: FormId): string | null;
}

/** L'encadré envoyé au client. Noms courts : il part souvent. */
interface Encadre {
  /** Parle du joueur lui-même (à terre...) : affiché quel que soit le viseur. */
  soi?: true;
  /** Le joueur regardé (0 = rien à afficher). */
  c?: FormId;
  /** Son nom. */
  n?: string;
  /** Lignes d'état. */
  l?: string[];
  /** Actions, dans l'ordre des touches : libellé, à maintenir, inactive. */
  a?: { id: string; l: string; m?: 1; x?: 1 }[];
  /** Objectif affiché en permanence en haut à droite (contrat en cours...). */
  o?: string;
  /** Animation que le personnage doit jouer en ce moment (travail, porter). */
  an?: string;
}

type Fournisseur = (acteur: FormId) => string | null;

const interactions: Interaction[] = [];
const details: Detail[] = [];
const objectifs: Fournisseur[] = [];
const animations: Fournisseur[] = [];

/**
 * acteur → le joueur qu'il regarde. Gardé au rechargement du gamemode : le
 * client ne le renvoie que quand il change.
 */
const regards = conserve("regards", () => new Map<FormId, FormId>());
/** Numéro de version des encadrés (le client repère ainsi les changements). */
const version = conserve("versionEncadre", () => ({ n: 0 }));
/** acteur → dernier encadré envoyé (JSON), pour n'envoyer que les changements. */
const envoyes = new Map<FormId, string>();
/** acteur → heure de sa dernière action (anti-spam). */
const dernieresActions = new Map<FormId, number>();
/** Erreurs déjà signalées (une fonction qui plante toutes les 500 ms remplirait le journal). */
const erreursVues = new Set<string>();

/** Déclare une action. */
export function interaction(i: Interaction): void {
  if (interactions.some((x) => x.id === i.id)) journal("interactions", `⚠️ Action "${i.id}" déclarée deux fois.`);
  interactions.push(i);
}

/** Déclare une ligne d'état. */
export function detail(d: Detail): void {
  details.push(d);
}

/**
 * Déclare un objectif : un texte affiché en permanence en haut à droite de
 * l'écran du joueur (null = rien). Le premier module qui renvoie un texte gagne.
 */
export function objectif(f: Fournisseur): void {
  objectifs.push(f);
}

/**
 * Déclare une animation que le personnage doit jouer en continu (nom
 * d'événement d'animation de Skyrim, null = aucune). Le client la lance quand
 * elle apparaît et l'arrête quand elle disparaît. skymp la montre aux autres.
 */
export function animation(f: Fournisseur): void {
  animations.push(f);
}

function signaler(quoi: string, e: unknown): void {
  if (erreursVues.has(quoi)) return;
  erreursVues.add(quoi);
  journal("interactions", `Erreur dans ${quoi} : ${e}`);
}

/** La proposition d'une action, sous forme normalisée. null si non proposée. */
function lire(i: Interaction, acteur: FormId, cible: FormId): { l: string; x?: 1 } | null {
  try {
    const p = i.proposer(acteur, cible);
    if (!p) return null;
    return typeof p === "string" ? { l: p } : { l: p.libelle, x: 1 };
  } catch (e) {
    signaler(`la proposition "${i.id}"`, e);
    return null;
  }
}

/**
 * `prioritaire` : pour "soi", ne garde que les prioritaires (true) ou que les
 * autres (false). Ignoré pour "cible".
 */
function actionsPour(sur: "cible" | "soi", acteur: FormId, cible: FormId, prioritaire = false): NonNullable<Encadre["a"]> {
  const liste: NonNullable<Encadre["a"]> = [];
  for (const i of interactions) {
    if (i.sur !== sur || (sur === "soi" && !!i.prioritaire !== prioritaire)) continue;
    const p = lire(i, acteur, cible);
    if (!p) continue;
    liste.push({ id: i.id, ...p, ...(i.maintenir ? { m: 1 as const } : {}) });
  }
  return liste.slice(0, config.interaction.touches.length);
}

function lignesPour(sur: "cible" | "soi", acteur: FormId, cible: FormId, prioritaire = false): string[] {
  const lignes: string[] = [];
  for (const [n, d] of details.entries()) {
    if (d.sur !== sur || (sur === "soi" && !!d.prioritaire !== prioritaire)) continue;
    try {
      const t = d.texte(acteur, cible);
      if (t) lignes.push(t);
    } catch (e) {
      signaler(`la ligne d'état n°${n}`, e);
    }
  }
  return lignes;
}

/** Le premier texte non nul des fournisseurs (objectifs, animations). */
function premier(fournisseurs: Fournisseur[], acteur: FormId, quoi: string): string | null {
  for (const [n, f] of fournisseurs.entries()) {
    try {
      const t = f(acteur);
      if (t) return t;
    } catch (e) {
      signaler(`${quoi} n°${n}`, e);
    }
  }
  return null;
}

/** Peut-on agir sur `cible` ? (un autre joueur, connecté, assez proche) */
function cibleValide(acteur: FormId, cible: FormId): boolean {
  return (
    cible !== acteur &&
    estEnLigne(cible) &&
    estUnJoueur(cible) &&
    distanceEntre(acteur, cible) <= config.interaction.distanceMax
  );
}

/**
 * L'encadré de `acteur`, par ordre de priorité :
 *   1. ce qui le concerne et passe avant tout (à terre : on ne secourt
 *      personne dans cet état) ;
 *   2. le joueur qu'il regarde ;
 *   3. ce qui le concerne sans urgence (travail, tableau des contrats).
 */
function boite(acteur: FormId): Encadre {
  const lignesUrgentes = lignesPour("soi", acteur, acteur, true);
  const actionsUrgentes = actionsPour("soi", acteur, acteur, true);
  if (lignesUrgentes.length || actionsUrgentes.length) return { soi: true, l: lignesUrgentes, a: actionsUrgentes };

  const cible = regards.get(acteur);
  if (cible && cibleValide(acteur, cible)) {
    const lignes = lignesPour("cible", acteur, cible);
    const actions = actionsPour("cible", acteur, cible);
    if (lignes.length || actions.length) return { c: cible, n: nomDe(cible), l: lignes, a: actions };
  }

  const lignesSoi = lignesPour("soi", acteur, acteur);
  const actionsSoi = actionsPour("soi", acteur, acteur);
  if (lignesSoi.length || actionsSoi.length) return { soi: true, l: lignesSoi, a: actionsSoi };
  return { c: 0 };
}

/** Tout ce que le client de `acteur` doit afficher ou jouer maintenant. */
function calculer(acteur: FormId): Encadre {
  const encadre = boite(acteur);
  const o = premier(objectifs, acteur, "l'objectif");
  const an = premier(animations, acteur, "l'animation");
  if (o) encadre.o = o;
  if (an) encadre.an = an;
  return encadre;
}

/** Recalcule l'encadré d'un joueur et le lui envoie s'il a changé. */
export function rafraichir(acteur: FormId): void {
  const encadre = calculer(acteur);
  const json = JSON.stringify(encadre);
  if (envoyes.get(acteur) === json) return;
  envoyes.set(acteur, json);
  version.n = Math.max(Date.now(), version.n + 1);
  try {
    mp.set(acteur, "rp_cible", { ...encadre, v: version.n });
  } catch (e) {
    signaler(`l'envoi de l'encadré à ${acteur.toString(16)}`, e);
  }
}

/** Recalcule les encadrés de tous les joueurs connectés. */
export function rafraichirTous(): void {
  for (const j of joueursEnLigne()) rafraichir(j);
}

/** config.interaction.diagnostic : écrit dans le journal ce que le serveur comprend du regard. */
function diagnostiquer(acteur: FormId, cible: FormId): void {
  const qui = `${nomDe(acteur)} (${acteur.toString(16)})`;
  if (!cible) return journal("interactions", `[diag] ${qui} ne regarde plus personne`);
  const raisons: string[] = [];
  if (cible === acteur) raisons.push("c'est lui-même");
  if (!estEnLigne(cible)) raisons.push("pas un joueur connecté");
  else if (!estUnJoueur(cible)) raisons.push("pas encore de profil");
  const distance = distanceEntre(acteur, cible);
  if (distance > config.interaction.distanceMax) raisons.push(`trop loin (${Math.round(distance)} > ${config.interaction.distanceMax})`);
  journal(
    "interactions",
    `[diag] ${qui} regarde ${cible.toString(16)} (${nomDe(cible)}), distance ${Math.round(distance)}` +
      (raisons.length ? ` : rien à proposer, ${raisons.join(", ")}` : "") +
      ` — encadré envoyé : ${envoyes.get(acteur) ?? "aucun"}`
  );
}

/** Une action demandée par le client : on revérifie tout, puis on exécute. */
function agir(acteur: FormId, cibleDemandee: FormId, id: string): void {
  const maintenant = Date.now();
  if (maintenant - (dernieresActions.get(acteur) ?? 0) < 300) return;
  dernieresActions.set(acteur, maintenant);

  const i = interactions.find((x) => x.id === id);
  if (!i) return;
  const cible = i.sur === "soi" ? acteur : cibleDemandee;
  const diag = (pourquoi: string) =>
    config.interaction.diagnostic && journal("interactions", `[diag] ${nomDe(acteur)} : action "${id}" sur ${cible.toString(16)} ${pourquoi}`);
  if (i.sur === "cible" && !cibleValide(acteur, cible)) return void diag("refusée (cible pas valide)");
  const p = lire(i, acteur, cible);
  if (!p || p.x) return void diag("refusée (plus proposée)");
  diag("exécutée");

  try {
    i.executer(acteur, cible);
  } catch (e) {
    journal("interactions", `Erreur dans l'action "${id}" : ${e}`);
  }
  rafraichirTous();
}

// ───────────────────────────────────────────────────────────────────────────
// Code exécuté CHEZ LE JOUEUR
// ───────────────────────────────────────────────────────────────────────────

/** Chez le joueur, à chaque image tant que "rp_cible" a une valeur : range le dernier encadré reçu. */
const codeClientEncadre = `
  var v = ctx.value;
  if (!v) return;
  var rp = ctx.sp.storage.rp || (ctx.sp.storage.rp = {});
  if (rp.cible && rp.cible.v === v.v) return;
  rp.cible = JSON.parse(JSON.stringify(v));
`;

/** Chez le joueur, une seule fois : viseur, touches et affichage de l'encadré. */
function codeClientRegard(): string {
  const { touches, maintienSecondes, diagnostic } = config.interaction;
  return `
    var rp = ctx.sp.storage.rp || (ctx.sp.storage.rp = {});
    var CODES = ${JSON.stringify(touches.map((t) => t.code))};
    var NOMS = ${JSON.stringify(touches.map((t) => t.nom))};
    var MAINTIEN = ${Math.round(maintienSecondes * 1000)};
    var DIAG = ${diagnostic ? "true" : "false"};
    var menuOuvert = ${jsMenuOuvert};
    rp.cible = null;
    // e.avant[i] : touche i enfoncée à l'image précédente.
    // e.debut[i] : quand on a commencé à la maintenir (0 = pas en cours).
    // e.fait[i]  : action déjà envoyée pendant ce maintien.
    // e.anim     : l'animation en cours, lancée à la demande du serveur.
    var e = { cible: 0, prochain: 0, menu: false, avant: [], debut: [], fait: [], affiche: "", notifie: "", objectif: "", anim: "" };
    // Diagnostic : ce qui a déjà été écrit dans la console (on n'écrit que les changements).
    var d = { viseur: -1, encadre: -1, libre: null, interface: "", erreur: "" };
    // Console du jeu (²) + fichier <jeu>/Data/Platform/Logs/rpdiag-logs.txt (si ce dossier existe).
    function diag(texte) {
      if (!DIAG) return;
      ctx.sp.printConsole("[RP diag] " + texte);
      try { ctx.sp.writeLogs("rpdiag", new Date().toISOString().slice(11, 23) + " " + texte); } catch (x) {}
    }
    function hex(n) { return "0x" + (n >>> 0).toString(16); }
    // Le diagnostic ne doit jamais casser la détection : tout ce qu'il lit est protégé.
    function nomRef(ref) { try { var b = ref.getBaseObject(); return (b && b.getName()) || "sans nom"; } catch (x) { return "?"; } }
    diag("détection du regard démarrée");

    ctx.sp.on("update", function () {
      if (ctx._expired) return;
      try {
        miseAJour();
      } catch (err) {
        // Sans ça, une erreur ici passerait inaperçue à chaque image.
        var m = String(err && err.stack || err);
        if (m !== d.erreur) { d.erreur = m; ctx.sp.printConsole("[RP] Erreur dans la détection du regard : " + m); diag("ERREUR " + m); }
      }
    });

    function miseAJour() {
      var sp = ctx.sp;
      var t = Date.now();

      // 1. Qui est sous le viseur ? Pas à chaque image : inutile et coûteux.
      if (t >= e.prochain) {
        e.prochain = t + 150;
        e.menu = menuOuvert(sp);
        var cible = 0;
        var ref = sp.Game.getCurrentCrosshairRef();
        // Les autres joueurs sont des copies créées par skymp (identifiant >= 0xff000000).
        if (ref && ref.getFormID() >= 0xff000000 && sp.Actor.from(ref)) {
          cible = ctx.getFormIdInServerFormat(ref.getFormID()) || 0;
        }
        var brut = ref ? ref.getFormID() : 0;
        if (DIAG && brut !== d.viseur) {
          d.viseur = brut;
          diag(ref ? "viseur sur " + hex(brut) + " (" + nomRef(ref) + ")" +
            (brut >= 0xff000000 ? (sp.Actor.from(ref) ? ", acteur, côté serveur " + hex(cible) : ", pas un acteur") : ", pas un joueur")
            : "viseur sur rien");
        }
        if (cible !== e.cible) {
          e.cible = cible;
          ctx.sendEvent({ cible: cible });
        }
      }

      // 2. L'encadré du serveur, s'il parle de ce qu'on regarde (ou de soi).
      var p = rp.cible;
      var focus = sp.browser.isFocused();
      var libre = !e.menu && !focus;
      var vu = libre && p && (p.soi || (p.c && p.c === e.cible)) ? p : null;
      var actions = (vu && vu.a) || [];
      var cibleAction = vu && vu.soi ? 0 : e.cible;
      if (DIAG) {
        if (p && p.v !== d.encadre) { d.encadre = p.v; diag("encadré reçu du serveur : " + JSON.stringify(p).slice(0, 300)); }
        if (libre !== d.libre) { d.libre = libre; diag(libre ? "affichage possible" : "affichage bloqué (menu ouvert : " + e.menu + ", page web active : " + focus + ")"); }
        var etatPage = rp.pret ? "page web chargée" : rp.secours ? "page web injoignable, notifications à la place" : "page web en attente";
        if (etatPage !== d.interface) { d.interface = etatPage; diag(etatPage); }
      }

      // Animation demandée par le serveur (travail, porter un panier...).
      // Pour l'arrêter : "OffsetStop" pour les animations "Offset..." (porter),
      // sinon "IdleForceDefaultState". skymp les transmet aux autres joueurs.
      var anim = (p && p.an) || "";
      if (anim !== e.anim) {
        var joueur = sp.Game.getPlayer();
        if (e.anim) sp.Debug.sendAnimationEvent(joueur, e.anim.toLowerCase().indexOf("offset") === 0 ? "OffsetStop" : "IdleForceDefaultState");
        if (anim) sp.Debug.sendAnimationEvent(joueur, anim);
        e.anim = anim;
      }

      // Objectif en haut à droite (affiché même sans encadré).
      var objectif = libre && p && p.o ? p.o : "";
      if (objectif !== e.objectif && (rp.pret || rp.secours)) {
        e.objectif = objectif;
        if (rp.pret) sp.browser.executeJavaScript("window.rp && window.rp.objectif && window.rp.objectif(" + JSON.stringify(objectif) + ")");
      }

      // 3. Les touches.
      var maintenu = -1;
      for (var i = 0; i < CODES.length; i++) {
        var appuye = sp.Input.isKeyPressed(CODES[i]);
        var a = actions[i];
        if (!a || a.x) {
          e.debut[i] = 0;
        } else if (!a.m) {
          if (appuye && !e.avant[i]) { diag("touche " + NOMS[i] + " : action " + a.id + " envoyée"); ctx.sendEvent({ cible: cibleAction, action: a.id }); }
        } else if (appuye) {
          // Le maintien ne compte que si la touche a été enfoncée APRÈS l'apparition de l'action.
          if (!e.avant[i]) { e.debut[i] = t; e.fait[i] = false; }
          if (e.debut[i] && !e.fait[i]) {
            if (t - e.debut[i] >= MAINTIEN) {
              e.fait[i] = true;
              diag("touche " + NOMS[i] + " maintenue : action " + a.id + " envoyée");
              ctx.sendEvent({ cible: cibleAction, action: a.id });
            } else {
              maintenu = i;
            }
          }
        } else {
          e.debut[i] = 0;
        }
        e.avant[i] = appuye;
      }

      // 4. L'affichage, seulement quand quelque chose a changé.
      var cle = (vu ? vu.v : 0) + "|" + maintenu + "|" + (rp.pret ? 1 : 0) + "|" + (rp.secours ? 1 : 0);
      if (cle === e.affiche) return;
      e.affiche = cle;
      if (maintenu < 0) {
        diag(vu ? "affiche " + (vu.soi ? "l'encadré sur soi" : "l'encadré de " + (vu.n || hex(vu.c))) + " : " + actions.length + " action(s)" +
          (rp.pret ? "" : rp.secours ? " (en notification)" : " (RIEN : page web pas prête)")
          : "n'affiche rien" + (p && !libre ? " (affichage bloqué)" : p && p.c && p.c !== e.cible ? " (encadré pour " + hex(p.c) + ", viseur sur " + hex(e.cible) + ")" : ""));
      }
      if (rp.pret) {
        var donnees = vu ? {
          soi: !!vu.soi, n: vu.n || "", l: vu.l || [], a: actions, touches: NOMS,
          maintenu: maintenu, duree: MAINTIEN, ecoule: maintenu >= 0 ? t - e.debut[maintenu] : 0
        } : null;
        sp.browser.executeJavaScript("window.rp && window.rp.interaction && window.rp.interaction(" + JSON.stringify(donnees) + ")");
      } else if (rp.secours) {
        // Sans page web : une notification, seulement quand les actions possibles changent.
        var morceaux = [];
        for (var j = 0; j < actions.length; j++) {
          if (!actions[j].x) morceaux.push("[" + NOMS[j] + "] " + actions[j].l + (actions[j].m ? " (maintenir)" : ""));
        }
        var texte = vu && morceaux.length ? (vu.soi ? "" : vu.n + " : ") + morceaux.join("  ") : "";
        if (texte !== e.notifie) {
          e.notifie = texte;
          if (texte) sp.Debug.notification(texte);
        }
      }
    }
  `;
}

export function init(): void {
  mp.makeProperty("rp_cible", {
    isVisibleByOwner: true,
    isVisibleByNeighbors: false,
    updateOwner: codeClientEncadre,
    updateNeighbor: "",
  });

  evenementClient("_rp_regard", codeClientRegard(), (acteur, donnees: { cible?: unknown; action?: unknown }) => {
    if (!donnees || typeof donnees !== "object") return;
    const cible = Number.isInteger(donnees.cible) && (donnees.cible as number) > 0 ? (donnees.cible as number) : 0;
    if (typeof donnees.action === "string") return agir(acteur, cible, donnees.action);
    if (cible) regards.set(acteur, cible);
    else regards.delete(acteur);
    rafraichir(acteur);
    if (config.interaction.diagnostic) diagnostiquer(acteur, cible);
  });

  toutesLes(config.interaction.rafraichissementMs, rafraichirTous);

  surConnexion((acteur, info) => {
    if (info.rechargement) return;
    regards.delete(acteur);
    envoyes.delete(acteur);
  });
  surDeconnexion((acteur) => {
    regards.delete(acteur);
    envoyes.delete(acteur);
    dernieresActions.delete(acteur);
  });
}
