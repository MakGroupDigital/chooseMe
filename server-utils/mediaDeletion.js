// Immutable ownership/association preflight. Physical deletion is deliberately
// fail-closed until a server-exclusive binding and durable operation coordinator
// can be verified; a user-editable Firestore field alone is not that evidence.
const PROJECT=process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'choose-me-l1izsi';
const segment=s=>typeof s==='string' && /^[A-Za-z0-9_\-]{1,128}$/.test(s);
const text=(fields,key)=>typeof fields?.[key]?.stringValue==='string'?fields[key].stringValue:'';
const refuse=(status,error,code)=>({status,body:{ok:false,error,code}});
export function parseDeletionTarget(body,uid) {
  if(!segment(uid)||!body||typeof body!=='object'||!['video','image'].includes(body.resourceType)||typeof body.docPath!=='string'||typeof body.publicId!=='string'||body.publicId.length>512) return null;
  const p=body.docPath.split('/');
  if(!p.every(segment))return null;
  const performance=p.length===4&&['user','users'].includes(p[0])&&p[1]===uid&&p[2]==='performances';
  const reportage=p.length===2&&p[0]==='reportage';
  if(!performance&&!reportage)return null;
  const id=body.publicId.split('/');
  if(!id.every(segment)||id[0]!=='choose-me')return null;
  const allowedFolder=performance?'performances':'reportages';
  const migratedFolder=performance?'performances':'reportage';
  const direct=id.length===4&&id[1]===allowedFolder&&id[2]===uid;
  const migrated=id.length===5&&id[1]==='migrated'&&id[2]===migratedFolder&&id[3]===uid;
  if(!direct&&!migrated)return null;
  if(performance&&body.resourceType!=='video')return null;
  return {docPath:body.docPath,publicId:body.publicId,resourceType:body.resourceType,kind:performance?'performance':'reportage',uid};
}
export function validateDeletionDocument(target,document,cloudName) {
  if(!target||!document||!segment(cloudName)||document.name!==`projects/${PROJECT}/databases/(default)/documents/${target.docPath}`||!document.updateTime)return false;
  const f=document.fields||{};
  if(target.kind==='reportage'&&text(f,'reporterId')!==target.uid)return false;
  if(['userId','ownerId','authorId','reporterId'].some(key=>text(f,key)&&text(f,key)!==target.uid))return false;
  if(text(f,'cloudinaryPublicId')!==target.publicId)return false;
  if(text(f,'resourceType')&&text(f,'resourceType')!==target.resourceType)return false;
  if(text(f,'mediaType')&&!['video','image'].includes(text(f,'mediaType')))return false;
  if(text(f,'mediaType')&&text(f,'mediaType')!==target.resourceType)return false;
  const raw=text(f,'cloudinaryUrl')||text(f,'secure_url')||text(f,'secureUrl');
  try {
    const u=new URL(raw);
    if(u.origin!=='https://res.cloudinary.com'||u.username||u.password||u.search||u.hash)return false;
    const p=u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if(p[0]!==cloudName||p[1]!==target.resourceType||p[2]!=='upload')return false;
    const rest=p.slice(3);
    if(/^v[0-9]+$/.test(rest[0]||''))rest.shift();
    const last=rest.pop()||'';
    if(!/\.(mp4|webm|mov|m4v|ogg|jpg|jpeg|png|webp|gif|avif)$/i.test(last))return false;
    rest.push(last.replace(/\.[^.]+$/,''));
    return rest.join('/')===target.publicId;
  } catch {return false;}
}
function cloudNameFromConfig() {
  const urlName=process.env.CLOUDINARY_URL?.match(/^cloudinary:\/\/<?[^:>]+>?:<?[^@>]+>?@([^/?#]+)$/)?.[1];
  return urlName||process.env.CLOUDINARY_CLOUD_NAME||process.env.CLOUDINARY_CLOUD||process.env.CLOUD_NAME;
}
export async function deletionPreflight(actor,body,{readDocument,cloudName}={}) {
  if(!actor?.uid||!actor.token)return refuse(401,'Authentication required','AUTH_REQUIRED');
  const target=parseDeletionTarget(body,actor.uid);
  if(!target)return refuse(403,'Own canonical media target required','TARGET_REFUSED');
  const getDocument=readDocument||(async function(t) {
    const url=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT)}/databases/(default)/documents/${t.docPath.split('/').map(encodeURIComponent).join('/')}`;
    const response=await fetch(url,{headers:{Authorization:`Bearer ${actor.token}`},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(response.status===404)return null;
    if(!response.ok)throw Error('Authoritative document unavailable');
    return response.json();
  });
  let doc;
  try {doc=await getDocument(target);}catch{return refuse(503,'Authoritative publication unavailable','DOCUMENT_UNVERIFIED');}
  if(!doc)return refuse(409,'Publication absent; deletion not proven','DOCUMENT_NOT_FOUND');
  if(!validateDeletionDocument(target,doc,cloudName||cloudNameFromConfig()))return refuse(403,'Canonical media ownership/binding mismatch','BINDING_REFUSED');
  // Exact snapshot binding is necessary, not sufficient: metadata is writable
  // by the user and may be reused. No destroy or DB write is attempted.
  return refuse(409,'Permanent media deletion unavailable: exclusive asset binding and durable deletion operation required. No changes made.','DELETION_COORDINATION_REQUIRED');
}
