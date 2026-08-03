# -*- coding: utf-8 -*-
from __future__ import annotations
import os, sys, json, sqlite3, threading, subprocess, shutil, re
from pathlib import Path
from datetime import date, datetime, timedelta
import tkinter as tk
from tkinter import ttk, messagebox, filedialog, simpledialog
from matplotlib.figure import Figure
from matplotlib.backends.backend_tkagg import FigureCanvasTkAgg
import ttkbootstrap as tb
try: import pandas as pd
except ImportError: pd=None

TITLE="Suivi des appels d'offres"; DAYS=30
DEFAULT_ROOT = r"C:\Suivi_AO\Dossiers_AO"
STATUS_DIRS={"En attente":"3 Offre en attente de décision","Gagné":"4 Offre gagnée à sauvegarder","Perdu":"5 Offre perdue"}
def home(): return Path(sys.executable if getattr(sys,'frozen',False) else __file__).resolve().parent
DB=home()/"AO_data.db"; CONFIG=home()/"config_ao.json"
def fr(v):
    if not v:return '-'
    try:return datetime.strptime(str(v)[:10],'%Y-%m-%d').strftime('%d/%m/%Y')
    except:return str(v)
def parse_date(v):
    for f in ('%d/%m/%Y','%Y-%m-%d','%d-%m-%Y'):
        try:return datetime.strptime(v.strip(),f).date()
        except ValueError:pass
    raise ValueError('Format attendu : JJ/MM/AAAA')
def euro(v):
    try:return f"{float(v or 0):,.0f} €".replace(',',' ')
    except:return '0 €'

def extract_folder_data(name):
    """Extract reliable fields from the usual AAAA_MM_JJ_INITIALS_..._22-12345 nomenclature."""
    cleaned=str(name or '').strip()
    result={'date_remise':'','charge':'','numero_affaire':''}
    m=re.match(r'^(?P<y>19\d{2}|20\d{2})[_-](?P<m>0[1-9]|1[0-2])[_-](?P<d>0[1-9]|[12]\d|3[01])[_-](?P<charge>[^_ -]{1,8})(?:[_-]|$)',cleaned)
    if m:
        try:result['date_remise']=date(int(m.group('y')),int(m.group('m')),int(m.group('d'))).isoformat()
        except ValueError:pass
        result['charge']=m.group('charge').strip().upper()
    numbers=re.findall(r'(?<!\d)(\d{2}[-_]\d{4,6})(?!\d)',cleaned)
    if numbers:result['numero_affaire']=numbers[-1].replace('_','-')
    return result


class Store:
    def __init__(self):self.init()
    def con(self):
        c=sqlite3.connect(DB,timeout=15);c.row_factory=sqlite3.Row;c.execute('PRAGMA busy_timeout=15000');c.execute('PRAGMA journal_mode=WAL');c.execute('PRAGMA foreign_keys=ON');return c
    def init(self):
        with self.con() as c:
            c.execute("CREATE TABLE IF NOT EXISTS ao(id INTEGER PRIMARY KEY,nom TEXT UNIQUE NOT NULL,annee TEXT,chemin TEXT,statut TEXT,premiere_detection TEXT,derniere_detection TEXT,derniere_relance TEXT,chiffrage REAL DEFAULT 0,client TEXT DEFAULT '',departement TEXT DEFAULT '',charge TEXT DEFAULT '',be TEXT DEFAULT '',mpgp TEXT DEFAULT '',commentaire TEXT DEFAULT '',actif INTEGER DEFAULT 1)")
            c.execute("CREATE TABLE IF NOT EXISTS relances(id INTEGER PRIMARY KEY,ao_id INTEGER,date_relance TEXT,commentaire TEXT,date_saisie TEXT,FOREIGN KEY(ao_id) REFERENCES ao(id) ON DELETE CASCADE)")
            c.execute("CREATE TABLE IF NOT EXISTS anomalies(id INTEGER PRIMARY KEY,date_scan TEXT,chemin TEXT,nom TEXT,type TEXT,raison TEXT)")
            c.execute("CREATE TABLE IF NOT EXISTS statuts(id INTEGER PRIMARY KEY,ao_id INTEGER,ancien TEXT,nouveau TEXT,date_changement TEXT,ancien_chemin TEXT,nouveau_chemin TEXT,FOREIGN KEY(ao_id) REFERENCES ao(id) ON DELETE CASCADE)")
            # Migrations progressives : conservent les bases déjà créées.
            existing={x[1] for x in c.execute('PRAGMA table_info(ao)').fetchall()}
            additions={
                "parc":"TEXT DEFAULT ''",
                "type_consultation":"TEXT DEFAULT 'Appel d’offres'",
                "source":"TEXT DEFAULT 'Réseau'",
                'date_remise':'TEXT',
                "numero_affaire":"TEXT DEFAULT ''",
                'archive':'INTEGER DEFAULT 0',
                'missing_since':'TEXT'
            }
            for col,definition in additions.items():
                if col not in existing:c.execute(f'ALTER TABLE ao ADD COLUMN {col} {definition}')

    def sync(self,found):
        now=datetime.now().isoformat(timespec='seconds')
        with self.con() as c:
            c.execute("UPDATE ao SET actif=0, missing_since=COALESCE(missing_since,?) WHERE COALESCE(source,'Réseau')!='Manuel' AND actif=1",(now,))
            for x in found:
                old=c.execute('SELECT * FROM ao WHERE nom=?',(x['nom'],)).fetchone()
                if old:
                    if old['statut']!=x['statut']:
                        c.execute('INSERT INTO statuts(ao_id,ancien,nouveau,date_changement,ancien_chemin,nouveau_chemin) VALUES(?,?,?,?,?,?)',(old['id'],old['statut'],x['statut'],now,old['chemin'],x['chemin']))
                    c.execute("""UPDATE ao SET annee=?,chemin=?,statut=?,derniere_detection=?,source='Réseau',actif=1,missing_since=NULL,archive=?,
                              charge=CASE WHEN TRIM(COALESCE(charge,''))='' THEN ? ELSE charge END,
                              date_remise=CASE WHEN TRIM(COALESCE(date_remise,''))='' THEN ? ELSE date_remise END,
                              numero_affaire=CASE WHEN TRIM(COALESCE(numero_affaire,''))='' THEN ? ELSE numero_affaire END
                              WHERE id=?""",
                              (x['annee'],x['chemin'],x['statut'],now,int(x.get('archive',False)),x.get('charge',''),x.get('date_remise',''),x.get('numero_affaire',''),old['id']))
                else:
                    c.execute("""INSERT INTO ao(nom,annee,chemin,statut,premiere_detection,derniere_detection,charge,source,date_remise,numero_affaire,archive)
                              VALUES(?,?,?,?,?,?,?,'Réseau',?,?,?)""",
                              (x['nom'],x['annee'],x['chemin'],x['statut'],now,now,x.get('charge',''),x.get('date_remise',''),x.get('numero_affaire',''),int(x.get('archive',False))))
    def rows(self,include_missing=True):
        where="WHERE actif=1 OR missing_since IS NOT NULL" if include_missing else "WHERE actif=1"
        with self.con() as c:return c.execute(f'SELECT a.*,(SELECT COUNT(*) FROM relances r WHERE r.ao_id=a.id) nb FROM ao a {where} ORDER BY annee DESC,nom').fetchall()
    def get(self,i):
        with self.con() as c:return c.execute('SELECT * FROM ao WHERE id=?',(i,)).fetchone()
    def relay(self,i,d,com):
        now=datetime.now().isoformat(timespec='seconds')
        with self.con() as c:c.execute('INSERT INTO relances(ao_id,date_relance,commentaire,date_saisie) VALUES(?,?,?,?)',(i,d.isoformat(),com,now));c.execute('UPDATE ao SET derniere_relance=? WHERE id=?',(d.isoformat(),i))
    def history(self,i):
        with self.con() as c:return c.execute('SELECT * FROM relances WHERE ao_id=? ORDER BY date_relance DESC,id DESC',(i,)).fetchall()
    def save_anomalies(self, items):
        now=datetime.now().isoformat(timespec='seconds')
        with self.con() as c:
            c.execute('DELETE FROM anomalies')
            c.executemany('INSERT INTO anomalies(date_scan,chemin,nom,type,raison) VALUES(?,?,?,?,?)',[(now,x['chemin'],x['nom'],x['type'],x['raison']) for x in items])
    def anomalies(self):
        with self.con() as c:return c.execute('SELECT * FROM anomalies ORDER BY type,nom').fetchall()
    def status_history(self):
        with self.con() as c:return c.execute('SELECT s.*,a.nom FROM statuts s LEFT JOIN ao a ON a.id=s.ao_id ORDER BY date_changement DESC').fetchall()
    def metadata(self,i,v):
        keys=('chiffrage','client','departement','charge','parc','type_consultation','be','date_remise','numero_affaire','commentaire')
        with self.con() as c:c.execute('UPDATE ao SET '+','.join(k+'=?' for k in keys)+' WHERE id=?',tuple(v.get(k,'') for k in keys)+(i,))
    def add_manual(self,v):
        now=datetime.now().isoformat(timespec='seconds')
        with self.con() as c:
            cur=c.execute("INSERT INTO ao(nom,annee,chemin,statut,premiere_detection,derniere_detection,derniere_relance,chiffrage,client,departement,charge,be,commentaire,actif,parc,type_consultation,source,date_remise,numero_affaire) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)",
                (v['nom'],v['annee'],v.get('chemin',''),v['statut'],now,now,v.get('derniere_relance') or None,v['chiffrage'],v['client'],v['departement'],v['charge'],v['be'],v['commentaire'],v['parc'],v['type_consultation'],'Manuel',v.get('date_remise') or None,v.get('numero_affaire','')))
            return cur.lastrowid
    def update_field(self,i,field,value):
        allowed={'type_consultation','parc','chiffrage','client','be','departement'}
        if field not in allowed:raise ValueError('Champ non modifiable directement.')
        with self.con() as c:c.execute(f'UPDATE ao SET {field}=? WHERE id=?',(value,i))
    def delete_manual(self,i):
        with self.con() as c:
            r=c.execute('SELECT source FROM ao WHERE id=?',(i,)).fetchone()
            if not r or r['source']!='Manuel':raise ValueError('Seules les lignes ajoutées manuellement peuvent être supprimées.')
            c.execute('DELETE FROM ao WHERE id=?',(i,))


class App:
    def __init__(self):
        self.s=Store();self.cfg={'root':DEFAULT_ROOT,'minutes':5,'include_archives_stats':True}
        try:self.cfg.update(json.loads(CONFIG.read_text(encoding='utf-8')))
        except:pass
        self.root=tb.Window(themename='litera');self.root.title(TITLE);self.root.geometry('1500x850');self.root.minsize(1050,650);self.running=False
        self.q=tk.StringVar();self.sf=tk.StringVar(value='Tous');self.yf=tk.StringVar(value='Toutes');self.df=tk.StringVar(value='Tous');self.bef=tk.StringVar(value='Tous');self.tf=tk.StringVar(value='Tous');self.pf=tk.StringVar(value='Tous');self.msg=tk.StringVar(value='Prêt');self.sort_col='annee';self.sort_reverse=True
        self.build();self.automatic_backup();self.refresh();self.scan();self.root.after(self.cfg['minutes']*60000,self.auto)
    def build(self):
        h=ttk.Frame(self.root,padding=10);h.pack(fill='x');ttk.Label(h,text=TITLE,font=('Segoe UI',18,'bold')).pack(side='left')
        ttk.Button(h,text='Réglages',command=self.settings).pack(side='right',padx=4)
        ttk.Label(h,textvariable=self.msg).pack(side='right',padx=12)
        cards=ttk.Frame(self.root,padding=(10,0));cards.pack(fill='x');self.cv={k:tk.StringVar(value='0') for k in ('En attente','À relancer','Gagné','Perdu','CA gagné')}
        for k,v in self.cv.items():f=ttk.LabelFrame(cards,text=k,padding=8);f.pack(side='left',fill='x',expand=True,padx=3);ttk.Label(f,textvariable=v,font=('Segoe UI',17,'bold')).pack()
        fl=ttk.Frame(self.root,padding=10);fl.pack(fill='x')
        ttk.Label(fl,text='Recherche').pack(side='left');e=ttk.Entry(fl,textvariable=self.q,width=34);e.pack(side='left',padx=6)
        ttk.Label(fl,text='Statut').pack(side='left');self.sc=ttk.Combobox(fl,textvariable=self.sf,values=['Tous','En attente','À relancer','Gagné','Perdu','Dossier absent'],state='readonly',width=13);self.sc.pack(side='left',padx=6)
        ttk.Label(fl,text='Année').pack(side='left');self.yc=ttk.Combobox(fl,textvariable=self.yf,values=['Toutes'],state='readonly',width=8);self.yc.pack(side='left',padx=4)
        ttk.Label(fl,text='Dépt.').pack(side='left');self.dc=ttk.Combobox(fl,textvariable=self.df,values=['Tous'],state='readonly',width=8);self.dc.pack(side='left',padx=3)
        ttk.Label(fl,text='BE').pack(side='left');self.bec=ttk.Combobox(fl,textvariable=self.bef,values=['Tous'],state='readonly',width=10);self.bec.pack(side='left',padx=3)
        ttk.Label(fl,text='Type').pack(side='left');self.tc=ttk.Combobox(fl,textvariable=self.tf,values=['Tous','Appel d’offres','MPGP'],state='readonly',width=13);self.tc.pack(side='left',padx=4)
        ttk.Label(fl,text='Parc').pack(side='left');self.pc=ttk.Combobox(fl,textvariable=self.pf,values=['Tous','Parc','Hors Parc'],state='readonly',width=10);self.pc.pack(side='left',padx=4)
        ttk.Button(fl,text='Effacer',command=lambda:(self.q.set(''),self.sf.set('Tous'),self.yf.set('Toutes'),self.df.set('Tous'),self.bef.set('Tous'),self.tf.set('Tous'),self.pf.set('Tous'),self.refresh())).pack(side='left',padx=5)
        self.analysis_button=ttk.Button(fl,text='Afficher l’analyse  >',command=self.toggle_analysis);self.analysis_button.pack(side='right')
        e.bind('<KeyRelease>',lambda e:self.refresh());[w.bind('<<ComboboxSelected>>',lambda e:self.refresh()) for w in (self.sc,self.yc,self.dc,self.bec,self.tc,self.pc)]

        self.main_pane=ttk.Panedwindow(self.root,orient='horizontal');self.main_pane.pack(fill='both',expand=True,padx=10)
        self.table_zone=ttk.Frame(self.main_pane);self.main_pane.add(self.table_zone,weight=5)
        cols=('annee','nom','statut','type','parc','montant','client','be','dep','last','next','etat','nb');self.t=ttk.Treeview(self.table_zone,columns=cols,show='headings')
        titles=('Année',"Nom de l’AO",'Statut','Type','Parc / Hors Parc','Chiffrage','Client',"Bureau d’études",'Département','Dernière relance','Prochaine relance','État relance','Nb');widths=(62,330,80,105,105,125,120,135,90,105,105,105,40)
        for c,x,wid in zip(cols,titles,widths):self.t.heading(c,text=x,command=lambda col=c:self.sort_by(col));self.t.column(c,width=wid,anchor='e' if c=='montant' else ('w' if c in ('nom','client','be') else 'center'))
        sy=ttk.Scrollbar(self.table_zone,command=self.t.yview);sx=ttk.Scrollbar(self.table_zone,orient='horizontal',command=self.t.xview);self.t.configure(yscrollcommand=sy.set,xscrollcommand=sx.set)
        self.t.grid(row=0,column=0,sticky='nsew');sy.grid(row=0,column=1,sticky='ns');sx.grid(row=1,column=0,sticky='ew');self.table_zone.rowconfigure(0,weight=1);self.table_zone.columnconfigure(0,weight=1)
        for tag,color in [('late','#ffd2d2'),('nodate','#ffe6bd'),('soon','#fff4b8'),('won','#d8f3dc'),('lost','#e5e7eb'),('missing','#eadcff')]:self.t.tag_configure(tag,background=color)
        self.t.bind('<Double-1>',self.edit_cell)

        self.analysis_zone=ttk.Frame(self.main_pane,padding=(12,4));self.analysis_open=False;self.graph_index=0;self.graph_canvas=None
        self.graph_year=tk.StringVar(value='Toutes');self.graph_dep=tk.StringVar(value='Tous')
        ttk.Label(self.analysis_zone,text='Analyse graphique',font=('Segoe UI',14,'bold')).pack(anchor='w',pady=(0,8))
        gf=ttk.Frame(self.analysis_zone);gf.pack(fill='x')
        ttk.Label(gf,text='Année').grid(row=0,column=0,sticky='w');self.graph_year_cb=ttk.Combobox(gf,textvariable=self.graph_year,values=['Toutes'],state='readonly',width=10);self.graph_year_cb.grid(row=0,column=1,padx=5)
        ttk.Label(gf,text='Département').grid(row=0,column=2,sticky='w',padx=(8,0));self.graph_dep_cb=ttk.Combobox(gf,textvariable=self.graph_dep,values=['Tous'],state='readonly',width=16);self.graph_dep_cb.grid(row=0,column=3,padx=5)
        self.graph_year_cb.bind('<<ComboboxSelected>>',lambda e:self.draw_graph());self.graph_dep_cb.bind('<<ComboboxSelected>>',lambda e:self.draw_graph())
        self.graph_title=tk.StringVar();ttk.Label(self.analysis_zone,textvariable=self.graph_title,font=('Segoe UI',11,'bold')).pack(pady=(10,0))
        self.graph_holder=ttk.Frame(self.analysis_zone);self.graph_holder.pack(fill='both',expand=True)
        nav=ttk.Frame(self.analysis_zone);nav.pack(fill='x',pady=6)
        ttk.Button(nav,text='< Précédent',command=lambda:self.change_graph(-1)).pack(side='left')
        self.graph_counter=tk.StringVar();ttk.Label(nav,textvariable=self.graph_counter).pack(side='left',expand=True)
        ttk.Button(nav,text='Suivant >',command=lambda:self.change_graph(1)).pack(side='right')

        bar=ttk.Frame(self.root,padding=10);bar.pack(fill='x')
        ttk.Button(bar,text='Ouvrir le dossier',command=self.openfolder).pack(side='left',padx=3)
        ttk.Button(bar,text='Relancer',command=self.relay).pack(side='left',padx=3)
        ttk.Button(bar,text='Modifier',command=self.edit).pack(side='left',padx=3)
        ttk.Button(bar,text='Ajouter une ligne',command=self.add_line).pack(side='left',padx=(12,3))
        self.last_scan_label=ttk.Label(bar,text='Base : '+str(DB),foreground='#666');self.last_scan_label.pack(side='right',padx=8)
    def state(self,r):
        if not r['actif'] and r['missing_since']:return 'missing','Dossier absent',''
        if r['statut']=='Gagné':return 'won','Terminé',''
        if r['statut']=='Perdu':return 'lost','Terminé',''
        if not r['derniere_relance']:return 'nodate','Date à renseigner',''
        d=datetime.strptime(r['derniere_relance'][:10],'%Y-%m-%d').date()+timedelta(days=DAYS);n=(d-date.today()).days
        return ('late','À relancer',d.isoformat()) if n<=0 else (('soon',f'Dans {n} j',d.isoformat()) if n<=7 else ('','À jour',d.isoformat()))
    def calculation_rows(self):
        """Return present AO rows used in KPIs and charts, respecting the archive option."""
        rows=list(self.s.rows(False))
        if not self.cfg.get('include_archives_stats',True):
            rows=[r for r in rows if not r['archive']]
        return rows
    def filtered(self):
        out=[];q=self.q.get().lower().strip()
        for r in self.s.rows():
            tag,state,nxt=self.state(r);blob=' '.join(str(r[k] or '') for k in r.keys()).lower()
            if q and q not in blob:continue
            if self.yf.get()!='Toutes' and r['annee']!=self.yf.get():continue
            if self.df.get()!='Tous' and (r['departement'] or '').strip()!=self.df.get():continue
            if self.bef.get()!='Tous' and (r['be'] or '').strip()!=self.bef.get():continue
            if self.tf.get()!='Tous' and (r['type_consultation'] or 'Appel d’offres')!=self.tf.get():continue
            if self.pf.get()!='Tous' and (r['parc'] or '')!=self.pf.get():continue
            if self.sf.get()=='Dossier absent' and state!='Dossier absent':continue
            if self.sf.get()=='À relancer' and state!='À relancer':continue
            if self.sf.get() not in ('Tous','À relancer','Dossier absent') and (state=='Dossier absent' or r['statut']!=self.sf.get()):continue
            out.append((r,tag,state,nxt))
        def key(item):
            r,tag,state,nxt=item;col=self.sort_col
            values={'annee':r['annee'] or '','nom':r['nom'] or '','statut':r['statut'] or '','type':r['type_consultation'] or '','parc':r['parc'] or '','montant':float(r['chiffrage'] or 0),'client':r['client'] or '','be':r['be'] or '','dep':r['departement'] or '','last':r['derniere_relance'] or '','next':nxt or '','etat':state,'nb':r['nb']}
            return values.get(col,'')
        return sorted(out,key=key,reverse=self.sort_reverse)
    def sort_by(self,col):
        if self.sort_col==col:self.sort_reverse=not self.sort_reverse
        else:self.sort_col=col;self.sort_reverse=False
        self.refresh()
    def refresh(self):
        selected=self.t.selection();self.t.delete(*self.t.get_children());rows=self.s.rows()
        active_rows=self.calculation_rows()
        years=sorted({r['annee'] for r in rows if r['annee']},reverse=True);deps=sorted({(r['departement'] or '').strip() for r in rows if (r['departement'] or '').strip()});bes=sorted({(r['be'] or '').strip() for r in rows if (r['be'] or '').strip()})
        self.yc['values']=['Toutes']+years;self.dc['values']=['Tous']+deps;self.bec['values']=['Tous']+bes
        c={'En attente':0,'À relancer':0,'Gagné':0,'Perdu':0};ca=0
        for r in active_rows:c[r['statut']]=c.get(r['statut'],0)+1;c['À relancer']+=self.state(r)[1]=='À relancer';ca+=float(r['chiffrage'] or 0) if r['statut']=='Gagné' else 0
        for k in c:self.cv[k].set(str(c[k]));self.cv['CA gagné'].set(euro(ca))
        for r,tag,state,nxt in self.filtered():
            vals=(r['annee'],r['nom'],(r['statut']+' — Archive') if r['archive'] else r['statut'],r['type_consultation'] or 'Appel d’offres',r['parc'] or '-',euro(r['chiffrage']),r['client'] or '-',r['be'] or '-',r['departement'] or '-',fr(r['derniere_relance']),fr(nxt),state,r['nb'])
            self.t.insert('', 'end',iid=str(r['id']),values=vals,tags=(tag,) if tag else ())
        if selected and self.t.exists(selected[0]):self.t.selection_set(selected[0])
        if getattr(self,'analysis_open',False):self.update_graph_filters();self.draw_graph()
    def disk(self):
        root=Path(self.cfg['root']);out=[];an=[]
        if not root.exists():raise FileNotFoundError(root)
        year_re=re.compile(r'^(19|20)\d{2}$')
        ao_re=re.compile(r'^(19|20)\d{2}[_-](0[1-9]|1[0-2])[_-]([0-2]\d|3[01])(?:[_-]|$)')
        archive_names={'archive','archives','_archive','_archives'}
        seen={}
        def add_ao(a,st,year,archived=False):
            # Règle métier : seule une offre encore en attente devient perdue lors de son archivage.
            # Une offre déjà gagnée reste gagnée ; une offre déjà perdue reste perdue.
            if archived and st=='En attente':
                st='Perdu'
            key=a.name.casefold()
            if key in seen:
                # Prefer the non-archived/current location when the same name exists twice.
                existing=seen[key]
                if existing['archive'] and not archived:
                    out.remove(existing);seen.pop(key,None)
                else:
                    an.append({'chemin':str(a),'nom':a.name,'type':'Doublon','raison':'Même nom déjà détecté : '+existing['chemin']})
                    return
            extracted=extract_folder_data(a.name)
            row={'nom':a.name,'annee':year,'chemin':str(a),'statut':st,'archive':bool(archived),**extracted}
            out.append(row);seen[key]=row
        def scan_archive(container,st,depth=0,year_hint=''):
            if depth>6:return
            try:children=[x for x in container.iterdir() if x.is_dir()]
            except OSError as ex:
                an.append({'chemin':str(container),'nom':container.name,'type':'Archive inaccessible','raison':str(ex)});return
            for child in children:
                name=child.name.strip();low=name.casefold()
                if low.startswith('.') or low in {'temp','tmp'}:continue
                if ao_re.match(name):
                    add_ao(child,st,name[:4],True);continue
                if year_re.fullmatch(name):
                    try:year_children=[x for x in child.iterdir() if x.is_dir()]
                    except OSError:continue
                    for ao in year_children:
                        # In an archive/year folder, each immediate child is treated as an AO.
                        add_ao(ao,st,name,True)
                    continue
                # Archives can contain intermediate folders: continue until an AO/year is found.
                scan_archive(child,st,depth+1,year_hint)
        for st,dn in STATUS_DIRS.items():
            status_path=root/dn
            if not status_path.exists():
                an.append({'chemin':str(status_path),'nom':dn,'type':'Dossier statut absent','raison':'Le dossier attendu est introuvable'})
                continue
            for item in status_path.iterdir():
                if not item.is_dir():continue
                name=item.name.strip();low=name.casefold()
                if low in archive_names:
                    scan_archive(item,st);continue
                if low.startswith('_'):
                    an.append({'chemin':str(item),'nom':item.name,'type':'Ignoré','raison':'Dossier technique'});continue
                if year_re.fullmatch(name):
                    for ao in item.iterdir():
                        if not ao.is_dir():continue
                        if ao.name.strip().casefold() in archive_names or ao.name.startswith('_'):
                            # An archive may also sit inside an annual folder.
                            if ao.name.strip().casefold() in archive_names:scan_archive(ao,st,0,name)
                            continue
                        add_ao(ao,st,name,False)
                elif ao_re.match(name):
                    add_ao(item,st,name[:4],False)
                else:
                    an.append({'chemin':str(item),'nom':item.name,'type':'Non reconnu','raison':"Ni année, ni archive, ni AO commençant par AAAA_MM_JJ"})
        self.s.save_anomalies(an)
        return out
    def scan(self):
        if self.running:return
        self.running=True;self.msg.set('Analyse en cours…')
        def job():
            try:x=self.disk();self.s.sync(x);self.root.after(0,lambda:self.done(f'{len(x)} AO détectés'))
            except Exception as e:self.root.after(0,lambda:self.done('Chemin inaccessible : '+str(e),True))
        threading.Thread(target=job,daemon=True).start()
    def done(self,m,err=False):
        self.running=False
        self.msg.set((m+' — '+datetime.now().strftime('%H:%M')) if not err else m)
        self.refresh()
        if err:messagebox.showwarning('Scan impossible',m)
    def auto(self):self.scan();self.root.after(self.cfg['minutes']*60000,self.auto)
    def sel(self):
        x=self.t.selection()
        if not x:messagebox.showinfo('Sélection','Sélectionnez un AO.');return None
        return int(x[0])
    def openfolder(self):
        i=self.sel()
        if i:
            rec=self.s.get(i)
            if not rec['actif'] and rec['missing_since']:return messagebox.showinfo('Dossier absent','Le dossier n’a pas été retrouvé lors du dernier scan réussi. La ligne est conservée comme trace.')
            p=rec['chemin']
            if os.path.exists(p):os.startfile(p) if os.name=='nt' else subprocess.Popen(['xdg-open',p])
            else:messagebox.showwarning('Introuvable',p)
    def relay(self):
        i=self.sel()
        if not i:return
        r=self.s.get(i)
        if not r['actif'] and r['missing_since']:return messagebox.showinfo('Dossier absent','La ligne est conservée, mais aucune relance ne peut être enregistrée tant que le dossier n’est pas retrouvé.')
        if r['statut']!='En attente':return messagebox.showinfo('Relance','Uniquement pour une offre en attente.')
        w=tk.Toplevel(self.root);w.title('Relance et historique');w.geometry('760x560');w.transient(self.root);w.grab_set()
        ttk.Label(w,text=r['nom'],wraplength=710,font=('Segoe UI',11,'bold')).pack(anchor='w',padx=18,pady=(14,8))
        info=ttk.Frame(w,padding=(18,0));info.pack(fill='x')
        last=r['derniere_relance'];next_date='-'
        if last:next_date=fr(datetime.strptime(last[:10],'%Y-%m-%d').date()+timedelta(days=DAYS))
        ttk.Label(info,text='Dernière relance : '+fr(last)).pack(side='left',padx=(0,25));ttk.Label(info,text='Prochaine relance : '+next_date).pack(side='left')
        ttk.Label(w,text='Historique des relances',font=('Segoe UI',10,'bold')).pack(anchor='w',padx=18,pady=(14,4))
        hist=ttk.Treeview(w,columns=('date','commentaire','saisie'),show='headings',height=9)
        hist.heading('date',text='Date');hist.heading('commentaire',text='Commentaire');hist.heading('saisie',text='Enregistrée le');hist.column('date',width=110);hist.column('commentaire',width=420);hist.column('saisie',width=150);hist.pack(fill='both',expand=True,padx=18)
        for x in self.s.history(i):hist.insert('', 'end',values=(fr(x['date_relance']),x['commentaire'] or '-',x['date_saisie'].replace('T',' ')))
        form=ttk.LabelFrame(w,text='Nouvelle relance',padding=12);form.pack(fill='x',padx=18,pady=14)
        d=tk.StringVar(value=date.today().strftime('%d/%m/%Y'));com=tk.StringVar()
        ttk.Label(form,text='Date').grid(row=0,column=0,sticky='w');ttk.Entry(form,textvariable=d,width=14).grid(row=0,column=1,padx=8)
        ttk.Label(form,text='Commentaire').grid(row=0,column=2,sticky='w',padx=(12,0));ttk.Entry(form,textvariable=com).grid(row=0,column=3,sticky='ew',padx=8);form.columnconfigure(3,weight=1)
        def save():
            try:self.s.relay(i,parse_date(d.get()),com.get().strip());w.destroy();self.refresh()
            except ValueError as ex:messagebox.showerror('Date invalide',str(ex),parent=w)
        ttk.Button(form,text='Enregistrer la relance',command=save).grid(row=1,column=0,columnspan=4,pady=(10,0))
    def history(self):
        i=self.sel()
        if not i:return
        w=tk.Toplevel(self.root);w.title('Historique');w.geometry('700x420');t=ttk.Treeview(w,columns=('d','c','s'),show='headings');
        for c,h in [('d','Date'),('c','Commentaire'),('s','Saisie le')]:t.heading(c,text=h)
        t.column('c',width=380);t.pack(fill='both',expand=True,padx=10,pady=10)
        for r in self.s.history(i):t.insert('', 'end',values=(fr(r['date_relance']),r['commentaire'] or '-',r['date_saisie'].replace('T',' ')))
    def edit_cell(self,event):
        region=self.t.identify_region(event.x,event.y)
        if region!='cell':return
        row_id=self.t.identify_row(event.y);column_id=self.t.identify_column(event.x)
        if not row_id or not column_id:return
        columns=('annee','nom','statut','type','parc','montant','client','be','dep','last','next','etat','nb')
        try:column=columns[int(column_id[1:])-1]
        except (ValueError,IndexError):return
        field_map={'type':'type_consultation','parc':'parc','montant':'chiffrage','client':'client','be':'be','dep':'departement'}
        field=field_map.get(column)
        if not field:return
        bbox=self.t.bbox(row_id,column_id)
        if not bbox:return
        x,y,w,h=bbox;record=self.s.get(int(row_id));current=record[field] or ''
        if field in ('type_consultation','parc'):
            values=['Appel d’offres','MPGP'] if field=='type_consultation' else ['','Parc','Hors Parc']
            editor=ttk.Combobox(self.t,values=values,state='readonly');editor.set(str(current))
        else:
            editor=tk.Entry(self.t,background='white',foreground='black',insertbackground='black',
                            selectbackground='#0d6efd',selectforeground='white',relief='solid',borderwidth=1,
                            justify='right' if field=='chiffrage' else 'left',font=('Segoe UI',9))
            display_value=str(current if current not in (None,'') else (0 if field=='chiffrage' else ''))
            editor.insert(0,display_value)
            if field!='chiffrage':editor.select_range(0,'end')
            else:editor.icursor('end')
        editor.place(x=x,y=y,width=max(w,125) if field=='chiffrage' else w,height=max(h,24));editor.focus_set()
        saved={'done':False}
        def commit(_event=None):
            if saved['done']:return
            value=editor.get().strip()
            if field=='chiffrage':
                try:value=float(value.replace('€','').replace(' ','').replace(',','.') or 0)
                except ValueError:
                    messagebox.showerror('Montant invalide','Le chiffrage doit être numérique.');editor.focus_set();return
            self.s.update_field(int(row_id),field,value);saved['done']=True;editor.destroy();self.refresh()
        def cancel(_event=None):saved['done']=True;editor.destroy()
        editor.bind('<Return>',commit);editor.bind('<Escape>',cancel);editor.bind('<FocusOut>',commit)
        if isinstance(editor,ttk.Combobox):editor.bind('<<ComboboxSelected>>',commit)
    def form_dialog(self,title,record=None,manual=False):
        w=tk.Toplevel(self.root);w.title(title);w.geometry('720x690');w.transient(self.root);w.grab_set()
        data={k:(record[k] if record and k in record.keys() else '') for k in ('nom','annee','statut','chiffrage','client','departement','charge','parc','type_consultation','be','date_remise','numero_affaire','commentaire','chemin')}
        if not data['statut']:data['statut']='En attente'
        if not data['type_consultation']:data['type_consultation']='Appel d’offres'
        vars={k:tk.StringVar(value=str(v or '')) for k,v in data.items()}
        frame=ttk.Frame(w,padding=18);frame.pack(fill='both',expand=True)
        fields=[('nom',"Nom de l’AO"),('annee','Année'),('statut','Statut'),('type_consultation','Type de consultation'),('parc','Parc / Hors Parc'),('chiffrage','Chiffrage (€)'),('client','Client'),('departement','Département'),('charge',"Chargé d’affaires"),('numero_affaire',"Numéro d’affaire"),('date_remise','Date de remise (JJ/MM/AAAA)'),('be','BE'),('chemin','Chemin du dossier')]
        for row,(key,label) in enumerate(fields):
            ttk.Label(frame,text=label).grid(row=row,column=0,sticky='w',pady=5)
            if key=='statut':widget=ttk.Combobox(frame,textvariable=vars[key],values=['En attente','Gagné','Perdu'],state='readonly')
            elif key=='type_consultation':widget=ttk.Combobox(frame,textvariable=vars[key],values=['Appel d’offres','MPGP'],state='readonly')
            elif key=='parc':widget=ttk.Combobox(frame,textvariable=vars[key],values=['','Parc','Hors Parc'],state='readonly')
            else:widget=ttk.Entry(frame,textvariable=vars[key])
            widget.grid(row=row,column=1,sticky='ew',padx=10,pady=5)
            if not manual and key in ('nom','annee','statut','chemin'):widget.configure(state='disabled')
        if manual:
            def autofill(_event=None):
                ex=extract_folder_data(vars['nom'].get())
                if ex['charge'] and not vars['charge'].get().strip():vars['charge'].set(ex['charge'])
                if ex['numero_affaire'] and not vars['numero_affaire'].get().strip():vars['numero_affaire'].set(ex['numero_affaire'])
                if ex['date_remise'] and not vars['date_remise'].get().strip():vars['date_remise'].set(fr(ex['date_remise']))
                if re.match(r'^(19|20)\d{2}',vars['nom'].get()) and not vars['annee'].get().strip():vars['annee'].set(vars['nom'].get()[:4])
            name_widgets=[child for child in frame.winfo_children() if isinstance(child,ttk.Entry)]
            if name_widgets:name_widgets[0].bind('<FocusOut>',autofill)
        ttk.Label(frame,text='Commentaire').grid(row=len(fields),column=0,sticky='nw',pady=5)
        comment=tk.Text(frame,height=4,wrap='word');comment.grid(row=len(fields),column=1,sticky='nsew',padx=10,pady=5);comment.insert('1.0',str(data['commentaire'] or ''));frame.columnconfigure(1,weight=1)
        result={'saved':False}
        def save():
            v={k:x.get().strip() for k,x in vars.items()};v['commentaire']=comment.get('1.0','end').strip()
            if not v['nom']:return messagebox.showerror('Champ obligatoire',"Le nom de l’AO est obligatoire.",parent=w)
            if not re.fullmatch(r'(19|20)\d{2}',v['annee']):return messagebox.showerror('Année invalide','Saisissez une année sur 4 chiffres.',parent=w)
            try:v['chiffrage']=float(v['chiffrage'].replace('€','').replace(' ','').replace(',','.') or 0)
            except ValueError:return messagebox.showerror('Montant invalide','Le chiffrage doit être numérique.',parent=w)
            if v['date_remise']:
                try:v['date_remise']=parse_date(v['date_remise']).isoformat()
                except ValueError as ex:return messagebox.showerror('Date invalide',str(ex),parent=w)
            try:
                if manual:self.s.add_manual(v)
                else:self.s.metadata(record['id'],v)
                result['saved']=True;w.destroy();self.refresh()
            except sqlite3.IntegrityError:return messagebox.showerror('Doublon',"Un AO porte déjà ce nom.",parent=w)
        ttk.Button(frame,text='Enregistrer',command=save).grid(row=len(fields)+1,column=0,columnspan=2,pady=12)
        if record and record['source']=='Manuel':
            def delete():
                if messagebox.askyesno('Supprimer','Supprimer définitivement cette ligne manuelle ?',parent=w):self.s.delete_manual(record['id']);w.destroy();self.refresh()
            ttk.Button(frame,text='Supprimer la ligne manuelle',command=delete).grid(row=len(fields)+2,column=0,columnspan=2)
        return result
    def edit(self):
        i=self.sel()
        if i:self.form_dialog('Modifier les informations',self.s.get(i),False)
    def add_line(self):self.form_dialog('Ajouter un appel d’offres manuel',None,True)
    def toggle_analysis(self):
        if self.analysis_open:
            self.main_pane.forget(self.analysis_zone);self.analysis_open=False;self.analysis_button.configure(text='Afficher l’analyse  >')
        else:
            self.main_pane.add(self.analysis_zone,weight=3);self.analysis_open=True;self.analysis_button.configure(text='<  Masquer l’analyse');self.update_graph_filters();self.draw_graph()
    def update_graph_filters(self):
        rows=self.calculation_rows();years=sorted({r['annee'] for r in rows if str(r['annee']).isdigit()},reverse=True);deps=sorted({(r['departement'] or '').strip() for r in rows if (r['departement'] or '').strip()})
        self.graph_year_cb['values']=['Toutes']+years;self.graph_dep_cb['values']=['Tous']+deps
        if self.graph_year.get() not in self.graph_year_cb['values']:self.graph_year.set('Toutes')
        if self.graph_dep.get() not in self.graph_dep_cb['values']:self.graph_dep.set('Tous')
    def graph_rows(self,year_only=False):
        rows=self.calculation_rows();y=self.graph_year.get();d=self.graph_dep.get()
        if y!='Toutes':rows=[r for r in rows if r['annee']==y]
        if not year_only and d!='Tous':rows=[r for r in rows if (r['departement'] or '').strip()==d]
        return rows
    def change_graph(self,delta):
        self.graph_index=(self.graph_index+delta)%5;self.draw_graph()
    def draw_graph(self):
        if not self.analysis_open:return
        for child in self.graph_holder.winfo_children():child.destroy()
        rows=self.graph_rows();fig=Figure(figsize=(5.2,5.5),dpi=100);ax=fig.add_subplot(111)
        titles=['Ratio du CA gagné',"Nombre d’AO par département","Nombre d’AO par année","Chiffre d’affaires global","CA par département"]
        self.graph_title.set(titles[self.graph_index]);self.graph_counter.set(f'{self.graph_index+1} / 5')
        green='#2E7D32';grey='#D9DDE3';blue='#4C78A8'
        if self.graph_index==0:
            total=sum(float(r['chiffrage'] or 0) for r in rows);won=sum(float(r['chiffrage'] or 0) for r in rows if r['statut']=='Gagné')
            if total>0:
                ax.pie([won,max(total-won,0)],colors=[green,grey],startangle=90,wedgeprops={'width':.38});ax.text(0,0,f'{won/total:.0%}\n{euro(won)}',ha='center',va='center',fontsize=14,fontweight='bold')
            else:ax.text(.5,.5,'Chiffrages à renseigner',ha='center',va='center',transform=ax.transAxes);ax.set_axis_off()
        elif self.graph_index==1:
            groups={}
            for r in rows:
                dep=(r['departement'] or '').strip() or 'Non renseigné';groups.setdefault(dep,[0,0]);groups[dep][0]+=1;groups[dep][1]+=r['statut']=='Gagné'
            top=sorted(groups.items(),key=lambda x:x[1][0],reverse=True)[:12];labels=[x[0] for x in top];tot=[x[1][0] for x in top];won=[x[1][1] for x in top];x=range(len(labels));ax.bar([i-.2 for i in x],tot,.4,label='Total',color=blue);ax.bar([i+.2 for i in x],won,.4,label='Gagné',color=green);ax.set_xticks(list(x),labels,rotation=50,ha='right');ax.legend()
        elif self.graph_index==2:
            yrs=sorted({r['annee'] for r in rows if str(r['annee']).isdigit()});tot=[sum(r['annee']==y for r in rows) for y in yrs];won=[sum(r['annee']==y and r['statut']=='Gagné' for r in rows) for y in yrs];x=range(len(yrs));ax.bar([i-.2 for i in x],tot,.4,label='Total',color=blue);ax.bar([i+.2 for i in x],won,.4,label='Gagné',color=green);ax.set_xticks(list(x),yrs,rotation=35);ax.legend()
        elif self.graph_index==3:
            yrs=sorted({r['annee'] for r in rows if str(r['annee']).isdigit()});tot=[sum(float(r['chiffrage'] or 0) for r in rows if r['annee']==y) for y in yrs];won=[sum(float(r['chiffrage'] or 0) for r in rows if r['annee']==y and r['statut']=='Gagné') for y in yrs];x=range(len(yrs));ax.bar([i-.2 for i in x],tot,.4,label='Total',color=blue);ax.bar([i+.2 for i in x],won,.4,label='Gagné',color=green);ax.set_xticks(list(x),yrs,rotation=35);ax.set_ylabel('€');ax.legend()
        else:
            groups={}
            for r in rows:
                dep=(r['departement'] or '').strip() or 'Non renseigné';groups.setdefault(dep,[0,0]);groups[dep][0]+=float(r['chiffrage'] or 0);groups[dep][1]+=float(r['chiffrage'] or 0) if r['statut']=='Gagné' else 0
            top=sorted(groups.items(),key=lambda x:x[1][0],reverse=True)[:12];labels=[x[0] for x in top];tot=[x[1][0] for x in top];won=[x[1][1] for x in top];x=range(len(labels));ax.bar([i-.2 for i in x],tot,.4,label='Total',color=blue);ax.bar([i+.2 for i in x],won,.4,label='Gagné',color=green);ax.set_xticks(list(x),labels,rotation=50,ha='right');ax.set_ylabel('€');ax.legend()
        # Présentation identique au principe de l’application d’origine : fond clair, axes épurés et valeurs visibles.
        ax.spines['top'].set_visible(False);ax.spines['right'].set_visible(False)
        if self.graph_index in (1,2,3,4):
            for container in ax.containers:
                try:ax.bar_label(container,fmt=lambda value:euro(value) if self.graph_index in (3,4) else f'{int(value)}',padding=2,fontsize=8)
                except Exception:pass
        fig.tight_layout();self.graph_canvas=FigureCanvasTkAgg(fig,master=self.graph_holder);self.graph_canvas.draw();self.graph_canvas.get_tk_widget().pack(fill='both',expand=True)
    def automatic_backup(self):
        folder=DB.parent/'Sauvegardes';folder.mkdir(exist_ok=True)
        today=folder/('AO_data_'+date.today().isoformat()+'.db')
        if not today.exists() and DB.exists():
            try:
                with self.s.con() as src,sqlite3.connect(today) as dst:src.backup(dst)
                backups=sorted(folder.glob('AO_data_*.db'),key=lambda x:x.stat().st_mtime,reverse=True)
                for old in backups[20:]:old.unlink(missing_ok=True)
            except Exception:pass
    def backup_db(self,parent=None):
        dest=filedialog.asksaveasfilename(parent=parent,defaultextension='.db',filetypes=[('Base SQLite','*.db')],initialfile='AO_data_sauvegarde_'+datetime.now().strftime('%Y%m%d_%H%M')+'.db')
        if not dest:return
        try:
            with self.s.con() as src,sqlite3.connect(dest) as dst:src.backup(dst)
            messagebox.showinfo('Sauvegarde terminée',dest,parent=parent)
        except Exception as ex:messagebox.showerror('Sauvegarde impossible',str(ex),parent=parent)
    def restore_db(self,parent=None):
        src=filedialog.askopenfilename(parent=parent,filetypes=[('Base SQLite','*.db')])
        if not src:return
        if not messagebox.askyesno('Restaurer','La base actuelle sera remplacée. Continuer ?',parent=parent):return
        try:
            self.backup_db(parent);shutil.copy2(src,DB);self.s=Store();self.refresh();messagebox.showinfo('Restauration terminée','La base a été restaurée.',parent=parent)
        except Exception as ex:messagebox.showerror('Restauration impossible',str(ex),parent=parent)
    def settings(self):
        w=tk.Toplevel(self.root);w.title('Réglages');w.geometry('720x560');w.transient(self.root);w.grab_set()
        p=tk.StringVar(value=self.cfg['root']);m=tk.StringVar(value=str(self.cfg['minutes']));include_archives=tk.BooleanVar(value=self.cfg.get('include_archives_stats',True))
        general=ttk.LabelFrame(w,text='Analyse des dossiers',padding=14);general.pack(fill='x',padx=16,pady=(16,8))
        ttk.Label(general,text='Dossier racine').grid(row=0,column=0,sticky='w');ttk.Entry(general,textvariable=p,width=72).grid(row=1,column=0,columnspan=3,sticky='ew',pady=(3,10))
        ttk.Label(general,text='Actualisation automatique (minutes)').grid(row=2,column=0,sticky='w');ttk.Entry(general,textvariable=m,width=8).grid(row=2,column=1,sticky='w',padx=8)
        ttk.Button(general,text='Analyser maintenant',command=self.scan).grid(row=2,column=2,sticky='e');general.columnconfigure(0,weight=1)
        stats=ttk.LabelFrame(w,text='Statistiques et graphiques',padding=14);stats.pack(fill='x',padx=16,pady=8)
        ttk.Checkbutton(stats,text='Inclure les AO archivés dans les calculs et les graphiques',variable=include_archives).pack(anchor='w')
        ttk.Label(stats,text='Les archives restent toujours visibles dans le tableau et dans l’export Excel.',foreground='#666').pack(anchor='w',pady=(4,0))
        data=ttk.LabelFrame(w,text='Données et sécurité',padding=14);data.pack(fill='x',padx=16,pady=8)
        ttk.Label(data,text='Base : '+str(DB),wraplength=650).grid(row=0,column=0,columnspan=3,sticky='w',pady=(0,8))
        ttk.Button(data,text='Ouvrir l’emplacement',command=lambda:(os.startfile(str(DB.parent)) if os.name=='nt' else subprocess.Popen(['xdg-open',str(DB.parent)]))).grid(row=1,column=0,padx=4)
        ttk.Button(data,text='Créer une sauvegarde',command=lambda:self.backup_db(w)).grid(row=1,column=1,padx=4)
        ttk.Button(data,text='Restaurer',command=lambda:self.restore_db(w)).grid(row=1,column=2,padx=4)
        excel=ttk.LabelFrame(w,text='Excel',padding=14);excel.pack(fill='x',padx=16,pady=8)
        ttk.Label(excel,text='L’export complet contient les AO, les relances, les changements de statut et les anomalies techniques.').pack(anchor='w',pady=(0,8))
        ttk.Button(excel,text='Exporter toute la base vers Excel',command=self.export).pack(anchor='w')
        def save_close():
            try:self.cfg={'root':p.get().strip(),'minutes':max(1,int(m.get())),'include_archives_stats':bool(include_archives.get())};CONFIG.write_text(json.dumps(self.cfg,ensure_ascii=False,indent=2),encoding='utf-8');w.destroy();self.scan()
            except ValueError:messagebox.showerror('Réglage invalide','La fréquence doit être un nombre entier.',parent=w)
        ttk.Button(w,text='Enregistrer les réglages',command=save_close).pack(pady=16)
    def export(self):
        if pd is None:return messagebox.showerror('Export','pandas/openpyxl manquant.')
        p=filedialog.asksaveasfilename(defaultextension='.xlsx',filetypes=[('Excel','*.xlsx')],initialfile='Export_complet_AO.xlsx')
        if not p:return
        try:
            rows=self.s.rows();ao=[]
            for r in rows:
                tag,state,nxt=self.state(r);ao.append({'ID':r['id'],'Année':r['annee'],'Nom':r['nom'],'Statut':r['statut'],'Présence':'Présent' if r['actif'] else 'Dossier absent','Absent depuis':r['missing_since'],'Archive':'Oui' if r['archive'] else 'Non','Type consultation':r['type_consultation'],'Parc/Hors Parc':r['parc'],'Chiffrage':r['chiffrage'],'Client':r['client'],'Département':r['departement'],"Chargé d’affaires":r['charge'],'Numéro affaire':r['numero_affaire'],'Date remise':r['date_remise'],'BE':r['be'],'Dernière relance':r['derniere_relance'],'Prochaine relance':nxt,'État relance':state,'Nombre relances':r['nb'],'Commentaire':r['commentaire'],'Chemin':r['chemin']})
            with self.s.con() as c:
                rel=[dict(x) for x in c.execute('SELECT r.*,a.nom FROM relances r LEFT JOIN ao a ON a.id=r.ao_id ORDER BY date_relance DESC').fetchall()]
            hist=[dict(x) for x in self.s.status_history()];anom=[dict(x) for x in self.s.anomalies()]
            with pd.ExcelWriter(p,engine='openpyxl') as writer:
                pd.DataFrame(ao).to_excel(writer,index=False,sheet_name='AO')
                pd.DataFrame(rel).to_excel(writer,index=False,sheet_name='Relances')
                pd.DataFrame(hist).to_excel(writer,index=False,sheet_name='Historique statuts')
                pd.DataFrame(anom).to_excel(writer,index=False,sheet_name='Anomalies scan')
            messagebox.showinfo('Export terminé',p)
        except PermissionError:messagebox.showerror('Fichier verrouillé','Fermez le fichier Excel puis recommencez.')
        except Exception as e:messagebox.showerror('Export impossible',str(e))
    def run(self):self.root.mainloop()
if __name__=='__main__':App().run()

