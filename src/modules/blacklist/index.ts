/**
 * modules/blacklist — Bannir des joueurs.
 *
 * Deux listes, dans rp-donnees/blacklist.json :
 *   - profils : les profileId bannis ;
 *   - ips     : les adresses IP bannies.
 * Le fichier peut aussi se modifier à la main sur le VPS : il est relu à
 * chaque connexion.
 *
 * ⚠️ LIMITE IMPORTANTE (offlineMode)
 *   C'est le joueur qui annonce son profileId. Un banni peut revenir en
 *   changeant le numéro dans son skymp5-client-settings.txt. Le ban par IP
 *   complète (l'IP ne se choisit pas aussi facilement), mais une IP peut
 *   changer (box redémarrée, 4G, VPN). Pour un serveur entre amis, ça suffit
 *   à écarter un fauteur de troubles ; une vraie protection demanderait des
 *   comptes avec mot de passe.
 *
 * POURQUOI PAS mp.onLoginAttempt ?
 *   skymp ne l'appelle jamais en offlineMode (voir types/mp.d.ts). On écoute
 *   donc nous-mêmes les connexions (core/connexions.ts).
 */

import { commande, joueurCible } from "../../core/commandes";
import { surConnexion } from "../../core/connexions";
import { journal } from "../../core/journal";
import { nomDe, profilDe, userDe } from "../../core/joueurs";
import { erreur, informer } from "../../core/messagerie";
import { plusTard, surServeur } from "../../core/serveur";
import { ecrireJson, lireJson } from "../../core/stockage";
import { nettoyer } from "../chat";

interface Ban {
  raison: string;
  par: string;
  date: string;
  /** Nom du personnage au moment du ban, pour s'y retrouver. */
  nom?: string;
}

interface FichierBlacklist {
  profils: (Ban & { profileId: number })[];
  ips: (Ban & { ip: string })[];
}

const FICHIER = "blacklist.json";
const lire = () => {
  const f = lireJson<FichierBlacklist>(FICHIER, { profils: [], ips: [] });
  return { profils: f.profils ?? [], ips: f.ips ?? [] };
};

/** Ce profil est-il banni ? (utilisé aussi par modules/discord, avant même la connexion au jeu) */
export function profilBanni(profileId: number): boolean {
  return lire().profils.some((b) => b.profileId === profileId);
}

/** Refuse la connexion : prévient le client (qui se déconnecte de lui-même), puis l'expulse au cas où. */
function refuser(userId: number, motif: string): void {
  const guid = mp.getUserGuid(userId);
  journal("blacklist", `Connexion refusée (slot ${userId}, IP ${mp.getUserIp(userId)}) : ${motif}`);
  // Paquet prévu par skymp pour un joueur banni (skymp5-client, authService.ts).
  mp.sendCustomPacket(userId, JSON.stringify({ customPacketType: "loginFailedBanned" }));
  plusTard(1000, () => {
    if (mp.isConnected(userId) && mp.getUserGuid(userId) === guid) mp.kick(userId);
  });
}

function expulser(acteur: FormId, motif: string): void {
  const userId = userDe(acteur);
  if (userId !== null) refuser(userId, motif);
}

const maintenant = () => new Date().toISOString().slice(0, 19).replace("T", " ");

export function init(): void {
  // 1. Dès la connexion réseau (avant même le choix du personnage) : l'IP.
  surServeur("connect", (userId) => {
    const ip = mp.getUserIp(userId);
    const ban = lire().ips.find((b) => b.ip === ip);
    if (ban) refuser(userId, `IP ${ip} bannie (${ban.raison})`);
  });

  // 2. Quand on connaît son profileId : le profil.
  surConnexion((acteur, info) => {
    const ban = lire().profils.find((b) => b.profileId === info.profileId);
    if (ban) expulser(acteur, `profil ${info.profileId} banni (${ban.raison})`);
  });

  commande({
    nom: "ban",
    usage: "/ban joueur [raison]",
    aide: "Bannit le profil d'un joueur connecté et l'expulse.",
    admin: true,
    executer: (acteur, args) => {
      const cible = joueurCible(acteur, args[0]);
      if (cible === null) return;
      if (cible === acteur) return erreur(acteur, "Tu ne peux pas te bannir toi-même.");
      const raison = nettoyer(args.slice(1).join(" ")) || "aucune raison donnée";
      const profileId = profilDe(cible);
      const f = lire();
      if (!f.profils.some((b) => b.profileId === profileId)) {
        f.profils.push({ profileId, nom: nomDe(cible), raison, par: nomDe(acteur), date: maintenant() });
        ecrireJson(FICHIER, f);
      }
      journal("blacklist", `${nomDe(acteur)} bannit ${nomDe(cible)} (profil ${profileId}) : ${raison}`);
      informer(acteur, `${nomDe(cible)} (profil ${profileId}) est banni. Pense aussi à /banip si besoin.`);
      expulser(cible, `banni par ${nomDe(acteur)}`);
    },
  });

  commande({
    nom: "banprofil",
    usage: "/banprofil profileId [raison]",
    aide: "Bannit un profileId (joueur connecté ou non).",
    admin: true,
    executer: (acteur, args) => {
      const profileId = Number(args[0]);
      if (!Number.isInteger(profileId)) return erreur(acteur, "Utilisation : /banprofil profileId [raison]");
      const raison = nettoyer(args.slice(1).join(" ")) || "aucune raison donnée";
      const f = lire();
      if (f.profils.some((b) => b.profileId === profileId)) return erreur(acteur, `Le profil ${profileId} est déjà banni.`);
      f.profils.push({ profileId, raison, par: nomDe(acteur), date: maintenant() });
      ecrireJson(FICHIER, f);
      journal("blacklist", `${nomDe(acteur)} bannit le profil ${profileId} : ${raison}`);
      informer(acteur, `Profil ${profileId} banni.`);
    },
  });

  commande({
    nom: "banip",
    usage: "/banip joueur|adresseIP [raison]",
    aide: "Bannit l'adresse IP d'un joueur connecté, ou une IP donnée.",
    admin: true,
    executer: (acteur, args) => {
      const raison = nettoyer(args.slice(1).join(" ")) || "aucune raison donnée";
      let ip = args[0] ?? "";
      let cible: FormId | null = null;
      const ressembleAUneIp = /^[0-9a-f.:]+$/i.test(ip) && (ip.includes(".") || ip.includes(":"));
      if (!ressembleAUneIp) {
        cible = joueurCible(acteur, args[0]);
        if (cible === null) return;
        if (cible === acteur) return erreur(acteur, "Tu ne peux pas te bannir toi-même.");
        const userId = userDe(cible);
        if (userId === null) return erreur(acteur, "Ce joueur n'est plus connecté.");
        ip = mp.getUserIp(userId);
      }
      const f = lire();
      if (!f.ips.some((b) => b.ip === ip)) {
        f.ips.push({ ip, nom: cible !== null ? nomDe(cible) : undefined, raison, par: nomDe(acteur), date: maintenant() });
        ecrireJson(FICHIER, f);
      }
      journal("blacklist", `${nomDe(acteur)} bannit l'IP ${ip}${cible !== null ? ` (${nomDe(cible)})` : ""} : ${raison}`);
      informer(acteur, `IP ${ip} bannie.`);
      if (cible !== null) expulser(cible, `IP bannie par ${nomDe(acteur)}`);
    },
  });

  commande({
    nom: "unban",
    usage: "/unban profileId|adresseIP",
    aide: "Retire un bannissement.",
    admin: true,
    executer: (acteur, args) => {
      const cle = args[0];
      if (!cle) return erreur(acteur, "Utilisation : /unban profileId|adresseIP");
      const f = lire();
      const avant = f.profils.length + f.ips.length;
      f.profils = f.profils.filter((b) => String(b.profileId) !== cle);
      f.ips = f.ips.filter((b) => b.ip !== cle);
      if (f.profils.length + f.ips.length === avant) return erreur(acteur, `Aucun bannissement pour « ${cle} ».`);
      ecrireJson(FICHIER, f);
      journal("blacklist", `${nomDe(acteur)} retire le bannissement de ${cle}`);
      informer(acteur, `Bannissement de ${cle} retiré.`);
    },
  });

  commande({
    nom: "bans",
    usage: "/bans",
    aide: "Liste des bannissements.",
    admin: true,
    executer: (acteur) => {
      const f = lire();
      const lignes = [
        ...f.profils.map((b) => `profil ${b.profileId}${b.nom ? ` (${b.nom})` : ""} — ${b.raison} — par ${b.par}, ${b.date}`),
        ...f.ips.map((b) => `IP ${b.ip}${b.nom ? ` (${b.nom})` : ""} — ${b.raison} — par ${b.par}, ${b.date}`),
      ];
      informer(acteur, lignes.length ? ["Bannissements :", ...lignes].join("\n") : "Aucun bannissement.");
    },
  });
}
