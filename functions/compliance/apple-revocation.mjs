// Candidate only: no endpoint export, no credentials, no real provider calls in tests.
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const ISSUER='https://appleid.apple.com';
const CLIENT='com.mycompany.chooseme';
const SEG=/^[A-Za-z0-9_-]+$/;
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function clientSecret({teamId,keyId,privateKey},now){
  if(!/^[A-Z0-9]{10}$/.test(teamId)||!/^[A-Z0-9]{10}$/.test(keyId))throw Error('APPLE_CONFIG_INVALID');
  const key=createPrivateKey(privateKey);
  if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')throw Error('APPLE_CONFIG_INVALID');
  const payload=encode({iss:teamId,iat:now,exp:now+300,aud:ISSUER,sub:CLIENT});
  const signed=encode({alg:'ES256',kid:keyId})+'.'+payload;
  return signed+'.'+sign('sha256',Buffer.from(signed),{key,dsaEncoding:'ieee-p1363'}).toString('base64url');
}
function verifyAppleIdentity(token,keys,expectedSub,now){
  if(typeof token!=='string'||token.length>16384)throw Error('APPLE_IDENTITY_INVALID');
  const p=token.split('.');if(p.length!==3||!p.every(x=>SEG.test(x)))throw Error('APPLE_IDENTITY_INVALID');
  let h,c;try{h=JSON.parse(Buffer.from(p[0],'base64url'));c=JSON.parse(Buffer.from(p[1],'base64url'));}catch{throw Error('APPLE_IDENTITY_INVALID');}
  if(h.alg!=='RS256'||typeof h.kid!=='string'||c.iss!==ISSUER||c.aud!==CLIENT||c.sub!==expectedSub||
    !Number.isSafeInteger(c.exp)||!Number.isSafeInteger(c.iat)||c.exp<=now||c.iat>now+60||now-c.iat>600)throw Error('APPLE_IDENTITY_INVALID');
  const found=keys.filter(x=>x.kid===h.kid&&x.kty==='RSA'&&(!x.alg||x.alg==='RS256'));
  if(found.length!==1||!verify('RSA-SHA256',Buffer.from(p[0]+'.'+p[1]),createPublicKey({key:found[0],format:'jwk'}),Buffer.from(p[2],'base64url')))throw Error('APPLE_IDENTITY_INVALID');
}
async function boundedJson(response){
  if(!response.ok||!response.headers.get('content-type')?.toLowerCase().includes('application/json'))throw Error('APPLE_PROVIDER_FAILED');
  const reader=response.body?.getReader();if(!reader)throw Error('APPLE_PROVIDER_FAILED');
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536)throw Error('APPLE_PROVIDER_FAILED');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('APPLE_PROVIDER_FAILED');}
}
/** Validate Firebase bearer via actual Admin SDK, linked Apple subject, explicit
 * trusted request receipt and fresh Apple reauthentication before provider call.
 * Candidate server-only method; caller must consume request/operation CAS and
 * persist receipt in secure journal without storing code, identity token or keys.
 */
export async function revokeAppleCredential({auth,bearer,request,code,config,transport=fetch,now=Math.floor(Date.now()/1000)}){
  const actor=await auth.verifyIdToken(bearer,true);
  if(!actor||actor.uid!==request?.uid||request?.consentVerified!==true||request?.identityVerified!==true||request?.phase!=='apple-revocation-authorized'||
    actor.firebase?.sign_in_provider!=='apple.com'||!Number.isSafeInteger(actor.auth_time)||now-actor.auth_time>600||actor.auth_time>now+60||
    !/^[A-Za-z0-9._-]{10,4096}$/.test(code))throw Error('APPLE_REAUTH_REQUIRED');
  const record=await auth.getUser(actor.uid);
  const providers=record.providerData.filter(p=>p.providerId==='apple.com');
  if(record.disabled||providers.length!==1||typeof providers[0].uid!=='string'||!providers[0].uid)throw Error('APPLE_REAUTH_REQUIRED');
  // Fresh Firebase-linked Apple identity must match cryptographically verified
  // ID token from Apple's code exchange. Never revoke a foreign Apple token.
  const secret=clientSecret(config,now);
  const post=(path,fields)=>transport(ISSUER+path,{method:'POST',redirect:'error',cache:'no-store',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json'},body:new URLSearchParams({client_id:CLIENT,client_secret:secret,...fields}),signal:AbortSignal.timeout(10000)});
  const exchanged=await boundedJson(await post('/auth/token',{grant_type:'authorization_code',code}));
  const keys=await boundedJson(await transport(ISSUER+'/auth/keys',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)}));
  if(!Array.isArray(keys.keys))throw Error('APPLE_IDENTITY_INVALID');
  verifyAppleIdentity(exchanged.id_token,keys.keys,providers[0].uid,now);
  const token=exchanged.refresh_token||exchanged.access_token;
  if(typeof token!=='string'||token.length<10||token.length>8192)throw Error('APPLE_TOKEN_MISSING');
  const result=await post('/auth/revoke',{token,token_type_hint:exchanged.refresh_token?'refresh_token':'access_token'});
  if(result.status!==200)throw Error('APPLE_REVOCATION_UNVERIFIED');
  return {providerAcknowledged:true,provider:'apple.com',verifiedAppleSubject:true};
}
