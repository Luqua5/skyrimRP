let compteur = 0;
compteur++;
console.log(compteur);

//Déclaration de la propriété
mp.makeProperty("dernierJet", {
    isVisibleByOwner: true,
    isVisibleByNeighbors : true,
    updateOwner: `
        if(!ctx.value){
            ctx.state.formerDate = null;
            return;
        }
        let value = ctx.value.resultat;
        let date = ctx.value.date
        if(ctx.state.formerDate !== date && ctx.state.formerDate !== undefined){
            ctx.sp.Debug.notification("Le résultat est : " + value)
        }
        ctx.state.formerDate = date;
    `,
    updateNeighbor : ``
});

//Création de l'event côté client
mp.makeEventSource("_onDemandeJet", `
    ctx.sp.on("update", () => {
        let isPressed = ctx.sp.Input.isKeyPressed(0x41);
        if(isPressed && !ctx.state.f7wasPressed){
            ctx.sendEvent();
        }
        ctx.state.f7wasPressed = isPressed;
    });
    `
);

//Reception de l'event côté serveur
mp._onDemandeJet = (actorId) => {
    let joueur = actorId.toString(16)
    let resultat  = Math.floor(Math.random() * 6) + 1;
   console.log(joueur + " lance un dé : " + resultat) ;
   mp.set(actorId, "dernierJet", {resultat : resultat, date : Date.now()});
}