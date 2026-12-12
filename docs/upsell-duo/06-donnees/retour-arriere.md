# Retour arrière et numérotation de la migration

## 1. Principe

La migration n'enlève rien et ne modifie rien d'existant. Revenir en arrière, c'est **remettre l'ancien code** ; la base reste telle quelle. Aucune migration inverse n'est jouée (G5).

Trois niveaux, du plus léger au plus lourd :

| Niveau | Geste | Effet | Délai |
|---|---|---|---|
| 1 | `/admin/upsell/settings` : interrupteur sur « coupé » (`upsell_settings.enabled = false`) | Plus aucun encadré servi. Le formulaire redevient identique à aujourd'hui (G1) | Immédiat |
| 2 | Variable serveur `CHECKOUT_UPSELL=off` puis redémarrage | Même effet, sans passer par l'admin ni par la base | Un redémarrage |
| 3 | Réinstaller la version précédente du site (`.next-prev`, comme les scripts `bin/deployer-*.sh`) | L'ancien code tourne sur la nouvelle base | Quelques minutes |

Les niveaux 1 et 2 suffisent dans presque tous les cas. Le niveau 3 sert si le nouveau code lui-même est en cause.

## 2. Pourquoi l'ancien code tourne sur la nouvelle base

Vérifié dans le schéma jetable : une insertion « ancien code », sans les nouvelles colonnes, passe.

| Colonne ajoutée | Ce que fait l'ancien code | Résultat |
|---|---|---|
| `order_items.line_kind` | Ne l'écrit pas (`order-repo.ts:462-470`) | Défaut `'main'` |
| `order_items.upsell_offer_id`, `compare_at_unit_price_cents` | Ne les écrit pas | Nul |
| `orders.upsell_cents` | Ne l'écrit pas (`order-repo.ts:446-460`) | Défaut `0` |
| `orders.upsell_arm_id` | Ne l'écrit pas | Nul |
| `chat_lead.upsell_state` | Ne l'écrit pas | Nul, ou la dernière valeur écrite par le nouveau code |
| Tables `upsell_*` | Ne les connaît pas | Intactes ; les données de mesure sont conservées |

Les lectures de l'ancien code passent par Drizzle avec des colonnes nommées : une colonne de plus en base ne change aucune requête. Les contraintes `CHECK` ajoutées ne portent que sur les nouvelles colonnes.

## 3. Ce qui se passe pour les sessions ouvertes au moment du retour arrière (niveau 3)

| Situation | Ce que fait l'ancien serveur | Conséquence |
|---|---|---|
| Onglet ouvert, case **non cochée** | Reçoit une commande à une ligne. Les champs inconnus (`upsell`, `kind`) sont retirés en silence par Zod (`schemas/order.ts`, objets non stricts) | Commande normale |
| Onglet ouvert, case **cochée** | Reçoit deux lignes du même SKU. Il ignore `kind`, ne reconnaît pas le devis d'offre (clé de signature différente), recalcule la 2e ligne au prix du kit : total différent → **422 `price_mismatch`** | Le nouveau navigateur retire le 2e kit et renvoie une fois (règle de [07-prix-commande](../07-prix-commande/regles-de-prix.md) §5) : commande d'un kit. Aucune cliente n'est facturée un 2e kit au prix fort |
| Fiche avec `cart_snapshot` à deux lignes, abandonnée | Le webhook d'abandon de l'ancien code lit déjà plusieurs lignes (`from-cart-abandon.ts:57-70`) | Carte Trello « Pack FemiGlow + Kit duo », quantité 2, montant à jour. Seule la mention `upsell:` de la note manque |
| `PATCH …/upsell` d'un onglet ouvert | La route n'existe plus : 404 | Le navigateur l'ignore (appel non bloquant) |
| Événements `upsell_*` d'un onglet ouvert | Refusés (`unknown_event`), comme tout événement inconnu **[lu, `api/track/route.ts:207-221`]** | Perdus ; la commande n'est pas touchée |
| Commandes déjà passées avec 2e kit | Lues comme deux lignes ordinaires. La fiche du lead affiche « Kit duo ×1 » | Rien à corriger |

## 4. Ce qu'on ne fait pas

- **Pas de `DROP`.** Les tables `upsell_*` et les six colonnes restent. Elles ne coûtent rien et gardent l'historique des commandes à deux lignes.
- **Pas de remise à zéro de `order_items.line_kind`.** Les lignes `upsell` existantes restent marquées.
- Si, un jour, on veut vraiment tout retirer (abandon définitif de la fonction) : d'abord vérifier qu'aucun code ne lit ces colonnes, puis une migration dédiée, numérotée à la suite, qui supprime dans l'ordre `upsell_assignment`, `upsell_decision_log`, les clés étrangères de `orders` et `order_items`, `upsell_arm`, `upsell_experiment`, `upsell_presentation`, `upsell_offer`, `upsell_settings`. Les colonnes `line_kind` et `upsell_cents` sont à garder tant qu'une commande à deux lignes existe : sans elles, le 2e kit à 59 MAD devient indiscernable d'une erreur de prix.

## 5. Numérotation : 0089 ou 0090

**Constat [lu].** La production s'arrête à `0088_stock_negatif_historique` (journal `idx 88`, `when 1793977700000`). La branche `feat/assistant-vocal` porte une `0089_voice_init` (`idx 89`, `when 1795095860904`), non déployée. La branche `feat/upsell-duo` part de la production : sa migration prend aussi le numéro 0089.

**Règle (référentiel).** La branche fusionnée en second renumérote la sienne en 0090.

| Cas | Fichier | Entrée du journal `meta/_journal.json` |
|---|---|---|
| L'upsell fusionne en premier | `0089_upsell_init.sql` | `idx 89`, `tag "0089_upsell_init"`, `when 1796860800000` |
| La voix a fusionné avant | `0090_upsell_init.sql` | `idx 90`, `tag "0090_upsell_init"`, `when` supérieur à celui de `0089_voice_init` (1796860800000 convient) |

Pourquoi c'est sans danger **[lu, `scripts/_migrate-safe.mjs`]** :

- le lanceur du projet applique toute migration dont l'**empreinte du contenu** n'est pas déjà enregistrée ; il ne se fie ni au numéro ni à la date. Renommer un fichier qui n'a jamais été appliqué ne change rien ;
- le contrôle `pnpm db:validate` signale un fichier sans entrée de journal, une étiquette en double, un `idx` non suivi et un `when` qui recule **[lu, en-tête de `scripts/_validate-migrations.mjs`]** : l'oubli se voit avant tout déploiement ;
- les deux migrations ne touchent pas les mêmes objets (aucune table `upsell_*` dans la voix ; à confirmer par une recherche de `orders`, `order_items`, `chat_lead` dans `0089_voice_init.sql` au moment de la fusion — fichier non lu pour ce dossier).

Gestes à la fusion en second :

1. renommer le fichier `.sql` ;
2. corriger `idx`, `tag` et `when` dans `meta/_journal.json` (le fichier est modifié par les deux branches : conflit attendu, à résoudre en gardant les deux entrées) ;
3. `pnpm db:validate` ;
4. ne pas régénérer d'instantané Drizzle (`meta/0089_snapshot.json`) à la main : la migration `0088` n'en a pas non plus **[lu : derniers instantanés présents `0086`, `0087`]**.

Le nom utilisé partout dans ce dossier reste `0089_upsell_init` ; seul le préfixe change si la voix passe d'abord.

## 6. Déploiement de la migration

Seul `bin/deployer-stock.sh` gère aujourd'hui une migration (sauvegarde, migration, puis installation) **[lu dans la cartographie §9.3]**. Le script de déploiement de l'upsell suit ce modèle. Ordre : sauvegarde de la base, migration, installation du code, interrupteur toujours coupé. La migration peut précéder le code de plusieurs jours : seule, elle ne change rien.

## 7. Non vérifié

- Le retour arrière n'a pas été joué sur une copie de la base de production.
- Le contenu de `0089_voice_init.sql` n'a pas été lu.
- Le comportement exact de l'ancien navigateur face au nouveau serveur est sans objet : le nouveau serveur accepte les commandes sans `kind` ni `upsell` comme aujourd'hui.
