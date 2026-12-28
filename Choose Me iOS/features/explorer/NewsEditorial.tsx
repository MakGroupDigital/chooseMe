import React, { useState } from 'react';
import { Search, SlidersHorizontal, Newspaper, FileText, PlayCircle, Heart, MessageCircle, Share2, UserPlus, Check, ArrowUpRight, X, RefreshCw } from 'lucide-react';
import type { ReportageItem } from '../../services/reportageService';
import './news-editorial.css';

type Props = {
 title:string; items:ReportageItem[]; categories:string[]; category:string; setCategory:(v:string)=>void;
 search:string; setSearch:(v:string)=>void; loading:boolean; error:boolean; retry:()=>void;
 liked:Set<string>; following:Set<string>; busy:Set<string>; currentUserId:string; categoryOf:(r:ReportageItem)=>string;
 open:(r:ReportageItem)=>void;
 like:(e:React.MouseEvent,r:ReportageItem)=>void; share:(e:React.MouseEvent,r:ReportageItem)=>void; follow:(e:React.MouseEvent,r:ReportageItem)=>void;
};
function Cover({item, eager=false}: {item:ReportageItem;eager?:boolean}) {
 const source = item.thumbnailUrl || item.imageUrl;
 const [failed,setFailed]=useState('');
 const hasImage=Boolean(source && source!==item.videoUrl && source!==failed);
 return <div className={`cm-news-cover ${hasImage?'has-image':'no-image'}`}>
  {hasImage?<img src={source} alt="" loading={eager?'eager':'lazy'} decoding="async" onError={()=>setFailed(source)}/>:<span className="cm-news-art-placeholder"><Newspaper size={27}/></span>}
  {item.mediaType==='video' && <span className="cm-news-video-tag"><PlayCircle size={19}/> Vidéo</span>}
 </div>;
}
export default function NewsEditorial(p:Props) {
 const [filterOpen,setFilterOpen]=useState(false);
 const [lead,...others]=p.items;
 const latest=others.slice(0,3), more=others.slice(3);
 const reset=()=>{p.setSearch('');p.setCategory('Tout');};
 const actions=(r:ReportageItem)=>{
  const liked=p.liked.has(r.id), following=Boolean(r.reporterId && p.following.has(r.reporterId));
  return <div className="cm-news-actions">
   <button type="button" className={liked?'is-liked':''} aria-label={liked?'Retirer la mention J’aime':'J’aime'} aria-pressed={liked} disabled={p.busy.has(`like-${r.id}`)} onClick={e=>p.like(e,r)}><Heart size={16} fill={liked?'currentColor':'none'}/><span>{r.likes}</span></button>
   <button type="button" aria-label="Commentaires" onClick={()=>p.open(r)}><MessageCircle size={16}/><span>{r.comments||0}</span></button>
   <button type="button" aria-label="Partager" onClick={e=>p.share(e,r)}><Share2 size={16}/><span>{r.shares}</span></button>
   {r.reporterId && r.reporterId!==p.currentUserId && <button type="button" className="cm-news-follow" aria-pressed={following} disabled={p.busy.has(`follow-${r.reporterId}`)} onClick={e=>p.follow(e,r)}>{following?<Check size={15}/>:<UserPlus size={15}/>}<span>{following?'Suivi':'Suivre'}</span></button>}
  </div>;
 };
 const meta=(r:ReportageItem)=><span className="cm-news-meta"><span>{r.reporter}</span>{r.date&&<><span aria-hidden="true">·</span><time>{r.date}</time></>}</span>;
 const card=(r:ReportageItem,variant:'hero'|'latest'|'card')=><article key={r.id} className={`cm-news-item cm-news-${variant}`}>
  <button className="cm-news-open" type="button" onClick={()=>p.open(r)} aria-label={`Lire : ${r.title}`}>
   <Cover key={r.thumbnailUrl||r.imageUrl||r.id} item={r} eager={variant==='hero'}/>
   <div className="cm-news-copy">
    <span className="cm-news-category">{p.categoryOf(r)==='Tout'?(r.kind==='article'?'Article':'Reportage'):p.categoryOf(r)} <span className="cm-news-kind">· {r.kind==='article'?'Article':'Reportage'}</span></span>
    <h2>{r.title}</h2>
    {variant!=='latest' && r.detail && <p>{r.detail}</p>}
    {meta(r)}
   </div>
   {variant==='hero' && <span className="cm-news-open-icon" aria-hidden="true"><ArrowUpRight size={22}/></span>}
  </button>
  {actions(r)}
 </article>;
 return <main className="cm-news">
  <div className="cm-news-inner">
   <header className="cm-news-header">
    <div><div className="cm-news-eyebrow"><i/> LE JOURNAL SPORTIF</div><h1>{p.title}<span>.</span></h1><p>Articles, reportages et médias sportifs</p></div>
    <div className="cm-news-tools">
     <label className="cm-news-search"><Search size={19}/><input type="search" aria-label="Rechercher un article" placeholder="Rechercher un article..." value={p.search} onChange={e=>p.setSearch(e.target.value)}/>{p.search&&<button type="button" aria-label="Effacer la recherche" onClick={()=>p.setSearch('')}><X size={17}/></button>}</label>
     <button className="cm-news-filter" aria-label="Filtres des actualités" aria-expanded={filterOpen} type="button" onClick={()=>setFilterOpen(v=>!v)}><SlidersHorizontal size={20}/></button>
    </div>
   </header>
   <nav className={`cm-news-chips ${filterOpen?'is-expanded':''}`} aria-label="Catégories des actualités">
    {p.categories.map(c=><button type="button" aria-pressed={c===p.category} key={c} onClick={()=>{p.setCategory(c);setFilterOpen(false)}}>{c}</button>)}
   </nav>
   {p.loading&&<p role="status" className="cm-news-status">Chargement des actualités…</p>}
   {p.error&&<div role="alert" className="cm-news-status"><Newspaper size={26}/><h2>Chargement impossible</h2><button onClick={p.retry}><RefreshCw size={16}/> Réessayer</button></div>}
   {!p.loading&&!p.error&&p.items.length===0&&<div className="cm-news-status"><FileText size={34}/><h2>Aucun article trouvé</h2><p>Il n’y a pas de reportage correspondant à cette recherche.</p>{(p.search||p.category!=='Tout')&&<button onClick={reset}>Réinitialiser les filtres</button>}</div>}
   {lead&&<div className="cm-news-top-grid">
    <section aria-labelledby="cm-news-featured"><div className="cm-news-section-head"><h2 id="cm-news-featured"><i/> À la une</h2><span>La dernière publication</span></div>{card(lead,'hero')}</section>
    {latest.length>0&&<aside aria-labelledby="cm-news-latest"><div className="cm-news-section-head"><h2 id="cm-news-latest">Dernières actualités</h2><span>{latest.length}</span></div><div className="cm-news-latest-list">{latest.map(r=>card(r,'latest'))}</div></aside>}
   </div>}
   {more.length>0&&<section className="cm-news-more" aria-labelledby="cm-news-more"><div className="cm-news-section-head"><h2 id="cm-news-more">À découvrir</h2><span>{more.length} publication{more.length>1?'s':''}</span></div><div className="cm-news-card-grid">{more.map(r=>card(r,'card'))}</div></section>}
  </div>
 </main>;
}
