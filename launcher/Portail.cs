// Dialogue avec le portail du serveur (modules/discord/portail.ts dans le gamemode).
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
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
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12; // au cas où le portail passe en https
        }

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

        private async Task<Dictionary<string, object>> Appeler(HttpMethod methode, string chemin, object corps)
        {
            var requete = new HttpRequestMessage(methode, adresse + chemin);
            if (corps != null) requete.Content = new StringContent(Json.Ecrire(corps), Encoding.UTF8, "application/json");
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
}
