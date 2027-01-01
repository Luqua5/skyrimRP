// Petits outils : réglages du launcher, journal, JSON.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace SkyrimRP.Launcher
{
    /// <summary>launcher.json, à côté du .exe (écrit par le kit).</summary>
    internal sealed class Reglages
    {
        /// <summary>Adresse du portail, ex. http://213.136.76.175:7780</summary>
        public string Portail = "http://127.0.0.1:7780";
        /// <summary>Serveur de jeu (écrit dans skymp5-client-settings.txt). Vide = on ne touche pas.</summary>
        public string ServeurIp = "";
        public int ServeurPort = 7777;
        /// <summary>Dossier du jeu. Vide = le dossier du launcher.</summary>
        public string DossierJeu = "";

        public static Reglages Charger()
        {
            var r = new Reglages();
            var chemin = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.json");
            if (!File.Exists(chemin)) return r;
            var d = Json.LireObjet(File.ReadAllText(chemin, Encoding.UTF8));
            r.Portail = (Json.Texte(d, "portail") ?? r.Portail).TrimEnd('/');
            r.ServeurIp = Json.Texte(d, "serveurIp") ?? "";
            r.ServeurPort = Json.Entier(d, "serveurPort") ?? 7777;
            r.DossierJeu = Json.Texte(d, "dossierJeu") ?? "";
            return r;
        }

        public string Jeu => string.IsNullOrEmpty(DossierJeu) ? AppDomain.CurrentDomain.BaseDirectory : DossierJeu;
    }

    /// <summary>Où le launcher range ses fichiers : %APPDATA%\SkyrimRP (ou SKYRIMRP_DONNEES pour les tests).</summary>
    internal static class Donnees
    {
        public static string Dossier
        {
            get
            {
                var d = Environment.GetEnvironmentVariable("SKYRIMRP_DONNEES");
                if (string.IsNullOrEmpty(d)) d = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "SkyrimRP");
                Directory.CreateDirectory(d);
                return d;
            }
        }
    }

    /// <summary>launcher.log : ce qui s'est passé (à envoyer en cas de problème). Jamais de secret dedans.</summary>
    internal static class Journal
    {
        private static readonly object Verrou = new object();

        public static void Ecrire(string texte)
        {
            try
            {
                lock (Verrou)
                {
                    var chemin = Path.Combine(Donnees.Dossier, "launcher.log");
                    if (File.Exists(chemin) && new FileInfo(chemin).Length > 512 * 1024) File.Delete(chemin);
                    File.AppendAllText(chemin, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {texte}\r\n", new UTF8Encoding(false));
                }
            }
            catch
            {
                // le journal ne doit jamais empêcher de jouer
            }
        }
    }

    internal static class Json
    {
        private static readonly JavaScriptSerializer Serialiseur = new JavaScriptSerializer();

        public static Dictionary<string, object> LireObjet(string texte)
        {
            if (string.IsNullOrWhiteSpace(texte)) return new Dictionary<string, object>();
            return Serialiseur.Deserialize<Dictionary<string, object>>(texte) ?? new Dictionary<string, object>();
        }

        public static string Ecrire(object valeur) => Serialiseur.Serialize(valeur);

        public static string Texte(IDictionary<string, object> d, string cle) =>
            d != null && d.TryGetValue(cle, out var v) && v != null ? Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) : null;

        public static int? Entier(IDictionary<string, object> d, string cle)
        {
            if (d == null || !d.TryGetValue(cle, out var v) || v == null) return null;
            try { return Convert.ToInt32(v, System.Globalization.CultureInfo.InvariantCulture); }
            catch { return null; }
        }

        public static bool Vrai(IDictionary<string, object> d, string cle) => d != null && d.TryGetValue(cle, out var v) && v is bool b && b;

        /// <summary>JSON indenté (pour que skymp5-client-settings.txt reste lisible à la main).</summary>
        public static string Indenter(object valeur)
        {
            var sb = new StringBuilder();
            EcrireIndente(sb, valeur, 0);
            return sb.ToString();
        }

        private static void EcrireIndente(StringBuilder sb, object v, int niveau)
        {
            var retrait = new string(' ', (niveau + 1) * 2);
            var fin = new string(' ', niveau * 2);
            if (v is IDictionary<string, object> d)
            {
                if (d.Count == 0) { sb.Append("{}"); return; }
                sb.Append("{\n");
                var i = 0;
                foreach (var kv in d)
                {
                    sb.Append(retrait).Append(Serialiseur.Serialize(kv.Key)).Append(": ");
                    EcrireIndente(sb, kv.Value, niveau + 1);
                    sb.Append(++i < d.Count ? ",\n" : "\n");
                }
                sb.Append(fin).Append('}');
            }
            else if (v is IList l && !(v is string))
            {
                if (l.Count == 0) { sb.Append("[]"); return; }
                sb.Append("[\n");
                for (var i = 0; i < l.Count; i++)
                {
                    sb.Append(retrait);
                    EcrireIndente(sb, l[i], niveau + 1);
                    sb.Append(i + 1 < l.Count ? ",\n" : "\n");
                }
                sb.Append(fin).Append(']');
            }
            else sb.Append(Serialiseur.Serialize(v));
        }
    }
}
