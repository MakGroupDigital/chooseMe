const TRUSTED_ORIGINS = new Set(["https://localhost","https://choosemeapp.gtsarlu.com","https://choose-mesocial.vercel.app"]);
const DEV_ORIGINS = new Set(["http://localhost:3001","http://127.0.0.1:3001"]);
export function checkMediaCors(req,res,{dev=false}={}) {
  const origin=req.headers?.origin;
  const trusted=typeof origin==="string" && (TRUSTED_ORIGINS.has(origin)||(dev&&DEV_ORIGINS.has(origin)));
  res.setHeader("Vary","Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
  if (origin && !trusted) {res.status(403).json({error:"Origin not allowed"});return false;}
  if (trusted) res.setHeader("Access-Control-Allow-Origin",origin);
  if (req.method!=="OPTIONS") return true;
  const requestedMethod=req.headers?.["access-control-request-method"];
  const raw=req.headers?.["access-control-request-headers"]||"";
  const headers=String(raw).toLowerCase().split(",").map(v=>v.trim()).filter(Boolean);
  if (!trusted || requestedMethod!=="POST" || headers.some(h=>!["authorization","content-type"].includes(h))) {
    res.status(403).json({error:"Preflight not allowed"});return false;
  }
  res.setHeader("Access-Control-Allow-Methods","POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type");
  res.setHeader("Access-Control-Max-Age","600");
  res.status(204).end();return false;
}
