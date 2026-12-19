# Page de réception de Reflet

Page ouverte sur l'ordinateur pour afficher l'écran d'un téléphone Android avec l'appli Reflet : <https://elonmelonm.github.io/reflet-web/>

- L'image, le son et le contrôle passent directement du téléphone à l'ordinateur, chiffrés, sur le réseau local. Ils ne passent jamais par ce site.
- Le QR code est créé dans le navigateur et n'est envoyé nulle part. La page n'a le droit d'ouvrir aucune connexion vers un serveur web.
- Aucun cookie, aucun suivi, aucune ressource externe.
- Après une première visite, la page s'ouvre aussi sans Internet : `sw.js` garde ses fichiers dans le navigateur, et rien d'autre.

Les fichiers sont produits depuis le dépôt de l'appli : ne pas les modifier ici.

Code tiers : voir `VENDOR.md`. Police Mona Sans : licence SIL OFL, voir `MonaSans-OFL.txt`.
