// Le jeu : l'installer (Steam + fichiers du kit), écrire le ticket dans les réglages de skymp,
// puis lancer Skyrim via SKSE.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SkyrimRP.Launcher
{
    internal static class Jeu
    {
        public static string Loader(string jeu) => Path.Combine(jeu, "skse64_loader.exe");

        /// <summary>Le fichier de réglages du client skymp (lu par le jeu au démarrage).</summary>
        public static string CheminReglages(string jeu) => Path.Combine(jeu, "Data", "Platform", "Plugins", "skymp5-client-settings.txt");

        public static void Verifier(string jeu)
        {
            if (!File.Exists(Loader(jeu)))
                throw new RefusPortail(0, "jeu", "Le jeu n'est pas installé dans " + jeu + " (skse64_loader.exe manquant).");
            if (!Directory.Exists(Path.GetDirectoryName(CheminReglages(jeu))))
                throw new RefusPortail(0, "jeu", "skymp n'est pas installé dans " + jeu + " (Data\\Platform\\Plugins manquant).");
        }

        public static bool DejaLance() => Process.GetProcessesByName("SkyrimSE").Length > 0;

        /// <summary>Écrit profileId + ticket (et l'adresse du serveur) en gardant le reste du fichier.</summary>
        public static void EcrireReglages(string jeu, string ip, int port, Ticket ticket)
        {
            var chemin = CheminReglages(jeu);
            var d = File.Exists(chemin) ? Json.LireObjet(File.ReadAllText(chemin, Encoding.UTF8)) : new Dictionary<string, object>();
            if (ticket != null)
            {
                d["gameData"] = new Dictionary<string, object> { ["profileId"] = ticket.ProfileId };
                d["rp-ticket"] = ticket.Valeur;
            }
            else d.Remove("rp-ticket");
            if (!string.IsNullOrEmpty(ip))
            {
                d["server-ip"] = ip;
                d["server-port"] = port > 0 ? port : 7777;
                if (!d.ContainsKey("master")) d["master"] = "";
            }
            var temporaire = chemin + ".tmp";
            // UTF-8 SANS BOM : le lecteur JSON de Skyrim Platform ne l'aime pas.
            File.WriteAllText(temporaire, Json.Indenter(d) + "\n", new UTF8Encoding(false));
            if (File.Exists(chemin)) File.Delete(chemin);
            File.Move(temporaire, chemin);
        }

        public static void Lancer(string jeu)
        {
            Process.Start(new ProcessStartInfo(Loader(jeu)) { WorkingDirectory = jeu, UseShellExecute = true });
        }
    }

    /// <summary>Demande au joueur son identifiant Steam (null = QR code). false = il annule.</summary>
    internal delegate bool DemandeSteam(string jeu, Manifeste m, out string identifiant);

    /// <summary>Ce que fait le launcher, sans l'interface (utilisé par la fenêtre et par le mode test).</summary>
    internal sealed class Actions
    {
        public readonly Reglages Reglages;
        private readonly Portail portail;
        /// <summary>Ticket reçu à la connexion Discord : évite de redemander tout de suite.</summary>
        private Ticket ticketFrais;
        private DateTime ticketFraisLe;

        /// <summary>La dernière liste signée des fichiers reçue du serveur.</summary>
        public Manifeste Kit { get; private set; }

        public Actions(Reglages r)
        {
            Reglages = r;
            portail = new Portail(r.Portail);
        }

        public string Portail => portail.Adresse;

        public Task<Statut> StatutAsync() => portail.StatutAsync();

        /// <summary>Connexion Discord complète. Renvoie le pseudo.</summary>
        public async Task<string> SeConnecterAsync(CancellationToken annulation)
        {
            var config = await portail.ConfigAsync();
            Journal.Ecrire("Connexion Discord : ouverture du navigateur");
            var code = await ConnexionDiscord.ObtenirCodeAsync(config, annulation);
            var t = await portail.ConnexionAsync(code);
            Session.Ecrire(t.Session, t.Pseudo);
            ticketFrais = t;
            ticketFraisLe = DateTime.UtcNow;
            Journal.Ecrire($"Connecté : {t.Pseudo} (profil {t.ProfileId})");
            return t.Pseudo;
        }

        public async Task SeDeconnecterAsync()
        {
            var s = Session.Lire();
            Session.Effacer();
            ticketFrais = null;
            Kit = null;
            if (s != null) await portail.DeconnexionAsync(s.Secret);
            Journal.Ecrire("Déconnecté");
        }

        private static string SessionOuRefus() => Session.Lire()?.Secret ?? throw new RefusPortail(401, "session", "Connecte-toi avec Discord.");

        /// <summary>Une session refusée par le serveur est oubliée (il faudra se reconnecter).</summary>
        private static async Task<T> AvecSession<T>(Func<string, Task<T>> appel)
        {
            try { return await appel(SessionOuRefus()); }
            catch (RefusPortail e) when (e.Statut == 401)
            {
                Session.Effacer();
                throw;
            }
        }

        /// <summary>Récupère la liste signée des fichiers et estime ce qui manque (rapide).</summary>
        public async Task<Bilan> EvaluerAsync()
        {
            Kit = Manifeste.Lire(await AvecSession(portail.KitAsync));
            var jeu = Reglages.Jeu;
            return await Task.Run(() => Installation.Evaluer(jeu, Kit));
        }

        /// <summary>
        /// Si le serveur propose une version plus récente du launcher : la télécharge, la met à la
        /// place de celle-ci et renvoie le chemin de l'exe à relancer. Sinon null.
        /// </summary>
        public async Task<string> MettreAJourLauncherAsync(IProgress<Avancement> p, CancellationToken annulation)
        {
            if (Kit?.LauncherSha256 == null || Kit.LauncherVersion == null) return null;
            var moi = Assembly.GetExecutingAssembly().Location;
            var maVersion = Assembly.GetExecutingAssembly().GetName().Version;
            if (Kit.LauncherVersion < maVersion) return null; // jamais de retour en arrière
            if (await Task.Run(() => Telechargement.Sha256(moi)) == Kit.LauncherSha256) return null;
            try
            {
                p?.Report(new Avancement("Mise à jour du launcher..."));
                var nouveau = moi + ".nouveau";
                await AvecSession(async s =>
                {
                    await portail.TelechargerObjetAsync(s, Kit.LauncherSha256, Kit.LauncherTaille, nouveau, null, annulation);
                    return true;
                });
                // Windows interdit de remplacer un exe en cours d'exécution, mais pas de le renommer.
                var ancien = moi + ".ancien";
                if (File.Exists(ancien)) File.Delete(ancien);
                File.Move(moi, ancien);
                File.Move(nouveau, moi);
                Journal.Ecrire($"Launcher mis à jour : {maVersion} → {Kit.LauncherVersion}");
                return moi;
            }
            catch (UnauthorizedAccessException e)
            {
                Journal.Ecrire("Mise à jour du launcher impossible (droits) : " + e.Message);
                return null;
            }
        }

        /// <summary>
        /// Installe ou met à jour le jeu : Skyrim depuis Steam s'il manque, puis les fichiers du
        /// kit, puis les derniers réglages. Renvoie true si Skyrim vient d'être téléchargé.
        /// </summary>
        public async Task<bool> PreparerJeuAsync(DemandeSteam demanderSteam, IProgress<Avancement> p, CancellationToken annulation)
        {
            var jeu = Reglages.Jeu;
            if (Jeu.DejaLance()) throw new RefusPortail(0, "deja", "Skyrim est lancé : ferme-le d'abord.");
            if (Kit == null) await EvaluerAsync();
            var m = Kit;

            var telecharge = false;
            p?.Report(new Avancement("Vérification de Skyrim..."));
            var probleme = await Installation.VerifierJeuAsync(jeu, m, p);
            if (probleme != null)
            {
                Journal.Ecrire($"Skyrim à télécharger dans {jeu} : {probleme}");
                VerifierDossierPourSteam(jeu);
                if (!demanderSteam(jeu, m, out var identifiant)) throw new OperationCanceledException();
                var code = await Steam.TelechargerJeuAsync(m, jeu, identifiant, p, annulation);
                p?.Report(new Avancement("Vérification de Skyrim..."));
                probleme = await Installation.VerifierJeuAsync(jeu, m, p);
                if (probleme != null)
                {
                    Journal.Ecrire($"Après DepotDownloader (code {code}) : {probleme}");
                    // Code 0 = Steam a bien envoyé ce qu'on a demandé : réessayer redonnerait la même
                    // chose, c'est la version indiquée par le serveur qui est fausse.
                    throw new RefusPortail(0, "steam", code != 0
                        ? $"Le téléchargement de Skyrim n'a pas abouti (code {code}). Réessaie : il reprendra où il s'était arrêté."
                        : $"Skyrim a été téléchargé, mais ce n'est pas la version attendue ({probleme}). Préviens l'admin : la version indiquée par le serveur est sans doute fausse.");
                }
                telecharge = true;
            }

            var n = await AvecSession(s => Installation.SynchroniserAsync(portail, s, jeu, m, p, annulation));
            p?.Report(new Avancement("Derniers réglages..."));
            await Task.Run(() => Installation.Preparer(jeu, m));
            Journal.Ecrire($"Jeu prêt dans {jeu} (kit {m.Version}, {n} fichier(s) téléchargé(s))");
            return telecharge;
        }

        /// <summary>
        /// DepotDownloader écrit tout dans le dossier choisi : on refuse un dossier de Steam (qui
        /// le mettrait à jour) ou un dossier qui contient déjà autre chose (Documents...).
        /// </summary>
        private static void VerifierDossierPourSteam(string jeu)
        {
            if (jeu.IndexOf("steamapps", StringComparison.OrdinalIgnoreCase) >= 0)
                throw new RefusPortail(0, "dossier", "Ce dossier est géré par Steam, qui le mettrait à jour et casserait le multijoueur. Choisis un autre dossier, par exemple " + Reglages.DossierParDefaut + ".");
            if (!Directory.Exists(jeu)) return;
            var contenu = Directory.EnumerateFileSystemEntries(jeu).Select(Path.GetFileName).ToList();
            var connus = new[] { "SkyrimSE.exe", ".DepotDownloader", "Data", "skyrimrp-etat.json" };
            if (contenu.Count > 0 && !contenu.Any(c => connus.Contains(c, StringComparer.OrdinalIgnoreCase)))
                throw new RefusPortail(0, "dossier", $"Le dossier {jeu} contient déjà d'autres fichiers. Choisis un dossier vide ou qui n'existe pas encore, par exemple {Reglages.DossierParDefaut}.");
        }

        /// <summary>Ticket dans les réglages du jeu, puis lancement si <paramref name="lancer"/>.</summary>
        public async Task<Ticket> JouerAsync(bool discord, bool lancer)
        {
            var jeu = Reglages.Jeu;
            Jeu.Verifier(jeu);
            if (lancer && Jeu.DejaLance()) throw new RefusPortail(0, "deja", "Skyrim est déjà lancé. Ferme-le d'abord.");

            Ticket t = null;
            if (discord)
            {
                if (ticketFrais != null && DateTime.UtcNow - ticketFraisLe < TimeSpan.FromMinutes(10)) t = ticketFrais;
                else t = await AvecSession(portail.TicketAsync);
                ticketFrais = null;
            }
            var ip = !string.IsNullOrEmpty(Reglages.ServeurIp) ? Reglages.ServeurIp : Kit?.ServeurIp;
            var port = Reglages.ServeurPort > 0 ? Reglages.ServeurPort : Kit?.ServeurPort ?? 0;
            Jeu.EcrireReglages(jeu, ip, port, t);
            Journal.Ecrire(t != null ? $"Ticket écrit pour le profil {t.ProfileId}" : "Serveur sans Discord : pas de ticket");
            if (lancer)
            {
                Jeu.Lancer(jeu);
                Journal.Ecrire("Jeu lancé");
            }
            return t;
        }
    }
}
