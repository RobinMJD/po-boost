// The lists of PO Boost (1.97, ui/list-field.js) and the advanced filters by kind: their texts in English and French,
// added to lib/i18n.js's dictionaries. Keys: `lf.*` and `af.*`.
// French: a non-breaking space before : ; ? ! % € and », one kind of apostrophe (’).

export const LISTS_EN = Object.freeze({
  'lf.find': 'Type to filter…',
  'lf.findIn': '{name}: type to filter',
  'lf.clear': 'Clear',
  'lf.empty': 'Nothing to choose here yet.',
  'lf.noResult': 'Nothing found for “{text}”.',
  'lf.found.one': '{n} found',
  'lf.found.other': '{n} found',
  'lf.all': 'Select all',
  'lf.allFound.one': 'Select the {n} found',
  'lf.allFound.other': 'Select the {n} found',
  'lf.none': 'Clear all',
  'lf.noneFound': 'Clear those found',
  'lf.ticked.one': '{n} selected',
  'lf.ticked.other': '{n} selected',
  'lf.suggested': 'Suggestions',
  'lf.add': 'Add “{text}”',
  'af.values': 'Choose values…',
});

export const LISTS_FR = Object.freeze({
  'lf.find': 'Tapez pour filtrer…',
  'lf.findIn': '{name}\u00a0: tapez pour filtrer',
  'lf.clear': 'Effacer',
  'lf.empty': 'Rien à choisir ici pour l’instant.',
  'lf.noResult': 'Aucun résultat pour «\u00a0{text}\u00a0».',
  'lf.found.one': '{n} trouvé',
  'lf.found.other': '{n} trouvés',
  'lf.all': 'Tout sélectionner',
  'lf.allFound.one': 'Sélectionner le {n} trouvé',
  'lf.allFound.other': 'Sélectionner les {n} trouvés',
  'lf.none': 'Tout effacer',
  'lf.noneFound': 'Effacer ceux trouvés',
  'lf.ticked.one': '{n} sélectionné',
  'lf.ticked.other': '{n} sélectionnés',
  'lf.suggested': 'Suggestions',
  'lf.add': 'Ajouter «\u00a0{text}\u00a0»',
  'af.values': 'Choisir des valeurs…',
});
