// La session du launcher : évite de repasser par Discord à chaque partie.
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace SkyrimRP.Launcher
{
    /// <summary>
    /// Rangée dans %APPDATA%\SkyrimRP\session.dat, chiffrée par Windows (DPAPI) :
    /// le fichier copié sur un autre compte ou un autre PC ne sert à rien.
    /// </summary>
    internal static class Session
    {
        private static string Chemin => Path.Combine(Donnees.Dossier, "session.dat");
        private static readonly byte[] Sel = Encoding.UTF8.GetBytes("SkyrimRP.Launcher.session");

        public sealed class Contenu
        {
            public string Secret;
            public string Pseudo;
        }

        public static Contenu Lire()
        {
            try
            {
                if (!File.Exists(Chemin)) return null;
                var clair = ProtectedData.Unprotect(File.ReadAllBytes(Chemin), Sel, DataProtectionScope.CurrentUser);
                var d = Json.LireObjet(Encoding.UTF8.GetString(clair));
                var c = new Contenu { Secret = Json.Texte(d, "secret"), Pseudo = Json.Texte(d, "pseudo") };
                return string.IsNullOrEmpty(c.Secret) ? null : c;
            }
            catch (Exception e)
            {
                Journal.Ecrire($"Session illisible, oubliée : {e.Message}");
                Effacer();
                return null;
            }
        }

        public static void Ecrire(string secret, string pseudo)
        {
            var clair = Encoding.UTF8.GetBytes(Json.Ecrire(new { secret, pseudo }));
            File.WriteAllBytes(Chemin, ProtectedData.Protect(clair, Sel, DataProtectionScope.CurrentUser));
        }

        public static void Effacer()
        {
            try { if (File.Exists(Chemin)) File.Delete(Chemin); }
            catch { }
        }
    }
}
