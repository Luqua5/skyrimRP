/**
 * core/journal.ts — Écrit des messages dans la console du serveur.
 *
 * Chaque message indique l'heure et le module qui l'a écrit :
 *   [14:32:05] [roll] ff000a1b lance un dé : 4
 * Plus tard, on pourra aussi écrire dans un fichier ici, sans toucher aux modules.
 */

export function journal(module: string, message: string): void {
  const heure = new Date().toLocaleTimeString("fr-FR");
  console.log(`[${heure}] [${module}] ${message}`);
}
