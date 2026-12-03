# Rapport de changements depuis `v0.6.2`

**Périmètre :** comparaison du tag `v0.6.2` (30 octobre 2026) à `HEAD` (`9c903d7`, 3 décembre 2026). Deux commits touchent les dossiers étudiés : `368b051` et `9c903d7`.

## À documenter sur le site officiel

Le changement principal est l’effacement des classes TypR à la frontière native R, décrit dans [RFC 0033](rfcs/0033-erasure-at-the-native-boundary.md). Les valeurs gardent leurs classes S3 pour le dispatch interne à TypR. Lorsqu’elles sont transmises à une fonction R, les classes TypR sont retirées; les résultats typés sont retagués selon leur type statique. Les classes propres à R — par exemple `factor` et `data.frame` — sont conservées. Les fonctions TypR transmises comme callbacks sont adaptées pour retrouver leurs types à l’entrée.

Les cas 0149 à 0152 illustrent les problèmes ciblés :

- comparaison d’un alias TypR avec un littéral via `expect_equal`;
- comparaison via un wrapper utilisateur autour de `identical`;
- déduplication de valeurs équivalentes avec `unique`;
- callback TypR transmis à une fonction native telle que `lapply`.

Pour les pages d’interop et des pièges connus, le message central peut être : **les classes TypR servent au dispatch dans TypR; elles ne doivent pas fausser les opérations de représentation côté R.**

Texte anglais proposé pour le site :

> **TypR and R values:** TypR keeps its S3 classes for its own method dispatch. At native R boundaries, TypR removes its own classes before calling R and restores the static TypR type on typed results. R-owned classes are preserved, and TypR callbacks are adapted so they receive typed values. This makes operations such as equality and `unique()` consistent when equivalent values were built through different paths.

### État à confirmer avant publication

Le RFC 0033 commité est encore en statut `draft` et indique « not yet released ». La décision locale 0044 est acceptée et indique que les règles 1 à 4 sont implémentées sur `develop`, avec les cas 0149 à 0152 figés. Confirmer que le code correspondant entre dans la release, puis actualiser le statut du RFC avant d’annoncer la fonctionnalité comme livrée.

## Autres éléments candidats aux notes de release

Les cas 0141 à 0147 documentent plusieurs corrections :

- les noms en minuscules ne sont pas interprétés comme des types hors préfixe de module; les mots-clés doivent correspondre à un mot complet (`Anyway` n’est pas `Any`);
- des types consécutifs sans opérateur provoquent une erreur de syntaxe;
- `typr build` échoue sur une erreur de typage au lieu de générer du R et de retourner un succès;
- les validateurs contrôlent le type complet des champs et colonnes;
- les fonctions sans argument ne reçoivent pas de tag S3 `@method`;
- des primitives R comme `names` et `dim` sont résolues sans stub susceptible de perturber roxygen2.

Le cas 0148 porte sur les builds de tests en projet : liaison des membres non-méthodes dans les tests générés, refus d’un build de test mono-fichier dans un projet et reconstruction des tests obsolètes.

## RFC renumérotés ou non livrables à ce stade

Les RFC 0032 à 0036 ont principalement été renumérotés depuis des fichiers `0000`. Leurs sujets sont :

- **0032 — Compilation targets :** cible Rust et vérification de disponibilité; le RFC indique que la fonctionnalité n’est pas encore publiée.
- **0034 — Génériques liés aux interfaces :** RFC marqué « implemented », mais les changements observés ne suffisent pas à confirmer son inclusion dans cette release.
- **0035 — Records et data frames liés au type appelant :** brouillon, pas encore implémenté selon le RFC.
- **0036 — Provisionnement de R avec `rig` :** brouillon, pas encore implémenté selon le RFC.

Ne pas inclure ces fonctionnalités dans les notes de release sans confirmer leur livraison.

## Notes sur l’historique

Aucun changement de `decisions/` n’apparaît dans l’historique Git : le journal de décisions est local et non versionné. La décision locale 0044 retient RFC 0033 comme solution au problème des comparaisons natives.

Le worktree contient une modification locale non commitée d’une case à cocher dans `rfcs/0033-erasure-at-the-native-boundary.md`. Elle n’a pas été considérée comme un changement livré dans ce rapport.
