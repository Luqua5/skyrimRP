/**
 * core/messagerie.ts — Le canal entre le serveur et l'interface des joueurs.
 *
 * L'INTERFACE
 *   Une page web (src/interface/index.html) affichée par-dessus le jeu par
 *   le navigateur intégré de Skyrim Platform. Le gamemode l'écrit dans
 *   data/ui-rp/ au démarrage ; le serveur la sert sur le port 3000 ; chaque
 *   client la charge depuis là. Avantage : pour modifier l'interface, il
 *   suffit de mettre à jour le serveur, pas le kit des joueurs.
 *
 * SERVEUR → JOUEUR : la propriété "rp_boite"
 *   Chaque joueur a une « boîte aux lettres » : ses derniers messages, chacun
 *   avec un numéro qui ne fait qu'augmenter. Le code `updateOwner` (chez le
 *   joueur) repère les messages qu'il n'a pas encore vus et les passe à la
 *   page web.
 *
 * JOUEUR → SERVEUR : l'événement "_rp_interface"
 *   La page web appelle `window.skyrimPlatform.sendMessage("rp", action)`.
 *   Le code client le transmet au serveur avec `ctx.sendEvent(action)`.
 *   Les modules s'inscrivent avec `surAction("chat", ...)`.
 *   ⚠️ Une action vient du client : elle peut être fausse. Vérifie tout.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { config } from "../config";
import pageInterface from "../interface/index.html";
import { surConnexion, surDeconnexion } from "./connexions";
import { evenementClient } from "./evenements";
import { journal } from "./journal";
import { joueursAutour, joueursEnLigne } from "./joueurs";
import { conserve } from "./serveur";

/** Les sortes de messages. L'interface choisit la couleur selon `t`. */
export type TypeMessage =
  | "parler" | "chuchoter" | "crier" | "me" | "do" | "hrp" | "ooc" | "mp"
  | "roll" | "systeme" | "erreur" | "admin" | "annonce" | "mort"
  | "echange" | "echange-fin" | "villes" | "faction" | "contrats" | "contrat";

export interface Message {
  t: TypeMessage;
  /** Le texte affiché. Absent pour les messages qui pilotent l'interface (échange). */
  txt?: string;
  /**
   * Si présent, ce message remplace dans la boîte les anciens messages qui ont
   * la même clé. Pour les états d'interface (fenêtre d'échange) : seul le
   * dernier compte, inutile de renvoyer les anciens (gros) à chaque message.
   */
  remplace?: string;
  [autre: string]: unknown;
}

/** Une action envoyée par l'interface d'un joueur. */
export interface Action {
  type: string;
  [autre: string]: unknown;
}

type GestionnaireAction = (acteur: FormId, action: Action) => void;

const gestionnaires = new Map<string, GestionnaireAction>();
/** acteur → ses derniers messages (avec numéro). */
const boites = conserve("boites", () => new Map<FormId, (Message & { id: number })[]>());
/** Dernier numéro donné. Basé sur l'heure : continue d'augmenter même après un redémarrage. */
const numero = conserve("numeroMessage", () => ({ dernier: 0 }));
/** acteur → heures de ses dernières actions (anti-spam). */
const actionsRecentes = new Map<FormId, number[]>();

// ───────────────────────────────────────────────────────────────────────────
// Envoyer des messages
// ───────────────────────────────────────────────────────────────────────────

/** Envoie un message à un joueur. */
export function envoyerA(acteur: FormId, message: Message): void {
  numero.dernier = Math.max(Date.now(), numero.dernier + 1);
  let anciens = boites.get(acteur) ?? [];
  if (message.remplace) anciens = anciens.filter((m) => m.remplace !== message.remplace);
  const boite = anciens.concat({ ...message, id: numero.dernier });
  const gardes = boite.slice(-config.chat.historique);
  boites.set(acteur, gardes);
  try {
    mp.set(acteur, "rp_boite", { m: gardes });
  } catch (e) {
    journal("messagerie", `Envoi impossible à ${acteur.toString(16)} : ${e}`);
  }
}

/** Envoie le même message à plusieurs joueurs. */
export function envoyerAPlusieurs(acteurs: FormId[], message: Message): void {
  for (const a of acteurs) envoyerA(a, message);
}

/** Envoie un message aux joueurs à moins de `distance` de `source` (source comprise). */
export function envoyerAutour(source: FormId, distance: number, message: Message): FormId[] {
  const destinataires = joueursAutour(source, distance);
  envoyerAPlusieurs(destinataires, message);
  return destinataires;
}

/** Envoie un message à tous les joueurs connectés. */
export function envoyerATous(message: Message): void {
  envoyerAPlusieurs(joueursEnLigne(), message);
}

/** Raccourci : un message d'information du serveur. */
export function informer(acteur: FormId, texte: string): void {
  envoyerA(acteur, { t: "systeme", txt: texte });
}

/** Raccourci : un message d'erreur (commande mal tapée, action refusée...). */
export function erreur(acteur: FormId, texte: string): void {
  envoyerA(acteur, { t: "erreur", txt: texte });
}

// ───────────────────────────────────────────────────────────────────────────
// Recevoir les actions de l'interface
// ───────────────────────────────────────────────────────────────────────────

/** Appelle `gestionnaire` quand l'interface d'un joueur envoie une action de ce type. */
export function surAction(type: string, gestionnaire: GestionnaireAction): void {
  gestionnaires.set(type, gestionnaire);
}

/** Anti-spam : false si le joueur envoie trop d'actions en peu de temps. */
function autoriserAction(acteur: FormId): boolean {
  const maintenant = Date.now();
  const fenetre = config.chat.antiSpam.fenetreSecondes * 1000;
  const recentes = (actionsRecentes.get(acteur) ?? []).filter((t) => maintenant - t < fenetre);
  if (recentes.length >= config.chat.antiSpam.actionsMax) {
    actionsRecentes.set(acteur, recentes);
    return false;
  }
  recentes.push(maintenant);
  actionsRecentes.set(acteur, recentes);
  return true;
}

// ───────────────────────────────────────────────────────────────────────────
// Code exécuté CHEZ LE JOUEUR (textes envoyés au client)
// ───────────────────────────────────────────────────────────────────────────
//
// ⚠️ RECHARGEMENT : quand le gamemode est rechargé, le client exécute le
// nouveau code, mais les fonctions posées par l'ancien avec `ctx.sp.on(...)`
// continuent de tourner. skymp marque alors l'ancien ctx avec `_expired`.
// Chaque `ctx.sp.on` commence donc par `if (ctx._expired) return;`.

/**
 * Code client : une fonction `(sp) => boolean`, vraie si un menu du jeu est
 * ouvert (inventaire, carte, console, création du personnage...).
 * `isInMenuMode` ne suffit pas : avec le mod Skyrim Souls (menus sans pause),
 * il peut répondre « non » alors qu'un menu est ouvert.
 */
export const jsMenuOuvert = `(function () {
  var MENUS = ["Console", "InventoryMenu", "ContainerMenu", "BarterMenu", "GiftMenu",
    "MagicMenu", "MapMenu", "Journal Menu", "TweenMenu", "StatsMenu", "FavoritesMenu",
    "Dialogue Menu", "RaceSex Menu", "Lockpicking Menu", "Book Menu", "Crafting Menu",
    "Training Menu", "Sleep/Wait Menu", "MessageBoxMenu", "Loading Menu", "Main Menu",
    "Mist Menu", "Tutorial Menu", "LevelUp Menu", "Credits Menu"];
  return function (sp) {
    if (sp.Utility.isInMenuMode()) return true;
    for (var i = 0; i < MENUS.length; i++) if (sp.Ui.isMenuOpen(MENUS[i])) return true;
    return false;
  };
})()`;

/**
 * Chez le joueur, une seule fois : charge la page, transmet ses actions au
 * serveur, gère le focus (clavier/souris dans la page ou dans le jeu).
 * Prévient aussi le serveur quand le joueur est vraiment « en jeu » (action
 * "en-jeu" : page chargée, aucun menu ouvert depuis 3 s, donc ni écran de
 * chargement ni création du personnage).
 * `ctx.sp.storage.rp` est partagé avec le code de "rp_boite".
 */
function codeClientInterface(url: string | null, port: number, version: string): string {
  return `
    var rp = ctx.sp.storage.rp || (ctx.sp.storage.rp = {});
    var adresse = ${JSON.stringify(url)} || ctx.sp.settings["skymp5-client"]["server-ip"];
    var urlPage = "http://" + adresse + ":" + ${port} + "/ui-rp/index.html?v=" + ${JSON.stringify(version)};
    var menuOuvert = ${jsMenuOuvert};
    rp.pret = false;
    rp.secours = false;
    rp.debut = Date.now();
    var enJeu = { envoye: false, depuis: 0 };
    ctx.sp.browser.loadUrl(urlPage);
    var DIAG = ${config.interaction.diagnostic ? "true" : "false"};
    function noter(texte) {
      ctx.sp.printConsole(texte);
      if (DIAG) try { ctx.sp.writeLogs("rpdiag", new Date().toISOString().slice(11, 23) + " " + texte); } catch (x) {}
    }
    noter("[RP] Chargement de l'interface : " + urlPage);

    ctx.sp.on("browserMessage", function (e) {
      if (ctx._expired) return;
      var a = e.arguments;
      if (!a || a[0] !== "rp") return;
      var action = a[1];
      if (!action || typeof action.type !== "string") return;
      if (action.type === "pret") { rp.pret = true; rp.secours = false; noter("[RP] Interface chargée"); return; }
      if (action.type === "fermer") { rp.fermer = true; return; }
      if (action.type === "focus") { rp.focus = true; return; }
      ctx.sendEvent(action);
    });

    ctx.sp.on("update", function () {
      if (ctx._expired) return;
      // Page toujours pas chargée après 20 s : on passe aux notifications.
      if (!rp.pret && !rp.secours && Date.now() - rp.debut > 20000) {
        rp.secours = true;
        noter("[RP] Interface injoignable (" + urlPage + "). Messages affichés en notifications.");
      }
      if (rp.pret && !enJeu.envoye) {
        if (menuOuvert(ctx.sp)) enJeu.depuis = 0;
        else if (!enJeu.depuis) enJeu.depuis = Date.now();
        else if (Date.now() - enJeu.depuis > 3000) {
          enJeu.envoye = true;
          ctx.sendEvent({ type: "en-jeu" });
        }
      }
      if (rp.focus) {
        rp.focus = false;
        ctx.sp.browser.setFocused(true);
        ctx.sp.browser.executeJavaScript("window.dispatchEvent(new CustomEvent('skymp5-client:browserFocused', {}))");
      }
      // On rend la main au jeu seulement une fois Entrée relâchée : sinon le
      // jeu voit Entrée enfoncée et rouvre aussitôt le chat.
      if (rp.fermer && !ctx.sp.Input.isKeyPressed(0x1C)) {
        rp.fermer = false;
        ctx.sp.browser.setFocused(false);
        ctx.sp.browser.executeJavaScript("window.dispatchEvent(new CustomEvent('skymp5-client:browserUnfocused', {}))");
      }
    });
  `;
}

/**
 * Chez le joueur, à chaque image tant que "rp_boite" a une valeur : passe les
 * nouveaux messages à la page. Les noms d'objets (échanges) sont trouvés ici,
 * car seul le jeu du joueur les connaît, dans sa langue.
 */
const codeClientBoite = `
  var rp = ctx.sp.storage.rp;
  if (!rp || (!rp.pret && !rp.secours)) return;
  var v = ctx.value;
  if (!v || !v.m || !v.m.length) return;
  var dernier = rp.dernierId || 0;
  var nouveaux = [];
  for (var i = 0; i < v.m.length; i++) {
    if (v.m[i].id > dernier) nouveaux.push(JSON.parse(JSON.stringify(v.m[i])));
  }
  if (!nouveaux.length) return;
  rp.dernierId = nouveaux[nouveaux.length - 1].id;

  for (var j = 0; j < nouveaux.length; j++) {
    var listes = [nouveaux[j].objets, nouveaux[j].donnes, nouveaux[j].inventaire, nouveaux[j].monOffre, nouveaux[j].sonOffre];
    for (var k = 0; k < listes.length; k++) {
      var liste = listes[k];
      if (!liste || !liste.length) continue;
      for (var n = 0; n < liste.length; n++) {
        var o = liste[n];
        var forme = ctx.sp.Game.getFormEx(o.id);
        o.nom = (forme && forme.getName()) || ("Objet " + o.id.toString(16));
      }
    }
  }

  if (rp.secours) {
    for (var s = 0; s < nouveaux.length; s++) {
      if (nouveaux[s].txt) ctx.sp.Debug.notification(nouveaux[s].txt);
    }
    return;
  }
  ctx.sp.browser.executeJavaScript("window.rp && window.rp.recevoir(" + JSON.stringify(nouveaux) + ")");
`;

/** Écrit la page dans data/ui-rp/ si elle a changé. Renvoie sa version. */
function installerPage(): string {
  const version = crypto.createHash("sha1").update(pageInterface).digest("hex").slice(0, 10);
  // Le serveur sert le dossier "data" du dossier où il est lancé (code de skymp).
  const chemin = path.resolve("data", "ui-rp", "index.html");
  const actuel = fs.existsSync(chemin) ? fs.readFileSync(chemin, "utf8") : "";
  if (actuel !== pageInterface) {
    fs.mkdirSync(path.dirname(chemin), { recursive: true });
    fs.writeFileSync(chemin, pageInterface, "utf8");
    journal("messagerie", `Interface écrite dans ${chemin} (version ${version})`);
  }
  return version;
}

/** Le port sur lequel le serveur sert le dossier data (même règle que skymp). */
function portInterface(): number {
  if (config.interface.port) return config.interface.port;
  const port = Number(mp.getServerSettings().port ?? 7777);
  return port === 7777 ? 3000 : port + 1;
}

export function init(): void {
  const version = installerPage();

  mp.makeProperty("rp_boite", {
    isVisibleByOwner: true,
    isVisibleByNeighbors: false,
    updateOwner: codeClientBoite,
    updateNeighbor: "",
  });

  evenementClient(
    "_rp_interface",
    codeClientInterface(config.interface.adresse, portInterface(), version),
    (acteur, action: Action) => {
      if (!action || typeof action !== "object" || typeof action.type !== "string") return;
      if (!autoriserAction(acteur)) return;
      const gestionnaire = gestionnaires.get(action.type);
      if (gestionnaire) gestionnaire(acteur, action);
    }
  );

  // Boîte vide à chaque arrivée : on ne réaffiche pas les messages de la session d'avant.
  surConnexion((acteur, info) => {
    if (info.rechargement) return;
    boites.set(acteur, []);
    mp.set(acteur, "rp_boite", { m: [] });
  });
  surDeconnexion((acteur) => {
    boites.delete(acteur);
    actionsRecentes.delete(acteur);
  });
}
