/**
 * modules/discord — Se connecter au serveur avec son compte Discord.
 *
 * LE PROBLÈME
 *   En offlineMode, c'est le jeu du joueur qui annonce son profileId : en
 *   changeant un chiffre dans skymp5-client-settings.txt, on prend le
 *   personnage d'un autre, on contourne un ban...
 *
 * LA SOLUTION (avec le launcher SkyrimRP)
 *   1. Dans le launcher, le joueur se connecte avec Discord (une seule fois,
 *      ensuite le launcher s'en souvient).
 *   2. Le serveur (portail.ts) vérifie avec le bot qu'il est membre du
 *      serveur Discord (et ses rôles), lui donne un profileId fixe lié à son
 *      compte, et un TICKET signé (tickets.ts).
 *   3. Le launcher écrit profileId + ticket dans skymp5-client-settings.txt
 *      et lance le jeu.
 *   4. À l'arrivée en jeu, le jeu envoie le ticket (événement _rp_ticket).
 *      Tant qu'il n'est pas vérifié, le serveur ignore tout ce que le joueur
 *      fait (core/acces.ts). Ticket absent, faux, expiré, pour un autre
 *      profil ou une autre IP → expulsé.
 *
 * RÔLES DISCORD (rp-donnees/discord.json)
 *   roleJoueur  obligatoire pour jouer (sinon : être membre suffit) ;
 *   roleAdmin   /admin marche sans mot de passe ;
 *   roleBanni   ne peut plus jouer (vérifié à chaque lancement du launcher).
 *   Le bot écrit les arrivées et départs dans salonJournal.
 *
 * COMMANDES
 *   /compte              (joueur) ton compte Discord
 *   /discord             (admin) état, joueurs connectés et leur compte Discord
 *   /discord recharger   (admin) relit les comptes après une modification à la main
 *
 * DÉSACTIVÉ PAR DÉFAUT ("actif": false) : le serveur marche alors comme avant.
 * Mise en place : voir la page Notion « Connexion Discord ».
 */

import { bloquer, debloquer, estBloque, toutDebloquer } from "../../core/acces";
import { commande } from "../../core/commandes";
import { InfoConnexion, infoDe, surConnexion, surDeconnexion } from "../../core/connexions";
import { evenementClient } from "../../core/evenements";
import { journal } from "../../core/journal";
import { joueursEnLigne, nomDe, profilDe } from "../../core/joueurs";
import { erreur, informer } from "../../core/messagerie";
import { definirRoleAdmin } from "../../core/permissions";
import { Minuteur, annuler, conserve, plusTard, toutesLes } from "../../core/serveur";
import { posterJournal } from "./api";
import { nombreDeComptes, oublierCache } from "./comptes";
import { arreterPortail, demarrerPortail } from "./portail";
import { manquants, reglages } from "./reglages";
import { lireTicket } from "./tickets";

/** Joueurs vérifiés → leur compte Discord. */
const verifies = conserve("discordVerifies", () => new Map<FormId, { id: string; pseudo: string }>());
/** Tickets arrivés avant que le personnage soit prêt (surConnexion pas encore passé). */
const recus = new Map<FormId, unknown>();
/** Délai laissé au jeu pour envoyer son ticket. */
const delais = new Map<FormId, Minuteur>();

/** Chez le joueur, une fois : lit le ticket écrit par le launcher et l'envoie. */
const codeClientTicket = `
  var envoye = false;
  ctx.sp.on("update", function () {
    if (ctx._expired || envoye) return;
    envoye = true;
    var s = ctx.sp.settings && ctx.sp.settings["skymp5-client"];
    var ticket = s && s["rp-ticket"];
    ctx.sendEvent({ ticket: typeof ticket === "string" ? ticket : null });
  });
`;

/** Pour les messages Discord : un pseudo ne doit pas casser la mise en forme. */
const echapper = (texte: string) => texte.replace(/[\\*_`~|>]/g, "\\$&");

function refuser(acteur: FormId, info: InfoConnexion, raison: string): void {
  journal("discord", `Connexion refusée : ${nomDe(acteur)} (profil ${info.profileId}, slot ${info.userId}, IP ${info.ip}) : ${raison}`);
  erreur(acteur, "Connexion refusée : lance le jeu avec le launcher SkyrimRP (connexion Discord).");
  // Paquet prévu par skymp : son écran de connexion affiche « connecte-toi via Discord ».
  mp.sendCustomPacket(info.userId, JSON.stringify({ customPacketType: "loginFailedNotLoggedViaDiscord" }));
  const guid = mp.getUserGuid(info.userId);
  plusTard(1000, () => {
    if (mp.isConnected(info.userId) && mp.getUserGuid(info.userId) === guid) mp.kick(info.userId);
  });
}

function verifier(acteur: FormId, info: InfoConnexion, ticket: unknown): void {
  annuler(delais.get(acteur));
  delais.delete(acteur);
  recus.delete(acteur);
  const r = reglages();
  const lu = lireTicket(ticket);
  if (!lu.ok) return refuser(acteur, info, lu.raison);
  const t = lu.contenu;
  if (t.p !== info.profileId) return refuser(acteur, info, `ticket du profil ${t.p} utilisé pour le profil ${info.profileId}`);
  if (r.verifierIp && t.ip !== info.ip) return refuser(acteur, info, `ticket demandé depuis une autre IP (${t.ip})`);

  debloquer(acteur);
  verifies.set(acteur, { id: t.d, pseudo: t.n });
  definirRoleAdmin(acteur, t.a === 1);
  mp.set(acteur, "private.rp_discord", { id: t.d, pseudo: t.n }); // gardé avec le personnage : à qui il est
  journal("discord", `${nomDe(acteur)} vérifié : Discord ${t.n} (${t.d}), profil ${t.p}${t.a ? ", rôle Admin" : ""}`);
  posterJournal(r, `🟢 **${echapper(t.n)}** est arrivé en jeu (${echapper(nomDe(acteur))})`);
  if (t.a) informer(acteur, "Rôle Admin reconnu sur Discord : tape /admin (sans mot de passe) pour activer tes droits.");
}

function attendreTicket(acteur: FormId, info: InfoConnexion): void {
  bloquer(acteur);
  if (recus.has(acteur)) return verifier(acteur, info, recus.get(acteur));
  annuler(delais.get(acteur));
  delais.set(
    acteur,
    plusTard(reglages().delaiTicketSecondes * 1000, () => {
      delais.delete(acteur);
      if (estBloque(acteur) && !verifies.has(acteur) && mp.isConnected(info.userId)) {
        refuser(acteur, info, "aucun ticket reçu (jeu lancé sans le launcher ?)");
      }
    })
  );
}

/**
 * Démarre ou arrête le portail selon discord.json. Appelé toutes les 5 s : passer
 * "actif" à true/false ou changer le port ne demande pas de redémarrer le serveur.
 */
function appliquerReglages(): void {
  const r = reglages();
  if (r.actif) {
    demarrerPortail(r.port); // ne fait rien si le portail tourne déjà sur ce port
  } else {
    arreterPortail();
    toutDebloquer(); // Discord désactivé pendant que des joueurs attendaient leur vérification
  }
}

export function init(): void {
  appliquerReglages();
  toutesLes(5000, appliquerReglages);
  const r = reglages();
  const manque = manquants(r);
  if (r.actif && manque.length) journal("discord", `⚠️ discord.json incomplet (${manque.join(", ")}) : personne ne peut se connecter.`);

  evenementClient(
    "_rp_ticket",
    codeClientTicket,
    (acteur, donnees: { ticket?: unknown }) => {
      if (!reglages().actif || verifies.has(acteur)) return; // renvoyé après un rechargement : déjà fait
      const ticket = donnees && typeof donnees === "object" ? donnees.ticket : null;
      const info = infoDe(acteur);
      if (info) verifier(acteur, info, ticket);
      else recus.set(acteur, ticket); // le personnage n'est pas encore annoncé : on vérifiera à ce moment-là
    },
    { libre: true }
  );

  surConnexion((acteur, info) => {
    if (!reglages().actif || verifies.has(acteur)) return;
    attendreTicket(acteur, info);
  });

  surDeconnexion((acteur) => {
    const v = verifies.get(acteur);
    if (v) posterJournal(reglages(), `🔴 **${echapper(v.pseudo)}** a quitté le jeu`);
    verifies.delete(acteur);
    recus.delete(acteur);
    annuler(delais.get(acteur));
    delais.delete(acteur);
    definirRoleAdmin(acteur, false);
    debloquer(acteur);
  });

  commande({
    nom: "compte",
    usage: "/compte",
    aide: "Le compte Discord lié à ton personnage.",
    executer: (acteur) => {
      if (!reglages().actif) return informer(acteur, "La connexion Discord n'est pas activée sur ce serveur.");
      const v = verifies.get(acteur);
      informer(acteur, v ? `Compte Discord : ${v.pseudo} (profil ${profilDe(acteur)}).` : "Compte pas encore vérifié.");
    },
  });

  commande({
    nom: "discord",
    usage: "/discord [recharger]",
    aide: "Connexion Discord : état, et compte Discord de chaque joueur connecté.",
    admin: true,
    executer: (acteur, args) => {
      if ((args[0] ?? "").toLowerCase() === "recharger") {
        oublierCache();
        return informer(acteur, "Comptes et sessions relus.");
      }
      const r = reglages();
      const manque = manquants(r);
      const etat = !r.actif
        ? "désactivée (\"actif\": false dans discord.json)"
        : manque.length
          ? `activée mais incomplète : il manque ${manque.join(", ")}`
          : `activée, portail sur le port ${r.port}`;
      const lignes = joueursEnLigne().map((j) => {
        const v = verifies.get(j);
        return `  ${nomDe(j)} (profil ${profilDe(j)}) : ${v ? `Discord ${v.pseudo}` : estBloque(j) ? "en attente du ticket" : "non vérifié"}`;
      });
      informer(acteur, [`Connexion Discord ${etat}. ${nombreDeComptes()} compte(s) connu(s).`, ...lignes].join("\n"));
    },
  });
}
