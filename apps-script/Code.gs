/**
 * @OnlyCurrentDoc
 * (Limite les autorisations demandées à CE classeur : le script n'a accès à aucun autre fichier.)
 */

/**
 * Appli Voyage : passerelle entre le classeur Google Sheets et l'application du téléphone.
 *
 * Installation (une seule fois) :
 *   1. Dans le classeur : Extensions > Apps Script, coller ce fichier à la place du contenu.
 *   2. Choisir la fonction « installer » dans la barre du haut, cliquer sur Exécuter,
 *      accepter les autorisations. La clé secrète s'affiche dans le journal d'exécution.
 *   3. Déployer > Nouveau déploiement > type « Application Web » :
 *        Exécuter en tant que : Moi ; Qui a accès : Tout le monde.
 *      Copier l'URL qui se termine par /exec.
 *   4. Dans l'application, menu Réglages : coller l'URL et la clé.
 *
 * Pour un autre voyage : copier le classeur (les onglets gardent leurs noms) et refaire ces étapes.
 */

var CONFIG = {
  etapes: 'Itinéraire 2027',
  jours: 'Itinéraire jour par jour',
  hebergements: 'Hébergements',
  transports: 'Transports',
  vols: 'Vols 2027',
  escale: 'Escale Abou Dabi',
  formalites: 'Formalités',
  applis: 'Scooter et applis',
  checklist: 'Checklist',
  taux: 'Taux de change',
  lexiques: { khmer: 'Lexique khmer', vietnamien: 'Lexique vietnamien' }
};

function installer() {
  var props = PropertiesService.getScriptProperties();
  var cle = props.getProperty('CLE_APPLI');
  if (!cle) {
    cle = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    props.setProperty('CLE_APPLI', cle);
  }
  Logger.log('Clé à copier dans l\'application : ' + cle);
  return cle;
}

function doGet(e) {
  if (!cleValide_(e.parameter.cle)) return json_({ ok: false, erreur: 'Clé invalide' });
  try {
    return json_({ ok: true, lu: new Date().toISOString(), donnees: lireTout_() });
  } catch (err) {
    return json_({ ok: false, erreur: String(err) });
  }
}

function doPost(e) {
  var corps;
  try { corps = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, erreur: 'Requête illisible' }); }
  if (!cleValide_(corps.cle)) return json_({ ok: false, erreur: 'Clé invalide' });
  var verrou = LockService.getScriptLock();
  verrou.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActive();
    var tz = ss.getSpreadsheetTimeZone();
    if (corps.action === 'dates') {
      // corps.changements = [{ ligne: 6, au: '2027-01-16' }, ...] : colonne « Au » de l'onglet des étapes
      var sh = ss.getSheetByName(CONFIG.etapes);
      var t = tableau_(sh, 'Étape');
      var colAu = t.col['Au'];
      corps.changements.forEach(function (c) {
        var p = c.au.split('-');
        sh.getRange(c.ligne, colAu + 1).setValue(new Date(+p[0], +p[1] - 1, +p[2]));
      });
    } else if (corps.action === 'case') {
      // corps = { onglet: 'etapes' | 'checklist', ligne: 7, colonne: 'Hébergement réservé', valeur: true }
      var nom = corps.onglet === 'checklist' ? CONFIG.checklist : CONFIG.etapes;
      var sh2 = ss.getSheetByName(nom);
      var t2 = tableau_(sh2, corps.onglet === 'checklist' ? 'Catégorie' : 'Étape');
      var col = t2.col[corps.colonne];
      if (col === undefined) throw new Error('Colonne introuvable : ' + corps.colonne);
      sh2.getRange(corps.ligne, col + 1).setValue(!!corps.valeur);
    } else if (corps.action === 'statutHebergement' || corps.action === 'statutOption') {
      // corps = { onglet: 'hebergements' | 'transports', ligne: 3, statut: 'Réservé' }
      var onglet = corps.onglet || 'hebergements';
      var shO = ss.getSheetByName(CONFIG[onglet]);
      var tO = tableau_(shO, 'Étape');
      shO.getRange(corps.ligne, tO.col['Statut'] + 1).setValue(corps.statut);
      SpreadsheetApp.flush();
      majCaseEtape_(ss, onglet, String(shO.getRange(corps.ligne, tO.col['Étape'] + 1).getDisplayValue()));
    } else if (corps.action === 'ajoutHebergement' || corps.action === 'ajoutOption') {
      // corps = { onglet: 'hebergements' | 'transports', option: { 'Étape': '2', 'Nom': '…', … } }
      var ongletA = corps.onglet || 'hebergements';
      var shA = ss.getSheetByName(CONFIG[ongletA]);
      var tA = tableau_(shA, 'Étape');
      var ligne = shA.getLastRow() + 1;
      var ref = '\'' + CONFIG.etapes + '\'!';
      var valeurs = [];
      Object.keys(tA.col).forEach(function (h) {
        var v = corps.option[h];
        if (h === 'Étape') v = Number(v) || v;
        else if (h === 'Statut') v = v || 'Option';
        else if (h === 'Préférence') v = Number(v) || '';
        else if (h === 'Lieu' && ongletA === 'hebergements') v = '=IFERROR(INDEX(' + ref + '$B:$B,MATCH(A' + ligne + ',' + ref + '$A:$A,0)),"")';
        else if (h === 'Date' && ongletA === 'transports' && !v) v = '=IFERROR(INDEX(' + ref + '$C:$C,MATCH(A' + ligne + ',' + ref + '$A:$A,0)),"")';
        else if (typeof v === 'string' && /^[+=-]/.test(v)) v = "'" + v; // ex. +855… : texte, pas formule
        valeurs[tA.col[h]] = v === undefined ? '' : v;
      });
      for (var i = 0; i < valeurs.length; i++) if (valeurs[i] === undefined) valeurs[i] = '';
      shA.getRange(ligne, 1, 1, valeurs.length).setValues([valeurs]);
      // « Du » et « Au » des hébergements sont calculés par une formule d'en-tête (ARRAYFORMULA) : ne rien y laisser.
      ['Du', 'Au'].forEach(function (h) { if (ongletA === 'hebergements' && tA.col[h] !== undefined) shA.getRange(ligne, tA.col[h] + 1).clearContent(); });
      SpreadsheetApp.flush();
      majCaseEtape_(ss, ongletA, String(corps.option['Étape']));
    } else {
      throw new Error('Action inconnue');
    }
    SpreadsheetApp.flush();
    return json_({ ok: true, lu: new Date().toISOString(), donnees: lireTout_() });
  } catch (err) {
    return json_({ ok: false, erreur: String(err) });
  } finally {
    verrou.releaseLock();
  }
}

// Coche « Hébergement réservé » ou « Transport réservé » de l'étape si une option est au statut « Réservé ».
function majCaseEtape_(ss, onglet, etape) {
  var shH = ss.getSheetByName(CONFIG[onglet]);
  var reserve = lignes_(shH, 'Étape', ss.getSpreadsheetTimeZone(), false)
    .some(function (o) { return String(o['Étape']) === etape && o['Statut'] === 'Réservé'; });
  var sh = ss.getSheetByName(CONFIG.etapes);
  var t = tableau_(sh, 'Étape');
  var col = t.col[onglet === 'transports' ? 'Transport réservé' : 'Hébergement réservé'];
  if (col === undefined) return;
  for (var i = t.entete + 1; i < t.vals.length; i++) {
    if (t.vals[i][0] === '') break;
    if (String(t.vals[i][0]) === etape) sh.getRange(i + 1, col + 1).setValue(reserve);
  }
}

/* ---------- Lecture ---------- */

function lireTout_() {
  var ss = SpreadsheetApp.getActive();
  var tz = ss.getSpreadsheetTimeZone();
  var d = {
    titre: ss.getName(),
    etapes: lignes_(ss.getSheetByName(CONFIG.etapes), 'Étape', tz, true),
    jours: lignes_(ss.getSheetByName(CONFIG.jours), 'Jour', tz, true),
    hebergements: lignes_(ss.getSheetByName(CONFIG.hebergements), 'Étape', tz, false),
    transports: lignes_(ss.getSheetByName(CONFIG.transports), 'Étape', tz, false),
    vols: brut_(ss.getSheetByName(CONFIG.vols)),
    escale: brut_(ss.getSheetByName(CONFIG.escale)),
    formalites: brut_(ss.getSheetByName(CONFIG.formalites)),
    applis: brut_(ss.getSheetByName(CONFIG.applis)),
    checklist: lignes_(ss.getSheetByName(CONFIG.checklist), 'Catégorie', tz, false),
    taux: brut_(ss.getSheetByName(CONFIG.taux)),
    lexiques: {}
  };
  Object.keys(CONFIG.lexiques).forEach(function (k) {
    d.lexiques[k] = lignes_(ss.getSheetByName(CONFIG.lexiques[k]), 'Catégorie', tz, false);
  });
  return d;
}

// Repère la ligne d'en-tête (première cellule = titre) dans les 10 premières lignes.
function tableau_(sh, titre) {
  var vals = sh.getDataRange().getValues();
  for (var i = 0; i < Math.min(10, vals.length); i++) {
    if (String(vals[i][0]).trim() === titre) {
      var col = {};
      vals[i].forEach(function (h, j) { if (h !== '') col[String(h).trim()] = j; });
      return { entete: i, col: col, vals: vals };
    }
  }
  throw new Error('En-tête « ' + titre + ' » introuvable dans ' + sh.getName());
}

// Lignes du tableau principal (s'arrête à la première ligne dont la 1re cellule est vide).
function lignes_(sh, titre, tz, arretSurVide) {
  if (!sh) return [];
  var t = tableau_(sh, titre);
  var affiches = sh.getDataRange().getDisplayValues();
  var res = [];
  for (var i = t.entete + 1; i < t.vals.length; i++) {
    var v = t.vals[i];
    if (v[0] === '' && (arretSurVide || v.join('') === '')) break;
    var o = { _ligne: i + 1 };
    Object.keys(t.col).forEach(function (h) {
      var x = v[t.col[h]];
      if (x instanceof Date) o[h] = Utilities.formatDate(x, tz, 'yyyy-MM-dd');
      else if (typeof x === 'boolean') o[h] = x;
      else o[h] = affiches[i][t.col[h]];
    });
    res.push(o);
  }
  return res;
}

function brut_(sh) {
  return sh ? sh.getDataRange().getDisplayValues() : [];
}

function cleValide_(cle) {
  var attendue = PropertiesService.getScriptProperties().getProperty('CLE_APPLI');
  return attendue && cle === attendue;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
