/**
 * config.ts — Les réglages du serveur, regroupés au même endroit.
 *
 * Pour changer un comportement (une touche, une distance, un admin...),
 * on modifie ce fichier, pas le code des modules.
 */

export const config = {
  roll: {
    /**
     * Touche qui lance le dé, en code DirectInput (pas le code ASCII).
     * 0x41 = F7. Liste : https://www.creationkit.com/index.php?title=Input_Script#DXScanCodes
     */
    touche: 0x41,
    /** Nombre de faces du dé. */
    faces: 6,
  },
};
