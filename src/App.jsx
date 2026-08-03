import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from './components/Icon.jsx';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Vue d’ensemble', icon: 'dashboard' },
  { id: 'offers', label: 'Appels d’offres', icon: 'briefcase' },
  { id: 'analysis', label: 'Analyse', icon: 'chart' },
  { id: 'anomalies', label: 'Anomalies', icon: 'alert' },
  { id: 'history', label: 'Historique', icon: 'history' }
];

const EMPTY_FORM = {
  nom: '',
  annee: String(new Date().getFullYear()),
  statut: 'En attente',
  type_consultation: 'Appel d’offres',
  parc: '',
  chiffrage: 0,
  client: '',
  departement: '',
  charge: '',
  numero_affaire: '',
  date_remise: '',
  be: '',
  chemin: '',
  commentaire: ''
};

async function api(url, options = {}) {
  const response = await fetch(url, {
    headers: options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : options.headers,
    ...options
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Erreur ${response.status}`);
  }
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  return type.includes('application/json') ? response.json() : response.text();
}

function euro(value) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Number(value || 0));
}

function dateFr(value, long = false) {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('fr-FR', long ? { day: 'numeric', month: 'long', year: 'numeric' } : {}).format(date);
}

function dateTimeFr(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function StatusBadge({ status, archive = false }) {
  const slug = status === 'Gagné' ? 'won' : status === 'Perdu' ? 'lost' : 'waiting';
  return <span className={`status-badge ${slug}`}>{status}{archive ? ' · Archive' : ''}</span>;
}

function RelanceBadge({ state }) {
  const slug = state === 'À relancer' ? 'late' : state === 'À programmer' ? 'todo' : state === 'Bientôt' ? 'soon' : state === 'À jour' ? 'ok' : state === 'Dossier absent' ? 'missing' : 'neutral';
  return <span className={`relance-badge ${slug}`}>{state || '—'}</span>;
}

function EmptyState({ icon = 'briefcase', title, text, action }) {
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon name={icon} size={22} /></span>
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  );
}

function Button({ children, icon, variant = 'secondary', className = '', ...props }) {
  return (
    <button className={`button ${variant} ${className}`} {...props}>
      {icon && <Icon name={icon} size={16} />}
      <span>{children}</span>
    </button>
  );
}

function Modal({ title, subtitle, children, onClose, width = '720px' }) {
  return (
    <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal" style={{ maxWidth: width }} role="dialog" aria-modal="true">
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
        </header>
        <div className="modal-body">{children}</div>
      </section>
    </div>
  );
}

function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(onClose, 4200);
    return () => window.clearTimeout(timer);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.type || 'success'}`}>
      <span><Icon name={toast.type === 'error' ? 'alert' : 'check'} size={17} /></span>
      <p>{toast.message}</p>
      <button onClick={onClose}><Icon name="close" size={15} /></button>
    </div>
  );
}

function Field({ label, children, hint, wide = false }) {
  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function AoForm({ initial, onCancel, onSave, busy = false }) {
  const [form, setForm] = useState({ ...EMPTY_FORM, ...initial });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event) => {
    event.preventDefault();
    if (submitting || busy) return;
    try {
      setSubmitting(true);
      await onSave({ ...form, chiffrage: Number(form.chiffrage || 0) });
    } finally {
      setSubmitting(false);
    }
  };
  const isBusy = busy || submitting;
  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <Field label="Nom de l’appel d’offres" wide>
          <input value={form.nom} onChange={(e) => update('nom', e.target.value)} required autoFocus />
        </Field>
        <Field label="Année">
          <input value={form.annee} onChange={(e) => update('annee', e.target.value)} inputMode="numeric" />
        </Field>
        <Field label="Statut">
          <select value={form.statut} onChange={(e) => update('statut', e.target.value)}>
            <option>En attente</option><option>Gagné</option><option>Perdu</option>
          </select>
        </Field>
        <Field label="Type de consultation">
          <select value={form.type_consultation} onChange={(e) => update('type_consultation', e.target.value)}>
            <option>Appel d’offres</option><option>MPGP</option>
          </select>
        </Field>
        <Field label="Parc / Hors Parc">
          <select value={form.parc} onChange={(e) => update('parc', e.target.value)}>
            <option value="">Non renseigné</option><option>Parc</option><option>Hors Parc</option>
          </select>
        </Field>
        <Field label="Chiffrage (€)">
          <input type="number" min="0" step="100" value={form.chiffrage} onChange={(e) => update('chiffrage', e.target.value)} />
        </Field>
        <Field label="Client">
          <input value={form.client} onChange={(e) => update('client', e.target.value)} />
        </Field>
        <Field label="Département">
          <input value={form.departement} onChange={(e) => update('departement', e.target.value)} maxLength={5} />
        </Field>
        <Field label="Chargé d’affaires">
          <input value={form.charge} onChange={(e) => update('charge', e.target.value.toUpperCase())} />
        </Field>
        <Field label="Bureau d’études">
          <input value={form.be} onChange={(e) => update('be', e.target.value)} />
        </Field>
        <Field label="Numéro d’affaire">
          <input value={form.numero_affaire} onChange={(e) => update('numero_affaire', e.target.value)} />
        </Field>
        <Field label="Date de remise">
          <input type="date" value={form.date_remise || ''} onChange={(e) => update('date_remise', e.target.value)} />
        </Field>
        <Field label="Chemin du dossier" wide>
          <input value={form.chemin} onChange={(e) => update('chemin', e.target.value)} placeholder="Facultatif pour une ligne manuelle" />
        </Field>
        <Field label="Commentaire" wide>
          <textarea rows="4" value={form.commentaire} onChange={(e) => update('commentaire', e.target.value)} />
        </Field>
      </div>
      <footer className="modal-actions">
        <Button type="button" onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={isBusy}>{isBusy ? 'Enregistrement…' : 'Enregistrer'}</Button>
      </footer>
    </form>
  );
}

function RelanceForm({ row, relances, onCancel, onSave, busy = false }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (submitting || busy) return;
    try {
      setSubmitting(true);
      await onSave({ date_relance: date, commentaire: comment });
    } finally {
      setSubmitting(false);
    }
  };
  const isBusy = busy || submitting;
  return (
    <form onSubmit={submit}>
      <div className="relance-summary">
        <div><span>Dernière relance</span><strong>{dateFr(row.derniere_relance)}</strong></div>
        <div><span>Prochaine relance</span><strong>{dateFr(row.prochaine_relance)}</strong></div>
        <div><span>État</span><RelanceBadge state={row.etat_relance} /></div>
      </div>
      <div className="history-list compact">
        {relances.length ? relances.map((item) => (
          <div className="history-item" key={item.id}>
            <span className="history-dot" />
            <div><strong>{dateFr(item.date_relance, true)}</strong><p>{item.commentaire || 'Sans commentaire'}</p></div>
            <small>{dateTimeFr(item.date_saisie)}</small>
          </div>
        )) : <p className="subtle">Aucune relance enregistrée.</p>}
      </div>
      <div className="form-grid relance-form">
        <Field label="Date de la relance"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Commentaire"><input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Compte rendu succinct" /></Field>
      </div>
      <footer className="modal-actions">
        <Button type="button" onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" disabled={isBusy}>{isBusy ? 'Enregistrement…' : 'Enregistrer la relance'}</Button>
      </footer>
    </form>
  );
}

function MetricCard({ label, value, meta, icon, tone = 'neutral' }) {
  return (
    <article className={`metric-card tone-${tone}`}>
      <div className="metric-top"><span className="metric-icon"><Icon name={icon} size={17} /></span><span className="metric-label">{label}</span></div>
      <strong>{value}</strong>
      <p>{meta}</p>
    </article>
  );
}

function PageHeader({ eyebrow, title, subtitle, actions }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

function OfferTable({ rows, onSelect, compact = false }) {
  if (!rows.length) return <EmptyState title="Aucun appel d’offres" text="Les résultats correspondant aux filtres apparaîtront ici." />;
  return (
    <div className="table-wrap">
      <table className={`data-table ${compact ? 'compact' : ''}`}>
        <thead>
          <tr>
            <th>Appel d’offres</th><th>Statut</th><th>Client</th><th>Chiffrage</th><th>Remise</th><th>Relance</th><th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} onDoubleClick={() => onSelect(row)}>
              <td>
                <button className="offer-name" onClick={() => onSelect(row)}>
                  <strong>{row.nom}</strong>
                  <span>{row.numero_affaire || 'Sans numéro'} · {row.charge || 'Non attribué'} · {row.departement || 'Dépt. —'}</span>
                </button>
              </td>
              <td><StatusBadge status={row.statut} archive={Boolean(row.archive)} /></td>
              <td>{row.client || '—'}<small className="cell-sub">{row.be || 'BE non renseigné'}</small></td>
              <td className="amount">{euro(row.chiffrage)}</td>
              <td>{dateFr(row.date_remise)}</td>
              <td><RelanceBadge state={row.etat_relance} /></td>
              <td><button className="row-arrow" onClick={() => onSelect(row)} aria-label="Ouvrir"><Icon name="chevron" size={17} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DashboardPage({ data, onSelect, onNavigate, onAdd, onScan, scanning }) {
  const urgent = data.rows.filter((row) => row.etat_relance === 'À relancer' || row.etat_relance === 'À programmer').slice(0, 5);
  const recent = [...data.rows].sort((a, b) => String(b.derniere_detection || '').localeCompare(String(a.derniere_detection || ''))).slice(0, 6);
  const totalDecision = data.metrics.gagne + data.metrics.perdu;
  const winRate = totalDecision ? Math.round((data.metrics.gagne / totalDecision) * 100) : 0;
  return (
    <>
      <PageHeader title="Vue d’ensemble" subtitle="Les indicateurs essentiels et les actions à traiter aujourd’hui." actions={<><Button icon="refresh" onClick={onScan} disabled={scanning}>{scanning ? 'Analyse…' : 'Actualiser'}</Button><Button icon="plus" variant="primary" onClick={onAdd}>Ajouter un AO</Button></>} />
      <section className="metrics-grid">
        <MetricCard label="En attente" value={data.metrics.attente} meta="Offres en cours de décision" icon="clock" tone="orange" />
        <MetricCard label="À relancer" value={data.metrics.relancer} meta="Actions prioritaires" icon="refresh" tone="red" />
        <MetricCard label="Gagnés" value={data.metrics.gagne} meta={`${winRate} % de réussite décidée`} icon="check" tone="green" />
        <MetricCard label="CA gagné" value={euro(data.metrics.caGagne)} meta="Montant cumulé remporté" icon="euro" tone="blue" />
      </section>
      <section className="dashboard-grid">
        <article className="panel large-panel">
          <header className="panel-header"><div><h2>Derniers appels d’offres</h2><p>Accès rapide aux dossiers récemment détectés.</p></div><button className="text-link" onClick={() => onNavigate('offers')}>Voir tous <Icon name="chevron" size={14} /></button></header>
          <OfferTable rows={recent} onSelect={onSelect} compact />
        </article>
        <aside className="stack">
          <article className="panel action-panel">
            <header className="panel-header"><div><h2>Relances prioritaires</h2><p>{urgent.length ? `${urgent.length} action${urgent.length > 1 ? 's' : ''} à traiter` : 'Aucune action urgente'}</p></div></header>
            {urgent.length ? <div className="urgent-list">{urgent.map((row) => (
              <button key={row.id} onClick={() => onSelect(row)}>
                <span className={`urgent-mark ${row.etat_relance === 'À relancer' ? 'late' : 'todo'}`}><Icon name="clock" size={15} /></span>
                <span><strong>{row.client || row.nom}</strong><small>{row.numero_affaire || row.nom}</small></span>
                <RelanceBadge state={row.etat_relance} />
              </button>
            ))}</div> : <EmptyState icon="check" title="Tout est à jour" text="Aucune relance n’est en retard." />}
          </article>
          <article className="panel compact-panel">
            <div className="quality-line"><span className="quality-icon"><Icon name="alert" size={17} /></span><div><strong>{data.anomalies.length} anomalie{data.anomalies.length > 1 ? 's' : ''}</strong><p>Détectée{data.anomalies.length > 1 ? 's' : ''} lors du dernier scan.</p></div><button onClick={() => onNavigate('anomalies')}><Icon name="chevron" /></button></div>
          </article>
        </aside>
      </section>
    </>
  );
}

function Filters({ filters, setFilters, options }) {
  const update = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const activeCount = Object.values(filters).filter((value) => value && !['Tous', 'Toutes'].includes(value)).length;
  return (
    <div className="filters-panel">
      <div className="search-field"><Icon name="search" size={16} /><input value={filters.query} onChange={(e) => update('query', e.target.value)} placeholder="Rechercher un AO, client, BE…" /></div>
      <select value={filters.status} onChange={(e) => update('status', e.target.value)}><option>Tous</option><option>En attente</option><option>À relancer</option><option>Gagné</option><option>Perdu</option><option>Dossier absent</option></select>
      <select value={filters.year} onChange={(e) => update('year', e.target.value)}><option>Toutes</option>{options.years.map((v) => <option key={v}>{v}</option>)}</select>
      <select value={filters.department} onChange={(e) => update('department', e.target.value)}><option>Tous</option>{options.departments.map((v) => <option key={v}>{v}</option>)}</select>
      <select value={filters.type} onChange={(e) => update('type', e.target.value)}><option>Tous</option><option>Appel d’offres</option><option>MPGP</option></select>
      <select value={filters.parc} onChange={(e) => update('parc', e.target.value)}><option>Tous</option><option>Parc</option><option>Hors Parc</option></select>
      <button className="clear-filters" onClick={() => setFilters({ query: '', status: 'Tous', year: 'Toutes', department: 'Tous', type: 'Tous', parc: 'Tous' })} disabled={!activeCount}><Icon name="filter" size={15} /> Effacer {activeCount ? `(${activeCount})` : ''}</button>
    </div>
  );
}

function OffersPage({ data, onSelect, onAdd, onScan, scanning }) {
  const [filters, setFilters] = useState({ query: '', status: 'Tous', year: 'Toutes', department: 'Tous', type: 'Tous', parc: 'Tous' });
  const [sort, setSort] = useState('recent');
  const options = useMemo(() => ({
    years: [...new Set(data.rows.map((row) => row.annee).filter(Boolean))].sort().reverse(),
    departments: [...new Set(data.rows.map((row) => row.departement).filter(Boolean))].sort()
  }), [data.rows]);
  const rows = useMemo(() => {
    const query = filters.query.toLocaleLowerCase('fr');
    const filtered = data.rows.filter((row) => {
      const haystack = [row.nom, row.client, row.be, row.numero_affaire, row.charge, row.departement].join(' ').toLocaleLowerCase('fr');
      if (query && !haystack.includes(query)) return false;
      if (filters.status === 'À relancer' && !['À relancer', 'À programmer'].includes(row.etat_relance)) return false;
      if (filters.status === 'Dossier absent' && row.etat_relance !== 'Dossier absent') return false;
      if (!['Tous', 'À relancer', 'Dossier absent'].includes(filters.status) && row.statut !== filters.status) return false;
      if (filters.year !== 'Toutes' && row.annee !== filters.year) return false;
      if (filters.department !== 'Tous' && row.departement !== filters.department) return false;
      if (filters.type !== 'Tous' && row.type_consultation !== filters.type) return false;
      if (filters.parc !== 'Tous' && row.parc !== filters.parc) return false;
      return true;
    });
    return filtered.sort((a, b) => {
      if (sort === 'amount') return Number(b.chiffrage || 0) - Number(a.chiffrage || 0);
      if (sort === 'deadline') return String(a.date_remise || '9999').localeCompare(String(b.date_remise || '9999'));
      if (sort === 'name') return a.nom.localeCompare(b.nom, 'fr');
      return String(b.derniere_detection || '').localeCompare(String(a.derniere_detection || ''));
    });
  }, [data.rows, filters, sort]);
  return (
    <>
      <PageHeader eyebrow="Base opérationnelle" title="Appels d’offres" subtitle={`${rows.length} résultat${rows.length > 1 ? 's' : ''} sur ${data.rows.length} dossier${data.rows.length > 1 ? 's' : ''}.`} actions={<><Button icon="refresh" onClick={onScan} disabled={scanning}>{scanning ? 'Analyse…' : 'Scanner'}</Button><a className="button secondary" href="/api/export.csv" download><Icon name="download" size={16} /><span>Exporter</span></a><Button icon="plus" variant="primary" onClick={onAdd}>Ajouter</Button></>} />
      <Filters filters={filters} setFilters={setFilters} options={options} />
      <article className="panel offers-panel">
        <div className="list-toolbar"><div><strong>{rows.length} appel{rows.length > 1 ? 's' : ''} d’offres</strong><span>Double-cliquez sur une ligne pour ouvrir sa fiche.</span></div><select value={sort} onChange={(e) => setSort(e.target.value)}><option value="recent">Plus récents</option><option value="deadline">Date de remise</option><option value="amount">Chiffrage décroissant</option><option value="name">Ordre alphabétique</option></select></div>
        <OfferTable rows={rows} onSelect={onSelect} />
      </article>
    </>
  );
}

function Donut({ values }) {
  const total = values.reduce((sum, item) => sum + item.value, 0) || 1;
  let cursor = 0;
  const stops = values.map((item) => {
    const start = cursor;
    cursor += (item.value / total) * 360;
    return `${item.color} ${start}deg ${cursor}deg`;
  }).join(',');
  return <div className="donut" style={{ background: `conic-gradient(${stops})` }}><div><strong>{total}</strong><span>Total</span></div></div>;
}

function AnalysisPage({ data }) {
  const rows = data.rows.filter((row) => row.actif && (data.config.includeArchivesStats || !row.archive));
  const statusValues = [
    { label: 'En attente', value: rows.filter((r) => r.statut === 'En attente').length, color: '#ef7b54' },
    { label: 'Gagnés', value: rows.filter((r) => r.statut === 'Gagné').length, color: '#63ae79' },
    { label: 'Perdus', value: rows.filter((r) => r.statut === 'Perdu').length, color: '#aeb5bc' }
  ];
  const years = [...new Set(rows.map((r) => r.annee).filter(Boolean))].sort();
  const yearStats = years.map((year) => ({
    year,
    won: rows.filter((r) => r.annee === year && r.statut === 'Gagné').reduce((sum, r) => sum + Number(r.chiffrage || 0), 0),
    total: rows.filter((r) => r.annee === year).reduce((sum, r) => sum + Number(r.chiffrage || 0), 0)
  }));
  const maxYear = Math.max(1, ...yearStats.map((item) => item.total));
  const departments = [...new Set(rows.map((r) => r.departement).filter(Boolean))].map((dep) => ({ dep, value: rows.filter((r) => r.departement === dep).length })).sort((a, b) => b.value - a.value).slice(0, 8);
  const maxDep = Math.max(1, ...departments.map((item) => item.value));
  const decided = rows.filter((r) => r.statut !== 'En attente');
  const won = decided.filter((r) => r.statut === 'Gagné');
  const avgWon = won.length ? won.reduce((sum, r) => sum + Number(r.chiffrage || 0), 0) / won.length : 0;
  return (
    <>
      <PageHeader eyebrow="Performance commerciale" title="Analyse" subtitle="Lecture synthétique du volume, des décisions et du chiffre d’affaires." />
      <section className="analysis-kpis">
        <div><span>Taux de réussite</span><strong>{decided.length ? Math.round((won.length / decided.length) * 100) : 0} %</strong><p>Sur les offres décidées</p></div>
        <div><span>Montant moyen gagné</span><strong>{euro(avgWon)}</strong><p>Par appel d’offres remporté</p></div>
        <div><span>Volume total étudié</span><strong>{euro(rows.reduce((sum, r) => sum + Number(r.chiffrage || 0), 0))}</strong><p>Tous statuts confondus</p></div>
      </section>
      <section className="analysis-grid">
        <article className="panel chart-panel">
          <header className="panel-header"><div><h2>Répartition par statut</h2><p>Position actuelle du portefeuille d’offres.</p></div></header>
          <div className="donut-layout"><Donut values={statusValues} /><div className="chart-legend">{statusValues.map((item) => <div key={item.label}><i style={{ background: item.color }} /><span>{item.label}</span><strong>{item.value}</strong></div>)}</div></div>
        </article>
        <article className="panel chart-panel wide-chart">
          <header className="panel-header"><div><h2>Montants par année</h2><p>Chiffrage total et part remportée.</p></div></header>
          {yearStats.length ? <div className="year-chart">{yearStats.map((item) => (
            <div className="year-column" key={item.year}>
              <div className="bar-stack" title={`${item.year} — ${euro(item.total)}`}>
                <div className="bar-total" style={{ height: `${Math.max(8, (item.total / maxYear) * 100)}%` }} />
                <div className="bar-won" style={{ height: `${Math.max(item.won ? 5 : 0, (item.won / maxYear) * 100)}%` }} />
              </div>
              <strong>{item.year}</strong><span>{euro(item.total)}</span>
            </div>
          ))}</div> : <EmptyState icon="chart" title="Données insuffisantes" text="Renseignez des montants pour afficher l’évolution annuelle." />}
          <div className="inline-legend"><span><i className="legend-total" />Chiffrage total</span><span><i className="legend-won" />CA gagné</span></div>
        </article>
        <article className="panel chart-panel departments-panel">
          <header className="panel-header"><div><h2>Départements les plus actifs</h2><p>Nombre d’appels d’offres suivis.</p></div></header>
          <div className="horizontal-bars">{departments.length ? departments.map((item) => <div key={item.dep}><span>{item.dep}</span><div><i style={{ width: `${(item.value / maxDep) * 100}%` }} /></div><strong>{item.value}</strong></div>) : <p className="subtle">Aucun département renseigné.</p>}</div>
        </article>
      </section>
    </>
  );
}

function AnomaliesPage({ data, onScan, scanning }) {
  return (
    <>
      <PageHeader eyebrow="Qualité des données" title="Anomalies" subtitle="Dossiers manquants, noms non reconnus et doublons détectés au dernier scan." actions={<Button icon="refresh" onClick={onScan} disabled={scanning}>{scanning ? 'Analyse…' : 'Relancer le scan'}</Button>} />
      <article className="panel anomalies-panel">
        {data.anomalies.length ? <div className="anomaly-list">{data.anomalies.map((item) => (
          <div className="anomaly-row" key={item.id}>
            <span className={`anomaly-icon ${item.type === 'Ignoré' ? 'muted' : ''}`}><Icon name="alert" size={17} /></span>
            <div><strong>{item.nom}</strong><p>{item.raison}</p><code>{item.chemin}</code></div>
            <span className="type-chip">{item.type}</span>
          </div>
        ))}</div> : <EmptyState icon="check" title="Aucune anomalie" text="La structure du dossier analysé est cohérente." />}
      </article>
    </>
  );
}

function HistoryPage({ data }) {
  return (
    <>
      <PageHeader eyebrow="Traçabilité" title="Historique des statuts" subtitle="Chaque changement de statut détecté lors des scans est conservé." />
      <article className="panel history-panel">
        {data.statusHistory.length ? <div className="timeline">{data.statusHistory.map((item) => (
          <div className="timeline-row" key={item.id}>
            <span className="timeline-dot" />
            <div className="timeline-main"><strong>{item.nom}</strong><p><StatusBadge status={item.ancien} /> <Icon name="chevron" size={14} /> <StatusBadge status={item.nouveau} /></p></div>
            <time>{dateTimeFr(item.date_changement)}</time>
          </div>
        ))}</div> : <EmptyState icon="history" title="Aucun changement enregistré" text="Les changements de statut apparaîtront après les prochains scans." />}
      </article>
    </>
  );
}

function SettingsPage({ data, onSaved, showToast }) {
  const [form, setForm] = useState(data.config);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(data.config), [data.config]);
  const selectFolder = async () => {
    try {
      setBusy(true);
      const result = await api('/api/system/select-folder', { method: 'POST' });
      if (result.path) setForm((current) => ({ ...current, root: result.path }));
    } catch (error) { showToast(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const save = async (event) => {
    event.preventDefault();
    try {
      setBusy(true);
      const config = await api('/api/config', { method: 'PUT', body: JSON.stringify(form) });
      onSaved(config);
      showToast('Configuration enregistrée.');
    } catch (error) { showToast(error.message, 'error'); }
    finally { setBusy(false); }
  };
  const backup = async () => {
    try { const result = await api('/api/backup', { method: 'POST' }); showToast(`Sauvegarde créée : ${result.file}`); } catch (error) { showToast(error.message, 'error'); }
  };
  return (
    <>
      <PageHeader title="Configuration" subtitle="Définissez la source des dossiers, la fréquence d’analyse et les règles statistiques." />
      <form className="settings-grid" onSubmit={save}>
        <article className="panel settings-card">
          <header><span className="settings-icon"><Icon name="folder" /></span><div><h2>Dossier racine</h2><p>Le répertoire qui contient les trois dossiers de statuts.</p></div></header>
          <Field label="Chemin local ou réseau" wide hint="Le chemin reste enregistré uniquement sur cet ordinateur.">
            <div className="input-action"><input value={form.root || ''} onChange={(e) => setForm((current) => ({ ...current, root: e.target.value }))} placeholder="/chemin/vers/Dossiers_AO" /><Button type="button" icon="folder" onClick={selectFolder} disabled={busy}>Parcourir</Button></div>
          </Field>
          <div className="expected-folders"><span>Structure attendue</span>{Object.values({ a: '3 Offre en attente de décision', b: '4 Offre gagnée à sauvegarder', c: '5 Offre perdue' }).map((name) => <code key={name}>{name}</code>)}</div>
        </article>
        <article className="panel settings-card">
          <header><span className="settings-icon"><Icon name="refresh" /></span><div><h2>Analyse automatique</h2><p>Actualisation de la base pendant que l’application est ouverte.</p></div></header>
          <Field label="Fréquence de scan">
            <div className="suffix-input"><input type="number" min="1" max="120" value={form.minutes || 5} onChange={(e) => setForm((current) => ({ ...current, minutes: Number(e.target.value) }))} /><span>minutes</span></div>
          </Field>
          <label className="toggle-line"><span><strong>Inclure les archives</strong><small>Dans les indicateurs et graphiques.</small></span><input type="checkbox" checked={Boolean(form.includeArchivesStats)} onChange={(e) => setForm((current) => ({ ...current, includeArchivesStats: e.target.checked }))} /></label>
          <div className="scan-meta"><span>Dernière analyse réussie</span><strong>{form.lastScan ? dateTimeFr(form.lastScan) : 'Jamais'}</strong></div>
        </article>
        <article className="panel settings-card data-card">
          <header><span className="settings-icon"><Icon name="backup" /></span><div><h2>Données locales</h2><p>Sauvegardes automatiques avant chaque modification.</p></div></header>
          <div className="data-actions"><Button type="button" icon="backup" onClick={backup}>Créer une sauvegarde</Button><a className="button secondary" href="/api/export.csv" download><Icon name="download" size={16} /><span>Exporter en CSV</span></a></div>
        </article>
        <footer className="settings-footer"><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer la configuration'}</Button></footer>
      </form>
    </>
  );
}

function DetailDrawer({ detail, onClose, onEdit, onRelance, onOpen, onDelete }) {
  if (!detail) return null;
  const row = detail.row;
  const items = [
    ['Client', row.client || '—'], ['Chiffrage', euro(row.chiffrage)], ['Date de remise', dateFr(row.date_remise, true)], ['Numéro d’affaire', row.numero_affaire || '—'],
    ['Chargé d’affaires', row.charge || '—'], ['Bureau d’études', row.be || '—'], ['Département', row.departement || '—'], ['Type', row.type_consultation || '—'], ['Périmètre', row.parc || '—'], ['Source', row.source || '—']
  ];
  return (
    <div className="drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer">
        <header className="drawer-header"><div><span className="eyebrow">Fiche appel d’offres</span><h2>{row.nom}</h2><div className="drawer-badges"><StatusBadge status={row.statut} archive={Boolean(row.archive)} /><RelanceBadge state={row.etat_relance} /></div></div><button className="icon-button" onClick={onClose}><Icon name="close" /></button></header>
        <div className="drawer-actions"><Button icon="edit" onClick={() => onEdit(row)}>Modifier</Button><Button icon="refresh" onClick={() => onRelance(detail)} disabled={row.statut !== 'En attente' || row.etat_relance === 'Dossier absent'}>Relancer</Button><Button icon="folder" onClick={() => onOpen(row)} disabled={!row.chemin}>Ouvrir le dossier</Button></div>
        <div className="drawer-content">
          <section className="detail-grid">{items.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>
          <section className="detail-section"><h3>Commentaire</h3><p>{row.commentaire || 'Aucun commentaire enregistré.'}</p></section>
          <section className="detail-section"><div className="section-title-row"><h3>Historique des relances</h3><span>{detail.relances.length}</span></div>{detail.relances.length ? <div className="drawer-history">{detail.relances.map((item) => <div key={item.id}><span /><div><strong>{dateFr(item.date_relance, true)}</strong><p>{item.commentaire || 'Sans commentaire'}</p></div></div>)}</div> : <p className="subtle">Aucune relance enregistrée.</p>}</section>
          {row.chemin && <section className="detail-section"><h3>Emplacement</h3><code className="path-code">{row.chemin}</code></section>}
        </div>
        {row.source === 'Manuel' && <footer className="drawer-footer"><button className="danger-link" onClick={() => onDelete(row)}><Icon name="trash" size={15} /> Supprimer cette ligne</button></footer>}
      </aside>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState('dashboard');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [modal, setModal] = useState(null);
  const [detail, setDetail] = useState(null);
  const [toast, setToast] = useState(null);
  const [mobileNav, setMobileNav] = useState(false);

  const showToast = useCallback((message, type = 'success') => setToast({ message, type }), []);
  const load = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      setData(await api('/api/dashboard'));
    } catch (error) { showToast(error.message, 'error'); }
    finally { if (!silent) setLoading(false); }
  }, [showToast]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!data?.config?.root || !data.config.minutes) return undefined;
    const timer = window.setInterval(() => scan(true), data.config.minutes * 60000);
    return () => window.clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.config?.root, data?.config?.minutes]);

  const scan = async (silent = false) => {
    if (scanning) return;
    try {
      setScanning(true);
      const result = await api('/api/scan', { method: 'POST' });
      setData(result);
      if (!silent) showToast(result.message);
    } catch (error) { if (!silent) showToast(error.message, 'error'); }
    finally { setScanning(false); }
  };

  const openDetail = async (row) => {
    try { setDetail(await api(`/api/ao/${row.id}`)); } catch (error) { showToast(error.message, 'error'); }
  };

  const saveAo = async (payload, id = null) => {
    try {
      await api(id ? `/api/ao/${id}` : '/api/ao', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      setModal(null);
      setDetail(null);
      await load(true);
      showToast(id ? 'Appel d’offres mis à jour.' : 'Appel d’offres ajouté.');
    } catch (error) { showToast(error.message, 'error'); throw error; }
  };

  const saveRelance = async (row, payload) => {
    try {
      await api(`/api/ao/${row.id}/relances`, { method: 'POST', body: JSON.stringify(payload) });
      setModal(null);
      setDetail(null);
      await load(true);
      showToast('Relance enregistrée.');
    } catch (error) { showToast(error.message, 'error'); throw error; }
  };

  const deleteAo = async (row) => {
    if (!window.confirm(`Supprimer définitivement « ${row.nom} » ?`)) return;
    try {
      await api(`/api/ao/${row.id}`, { method: 'DELETE' });
      setDetail(null);
      await load(true);
      showToast('Ligne supprimée.');
    } catch (error) { showToast(error.message, 'error'); }
  };

  const openFolder = async (row) => {
    try { await api('/api/system/open', { method: 'POST', body: JSON.stringify({ path: row.chemin }) }); } catch (error) { showToast(error.message, 'error'); }
  };

  if (loading && !data) return <div className="loading-screen"><div className="brand-mark large">AO</div><span className="loader" /><p>Chargement de la base locale…</p></div>;
  if (!data) return <div className="loading-screen"><Icon name="alert" size={26} /><p>Impossible de charger l’application.</p><Button onClick={() => load()}>Réessayer</Button></div>;

  const currentNav = NAV_ITEMS.find((item) => item.id === page) || (page === 'settings' ? { label: 'Configuration' } : null);
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'open' : ''}`}>
        <div className="brand"><div className="brand-mark">AO</div><div><strong>Suivi AO</strong></div></div>
        <nav>{NAV_ITEMS.map((item) => <button key={item.id} className={page === item.id ? 'active' : ''} onClick={() => { setPage(item.id); setMobileNav(false); }}><Icon name={item.icon} size={18} /><span>{item.label}</span>{item.id === 'anomalies' && data.anomalies.length > 0 && <small>{data.anomalies.length}</small>}</button>)}</nav>
        <div className="sidebar-status"><span className="green-dot" /><div><strong>Données locales</strong><p>{data.config.lastScan ? `Scan ${dateTimeFr(data.config.lastScan)}` : data.config.root ? 'Prêt à analyser' : 'Configuration requise'}</p></div></div>
        <button className="sidebar-settings" onClick={() => setPage('settings')}><Icon name="settings" size={17} /><span>Configuration</span></button>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="topbar-left"><button className="mobile-menu" onClick={() => setMobileNav((v) => !v)}><Icon name="menu" /></button><span>{currentNav?.label}</span></div>
          <div className="topbar-right"><button className="topbar-icon" onClick={() => scan()} title="Actualiser"><Icon name="refresh" size={17} /></button></div>
        </header>
        <div className="page">
          {page === 'dashboard' && <DashboardPage data={data} onSelect={openDetail} onNavigate={setPage} onAdd={() => setModal({ type: 'add' })} onScan={() => scan()} scanning={scanning} />}
          {page === 'offers' && <OffersPage data={data} onSelect={openDetail} onAdd={() => setModal({ type: 'add' })} onScan={() => scan()} scanning={scanning} />}
          {page === 'analysis' && <AnalysisPage data={data} />}
          {page === 'anomalies' && <AnomaliesPage data={data} onScan={() => scan()} scanning={scanning} />}
          {page === 'history' && <HistoryPage data={data} />}
          {page === 'settings' && <SettingsPage data={data} onSaved={(config) => setData((current) => ({ ...current, config }))} showToast={showToast} />}
        </div>
      </main>
      <DetailDrawer detail={detail} onClose={() => setDetail(null)} onEdit={(row) => setModal({ type: 'edit', row })} onRelance={(value) => setModal({ type: 'relance', detail: value })} onOpen={openFolder} onDelete={deleteAo} />
      {modal?.type === 'add' && <Modal title="Ajouter un appel d’offres" subtitle="Création manuelle d’une ligne indépendante du scan." onClose={() => setModal(null)}><AoForm initial={EMPTY_FORM} onCancel={() => setModal(null)} onSave={(payload) => saveAo(payload)} /></Modal>}
      {modal?.type === 'edit' && <Modal title="Modifier l’appel d’offres" subtitle={modal.row.nom} onClose={() => setModal(null)}><AoForm initial={modal.row} onCancel={() => setModal(null)} onSave={(payload) => saveAo(payload, modal.row.id)} /></Modal>}
      {modal?.type === 'relance' && <Modal title="Enregistrer une relance" subtitle={modal.detail.row.nom} onClose={() => setModal(null)}><RelanceForm row={modal.detail.row} relances={modal.detail.relances} onCancel={() => setModal(null)} onSave={(payload) => saveRelance(modal.detail.row, payload)} /></Modal>}
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
