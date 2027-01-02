/**
 * modules/discord/portail.ts — Le petit serveur web auquel parle le launcher.
 *
 *   GET  /api/statut      nom du serveur, joueurs en ligne (toujours répond)
 *   GET  /api/config      de quoi ouvrir la page de connexion Discord
 *   POST /api/connexion   { code }     le launcher revient de Discord
 *                         → { session, profileId, pseudo, ticket, expire, admin }
 *   POST /api/ticket      { session }  nouvelle partie, sans repasser par Discord
 *                         → { profileId, pseudo, ticket, expire, admin }
 *   POST /api/deconnexion { session }  « changer de compte » dans le launcher
 *   GET  /api/kit         la liste signée des fichiers à installer (voir kit.ts)
 *   GET  /api/kit/<sha256> un de ces fichiers
 *                         (ces deux-là : en-tête « Authorization: Session <session> »)
 *
 * En cas de refus : un code HTTP (401, 403...) et { erreur, message }, où
 * `message` est une phrase en français que le launcher affiche telle quelle.
 *
 * Il tourne dans le même programme que le serveur de jeu (pas de service en
 * plus à gérer sur le VPS). Le serveur web survit au rechargement du
 * gamemode : seule la fonction qui répond est remplacée.
 *
 * Pas de HTTPS : la session et le ticket passent en clair sur le réseau.
 * Acceptable entre amis ; pour mieux, mettre un nom de domaine et un
 * reverse proxy (Caddy) devant.
 */

import * as http from "http";
import { journal } from "../../core/journal";
import { joueursEnLigne } from "../../core/joueurs";
import { conserve } from "../../core/serveur";
import { profilBanni } from "../blacklist";
import { ErreurDiscord, echangerCode, membre, utilisateur } from "./api";
import { Compte, compteDe, compteOuNouveau, fermerSession, fermerSessionsDe, lireSession, ouvrirSession } from "./comptes";
import { Reglages, manquants, reglages } from "./reglages";
import { envoyerObjet, lireKit } from "./kit";
import { creerTicket } from "./tickets";

type Reponse = [statut: number, corps: Record<string, unknown>];

interface EtatPortail {
  serveur: http.Server | null;
  port: number;
  /** La fonction de la version ACTUELLE du gamemode. */
  gestionnaire: ((req: http.IncomingMessage, res: http.ServerResponse) => void) | null;
}

const etat = conserve("portailDiscord", (): EtatPortail => ({ serveur: null, port: 0, gestionnaire: null }));

export function demarrerPortail(port: number): void {
  if (!etat.serveur || etat.port !== port) {
    arreterPortail();
    // Ce serveur survit aux rechargements : il appelle toujours etat.gestionnaire,
    // que chaque nouvelle version du gamemode remplace (ligne du dessous).
    const serveur = http.createServer((req, res) => {
      const g = etat.gestionnaire;
      if (g) g(req, res);
      else {
        res.statusCode = 503;
        res.end();
      }
    });
    serveur.requestTimeout = 20_000;
    serveur.headersTimeout = 10_000;
    serveur.on("error", (e) => journal("discord", `⚠️ Portail (port ${port}) : ${e}`));
    serveur.listen(port, () => journal("discord", `Portail du launcher à l'écoute sur le port ${port}`));
    etat.serveur = serveur;
    etat.port = port;
  }
  etat.gestionnaire = (req, res) => void traiter(req, res);
}

export function arreterPortail(): void {
  if (etat.serveur) {
    etat.serveur.close();
    journal("discord", "Portail du launcher arrêté");
  }
  etat.serveur = null;
  etat.port = 0;
  etat.gestionnaire = null;
}

// ───────────────────────────────────────────────────────────────────────────

class ErreurRequete extends Error {}

const ipDe = (req: http.IncomingMessage) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");

/** Anti-abus : 30 requêtes par minute et par IP. */
const requetes = new Map<string, number[]>();
function autoriser(ip: string): boolean {
  const maintenant = Date.now();
  const recentes = (requetes.get(ip) ?? []).filter((t) => maintenant - t < 60_000);
  if (requetes.size > 5000) requetes.clear();
  if (recentes.length >= 30) {
    requetes.set(ip, recentes);
    return false;
  }
  recentes.push(maintenant);
  requetes.set(ip, recentes);
  return true;
}

function lireCorps(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok, ko) => {
    const morceaux: Buffer[] = [];
    let taille = 0;
    req.on("data", (c: Buffer) => {
      taille += c.length;
      if (taille > 8192) {
        ko(new ErreurRequete("requête trop grosse"));
        req.destroy();
      } else morceaux.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(morceaux).toString("utf8") || "{}");
        ok(v && typeof v === "object" ? v : {});
      } catch {
        ko(new ErreurRequete("JSON invalide"));
      }
    });
    req.on("error", ko);
  });
}

function repondre(res: http.ServerResponse, [statut, corps]: Reponse): void {
  if (res.headersSent) return;
  res.writeHead(statut, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(corps));
}

const refus = (statut: number, erreur: string, message: string): Reponse => [statut, { erreur, message }];

/** Session envoyée par le launcher dans l'en-tête « Authorization: Session <secret> ». */
function sessionDe(req: http.IncomingMessage): string | null {
  const m = /^Session (\S+)$/.exec(req.headers.authorization ?? "");
  return m ? m[1] : null;
}

/** Téléchargements en cours par IP (le launcher en fait quelques-uns à la fois). */
const telechargements = new Map<string, number>();

/**
 * GET /api/kit/<sha256>. Hors de la limite de 30 requêtes par minute (installer
 * le jeu en demande des centaines), mais seulement avec une session valide.
 */
async function servirObjet(req: http.IncomingMessage, res: http.ServerResponse, ip: string, sha: string): Promise<void> {
  const r = reglages();
  if (!r.actif) return repondre(res, refus(503, "inactif", "La connexion Discord n'est pas configurée sur ce serveur."));
  if (!lireSession(sessionDe(req))) {
    if (!autoriser(ip)) return repondre(res, refus(429, "trop-de-requetes", "Trop de demandes. Réessaie dans une minute."));
    return repondre(res, refus(401, "session", "Reconnecte-toi avec Discord."));
  }
  const enCours = telechargements.get(ip) ?? 0;
  if (enCours >= 8) return repondre(res, refus(429, "trop-de-requetes", "Trop de téléchargements en même temps."));
  telechargements.set(ip, enCours + 1);
  try {
    if (!(await envoyerObjet(r, sha, res))) repondre(res, refus(404, "introuvable", "Fichier introuvable sur le serveur. Préviens l'admin."));
  } finally {
    const reste = (telechargements.get(ip) ?? 1) - 1;
    if (reste > 0) telechargements.set(ip, reste);
    else telechargements.delete(ip);
  }
}

async function traiter(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const ip = ipDe(req);
  try {
    const chemin = new URL(req.url ?? "/", "http://portail").pathname;
    const objet = /^\/api\/kit\/([0-9a-f]{64})$/.exec(chemin);
    if (req.method === "GET" && objet) return await servirObjet(req, res, ip, objet[1]);
    if (!autoriser(ip)) return repondre(res, refus(429, "trop-de-requetes", "Trop de demandes. Réessaie dans une minute."));
    const r = reglages();

    if (req.method === "GET" && chemin === "/api/statut") {
      return repondre(res, [200, {
        nom: r.nomServeur,
        enLigne: joueursEnLigne().length,
        max: Number(mp.getServerSettings().maxPlayers ?? 0),
        discord: r.actif,
        version: 1,
      }]);
    }
    if (!r.actif || manquants(r).length) {
      return repondre(res, refus(503, "inactif", "La connexion Discord n'est pas configurée sur ce serveur."));
    }
    if (req.method === "GET" && chemin === "/api/config") {
      return repondre(res, [200, { clientId: r.clientId, redirectUri: r.redirectUri, urlAutorisation: r.urlAutorisation, scope: "identify" }]);
    }
    if (req.method === "GET" && chemin === "/api/kit") return repondre(res, await kit(r, sessionDe(req)));
    if (req.method !== "POST") return repondre(res, refus(404, "introuvable", "Adresse inconnue."));

    const corps = await lireCorps(req);
    switch (chemin) {
      case "/api/connexion":
        return repondre(res, await connexion(r, corps, ip));
      case "/api/ticket":
        return repondre(res, await ticket(r, corps, ip));
      case "/api/deconnexion":
        fermerSession(corps.session);
        return repondre(res, [200, { ok: true }]);
    }
    return repondre(res, refus(404, "introuvable", "Adresse inconnue."));
  } catch (e) {
    if (e instanceof ErreurRequete) return repondre(res, refus(400, "requete", `Requête invalide : ${e.message}.`));
    if (e instanceof ErreurDiscord) {
      journal("discord", `⚠️ ${e.message}`);
      if (e.statut === 401 || e.statut === 403) {
        journal("discord", "⚠️ Vérifie botToken dans discord.json, et que le bot est bien invité sur le serveur Discord (guildId).");
      }
      return e.statut >= 400 && e.statut < 500 && e.message.startsWith("échange")
        ? repondre(res, refus(400, "code", "Discord a refusé la connexion. Recommence."))
        : repondre(res, refus(502, "discord", "Discord ne répond pas correctement. Réessaie dans un instant."));
    }
    journal("discord", `⚠️ Portail : erreur ${e}`);
    repondre(res, refus(500, "interne", "Erreur du serveur."));
  }
}

/** Le joueur peut-il jouer d'après Discord ? Renvoie un refus, ou s'il a le rôle Admin. */
async function verifierMembre(r: Reglages, discordId: string): Promise<{ refus: Reponse } | { admin: boolean }> {
  const m = await membre(r, discordId);
  if (!m) return { refus: refus(403, "pas-membre", "Rejoins d'abord le serveur Discord, puis réessaie.") };
  if (r.roleBanni && m.roles.includes(r.roleBanni)) return { refus: refus(403, "banni", "Tu es banni de ce serveur.") };
  if (r.roleJoueur && !m.roles.includes(r.roleJoueur)) {
    return { refus: refus(403, "pas-joueur", "Il te manque le rôle pour jouer : demande-le sur le Discord.") };
  }
  return { admin: !!r.roleAdmin && m.roles.includes(r.roleAdmin) };
}

function ticketPour(r: Reglages, compte: Compte, admin: boolean, ip: string): Record<string, unknown> {
  const expire = Date.now() + r.ticketHeures * 3_600_000;
  return {
    profileId: compte.profileId,
    pseudo: compte.pseudo,
    admin,
    expire,
    ticket: creerTicket({ p: compte.profileId, d: compte.discordId, n: compte.pseudo, ip, a: admin ? 1 : 0, exp: expire }),
  };
}

async function connexion(r: Reglages, corps: Record<string, unknown>, ip: string): Promise<Reponse> {
  const code = corps.code;
  if (typeof code !== "string" || !code || code.length > 200) return refus(400, "code", "Connexion Discord incomplète. Recommence.");
  const jeton = await echangerCode(r, code);
  const u = await utilisateur(r, jeton);
  const v = await verifierMembre(r, u.id);
  if ("refus" in v) {
    journal("discord", `Connexion refusée pour ${u.pseudo} (Discord ${u.id}) : ${v.refus[1].erreur}`);
    return v.refus;
  }
  const compte = compteOuNouveau(u.id, u.pseudo);
  if (profilBanni(compte.profileId)) return refus(403, "banni", "Tu es banni de ce serveur.");
  const session = ouvrirSession(u.id);
  journal("discord", `Launcher connecté : ${u.pseudo} (Discord ${u.id}, profil ${compte.profileId})`);
  return [200, { session, ...ticketPour(r, compte, v.admin, ip) }];
}

/** La liste signée des fichiers, pour un joueur qui a le droit de jouer. */
async function kit(r: Reglages, session: string | null): Promise<Reponse> {
  const discordId = lireSession(session);
  const compte = discordId ? compteDe(discordId) : undefined;
  if (!discordId || !compte) return refus(401, "session", "Reconnecte-toi avec Discord.");
  const v = await verifierMembre(r, discordId);
  if ("refus" in v) return v.refus;
  if (profilBanni(compte.profileId)) return refus(403, "banni", "Tu es banni de ce serveur.");
  const contenu = lireKit(r);
  if (!contenu) return refus(404, "pas-de-kit", "Les fichiers du jeu ne sont pas encore publiés sur le serveur. Préviens l'admin.");
  try {
    return [200, JSON.parse(contenu.toString("utf8"))];
  } catch {
    return refus(500, "kit-illisible", "Les fichiers publiés sur le serveur sont abîmés. Préviens l'admin.");
  }
}

async function ticket(r: Reglages, corps: Record<string, unknown>, ip: string): Promise<Reponse> {
  const discordId = lireSession(corps.session);
  if (!discordId) return refus(401, "session", "Reconnecte-toi avec Discord.");
  const compte = compteDe(discordId);
  if (!compte) return refus(401, "session", "Reconnecte-toi avec Discord.");
  const v = await verifierMembre(r, discordId);
  if ("refus" in v) {
    if (v.refus[1].erreur === "banni") fermerSessionsDe(discordId);
    return v.refus;
  }
  if (profilBanni(compte.profileId)) return refus(403, "banni", "Tu es banni de ce serveur.");
  return [200, ticketPour(r, compte, v.admin, ip)];
}
