// Dedicated Cloud Function, not called by any existing Web/Android routes.
// Deploy only this named function after verification. No auto-deletion trigger.
const functions=require('firebase-functions');
const admin=require('firebase-admin');
exports.chooseMeComplianceV2=functions.region('us-central1').runWith({timeoutSeconds:60,memory:'256MB'}).https.onRequest(async(req,res)=>{
  const {makeHandler}=await import('./compliance/handler.mjs');
  const {mediaReviewAdapter}=await import('./compliance/review-content.mjs');
  return makeHandler({
    db:admin.firestore(),auth:admin.auth(),serverTimestamp:()=>admin.firestore.FieldValue.serverTimestamp(),
    enabled:()=>process.env.CHOOSEME_COMPLIANCE_V2_ENABLED==='1',
    mediaAdapter:mediaReviewAdapter({increment:n=>admin.firestore.FieldValue.increment(n)}),
    appleEnabled:()=>process.env.CHOOSEME_APPLE_REVOCATION_ENABLED==='1',
    appleConfig:()=>({teamId:process.env.CHOOSEME_APPLE_TEAM_ID,keyId:process.env.CHOOSEME_APPLE_KEY_ID,privateKey:process.env.CHOOSEME_APPLE_PRIVATE_KEY})
  })(req,res);
});
