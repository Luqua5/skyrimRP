/**
 * index.ts — Point d'entrée du gamemode.
 *
 * esbuild part de ce fichier, suit tous les `import`, et assemble le tout dans
 * dist/gamemode.js, le seul fichier que le serveur skymp charge.
 *
 * Pour ajouter une fonctionnalité : crée src/modules/<nom>/index.ts avec une
 * fonction `init()`, puis importe-la et appelle-la ci-dessous.
 * Pour en désactiver une : commente sa ligne `init`.
 */

import { journal } from "./core/journal";
import * as roll from "./modules/roll";

journal("gamemode", "Chargement...");

roll.init();

journal("gamemode", "Prêt.");
