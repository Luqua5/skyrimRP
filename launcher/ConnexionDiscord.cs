// Connexion Discord « par le navigateur », comme la plupart des applications de bureau :
//   1. on ouvre la page Discord dans le navigateur du joueur ;
//   2. il accepte ; Discord le renvoie vers http://127.0.0.1:<port>/discord?code=...
//   3. le launcher, qui écoute sur ce port (seulement en local), récupère le code ;
//   4. le code part au serveur, qui l'échange auprès de Discord (avec la clé secrète
//      de l'application, qui ne quitte jamais le serveur).
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SkyrimRP.Launcher
{
    internal static class ConnexionDiscord
    {
        /// <summary>Renvoie le code donné par Discord. Lève RefusPortail si annulé, refusé ou trop long.</summary>
        public static async Task<string> ObtenirCodeAsync(ConfigDiscord config, CancellationToken annulation)
        {
            if (!Uri.TryCreate(config.RedirectUri, UriKind.Absolute, out var retour) || !retour.IsLoopback)
                throw new RefusPortail(0, "config", "Adresse de retour Discord invalide (réglage du serveur).");

            var etat = Aleatoire();
            var url = $"{config.UrlAutorisation}?response_type=code&client_id={Uri.EscapeDataString(config.ClientId)}" +
                      $"&scope={Uri.EscapeDataString(config.Scope)}&redirect_uri={Uri.EscapeDataString(config.RedirectUri)}" +
                      $"&state={etat}";

            var ecoute = new TcpListener(IPAddress.Loopback, retour.Port);
            try
            {
                ecoute.Start();
            }
            catch (SocketException)
            {
                throw new RefusPortail(0, "port", $"Le port {retour.Port} est déjà utilisé sur ton PC. Ferme l'autre launcher ou redémarre.");
            }

            try
            {
                OuvrirNavigateur(url);
                var limite = DateTime.UtcNow.AddMinutes(5);
                while (true)
                {
                    annulation.ThrowIfCancellationRequested();
                    if (DateTime.UtcNow > limite) throw new RefusPortail(0, "delai", "Connexion Discord trop longue : recommence.");
                    if (!ecoute.Pending())
                    {
                        await Task.Delay(100, annulation);
                        continue;
                    }
                    using (var client = ecoute.AcceptTcpClient())
                    {
                        var resultat = Traiter(client, retour.AbsolutePath, etat);
                        if (resultat != null) return resultat;
                    }
                }
            }
            finally
            {
                ecoute.Stop();
            }
        }

        /// <summary>Lit la requête du navigateur. Renvoie le code, null si ce n'est pas la bonne requête.</summary>
        private static string Traiter(TcpClient client, string chemin, string etat)
        {
            client.ReceiveTimeout = 5000;
            var flux = client.GetStream();
            var lecteur = new StreamReader(flux, Encoding.ASCII);
            var ligne = lecteur.ReadLine() ?? ""; // "GET /discord?code=...&state=... HTTP/1.1"
            var morceaux = ligne.Split(' ');
            if (morceaux.Length < 2 || morceaux[0] != "GET") return Repondre(flux, 400, "Requête invalide.", null);
            var cible = new Uri("http://127.0.0.1" + morceaux[1]);
            if (cible.AbsolutePath != chemin) return Repondre(flux, 404, "Page inconnue.", null);

            var parametres = System.Web.HttpUtility.ParseQueryString(cible.Query);
            if (parametres["state"] != etat) return Repondre(flux, 400, "Cette page ne vient pas de ton launcher. Recommence depuis le launcher.", null);
            if (!string.IsNullOrEmpty(parametres["error"]))
            {
                Repondre(flux, 200, "Connexion annulée. Tu peux fermer cette page.", null);
                throw new RefusPortail(0, "annule", "Connexion Discord annulée.");
            }
            var code = parametres["code"];
            if (string.IsNullOrEmpty(code)) return Repondre(flux, 400, "Réponse de Discord incomplète.", null);
            return Repondre(flux, 200, "Connexion réussie ! Tu peux fermer cette page et retourner dans le launcher.", code);
        }

        private static string Repondre(Stream flux, int statut, string message, string resultat)
        {
            var html = "<!DOCTYPE html><html lang=\"fr\"><head><meta charset=\"utf-8\"><title>SkyrimRP</title></head>" +
                       "<body style=\"background:#15120e;color:#e8d5a9;font-family:Segoe UI,sans-serif;display:flex;" +
                       "align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"font-size:20px\">" +
                       WebUtility.HtmlEncode(message) + "</div></body></html>";
            var corps = Encoding.UTF8.GetBytes(html);
            var entete = Encoding.ASCII.GetBytes(
                $"HTTP/1.1 {statut} OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {corps.Length}\r\nConnection: close\r\n\r\n");
            try
            {
                flux.Write(entete, 0, entete.Length);
                flux.Write(corps, 0, corps.Length);
                flux.Flush();
            }
            catch (IOException)
            {
                // navigateur déjà parti
            }
            return resultat;
        }

        private static void OuvrirNavigateur(string url)
        {
            // Pour les tests automatiques : SKYRIMRP_NAVIGATEUR=<fichier> écrit l'adresse au lieu d'ouvrir le navigateur.
            var fichier = Environment.GetEnvironmentVariable("SKYRIMRP_NAVIGATEUR");
            if (!string.IsNullOrEmpty(fichier))
            {
                File.WriteAllText(fichier, url);
                return;
            }
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }

        private static string Aleatoire()
        {
            var octets = new byte[16];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(octets);
            return BitConverter.ToString(octets).Replace("-", "").ToLowerInvariant();
        }
    }
}
