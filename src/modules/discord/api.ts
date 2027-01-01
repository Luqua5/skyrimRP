/**
 * modules/discord/api.ts — Les appels à Discord (HTTPS, sans bibliothèque).
 *
 *   echangerCode  le launcher a reçu un « code » de Discord : on l'échange
 *                 contre un jeton d'accès (avec la clé secrète de l'appli,
 *                 qui ne quitte jamais le serveur) ;
 *   utilisateur   avec ce jeton : qui est-ce ? (identifiant, pseudo) ;
 *   membre        avec le bot : est-il sur le serveur Discord, quels rôles ?
 *   posterJournal avec le bot : un message dans le salon de journal.
 *
 * Doc Discord : https://discord.com/developers/docs/topics/oauth2
 */

import { journal } from "../../core/journal";
import { Reglages } from "./reglages";

export class ErreurDiscord extends Error {
  constructor(message: string, readonly statut: number) {
    super(message);
  }
}

async function appeler(url: string, init: RequestInit): Promise<{ statut: number; json: any }> {
  let reponse: Response;
  try {
    reponse = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new ErreurDiscord(`Discord injoignable (${e})`, 0);
  }
  let json: any = null;
  try {
    json = await reponse.json();
  } catch {
    // réponse vide ou pas en JSON
  }
  return { statut: reponse.status, json };
}

export async function echangerCode(r: Reglages, code: string): Promise<string> {
  const { statut, json } = await appeler(`${r.apiDiscord}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: r.clientId,
      client_secret: r.clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: r.redirectUri,
    }).toString(),
  });
  if (statut !== 200 || typeof json?.access_token !== "string") {
    throw new ErreurDiscord(`échange du code refusé (HTTP ${statut}${json?.error ? ` : ${json.error}` : ""})`, statut);
  }
  return json.access_token;
}

export async function utilisateur(r: Reglages, jeton: string): Promise<{ id: string; pseudo: string }> {
  const { statut, json } = await appeler(`${r.apiDiscord}/users/@me`, {
    headers: { Authorization: `Bearer ${jeton}` },
  });
  if (statut !== 200 || typeof json?.id !== "string") throw new ErreurDiscord(`utilisateur illisible (HTTP ${statut})`, statut);
  return { id: json.id, pseudo: String(json.global_name || json.username || json.id).slice(0, 40) };
}

/** Les rôles du joueur sur le serveur Discord, ou null s'il n'en est pas membre. */
export async function membre(r: Reglages, discordId: string): Promise<{ roles: string[] } | null> {
  const { statut, json } = await appeler(`${r.apiDiscord}/guilds/${r.guildId}/members/${discordId}`, {
    headers: { Authorization: `Bot ${r.botToken}` },
  });
  if (statut === 404) return null;
  if (statut !== 200) throw new ErreurDiscord(`le bot n'a pas pu lire le membre (HTTP ${statut})`, statut);
  return { roles: Array.isArray(json?.roles) ? json.roles.map(String) : [] };
}

/** Message dans le salon de journal (s'il est configuré). N'attend pas, ne plante jamais. */
export function posterJournal(r: Reglages, texte: string): void {
  if (!r.salonJournal || !r.botToken) return;
  appeler(`${r.apiDiscord}/channels/${r.salonJournal}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${r.botToken}`, "Content-Type": "application/json" },
    // allowed_mentions vide : un pseudo comme "@everyone" ne notifie personne.
    body: JSON.stringify({ content: texte.slice(0, 1900), allowed_mentions: { parse: [] } }),
  })
    .then(({ statut }) => {
      if (statut >= 300) journal("discord", `Message au salon de journal refusé (HTTP ${statut})`);
    })
    .catch((e) => journal("discord", `Message au salon de journal impossible : ${e}`));
}
