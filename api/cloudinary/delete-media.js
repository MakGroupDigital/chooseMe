import { checkMediaCors } from '../../server-utils/mediaCors.js';
import { authenticateMediaRequest } from '../../server-utils/mediaAuth.js';
import { deletionPreflight } from '../../server-utils/mediaDeletion.js';
export default async function handler(req,res){
  if(!checkMediaCors(req,res))return;
  if(req.method!=='POST'){res.setHeader('Allow','POST, OPTIONS');return res.status(405).json({ok:false,error:'Method not allowed'});}
  const actor=await authenticateMediaRequest(req);
  if(!actor)return res.status(401).json({ok:false,error:'Authentication required'});
  let body=req.body;
  if(typeof body==='string'){try{body=JSON.parse(body);}catch{return res.status(400).json({ok:false,error:'Invalid JSON'});}}
  const result=await deletionPreflight(actor,body);
  return res.status(result.status).json(result.body);
}
