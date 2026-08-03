import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.dirname(__filename);
const RUNTIME_ROOT = process.env.SUIVI_AO_DATA_DIR ? path.resolve(process.env.SUIVI_AO_DATA_DIR) : ROOT;
const DATA_DIR = path.join(RUNTIME_ROOT, 'data');
const EXPORT_DIR = path.join(RUNTIME_ROOT, 'exports');
const BACKUP_DIR = path.join(RUNTIME_ROOT, 'backups');
const STORE_FILE = path.join(DATA_DIR, 'app-data.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const PORT = Number(process.env.PORT || 4177);
const RELANCE_DAYS = 30;

const STATUS_DIRS = {
  'En attente': '3 Offre en attente de décision',
  'Gagné': '4 Offre gagnée à sauvegarder',
  'Perdu': '5 Offre perdue'
};
const ARCHIVE_NAMES = new Set(['archive', 'archives', '_archive', '_archives']);
const YEAR_RE = /^(19|20)\d{2}$/;
const AO_RE = /^(19|20)\d{2}[_-](0[1-9]|1[0-2])[_-]([0-2]\d|3[01])(?:[_-]|$)/;

for (const dir of [DATA_DIR, EXPORT_DIR, BACKUP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const nowIso = () => new Date().toISOString();
const todayIso = () => new Date().toISOString().slice(0, 10);
const normalize = (value) => String(value ?? '').trim();
const nextId = (rows) => rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;

function defaultConfig() {
  return {
    root: '',
    minutes: 5,
    includeArchivesStats: true,
    lastScan: null
  };
}

function emptyStore() {
  return { version: 2, ao: [], relances: [], anomalies: [], statuts: [] };
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await fsp.rename(tmp, file);
}

async function loadStore() {
  const current = await readJson(STORE_FILE, null);
  if (current) {
    current.ao ||= [];
    current.relances ||= [];
    current.anomalies ||= [];
    current.statuts ||= [];
    const demoIds = new Set(current.ao.filter((row) => row.source === 'Démonstration').map((row) => row.id));
    if (demoIds.size) {
      current.ao = current.ao.filter((row) => !demoIds.has(row.id));
      current.relances = current.relances.filter((row) => !demoIds.has(row.ao_id));
      current.statuts = current.statuts.filter((row) => !demoIds.has(row.ao_id));
      current.version = 2;
      await writeJsonAtomic(STORE_FILE, current);
    }
    return current;
  }
  const initial = emptyStore();
  await writeJsonAtomic(STORE_FILE, initial);
  return initial;
}

async function loadConfig() {
  const current = await readJson(CONFIG_FILE, null);
  if (current) return { ...defaultConfig(), ...current };
  const initial = defaultConfig();
  await writeJsonAtomic(CONFIG_FILE, initial);
  return initial;
}

async function backupStore(reason = 'auto') {
  if (!fs.existsSync(STORE_FILE)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(BACKUP_DIR, `suivi-ao-${stamp}-${reason}.json`);
  await fsp.copyFile(STORE_FILE, target);
  const files = (await fsp.readdir(BACKUP_DIR))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse();
  await Promise.all(files.slice(25).map((name) => fsp.unlink(path.join(BACKUP_DIR, name)).catch(() => {})));
  return target;
}

function extractFolderData(name) {
  const cleaned = normalize(name);
  const result = { date_remise: '', charge: '', numero_affaire: '' };
  const match = cleaned.match(/^(?<y>19\d{2}|20\d{2})[_-](?<m>0[1-9]|1[0-2])[_-](?<d>0[1-9]|[12]\d|3[01])[_-](?<charge>[^_ -]{1,8})(?:[_-]|$)/);
  if (match?.groups) {
    const iso = `${match.groups.y}-${match.groups.m}-${match.groups.d}`;
    if (!Number.isNaN(new Date(`${iso}T00:00:00`).getTime())) result.date_remise = iso;
    result.charge = match.groups.charge.toUpperCase();
  }
  const numbers = [...cleaned.matchAll(/(?<!\d)(\d{2}[-_]\d{4,6})(?!\d)/g)];
  if (numbers.length) result.numero_affaire = numbers.at(-1)[1].replace('_', '-');
  return result;
}

async function safeDirectories(dir, anomalies, type = 'Dossier inaccessible') {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name));
  } catch (error) {
    anomalies.push({ chemin: dir, nom: path.basename(dir), type, raison: error.message });
    return [];
  }
}

async function scanDisk(root) {
  if (!root) throw new Error('Aucun dossier racine configuré.');
  const stat = await fsp.stat(root).catch(() => null);
  if (!stat?.isDirectory()) throw new Error(`Dossier inaccessible : ${root}`);

  const found = [];
  const anomalies = [];
  const seen = new Map();

  function addAo(folder, statut, year, archived = false) {
    let effectiveStatus = statut;
    if (archived && effectiveStatus === 'En attente') effectiveStatus = 'Perdu';
    const name = path.basename(folder);
    const key = name.toLocaleLowerCase('fr');
    const existing = seen.get(key);
    if (existing) {
      if (existing.archive && !archived) {
        const index = found.indexOf(existing);
        if (index >= 0) found.splice(index, 1);
        seen.delete(key);
      } else {
        anomalies.push({ chemin: folder, nom: name, type: 'Doublon', raison: `Même nom déjà détecté : ${existing.chemin}` });
        return;
      }
    }
    const row = {
      nom: name,
      annee: year,
      chemin: folder,
      statut: effectiveStatus,
      archive: archived ? 1 : 0,
      ...extractFolderData(name)
    };
    found.push(row);
    seen.set(key, row);
  }

  async function scanArchive(container, statut, depth = 0) {
    if (depth > 6) return;
    const children = await safeDirectories(container, anomalies, 'Archive inaccessible');
    for (const child of children) {
      const name = path.basename(child).trim();
      const low = name.toLocaleLowerCase('fr');
      if (low.startsWith('.') || ['temp', 'tmp'].includes(low)) continue;
      if (AO_RE.test(name)) {
        addAo(child, statut, name.slice(0, 4), true);
        continue;
      }
      if (YEAR_RE.test(name)) {
        const annual = await safeDirectories(child, anomalies, 'Archive annuelle inaccessible');
        for (const ao of annual) addAo(ao, statut, name, true);
        continue;
      }
      await scanArchive(child, statut, depth + 1);
    }
  }

  for (const [statut, folderName] of Object.entries(STATUS_DIRS)) {
    const statusPath = path.join(root, folderName);
    const exists = await fsp.stat(statusPath).catch(() => null);
    if (!exists?.isDirectory()) {
      anomalies.push({ chemin: statusPath, nom: folderName, type: 'Dossier statut absent', raison: 'Le dossier attendu est introuvable' });
      continue;
    }
    const items = await safeDirectories(statusPath, anomalies);
    for (const item of items) {
      const name = path.basename(item).trim();
      const low = name.toLocaleLowerCase('fr');
      if (ARCHIVE_NAMES.has(low)) {
        await scanArchive(item, statut);
        continue;
      }
      if (low.startsWith('_')) {
        anomalies.push({ chemin: item, nom: name, type: 'Ignoré', raison: 'Dossier technique' });
        continue;
      }
      if (YEAR_RE.test(name)) {
        const annual = await safeDirectories(item, anomalies);
        for (const ao of annual) {
          const aoName = path.basename(ao).trim();
          const aoLow = aoName.toLocaleLowerCase('fr');
          if (ARCHIVE_NAMES.has(aoLow)) {
            await scanArchive(ao, statut);
            continue;
          }
          if (aoLow.startsWith('_')) continue;
          addAo(ao, statut, name, false);
        }
      } else if (AO_RE.test(name)) {
        addAo(item, statut, name.slice(0, 4), false);
      } else {
        anomalies.push({ chemin: item, nom: name, type: 'Non reconnu', raison: 'Ni année, ni archive, ni AO commençant par AAAA_MM_JJ' });
      }
    }
  }

  return { found, anomalies };
}

async function syncStore(found, anomalies) {
  const store = await loadStore();
  const now = nowIso();
  for (const row of store.ao) {
    if (row.source !== 'Manuel' && row.actif === 1) {
      row.actif = 0;
      row.missing_since ||= now;
    }
  }

  for (const item of found) {
    const existing = store.ao.find((row) => row.nom === item.nom);
    if (existing) {
      if (existing.statut !== item.statut) {
        store.statuts.push({
          id: nextId(store.statuts),
          ao_id: existing.id,
          ancien: existing.statut,
          nouveau: item.statut,
          date_changement: now,
          ancien_chemin: existing.chemin || '',
          nouveau_chemin: item.chemin || ''
        });
      }
      existing.annee = item.annee;
      existing.chemin = item.chemin;
      existing.statut = item.statut;
      existing.derniere_detection = now;
      existing.source = 'Réseau';
      existing.actif = 1;
      existing.missing_since = null;
      existing.archive = item.archive;
      existing.charge ||= item.charge;
      existing.date_remise ||= item.date_remise;
      existing.numero_affaire ||= item.numero_affaire;
    } else {
      store.ao.push({
        id: nextId(store.ao),
        nom: item.nom,
        annee: item.annee,
        chemin: item.chemin,
        statut: item.statut,
        premiere_detection: now,
        derniere_detection: now,
        derniere_relance: null,
        chiffrage: 0,
        client: '',
        departement: '',
        charge: item.charge || '',
        be: '',
        commentaire: '',
        actif: 1,
        parc: '',
        type_consultation: 'Appel d’offres',
        source: 'Réseau',
        date_remise: item.date_remise || '',
        numero_affaire: item.numero_affaire || '',
        archive: item.archive,
        missing_since: null
      });
    }
  }

  store.anomalies = anomalies.map((item, index) => ({ id: index + 1, date_scan: now, ...item }));
  await backupStore('scan');
  await writeJsonAtomic(STORE_FILE, store);
  return store;
}

function enrichRows(store) {
  const today = new Date(`${todayIso()}T00:00:00`);
  return store.ao.map((row) => {
    const relances = store.relances.filter((item) => item.ao_id === row.id).sort((a, b) => b.date_relance.localeCompare(a.date_relance));
    const last = row.derniere_relance || relances[0]?.date_relance || null;
    let prochaine_relance = null;
    let etat_relance = '—';
    if (row.statut === 'En attente' && row.actif) {
      if (!last) {
        etat_relance = 'À programmer';
      } else {
        const next = new Date(`${last.slice(0, 10)}T00:00:00`);
        next.setDate(next.getDate() + RELANCE_DAYS);
        prochaine_relance = next.toISOString().slice(0, 10);
        const diff = Math.ceil((next - today) / 86400000);
        if (diff < 0) etat_relance = 'À relancer';
        else if (diff <= 7) etat_relance = 'Bientôt';
        else etat_relance = 'À jour';
      }
    }
    if (!row.actif && row.missing_since) etat_relance = 'Dossier absent';
    return { ...row, nb_relances: relances.length, derniere_relance: last, prochaine_relance, etat_relance };
  });
}

function dashboardPayload(store, config) {
  const rows = enrichRows(store);
  const calculationRows = rows.filter((row) => row.actif && (config.includeArchivesStats || !row.archive));
  const metrics = {
    attente: calculationRows.filter((row) => row.statut === 'En attente').length,
    relancer: calculationRows.filter((row) => row.etat_relance === 'À relancer' || row.etat_relance === 'À programmer').length,
    gagne: calculationRows.filter((row) => row.statut === 'Gagné').length,
    perdu: calculationRows.filter((row) => row.statut === 'Perdu').length,
    caGagne: calculationRows.filter((row) => row.statut === 'Gagné').reduce((sum, row) => sum + Number(row.chiffrage || 0), 0),
    total: calculationRows.length
  };
  return {
    rows,
    metrics,
    anomalies: store.anomalies,
    statusHistory: store.statuts
      .map((item) => ({ ...item, nom: store.ao.find((row) => row.id === item.ao_id)?.nom || 'AO supprimé' }))
      .sort((a, b) => b.date_changement.localeCompare(a.date_changement)),
    config,
    relanceDays: RELANCE_DAYS
  };
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[;"\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function nativeSelectFolder() {
  if (process.platform === 'linux') {
    return new Promise((resolve, reject) => {
      execFile('zenity', ['--file-selection', '--directory', '--title=Choisir le dossier racine des appels d’offres'], (error, stdout) => {
        if (error) return reject(new Error('Sélecteur indisponible. Saisissez le chemin manuellement ou installez zenity.'));
        resolve(stdout.trim());
      });
    });
  }
  if (process.platform === 'win32') {
    const script = `Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq 'OK'){Write-Output $d.SelectedPath}`;
    return new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-Command', script], (error, stdout) => {
        if (error) return reject(new Error('Sélecteur de dossier indisponible.'));
        resolve(stdout.trim());
      });
    });
  }
  if (process.platform === 'darwin') {
    return new Promise((resolve, reject) => {
      execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choisir le dossier racine des appels d’offres")'], (error, stdout) => {
        if (error) return reject(new Error('Sélecteur de dossier indisponible.'));
        resolve(stdout.trim());
      });
    });
  }
  throw new Error('Sélecteur de dossier non pris en charge sur ce système.');
}

function openNative(target) {
  if (!target) throw new Error('Aucun chemin disponible.');
  if (!fs.existsSync(target)) throw new Error(`Chemin introuvable : ${target}`);
  if (process.platform === 'win32') spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
  else if (process.platform === 'darwin') spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
  else spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendText(res, status, body, contentType = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    ...headers
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) throw new Error('Requête trop volumineuse.');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Corps JSON invalide.'); }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

async function serveStatic(reqPath, res) {
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(dist)) return false;
  const relative = reqPath === '/' ? 'index.html' : decodeURIComponent(reqPath).replace(/^\/+/, '');
  const target = path.resolve(dist, relative);
  if (!target.startsWith(path.resolve(dist) + path.sep) && target !== path.resolve(dist, 'index.html')) return false;
  let file = target;
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) file = path.join(dist, 'index.html');
  const body = await fsp.readFile(file);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(file)] || 'application/octet-stream',
    'Content-Length': body.length
  });
  res.end(body);
  return true;
}

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true, version: '1.0.0' });
  }

  if (pathname === '/api/dashboard' && method === 'GET') {
    const [store, config] = await Promise.all([loadStore(), loadConfig()]);
    return sendJson(res, 200, dashboardPayload(store, config));
  }

  const aoMatch = pathname.match(/^\/api\/ao\/(\d+)$/);
  const relanceMatch = pathname.match(/^\/api\/ao\/(\d+)\/relances$/);

  if (aoMatch && method === 'GET') {
    const store = await loadStore();
    const id = Number(aoMatch[1]);
    const row = enrichRows(store).find((item) => item.id === id);
    if (!row) return sendJson(res, 404, { error: 'Appel d’offres introuvable.' });
    const relances = store.relances.filter((item) => item.ao_id === id).sort((a, b) => b.date_relance.localeCompare(a.date_relance));
    return sendJson(res, 200, { row, relances });
  }

  if (pathname === '/api/ao' && method === 'POST') {
    const payload = await readBody(req);
    if (!normalize(payload.nom)) return sendJson(res, 400, { error: 'Le nom de l’appel d’offres est obligatoire.' });
    const store = await loadStore();
    if (store.ao.some((row) => row.nom === normalize(payload.nom))) return sendJson(res, 409, { error: 'Un appel d’offres porte déjà ce nom.' });
    const extracted = extractFolderData(payload.nom);
    const now = nowIso();
    const row = {
      id: nextId(store.ao), nom: normalize(payload.nom),
      annee: normalize(payload.annee) || extracted.date_remise.slice(0, 4) || String(new Date().getFullYear()),
      chemin: normalize(payload.chemin),
      statut: ['En attente', 'Gagné', 'Perdu'].includes(payload.statut) ? payload.statut : 'En attente',
      premiere_detection: now, derniere_detection: now, derniere_relance: payload.derniere_relance || null,
      chiffrage: Number(payload.chiffrage || 0), client: normalize(payload.client), departement: normalize(payload.departement),
      charge: normalize(payload.charge) || extracted.charge, be: normalize(payload.be), commentaire: normalize(payload.commentaire),
      actif: 1, parc: normalize(payload.parc), type_consultation: normalize(payload.type_consultation) || 'Appel d’offres',
      source: 'Manuel', date_remise: normalize(payload.date_remise) || extracted.date_remise,
      numero_affaire: normalize(payload.numero_affaire) || extracted.numero_affaire, archive: 0, missing_since: null
    };
    await backupStore('avant-ajout');
    store.ao.push(row);
    await writeJsonAtomic(STORE_FILE, store);
    return sendJson(res, 201, row);
  }

  if (aoMatch && method === 'PUT') {
    const payload = await readBody(req);
    const store = await loadStore();
    const id = Number(aoMatch[1]);
    const row = store.ao.find((item) => item.id === id);
    if (!row) return sendJson(res, 404, { error: 'Appel d’offres introuvable.' });
    const oldStatus = row.statut;
    const oldPath = row.chemin || '';
    const editable = ['nom', 'annee', 'chemin', 'statut', 'chiffrage', 'client', 'departement', 'charge', 'be', 'commentaire', 'parc', 'type_consultation', 'date_remise', 'numero_affaire'];
    for (const key of editable) {
      if (!(key in payload)) continue;
      row[key] = key === 'chiffrage' ? Number(payload[key] || 0) : normalize(payload[key]);
    }
    if (oldStatus !== row.statut) {
      store.statuts.push({ id: nextId(store.statuts), ao_id: id, ancien: oldStatus, nouveau: row.statut, date_changement: nowIso(), ancien_chemin: oldPath, nouveau_chemin: row.chemin || '' });
    }
    await backupStore('avant-modification');
    await writeJsonAtomic(STORE_FILE, store);
    return sendJson(res, 200, row);
  }

  if (aoMatch && method === 'DELETE') {
    const store = await loadStore();
    const id = Number(aoMatch[1]);
    const row = store.ao.find((item) => item.id === id);
    if (!row) return sendJson(res, 404, { error: 'Appel d’offres introuvable.' });
    if (row.source !== 'Manuel') return sendJson(res, 400, { error: 'Seules les lignes ajoutées manuellement peuvent être supprimées.' });
    await backupStore('avant-suppression');
    store.ao = store.ao.filter((item) => item.id !== id);
    store.relances = store.relances.filter((item) => item.ao_id !== id);
    await writeJsonAtomic(STORE_FILE, store);
    res.writeHead(204); return res.end();
  }

  if (relanceMatch && method === 'POST') {
    const payload = await readBody(req);
    const store = await loadStore();
    const id = Number(relanceMatch[1]);
    const row = store.ao.find((item) => item.id === id);
    if (!row) return sendJson(res, 404, { error: 'Appel d’offres introuvable.' });
    if (row.statut !== 'En attente') return sendJson(res, 400, { error: 'Une relance ne peut être enregistrée que pour une offre en attente.' });
    if (!row.actif && row.missing_since) return sendJson(res, 400, { error: 'Le dossier est absent du dernier scan.' });
    const dateRelance = normalize(payload.date_relance) || todayIso();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRelance)) return sendJson(res, 400, { error: 'Date de relance invalide.' });
    const relance = { id: nextId(store.relances), ao_id: id, date_relance: dateRelance, commentaire: normalize(payload.commentaire), date_saisie: nowIso() };
    await backupStore('avant-relance');
    store.relances.push(relance);
    row.derniere_relance = dateRelance;
    await writeJsonAtomic(STORE_FILE, store);
    return sendJson(res, 201, relance);
  }

  if (pathname === '/api/scan' && method === 'POST') {
    const config = await loadConfig();
    const { found, anomalies } = await scanDisk(config.root);
    const store = await syncStore(found, anomalies);
    config.lastScan = nowIso();
    await writeJsonAtomic(CONFIG_FILE, config);
    return sendJson(res, 200, { message: `${found.length} appel${found.length > 1 ? 's' : ''} d’offres détecté${found.length > 1 ? 's' : ''}.`, ...dashboardPayload(store, config) });
  }

  if (pathname === '/api/config' && method === 'GET') return sendJson(res, 200, await loadConfig());

  if (pathname === '/api/config' && method === 'PUT') {
    const payload = await readBody(req);
    const current = await loadConfig();
    const root = normalize(payload.root ?? current.root);
    const minutes = Math.min(120, Math.max(1, Number(payload.minutes ?? current.minutes) || 5));
    const config = { ...current, root, minutes, includeArchivesStats: payload.includeArchivesStats ?? current.includeArchivesStats };
    await writeJsonAtomic(CONFIG_FILE, config);
    return sendJson(res, 200, config);
  }

  if (pathname === '/api/system/select-folder' && method === 'POST') {
    return sendJson(res, 200, { path: await nativeSelectFolder() });
  }

  if (pathname === '/api/system/open' && method === 'POST') {
    const payload = await readBody(req);
    openNative(normalize(payload.path));
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/export.csv' && method === 'GET') {
    const store = await loadStore();
    const rows = enrichRows(store);
    const headers = ['Année', 'Nom AO', 'Statut', 'Archive', 'Type', 'Parc', 'Chiffrage', 'Client', 'Département', 'Chargé affaire', 'BE', 'Date remise', 'Numéro affaire', 'Dernière relance', 'Prochaine relance', 'État relance', 'Nombre relances', 'Source', 'Chemin', 'Commentaire'];
    const lines = [headers.join(';')];
    for (const row of rows) {
      lines.push([row.annee, row.nom, row.statut, row.archive ? 'Oui' : 'Non', row.type_consultation, row.parc, row.chiffrage, row.client, row.departement, row.charge, row.be, row.date_remise, row.numero_affaire, row.derniere_relance, row.prochaine_relance, row.etat_relance, row.nb_relances, row.source, row.chemin, row.commentaire].map(csvEscape).join(';'));
    }
    const content = `\uFEFF${lines.join('\n')}`;
    const filename = `Export_Suivi_AO_${todayIso()}.csv`;
    await fsp.writeFile(path.join(EXPORT_DIR, filename), content, 'utf8');
    return sendText(res, 200, content, 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${filename}"` });
  }

  if (pathname === '/api/backup' && method === 'POST') {
    return sendJson(res, 200, { ok: true, file: await backupStore('manuel') });
  }


  if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Route API introuvable.' });
  if (method === 'GET' && await serveStatic(pathname, res)) return;
  return sendJson(res, 404, { error: 'Ressource introuvable.' });
}

export function startServer(port = PORT) {
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      console.error(error);
      if (!res.headersSent) sendJson(res, 500, { error: error?.message || 'Erreur interne.' });
      else res.end();
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      const activePort = typeof address === 'object' && address ? address.port : port;
      resolve({ server, port: activePort });
    });
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  startServer().then(({ port }) => {
    console.log(`Suivi AO prêt sur le port ${port}`);
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
