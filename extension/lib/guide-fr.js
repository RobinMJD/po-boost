// Le Guide en français (1.78) : la même structure que lib/guide-en.js (vérifiée par dev/tests/unit/guide.test.mjs).

export const UI = Object.freeze({
  title: 'Guide',
  subtitle: 'Tout sur les commandes, pas à pas : quoi faire, quand, qui, et pourquoi.',
  search: 'Rechercher dans le Guide',
  searchEmpty: 'Rien dans le Guide ne correspond à « {q} ».',
  searchCount: '{n} sections correspondent à « {q} ».',
  contents: 'Sommaire',
  previous: 'Précédent',
  next: 'Suivant',
  printChapter: 'Imprimer ce chapitre',
  printAll: 'Imprimer tout le Guide',
  doIt: 'Y aller',
  goodToKnow: 'Bon à savoir',
  watchOut: 'Attention',
  textVersion: 'Version texte de ce schéma',
  open: 'Ouvrir le Guide',
  help: 'Aide : {chapter}',
  chapter: 'Chapitre {n}',
  servicesNone: 'aucun configuré',
});

export const CHAPTERS = [
  {
    id: 'big-picture',
    title: 'Vue d’ensemble',
    lead: 'Un achat, du besoin à la fin de la commande : les étapes, qui agit à chacune, et où elle se passe.',
    sections: [
      {
        id: 'life',
        title: 'La vie d’un achat',
        blocks: [
          ['p', 'Chaque achat suit le même chemin. PO Boost aide à chaque étape, mais la commande elle-même vit dans **Talentia Finance**, et sa validation dans **VDoc**.'],
          ['diagram', 'lifecycle'],
          ['steps', [
            '**Besoin.** Il vous faut du temps de personnes, des licences, une prestation au forfait ou des marchandises.',
            '**Choisir quoi et qui.** Le fournisseur, la ressource, la période : selon les règles d’achat de votre organisation.',
            '**Vérifier le budget.** La ligne budgétaire concernée, et s’il existe déjà une commande à renouveler ou à prolonger.',
            '**Créer la commande.** Dans PO Boost (**Nouvelle commande**) : elle est créée dans Talentia et reçoit un numéro.',
            '**Validation.** VDoc sollicite les valideurs, niveau par niveau.',
            '**Envoyée au fournisseur.** Une fois validée, la commande est envoyée au fournisseur depuis VDoc.',
            '**Livraison ou travail réalisé.** Le fournisseur livre, ou le consultant travaille.',
            '**Réceptions mensuelles.** Chaque mois, vous réceptionnez dans Talentia ce qui a été livré ou réalisé ce mois-là.',
            '**Factures.** Le fournisseur facture ; les factures sont enregistrées dans Talentia et rapprochées des réceptions.',
            '**Payée.** Une facture est payée pour ce qui a été réceptionné.',
            '**La fin.** La commande est entièrement réceptionnée, verrouillée après sa dernière réception, ou soldée.',
          ]],
        ],
      },
      {
        id: 'who',
        title: 'Qui agit',
        blocks: [
          ['table', {
            head: ['Qui', 'Ce qu’il fait'],
            rows: [
              ['**Demandeur**', 'Crée la commande, la réceptionne chaque mois, la suit jusqu’à sa fin.'],
              ['**Responsable de la commande**', 'La personne à qui la commande appartient vraiment, quand ce n’est pas son demandeur (**Définir le responsable…** sur la page d’une commande). Il la réceptionne.'],
              ['**Collègue en remplacement**', 'Réceptionne pour quelqu’un d’absent (**Remplacement**).'],
              ['**Valideurs**', 'Valident ou refusent la commande dans VDoc, un niveau après l’autre.'],
              ['**Finance**', 'Comptabilise les réceptions de chaque mois (ses provisions), paie les factures et solde les commandes.'],
              ['**Fournisseur**', 'Livre ou réalise le travail, puis facture.'],
              ['**Services de votre organisation**', 'Un service relié à PO Boost, comme un suivi qui valide les jours des consultants ({services}).'],
            ],
          }],
        ],
      },
      {
        id: 'where',
        title: 'Où se passe chaque étape',
        blocks: [
          ['list', [
            '**PO Boost :** préparer et vérifier la commande, réceptionner, suivre les validations, les rappels, les rapports.',
            '**Talentia Finance :** là où sont gardées la commande, ses réceptions et ses factures. PO Boost y lit et y écrit avec votre propre compte, avec les mêmes écrans et les mêmes droits.',
            '**VDoc :** la validation, et l’envoi de la commande au fournisseur.',
            '**Les services de votre organisation :** ce qu’ils font (par exemple valider des jours) avant que vous réceptionniez.',
          ]],
          ['tip', 'PO Boost ne fait jamais plus que ce que vous pourriez faire vous-même dans Talentia : il utilise votre compte et vos droits.'],
        ],
      },
    ],
  },
  {
    id: 'before',
    title: 'Avant la commande : qu’achetez-vous ?',
    lead: 'Ce que vous achetez décide de la façon d’écrire la commande et de la réceptionner.',
    sections: [
      {
        id: 'decide',
        title: 'Quatre sortes d’achat',
        blocks: [
          ['diagram', 'buying'],
          ['table', {
            head: ['Vous achetez', 'Lignes', 'Réceptionné'],
            rows: [
              ['**Du temps de personnes** (consultants, prestataires)', 'Une quantité de jours (unité **J**) à un tarif journalier, une ligne par rôle ou par personne.', 'Chaque mois, les jours travaillés ce mois-là.'],
              ['**Licences, abonnements, maintenance**', 'Une quantité (postes, unités) ou un montant, en général pour un an.', 'Souvent **réceptionné automatiquement** à l’arrivée de la facture (ci-dessous) ; sinon à la livraison. Renouvelé avant la fin.'],
              ['**Une prestation au forfait**', 'Un montant (quantité 0, réceptionné en montant), ou une ligne par jalon.', 'À chaque jalon, le montant qu’il représente.'],
              ['**Des marchandises**', 'Une quantité d’unités à un prix unitaire.', 'Ce qui a été livré.'],
            ],
          }],
        ],
      },
      {
        id: 'check',
        title: 'Ce qu’il faut vérifier d’abord',
        blocks: [
          ['steps', [
            '**Suivez les règles d’achat de votre organisation :** comment choisir le fournisseur et la ressource, les devis, les contrats.',
            '**La ligne budgétaire** concernée, et ce qu’il y reste (**Budgets**, quand votre organisation l’utilise).',
            '**Une commande existante** pour le même fournisseur et le même besoin : la renouveler (**Renouveler pour la période suivante**) ou commander à nouveau (**Nouvelle commande à partir de celle-ci**) garde les choses liées et cohérentes.',
            '**Les validations** que demandera cet achat : VDoc décide des niveaux d’après la commande.',
          ]],
          ['tip', 'Dans **Nouvelle commande**, choisir un fournisseur peut proposer **Comme la dernière fois ?** : le service, la nature et les lignes de sa dernière commande, prêts à ajuster. Les libellés de ligne restent vides, à écrire pour cet achat.'],
          ['do', 'newPo'],
        ],
      },
      {
        id: 'paid-ahead',
        title: 'Payé d’avance : réceptionné automatiquement',
        blocks: [
          ['p', 'Les abonnements, la maintenance annuelle et les autres services payés **avant** d’être rendus sont en général commandés avec une **nature réceptionnée automatiquement** : Talentia réceptionne la commande elle-même à l’arrivée de la facture du fournisseur. Vous ne la réceptionnez jamais à la main.'],
          ['tip', 'Dans beaucoup d’organisations, la nature utilisée pour cela s’appelle *Loyer* dans Talentia. Choisir la nature vous dit comment la commande sera réceptionnée (voir *Créer une commande*).'],
        ],
      },
    ],
  },
  {
    id: 'create',
    title: 'Créer une commande',
    lead: 'Les sortes de commande, le sens de chaque champ, et ce que PO Boost vérifie avant que Talentia la crée.',
    sections: [
      {
        id: 'kinds',
        title: 'Quelle commande ?',
        blocks: [
          ['list', [
            '**En quantité :** des jours, des mois ou des unités à un prix unitaire. Réceptionnée en quantité.',
            '**En montant :** une ligne de quantité 0 avec son montant (prestation au forfait, montant de licence). Réceptionnée en montant.',
            '**Une ligne ou plusieurs :** plusieurs lignes pour plusieurs rôles, articles ou années budgétaires. PO Boost demande pourquoi il y en a plusieurs, pour bien les nommer.',
            '**Un renouvellement :** **Renouveler pour la période suivante** sur une commande en cours prépare une nouvelle commande pour la période suivante, liée à la première.',
            '**Une copie ou un modèle :** **Nouvelle commande à partir de celle-ci**, **Partir de…**, **Enregistrer comme modèle**. Une copie ou un renouvellement demande d’abord que reprendre : décochez ce que vous voulez saisir à nouveau. Les libellés de ligne sont décochés.',
            '**Un remplacement :** une nouvelle commande qui en remplace une autre : liez-les (**Commandes liées**), et verrouillez ou soldez l’ancienne (voir *Terminer une commande*).',
          ]],
        ],
      },
      {
        id: 'receipt-mode',
        title: 'Réceptionnée à la main, ou automatiquement',
        blocks: [
          ['p', 'La **nature** choisie décide de la façon dont la commande sera réceptionnée. Talentia le dit dès que vous la choisissez (*Réception manuelle*), et PO Boost l’affiche sous la nature :'],
          ['diagram', 'receiptMode'],
          ['list', [
            '**Réception manuelle :** vous réceptionnez la commande vous-même, chaque mois, au fil du travail réalisé ou des livraisons.',
            '**Réception automatique :** Talentia réceptionne la commande à l’arrivée de la facture du fournisseur : pour les abonnements, la maintenance ou les services payés d’avance. Pas de réceptions mensuelles.',
          ]],
          ['tip', 'PO Boost ne change jamais ce choix : il envoie ce que le formulaire de Talentia indique pour la nature.'],
        ],
      },
      {
        id: 'steps',
        title: 'Les étapes dans PO Boost',
        blocks: [
          ['steps', [
            '**Démarrer.** **Partir de zéro**, reprendre un brouillon, ou **Réutiliser un achat** (vos modèles, vos commandes, celles envoyées avec PO Boost).',
            '**Fournisseur.** Trouvez-le par son nom ou son code.',
            '**Commande.** **Libellé de la commande**, **Service**, **Nature**, son **Analytique** (axes budgétaires), **Date de réalisation** (vide tant que vous ne la choisissez pas, y compris sur une copie ou un renouvellement), un **Texte d’entête** facultatif, et des fichiers comme le devis.',
            '**Lignes.** Pour chaque ligne : **Catégorie**, **Sous-catégorie**, **Article**, **Libellé de la ligne**, **Quantité**, **Unité**, **Prix unitaire HT**, et l’**Année budgétaire** si elle est demandée.',
            '**Vérifier et envoyer.** PO Boost vérifie tout, puis crée la commande dans Talentia et la soumet à validation (*Valider l’engagement* de Talentia).',
          ]],
          ['tip', 'Votre travail est gardé en **brouillon** dans ce navigateur au fil de la saisie (**Brouillons**). Rien n’arrive dans Talentia avant **Vérifier et envoyer**.'],
          ['do', 'newPo'],
        ],
      },
      {
        id: 'checks',
        title: 'Ce qui est vérifié avant l’envoi',
        blocks: [
          ['list', [
            '**Les codes** (fournisseur, service, nature, codes de chaque ligne) sont vérifiés avec Talentia ; un code refusé par Talentia arrête l’envoi.',
            '**Les doublons :** vos commandes Talentia récentes et celles envoyées avec PO Boost sont comparées (même libellé, ou même fournisseur et même total). Un doublon possible doit être confirmé : **J’ai vérifié : il s’agit d’un achat distinct**. Une correspondance apparue juste avant l’envoi l’arrête.',
            '**Le budget**, quand votre organisation utilise les budgets dans PO Boost.',
            '**Votre confirmation** des détails : la création d’une commande ne s’annule pas depuis PO Boost.',
          ]],
          ['p', 'Puis Talentia crée la commande : **Commande créée**, avec son numéro. Les fichiers joints sont ajoutés une fois qu’elle existe, puis vérifiés dans Talentia.'],
        ],
      },
      {
        id: 'statuses',
        title: 'Les statuts d’une commande',
        blocks: [
          ['diagram', 'statuses'],
          ['table', {
            head: ['PO Boost affiche', 'Talentia', 'Signifie'],
            rows: [
              ['**Brouillons**', '—', 'Seulement dans ce navigateur, pas encore envoyée.'],
              ['**En cours de saisie**', '*En cours de saisie* (0)', 'Créée dans Talentia, pas encore soumise.'],
              ['**Validation · niveau n sur m**', '*Workflow externe* (8)', 'Dans la validation de VDoc.'],
              ['**Validée · à envoyer au fournisseur**', '*Validé* (2)', 'Validée ; à envoyer au fournisseur depuis VDoc.'],
              ['**À recevoir · mois**', '*Validé* (2)', 'En cours : à réceptionner mois par mois.'],
              ['**Reçue en totalité**', '*Réceptionné* (3)', 'Tout ce qui a été commandé a été réceptionné.'],
              ['**Marquée réceptionnée · n %**', '*Réceptionné* (3)', 'Talentia la marque réceptionnée avec moins que commandé.'],
              ['**Verrouillée · montant libéré**', '*Réceptionné* (3), bloquée', 'Verrouillée après sa dernière réception : le reste libéré.'],
              ['**Réception automatique**', '*Réception manuelle* : non', 'Talentia la réceptionne à l’arrivée de la facture : rien à réceptionner à la main.'],
              ['**Soldée**', '*Soldé*', 'Soldée : plus de réception ni de facture.'],
              ['**Sortie avant validation**', '—', 'Refusée, retirée ou supprimée avant validation.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'approval',
    title: 'La validation',
    lead: 'VDoc sollicite les valideurs niveau par niveau ; PO Boost montre où la commande attend et aide à relancer.',
    sections: [
      {
        id: 'levels',
        title: 'Niveaux et valideurs',
        blocks: [
          ['diagram', 'approval'],
          ['p', 'Quand la commande est soumise, VDoc lance sa validation (*Validation des commandes*). Chaque niveau est validé ou refusé par ses valideurs ; le niveau suivant démarre une fois le précédent validé. PO Boost lit VDoc et affiche, sur la page de la commande, chaque niveau, qui le valide et sa décision.'],
          ['p', 'Les valideurs valident dans VDoc : **Valider dans VDoc** y ouvre la commande.'],
        ],
      },
      {
        id: 'follow',
        title: 'Suivre et relancer',
        blocks: [
          ['list', [
            '**Commandes → En validation** liste vos commandes en attente, avec qui doit agir et depuis quand ; **À vous** montre celles qui vous attendent.',
            '**Demander la validation** prépare un message par valideur, avec ses commandes et depuis combien de temps elles attendent. **Copiez-le** pour votre messagerie, ou **Ouvrir un brouillon d’e-mail** et choisissez le destinataire (PO Boost ne connaît aucune adresse). La relance est notée sur chaque commande, avec une prochaine vérification trois jours plus tard.',
            '**Équipe → Validations** montre les commandes en attente de tous.',
          ]],
          ['p', 'Il n’y a pas de délai habituel : cela dépend de votre organisation et des valideurs.'],
          ['do', 'approvals'],
        ],
      },
      {
        id: 'after',
        title: 'Validée, ou refusée',
        blocks: [
          ['list', [
            '**Validée :** la commande est à envoyer au fournisseur. **Envoyer au fournisseur** prépare ici l’e-mail de VDoc : choisissez le contact, modifiez le texte si besoin, confirmez, et VDoc l’envoie. PO Boost fait une seule tentative par confirmation et ne réessaie jamais de lui-même. Vous n’êtes pas en copie. Pour ajouter un contact ou joindre des devis, **Ouvrir dans VDoc**. PO Boost affiche la commande comme envoyée dès que VDoc le dit.',
            '**Refusée :** PO Boost affiche **Refusée ou annulée** avec les mots de VDoc. Lisez la raison, puis préparez une commande corrigée (**Nouvelle commande à partir de celle-ci**) si besoin.',
          ]],
        ],
      },
    ],
  },
  {
    id: 'receiving',
    title: 'Réceptionner',
    lead: 'Le cœur de la vie d’une commande : chaque mois, réceptionner ce qui a été livré ou réalisé.',
    sections: [
      {
        id: 'why',
        title: 'Ce qu’est une réception, et pourquoi elle compte',
        blocks: [
          ['p', 'Une réception dit, dans Talentia, **ce qui a été livré ou réalisé**, et quand. Elle fait deux choses :'],
          ['list', [
            '**Elle comptabilise la charge** dans le mois de la date de réception (les provisions de la Finance).',
            '**Elle permet de payer les factures** : une facture est payée pour ce qui a été réceptionné.',
          ]],
          ['diagram', 'receiptChain'],
        ],
      },
      {
        id: 'when',
        title: 'Quand',
        blocks: [
          ['p', 'Les réceptions sont mensuelles : **avant la fin de chaque mois**, réceptionnez ce qui a été livré ou réalisé **ce mois-là**. Le dernier mois de l’exercice ({fyLast}), elles sont à faire plus tôt : **{yearEndDue}**.'],
          ['diagram', 'month'],
          ['p', 'La Finance comptabilise les réceptions d’un mois **le {validationDay} du mois suivant**. Une réception qui manque alors n’est pas dans les chiffres de ce mois.'],
          ['tip', 'Ces dates se règlent dans **Paramètres et aide → Réceptions** (les valeurs par défaut de votre organisation, ou les vôtres).'],
          ['do', 'settingsReceipts'],
        ],
      },
      {
        id: 'who',
        title: 'Qui',
        blocks: [
          ['p', 'Le demandeur, ou le responsable de la commande. Quelqu’un qui le remplace peut aussi réceptionner (**Remplacement**). Les responsables d’équipe suivent les réceptions de tous dans **Équipe → Fin de mois**.'],
        ],
      },
      {
        id: 'how',
        title: 'Comment, dans PO Boost',
        blocks: [
          ['steps', [
            '**Une commande :** **Réceptionner** sur sa ligne ou sa page. Saisissez, ligne par ligne, ce qui a été réceptionné ; PO Boost vérifie chaque quantité par rapport à ce qui reste attendu, puis vous demande de confirmer. Talentia l’enregistre aussitôt, et PO Boost la relit.',
            '**Toutes celles du mois :** **Réceptions du mois (n)** dans **Commandes → En cours** ouvre sur un seul écran chaque commande encore à réceptionner ce mois-ci ; une commande laissée vide n’est pas réceptionnée cette fois.',
            '**Depuis un service :** quand un service valide des jours ({services}), sa page propose de les réceptionner : PO Boost ouvre une revue des jours validés, vous confirmez, il les réceptionne dans Talentia et renvoie les résultats.',
            '**Tout le reste d’un coup :** **Réceptionner tout le reste…** (le **⋮** à côté de **Réceptionner**, *Réception totale* de Talentia) : une réception de tout le reste, son montant fixé par Talentia. Elle peut encore être annulée tant que la Finance n’a pas clôturé le mois en cours.',
          ]],
          ['p', 'La date de réception est aujourd’hui sauf si vous la changez ; tant que le mois dernier est encore ouvert, un clic la date du dernier jour du mois dernier. Elle n’est jamais après aujourd’hui.'],
          ['do', 'receiveMonth'],
        ],
      },
      {
        id: 'auto',
        title: 'Certaines commandes ne se réceptionnent jamais à la main',
        blocks: [
          ['tip', 'Une commande **réceptionnée automatiquement** (sa nature dit pas de réception manuelle) est réceptionnée par Talentia à l’arrivée de la facture du fournisseur. PO Boost n’y propose ni réception, ni verrouillage, ni annulation, et la laisse hors des réceptions à faire, des rappels et du tableau d’Équipe. Son badge dit **Réception automatique**.'],
        ],
      },
      {
        id: 'partial',
        title: 'Les réceptions partielles sont normales',
        blocks: [
          ['p', 'Ne réceptionnez que ce qui est arrivé ce mois-ci : le reste reste à réceptionner les mois suivants. Une commande peut avoir beaucoup de réceptions.'],
          ['p', 'Un mois sans rien à réceptionner peut être marqué **Non requis ce mois-ci** (dans ce navigateur seulement ; Talentia n’est pas modifié).'],
        ],
      },
      {
        id: 'cancel',
        title: 'Annuler une réception',
        blocks: [
          ['list', [
            'Seule la **dernière** réception peut être annulée (**Annuler la réception** dans l’onglet **Réceptions** de la commande ; *Réception Annulation* de Talentia). Pour annuler une réception plus ancienne, annulez d’abord les suivantes.',
            'Faites-le **avant que la Finance clôture le mois** : ensuite, le mois est comptabilisé. PO Boost la propose encore pour la dernière réception, et Talentia dit s’il l’accepte.',
            'Talentia **refuse** dès qu’annuler laisserait moins de réceptionné que de facturé.',
            'Une réception qui a verrouillé sa commande (ci-dessous) ne peut pas être annulée.',
          ]],
        ],
      },
      {
        id: 'lock',
        title: 'Verrouiller après réception',
        blocks: [
          ['p', 'En réceptionnant une commande, vous pouvez cocher **Verrouiller cette commande après cette réception (libérer le reste de son budget)** (*Réception avec blocage* de Talentia). C’est proposé seulement quand Talentia le propose pour cette commande.'],
          ['list', [
            '**Ce que ça fait :** la réception est enregistrée, puis la commande est verrouillée : ce qui n’a pas été réceptionné est **libéré de son budget**, et plus rien ne peut y être réceptionné.',
            '**Pourquoi :** un budget propre, par exemple quand une nouvelle commande remplace celle-ci.',
            '**Facultatif :** laissez la case décochée et le reste reste simplement à réceptionner.',
          ]],
          ['diagram', 'lock'],
          ['risk', 'Un verrouillage **ne s’annule pas**, et **sa réception ne peut pas être annulée**. PO Boost montre ce qui sera libéré avant que vous confirmiez, et vous demande de cocher une case par commande verrouillée.'],
        ],
      },
      {
        id: 'wrong',
        title: 'Ce qui peut mal tourner',
        blocks: [
          ['table', {
            head: ['Quoi', 'Ce que fait PO Boost'],
            rows: [
              ['Réceptionner plus que livré', 'Refuse plus que ce qui reste attendu ; demande de confirmer chaque réception. Annulez la dernière réception si besoin.'],
              ['Le mauvais mois, ou la mauvaise année', 'Affiche la date avant que vous confirmiez. Les derniers mois de l’exercice, réceptionner maintenant ce qui viendra l’an prochain l’impute au budget de cette année.'],
              ['Oublier un mois', 'Compte les réceptions à faire sur son icône et sur l’Accueil, les colore à l’approche de l’échéance, et peut vous le rappeler (**Paramètres et aide → Réceptions**).'],
              ['**Verrouillée dans Talentia**', 'Quelqu’un saisit une réception de la commande, ou une page de réception est restée ouverte. PO Boost le dit et vérifie à nouveau (**Vérifier à nouveau**) ; Talentia la libère de lui-même sous 24 heures.'],
              ['Talentia refuse une ligne', 'Rien n’est enregistré ; PO Boost affiche les mots de Talentia pour chaque ligne.'],
              ['Talentia ne répond pas clairement', 'PO Boost dit que ce n’est pas connu et ne renvoie jamais rien de lui-même : vérifiez d’abord la commande dans Talentia.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'invoices',
    title: 'Factures et montants',
    lead: 'Commandé, réceptionné, facturé, restant : ce que chacun signifie et pourquoi le réceptionné doit rester devant le facturé.',
    sections: [
      {
        id: 'amounts',
        title: 'Quatre montants',
        blocks: [
          ['diagram', 'amounts'],
          ['list', [
            '**Commandé :** le total de la commande.',
            '**Réceptionné :** le total des réceptions.',
            '**Facturé :** le total des factures du fournisseur, telles que Talentia les a rapprochées des réceptions.',
            '**Reste à réceptionner :** commandé moins réceptionné.',
          ]],
          ['p', 'La page d’une commande les montre dans ses chiffres clés et dans **Reçu · montants HT**, avec **Attendu à ce jour** quand la commande a une période.'],
        ],
      },
      {
        id: 'ahead',
        title: 'Le réceptionné devant le facturé',
        blocks: [
          ['p', 'Une facture est payée pour ce qui a été réceptionné : une facture au-delà de ce qui a été réceptionné attend. **Non facturé** est ce qui a été réceptionné mais pas encore facturé : la facture du fournisseur devrait suivre.'],
          ['tip', 'Talentia refuse d’annuler une réception dès qu’il resterait moins de réceptionné que de facturé.'],
        ],
      },
      {
        id: 'before-delivery',
        title: 'Des factures avant la livraison',
        blocks: [
          ['p', 'Pour les commandes **réceptionnées automatiquement** (abonnements, maintenance, services payés d’avance), la facture vient d’abord : Talentia réceptionne la commande à son arrivée. Avant, rien n’est réceptionné ; ensuite, réceptionné et facturé vont ensemble. Ne soldez une telle commande qu’une fois sa facture comptabilisée.'],
        ],
      },
    ],
  },
  {
    id: 'ending',
    title: 'Terminer une commande',
    lead: 'Trois façons de terminer une commande, ce que chacune permet ensuite, et quand solder.',
    sections: [
      {
        id: 'three',
        title: 'Trois fins',
        blocks: [
          ['diagram', 'endings'],
          ['table', {
            head: ['', 'Réceptionnée en totalité', 'Verrouillée après réception', 'Soldée'],
            rows: [
              ['Comment', 'Tout ce qui a été commandé est réceptionné', 'Une réception avec **Verrouiller cette commande après cette réception**', '**Solder la commande…** (*Solder* de Talentia)'],
              ['D’autres réceptions', 'Non : il ne reste rien', 'Non', 'Non'],
              ['Annuler la dernière réception', 'Oui, comme toute réception', 'Non', 'Non'],
              ['Factures', 'Oui', 'Oui', 'Non : une facture ne peut plus y être payée'],
              ['Ce qui n’a pas été réceptionné', '—', 'Libéré de son budget', 'Libéré'],
            ],
          }],
        ],
      },
      {
        id: 'close',
        title: 'Solder une commande',
        blocks: [
          ['p', '**Solder la commande…** sur la page d’une commande la solde dans Talentia. Ne soldez qu’une fois **toutes les factures arrivées** : une facture arrivée après ne peut pas être payée sur cette commande.'],
          ['list', [
            'PO Boost retient le solde tant qu’il y a plus de réceptionné que de facturé, et dit ce qui manque.',
            '**Solder quand même…** sert quand aucune facture ne viendra (le fournisseur ne facturera pas, ou c’est facturé sur une autre commande). Une confirmation plus forte nomme le montant non facturé.',
            'Solder demande de cocher une case et de saisir le numéro de la commande.',
          ]],
          ['risk', 'Solder **ne s’annule pas**. Les deux derniers mois de l’exercice ({fyPrevLast} et {fyLast}), une facture arrivée ensuite peut tomber sur le budget de l’année suivante.'],
        ],
      },
      {
        id: 'replace',
        title: 'Renouveler ou remplacer',
        blocks: [
          ['p', '**Renouveler pour la période suivante** prépare la commande suivante, liée à celle-ci. PO Boost le propose dès 45 jours avant la fin de la période, ou dès 90 % réceptionnés. **Commandes liées** sur la page d’une commande montre les commandes qu’elle suit et celles qui la suivent.'],
          ['p', 'Quand une nouvelle commande remplace une ancienne, verrouillez l’ancienne après sa dernière réception, ou soldez-la une fois ses factures arrivées.'],
        ],
      },
    ],
  },
  {
    id: 'timings',
    title: 'Le calendrier en un coup d’œil',
    lead: 'Le mois, l’exercice, les renouvellements et les rappels, sur une page.',
    sections: [
      {
        id: 'year',
        title: 'L’année',
        blocks: [
          ['diagram', 'year'],
          ['list', [
            '**Chaque mois :** les réceptions avant le dernier jour du mois ; la Finance les comptabilise le {validationDay} du mois suivant.',
            '**L’exercice** commence en {fyStart} ; son dernier mois est {fyLast}, avec des réceptions à faire **{yearEndDue}**.',
            '**Les deux derniers mois** ({fyPrevLast}, {fyLast}) : solder une commande prévient qu’une facture arrivée ensuite peut tomber sur le budget de l’année suivante, et réceptionner en avance l’impute à cette année.',
            '**Renouvellements :** proposés dès 45 jours avant la fin de la période d’une commande.',
            '**Commandes réceptionnées automatiquement :** pas de réceptions mensuelles ; Talentia les réceptionne à l’arrivée de leurs factures.',
          ]],
        ],
      },
      {
        id: 'reminders',
        title: 'Rappels',
        blocks: [
          ['list', [
            '**L’icône de PO Boost** compte les réceptions à faire ce mois-ci et les commandes qui attendent votre validation (**Afficher les compteurs sur l’icône de PO Boost**).',
            '**Un rappel** avant l’échéance de fin de mois, une fois par jour à l’heure choisie (**Me rappeler l’échéance des réceptions de fin de mois**, désactivé par défaut).',
          ]],
          ['do', 'settingsReceipts'],
        ],
      },
    ],
  },
  {
    id: 'roles',
    title: 'Qui fait quoi',
    lead: 'Le rôle de chacun, étape par étape, et comment les équipes se partagent le travail.',
    sections: [
      {
        id: 'matrix',
        title: 'Rôles et étapes',
        blocks: [
          ['table', {
            head: ['', 'Créer', 'Valider', 'Réceptionner', 'Factures', 'Solder'],
            rows: [
              ['**Demandeur / responsable**', '✓', '', '✓', '', '✓'],
              ['**Collègue en remplacement**', '', '', '✓', '', ''],
              ['**Valideurs**', '', '✓', '', '', ''],
              ['**Finance**', '', '', 'Comptabilise le mois', '✓', '✓'],
              ['**Fournisseur**', '', '', 'Livre', 'Facture', ''],
              ['**Service (suivi)**', '', '', 'Valide les jours', '', ''],
              ['**PO Boost**', 'Vérifie', 'Suit', 'Vérifie, rappelle', 'Montre', 'Vérifie'],
            ],
          }],
        ],
      },
      {
        id: 'owners',
        title: 'Responsables, remplacements, équipe',
        blocks: [
          ['list', [
            '**Responsable :** **Définir le responsable…** sur la page d’une commande dit à qui elle appartient vraiment, pour tout le monde.',
            '**Gérée par moi :** la commande d’un collègue compte comme la vôtre dans PO Boost (Talentia n’est pas modifié).',
            '**Remplacement :** pendant l’absence d’un collègue, ses commandes comptent comme les vôtres (**Commandes → Remplacement**).',
            '**Équipe :** qui doit réceptionner ou valider quoi ce mois-ci, personne par personne, avec **Demander la réception** et **Demander la validation**.',
          ]],
          ['do', 'team'],
        ],
      },
    ],
  },
  {
    id: 'services',
    title: 'Travailler avec les services de votre organisation',
    lead: 'Un service relié à PO Boost, comme un suivi des jours des consultants.',
    sections: [
      {
        id: 'what',
        title: 'Ce qui est échangé',
        blocks: [
          ['services', [
            ['p', 'Votre organisation relie : **{services}**.'],
            ['diagram', 'services'],
            ['steps', [
              '**Les jours validés arrivent :** le service valide les jours travaillés ; vous les réceptionnez dans PO Boost après une revue.',
              '**Les résultats repartent :** une fois les réceptions confirmées par Talentia, PO Boost le dit au service, en jours.',
              '**Le suivi mis à jour depuis Talentia :** à la demande, un instantané de vos commandes de son périmètre, vérifié par le service avant tout changement.',
            ]],
            ['tip', 'PO Boost n’envoie jamais de montants, de noms de personnes ni votre session Talentia : seulement des jours.'],
          ]],
          ['noServices', [
            ['p', 'Votre organisation ne relie aucun service à PO Boost. Si elle le fait un jour, ce chapitre dira ce qui est échangé.'],
          ]],
        ],
      },
      {
        id: 'popup',
        title: 'Sur la page du service',
        blocks: [
          ['list', [
            '**L’icône de PO Boost** sur la page du service ouvre une petite fenêtre : un bouton pour ce que la page montre (une personne, une commande, la liste).',
            '**Réceptionner dans Talentia quand même…** quand le service n’a rien à réceptionner sur cette page : PO Boost s’ouvre là où vous réceptionnez à la main ; rien n’est envoyé au service.',
            '**Plus → Mettre à jour le suivi depuis Talentia** : l’instantané ci-dessus.',
          ]],
          ['do', 'settingsOrg'],
        ],
      },
      {
        id: 'po',
        title: 'Sur la page d’une commande',
        blocks: [
          ['list', [
            '**Selon {service}**, quand le service le propose : ses chiffres pour cette commande, en jours, les lignes de ses personnes et ses notes telles qu’il les donne. Les jours au-delà de ce que la commande peut encore prendre sont signalés, jamais proposés à la réception.',
            '**Actualiser depuis Talentia**, quand le service dit que ses chiffres peuvent être dépassés : seule cette commande est lue dans Talentia maintenant, puis envoyée après que vous avez vérifié l’essai du service.',
            '**Signaler cette réception à {service}**, après une réception saisie à la main sur des jours que le service a validés : un clic envoie le résultat, en jours. Rien n’est envoyé tout seul.',
          ]],
          ['tip', 'La petite fenêtre indique **À réceptionner d’ici demain** quand la prochaine échéance du service est aussi proche.'],
        ],
      },
    ],
  },
  {
    id: 'finance',
    title: 'Finance et rapports',
    lead: 'À quoi répond chaque page Finance, en une ligne.',
    sections: [
      {
        id: 'pages',
        title: 'Les pages',
        blocks: [
          ['table', {
            head: ['Page', 'Répond à'],
            rows: [
              ['**Vue financière**', 'Où en sont le commandé, le réceptionné et le reste à réceptionner.'],
              ['**Analyse des dépenses**', 'Où va l’argent, regroupé et ventilé comme vous le choisissez.'],
              ['**Services**', 'Les totaux de chaque service, le rythme des réceptions, les réceptions du mois et les validations en attente.'],
              ['**Budgets**', 'Ce qui est commandé, reçu et ce qu’il reste sur chacune de vos lignes budgétaires, et les commandes sans ligne.'],
              ['**Rapports**', 'Des rapports Excel et CSV prêts à l’emploi : engagements ouverts, réceptionné non facturé, en attente de validation, délais…'],
            ],
          }],
          ['p', '**Rapports → Dossier de clôture mensuelle** rassemble ce dont la Finance a besoin en fin de mois.'],
          ['do', 'reports'],
        ],
      },
      {
        id: 'budgets',
        title: 'Budgets',
        blocks: [
          ['p', '**Budgets** suit vos propres **lignes budgétaires** : ce que chacune a pour l’exercice (son budget, ou sa dernière prévision), ce qui est commandé et reçu sur ses commandes, et ce qu’il reste. Ce qui est **reçu** vient en déduction du budget ; ce qui est commandé s’affiche à côté.'],
          ['steps', [
            '**Nouvelle ligne budgétaire**, ou **Importer → Des lignes budgétaires…** depuis votre fichier de budget annuel (CSV ou Excel) : seul un ID est nécessaire ; le nom, le centre de coût, le budget et la prévision sont facultatifs. Vous choisissez les colonnes, puis vérifiez ce qui est nouveau, modifié ou ignoré avant tout enregistrement.',
            'Une commande dont la *Référence externe* dans Talentia contient l’ID d’une ligne est rattachée d’elle-même.',
            'Rattachez les autres depuis l’onglet **À rattacher**, la page d’une commande (sur une ligne, ou répartie sur plusieurs), les commandes cochées dans la liste, ou **Importer → Des rattachements de commandes…**. Un rattachement fait à la main l’emporte.',
          ]],
          ['list', [
            '**Exercice** : chaque ligne de commande compte dans l’exercice de sa propre date, sinon de la date de la commande. Vous pouvez choisir un autre exercice en rattachant une commande.',
            '**Lignes à surveiller** : dépassées, proches de leur limite (votre seuil d’alerte dans les paramètres), ou commandées au-delà du budget.',
            '**Lire leurs lignes** : PO Boost lit dans Talentia les lignes des commandes de l’exercice, quelques-unes à la fois. D’ici là, une commande compte en entier dans l’exercice de sa date.',
            '**Importez la prévision** plus tard dans l’exercice avec les mêmes ID : le reste est alors compté à partir d’elle, et le budget reste.',
            '**Exporter** enregistre les chiffres de l’exercice, ou vos lignes et rattachements dans des fichiers qu’un collègue peut importer.',
            '**Modèles** : chaque import dit ce que le fichier doit contenir et donne un modèle Excel ou CSV vide à remplir. Ses titres sont dans votre langue ; les exemples sont sur une feuille à part du modèle Excel, jamais importée.',
            '**Un fichier CSV** peut utiliser la virgule, le point-virgule, la tabulation ou |, dans tout encodage courant. PO Boost affiche ce qu’il a détecté ; si l’aperçu semble faux, changez-y le séparateur ou l’encodage.',
          ]],
          ['tip', 'Sur une nouvelle commande, choisissez la ligne budgétaire de chaque ligne : son ID est mis dans la *Référence externe*, et la commande est rattachée d’elle-même. Sur une commande existante, le rattachement reste dans PO Boost : rien n’est écrit dans Talentia.'],
        ],
      },
    ],
  },
  {
    id: 'glossary',
    title: 'Glossaire',
    lead: 'Les mots de PO Boost, avec ceux de Talentia et de VDoc en italique.',
    sections: [
      {
        id: 'terms',
        title: 'Termes',
        blocks: [
          ['table', {
            head: ['Terme', 'Signifie'],
            rows: [
              ['**Commande** · *Engagement*', 'Un bon de commande : ce qui a été commandé à un fournisseur.'],
              ['**Réception** · *Réception partielle*', 'Ce qui a été livré ou réalisé, saisi ligne par ligne.'],
              ['**Réceptionner tout le reste** · *Réception totale*', 'Une réception de tout le reste, son montant fixé par Talentia.'],
              ['**Verrouiller après réception** · *Réception avec blocage*', 'Une réception après laquelle la commande est verrouillée et le reste libéré.'],
              ['**Annuler la réception** · *Réception Annulation*', 'Reprend la dernière réception de la commande.'],
              ['**Solder la commande** · *Solder*', 'Termine la commande : plus de réception ni de facture.'],
              ['**Réceptions et factures** · *Révision*', 'L’historique Talentia d’une commande : ses réceptions et les factures qui leur sont rapprochées.'],
              ['**Nature** · *Nature*', 'La sorte d’achat, pour la comptabilité. Elle décide aussi si la commande se réceptionne à la main.'],
              ['**Réception manuelle** · *Réception manuelle*', 'Oui : vous réceptionnez la commande chaque mois. Non : Talentia la réceptionne automatiquement à l’arrivée de la facture.'],
              ['**Service** · *Service*', 'Le service auquel appartient la commande.'],
              ['**Analytique** · *Axes*', 'Les codes budgétaires sur lesquels la commande est imputée.'],
              ['**Validation** · *VDoc, Validation des commandes*', 'Le processus de validation, niveau par niveau.'],
              ['**En cours de saisie / En attente de validation / Validée / Réceptionnée** · *0 / 8 / 2 / 3*', 'Les statuts de Talentia, tels que PO Boost les affiche.'],
              ['**Verrouillée dans Talentia** · *engagement verrouillé*', 'Une réception de la commande est en cours de saisie quelque part : pas de réception pour l’instant. Rien à voir avec une commande verrouillée après sa réception.'],
              ['**Provisions** · *provisions*', 'La Finance comptabilise les réceptions de chaque mois comme les charges du mois.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'faq',
    title: 'Questions et dépannage',
    lead: 'Les réponses à ce qui arrive le plus souvent.',
    sections: [
      {
        id: 'service-nothing',
        title: '« Rien à réceptionner » dans le service, mais il y a des jours à réceptionner',
        blocks: [['p', 'Le service n’a encore rien de validé pour cette page. **Réceptionner dans Talentia quand même…** ouvre PO Boost là où vous réceptionnez à la main ; rien n’est envoyé au service.']],
      },
      {
        id: 'service-open',
        title: '« Ouvrez le service et connectez-vous, puis réessayez »',
        blocks: [['p', 'PO Boost travaille avec le service par l’un de ses onglets, connecté. **Ouvrir {service}** l’ouvre ou l’affiche ; PO Boost continue ensuite de lui-même. Si l’onglet est ouvert mais injoignable, **Rechargez l’onglet** une fois.']],
      },
      {
        id: 'vanished',
        title: 'Une commande a disparu de « À recevoir »',
        blocks: [['p', 'Elle a été entièrement réceptionnée, verrouillée après sa dernière réception, ou soldée : regardez dans **Commandes → Terminées**, où son badge dit comment elle s’est terminée.'], ['do', 'closed']],
      },
      {
        id: 'locked-talentia',
        title: '« Verrouillée dans Talentia »',
        blocks: [['p', 'Quelqu’un saisit une réception de cette commande, ou une de ses pages de réception est restée ouverte (par vous ou quelqu’un d’autre). Aucune réception ne peut être saisie pour l’instant. **Vérifier à nouveau** interroge Talentia ; il libère la commande de lui-même sous 24 heures. Rien à voir avec **Verrouillée** après une réception, qui est définitif.']],
      },
      {
        id: 'no-receive',
        title: 'Pourquoi ne puis-je pas réceptionner cette commande ?',
        blocks: [['p', 'Son badge dit pourquoi. **Réception automatique :** Talentia la réceptionne à l’arrivée de la facture, jamais à la main. **Verrouillée :** elle a été verrouillée après sa dernière réception. **Verrouillée dans Talentia :** une réception est en cours de saisie quelque part ; vérifiez plus tard. **Réceptionnée en totalité** ou **Soldée :** il ne reste rien à réceptionner.']],
      },
      {
        id: 'refused',
        title: 'Une réception a été refusée',
        blocks: [['p', 'Talentia a refusé une ligne : rien n’a été enregistré. PO Boost affiche les mots de Talentia pour chaque ligne ; corrigez-les et réceptionnez à nouveau.']],
      },
      {
        id: 'wrong-month',
        title: 'J’ai réceptionné sur le mauvais mois',
        blocks: [['p', 'Annulez la dernière réception (**Annuler la réception**, avant que la Finance clôture le mois), puis réceptionnez à nouveau avec la bonne date.']],
      },
      {
        id: 'cancel',
        title: 'Je ne peux pas annuler une réception',
        blocks: [['p', 'Seule la dernière réception peut être annulée. Talentia refuse dès qu’annuler laisserait moins de réceptionné que de facturé, et une réception qui a verrouillé sa commande ne peut jamais être annulée. Survoler le bouton dit pourquoi.']],
      },
      {
        id: 'invoice-missing',
        title: 'Solder dit qu’une facture manque',
        blocks: [['p', 'Il y a plus de réceptionné que de facturé : attendez la facture, puis soldez. Si aucune facture ne viendra, **Solder quand même…** la solde après une confirmation plus forte.']],
      },
      {
        id: 'update',
        title: '« Une nouvelle version est prête »',
        blocks: [['p', 'Votre navigateur a téléchargé une nouvelle version de PO Boost mais ne peut pas l’installer tant que PO Boost est ouvert. **Mettre à jour** l’installe et vous ramène à cette page ; vos autres onglets PO Boost se ferment. **Me le redemander dans 10 minutes** patiente. La mise à jour n’a jamais lieu pendant un envoi ou un enregistrement, et PO Boost dit quel texte saisi serait perdu.']],
      },
      {
        id: 'session',
        title: 'Déconnecté, ou la session a expiré',
        blocks: [['p', '**Se connecter à Talentia** en haut de PO Boost. Rien n’est perdu : les brouillons restent dans ce navigateur.']],
      },
    ],
  },
];

export const DIAGRAMS = Object.freeze({
  receiptMode: {
    title: 'Réception manuelle ou automatique',
    desc: 'La nature décide : avec réception manuelle, vous réceptionnez chaque mois ; sans, Talentia réceptionne la commande à l’arrivée de la facture.',
    question: 'La nature : réception manuelle ?',
    yes: 'Oui',
    no: 'Non',
    manual: ['Vous réceptionnez chaque mois', 'au fil du travail'],
    auto: ['Talentia la réceptionne', 'à l’arrivée de la facture'],
  },
  buying: {
    title: 'Qu’achetez-vous ?',
    desc: 'Quatre sortes d’achat, et les lignes de chacune.',
    question: 'Qu’achetez-vous ?',
    kinds: ['Temps de personnes', 'Licences, abonnements', 'Prestation au forfait', 'Marchandises'],
    lines: ['Jours (J) × tarif', 'Quantité ou montant, annuel', 'Montant, ou jalons', 'Unités × prix unitaire'],
  },
  lifecycle: {
    title: 'La vie d’un achat',
    desc: 'Du besoin à la fin de la commande, étape par étape, avec l’endroit où chacune se passe.',
    steps: ['Besoin', 'Choisir quoi et qui', 'Vérifier le budget', 'Créer la commande', 'Validation', 'Envoyée au fournisseur', 'Livraison / travail réalisé', 'Réceptions mensuelles', 'Factures', 'Payée', 'La fin'],
    where: ['Vous', 'Vous', 'PO Boost', 'PO Boost → Talentia', 'VDoc', 'VDoc', 'Fournisseur', 'PO Boost → Talentia', 'Talentia', 'Finance', 'Talentia'],
    ends: 'Réceptionnée · Verrouillée · Soldée',
  },
  statuses: {
    title: 'Les statuts d’une commande',
    desc: 'Du brouillon à la fin, et ce qui peut l’arrêter avant la validation.',
    states: ['Brouillon', 'En cours de saisie', 'En attente de validation', 'Validée', 'À recevoir', 'Réceptionnée en totalité', 'Verrouillée', 'Soldée'],
    off: 'Sortie avant validation',
  },
  approval: {
    title: 'La validation dans VDoc',
    desc: 'La commande est validée niveau par niveau ; un refus l’arrête ; une fois validée, elle est envoyée au fournisseur.',
    steps: ['Soumise', 'Niveau 1', 'Niveau 2', '…', 'Validée', 'Envoyée au fournisseur'],
    refused: 'Refusée',
  },
  receiptChain: {
    title: 'De la réception au paiement',
    desc: 'Une réception comptabilise la charge et permet de payer la facture rapprochée.',
    steps: ['Réception', 'Charge du mois comptabilisée', 'Facture rapprochée', 'Facture payée'],
  },
  month: {
    title: 'Un mois de réceptions',
    desc: 'Le travail du mois, les jours validés si un service est utilisé, les réceptions avant l’échéance, puis la Finance comptabilise le mois.',
    steps: ['Travail réalisé', 'Jours validés (service)', 'Réception avant l’échéance', 'La Finance comptabilise le mois'],
    when: ['Pendant le mois', 'Avant l’échéance', 'Avant le dernier jour', 'Le {validationDay} du mois suivant'],
  },
  lock: {
    title: 'Les montants d’une commande, avant et après un verrouillage',
    desc: 'Avant : le réceptionné, et le reste à réceptionner. Après la réception avec verrouillage : le réceptionné, et le reste libéré du budget.',
    before: 'Avant',
    after: 'Après le verrouillage',
    received: 'Réceptionné',
    now: 'Cette réception',
    left: 'Reste à réceptionner',
    released: 'Libéré',
  },
  amounts: {
    title: 'Commandé, réceptionné, facturé',
    desc: 'Le réceptionné est une part du commandé ; le facturé est une part du réceptionné.',
    ordered: 'Commandé',
    received: 'Réceptionné',
    invoiced: 'Facturé',
    notInvoiced: 'Non facturé',
    left: 'Reste à réceptionner',
  },
  endings: {
    title: 'Trois façons de terminer une commande',
    desc: 'Réceptionnée en totalité, verrouillée après réception, ou soldée, et ce que chacune permet encore.',
    ends: ['Réceptionnée en totalité', 'Verrouillée après réception', 'Soldée'],
    notes: ['Dernière réception annulable · factures oui', 'Pas d’annulation · reste libéré · factures oui', 'Plus de réceptions · plus de factures'],
  },
  year: {
    title: 'L’exercice',
    desc: 'Douze mois à partir de {fyStart} : des réceptions chaque mois, la Finance comptabilise chaque mois, les deux derniers mois demandent de l’attention, le dernier mois est à faire plus tôt.',
    monthly: 'Réceptions avant la fin du mois',
    yearEnd: 'Deux derniers mois : attention à la fin d’exercice',
    due: 'À faire {yearEndDue}',
  },
  services: {
    title: 'PO Boost et les services de votre organisation',
    desc: 'Le service envoie les jours validés ; PO Boost les réceptionne dans Talentia et renvoie les résultats, en jours seulement.',
    service: 'Service',
    poBoost: 'PO Boost',
    talentia: 'Talentia',
    days: 'Jours validés',
    receipts: 'Réceptions',
    results: 'Résultats (jours seulement)',
    snapshot: 'Mise à jour depuis Talentia',
  },
});

export const DO = Object.freeze({
  newPo: 'Nouvelle commande',
  approvals: 'Commandes → En validation',
  receiveMonth: 'Commandes → À recevoir ce mois-ci',
  closed: 'Commandes → Terminées',
  settingsReceipts: 'Paramètres et aide → Réceptions',
  settingsOrg: 'Paramètres et aide → Organisation',
  team: 'Équipe',
  reports: 'Rapports',
});
