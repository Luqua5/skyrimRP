// Le jeu : écrire le ticket dans les réglages de skymp, puis lancer Skyrim via SKSE.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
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
                throw new RefusPortail(0, "jeu", "Le launcher doit être dans le dossier du jeu, à côté de skse64_loader.exe. Réinstalle le kit.");
            if (!Directory.Exists(Path.GetDirectoryName(CheminReglages(jeu))))
                throw new RefusPortail(0, "jeu", "skymp n'est pas installé dans ce dossier (Data\\Platform\\Plugins manquant). Réinstalle le kit.");
        }

        public static bool DejaLance() => Process.GetProcessesByName("SkyrimSE").Length > 0;

        /// <summary>Écrit profileId + ticket (et l'adresse du serveur) en gardant le reste du fichier.</summary>
        public static void EcrireReglages(string jeu, Reglages r, Ticket ticket)
        {
            var chemin = CheminReglages(jeu);
            var d = File.Exists(chemin) ? Json.LireObjet(File.ReadAllText(chemin, Encoding.UTF8)) : new Dictionary<string, object>();
            if (ticket != null)
            {
                d["gameData"] = new Dictionary<string, object> { ["profileId"] = ticket.ProfileId };
                d["rp-ticket"] = ticket.Valeur;
            }
            else d.Remove("rp-ticket");
            if (!string.IsNullOrEmpty(r.ServeurIp))
            {
                d["server-ip"] = r.ServeurIp;
                d["server-port"] = r.ServeurPort;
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

    /// <summary>Ce que fait le launcher, sans l'interface (utilisé par la fenêtre et par le mode test).</summary>
    internal sealed class Actions
    {
        public readonly Reglages Reglages;
        private readonly Portail portail;
        /// <summary>Ticket reçu à la connexion Discord : évite de redemander tout de suite.</summary>
        private Ticket ticketFrais;
        private DateTime ticketFraisLe;

        public Actions(Reglages r)
        {
            Reglages = r;
            portail = new Portail(r.Portail);
        }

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
            if (s != null) await portail.DeconnexionAsync(s.Secret);
            Journal.Ecrire("Déconnecté");
        }

        /// <summary>Prépare le jeu (ticket dans les réglages) et le lance si <paramref name="lancer"/>.</summary>
        public async Task<Ticket> JouerAsync(bool discord, bool lancer)
        {
            var jeu = Reglages.Jeu;
            Jeu.Verifier(jeu);
            if (lancer && Jeu.DejaLance()) throw new RefusPortail(0, "deja", "Skyrim est déjà lancé. Ferme-le d'abord.");

            Ticket t = null;
            if (discord)
            {
                if (ticketFrais != null && DateTime.UtcNow - ticketFraisLe < TimeSpan.FromMinutes(10)) t = ticketFrais;
                else
                {
                    var s = Session.Lire() ?? throw new RefusPortail(401, "session", "Connecte-toi avec Discord.");
                    try { t = await portail.TicketAsync(s.Secret); }
                    catch (RefusPortail e) when (e.Statut == 401)
                    {
                        Session.Effacer();
                        throw;
                    }
                }
                ticketFrais = null;
            }
            Jeu.EcrireReglages(jeu, Reglages, t);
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
