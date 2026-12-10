# Compte rendu — lot 1, voie A (seconde moitié) — moteur d'expérience pur

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `af85c131` → `ea4a669d`.

## 1. Résultat en trois lignes

Le moteur pur est écrit dans `src/lib/upsell/experiment/` : tirage, calcul a posteriori, bandit, essai puis bascule, garde-fou, contrôle de répartition, `decide()`. Tout est déterministe (graine fixe), sans base ni horloge.
Rien n'est branché : ni `tick.ts`, ni `assignment.ts`, ni l'admin (lots suivants).
Cinq choix d'interprétation demandent un avis (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-016 | fait | `af85c131` | 4 sur 4 | `allocate.ts` |
| UPS-017 | fait | `b615daad` | 3 sur 3 | `thompson.ts`, `test-and-roll.ts` |
| UPS-018 | fait | `a5d16b0a` | 3 sur 3 | `guardrail.ts` |
| UPS-019 | fait | `ea4a669d` | 5 sur 5 | `decide.ts` |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run src/lib/upsell/experiment/allocate.test.ts` | 12 réussis, 0 échoué |
| `pnpm exec vitest run …/thompson.test.ts …/test-and-roll.test.ts` | 32 + 15 réussis, 0 échoué |
| `pnpm exec vitest run …/guardrail.test.ts` | 23 réussis, 0 échoué |
| `pnpm exec vitest run …/decide.test.ts` | 56 réussis, 0 échoué |
| Le dossier `experiment/`, deux fois de suite | 138 réussis, deux fois (mêmes résultats, graine fixe) |
| `pnpm exec eslint src/lib/upsell/experiment` | 0 erreur, 0 avertissement |
| `tsc` limité aux fichiers du dossier (configuration jetable qui étend `tsconfig.json`, hors dépôt) | 0 erreur |

La suite complète a-t-elle été lancée ? **non**. `pnpm typecheck` et `pnpm lint` complets : **non** (décision du chef d'orchestre).

Valeurs de référence retrouvées : exemple de `strategies.md` §4 et §6 (probabilités à ± 0,01, graine 42, 20 000 tirages) ; garde-fou 18,4 / 42,3 / 92,4 % à ± 0,01 ; khi-deux 1,000 à 3 degrés → 0,8013 ; 16,39 → 0,00094 ; 24,57 → 0,000019 ; poids 4 532 / 1 943 / 1 025 et 5 336 / 2 164. Recalcul indépendant en Python sur 300 000 tirages : 5,2 / 74,2 / 20,2 / 0,4 %, pertes 5,30 / 0,53 / 3,31 / 8,60 MAD.

## 4. Ce qui n'a PAS été vérifié

- `pnpm typecheck` et `pnpm lint` de tout le projet.
- L'accord entre `ArmStats` et ce que la voie B produit (UPS-023) : aucun test commun.
- `decide()` sur des chiffres réels ; son coût mesuré seulement sur ce poste (≈ 70 ms par passage, 4 bras).
- L'égalité chiffre pour chiffre avec `simulation.py` : générateurs différents, accord statistique seulement.
- Les constats de fin de lot des autres voies (36 cas de prix, gabarits, « toujours rien de visible »).

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce qui a été fait |
|---|---|---|
| `strategies.md` §5 | 1 679 fiches par bras pour N = 36 000 | la formule donne 1 677,53 → 1 678 (arrondi supérieur, qui retrouve les quatre autres valeurs) |
| `strategies.md` §4 | pertes 5,33 / 0,51 / 3,36 / 8,63 « à ± 0,01 » | un seul passage de 20 000 tirages : tolérance du test ± 0,06 MAD sur les pertes ; ± 0,01 tenu sur les probabilités |
| `strategies.md` §6 | poids B = 1 000 + 4 500 × 0,210 = 1 943 | 1 943 vient de la probabilité non arrondie (0,2096) ; le test l'emploie |
| `moteur.md` §6 | `DecideInput` sans date de dernière pause, sans fiches récentes, sans chiffres depuis la bascule | quatre champs **facultatifs** ajoutés (§7) : sans eux C6, `arm_starved` et le garde-fou du gagnant sont incalculables |
| `moteur.md` §6 | `AlertCode` sans `all_arms_paused` | `UpsellAlertCode` de `contracts.ts`, qui le contient |
| `regle-arret-bascule.md` §3 | alerte « une fois par jour » | `decide` rend l'alerte tant que la condition tient ; le tri par le journal revient à `tick.ts` |
| `regle-arret-bascule.md` §8 | égalité : clé alphabétique | témoin d'abord, puis clé croissante (ordre du tirage) |
| `strategies.md` §5 | alerte « essai terminé, bras conseillé » si `auto_switch` faux | aucun code d'alerte n'existe pour cela : le bras est dans `diagnostics.leaderArmId` |
| AR01 | « hasard cryptographique » | `allocate` hache une graine (`moteur.md` §2) ; à l'appelant de fournir une graine aléatoire |

## 6. Fichiers touchés hors des listes

Aucun. `contracts.ts` n'a pas été modifié.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi |
|---|---|---|
| `ALLOCATE_TOTAL_BP`, `compareArms`, `AllocateFailure` | constante, fonction, type (`allocate.ts`) | ordre des bras partagé par tout le moteur |
| `PosteriorArm`, `PosteriorOptions`, `sampleNormal`, `posteriorMeans`, `observedMeanMad`, `drawsInterval` | `thompson.ts` | moyenne exacte, K02 observé, intervalle à 90 % des diagnostics |
| `resolveTestSize`, `pickTestAndRollArm`, `TestAndRollCandidate` | `test-and-roll.ts` | taille jamais sous 400 ; choix du bras |
| `OrderCounts`, `SrmResult` | `guardrail.ts` | types des signatures |
| `DecideInput.seed`, `.lastPauseOrRollbackAt`, `.recentAssignments`, `.sinceWinner` | champs facultatifs | voir §5 |
| `diagnostics.leaderArmId`, `diagnostics.testSizePerArm` | diagnostics | bras conseillé, taille de l'essai |
| Blocages `srm`, `cooldown`, `certainty`, `guardrail:<bras>`, `test_size:<bras>`, `arm_paused_this_pass`, `auto_switch_off`, `no_mature_leads`, `all_arms_paused`, `no_control`, `control_inactive`, `completed` | valeurs de `blockers` | le dossier ne nomme que `min_days` et `min_per_arm:<bras>` |

## 8. Questions pour le propriétaire

1. Plusieurs bras au-delà de 97,5 % dans le même passage : tous mis en pause ensemble (choix fait), ou un seul par passage ?
2. Dernier encadré mis en pause : l'action `weights` laisse le témoin à sa part (somme < 10 000) et l'expérience passe en pause dans le même passage. Convient-il ?
3. Garde-fou non jugé (moins de 400 fiches) pour le bras en tête : compté comme « respecté ». À confirmer.
4. `test_size_per_arm` absent en `test_and_roll` : `decide` retient `min_per_arm` (400). Faut-il plutôt bloquer ?
5. Le garde-fou d'ensemble ne gagne que peu en sensibilité : le témoin, lui, ne grossit pas. À garder tel quel ?
