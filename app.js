/* Carnet de route : application de voyage hors ligne reliée à un Google Sheets. */
'use strict';

/* ---------- Stockage local ---------- */
const CLES = { donnees: 'cr.donnees', reglages: 'cr.reglages', attente: 'cr.attente', taux: 'cr.taux', alertes: 'cr.alertes' };
const lire = (k, defaut) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : defaut; } catch (e) { return defaut; } };
const ecrire = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let D = lire(CLES.donnees, null);              // { lu, donnees }
let R = Object.assign({ url: '', cle: '', joursSecurite: 1, dateSimulee: '', tauxManuels: {} }, lire(CLES.reglages, {}));
let ATTENTE = lire(CLES.attente, []);          // modifications pas encore envoyées
let ALERTES = lire(CLES.alertes, {});          // { numEtape: true } : dates changées après réservation
let page = 'aujourdhui';
let jourOuvert = null;                          // date ISO affichée en détail
let lexiqueLangue = null, lexiqueCat = 'Tout';
let vueItin = 'jours';

/* ---------- Outils ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vide = s => !s || s === '–' || s === '-';
// Texte du classeur : échappé, puis liens et numéros de téléphone rendus cliquables.
function riche(s) {
  let t = esc(s);
  t = t.replace(/https:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.length > 40 ? u.slice(0, 40) + '…' : u}</a>`);
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, m => `<a href="mailto:${m}">${m}</a>`);
  t = t.replace(/\+\d[\d ]{7,16}\d/g, n => `<a href="tel:${n.replace(/ /g, '')}">${n}</a>`);
  return t;
}
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const versDate = s => { const [a, m, j] = s.split('-').map(Number); return new Date(a, m - 1, j); };
const plusJours = (s, n) => { const d = versDate(s); d.setDate(d.getDate() + n); return iso(d); };
const ecart = (a, b) => Math.round((versDate(b) - versDate(a)) / 86400000);
const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const joli = s => { const d = versDate(s); return `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`; };
const aujourdhui = () => R.dateSimulee || iso(new Date());

/* ---------- Données dérivées ---------- */
function etapes() {
  if (!D) return [];
  return D.donnees.etapes.filter(e => e['Du'] && e['Au']).map(e => ({
    brut: e, ligne: e._ligne, num: String(e['Étape']), lieu: e['Lieu'], du: e['Du'], au: e['Au'],
    nuits: ecart(e['Du'], e['Au']), transport: e['Transport'], compagnies: e['Compagnies (bus / ferry)'],
    activites: e['Scooter / activités'], remarques: e['Remarques'],
    carte: e['Lien'] || ('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(e['Nom sur Google Maps'] || e['Lieu'])),
    hebergementOk: e['Hébergement réservé'] === true, transportOk: e['Transport réservé'] === true,
    hebergementCol: 'Hébergement réservé' in e, dejaVu: e['Déjà vu en 2026']
  }));
}

// Construit le calendrier à partir des dates des étapes (qui peuvent avoir changé) et du programme écrit.
function calendrier() {
  if (!D) return [];
  const E = etapes();
  const lignes = D.donnees.jours.filter(j => j['Date']);
  const transit = lignes.filter(j => vide(String(j['Étape du programme'])));
  const parEtape = {};
  lignes.forEach(j => { const n = String(j['Étape du programme']); if (!vide(n)) (parEtape[n] = parEtape[n] || []).push(j); });
  const dates = lignes.map(j => j['Date']).concat(E.map(e => e.au)).sort();
  if (!dates.length) return [];
  const res = [];
  for (let d = dates[0], i = 1; d <= dates[dates.length - 1]; d = plusJours(d, 1), i++) {
    const e = E.find(x => x.du <= d && d < x.au);
    if (e) {
      const rang = ecart(e.du, d);
      const prog = (parEtape[e.num] || [])[rang];
      res.push({ date: d, num: i, etape: e, prog, libre: !prog, rang });
    } else {
      res.push({ date: d, num: i, etape: null, prog: transit.find(t => t['Date'] === d) || null, transit: true });
    }
  }
  return res;
}
// Jours de programme qui ne trouvent plus de place quand une étape a été raccourcie.
function programmeEnReserve(e) {
  return D.donnees.jours.filter(j => String(j['Étape du programme']) === e.num).slice(e.nuits);
}

/* ---------- Synchronisation ---------- */
function bandeau(txt, erreur) {
  const b = $('#bandeau');
  if (!txt) { b.hidden = true; return; }
  b.hidden = false; b.textContent = txt; b.className = erreur ? 'erreur' : '';
}
function etatBandeau() {
  if (!R.url || !R.cle) return bandeau('Appli pas encore reliée au classeur : menu Plus, Réglages.');
  if (ATTENTE.length) return bandeau(`${ATTENTE.length} modification(s) en attente de réseau.`);
  if (D) {
    const h = Math.round((Date.now() - new Date(D.lu)) / 3600000);
    if (h >= 24) return bandeau(`Données du classeur vieilles de ${Math.round(h / 24)} jour(s).`);
  }
  bandeau('');
}
async function appel(corps) {
  const opts = corps ? { method: 'POST', body: JSON.stringify(Object.assign({ cle: R.cle }, corps)) } : {};
  const url = corps ? R.url : R.url + (R.url.includes('?') ? '&' : '?') + 'cle=' + encodeURIComponent(R.cle);
  const rep = await fetch(url, opts);
  const j = await rep.json();
  if (!j.ok) throw new Error(j.erreur || 'Erreur du classeur');
  return j;
}
let synchroEnCours = false;
async function synchroniser(manuel) {
  if (synchroEnCours || !R.url || !R.cle) { etatBandeau(); return; }
  if (!navigator.onLine) { if (manuel) bandeau('Pas de réseau : on garde la dernière copie.', true); return; }
  synchroEnCours = true; $('#btn-synchro').classList.add('tourne');
  try {
    let j = null;
    while (ATTENTE.length) {
      j = await appel(ATTENTE[0]);
      ATTENTE.shift(); ecrire(CLES.attente, ATTENTE);
    }
    if (!j) j = await appel(null);
    D = { lu: j.lu, donnees: j.donnees }; ecrire(CLES.donnees, D);
    majTaux();
    etatBandeau();
    if (manuel) {
      bandeau('Classeur synchronisé : ' + D.donnees.etapes.length + ' étapes, ' + D.donnees.jours.length + ' jours.');
      setTimeout(etatBandeau, 4000);
    }
    afficher();
    if (etapeOuverte && $('#dialogue').open) ouvrirEtape(etapeOuverte);
  } catch (e) {
    bandeau('Synchronisation impossible : ' + e.message, true);
  } finally {
    synchroEnCours = false; $('#btn-synchro').classList.remove('tourne');
  }
}
function majCaseLocale(type, num) {
  const e = D.donnees.etapes.find(x => String(x['Étape']) === num);
  const col = TYPES[type].colEtape;
  if (e && col in e) e[col] = D.donnees[type].some(o => String(o['Étape']) === num && o['Statut'] === 'Réservé');
}
// Applique tout de suite la modification sur la copie locale, puis la met en file d'envoi.
function modifier(op) {
  if (op.action === 'dates') {
    op.changements.forEach(c => { const e = D.donnees.etapes.find(x => x._ligne === c.ligne); if (e) e['Au'] = c.au; });
    // Le « Du » d'une étape = le « Au » de la précédente (formule du classeur) : on le recopie localement.
    const E = D.donnees.etapes.filter(e => e['Du'] && e['Au']);
    for (let i = 1; i < E.length; i++) E[i]['Du'] = E[i - 1]['Au'];
  } else if (op.action === 'statutOption') {
    const o = D.donnees[op.onglet].find(x => x._ligne === op.ligne);
    if (o) { o['Statut'] = op.statut; majCaseLocale(op.onglet, String(o['Étape'])); }
  } else if (op.action === 'ajoutOption') {
    D.donnees[op.onglet].push(Object.assign({ _ligne: 'nouveau', 'Statut': 'Option' }, op.option));
  } else if (op.action === 'case') {
    const liste = op.onglet === 'checklist' ? D.donnees.checklist : D.donnees.etapes;
    const l = liste.find(x => x._ligne === op.ligne); if (l) l[op.colonne] = op.valeur;
  }
  ecrire(CLES.donnees, D);
  ATTENTE.push(op); ecrire(CLES.attente, ATTENTE);
  etatBandeau(); afficher(); synchroniser();
}

/* ---------- Affichage ---------- */
function afficher() {
  document.querySelectorAll('#onglets button').forEach(b => b.classList.toggle('actif', b.dataset.page === page));
  const c = $('#contenu');
  if (!D && page !== 'plus') {
    c.innerHTML = `<div class="vide">Aucune donnée pour l'instant.<br><br>
      <button class="bouton" onclick="allerA('plus')">Relier l'appli au classeur</button></div>`;
    return;
  }
  ({ aujourdhui: pageAujourdhui, itineraire: pageItineraire, lexique: pageLexique, argent: pageArgent, plus: pagePlus }[page])(c);
  remplirDocs(c);
  if (D) $('#titre').textContent = 'Carnet de route';
}
function allerA(p) { page = p; jourOuvert = null; afficher(); window.scrollTo(0, 0); }

function carteJour(j, titre, principal) {
  if (!j) return '';
  const p = j.prog || {};
  const e = j.etape;
  const lieu = e ? e.lieu : (p['Nuit à'] || 'En vol / transit');
  const type = j.libre ? 'Jour libre' : (p['Type de journée'] || '');
  let h = `<div class="carte ${principal ? 'jour-principal' : ''}">
    <div class="sur-titre">${esc(titre)} · ${esc(joli(j.date))} · jour ${j.num}</div>
    <div class="lieu">${esc(lieu)}</div>
    ${type ? `<span class="etiquette ${j.libre ? 'orange' : ''}">${esc(type)}</span>` : ''}
    ${e && j.rang === 0 ? '<span class="etiquette">Arrivée</span>' : ''}
    ${e && ALERTES[e.num] ? '<span class="etiquette rouge">Dates changées après réservation</span>' : ''}`;
  if (e && hebergementReserve(e.num)) h += `<div class="bloc"><b>Nuit</b>🛏 ${esc(hebergementReserve(e.num))}</div>`;
  else if (e && options(e.num).length) h += `<div class="bloc"><b>Nuit</b>${options(e.num).filter(o => o['Statut'] !== 'Écarté').length} option(s) d'hébergement, aucune réservée</div>`;
  if (j.libre) h += `<div class="bloc">Jour ajouté à l'étape : pas de programme écrit. Repos ou idées de l'étape :<br>${riche(e.activites)}</div>`;
  [['Trajet du jour', 'Trajet'], ["Points d'intérêt", 'À voir'], ['Activités possibles', 'À faire'], ['Remarques', 'Remarques']].forEach(([k, lib]) => {
    if (!vide(p[k])) h += `<div class="bloc"><b>${lib}</b>${riche(p[k])}</div>`;
  });
  if (D.donnees.transports) {
    const duJour = trier(D.donnees.transports.filter(o => o['Date'] === j.date && o['Statut'] !== 'Écarté'));
    const res = duJour.filter(o => o['Statut'] === 'Réservé' || !o['Statut']);
    if (res.length) h += `<div class="bloc"><b>Transports du jour</b>${res.map(o => `🚌 ${esc(o['Trajet'])} : ${esc(o['Compagnie'])}${!vide(o['Horaires']) ? ', ' + esc(o['Horaires']) : ''}${o['Statut'] === 'Réservé' ? ' ✓' : ''}`).join('<br>')}</div>`;
    const autres = duJour.length - res.length;
    if (autres) h += `<div class="bloc"><b>Transport à choisir</b>${autres} compagnie(s) en option</div>`;
    if (duJour.length) h += `<button class="bouton secondaire" style="margin-top:8px" onclick="transportsDuJourDetail('${j.date}')">Compagnies et adresses</button>`;
  } else {
    const tr = transportsDuJour(j.date);
    if (tr.length) h += `<div class="bloc"><b>Transports réservés</b>${tr.map(l => riche(l.filter(x => x).slice(1).join(' · '))).join('<br>')}</div>`;
  }
  h += `<div class="bloc" data-docs="${j.date}"></div>`;
  h += '<div class="actions">';
  if (e) h += `<a class="bouton" href="${esc(e.carte)}" target="_blank" rel="noopener">Ouvrir dans Maps</a>`;
  if (e) h += `<button class="bouton secondaire" onclick="ouvrirEtape('${esc(e.num)}')">Étape et réservations</button>`;
  h += `<button class="bouton secondaire" onclick="ajouterDoc('${j.date}')">+ Document</button>`;
  h += '</div></div>';
  return h;
}

function transportsDuJourDetail(d) {
  const l = trier(D.donnees.transports.filter(o => o['Date'] === d));
  ouvrir(`<div class="sur-titre">${esc(joli(d))}</div><div class="lieu" style="font-size:1.1rem">Transports du jour</div>` +
    l.map(o => `<div class="sur-titre">${esc(o['Trajet'])}</div>` + carteOption('transports', o, null)).join('') +
    '<button class="bouton" style="width:100%" onclick="fermer()">Fermer</button>');
}
// Lignes de l'onglet Vols dont la date (jj/mm/aaaa) tombe ce jour-là.
function transportsDuJour(d) {
  const [a, m, j] = d.split('-');
  return ((D && D.donnees.vols) || []).filter(l => String(l[0]).trim() === `${j}/${m}/${a}`);
}

function aReserver() {
  const t = aujourdhui();
  return etapes().filter(e => e.du >= t && (!e.hebergementOk || !e.transportOk))
    .map(e => ({ e, dans: ecart(t, e.du) })).sort((a, b) => a.dans - b.dans);
}
function couleurDelai(n) { return n <= 3 ? 'rouge' : n <= 7 ? 'orange' : ''; }

function pageAujourdhui(c) {
  const cal = calendrier();
  const t = aujourdhui();
  let h = '';
  if (R.dateSimulee) h += `<div class="carte attention petit">Date simulée : ${esc(joli(t))}, à retirer dans Réglages.</div>`;
  let i = cal.findIndex(j => j.date === t);
  if (i < 0 && cal.length && t < cal[0].date) {
    h += `<div class="carte"><div class="lieu">Départ dans ${ecart(t, cal[0].date)} jour(s)</div>
      <div class="petit">Voici les deux premiers jours du voyage.</div></div>`;
    i = 0;
  }
  if (i < 0) {
    h += `<div class="vide">Le voyage est terminé. Bon retour !</div>`;
  } else {
    h += carteJour(cal[i], i === 0 && t < cal[0].date ? 'Premier jour' : "Aujourd'hui", true);
    h += carteJour(cal[i + 1], 'Demain', false);
  }
  const ar = aReserver().filter(x => x.dans <= 10);
  h += '<h2>À réserver (10 prochains jours)</h2>';
  if (!ar.length) h += '<div class="carte petit">Rien à réserver dans les 10 prochains jours.</div>';
  ar.forEach(({ e, dans }) => {
    h += `<div class="carte ${couleurDelai(dans) === 'rouge' ? 'alerte' : couleurDelai(dans) ? 'attention' : ''}">
      <div class="sur-titre">Étape ${esc(e.num)} · arrivée ${esc(joli(e.du))} · dans ${dans} j</div>
      <div class="lieu" style="font-size:1.1rem">${esc(e.lieu)}</div>
      ${lignesResa(e)}</div>`;
  });
  c.innerHTML = h;
}

function lignesResa(e) {
  if (!e.hebergementCol) return '<div class="petit">Colonnes de réservation absentes du classeur.</div>';
  const b = (ok, col, lib, detail) => `<div class="ligne-resa"><div><b>${lib}</b>${detail ? `<div class="petit">${riche(detail)}</div>` : ''}</div>
    <button class="bascule ${ok ? 'oui' : ''}" aria-label="${lib} : ${ok ? 'réservé' : 'à réserver'}"
      onclick="basculerResa(${e.ligne}, '${col}', ${!ok})">${ok ? '✓' : ''}</button></div>`;
  const nbOpt = options(e.num).filter(o => o['Statut'] !== 'Écarté').length;
  const detailH = hebergementReserve(e.num) || (nbOpt ? `${nbOpt} option(s) à comparer` : '');
  return b(e.hebergementOk, 'Hébergement réservé', 'Hébergement', detailH) +
         b(e.transportOk, 'Transport réservé', "Transport pour y aller", resumeTransport(e));
}
function resumeTransport(e) {
  const r = reserveDe('transports', e.num);
  if (r) return r;
  const n = optionsDe('transports', e.num).filter(o => o['Statut'] !== 'Écarté').length;
  return n ? `${n} compagnie(s) à comparer` : e.transport;
}
function basculerResa(ligne, colonne, valeur) {
  const e = etapes().find(x => x.ligne === ligne);
  if (e && colonne === 'Hébergement réservé' && !valeur) { delete ALERTES[e.num]; ecrire(CLES.alertes, ALERTES); }
  modifier({ action: 'case', onglet: 'etapes', ligne, colonne, valeur });
}

function pageItineraire(c) {
  if (jourOuvert) {
    const j = calendrier().find(x => x.date === jourOuvert);
    c.innerHTML = `<button class="bouton secondaire" onclick="jourOuvert=null;afficher()">← Retour</button><br><br>` + carteJour(j, 'Jour', true);
    return;
  }
  const t = aujourdhui();
  const E = etapes();
  const fin = E.length ? E[E.length - 1].au : null;
  let h = `<div class="choix"><button class="actif" id="vue-jours">Jour par jour</button><button id="vue-etapes">Étapes et durées</button></div><div id="vue"></div>`;
  c.innerHTML = h;
  const vueJours = () => {
    vueItin = 'jours';
    $('#vue-jours').classList.add('actif'); $('#vue-etapes').classList.remove('actif');
    let v = '<div class="liste-jours">';
    calendrier().forEach(j => {
      const p = j.prog || {};
      const lieu = j.etape ? j.etape.lieu : (p['Nuit à'] || 'Transit');
      v += `<div class="carte jour ${j.date < t ? 'passe' : ''} ${j.date === t ? 'aujourdhui' : ''}" onclick="jourOuvert='${j.date}';afficher()">
        <div class="num">${j.num}<small>${esc(joli(j.date))}</small></div>
        <div><b>${esc(lieu)}</b><div class="petit">${esc(j.libre ? 'Jour libre' : (p['Type de journée'] || ''))}${!vide(p['Trajet du jour']) ? ' · ' + esc(p['Trajet du jour']).slice(0, 90) : ''}</div></div></div>`;
    });
    $('#vue').innerHTML = v + '</div>';
  };
  const vueEtapes = () => {
    vueItin = 'etapes';
    $('#vue-etapes').classList.add('actif'); $('#vue-jours').classList.remove('actif');
    let v = `<div class="carte petit">Le retour du ${fin ? esc(joli(fin)) : '?'} est fixe. Ajouter une nuit à une étape en retire une à une étape suivante.
      La dernière étape garde au moins ${1 + Number(R.joursSecurite)} nuits (${R.joursSecurite} jour de sécurité avant le vol).</div>`;
    E.forEach(e => {
      v += `<div class="carte ${e.au <= t ? 'jour passe' : ''}">
        <div class="sur-titre">Étape ${esc(e.num)} · ${esc(joli(e.du))} → ${esc(joli(e.au))}</div>
        <div class="lieu" style="font-size:1.15rem">${esc(e.lieu)}</div>
        ${e.hebergementOk ? '<span class="etiquette">Hébergement ✓</span>' : '<span class="etiquette orange">Hébergement à réserver</span>'}
        ${e.transportOk ? '<span class="etiquette">Transport ✓</span>' : '<span class="etiquette orange">Transport à réserver</span>'}
        ${ALERTES[e.num] ? '<span class="etiquette rouge">Dates changées après réservation</span>' : ''}
        <div class="nuits"><button class="bouton secondaire" onclick="changerNuits('${esc(e.num)}',-1)" ${e.au <= t ? 'disabled' : ''}>−1</button>
          <span class="valeur">${e.nuits}</span><span>nuit(s)</span>
          <button class="bouton secondaire" onclick="changerNuits('${esc(e.num)}',1)" ${e.au <= t ? 'disabled' : ''}>+1</button>
          <button class="bouton secondaire" onclick="ouvrirEtape('${esc(e.num)}')">Détails</button></div></div>`;
    });
    $('#vue').innerHTML = v;
  };
  $('#vue-jours').onclick = vueJours; $('#vue-etapes').onclick = vueEtapes;
  vueItin === 'etapes' ? vueEtapes() : vueJours();
}

const ORDRE_STATUT = { 'Réservé': 0, 'Contacté': 1, 'Option': 2, 'Écarté': 3 };
// Deux onglets de même forme : plusieurs options par étape, avec statut et préférence.
const TYPES = {
  hebergements: { titre: 'Hébergements', nom: 'Nom', prix: 'Prix / nuit', colEtape: 'Hébergement réservé',
    details: [['Emplacement', '📍'], ['Points forts', '👍'], ['À vérifier', '❓'], ['Contact', '📞'], ['Lien', '🔗'], ['Remarques', '📝']],
    champs: [['Nom', "Nom de l'hébergement"], ['Prix / nuit', 'ex. 15 $'], ['Emplacement', 'ex. 300 m du marché'], ['Points forts', ''], ['À vérifier', ''], ['Contact', 'téléphone ou WhatsApp'], ['Lien', 'https://…'], ['Préférence', 'note de 1 à 5']] },
  transports: { titre: 'Transports pour y aller', nom: 'Compagnie', prix: 'Prix', colEtape: 'Transport réservé',
    details: [['Horaires', '🕒'], ['Départ (adresse)', '📍'], ['Arrivée', '🏁'], ['Contact', '📞'], ['Lien', '🔗'], ['N° de réservation', '🎫'], ['Remarques', '📝']],
    champs: [['Compagnie', 'ex. Giant Ibis'], ['Horaires', 'ex. 08h30'], ['Prix', 'ex. 12 $'], ['Départ (adresse)', "adresse de l'agence ou de l'arrêt"], ['Contact', 'téléphone, WhatsApp, mail'], ['Lien', 'https://…'], ['N° de réservation', ''], ['Préférence', 'note de 1 à 5']] }
};
const note = o => Number(o['Préférence']) || 0;
const etoiles = n => n ? '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n)) : '';
const trier = l => l.sort((a, b) => ((ORDRE_STATUT[a['Statut']] ?? 2) - (ORDRE_STATUT[b['Statut']] ?? 2)) || (note(b) - note(a)));
function optionsDe(type, num) { return trier(((D && D.donnees[type]) || []).filter(o => String(o['Étape']) === num)); }
const options = num => optionsDe('hebergements', num);
function reserveDe(type, num) { const o = optionsDe(type, num).find(x => x['Statut'] === 'Réservé'); return o ? o[TYPES[type].nom] : null; }
const hebergementReserve = num => reserveDe('hebergements', num);

function carteOption(type, o, num) {
  const T = TYPES[type];
  const st = o['Statut'] || 'Option';
  const coul = st === 'Réservé' ? '' : st === 'Écarté' ? 'rouge' : 'orange';
  return `<div class="carte" style="${st === 'Écarté' ? 'opacity:.55' : ''}">
    <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(o[T.nom])}${note(o) ? ` <span style="color:var(--orange);white-space:nowrap" aria-label="Préférence ${note(o)} sur 5">${etoiles(note(o))}</span>` : ''}</b>${st ? `<span class="etiquette ${coul}">${esc(st)}</span>` : ''}</div>
    ${!vide(o[T.prix]) ? `<div style="font-size:1.1rem;font-weight:600">${esc(o[T.prix])}</div>` : ''}
    ${T.details.filter(([k]) => !vide(o[k])).map(([k, i]) => `<div class="petit">${i} ${riche(o[k])}</div>`).join('')}
    ${o._ligne === 'nouveau' ? "<div class=\"petit\">En attente d'envoi au classeur…</div>" : num === null ? '' :
      `<div class="choix" style="margin-bottom:0">${['Option', 'Contacté', 'Réservé', 'Écarté'].map(x =>
        `<button class="${x === st ? 'actif' : ''}" onclick="changerStatut('${type}',${o._ligne},'${x}','${esc(num)}')">${x}</button>`).join('')}</div>`}
  </div>`;
}
function blocOptions(type, e) {
  if (!D.donnees[type]) return '<div class="petit">Mettre à jour le script du classeur pour afficher cette partie (voir la notice).</div>';
  const liste = optionsDe(type, e.num);
  let h = liste.map(o => carteOption(type, o, e.num)).join('');
  if (!liste.length) h += '<div class="petit">Aucune option enregistrée.</div>';
  h += `<button class="bouton secondaire" style="width:100%" onclick="ajouterOption('${type}','${esc(e.num)}')">+ Ajouter une option</button>`;
  return h;
}
function changerStatut(type, ligne, statut, num) {
  modifier({ action: 'statutOption', onglet: type, ligne, statut });
  ouvrirEtape(num);
}
function ajouterOption(type, num) {
  ouvrir(`<div class="lieu" style="font-size:1.1rem">Nouvelle option : ${esc(TYPES[type].titre.toLowerCase())}</div>` +
    TYPES[type].champs.map(([k, ph]) => `<label>${esc(k)}</label><input data-champ="${esc(k)}" placeholder="${esc(ph)}">`).join('') +
    `<div class="actions"><button class="bouton" id="h-ok">Ajouter</button><button class="bouton secondaire" onclick="ouvrirEtape('${esc(num)}')">Annuler</button></div>`);
  $('#h-ok').onclick = () => {
    const option = { 'Étape': num };
    document.querySelectorAll('[data-champ]').forEach(i => { if (i.value.trim()) option[i.dataset.champ] = i.value.trim(); });
    if (!option[TYPES[type].nom]) return;
    if (type === 'transports') { const e = etapes().find(x => x.num === num); if (e) option['Trajet'] = '→ ' + e.lieu; }
    modifier({ action: 'ajoutOption', onglet: type, option });
    ouvrirEtape(num);
  };
}

let etapeOuverte = null;
function ouvrirEtape(num) {
  const e = etapes().find(x => x.num === num);
  if (!e) return;
  etapeOuverte = num;
  const reserve = programmeEnReserve(e);
  let h = `<div class="sur-titre">Étape ${esc(e.num)} · ${esc(joli(e.du))} → ${esc(joli(e.au))} · ${e.nuits} nuit(s)</div>
    <div class="lieu">${esc(e.lieu)}</div>
    <div class="carte">${lignesResa(e)}</div>
    <h2>Hébergements</h2>${blocOptions('hebergements', e)}
    <h2>Transports pour y aller</h2>${blocOptions('transports', e)}<h2>Infos de l'étape</h2>`;
  [['Transport', e.transport], ['Compagnies', e.compagnies], ['Scooter et activités', e.activites], ['Remarques', e.remarques]].forEach(([l, v]) => {
    if (!vide(v)) h += `<div class="bloc"><b>${l}</b>${riche(v)}</div>`;
  });
  if (reserve.length) h += `<div class="bloc"><b>Programme mis de côté (étape raccourcie)</b>${reserve.map(r => esc(r["Points d'intérêt"])).join('<br>')}</div>`;
  h += `<div class="actions"><a class="bouton" href="${esc(e.carte)}" target="_blank" rel="noopener">Ouvrir dans Maps</a>
    <button class="bouton secondaire" onclick="fermer()">Fermer</button></div>`;
  ouvrir(h);
}
function ouvrir(html) { $('#dialogue-contenu').innerHTML = html; if (!$('#dialogue').open) $('#dialogue').showModal(); }
function fermer() { etapeOuverte = null; $('#dialogue').close(); afficher(); }

/* ---------- Documents (billets, réservations) : gardés sur le téléphone seulement ---------- */
function baseDocs() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('carnet', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('docs', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
}
async function docs(action, valeur) {
  const db = await baseDocs();
  return new Promise((ok, ko) => {
    const t = db.transaction('docs', action === 'lire' ? 'readonly' : 'readwrite').objectStore('docs');
    const r = action === 'lire' ? t.getAll() : action === 'ajouter' ? t.put(valeur) : t.delete(valeur);
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
}
let DOCS = [];
async function chargerDocs() { try { DOCS = (await docs('lire')).sort((a, b) => (a.date + a.titre).localeCompare(b.date + b.titre)); } catch (e) { DOCS = []; } }
function lienDoc(d) { return `<button class="bouton secondaire" style="margin:4px 6px 0 0" onclick="ouvrirDoc('${d.id}')">📄 ${esc(d.titre)}</button>`; }
function remplirDocs(c) {
  c.querySelectorAll('[data-docs]').forEach(el => {
    const liste = DOCS.filter(d => d.date === el.dataset.docs);
    el.innerHTML = liste.length ? '<b>Documents</b>' + liste.map(lienDoc).join('') : '';
  });
}
function ouvrirDoc(id) {
  const d = DOCS.find(x => x.id === id); if (!d) return;
  const url = URL.createObjectURL(d.blob);
  const image = d.type.startsWith('image/');
  ouvrir(`<div class="sur-titre">${esc(joli(d.date))}</div><div class="lieu" style="font-size:1.1rem">${esc(d.titre)}</div>
    ${image ? `<img src="${url}" alt="" style="width:100%;border-radius:8px;background:#fff">` : ''}
    <div class="actions">${image ? '' : `<a class="bouton" href="${url}" target="_blank" rel="noopener">Ouvrir le PDF</a>`}
    <a class="bouton secondaire" href="${url}" download="${esc(d.nom)}">Enregistrer sur le téléphone</a>
    <button class="bouton secondaire" onclick="fermer()">Fermer</button></div>`);
}
function ajouterDoc(date) {
  ouvrir(`<div class="lieu" style="font-size:1.1rem">Ajouter un document</div>
    <label>Fichier (PDF, photo, capture d'écran)</label><input id="d-fichier" type="file" accept="application/pdf,image/*">
    <label>Titre</label><input id="d-titre" placeholder="Bus Bayonne → Madrid">
    <label>Jour du voyage</label><input id="d-date" type="date" value="${esc(date || aujourdhui())}">
    <div class="actions"><button class="bouton" id="d-ok">Ajouter</button><button class="bouton secondaire" onclick="fermer()">Annuler</button></div>`);
  $('#d-fichier').onchange = e => { const f = e.target.files[0]; if (f && !$('#d-titre').value) $('#d-titre').value = f.name.replace(/\.[^.]+$/, ''); };
  $('#d-ok').onclick = async () => {
    const f = $('#d-fichier').files[0]; const date = $('#d-date').value;
    if (!f || !date) return;
    await docs('ajouter', { id: Date.now().toString(36), date, titre: $('#d-titre').value.trim() || f.name, nom: f.name, type: f.type || 'application/pdf', blob: f, ajoute: new Date().toISOString() });
    await chargerDocs(); fermer();
  };
}
async function supprimerDoc(id) {
  const d = DOCS.find(x => x.id === id);
  if (!d || !confirm(`Supprimer « ${d.titre} » du téléphone ?`)) return;
  await docs('supprimer', id); await chargerDocs(); afficher();
}
function pageDocuments(c) {
  let h = retour + `<div class="carte petit">Billets, réservations, captures de QR codes. Ils restent sur ce téléphone seulement (pas dans le classeur ni en ligne) : garde aussi les originaux.</div>
    <div class="actions" style="margin-bottom:12px"><button class="bouton" onclick="ajouterDoc()">+ Ajouter un document</button></div>`;
  if (!DOCS.length) h += '<div class="vide">Aucun document.</div>';
  DOCS.forEach(d => {
    h += `<div class="carte"><div class="sur-titre">${esc(joli(d.date))}</div>
      <div class="ligne-resa"><div>${lienDoc(d)}</div><button class="bascule" aria-label="Supprimer" onclick="supprimerDoc('${d.id}')">🗑</button></div></div>`;
  });
  c.innerHTML = h;
}

// Ajoute ou retire une nuit à une étape, en compensant sur une étape suivante (le vol retour ne bouge pas).
function changerNuits(num, delta) {
  const E = etapes();
  const k = E.findIndex(e => e.num === num);
  const minNuits = i => i === E.length - 1 ? 1 + Number(R.joursSecurite) : 1;
  if (delta < 0 && E[k].nuits - 1 < minNuits(k)) {
    return ouvrir(`<p>Impossible : cette étape doit garder au moins ${minNuits(k)} nuit(s).</p><button class="bouton" onclick="fermer()">OK</button>`);
  }
  const candidats = E.map((e, i) => ({ e, i })).filter(({ e, i }) => i > k && (delta > 0 ? e.nuits - 1 >= minNuits(i) : true));
  if (!candidats.length) {
    return ouvrir(`<p>Aucune étape suivante ne peut ${delta > 0 ? 'perdre' : 'gagner'} une nuit.</p><button class="bouton" onclick="fermer()">OK</button>`);
  }
  let h = `<div class="lieu" style="font-size:1.1rem">${esc(E[k].lieu)} : ${E[k].nuits} → ${E[k].nuits + delta} nuit(s)</div>
    <p>${delta > 0 ? 'Quelle étape raccourcir' : 'Quelle étape rallonger'} pour garder le vol retour ?</p>`;
  candidats.forEach(({ e, i }) => {
    h += `<button class="bouton secondaire" style="width:100%;margin-bottom:8px;justify-content:space-between" onclick="appliquerNuits(${k},${i},${delta})">
      <span>${esc(e.lieu)}</span><span>${e.nuits} → ${e.nuits - delta}</span></button>`;
  });
  h += `<button class="bouton" onclick="fermer()">Annuler</button>`;
  ouvrir(h);
}
function appliquerNuits(k, j, delta) {
  const E = etapes();
  const changements = [];
  for (let i = k; i < j; i++) changements.push({ ligne: E[i].ligne, au: plusJours(E[i].au, delta) });
  // Étapes k à j : leurs dates bougent. Si l'hébergement était déjà réservé, il faut vérifier la réservation.
  for (let i = k; i <= j; i++) if (E[i].hebergementOk) ALERTES[E[i].num] = true;
  ecrire(CLES.alertes, ALERTES);
  $('#dialogue').close();
  modifier({ action: 'dates', changements });
}

/* ---------- Lexique ---------- */
function pageLexique(c) {
  const L = D.donnees.lexiques || {};
  const langues = Object.keys(L).filter(k => L[k].length);
  if (!langues.length) { c.innerHTML = '<div class="vide">Aucun lexique dans le classeur.</div>'; return; }
  if (!lexiqueLangue || !L[lexiqueLangue]) lexiqueLangue = langues[0];
  const lignes = L[lexiqueLangue];
  const entetes = Object.keys(lignes[0]).filter(h => h !== '_ligne');
  const colLocale = entetes[3], colPron = entetes[4];
  const cats = ['Tout'].concat([...new Set(lignes.map(l => l['Catégorie']))]);
  if (!cats.includes(lexiqueCat)) lexiqueCat = 'Tout';
  let h = `<div class="choix">${langues.map(l => `<button class="${l === lexiqueLangue ? 'actif' : ''}" onclick="lexiqueLangue='${l}';afficher()">${esc(l[0].toUpperCase() + l.slice(1))}</button>`).join('')}</div>
    <div class="choix">${cats.map(k => `<button class="${k === lexiqueCat ? 'actif' : ''}" data-cat="${esc(k)}">${esc(k)}</button>`).join('')}</div>
    <div class="petit" style="margin:0 4px 8px">Touchez une phrase pour l'afficher en grand. Traductions à faire confirmer sur place.</div>`;
  lignes.filter(l => lexiqueCat === 'Tout' || l['Catégorie'] === lexiqueCat).forEach(l => {
    h += `<div class="carte lexique-carte" data-ligne="${l._ligne}">
      <div><b>${esc(l['Français'])}</b></div><div class="local">${esc(l[colLocale])}</div>
      <div class="pron">${esc(l[colPron])}</div><div class="autres">${esc(l['Anglais'])}</div></div>`;
  });
  c.innerHTML = h;
  c.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { lexiqueCat = b.dataset.cat; afficher(); });
  c.querySelectorAll('.lexique-carte').forEach(el => el.onclick = () => {
    const l = lignes.find(x => String(x._ligne) === el.dataset.ligne);
    ouvrir(`<div class="grand-texte">${esc(l[colLocale])}</div><div style="text-align:center" class="pron">${esc(l[colPron])}</div>
      <p style="text-align:center">${esc(l['Anglais'])}<br><span class="petit">${esc(l['Français'])}</span></p>
      <button class="bouton" style="width:100%" onclick="fermer()">Fermer</button>`);
  });
}

/* ---------- Argent ---------- */
const DEVISES = [['EUR', '€', 2], ['USD', '$', 2], ['VND', '₫', 0], ['KHR', '៛', 0]];
let TAUX = lire(CLES.taux, null);     // { date, source, eur: { USD, VND, KHR } }
let montant = { v: '', d: 'EUR' };
function tauxDuClasseur() {
  const t = (D && D.donnees.taux) || [];
  for (const l of t) if (/₫ pour 1 €/.test(l[0] || '')) { const n = Number(String(l[1]).replace(/[^\d]/g, '')); if (n) return n; }
  return null;
}
async function majTaux() {
  if (!navigator.onLine) return;
  if (TAUX && TAUX.source === 'en ligne' && Date.now() - new Date(TAUX.date) < 12 * 3600000) return;
  try {
    const j = await (await fetch('https://open.er-api.com/v6/latest/EUR')).json();
    if (j.result === 'success') {
      TAUX = { date: new Date().toISOString(), source: 'en ligne', eur: { USD: j.rates.USD, VND: j.rates.VND, KHR: j.rates.KHR } };
      ecrire(CLES.taux, TAUX);
      if (page === 'argent') afficher();
    }
  } catch (e) { /* hors ligne : on garde les derniers taux */ }
}
function tauxEffectifs() {
  const t = { EUR: 1 };
  const base = (TAUX && TAUX.eur) || {};
  ['USD', 'VND', 'KHR'].forEach(k => { t[k] = Number(R.tauxManuels[k]) || base[k] || null; });
  if (!t.VND) t.VND = tauxDuClasseur();
  return t;
}
function pageArgent(c) {
  const t = tauxEffectifs();
  const manque = DEVISES.filter(([k]) => !t[k]).map(([k]) => k);
  let h = `<div class="carte"><label>Montant</label>
    <input id="montant" inputmode="decimal" placeholder="0" value="${esc(montant.v)}">
    <div class="choix">${DEVISES.map(([k, s]) => `<button data-dev="${k}" class="${montant.d === k ? 'actif' : ''}">${k} ${s}</button>`).join('')}</div>
    <div id="resultats"></div></div>
    <div class="carte petit">Taux : ${TAUX ? `${TAUX.source}, ${esc(new Date(TAUX.date).toLocaleString('fr-FR'))}` : 'pas encore chargés'}${manque.length ? ` · manquant : ${manque.join(', ')} (Réglages)` : ''}.
    Les taux manuels des Réglages passent avant.</div>`;
  const vnd = [10000, 20000, 50000, 100000, 200000, 500000];
  h += `<h2>Billets vietnamiens</h2><div class="carte">${vnd.map(v => ligneConv(v, 'VND', 'EUR', t)).join('')}</div>`;
  const khr = [1000, 5000, 10000, 20000, 50000];
  h += `<h2>Billets cambodgiens</h2><div class="carte">${khr.map(v => ligneConv(v, 'KHR', 'EUR', t)).join('')}</div>`;
  c.innerHTML = h;
  const maj = () => {
    const v = Number(String(montant.v).replace(/\s/g, '').replace(',', '.'));
    $('#resultats').innerHTML = v ? DEVISES.filter(([k]) => k !== montant.d).map(([k]) => ligneConv(v, montant.d, k, t)).join('') : '';
  };
  $('#montant').oninput = e => { montant.v = e.target.value; maj(); };
  c.querySelectorAll('[data-dev]').forEach(b => b.onclick = () => { montant.d = b.dataset.dev; afficher(); });
  maj();
}
function fmt(v, dev) {
  const d = DEVISES.find(x => x[0] === dev);
  return v.toLocaleString('fr-FR', { maximumFractionDigits: d[2], minimumFractionDigits: d[2] }) + ' ' + d[1];
}
function ligneConv(v, de, vers, t) {
  if (!t[de] || !t[vers]) return `<div class="conversion"><span>${fmt(v, de)}</span><b>taux ${!t[de] ? de : vers} manquant</b></div>`;
  return `<div class="conversion"><span>${fmt(v, de)}</span><b>${fmt(v / t[de] * t[vers], vers)}</b></div>`;
}

/* ---------- Plus ---------- */
let sousPage = null;
function pagePlus(c) {
  if (sousPage) return ({ checklist: pageChecklist, vols: pageVols, formalites: pageFormalites, applis: pageApplis, reglages: pageReglages, documents: pageDocuments }[sousPage])(c);
  const n = D ? D.donnees.checklist.filter(x => x['Possédé'] !== true).length : 0;
  const entrees = [['documents', 'Documents et billets', `${DOCS.length} document(s) sur ce téléphone`], ['checklist', 'Checklist bagages', D ? `${n} élément(s) pas encore cochés` : ''], ['vols', 'Vols et escale', ''],
    ['formalites', 'Formalités, visas, santé', ''], ['applis', 'Applis utiles et loueurs', ''], ['reglages', 'Réglages et synchronisation', '']];
  c.innerHTML = entrees.map(([k, l, d]) => `<div class="carte" style="cursor:pointer" onclick="sousPage='${k}';afficher()"><b>${l}</b>${d ? `<div class="petit">${d}</div>` : ''}</div>`).join('');
}
const retour = '<button class="bouton secondaire" onclick="sousPage=null;afficher()">← Retour</button>';
let filtreChecklist = 'Tout';
function pageChecklist(c) {
  const L = D.donnees.checklist;
  const filtres = ['Tout', 'À acheter', 'Indispensable', 'Pas encore possédé'];
  let h = retour + `<div class="choix">${filtres.map(f => `<button class="${f === filtreChecklist ? 'actif' : ''}" data-f="${f}">${f}</button>`).join('')}</div>`;
  const garde = l => filtreChecklist === 'Tout' || (filtreChecklist === 'À acheter' && l['À acheter'] === true) ||
    (filtreChecklist === 'Indispensable' && l['Indispensable'] === true) || (filtreChecklist === 'Pas encore possédé' && l['Possédé'] !== true);
  let cat = null;
  L.filter(garde).forEach(l => {
    if (l['Catégorie'] !== cat) { if (cat !== null) h += '</div>'; cat = l['Catégorie']; h += `<h2>${esc(cat)}</h2><div class="carte">`; }
    h += `<div class="ligne-resa"><div>${esc(l['Élément'])}
      <div class="petit">${l['Indispensable'] === true ? 'Indispensable' : ''}${l['À acheter'] === true ? ' · À acheter' : ''}</div></div>
      <button class="bascule ${l['Possédé'] === true ? 'oui' : ''}" onclick="modifier({action:'case',onglet:'checklist',ligne:${l._ligne},colonne:'Possédé',valeur:${l['Possédé'] !== true}})">${l['Possédé'] === true ? '✓' : ''}</button></div>`;
  });
  if (cat !== null) h += '</div>'; else h += '<div class="vide">Rien dans ce filtre.</div>';
  c.innerHTML = h;
  c.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { filtreChecklist = b.dataset.f; afficher(); });
}
function tableBrute(t) {
  const lignes = (t || []).filter(l => l.some(x => x !== ''));
  return '<table>' + lignes.map(l => '<tr>' + l.filter((x, i) => i < 4).map(x => `<td>${riche(x)}</td>`).join('') + '</tr>').join('') + '</table>';
}
function pageVols(c) { c.innerHTML = retour + `<h2>Vols</h2><div class="carte">${tableBrute(D.donnees.vols)}</div><h2>Escale</h2><div class="carte">${tableBrute(D.donnees.escale)}</div>`; }
function pageFormalites(c) { c.innerHTML = retour + `<div class="carte">${tableBrute(D.donnees.formalites)}</div>`; }
function pageApplis(c) { c.innerHTML = retour + `<div class="carte">${tableBrute(D.donnees.applis)}</div>`; }
function pageReglages(c) {
  c.innerHTML = retour + `<div class="carte">
    <label>Adresse du script (se termine par /exec)</label><input id="r-url" value="${esc(R.url)}" placeholder="https://script.google.com/macros/s/…/exec">
    <label>Clé secrète</label><input id="r-cle" value="${esc(R.cle)}">
    <label>Jours de sécurité avant le vol retour</label><input id="r-secu" type="number" min="0" max="5" value="${esc(R.joursSecurite)}">
    <label>Taux manuels pour 1 € (laisser vide pour les taux en ligne)</label>
    ${['USD', 'VND', 'KHR'].map(k => `<input id="r-t-${k}" inputmode="decimal" placeholder="${k}" value="${esc(R.tauxManuels[k] || '')}" style="margin-bottom:6px">`).join('')}
    <label>Date simulée, pour tester (laisser vide en voyage)</label><input id="r-date" type="date" value="${esc(R.dateSimulee)}">
    <div class="actions"><button class="bouton" id="r-ok">Enregistrer et synchroniser</button></div></div>
    <div class="carte petit">Dernière lecture du classeur : ${D ? esc(new Date(D.lu).toLocaleString('fr-FR')) : 'jamais'}<br>
    Modifications en attente : ${ATTENTE.length}</div>`;
  $('#r-ok').onclick = () => {
    R.url = $('#r-url').value.trim(); R.cle = $('#r-cle').value.trim();
    R.joursSecurite = Math.max(0, Number($('#r-secu').value) || 0); R.dateSimulee = $('#r-date').value;
    ['USD', 'VND', 'KHR'].forEach(k => { const v = $('#r-t-' + k).value.replace(/\s/g, '').replace(',', '.'); if (v) R.tauxManuels[k] = Number(v); else delete R.tauxManuels[k]; });
    ecrire(CLES.reglages, R);
    synchroniser(true); etatBandeau(); afficher();
  };
}

/* ---------- Démarrage ---------- */
document.querySelectorAll('#onglets button').forEach(b => b.onclick = () => { sousPage = null; allerA(b.dataset.page); });
$('#btn-synchro').onclick = () => synchroniser(true);
$('#dialogue').addEventListener('close', () => { etapeOuverte = null; afficher(); });
window.addEventListener('online', () => synchroniser());
document.addEventListener('visibilitychange', () => { if (!document.hidden) synchroniser(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
etatBandeau(); afficher(); synchroniser(); majTaux();
chargerDocs().then(afficher);
