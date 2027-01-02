/**
 * modules/discord/comptes.ts — Qui est qui : compte Discord ↔ profileId.
 *
 * rp-donnees/discord-comptes.json
 *   Un compte Discord = un profileId, donné à la première connexion et
 *   gardé pour toujours (c'est lui qui désigne le personnage dans skymp).
 *   Pour rendre son ancien personnage à quelqu'un, serveur arrêté : ajoute
 *   ou modifie sa ligne { "discordId": "...", "profileId": 3 } AVANT sa
 *   première connexion avec le launcher.
 *
 * rp-donnees/discord-sessions.json
 *   Les launchers connectés (pour ne pas repasser par Discord à chaque
 *   partie). On ne garde qu'une empreinte (SHA-256) de chaque session : le
 *   fichier seul ne permet pas de se faire passer pour quelqu'un.
 */

import * as crypto from "crypto";
import { ecrireJson, lireJson } from "../../core/stockage";
import { reglages } from "./reglages";

export interface Compte {
  discordId: string;
  pseudo: string;
  profileId: number;
  cree: string;
  vu: string;
}

interface FichierComptes {
  _aide?: string;
  comptes: Compte[];
}

interface FichierSessions {
  _aide?: string;
  /** empreinte → session */
  sessions: Record<string, { discordId: string; expire: number }>;
}

const F_COMPTES = "discord-comptes.json";
const F_SESSIONS = "discord-sessions.json";
const maintenant = () => new Date().toISOString().slice(0, 19).replace("T", " ");
const empreinte = (session: string) => crypto.createHash("sha256").update(session).digest("hex");

let comptes: FichierComptes | null = null;
let sessions: FichierSessions | null = null;

function lesComptes(): FichierComptes {
  if (!comptes) {
    const f = lireJson<FichierComptes>(F_COMPTES, {
      _aide: "Compte Discord → profileId. À modifier seulement serveur arrêté. Voir modules/discord/comptes.ts.",
      comptes: [],
    });
    comptes = { ...f, comptes: Array.isArray(f.comptes) ? f.comptes : [] };
  }
  return comptes;
}

function lesSessions(): FichierSessions {
  if (!sessions) {
    const f = lireJson<FichierSessions>(F_SESSIONS, { _aide: "Launchers connectés (empreintes). Supprimer ce fichier déconnecte tout le monde.", sessions: {} });
    sessions = { ...f, sessions: f.sessions && typeof f.sessions === "object" ? f.sessions : {} };
  }
  return sessions;
}

/** Relit les fichiers (après une modification à la main). */
export function oublierCache(): void {
  comptes = null;
  sessions = null;
}

export function compteDe(discordId: string): Compte | undefined {
  return lesComptes().comptes.find((c) => c.discordId === discordId);
}

export function compteDuProfil(profileId: number): Compte | undefined {
  return lesComptes().comptes.find((c) => c.profileId === profileId);
}

export function nombreDeComptes(): number {
  return lesComptes().comptes.length;
}

/** Le compte de ce joueur Discord, créé (avec un nouveau profileId) s'il n'existe pas. */
export function compteOuNouveau(discordId: string, pseudo: string): Compte {
  const f = lesComptes();
  let c = f.comptes.find((x) => x.discordId === discordId);
  if (!c) {
    const pris = f.comptes.map((x) => x.profileId);
    const profileId = Math.max(reglages().premierProfil - 1, ...pris) + 1;
    c = { discordId, pseudo, profileId, cree: maintenant(), vu: maintenant() };
    f.comptes.push(c);
  } else {
    c.pseudo = pseudo;
    c.vu = maintenant();
  }
  ecrireJson(F_COMPTES, f);
  return c;
}

/** Nouvelle session pour ce compte. Renvoie le secret à donner au launcher (jamais stocké tel quel). */
export function ouvrirSession(discordId: string): string {
  const f = lesSessions();
  const session = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  for (const [k, s] of Object.entries(f.sessions)) if (s.expire < now) delete f.sessions[k];
  f.sessions[empreinte(session)] = { discordId, expire: now + reglages().sessionJours * 86_400_000 };
  ecrireJson(F_SESSIONS, f);
  return session;
}

/** Le compte Discord d'une session encore valable (prolongée au passage), ou null. */
export function lireSession(session: unknown): string | null {
  if (typeof session !== "string" || session.length < 20 || session.length > 200) return null;
  const f = lesSessions();
  const cle = empreinte(session);
  const s = f.sessions[cle];
  if (!s) return null;
  if (s.expire < Date.now()) {
    delete f.sessions[cle];
    ecrireJson(F_SESSIONS, f);
    return null;
  }
  // Prolongée au plus une fois par heure : le launcher fait des centaines de
  // requêtes en téléchargeant le jeu, inutile de réécrire le fichier à chaque fois.
  const expire = Date.now() + reglages().sessionJours * 86_400_000;
  if (expire - s.expire > 3_600_000) {
    s.expire = expire;
    ecrireJson(F_SESSIONS, f);
  }
  return s.discordId;
}

export function fermerSession(session: unknown): void {
  if (typeof session !== "string") return;
  const f = lesSessions();
  const cle = empreinte(session);
  if (f.sessions[cle]) {
    delete f.sessions[cle];
    ecrireJson(F_SESSIONS, f);
  }
}

/** Ferme toutes les sessions d'un compte (ex. : banni). */
export function fermerSessionsDe(discordId: string): void {
  const f = lesSessions();
  let change = false;
  for (const [k, s] of Object.entries(f.sessions)) {
    if (s.discordId === discordId) {
      delete f.sessions[k];
      change = true;
    }
  }
  if (change) ecrireJson(F_SESSIONS, f);
}
