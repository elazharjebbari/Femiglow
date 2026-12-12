# Ce que l'admin signale de lui-même

Principe : personne n'ouvre l'atelier tous les jours. Ce qui demande une décision doit venir à la personne, dire ce qui s'est passé, pourquoi, et proposer le geste suivant. Ce qui ne demande rien ne doit pas déranger.

## 1. Où ça s'affiche

| Niveau | Endroit | Pour quoi |
|---|---|---|
| 1 | Point ambre sur l'entrée « Upsell » du menu latéral (`AdminShell`) | au moins une alerte ouverte ; visible depuis n'importe quel écran de l'admin |
| 2 | Bloc « Alertes » en tête de la vue d'ensemble | la liste complète, la plus grave d'abord |
| 3 | Bandeau en tête de l'objet concerné (expérience, offre, présentation) | l'alerte, là où on agit |
| 4 | Pastille sur la ligne de l'objet dans sa liste | repérage |
| 5 | Envoi hors admin (AR02, ex-D11 : « alerte envoyée ») | seulement les alertes marquées « envoi » ci-dessous ; canal fixé par `09-experimentation/` |

Le tableau de bord général (`/admin`) reçoit une seule ligne : « Upsell : 2 alertes » avec un lien, quand il y en a.

## 2. Forme d'une alerte

Toujours quatre éléments, dans cet ordre :

1. **Ce qui s'est passé**, daté, en une phrase.
2. **Pourquoi**, avec le chiffre.
3. **Ce que le système a déjà fait** (ou « rien »).
4. **Le geste proposé**, en bouton.

Trois gravités, chacune avec un signe et un mot, jamais la couleur seule :

| Gravité | Signe | Couleur | Sens |
|---|---|---|---|
| Action requise | ✕ | rose (`rose-50` / `rose-800`) | les résultats ou les commandes sont en jeu |
| À savoir | ▲ | ambre (`amber-50` / `amber-800`) | le système a agi ou attend une décision |
| Information | ● | pierre (`stone-100` / `stone-700`) | rappel, sans urgence |

## 3. Les alertes

| Code | Déclencheur | Source | Gravité | Texte | Geste proposé | Envoi | Se ferme |
|---|---|---|---|---|---|---|---|
| A-UPS-01 | Un bras est mis en pause par le garde-fou : probabilité d'une baisse de plus de 1,5 point au-delà de 97,5 %, jamais avant 400 fiches mûres (AR03) | `upsell_decision_log.kind = pause_arm`, acteur système | À savoir | « Le bras B a été mis en pause le 14/12 à 12:02. Son taux de commande est de 36,8 %, contre 39,4 % pour le témoin (−2,6 points ; seuil 1,5), sur 430 fiches mûres. Sa part a été répartie sur A et C. » | Voir l'expérience · Reprendre B | oui | à la lecture (« Vu »), ou à la reprise du bras |
| A-UPS-01b | Garde-fou à surveiller : la probabilité d'une baisse de plus de 1,5 point dépasse 90 % ; aucune action automatique (AR03) | `upsell_decision_log.kind = alert`, `detail.code = guardrail_warning` | À savoir | « Le bras B est à surveiller depuis le 09/12 à 12:02. Son taux de commande est de 37,2 %, contre 39,4 % pour le témoin (−2,2 points ; seuil 1,5) : la probabilité d'une vraie baisse dépasse 90 %. Il garde sa part de 25 %. La pause automatique n'intervient qu'à 97,5 %, et pas avant 400 fiches mûres (il en a 298). » | Voir l'expérience | non | quand la probabilité repasse sous 90 %, ou à la pause du bras |
| A-UPS-02 | Un gagnant est déclaré automatiquement | `kind = winner`, acteur système | À savoir | « Le bras A a été déclaré gagnant le 12/12 à 14:00 : 96 % d'être le meilleur, +2,90 MAD par fiche, garde-fou respecté. Il reçoit 90 % des visiteuses ; le témoin en garde 10 %. » | Voir l'expérience · Revenir en arrière | oui | à la lecture |
| A-UPS-03 | Un bras remplit les conditions, bascule automatique inactive | stats + `auto_switch = false` | À savoir | « Le bras A remplit les conditions pour être déclaré gagnant. La bascule automatique est désactivée : la décision vous revient. » | Déclarer A gagnant | non | à la décision |
| A-UPS-04 | Expérience en cours sans trafic : aucune fiche affectée depuis 2 h entre 9 h et 23 h (heure du Maroc), alors que l'étape 2 reçoit des fiches | `upsell_assignment.assigned_at` contre `chat_lead` | Action requise | « L'expérience *Premier test duo* n'a reçu aucune fiche depuis 2 h, alors que 34 visiteuses sont arrivées à l'étape 2. » + cause probable si connue : upsell coupé dans les réglages, coupe-circuit du serveur, offre non éligible, erreur du tirage | Voir les réglages · Voir l'expérience | oui | au retour des fiches |
| A-UPS-05 | Le produit d'une offre active est en rupture | `product_stock` de la variante de `upsell_offer.lines` | Action requise | « Le produit de l'offre *Duo maman* est en rupture. L'encadré n'est plus affiché : une cliente ne peut pas cocher un kit qu'on ne peut pas livrer. » | Voir le stock · Mettre l'expérience en pause | oui | au retour du stock |
| A-UPS-05b | Stock bas : moins de 3 jours de ventes au rythme des 7 derniers jours | idem + ventes 7 jours (`admin-stock.ts`) | À savoir | « Stock du kit : 42 unités, soit environ 2 jours. Le 2e kit en consomme une de plus par commande cochée. » | Voir le stock | non | au réapprovisionnement |
| A-UPS-06 | Présentation non traduite : un bloc obligatoire vide en arabe ou en français | `upsell_presentation.content` | Information (brouillon) ; **ne peut pas arriver sur une publiée** (`LANGUES` bloque) | « *Pour vous ou pour offrir* : le titre coché manque en arabe. Elle ne peut pas être publiée. » | Ouvrir l'éditeur | non | au remplissage |
| A-UPS-06b | Arabe non relu sur une présentation servie | `content.ar._relu` absent | Information | « L'arabe de *Maman ou sœur* v2 n'a pas été marqué comme relu par une personne native. » | Marquer comme relu | non | à la coche |
| A-UPS-07 | Répartition anormale (p < 0,0005) | contrôle quotidien du moteur (F5) | Action requise | « Les bras de *Premier test duo* n'ont pas reçu les parts prévues (attendu 25 / 25 / 25 / 25, observé 31 / 23 / 23 / 23). Les résultats ne sont pas fiables. La bascule automatique est suspendue. » | Voir l'expérience | oui | quand le contrôle repasse, ou à l'arrêt |
| A-UPS-08 | Rappel livraison, 14 jours après un gagnant | `kind = winner` + 14 jours, sans ligne `manual` `delivery_check` | Information, puis À savoir après 7 jours sans réponse | « Il y a 14 jours, A a été déclaré gagnant sur le revenu commandé. Comparez dans Trello la livraison des commandes à 2 kits et à 1 kit, et les retraits à l'appel. » | Saisir la vérification · Voir ces commandes | non | à la saisie |
| A-UPS-09 | Seuils atteints sans bras qui se détache, depuis 7 jours | stats | Information | « *Premier test duo* a atteint ses seuils depuis 7 jours sans qu'un bras se détache. Continuer coûte du trafic sans apprendre davantage. » | Arrêter sans gagnant · Préparer un nouveau test | non | à l'arrêt |

A-UPS-05 engage le site : en rupture, l'encadré n'est pas servi. Ce comportement relève de `eligibility.ts` ; il est confirmé par `07-prix-commande/stock.md` §4 et par AR10 (rupture connue au rendu : carte absente).

## 4. Ce que l'admin fait sans qu'on le demande

| Geste | Où | Détail |
|---|---|---|
| Écrit la règle d'arrêt en clair | expérience, assistant étape 5 | « Décision au plus tôt le 12/12, quand chaque bras aura 400 fiches mûres » |
| Estime la durée avant le lancement | réglage d'une expérience | d'après les fiches à l'étape 2 des 14 derniers jours ; avertit au-delà de 30 jours |
| Dit « trop tôt pour conclure » | partout où un écart est affiché | tant que 7 jours et 400 fiches par bras ne sont pas atteints |
| Montre ce qui dépend d'un objet avant de le toucher | archivage, suppression, changement de prix | « utilisée par l'expérience … » |
| Prévient qu'une nouvelle version ne remplace pas la version servie | publication d'une version *N+1* | « L'expérience en cours continue de servir la v2. Pour servir la v3, ajoutez un bras. » |
| Rappelle que la décision porte sur le revenu commandé | à chaque gagnant | avec la date du contrôle de livraison |
| Affiche l'état de service partout | bandeau de la vue d'ensemble, en-tête de l'expérience | « coupé par l'admin » / « coupé par le serveur » ; une expérience « en cours » qui ne sert rien n'est jamais montrée comme saine |
| Propose la suite | fin d'une expérience | « Tester 59 contre 60 », « Tester le prix par kit » (proposition finale §2.4), en dupliquant le gagnant en variante |
| Récapitule depuis la dernière visite | vue d'ensemble | « Depuis votre dernière visite (07/12) : 2 décisions du système, 1 alerte. » d'après la date de dernière lecture rangée dans le navigateur |

## 5. Ce que l'admin ne fait pas

| Tentation | Refus | Raison |
|---|---|---|
| Notifier chaque mise à jour des parts du bandit | regroupées par jour au journal, aucune alerte | bruit |
| Fêter un bras en tête avant les seuils | aucun message | F4 |
| Fermer une alerte « action requise » toute seule sans que la cause ait disparu | reste ouverte | on ne cache pas un problème |
| Envoyer la même alerte deux fois | une alerte par cause ouverte ; relance au bout de 24 h si « action requise » | fatigue |
| Fenêtre surgissante à l'ouverture de l'admin | jamais | les bandeaux suffisent |

## 6. Mise en œuvre

| Sujet | Décision |
|---|---|
| Calcul | les alertes sont **calculées à la lecture** depuis l'état (journal, stock, contenu, stats), par une fonction pure `computeUpsellAlerts(etat, maintenant)` dans `src/lib/upsell/admin/alerts.ts` (nom ajouté). Pas de table d'alertes |
| « Vu » | pour A-UPS-01 et A-UPS-02, le « Vu » est une ligne `kind = manual`, `detail.type = 'ack'` au journal de l'expérience : partagé entre admins, tracé |
| Envoi hors admin | fait par `runUpsellTick()` au moment où la décision est prise (une fois), pas par l'écran |
| Pastille du menu | `AdminShell` est un composant serveur sans données aujourd'hui (constaté) : la pastille demande une lecture légère (compte des alertes, mis en cache 60 s). En cas d'échec de cette lecture, pas de pastille et aucune erreur : le menu ne doit jamais casser l'admin |
| Tests | `alerts.test.ts` : un cas par code, à partir d'états fabriqués ; horloge injectée |
