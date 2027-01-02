/**
 * modules/discord/reglages.ts — Le fichier rp-donnees/discord.json.
 *
 * Il contient des SECRETS (clé de l'application, jeton du bot) : il est
 * dans rp-donnees/ (jamais servi sur internet) et jamais dans le code ni sur
 * GitHub. Sur le VPS : chmod 600 rp-donnees/discord.json
 *
 * Il est relu dès qu'il change : pas besoin de redémarrer, même pour activer
 * Discord ou changer le port (le portail suit le fichier, vérifié toutes les 5 s).
 */

import * as fs from "fs";
import { journal } from "../../core/journal";
import { cheminDonnees, lireJson } from "../../core/stockage";

export interface Reglages {
  _aide?: string;
  /** false : pas de connexion Discord, le serveur marche comme avant (profileId libre). */
  actif: boolean;
  /** Port du portail (le launcher s'y connecte). À ouvrir sur le VPS : sudo ufw allow <port>/tcp */
  port: number;
  /** Nom affiché dans le launcher. */
  nomServeur: string;

  // ── Application Discord (portail développeur, onglet OAuth2) ──
  clientId: string;
  clientSecret: string;
  /** Adresse de retour déclarée dans l'application Discord. Le launcher écoute dessus. */
  redirectUri: string;

  // ── Bot (onglet Bot), invité sur le serveur Discord ──
  botToken: string;
  /** Identifiant du serveur Discord (clic droit sur le serveur → Copier l'identifiant). */
  guildId: string;
  /** Rôle obligatoire pour jouer ("" = il suffit d'être membre du serveur Discord). */
  roleJoueur: string;
  /** Rôle qui permet /admin sans mot de passe ("" = aucun). */
  roleAdmin: string;
  /** Rôle qui interdit de jouer ("" = aucun). */
  roleBanni: string;
  /** Salon où le bot écrit les connexions et déconnexions ("" = aucun). */
  salonJournal: string;

  // ── Réglages fins ──
  /** Le ticket n'est accepté que depuis l'IP qui l'a demandé (conseillé). */
  verifierIp: boolean;
  /** Durée de validité d'un ticket (à relancer le launcher après). */
  ticketHeures: number;
  /** Durée pendant laquelle le launcher reste connecté sans repasser par Discord. */
  sessionJours: number;
  /** Temps laissé au jeu pour envoyer son ticket après l'arrivée du personnage. */
  delaiTicketSecondes: number;
  /** Premier profileId donné aux nouveaux comptes. */
  premierProfil: number;
  /**
   * Dossier des fichiers que le launcher télécharge (publiés par generer_kit.ps1 -Publier).
   * Relatif au dossier du serveur. Surtout pas dans data/ (public sur le port 3000).
   */
  dossierKit: string;
  /** Adresses de Discord (à ne changer que pour les tests). */
  apiDiscord: string;
  urlAutorisation: string;
}

const FICHIER = "discord.json";

export const PAR_DEFAUT: Reglages = {
  _aide:
    "Connexion avec Discord via le launcher. Voir modules/discord/index.ts. " +
    "Ce fichier contient des secrets : ne le partage pas, chmod 600 sur le VPS.",
  actif: false,
  port: 7780,
  nomServeur: "SkyrimRP",
  clientId: "",
  clientSecret: "",
  redirectUri: "http://127.0.0.1:53134/discord",
  botToken: "",
  guildId: "",
  roleJoueur: "",
  roleAdmin: "",
  roleBanni: "",
  salonJournal: "",
  verifierIp: true,
  ticketHeures: 12,
  sessionJours: 30,
  delaiTicketSecondes: 30,
  premierProfil: 1000,
  dossierKit: "kit",
  apiDiscord: "https://discord.com/api/v10",
  urlAutorisation: "https://discord.com/oauth2/authorize",
};

let cache: { mtime: number; valeur: Reglages } | null = null;

/** Les réglages actuels (relus si le fichier a changé). */
export function reglages(): Reglages {
  const chemin = cheminDonnees(FICHIER);
  let mtime = -1;
  try {
    mtime = fs.statSync(chemin).mtimeMs;
  } catch {
    // absent : lireJson le crée avec les valeurs par défaut
  }
  if (cache && cache.mtime === mtime) return cache.valeur;
  const lu = lireJson<Partial<Reglages>>(FICHIER, PAR_DEFAUT);
  if (mtime === -1) {
    // Tout juste créé : lisible par le seul compte du serveur (il va contenir des secrets).
    try {
      fs.chmodSync(chemin, 0o600);
    } catch {
      // sans effet sous Windows
    }
  }
  const valeur: Reglages = { ...PAR_DEFAUT, ...lu };
  try {
    mtime = fs.statSync(chemin).mtimeMs;
  } catch {
    mtime = -1;
  }
  cache = { mtime, valeur };
  const manque = manquants(valeur);
  if (valeur.actif && manque.length) {
    journal("discord", `⚠️ discord.json : actif, mais il manque ${manque.join(", ")}. Personne ne pourra se connecter.`);
  }
  return valeur;
}

/** Les réglages obligatoires qui ne sont pas remplis. */
export function manquants(r: Reglages): string[] {
  return (["clientId", "clientSecret", "redirectUri", "botToken", "guildId"] as const).filter((k) => !r[k]);
}
