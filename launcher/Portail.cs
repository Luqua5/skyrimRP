// Dialogue avec le portail du serveur (modules/discord/portail.ts dans le gamemode).
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace SkyrimRP.Launcher
{
    /// <summary>Un refus du serveur, avec une phrase à afficher telle quelle.</summary>
    internal sealed class RefusPortail : Exception
    {
        public readonly int Statut;
        public readonly string Code;

        public RefusPortail(int statut, string code, string message) : base(message)
        {
            Statut = statut;
            Code = code;
        }
    }

    internal sealed class Statut
    {
        public string Nom;
        public int EnLigne;
        public int Max;
        public bool Discord;
    }

    internal sealed class ConfigDiscord
    {
        public string ClientId;
        public string RedirectUri;
        public string UrlAutorisation;
        public string Scope;
    }

    internal sealed class Ticket
    {
        public int ProfileId;
        public string Pseudo;
        public string Valeur;
        public bool Admin;
        /// <summary>Seulement après /api/connexion.</summary>
        public string Session;
    }

    internal sealed class Portail
    {
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        private readonly string adresse;

        public Portail(string adresse)
        {
            this.adresse = adresse.TrimEnd('/');
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; // GitHub, et le portail s'il passe en https
            ServicePointManager.DefaultConnectionLimit = 8; // 2 par défaut : trop peu pour télécharger le kit
        }

        public string Adresse => adresse;

        /// <summary>La liste signée des fichiers à installer : { manifeste, signature }.</summary>
        public Task<Dictionary<string, object>> KitAsync(string session) => Appeler(HttpMethod.Get, "/api/kit", null, session);

        /// <summary>Télécharge un fichier du kit en vérifiant son empreinte.</summary>
        public Task TelechargerObjetAsync(string session, string sha256, long taille, string destination, Action<long> avance, CancellationToken annulation) =>
            Telechargement.FichierAsync(adresse + "/api/kit/" + sha256, session, sha256, taille, destination, avance, annulation);

        public async Task<Statut> StatutAsync()
        {
            var d = await Appeler(HttpMethod.Get, "/api/statut", null);
            return new Statut
            {
                Nom = Json.Texte(d, "nom") ?? "SkyrimRP",
                EnLigne = Json.Entier(d, "enLigne") ?? 0,
                Max = Json.Entier(d, "max") ?? 0,
                Discord = Json.Vrai(d, "discord"),
            };
        }

        public async Task<ConfigDiscord> ConfigAsync()
        {
            var d = await Appeler(HttpMethod.Get, "/api/config", null);
            return new ConfigDiscord
            {
                ClientId = Json.Texte(d, "clientId"),
                RedirectUri = Json.Texte(d, "redirectUri"),
                UrlAutorisation = Json.Texte(d, "urlAutorisation"),
                Scope = Json.Texte(d, "scope") ?? "identify",
            };
        }

        public async Task<Ticket> ConnexionAsync(string code) =>
            LireTicket(await Appeler(HttpMethod.Post, "/api/connexion", new Dictionary<string, object> { ["code"] = code }));

        public async Task<Ticket> TicketAsync(string session) =>
            LireTicket(await Appeler(HttpMethod.Post, "/api/ticket", new Dictionary<string, object> { ["session"] = session }));

        public async Task DeconnexionAsync(string session)
        {
            try { await Appeler(HttpMethod.Post, "/api/deconnexion", new Dictionary<string, object> { ["session"] = session }); }
            catch (Exception e) { Journal.Ecrire($"Déconnexion côté serveur impossible : {e.Message}"); }
        }

        private static Ticket LireTicket(Dictionary<string, object> d)
        {
            var t = new Ticket
            {
                ProfileId = Json.Entier(d, "profileId") ?? -1,
                Pseudo = Json.Texte(d, "pseudo") ?? "?",
                Valeur = Json.Texte(d, "ticket"),
                Admin = Json.Vrai(d, "admin"),
                Session = Json.Texte(d, "session"),
            };
            if (t.ProfileId < 0 || string.IsNullOrEmpty(t.Valeur)) throw new RefusPortail(0, "reponse", "Réponse du serveur incomplète.");
            return t;
        }

        private async Task<Dictionary<string, object>> Appeler(HttpMethod methode, string chemin, object corps, string session = null)
        {
            var requete = new HttpRequestMessage(methode, adresse + chemin);
            if (corps != null) requete.Content = new StringContent(Json.Ecrire(corps), Encoding.UTF8, "application/json");
            if (session != null) requete.Headers.TryAddWithoutValidation("Authorization", "Session " + session);
            HttpResponseMessage reponse;
            try
            {
                reponse = await Http.SendAsync(requete);
            }
            catch (Exception e)
            {
                Journal.Ecrire($"{methode} {chemin} : serveur injoignable ({e.GetBaseException().Message})");
                throw new RefusPortail(0, "injoignable", "Serveur injoignable. Vérifie ta connexion internet, ou réessaie plus tard.");
            }
            var texte = await reponse.Content.ReadAsStringAsync();
            Dictionary<string, object> d;
            try { d = Json.LireObjet(texte); }
            catch { d = new Dictionary<string, object>(); }
            var statut = (int)reponse.StatusCode;
            if (statut >= 200 && statut < 300) return d;
            var code = Json.Texte(d, "erreur") ?? "http";
            Journal.Ecrire($"{methode} {chemin} : refusé (HTTP {statut}, {code})");
            throw new RefusPortail(statut, code, Json.Texte(d, "message") ?? $"Erreur du serveur (HTTP {statut}).");
        }
    }

    /// <summary>Téléchargement d'un fichier dont on connaît d'avance l'empreinte SHA-256.</summary>
    internal static class Telechargement
    {
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

        /// <summary>
        /// Écrit dans <paramref name="destination"/>.part puis renomme, seulement si la taille et
        /// l'empreinte sont bonnes : un fichier abîmé ou modifié en route n'est jamais installé.
        /// </summary>
        public static async Task FichierAsync(string url, string session, string sha256, long taille, string destination,
            Action<long> avance, CancellationToken annulation)
        {
            var partiel = destination + ".part";
            Directory.CreateDirectory(Path.GetDirectoryName(destination));
            var requete = new HttpRequestMessage(HttpMethod.Get, url);
            if (session != null) requete.Headers.TryAddWithoutValidation("Authorization", "Session " + session);
            HttpResponseMessage reponse;
            try
            {
                reponse = await Http.SendAsync(requete, HttpCompletionOption.ResponseHeadersRead, annulation);
            }
            catch (Exception e) when (!(e is OperationCanceledException && annulation.IsCancellationRequested))
            {
                Journal.Ecrire($"Téléchargement {url} : injoignable ({e.GetBaseException().Message})");
                throw new RefusPortail(0, "injoignable", "Téléchargement impossible : serveur injoignable. Vérifie ta connexion internet et réessaie.");
            }
            using (reponse)
            {
                var statut = (int)reponse.StatusCode;
                if (statut == 401) throw new RefusPortail(401, "session", "Reconnecte-toi avec Discord.");
                if (statut != 200)
                {
                    Journal.Ecrire($"Téléchargement {url} : HTTP {statut}");
                    throw new RefusPortail(statut, "telechargement", $"Téléchargement refusé par le serveur (HTTP {statut}). Réessaie plus tard.");
                }
                long recu = 0;
                using (var hachage = SHA256.Create())
                using (var source = await reponse.Content.ReadAsStreamAsync())
                using (var fichier = new FileStream(partiel, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true))
                {
                    var tampon = new byte[81920];
                    int lu;
                    while ((lu = await source.ReadAsync(tampon, 0, tampon.Length, annulation)) > 0)
                    {
                        recu += lu;
                        if (recu > taille) break;
                        hachage.TransformBlock(tampon, 0, lu, null, 0);
                        await fichier.WriteAsync(tampon, 0, lu, annulation);
                        avance?.Invoke(lu);
                    }
                    hachage.TransformFinalBlock(tampon, 0, 0);
                    if (recu != taille || Hex(hachage.Hash) != sha256)
                    {
                        fichier.Close();
                        File.Delete(partiel);
                        Journal.Ecrire($"Téléchargement {url} : fichier différent de celui attendu ({recu} octets reçus sur {taille})");
                        throw new RefusPortail(0, "empreinte", "Un fichier téléchargé est abîmé ou a été modifié en route. Réessaie.");
                    }
                }
                if (File.Exists(destination))
                {
                    File.SetAttributes(destination, FileAttributes.Normal);
                    File.Delete(destination);
                }
                File.Move(partiel, destination);
            }
        }

        public static string Hex(byte[] octets)
        {
            var sb = new StringBuilder(octets.Length * 2);
            foreach (var b in octets) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        /// <summary>Empreinte SHA-256 d'un fichier déjà sur le disque.</summary>
        public static string Sha256(string chemin)
        {
            using (var h = SHA256.Create())
            using (var f = new FileStream(chemin, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20))
                return Hex(h.ComputeHash(f));
        }
    }
}
