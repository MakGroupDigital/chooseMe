'use strict';
// Deployment candidate ONLY: not imported by index.js until explicit decision.
// No new scheduler/billing or existing jobs modified by this local module.
const functions=require('firebase-functions');
const admin=require('firebase-admin');
const {refreshPublicFixtures}=require('./publicFixtures');
exports.syncPublicFixtures = functions.region('us-central1')
 .runWith({timeoutSeconds:180,memory:'256MB'})
 .pubsub.schedule('every 10 minutes')
 .onRun(async()=>{
   if(process.env.CHOOSEME_PUBLIC_FIXTURES_ENABLED!=='1')return null;
   const result=await refreshPublicFixtures({db:admin.firestore()});
   console.log('Public fixture cache',result);
   return null;
 });
