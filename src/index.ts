/**
 * index.ts — Point d'entrée du gamemode.
 *
 * esbuild part de ce fichier, suit tous les `import`, et assemble le tout dans
 * dist/gamemode.js, le seul fichier que le serveur skymp charge.
 *
 * Pour ajouter une fonctionnalité : crée src/modules/<nom>/index.ts avec une
 * fonction `init()`, puis importe-la et appelle-la ci-dessous.
 * Pour en désactiver une : commente sa ligne `init` (sauf le socle, dont les
 * autres modules dépendent).
 */

import * as connexions from "./core/connexions";
import * as interactions from "./core/interactions";
import { journal } from "./core/journal";
import * as messagerie from "./core/messagerie";
import * as admin from "./modules/admin";
import * as artisanat from "./modules/artisanat";
import * as blacklist from "./modules/blacklist";
import * as chat from "./modules/chat";
import * as contrats from "./modules/contrats";
import * as discord from "./modules/discord";
import * as echange from "./modules/echange";
import * as factions from "./modules/factions";
import * as metiers from "./modules/metiers";
import * as mort from "./modules/mort";
import * as roll from "./modules/roll";
import * as villes from "./modules/villes";

journal("gamemode", "Chargement...");

// Le socle.
connexions.init();
messagerie.init();
interactions.init();

// Les modules. La blacklist en premier : un banni est refusé avant que les
// autres modules ne s'occupent de lui. Puis la connexion Discord (si elle est
// activée) : un joueur pas encore vérifié est ignoré.
// L'ordre compte aussi pour les touches d'interaction : les actions de
// `mort` (relever, achever) passent avant celle d'`echange`.
blacklist.init();
discord.init();
admin.init();
chat.init();
roll.init();
villes.init();
mort.init();
echange.init();
factions.init();
metiers.init();
artisanat.init();
contrats.init();

// En dernier : prévient les modules pour les joueurs déjà connectés
// (utile quand le gamemode est rechargé pendant que des joueurs jouent).
connexions.demarrer();

journal("gamemode", "Prêt.");
