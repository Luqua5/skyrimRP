// Petits outils : réglages du launcher, journal, JSON.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;

namespace SkyrimRP.Launcher
{
    /// <summary>
    /// Réglages du launcher. Par défaut tout est dans l'exe (adresse du portail fixée à la
    /// compilation : dotnet build -c Release -p:Portail=http://ip:port). Un launcher.json à
    /// côté de l'exe peut les remplacer (ancien kit zip, tests).
    /// </summary>
    internal sealed class Reglages
    {
        public const string DossierParDefaut = @"C:\Games\SkyrimRP";

        /// <summary>Adresse du portail, ex. http://213.136.76.175:7780</summary>
        public string Portail = PortailCompile();
        /// <summary>Serveur de jeu. Vide = celui annoncé par le serveur (liste signée des fichiers).</summary>
        public string ServeurIp = "";
        public int ServeurPort;
        /// <summary>Dossier du jeu imposé par launcher.json (sinon : voir <see cref="Jeu"/>).</summary>
        public string DossierJeu = "";

        private static string PortailCompile()
        {
            foreach (AssemblyMetadataAttribute a in typeof(Reglages).Assembly.GetCustomAttributes(typeof(AssemblyMetadataAttribute), false))
                if (a.Key == "Portail" && !string.IsNullOrEmpty(a.Value)) return a.Value.TrimEnd('/');
            return "http://127.0.0.1:7780";
        }

        public static Reglages Charger()
        {
            var r = new Reglages();
            var chemin = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.json");
            if (!File.Exists(chemin)) return r;
            var d = Json.LireObjet(File.ReadAllText(chemin, Encoding.UTF8));
            r.Portail = (Json.Texte(d, "portail") ?? r.Portail).TrimEnd('/');
            r.ServeurIp = Json.Texte(d, "serveurIp") ?? "";
            r.ServeurPort = Json.Entier(d, "serveurPort") ?? 0;
            r.DossierJeu = Json.Texte(d, "dossierJeu") ?? "";
            return r;
        }

        private static string Choix => Path.Combine(Donnees.Dossier, "installation.json");

        /// <summary>
        /// Le dossier du jeu : celui de launcher.json, sinon celui du launcher s'il est dans un
        /// dossier de jeu, sinon celui choisi à l'installation, sinon C:\Games\SkyrimRP.
        /// </summary>
        public string Jeu
        {
            get
            {
                if (!string.IsNullOrEmpty(DossierJeu)) return DossierJeu;
                var ici = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
                if (File.Exists(Path.Combine(ici, "SkyrimSE.exe")) || File.Exists(Path.Combine(ici, "skse64_loader.exe"))) return ici;
                try
                {
                    if (File.Exists(Choix))
                    {
                        var choisi = Json.Texte(Json.LireObjet(File.ReadAllText(Choix, Encoding.UTF8)), "dossierJeu");
                        if (!string.IsNullOrEmpty(choisi)) return choisi;
                    }
                }
                catch (Exception e) { Journal.Ecrire("installation.json illisible : " + e.Message); }
                return DossierParDefaut;
            }
        }

        /// <summary>Le joueur a choisi où installer le jeu (retenu pour les prochains lancements).</summary>
        public void ChoisirJeu(string dossier)
        {
            if (!string.IsNullOrEmpty(DossierJeu)) DossierJeu = dossier;
            else File.WriteAllText(Choix, Json.Ecrire(new Dictionary<string, object> { ["dossierJeu"] = dossier }), new UTF8Encoding(false));
        }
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
        // MaxJsonLength : la liste des fichiers du kit dépasse la limite par défaut (2 Mo de texte).
        private static readonly JavaScriptSerializer Serialiseur = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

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

        public static long? Long(IDictionary<string, object> d, string cle)
        {
            if (d == null || !d.TryGetValue(cle, out var v) || v == null) return null;
            try { return Convert.ToInt64(v, System.Globalization.CultureInfo.InvariantCulture); }
            catch { return null; }
        }

        public static Dictionary<string, object> Objet(IDictionary<string, object> d, string cle) =>
            d != null && d.TryGetValue(cle, out var v) ? v as Dictionary<string, object> : null;

        public static IList Liste(IDictionary<string, object> d, string cle) =>
            d != null && d.TryGetValue(cle, out var v) ? v as IList : null;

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
